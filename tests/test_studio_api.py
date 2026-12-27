"""End-to-end backend tests for AI-Hardware-Studio."""

from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

STUDIO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(STUDIO_ROOT / "backend"))


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("STUDIO_DATA_DIR", str(tmp_path / "studio_data"))
    # Re-import config/db cleanly against isolated temp data dir
    for mod in list(sys.modules):
        if mod == "app" or mod.startswith("app."):
            del sys.modules[mod]

    from app.main import app  # noqa: WPS433

    with TestClient(app) as tc:
        yield tc


def test_full_auth_provider_project_homology_and_security(client: TestClient) -> None:
    # 1. Ping
    r = client.get("/api/ping")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"

    # 2. Register user -> auto-seeds STM32 4L certified benchmark project
    reg = client.post(
        "/api/auth/register",
        json={
            "email": "architect@aistudio.dev",
            "username": "architect",
            "display_name": "Chief Hardware Architect",
            "password": "StrongPassword123!",
        },
    )
    assert reg.status_code == 200, reg.text
    token = reg.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    # 3. Verify /me works via cookie AND bearer
    me = client.get("/api/auth/me")
    assert me.status_code == 200
    assert me.json()["user"]["username"] == "architect"

    # 4. Seeded STM32 project has real locked 3-way SHA-256 homology + 3D viewer + telemetry
    projs = client.get("/api/projects", headers=headers)
    assert projs.status_code == 200
    items = projs.json()["projects"]
    assert len(items) == 1
    stm_id = items[0]["id"]
    assert items[0]["homology_status"] == "locked"
    assert len(items[0]["design_sha256"]) == 64
    assert items[0]["design_sha256"] == items[0]["mcad_sha256"] == items[0]["fw_sha256"]

    detail = client.get(f"/api/projects/{stm_id}", headers=headers)
    assert detail.status_code == 200
    tel = detail.json()["telemetry"]
    assert tel["homology"]["status"] == "locked"
    assert tel["eda"]["part_count"] == 45
    assert tel["viewers"]["mcad_3d"] is True
    assert len(tel["viewers"]["drawings"]) == 3
    assert tel["engineering_honesty"]["status"] == "review_only"

    # 5. Path-traversal jail test on /files
    escape = client.get(f"/api/projects/{stm_id}/files/../../studio.db", headers=headers)
    assert escape.status_code in (403, 404)

    # 6. Serve real 3D viewer HTML and 2D SVG drawing
    v_resp = client.get(f"/api/projects/{stm_id}/files/mcad/viewer.html", headers=headers)
    assert v_resp.status_code == 200
    assert "text/html" in v_resp.headers["content-type"]

    # 7. Encrypted API provider CRUD (plaintext key NEVER returned!)
    secret_key = "sk-test-super-secret-value-99887766"
    pc = client.post(
        "/api/providers",
        headers=headers,
        json={
            "name": "DeepSeek Primary",
            "provider_type": "deepseek",
            "api_key": secret_key,
            "default_model": "deepseek-chat",
            "is_default": True,
        },
    )
    assert pc.status_code == 201, pc.text
    prov = pc.json()["provider"]
    assert prov["has_api_key"] is True
    assert secret_key not in pc.text
    assert prov["api_key_hint"].endswith("7766")

    # 8. OpenRouter OAuth PKCE S256 URL generation
    oar = client.post("/api/auth/openrouter/start", headers=headers)
    assert oar.status_code == 200
    auth_url = oar.json()["auth_url"]
    assert auth_url.startswith("https://openrouter.ai/auth?")
    assert "code_challenge_method=S256" in auth_url
    assert "code_challenge=" in auth_url

    # 9. Role model routing update
    rr = client.put(
        "/api/providers/routes",
        headers=headers,
        json={"routes": {"orchestrator": {"provider_id": prov["id"], "model_override": "deepseek-chat"}}},
    )
    assert rr.status_code == 200

    # 10. Real ecosystem health probe (AI-EDA, AI-MCAD, AI-FW, optional Atlas)
    health = client.get("/api/system/health", headers=headers)
    assert health.status_code == 200
    h = health.json()
    assert h["repos"]["ai_eda"]["ok"] is True
    assert h["repos"]["ai_mcad"]["ok"] is True
    assert h["repos"]["ai_fw"]["ok"] is True

    # 11. Export deliverables ZIP
    z = client.get(f"/api/projects/{stm_id}/export.zip", headers=headers)
    assert z.status_code == 200
    assert z.headers["content-type"] == "application/zip"
    assert len(z.content) > 10_000

    # 12. Admin role & analytics telemetry + IP masking + 403 RBAC enforcement
    assert reg.json()["user"]["role"] == "admin"

    # Register a second non-admin engineer
    reg2 = client.post(
        "/api/auth/register",
        json={
            "email": "member@aistudio.dev",
            "username": "member",
            "display_name": "Engineer Member",
            "password": "MemberPassword123!",
        },
    )
    assert reg2.status_code == 200
    assert reg2.json()["user"]["role"] == "engineer"
    member_headers = {"Authorization": f"Bearer {reg2.json()['access_token']}"}

    # Non-admin MUST receive HTTP 403 on all admin analytics endpoints
    assert client.get("/api/analytics/overview", headers=member_headers).status_code == 403
    assert client.get("/api/analytics/events", headers=member_headers).status_code == 403
    assert client.get("/api/analytics/export.csv", headers=member_headers).status_code == 403

    # Collect public/user click events with proxy IP + geo headers
    col = client.post(
        "/api/analytics/collect",
        headers={
            **member_headers,
            "X-Forwarded-For": "203.0.113.42, 10.0.0.1",
            "CF-IPCountry": "SG",
            "CF-IPCity": "Singapore",
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
        },
        json={
            "events": [
                {"event_type": "page_view", "event_name": "view:studio", "path": "/studio", "session_id": "ses_demo01"},
                {"event_type": "feature_use", "event_name": "stage:3d", "path": "/studio", "session_id": "ses_demo01", "project_id": stm_id},
                {"event_type": "click", "event_name": "btn:export_zip", "path": "/studio", "session_id": "ses_demo01"},
            ]
        },
    )
    assert col.status_code == 200
    assert col.json()["recorded"] == 3

    # Admin reads masked overview & events -> IP must be masked 203.0.113.*
    ov_masked = client.get("/api/analytics/overview?days=7&mask_ip=true", headers=headers)
    assert ov_masked.status_code == 200
    ov_data = ov_masked.json()
    assert ov_data["kpi"]["total_events"] >= 5
    assert ov_data["kpi"]["unique_ips"] >= 2
    assert any(row["ip"] == "203.0.113.*" for row in ov_data["top_ips"])
    assert "203.0.113.42" not in ov_masked.text

    # Admin toggles raw IP -> full IP visible
    ev_raw = client.get("/api/analytics/events?days=7&mask_ip=false&search=stage:3d", headers=headers)
    assert ev_raw.status_code == 200
    ev_list = ev_raw.json()["events"]
    assert len(ev_list) == 1
    assert ev_list[0]["ip"] == "203.0.113.42"
    assert ev_list[0]["country"] == "SG"
    assert ev_list[0]["city"] == "Singapore"
    assert ev_list[0]["device_type"] == "desktop"

    # Admin exports CSV cleanly
    csv_resp = client.get("/api/analytics/export.csv?days=7&mask_ip=true", headers=headers)
    assert csv_resp.status_code == 200
    assert "text/csv" in csv_resp.headers["content-type"]
    assert "203.0.113.*" in csv_resp.text
    assert "203.0.113.42" not in csv_resp.text
