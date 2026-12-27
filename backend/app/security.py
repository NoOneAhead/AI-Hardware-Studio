"""Authentication, password hashing, JWT cookies, and encrypted API-key storage."""

from __future__ import annotations

import base64
import hashlib
import hmac
import ipaddress
import os
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

import jwt
from cryptography.fernet import Fernet, InvalidToken
from fastapi import Cookie, Depends, Header, HTTPException, Request, status

from .config import load_or_create_master_secret
from .db import db_conn


SESSION_COOKIE_NAME = "studio_session"
JWT_ALGORITHM = "HS256"
JWT_EXPIRE_DAYS = 7
PBKDF2_ITERATIONS = 260_000


def _fernet() -> Fernet:
    master = load_or_create_master_secret()
    fkey = base64.urlsafe_b64encode(hashlib.sha256(b"studio-fernet-v1:" + master).digest())
    return Fernet(fkey)


def _jwt_secret() -> bytes:
    master = load_or_create_master_secret()
    return hashlib.sha256(b"studio-jwt-v1:" + master).digest()


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PBKDF2_ITERATIONS)
    return f"pbkdf2_sha256${PBKDF2_ITERATIONS}${base64.b64encode(salt).decode()}${base64.b64encode(dk).decode()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        algo, iters_s, salt_b64, dk_b64 = stored.split("$", 3)
        if algo != "pbkdf2_sha256":
            return False
        salt = base64.b64decode(salt_b64)
        expected = base64.b64decode(dk_b64)
        actual = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, int(iters_s))
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def encrypt_secret(plain: str) -> str:
    if not plain:
        return ""
    return _fernet().encrypt(plain.encode("utf-8")).decode("ascii")


def decrypt_secret(token: str) -> str:
    if not token:
        return ""
    try:
        return _fernet().decrypt(token.encode("ascii")).decode("utf-8")
    except InvalidToken:
        return ""


def mask_secret(plain: str) -> str:
    s = (plain or "").strip()
    if not s:
        return ""
    if len(s) <= 8:
        return s[:2] + "••••" + s[-2:] if len(s) >= 4 else "••••"
    return f"{s[:6]}••••{s[-4:]}"


def create_access_token(user_id: str, email: str) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": user_id,
        "email": email,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(days=JWT_EXPIRE_DAYS)).timestamp()),
    }
    return jwt.encode(payload, _jwt_secret(), algorithm=JWT_ALGORITHM)


def decode_access_token(token: str) -> dict[str, Any]:
    try:
        return jwt.decode(token, _jwt_secret(), algorithms=[JWT_ALGORITHM])
    except jwt.PyJWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired session token",
        ) from exc


def get_current_user(
    authorization: str | None = Header(default=None),
    studio_session: str | None = Cookie(default=None),
) -> dict[str, Any]:
    token: str | None = None
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip()
    elif studio_session:
        token = studio_session.strip()

    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")

    claims = decode_access_token(token)
    user_id = claims.get("sub")
    with db_conn() as conn:
        row = conn.execute(
            "SELECT id, email, username, display_name, role, created_at FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()
    if row is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
    return dict(row)


def get_optional_user(
    authorization: str | None = Header(default=None),
    studio_session: str | None = Cookie(default=None),
) -> dict[str, Any] | None:
    token: str | None = None
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip()
    elif studio_session:
        token = studio_session.strip()
    if not token:
        return None
    try:
        claims = jwt.decode(token, _jwt_secret(), algorithms=[JWT_ALGORITHM])
    except jwt.PyJWTError:
        return None
    user_id = claims.get("sub")
    if not user_id:
        return None
    with db_conn() as conn:
        row = conn.execute(
            "SELECT id, email, username, display_name, role, created_at FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()
    return dict(row) if row is not None else None


def require_admin(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    if user.get("role") != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin privileges required to access analytics dashboard",
        )
    return user


def is_configured_admin_email(email: str) -> bool:
    raw = os.environ.get("STUDIO_ADMIN_EMAILS", "").strip()
    if not raw:
        return False
    allowed = {e.strip().lower() for e in raw.split(",") if e.strip()}
    return email.strip().lower() in allowed


def extract_client_ip(request: Request) -> str:
    for hdr in ("cf-connecting-ip", "x-real-ip", "x-forwarded-for"):
        val = request.headers.get(hdr, "").strip()
        if val:
            first = val.split(",", 1)[0].strip()
            if first:
                return first[:64]
    if request.client and request.client.host:
        return str(request.client.host)[:64]
    return "unknown"


def mask_ip_address(ip_str: str) -> str:
    s = (ip_str or "").strip()
    if not s or s == "unknown":
        return "unknown"
    try:
        ip_obj = ipaddress.ip_address(s)
        if isinstance(ip_obj, ipaddress.IPv4Address):
            parts = s.split(".")
            return f"{parts[0]}.{parts[1]}.{parts[2]}.*"
        # IPv6: preserve first 3 hextets
        exploded = ip_obj.exploded.split(":")
        return f"{exploded[0]}:{exploded[1]}:{exploded[2]}::*"
    except ValueError:
        return s[:6] + ".*" if len(s) > 6 else "***"


def detect_device_type(user_agent: str) -> str:
    ua = (user_agent or "").lower()
    if not ua:
        return "unknown"
    if any(k in ua for k in ("bot", "crawler", "spider", "curl", "python-httpx", "headless")):
        return "bot"
    if any(k in ua for k in ("ipad", "tablet")):
        return "tablet"
    if any(k in ua for k in ("iphone", "android", "mobile")):
        return "mobile"
    return "desktop"


def generate_pkce_pair() -> tuple[str, str]:
    """Generate RFC 7636 S256 PKCE code_verifier and code_challenge for OpenRouter OAuth."""
    verifier = base64.urlsafe_b64encode(secrets.token_bytes(48)).decode("ascii").rstrip("=")
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    challenge = base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")
    return verifier, challenge
