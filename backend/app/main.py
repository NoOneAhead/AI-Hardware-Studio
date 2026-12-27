"""Main FastAPI application entry point for AI-Hardware-Studio."""

from __future__ import annotations

from contextlib import asynccontextmanager
from typing import AsyncIterator

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from . import __version__
from .config import FRONTEND_DIST_DIR, ensure_data_dirs
from .db import init_db
from .routers import agent, analytics, auth, pipelines, projects, providers


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    ensure_data_dirs()
    init_db()
    yield


app = FastAPI(
    title="AI-Hardware-Studio",
    version=__version__,
    description="AI-native full-stack hardware engineering web studio unifying AI-EDA, AI-MCAD, AI-FW, and optional OpenHardwareAtlas.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://127.0.0.1:5173",
        "http://localhost:5173",
        "http://127.0.0.1:8780",
        "http://localhost:8780",
        "https://nooneahead.github.io",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(providers.router)
app.include_router(projects.router)
app.include_router(pipelines.router)
app.include_router(agent.router)
app.include_router(analytics.router)


@app.get("/api/ping")
def ping() -> dict[str, str]:
    return {"status": "ok", "app": "AI-Hardware-Studio", "version": __version__}


# Serve built React SPA when frontend/dist exists
if FRONTEND_DIST_DIR.is_dir():
    assets_dir = FRONTEND_DIST_DIR / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str) -> FileResponse:
        candidate = (FRONTEND_DIST_DIR / full_path).resolve()
        if full_path and candidate.is_file() and candidate.is_relative_to(FRONTEND_DIST_DIR.resolve()):
            return FileResponse(str(candidate))
        return FileResponse(str(FRONTEND_DIST_DIR / "index.html"))
