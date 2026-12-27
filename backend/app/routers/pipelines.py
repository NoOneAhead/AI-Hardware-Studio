"""Real three-repo pipeline execution & ecosystem health router (SSE streaming)."""

from __future__ import annotations

import asyncio
import json
import uuid
from pathlib import Path
from typing import Any, AsyncIterator

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse

from ..config import get_repo_paths
from ..db import db_conn, set_setting, utc_now
from ..schemas import AtlasToggleRequest, PipelineRunRequest
from ..security import get_current_user
from ..services.repo_bridge import (
    collect_project_telemetry,
    probe_ecosystem_health,
    run_pipeline_stage,
)
from .analytics import record_analytics_event

router = APIRouter(tags=["pipelines"])


def _sse(event: str, data: Any) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


@router.get("/api/system/health")
def system_health(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return probe_ecosystem_health()


@router.put("/api/system/atlas")
def toggle_atlas(
    payload: AtlasToggleRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    paths = get_repo_paths()
    if payload.enabled and not paths.atlas_available:
        raise HTTPException(
            status_code=400,
            detail="OpenHardwareAtlas is not installed on this host (graceful degradation mode).",
        )
    set_setting("atlas_enabled", payload.enabled)
    return probe_ecosystem_health()


@router.get("/api/projects/{project_id}/runs")
def list_runs(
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
            "SELECT * FROM pipeline_runs WHERE project_id = ? ORDER BY started_at DESC LIMIT 25",
            (project_id,),
        ).fetchall()
    return {
        "runs": [
            {**dict(r), "summary": json.loads(r["summary_json"] or "{}")}
            for r in rows
        ]
    }


@router.post("/api/projects/{project_id}/runs")
async def trigger_pipeline_run(
    project_id: str,
    payload: PipelineRunRequest,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
) -> StreamingResponse:
    record_analytics_event(
        request=request,
        event_type="pipeline_run",
        event_name=f"run:{payload.stage}",
        path=f"/api/projects/{project_id}/runs",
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
        ws = Path(proj["workspace_path"])
        run_id = f"run_{uuid.uuid4().hex[:10]}"
        started_at = utc_now()
        conn.execute(
            """
            INSERT INTO pipeline_runs (id, project_id, user_id, stage, status, summary_json, log_text, started_at)
            VALUES (?, ?, ?, ?, 'running', '{}', '', ?)
            """,
            (run_id, project_id, user["id"], payload.stage, started_at),
        )

    async def event_stream() -> AsyncIterator[str]:
        queue: asyncio.Queue[str | None] = asyncio.Queue()

        async def on_log(line: str) -> None:
            await queue.put(line)

        yield _sse("run_started", {"run_id": run_id, "stage": payload.stage, "started_at": started_at})

        task = asyncio.create_task(
            run_pipeline_stage(ws, payload.stage, on_log=on_log, options=payload.options)
        )

        while not task.done() or not queue.empty():
            try:
                line = await asyncio.wait_for(queue.get(), timeout=0.25)
                if line is not None:
                    yield _sse("log", {"line": line})
            except asyncio.TimeoutError:
                continue

        res = await task
        finished_at = utc_now()
        status_str = "passed" if res["ok"] else "failed"
        hom = res["homology"]

        with db_conn() as conn:
            conn.execute(
                """
                UPDATE pipeline_runs
                SET status = ?, summary_json = ?, log_text = ?, finished_at = ?, duration_ms = ?
                WHERE id = ?
                """,
                (
                    status_str,
                    json.dumps({"stages": res["stages"], "homology": hom}, ensure_ascii=False),
                    res["log_text"][-60000:],
                    finished_at,
                    res["duration_ms"],
                    run_id,
                ),
            )
            conn.execute(
                """
                UPDATE projects
                SET design_sha256 = ?, mcad_sha256 = ?, fw_sha256 = ?, homology_status = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    hom["design_sha256"],
                    hom["mcad_sha256"],
                    hom["fw_sha256"],
                    hom["status"],
                    finished_at,
                    project_id,
                ),
            )

        yield _sse(
            "run_finished",
            {
                "run_id": run_id,
                "status": status_str,
                "duration_ms": res["duration_ms"],
                "homology": hom,
                "telemetry": collect_project_telemetry(ws),
            },
        )

    return StreamingResponse(event_stream(), media_type="text/event-stream")
