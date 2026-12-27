"""Authentication & OpenRouter OAuth PKCE router."""

from __future__ import annotations

import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.responses import RedirectResponse

from ..config import WORKSPACES_DIR, get_frontend_base_url, get_studio_base_url
from ..db import db_conn, utc_now
from ..schemas import LoginRequest, RegisterRequest
from ..security import (
    SESSION_COOKIE_NAME,
    create_access_token,
    encrypt_secret,
    generate_pkce_pair,
    get_current_user,
    hash_password,
    is_configured_admin_email,
    mask_secret,
    verify_password,
)
from .analytics import record_analytics_event
from ..services.repo_bridge import compute_project_homology, seed_project_workspace

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _set_session_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        httponly=True,
        samesite="lax",
        max_age=7 * 24 * 3600,
        path="/",
    )


def _seed_welcome_project(conn: Any, user_id: str) -> None:
    """Create a starter STM32 4L certified benchmark project for newly registered users."""
    proj_id = f"prj_{uuid.uuid4().hex[:10]}"
    ws = (WORKSPACES_DIR / user_id / proj_id).resolve()
    seed_project_workspace(ws, "stm32-industrial-4l")
    hom = compute_project_homology(ws)
    now = utc_now()
    conn.execute(
        """
        INSERT INTO projects (
            id, user_id, name, slug, description, template_id, board_type,
            status, workspace_path, design_sha256, mcad_sha256, fw_sha256,
            homology_status, metadata_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            proj_id,
            user_id,
            "STM32G431 工业控制器（4L 认证标杆）",
            "stm32-industrial-4l",
            "自动导入的 100% 认证 4 层工业 CAN/RS485/USB-C 标杆工程：含三工艺外壳 3D 视图、2D 图纸、45/45 LCSC BOM、可烧录固件与 QEMU 真机 SIL 验证。",
            "stm32-industrial-4l",
            "industrial_mcu",
            "verified" if hom["status"] == "locked" else "draft",
            str(ws),
            hom["design_sha256"],
            hom["mcad_sha256"],
            hom["fw_sha256"],
            hom["status"],
            "{}",
            now,
            now,
        ),
    )


@router.post("/register")
def register(payload: RegisterRequest, request: Request, response: Response) -> dict[str, Any]:
    email = payload.email.strip().lower()
    username = payload.username.strip()
    display_name = payload.display_name.strip() or username
    user_id = f"usr_{uuid.uuid4().hex[:12]}"
    now = utc_now()

    with db_conn() as conn:
        exists = conn.execute(
            "SELECT id FROM users WHERE lower(email) = ? OR lower(username) = ?",
            (email, username.lower()),
        ).fetchone()
        if exists:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email or username already registered")

        user_count = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
        assigned_role = "admin" if (user_count == 0 or is_configured_admin_email(email)) else "engineer"

        conn.execute(
            """
            INSERT INTO users (id, email, username, display_name, password_hash, role, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (user_id, email, username, display_name, hash_password(payload.password), assigned_role, now),
        )
        _seed_welcome_project(conn, user_id)

    token = create_access_token(user_id, email)
    _set_session_cookie(response, token)
    user_obj = {
        "id": user_id,
        "email": email,
        "username": username,
        "display_name": display_name,
        "role": assigned_role,
        "created_at": now,
    }
    record_analytics_event(
        request=request,
        event_type="auth_register",
        event_name=f"register:{assigned_role}",
        path="/api/auth/register",
        user=user_obj,
    )
    return {"access_token": token, "user": user_obj}


@router.post("/login")
def login(payload: LoginRequest, request: Request, response: Response) -> dict[str, Any]:
    ident = payload.identifier.strip().lower()
    with db_conn() as conn:
        row = conn.execute(
            "SELECT * FROM users WHERE lower(email) = ? OR lower(username) = ?",
            (ident, ident),
        ).fetchone()

    if row is None or not verify_password(payload.password, row["password_hash"]):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid credentials")

    token = create_access_token(row["id"], row["email"])
    _set_session_cookie(response, token)
    user_obj = {
        "id": row["id"],
        "email": row["email"],
        "username": row["username"],
        "display_name": row["display_name"],
        "role": row["role"],
        "created_at": row["created_at"],
    }
    record_analytics_event(
        request=request,
        event_type="auth_login",
        event_name="login:success",
        path="/api/auth/login",
        user=user_obj,
    )
    return {"access_token": token, "user": user_obj}


@router.post("/logout")
def logout(response: Response) -> dict[str, Any]:
    response.delete_cookie(key=SESSION_COOKIE_NAME, path="/")
    return {"ok": True}


@router.get("/me")
def me(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return {"user": user}


@router.post("/openrouter/start")
def start_openrouter_oauth(
    request: Request,
    frontend_origin: str = Query(default=""),
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Generate official OpenRouter OAuth PKCE (S256) authorization URL."""
    state = secrets.token_urlsafe(24)
    verifier, challenge = generate_pkce_pair()
    now = datetime.now(timezone.utc)
    expires = now + timedelta(minutes=10)

    origin = frontend_origin.strip().rstrip("/") or get_frontend_base_url()
    # Callback points to backend public base URL (or incoming request base URL)
    backend_base = str(request.base_url).rstrip("/") if request.base_url else get_studio_base_url()
    callback_url = f"{backend_base}/api/auth/openrouter/callback?state={state}"

    with db_conn() as conn:
        conn.execute(
            """
            INSERT INTO oauth_states (state, user_id, provider_type, code_verifier, frontend_origin, created_at, expires_at)
            VALUES (?, ?, 'openrouter', ?, ?, ?, ?)
            """,
            (state, user["id"], verifier, origin, now.isoformat(), expires.isoformat()),
        )

    auth_query = urlencode({
        "callback_url": callback_url,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
    })
    return {
        "auth_url": f"https://openrouter.ai/auth?{auth_query}",
        "callback_url": callback_url,
        "state": state,
    }


@router.get("/openrouter/callback")
async def openrouter_oauth_callback(
    code: str = Query(...),
    state: str = Query(...),
) -> RedirectResponse:
    """Exchange OpenRouter PKCE auth code for a user-scoped API key and store encrypted."""
    with db_conn() as conn:
        row = conn.execute("SELECT * FROM oauth_states WHERE state = ?", (state,)).fetchone()
        if row is None:
            raise HTTPException(status_code=400, detail="Invalid or expired OAuth state")
        conn.execute("DELETE FROM oauth_states WHERE state = ?", (state,))

    if datetime.fromisoformat(row["expires_at"]) < datetime.now(timezone.utc):
        raise HTTPException(status_code=400, detail="OAuth state expired")

    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.post(
            "https://openrouter.ai/api/v1/auth/keys",
            json={
                "code": code,
                "code_verifier": row["code_verifier"],
                "code_challenge_method": "S256",
            },
        )
        if resp.status_code >= 400:
            origin = row["frontend_origin"].rstrip("/")
            return RedirectResponse(url=f"{origin}/?tab=providers&oauth=error")
        data = resp.json()
        api_key = str(data.get("key") or "")

    if not api_key:
        origin = row["frontend_origin"].rstrip("/")
        return RedirectResponse(url=f"{origin}/?tab=providers&oauth=empty_key")

    user_id = row["user_id"]
    now = utc_now()
    enc = encrypt_secret(api_key)
    hint = mask_secret(api_key)

    with db_conn() as conn:
        existing = conn.execute(
            "SELECT id FROM provider_configs WHERE user_id = ? AND provider_type = 'openrouter' AND auth_mode = 'oauth_pkce'",
            (user_id,),
        ).fetchone()
        has_any = conn.execute(
            "SELECT COUNT(*) AS c FROM provider_configs WHERE user_id = ?",
            (user_id,),
        ).fetchone()["c"]
        if existing:
            conn.execute(
                """
                UPDATE provider_configs
                SET api_key_enc = ?, api_key_hint = ?, last_status = 'oauth_connected', updated_at = ?
                WHERE id = ?
                """,
                (enc, hint, now, existing["id"]),
            )
        else:
            conn.execute(
                """
                INSERT INTO provider_configs (
                    id, user_id, name, provider_type, auth_mode, base_url,
                    api_key_enc, api_key_hint, default_model, extra_json,
                    is_default, is_enabled, last_status, created_at, updated_at
                ) VALUES (?, ?, 'OpenRouter (OAuth)', 'openrouter', 'oauth_pkce',
                          'https://openrouter.ai/api/v1', ?, ?, 'anthropic/claude-sonnet-4', '{}',
                          ?, 1, 'oauth_connected', ?, ?)
                """,
                (f"prv_{uuid.uuid4().hex[:10]}", user_id, enc, hint, 1 if has_any == 0 else 0, now, now),
            )

    origin = row["frontend_origin"].rstrip("/")
    return RedirectResponse(url=f"{origin}/?tab=providers&oauth=connected")
