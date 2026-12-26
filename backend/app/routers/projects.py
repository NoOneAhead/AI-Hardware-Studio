"""Hardware projects, benchmark template seeding, artifact serving, and ZIP export router."""

from __future__ import annotations

import json
import mimetypes
import re
import shutil
import uuid
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Response, status
from fastapi.responses import FileResponse

from ..config import WORKSPACES_DIR
from ..db import db_conn, utc_now
from ..schemas import BoardSpecSaveRequest, ProjectCreateRequest, ProjectUpdateRequest
from ..security import get_current_user
from ..services.repo_bridge import (
    BENCHMARK_TEMPLATES,
    build_workspace_zip_bytes,
    collect_project_telemetry,
    compute_project_homology,
    list_workspace_files,
    resolve_jailed_path,
    seed_project_workspace,
)

router = APIRouter(prefix="/api/projects", tags=["projects"])


def _slugify(name: str) -> str:
    s = re.sub(r"[^a-zA-Z0-9]+", "-", name.strip().lower()).strip("-")
    return s[:48] or f"board-{uuid.uuid4().hex[:6]}"


def _get_owned_project(conn: Any, project_id: str, user_id: str) -> dict[str, Any]:
    row = conn.execute(
        "SELECT * FROM projects WHERE id = ? AND user_id = ?",
        (project_id, user_id),
    ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Project not found")
    return dict(row)


def _sync_project_homology_row(conn: Any, project: dict[str, Any]) -> dict[str, Any]:
    ws = Path(project["workspace_path"])
    hom = compute_project_homology(ws)
    if (
        hom["design_sha256"] != project["design_sha256"]
        or hom["mcad_sha256"] != project["mcad_sha256"]
        or hom["fw_sha256"] != project["fw_sha256"]
        or hom["status"] != project["homology_status"]
    ):
        now = utc_now()
        conn.execute(
            """
            UPDATE projects
            SET design_sha256 = ?, mcad_sha256 = ?, fw_sha256 = ?, homology_status = ?, updated_at = ?
            WHERE id = ?
            """,
            (hom["design_sha256"], hom["mcad_sha256"], hom["fw_sha256"], hom["status"], now, project["id"]),
        )
        project["design_sha256"] = hom["design_sha256"]
        project["mcad_sha256"] = hom["mcad_sha256"]
        project["fw_sha256"] = hom["fw_sha256"]
        project["homology_status"] = hom["status"]
        project["updated_at"] = now
    return hom


@router.get("/templates")
def get_templates() -> dict[str, Any]:
    return {"templates": BENCHMARK_TEMPLATES}


@router.get("")
def list_projects(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    with db_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM projects WHERE user_id = ? ORDER BY updated_at DESC",
            (user["id"],),
        ).fetchall()
        projects = []
        for r in rows:
            p = dict(r)
            _sync_project_homology_row(conn, p)
            ws = Path(p["workspace_path"])
            p["has_3d_viewer"] = (ws / "mcad" / "viewer.html").is_file() or (ws / "eda" / "pcb_3d.html").is_file()
            projects.append(p)
    return {"projects": projects}


@router.post("", status_code=status.HTTP_201_CREATED)
def create_project(
    payload: ProjectCreateRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    proj_id = f"prj_{uuid.uuid4().hex[:10]}"
    ws = (WORKSPACES_DIR / user["id"] / proj_id).resolve()
    seed_info = seed_project_workspace(ws, payload.template_id)
    hom = compute_project_homology(ws)
    now = utc_now()
    slug = _slugify(payload.name)

    with db_conn() as conn:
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
                user["id"],
                payload.name.strip(),
                slug,
                payload.description.strip(),
                seed_info["template_id"],
                seed_info["board_type"],
                "verified" if hom["status"] == "locked" else "active",
                str(ws),
                hom["design_sha256"],
                hom["mcad_sha256"],
                hom["fw_sha256"],
                hom["status"],
                json.dumps({"copied": seed_info["copied"]}),
                now,
                now,
            ),
        )
        proj = _get_owned_project(conn, proj_id, user["id"])

    return {"project": proj, "telemetry": collect_project_telemetry(ws)}


