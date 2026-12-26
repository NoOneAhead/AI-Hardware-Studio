"""Model provider & encrypted API configuration router."""

from __future__ import annotations

import json
import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status

from ..db import db_conn, utc_now
from ..schemas import ProviderCreateRequest, ProviderUpdateRequest, RoleRouteUpdateRequest
from ..security import decrypt_secret, encrypt_secret, get_current_user, mask_secret
from ..services.llm_client import PROVIDER_PRESETS, list_ollama_models, test_provider_connection

router = APIRouter(prefix="/api/providers", tags=["providers"])

VALID_ROLES = ("orchestrator", "eda", "mcad", "fw")


def _serialize_provider(row: Any) -> dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "provider_type": row["provider_type"],
        "auth_mode": row["auth_mode"],
        "base_url": row["base_url"],
        "api_key_hint": row["api_key_hint"],
        "has_api_key": bool(row["api_key_enc"]),
        "default_model": row["default_model"],
        "extra": json.loads(row["extra_json"] or "{}"),
        "is_default": bool(row["is_default"]),
        "is_enabled": bool(row["is_enabled"]),
        "last_tested_at": row["last_tested_at"],
        "last_status": row["last_status"],
        "last_latency_ms": row["last_latency_ms"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


@router.get("/presets")
def get_presets() -> dict[str, Any]:
    return {"presets": PROVIDER_PRESETS, "roles": list(VALID_ROLES)}


@router.get("/ollama/models")
async def discover_ollama(base_url: str = Query(default="http://127.0.0.1:11434")) -> dict[str, Any]:
    return await list_ollama_models(base_url)


@router.get("")
def list_providers(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    with db_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM provider_configs WHERE user_id = ? ORDER BY is_default DESC, created_at DESC",
            (user["id"],),
        ).fetchall()
        route_rows = conn.execute(
            "SELECT role_name, provider_id, model_override FROM role_model_routes WHERE user_id = ?",
            (user["id"],),
        ).fetchall()

    routes = {
        r["role_name"]: {"provider_id": r["provider_id"], "model_override": r["model_override"]}
        for r in route_rows
    }
    return {"providers": [_serialize_provider(r) for r in rows], "routes": routes}


@router.post("", status_code=status.HTTP_201_CREATED)
def create_provider(
    payload: ProviderCreateRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    preset = PROVIDER_PRESETS.get(payload.provider_type, {})
    base_url = (payload.base_url.strip() or str(preset.get("base_url") or "")).rstrip("/")
    if not base_url:
        raise HTTPException(status_code=400, detail="base_url is required for this provider type")

    raw_key = payload.api_key.strip()
    auth_mode = "none" if payload.provider_type == "ollama" and not raw_key else "api_key"
    enc_key = encrypt_secret(raw_key) if raw_key else ""
    hint = mask_secret(raw_key) if raw_key else ("local-no-key" if auth_mode == "none" else "")
    pid = f"prv_{uuid.uuid4().hex[:10]}"
    now = utc_now()

    with db_conn() as conn:
        existing_cnt = conn.execute(
            "SELECT COUNT(*) AS c FROM provider_configs WHERE user_id = ?",
            (user["id"],),
        ).fetchone()["c"]
        make_default = payload.is_default or existing_cnt == 0
        if make_default:
            conn.execute("UPDATE provider_configs SET is_default = 0 WHERE user_id = ?", (user["id"],))

        conn.execute(
            """
            INSERT INTO provider_configs (
                id, user_id, name, provider_type, auth_mode, base_url,
                api_key_enc, api_key_hint, default_model, extra_json,
                is_default, is_enabled, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
            """,
            (
                pid,
                user["id"],
                payload.name.strip(),
                payload.provider_type,
                auth_mode,
                base_url,
                enc_key,
                hint,
                payload.default_model.strip(),
                json.dumps(payload.extra, ensure_ascii=False),
                1 if make_default else 0,
                now,
                now,
            ),
        )
        row = conn.execute("SELECT * FROM provider_configs WHERE id = ?", (pid,)).fetchone()
    return {"provider": _serialize_provider(row)}


@router.patch("/{provider_id}")
def update_provider(
    provider_id: str,
    payload: ProviderUpdateRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    with db_conn() as conn:
        row = conn.execute(
            "SELECT * FROM provider_configs WHERE id = ? AND user_id = ?",
            (provider_id, user["id"]),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Provider not found")

        updates: dict[str, Any] = {"updated_at": utc_now()}
        if payload.name is not None:
            updates["name"] = payload.name.strip()
        if payload.base_url is not None:
            updates["base_url"] = payload.base_url.strip().rstrip("/")
        if payload.default_model is not None:
            updates["default_model"] = payload.default_model.strip()
        if payload.is_enabled is not None:
            updates["is_enabled"] = 1 if payload.is_enabled else 0
        if payload.extra is not None:
            updates["extra_json"] = json.dumps(payload.extra, ensure_ascii=False)
        if payload.api_key is not None and payload.api_key.strip():
            raw_key = payload.api_key.strip()
            updates["api_key_enc"] = encrypt_secret(raw_key)
            updates["api_key_hint"] = mask_secret(raw_key)
        if payload.is_default:
            conn.execute("UPDATE provider_configs SET is_default = 0 WHERE user_id = ?", (user["id"],))
            updates["is_default"] = 1
        elif payload.is_default is False:
            updates["is_default"] = 0

        set_clause = ", ".join(f"{k} = ?" for k in updates)
        conn.execute(
            f"UPDATE provider_configs SET {set_clause} WHERE id = ? AND user_id = ?",
            (*updates.values(), provider_id, user["id"]),
        )
        updated = conn.execute("SELECT * FROM provider_configs WHERE id = ?", (provider_id,)).fetchone()
    return {"provider": _serialize_provider(updated)}


@router.delete("/{provider_id}")
def delete_provider(
    provider_id: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    with db_conn() as conn:
        res = conn.execute(
            "DELETE FROM provider_configs WHERE id = ? AND user_id = ?",
            (provider_id, user["id"]),
        )
        if res.rowcount == 0:
            raise HTTPException(status_code=404, detail="Provider not found")
    return {"ok": True}


@router.post("/{provider_id}/test")
async def test_provider(
    provider_id: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    with db_conn() as conn:
        row = conn.execute(
            "SELECT * FROM provider_configs WHERE id = ? AND user_id = ?",
            (provider_id, user["id"]),
        ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Provider not found")

    plain_key = decrypt_secret(row["api_key_enc"])
    probe = await test_provider_connection(
        provider_type=row["provider_type"],
        base_url=row["base_url"],
        api_key=plain_key,
        model=row["default_model"],
    )
    now = utc_now()
    status_str = "ok" if probe["ok"] else "error"
    with db_conn() as conn:
        conn.execute(
            """
            UPDATE provider_configs
            SET last_tested_at = ?, last_status = ?, last_latency_ms = ?, updated_at = ?
            WHERE id = ?
            """,
            (now, status_str, probe["latency_ms"], now, provider_id),
        )
    return {**probe, "tested_at": now}


@router.put("/routes")
def update_role_routes(
    payload: RoleRouteUpdateRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    now = utc_now()
    with db_conn() as conn:
        for role_name, cfg in payload.routes.items():
            if role_name not in VALID_ROLES:
                continue
            pid = (cfg or {}).get("provider_id") or None
            model_ov = ((cfg or {}).get("model_override") or "").strip()
            if pid:
                owned = conn.execute(
                    "SELECT id FROM provider_configs WHERE id = ? AND user_id = ?",
                    (pid, user["id"]),
                ).fetchone()
                if owned is None:
                    raise HTTPException(status_code=400, detail=f"Unknown provider_id for role {role_name}")
            conn.execute(
                """
                INSERT INTO role_model_routes (user_id, role_name, provider_id, model_override, updated_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(user_id, role_name) DO UPDATE SET
                    provider_id = excluded.provider_id,
                    model_override = excluded.model_override,
                    updated_at = excluded.updated_at
                """,
                (user["id"], role_name, pid, model_ov, now),
            )
    return {"ok": True}
