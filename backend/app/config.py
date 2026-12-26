"""Portable configuration and sibling-repository discovery for AI-Hardware-Studio."""

from __future__ import annotations

import base64
import hashlib
import os
import secrets
import sys
from dataclasses import dataclass
from pathlib import Path


STUDIO_ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = Path(os.environ.get("STUDIO_DATA_DIR", str(STUDIO_ROOT / ".studio_data"))).resolve()
WORKSPACES_DIR = DATA_DIR / "workspaces"
DB_PATH = DATA_DIR / "studio.db"
MASTER_KEY_PATH = DATA_DIR / ".master.key"
FRONTEND_DIST_DIR = STUDIO_ROOT / "frontend" / "dist"


def _discover_repo(env_name: str, sibling_name: str) -> Path:
    env_val = os.environ.get(env_name, "").strip()
    if env_val:
        return Path(env_val).resolve()
    return (STUDIO_ROOT.parent / sibling_name).resolve()


@dataclass(frozen=True)
class RepoPaths:
    eda_root: Path
    mcad_root: Path
    fw_root: Path
    atlas_root: Path
    python_exe: str
    atlas_python_exe: str | None
    aieda_exe: Path | None

    @property
    def atlas_available(self) -> bool:
        return self.atlas_root.is_dir() and self.atlas_python_exe is not None


def get_repo_paths() -> RepoPaths:
    eda_root = _discover_repo("AIEDA_ROOT", "AI-EDA")
    mcad_root = _discover_repo("AIMCAD_ROOT", "AI-MCAD")
    fw_root = _discover_repo("AIFW_ROOT", "AI-FW")
    atlas_root = _discover_repo("OPENHARDWARE_ATLAS_ROOT", "OpenHardwareAtlas")

    python_exe = os.environ.get("STUDIO_PYTHON_EXE", sys.executable)

    # Locate AI-EDA release binary
    aieda_candidates = [
        eda_root / "target" / "release" / "aieda.exe",
        eda_root / "target" / "release" / "aieda",
        eda_root / "dist" / "aieda.exe",
    ]
    aieda_exe = next((p for p in aieda_candidates if p.is_file()), None)

    # Locate optional OpenHardwareAtlas Python interpreter
    atlas_candidates = [
        atlas_root / ".venv" / "Scripts" / "python.exe",
        atlas_root / ".venv" / "bin" / "python",
    ]
    atlas_python: str | None = None
    for cand in atlas_candidates:
        if cand.is_file():
            atlas_python = str(cand)
            break
    if atlas_python is None and (atlas_root / "atlas" / "__init__.py").is_file():
        atlas_python = python_exe

    return RepoPaths(
        eda_root=eda_root,
        mcad_root=mcad_root,
        fw_root=fw_root,
        atlas_root=atlas_root,
        python_exe=python_exe,
        atlas_python_exe=atlas_python,
        aieda_exe=aieda_exe,
    )


def ensure_data_dirs() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    WORKSPACES_DIR.mkdir(parents=True, exist_ok=True)


def load_or_create_master_secret() -> bytes:
    """Return a stable 32-byte master secret for JWT signing and API-key encryption."""
    env_secret = os.environ.get("STUDIO_SECRET_KEY", "").strip()
    if env_secret:
        return hashlib.sha256(env_secret.encode("utf-8")).digest()

    ensure_data_dirs()
    if MASTER_KEY_PATH.is_file():
        raw = MASTER_KEY_PATH.read_text("utf-8").strip()
        if raw:
            return base64.urlsafe_b64decode(raw.encode("ascii"))

    secret = secrets.token_bytes(32)
    MASTER_KEY_PATH.write_text(base64.urlsafe_b64encode(secret).decode("ascii"), encoding="utf-8")
    return secret


def get_studio_base_url() -> str:
    return os.environ.get("STUDIO_PUBLIC_URL", "http://127.0.0.1:8780").rstrip("/")


def get_frontend_base_url() -> str:
    return os.environ.get("STUDIO_FRONTEND_URL", get_studio_base_url()).rstrip("/")
