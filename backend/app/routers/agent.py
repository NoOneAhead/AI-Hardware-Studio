"""AI Hardware Orchestrator chat router (SSE streaming tool-calling loop)."""

from __future__ import annotations

import json
import uuid
from pathlib import Path
from typing import Any, AsyncIterator

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse

from ..db import db_conn, utc_now
from ..schemas import ChatSendRequest
from ..security import decrypt_secret, get_current_user
from ..services.agent_orchestrator import run_orchestrator_turn
from .analytics import record_analytics_event

router = APIRouter(prefix="/api/projects/{project_id}", tags=["agent"])


def _sse(event: str, data: Any) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def _resolve_user_provider(
    conn: Any,
    user_id: str,
    provider_id: str | None,
    model_override: str | None,
) -> tuple[dict[str, Any], str]:
    row = None
    if provider_id:
        row = conn.execute(
            "SELECT * FROM provider_configs WHERE id = ? AND user_id = ? AND is_enabled = 1",
            (provider_id, user_id),
        ).fetchone()
    if row is None:
        # Check orchestrator role route first
        route = conn.execute(
            "SELECT provider_id, model_override FROM role_model_routes WHERE user_id = ? AND role_name = 'orchestrator'",
            (user_id,),
        ).fetchone()
        if route and route["provider_id"]:
            row = conn.execute(
                "SELECT * FROM provider_configs WHERE id = ? AND user_id = ? AND is_enabled = 1",
                (route["provider_id"], user_id),
            ).fetchone()
            if row and not model_override and route["model_override"]:
                model_override = route["model_override"]
    if row is None:
        row = conn.execute(
            "SELECT * FROM provider_configs WHERE user_id = ? AND is_enabled = 1 ORDER BY is_default DESC, created_at DESC LIMIT 1",
            (user_id,),
        ).fetchone()

    if row is None:
        raise HTTPException(
            status_code=400,
            detail="尚未配置大模型接口。请先前往「模型与 API 配置」连接 OpenRouter OAuth、添加 API Key 或启用本地 Ollama。",
        )
    prov = dict(row)
    model = (model_override or "").strip() or prov["default_model"]
    return prov, model


@router.get("/messages")
def list_messages(
    project_id: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    with db_conn() as conn:
        own = conn.execute(
            "SELECT id FROM projects WHERE id = ? AND user_id = ?",
            (project_id, user["id"]),
        ).fetchone()
        if own is None:
            raise HTTPException(status_code=404, detail="Project not found")
        rows = conn.execute(
            "SELECT * FROM chat_messages WHERE project_id = ? ORDER BY created_at ASC",
            (project_id,),
        ).fetchall()
    return {
        "messages": [
            {**dict(r), "tool_calls": json.loads(r["tool_calls_json"] or "[]")}
            for r in rows
        ]
    }


@router.delete("/messages")
def clear_messages(
    project_id: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    with db_conn() as conn:
        own = conn.execute(
            "SELECT id FROM projects WHERE id = ? AND user_id = ?",
            (project_id, user["id"]),
        ).fetchone()
        if own is None:
            raise HTTPException(status_code=404, detail="Project not found")
        conn.execute("DELETE FROM chat_messages WHERE project_id = ?", (project_id,))
    return {"ok": True}


@router.post("/chat")
async def chat_with_orchestrator(
    project_id: str,
    payload: ChatSendRequest,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
) -> StreamingResponse:
    record_analytics_event(
        request=request,
        event_type="agent_chat",
        event_name="chat:send",
        path=f"/api/projects/{project_id}/chat",
        user=user,
        project_id=project_id,
    )
    with db_conn() as conn:
        proj = conn.execute(
            "SELECT * FROM projects WHERE id = ? AND user_id = ?",
            (project_id, user["id"]),
        ).fetchone()
        if proj is None:
            raise HTTPException(status_code=404, detail="Project not found")
        prov, model = _resolve_user_provider(conn, user["id"], payload.provider_id, payload.model_override)
        ws = Path(proj["workspace_path"])

        hist_rows = conn.execute(
            "SELECT role, content FROM chat_messages WHERE project_id = ? ORDER BY created_at ASC",
            (project_id,),
        ).fetchall()
        history = [dict(r) for r in hist_rows]

        # Persist user message immediately
        user_msg_id = f"msg_{uuid.uuid4().hex[:10]}"
        now = utc_now()
        conn.execute(
            """
            INSERT INTO chat_messages (id, project_id, user_id, role, content, tool_calls_json, provider_name, model_name, created_at)
            VALUES (?, ?, ?, 'user', ?, '[]', ?, ?, ?)
            """,
            (user_msg_id, project_id, user["id"], payload.message, prov["name"], model, now),
        )

    api_key = decrypt_secret(prov["api_key_enc"])

    async def stream() -> AsyncIterator[str]:
        final_text = ""
        tool_calls: list[dict[str, Any]] = []
        async for evt in run_orchestrator_turn(
            provider_type=prov["provider_type"],
            base_url=prov["base_url"],
            api_key=api_key,
            model=model,
            workspace=ws,
            history=history,
            user_message=payload.message,
            allow_atlas=payload.allow_atlas,
        ):
            ev_name = evt["event"]
            ev_data = evt["data"]
            if ev_name == "done":
                final_text = ev_data.get("content", "")
                tool_calls = ev_data.get("tool_calls", [])
                hom = ev_data.get("homology") or {}
                asst_id = f"msg_{uuid.uuid4().hex[:10]}"
                ts = utc_now()
                with db_conn() as conn:
                    conn.execute(
                        """
                        INSERT INTO chat_messages (id, project_id, user_id, role, content, tool_calls_json, provider_name, model_name, created_at)
                        VALUES (?, ?, ?, 'assistant', ?, ?, ?, ?, ?)
                        """,
                        (
                            asst_id,
                            project_id,
                            user["id"],
                            final_text,
                            json.dumps(tool_calls, ensure_ascii=False),
                            prov["name"],
                            model,
                            ts,
                        ),
                    )
                    if hom:
                        conn.execute(
                            """
                            UPDATE projects
                            SET design_sha256 = ?, mcad_sha256 = ?, fw_sha256 = ?, homology_status = ?, updated_at = ?
                            WHERE id = ?
                            """,
                            (
                                hom.get("design_sha256", ""),
                                hom.get("mcad_sha256", ""),
                                hom.get("fw_sha256", ""),
                                hom.get("status", "unbuilt"),
                                ts,
                                project_id,
                            ),
                        )
                ev_data["message_id"] = asst_id
                ev_data["provider_name"] = prov["name"]
                ev_data["model_name"] = model
            yield _sse(ev_name, ev_data)

    return StreamingResponse(stream(), media_type="text/event-stream")
