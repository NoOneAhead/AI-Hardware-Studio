"""Pydantic schemas for AI-Hardware-Studio API."""

from __future__ import annotations

from typing import Any, Literal
from pydantic import BaseModel, Field


# --- Auth ---

class RegisterRequest(BaseModel):
    email: str = Field(min_length=3, max_length=160)
    username: str = Field(min_length=2, max_length=48, pattern=r"^[a-zA-Z0-9_.-]+$")
    display_name: str = Field(default="", max_length=80)
    password: str = Field(min_length=6, max_length=128)


class LoginRequest(BaseModel):
    identifier: str = Field(min_length=2, max_length=160, description="Email or username")
    password: str = Field(min_length=1, max_length=128)


class UserResponse(BaseModel):
    id: str
    email: str
    username: str
    display_name: str
    role: str
    created_at: str


# --- Providers / Model Config ---

ProviderType = Literal[
    "openrouter",
    "openai",
    "anthropic",
    "gemini",
    "deepseek",
    "siliconflow",
    "ollama",
    "openai_compatible",
]


class ProviderCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    provider_type: ProviderType
    base_url: str = Field(default="", max_length=300)
    api_key: str = Field(default="", max_length=512)
    default_model: str = Field(min_length=1, max_length=160)
    is_default: bool = False
    extra: dict[str, Any] = Field(default_factory=dict)


class ProviderUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    base_url: str | None = Field(default=None, max_length=300)
    api_key: str | None = Field(default=None, max_length=512)
    default_model: str | None = Field(default=None, min_length=1, max_length=160)
    is_default: bool | None = None
    is_enabled: bool | None = None
    extra: dict[str, Any] | None = None


class ProviderResponse(BaseModel):
    id: str
    name: str
    provider_type: str
    auth_mode: str
    base_url: str
    api_key_hint: str
    has_api_key: bool
    default_model: str
    extra: dict[str, Any]
    is_default: bool
    is_enabled: bool
    last_tested_at: str | None
    last_status: str | None
    last_latency_ms: int | None
    created_at: str
    updated_at: str


class RoleRouteUpdateRequest(BaseModel):
    routes: dict[str, dict[str, str | None]]  # role_name -> {provider_id, model_override}


# --- Projects ---

class ProjectCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    description: str = Field(default="", max_length=1000)
    template_id: str = Field(
        default="stm32-industrial-4l",
        description="stm32-industrial-4l | rpi5-8l-sbc | eda-controller-swd | eda-serial-free | eda-ladder | blank",
    )


class ProjectUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    description: str | None = Field(default=None, max_length=1000)


class BoardSpecSaveRequest(BaseModel):
    content: str = Field(min_length=2)


# --- Pipelines & Settings ---

class PipelineRunRequest(BaseModel):
    stage: Literal["eda", "l4", "mcad", "fw", "full", "atlas_brief"]
    options: dict[str, Any] = Field(default_factory=dict)


class AtlasToggleRequest(BaseModel):
    enabled: bool


# --- Agent Chat ---

class ChatSendRequest(BaseModel):
    message: str = Field(min_length=1, max_length=12000)
    provider_id: str | None = None
    model_override: str | None = None
    allow_atlas: bool | None = None


# --- Analytics & Telemetry ---

class AnalyticsEventItem(BaseModel):
    event_type: str = Field(min_length=1, max_length=48)
    event_name: str = Field(min_length=1, max_length=120)
    path: str = Field(default="", max_length=240)
    session_id: str = Field(default="", max_length=80)
    project_id: str = Field(default="", max_length=64)
    referrer: str = Field(default="", max_length=240)
    duration_ms: int | None = None
    meta: dict[str, Any] = Field(default_factory=dict)


class AnalyticsCollectRequest(BaseModel):
    event_type: str | None = Field(default=None, max_length=48)
    event_name: str | None = Field(default=None, max_length=120)
    path: str = Field(default="", max_length=240)
    session_id: str = Field(default="", max_length=80)
    project_id: str = Field(default="", max_length=64)
    referrer: str = Field(default="", max_length=240)
    duration_ms: int | None = None
    meta: dict[str, Any] = Field(default_factory=dict)
    events: list[AnalyticsEventItem] | None = None