@router.get("/{project_id}")
def get_project_detail(
    project_id: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    with db_conn() as conn:
        proj = _get_owned_project(conn, project_id, user["id"])
        _sync_project_homology_row(conn, proj)
        runs = conn.execute(
            """
            SELECT id, stage, status, summary_json, started_at, finished_at, duration_ms
            FROM pipeline_runs WHERE project_id = ? ORDER BY started_at DESC LIMIT 20
            """,
            (project_id,),
        ).fetchall()

    ws = Path(proj["workspace_path"])
    telemetry = collect_project_telemetry(ws)
    return {
        "project": proj,
        "telemetry": telemetry,
        "runs": [
            {**dict(r), "summary": json.loads(r["summary_json"] or "{}")}
            for r in runs
        ],
    }


@router.patch("/{project_id}")
def update_project(
    project_id: str,
    payload: ProjectUpdateRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    with db_conn() as conn:
        proj = _get_owned_project(conn, project_id, user["id"])
        name = payload.name.strip() if payload.name is not None else proj["name"]
        desc = payload.description.strip() if payload.description is not None else proj["description"]
        now = utc_now()
        conn.execute(
            "UPDATE projects SET name = ?, description = ?, updated_at = ? WHERE id = ?",
            (name, desc, now, project_id),
        )
        updated = _get_owned_project(conn, project_id, user["id"])
    return {"project": updated}


@router.delete("/{project_id}")
def delete_project(
    project_id: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    with db_conn() as conn:
        proj = _get_owned_project(conn, project_id, user["id"])
        conn.execute("DELETE FROM projects WHERE id = ? AND user_id = ?", (project_id, user["id"]))
    ws = Path(proj["workspace_path"])
    if ws.is_dir() and ws.resolve().is_relative_to(WORKSPACES_DIR.resolve()):
        shutil.rmtree(ws, ignore_errors=True)
    return {"ok": True}


@router.get("/{project_id}/files")
def get_workspace_files(
    project_id: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    with db_conn() as conn:
        proj = _get_owned_project(conn, project_id, user["id"])
    return {"files": list_workspace_files(Path(proj["workspace_path"]))}


@router.get("/{project_id}/files/{file_path:path}")
def serve_workspace_file(
    project_id: str,
    file_path: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> FileResponse:
    with db_conn() as conn:
        proj = _get_owned_project(conn, project_id, user["id"])
    ws = Path(proj["workspace_path"])
    try:
        target = resolve_jailed_path(ws, file_path)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Artifact not found")

    mime, _ = mimetypes.guess_type(str(target))
    ext = target.suffix.lower()
    if ext == ".svg":
        mime = "image/svg+xml"
    elif ext == ".html":
        mime = "text/html; charset=utf-8"
    elif ext in (".h", ".c", ".dts", ".overlay", ".cfg", ".S", ".ld", ".dxf", ".csv"):
        mime = "text/plain; charset=utf-8"
    return FileResponse(str(target), media_type=mime or "application/octet-stream")


@router.put("/{project_id}/spec")
def save_board_spec(
    project_id: str,
    payload: BoardSpecSaveRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    try:
        parsed = json.loads(payload.content)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid JSON: {exc}") from exc

    with db_conn() as conn:
        proj = _get_owned_project(conn, project_id, user["id"])
        ws = Path(proj["workspace_path"])
        req_path = ws / "eda" / "request.json"
        req_path.parent.mkdir(parents=True, exist_ok=True)
        req_path.write_text(json.dumps(parsed, indent=2, ensure_ascii=False), encoding="utf-8")
        hom = _sync_project_homology_row(conn, proj)

    return {"ok": True, "path": "eda/request.json", "homology": hom}


@router.get("/{project_id}/export.zip")
def export_project_zip(
    project_id: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> Response:
    with db_conn() as conn:
        proj = _get_owned_project(conn, project_id, user["id"])
    ws = Path(proj["workspace_path"])
    data = build_workspace_zip_bytes(ws)
    fname = f"{proj['slug']}-deliverables.zip"
    return Response(
        content=data,
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )
