"""Analytics & visitor telemetry router (admin-only dashboard + public event collector)."""

from __future__ import annotations

import csv
import io
import json
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Depends, Query, Request, Response

from ..db import db_conn, utc_now
from ..schemas import AnalyticsCollectRequest
from ..security import (
    detect_device_type,
    extract_client_ip,
    get_optional_user,
    mask_ip_address,
    require_admin,
)

router = APIRouter(prefix="/api/analytics", tags=["analytics"])


def record_analytics_event(
    *,
    request: Request | None = None,
    event_type: str,
    event_name: str,
    path: str = "",
    user: dict[str, Any] | None = None,
    session_id: str = "",
    project_id: str = "",
    referrer: str = "",
    duration_ms: int | None = None,
    meta: dict[str, Any] | None = None,
) -> None:
    """Persist one analytics event safely with real timestamp, IP, masked IP, and device info."""
    ip = extract_client_ip(request) if request is not None else "internal"
    ip_masked = mask_ip_address(ip)
    ua = request.headers.get("user-agent", "")[:320] if request is not None else ""
    device = detect_device_type(ua)
    country = (
        request.headers.get("cf-ipcountry", "")
        or request.headers.get("x-vercel-ip-country", "")
        or ("LOCAL" if ip in ("127.0.0.1", "::1", "testclient") else "")
    )[:16]
    city = (
        request.headers.get("cf-ipcity", "")
        or request.headers.get("x-vercel-ip-city", "")
    )[:64]

    uid = str((user or {}).get("id") or "")
    uname = str((user or {}).get("username") or "")
    now = utc_now()

    with db_conn() as conn:
        conn.execute(
            """
            INSERT INTO analytics_events (
                created_at, event_type, event_name, path, user_id, username,
                session_id, project_id, ip_address, ip_masked, country, city,
                user_agent, device_type, referrer, duration_ms, meta_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                now,
                event_type[:48],
                event_name[:120],
                path[:240],
                uid[:64],
                uname[:64],
                (session_id or uid or ip)[:80],
                project_id[:64],
                ip[:64],
                ip_masked[:64],
                country,
                city,
                ua,
                device,
                referrer[:240],
                duration_ms,
                json.dumps(meta or {}, ensure_ascii=False)[:2000],
            ),
        )


@router.post("/collect")
def collect_events(
    payload: AnalyticsCollectRequest,
    request: Request,
    user: dict[str, Any] | None = Depends(get_optional_user),
) -> dict[str, Any]:
    """Ingest one or a batch of real frontend telemetry events."""
    items = payload.events if payload.events else []
    if not items and payload.event_type and payload.event_name:
        items = [payload]  # type: ignore[list-item]

    recorded = 0
    for item in items[:50]:
        ev_type = getattr(item, "event_type", None) or "click"
        ev_name = getattr(item, "event_name", None) or "unknown"
        record_analytics_event(
            request=request,
            event_type=str(ev_type),
            event_name=str(ev_name),
            path=str(getattr(item, "path", "") or ""),
            user=user,
            session_id=str(getattr(item, "session_id", "") or ""),
            project_id=str(getattr(item, "project_id", "") or ""),
            referrer=str(getattr(item, "referrer", "") or ""),
            duration_ms=getattr(item, "duration_ms", None),
            meta=getattr(item, "meta", None) or {},
        )
        recorded += 1

    return {"ok": True, "recorded": recorded}


def _cutoff_iso(days: int) -> str:
    return (datetime.now(timezone.utc) - timedelta(days=max(1, min(days, 365)))).isoformat()


def _today_start_iso() -> str:
    now = datetime.now(timezone.utc)
    return now.replace(hour=0, minute=0, second=0, microsecond=0).isoformat()


@router.get("/overview")
def analytics_overview(
    days: int = Query(default=7, ge=1, le=365),
    mask_ip: bool = Query(default=True),
    _admin: dict[str, Any] = Depends(require_admin),
) -> dict[str, Any]:
    cutoff = _cutoff_iso(days)
    today_start = _today_start_iso()
    ip_col = "ip_masked" if mask_ip else "ip_address"

    with db_conn() as conn:
        kpi = conn.execute(
            """
            SELECT
                COUNT(*) AS total_events,
                SUM(CASE WHEN event_type = 'page_view' THEN 1 ELSE 0 END) AS page_views,
                SUM(CASE WHEN event_type IN ('click', 'feature_use') THEN 1 ELSE 0 END) AS interactions,
                SUM(CASE WHEN event_type IN ('pipeline_run', 'agent_chat') THEN 1 ELSE 0 END) AS compute_actions,
                COUNT(DISTINCT CASE WHEN session_id != '' THEN session_id ELSE ip_address END) AS unique_visitors,
                COUNT(DISTINCT ip_address) AS unique_ips,
                COUNT(DISTINCT CASE WHEN user_id != '' THEN user_id END) AS active_users
            FROM analytics_events
            WHERE created_at >= ?
            """,
            (cutoff,),
        ).fetchone()

        today = conn.execute(
            """
            SELECT
                COUNT(*) AS today_events,
                COUNT(DISTINCT ip_address) AS today_unique_ips,
                COUNT(DISTINCT CASE WHEN session_id != '' THEN session_id ELSE ip_address END) AS today_visitors
            FROM analytics_events
            WHERE created_at >= ?
            """,
            (today_start,),
        ).fetchone()

        # Time series: hourly when days == 1, daily when days > 1
        bucket_len = 13 if days == 1 else 10
        series_rows = conn.execute(
            f"""
            SELECT
                substr(created_at, 1, {bucket_len}) AS bucket,
                COUNT(*) AS events,
                SUM(CASE WHEN event_type = 'page_view' THEN 1 ELSE 0 END) AS page_views,
                COUNT(DISTINCT ip_address) AS unique_ips
            FROM analytics_events
            WHERE created_at >= ?
            GROUP BY bucket
            ORDER BY bucket ASC
            """,
            (cutoff,),
        ).fetchall()

        top_events = conn.execute(
            """
            SELECT event_type, event_name, COUNT(*) AS count, COUNT(DISTINCT ip_address) AS unique_ips
            FROM analytics_events
            WHERE created_at >= ?
            GROUP BY event_type, event_name
            ORDER BY count DESC
            LIMIT 12
            """,
            (cutoff,),
        ).fetchall()

        devices = conn.execute(
            """
            SELECT device_type, COUNT(*) AS count
            FROM analytics_events
            WHERE created_at >= ?
            GROUP BY device_type
            ORDER BY count DESC
            """,
            (cutoff,),
        ).fetchall()

        countries = conn.execute(
            """
            SELECT CASE WHEN country = '' THEN 'UNKNOWN' ELSE country END AS country, COUNT(*) AS count, COUNT(DISTINCT ip_address) AS unique_ips
            FROM analytics_events
            WHERE created_at >= ?
            GROUP BY country
            ORDER BY count DESC
            LIMIT 10
            """,
            (cutoff,),
        ).fetchall()

        top_ips = conn.execute(
            f"""
            SELECT
                {ip_col} AS ip,
                MAX(country) AS country,
                MAX(city) AS city,
                COUNT(*) AS hits,
                COUNT(DISTINCT event_name) AS actions,
                MAX(username) AS last_user,
                MAX(created_at) AS last_seen
            FROM analytics_events
            WHERE created_at >= ?
            GROUP BY ip_address
            ORDER BY hits DESC
            LIMIT 15
            """,
            (cutoff,),
        ).fetchall()

    return {
        "days": days,
        "mask_ip": mask_ip,
        "source": "backend_sqlite",
        "kpi": {
            "total_events": int(kpi["total_events"] or 0),
            "page_views": int(kpi["page_views"] or 0),
            "interactions": int(kpi["interactions"] or 0),
            "compute_actions": int(kpi["compute_actions"] or 0),
            "unique_visitors": int(kpi["unique_visitors"] or 0),
            "unique_ips": int(kpi["unique_ips"] or 0),
            "active_users": int(kpi["active_users"] or 0),
            "today_events": int(today["today_events"] or 0),
            "today_unique_ips": int(today["today_unique_ips"] or 0),
            "today_visitors": int(today["today_visitors"] or 0),
        },
        "series": [dict(r) for r in series_rows],
        "top_events": [dict(r) for r in top_events],
        "devices": [dict(r) for r in devices],
        "countries": [dict(r) for r in countries],
        "top_ips": [dict(r) for r in top_ips],
    }


@router.get("/events")
def list_analytics_events(
    days: int = Query(default=7, ge=1, le=365),
    limit: int = Query(default=80, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    event_type: str = Query(default=""),
    search: str = Query(default=""),
    mask_ip: bool = Query(default=True),
    _admin: dict[str, Any] = Depends(require_admin),
) -> dict[str, Any]:
    cutoff = _cutoff_iso(days)
    where = ["created_at >= ?"]
    params: list[Any] = [cutoff]

    if event_type.strip():
        where.append("event_type = ?")
        params.append(event_type.strip())
    if search.strip():
        q = f"%{search.strip()}%"
        where.append("(event_name LIKE ? OR ip_address LIKE ? OR ip_masked LIKE ? OR username LIKE ? OR path LIKE ?)")
        params.extend([q, q, q, q, q])

    where_sql = " AND ".join(where)
    ip_col = "ip_masked" if mask_ip else "ip_address"

    with db_conn() as conn:
        total = conn.execute(f"SELECT COUNT(*) FROM analytics_events WHERE {where_sql}", params).fetchone()[0]
        rows = conn.execute(
            f"""
            SELECT
                id, created_at, event_type, event_name, path, user_id, username,
                session_id, project_id, {ip_col} AS ip, country, city,
                device_type, user_agent, referrer, duration_ms, meta_json
            FROM analytics_events
            WHERE {where_sql}
            ORDER BY id DESC
            LIMIT ? OFFSET ?
            """,
            (*params, limit, offset),
        ).fetchall()

    events = []
    for r in rows:
        d = dict(r)
        try:
            d["meta"] = json.loads(d.pop("meta_json") or "{}")
        except Exception:
            d["meta"] = {}
        events.append(d)

    return {"total": total, "limit": limit, "offset": offset, "mask_ip": mask_ip, "events": events}


@router.get("/export.csv")
def export_analytics_csv(
    days: int = Query(default=30, ge=1, le=365),
    mask_ip: bool = Query(default=True),
    _admin: dict[str, Any] = Depends(require_admin),
) -> Response:
    cutoff = _cutoff_iso(days)
    ip_col = "ip_masked" if mask_ip else "ip_address"

    with db_conn() as conn:
        rows = conn.execute(
            f"""
            SELECT
                id, created_at, event_type, event_name, path, username,
                session_id, project_id, {ip_col} AS ip, country, city,
                device_type, duration_ms, meta_json
            FROM analytics_events
            WHERE created_at >= ?
            ORDER BY id DESC
            LIMIT 10000
            """,
            (cutoff,),
        ).fetchall()

    buf = io.StringIO()
    buf.write("\ufeff")  # UTF-8 BOM for clean Excel opening
    writer = csv.writer(buf)
    writer.writerow([
        "id", "created_at_utc", "event_type", "event_name", "path", "username",
        "session_id", "project_id", "ip", "country", "city", "device_type", "duration_ms", "meta_json",
    ])
    for r in rows:
        writer.writerow([r[i] for i in range(len(r))])

    return Response(
        content=buf.getvalue().encode("utf-8"),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="studio-analytics-{days}d.csv"'},
    )
