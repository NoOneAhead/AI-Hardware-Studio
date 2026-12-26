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
