"""Multi-protocol LLM client (OpenAI-compatible / OpenRouter / Anthropic / Gemini / Ollama)."""

from __future__ import annotations

import json
import time
import uuid
from dataclasses import dataclass
from typing import Any

import httpx


PROVIDER_PRESETS: dict[str, dict[str, Any]] = {
    "openrouter": {
        "label": "OpenRouter",
        "tagline": "一键 OAuth 登录授权，单账号合规调度 Claude / GPT / Gemini / DeepSeek",
        "base_url": "https://openrouter.ai/api/v1",
        "supports_oauth": True,
        "requires_key": True,
        "wire": "openai",
        "recommended_models": [
            "anthropic/claude-sonnet-4",
            "google/gemini-2.5-pro",
            "openai/gpt-4.1",
            "deepseek/deepseek-chat-v3-0324",
            "google/gemini-2.5-flash",
        ],
    },
    "openai": {
        "label": "OpenAI",
        "tagline": "GPT-4.1 / GPT-4o / o3 原生官方 API",
        "base_url": "https://api.openai.com/v1",
        "supports_oauth": False,
        "requires_key": True,
        "wire": "openai",
        "recommended_models": ["gpt-4.1", "gpt-4o", "gpt-4.1-mini", "o4-mini"],
    },
    "anthropic": {
        "label": "Anthropic Claude",
        "tagline": "Claude Sonnet / Opus 原生 Messages 工具调用协议",
        "base_url": "https://api.anthropic.com/v1",
        "supports_oauth": False,
        "requires_key": True,
        "wire": "anthropic",
        "recommended_models": ["claude-sonnet-4-20250514", "claude-3-7-sonnet-20250219", "claude-3-5-haiku-20241022"],
    },
    "gemini": {
        "label": "Google Gemini",
        "tagline": "Gemini 2.5 Pro / Flash 原生 Function Calling 协议",
        "base_url": "https://generativelanguage.googleapis.com/v1beta",
        "supports_oauth": False,
        "requires_key": True,
        "wire": "gemini",
        "recommended_models": ["gemini-2.5-pro", "gemini-2.5-flash", "gemini-2.0-flash"],
    },
    "deepseek": {
        "label": "DeepSeek",
        "tagline": "高性价比国产大模型 API（DeepSeek-V3 / R1）",
        "base_url": "https://api.deepseek.com/v1",
        "supports_oauth": False,
        "requires_key": True,
        "wire": "openai",
        "recommended_models": ["deepseek-chat", "deepseek-reasoner"],
    },
    "siliconflow": {
        "label": "SiliconFlow 硅基流动",
        "tagline": "国内高速 OpenAI 兼容聚合端点（Qwen / DeepSeek / GLM）",
        "base_url": "https://api.siliconflow.cn/v1",
        "supports_oauth": False,
        "requires_key": True,
        "wire": "openai",
        "recommended_models": ["deepseek-ai/DeepSeek-V3", "Qwen/Qwen2.5-72B-Instruct"],
    },
    "ollama": {
        "label": "Ollama (本机私有模型)",
        "tagline": "零 API 费用、100% 本机离线运行（自动探测本地已装模型）",
        "base_url": "http://127.0.0.1:11434/v1",
        "supports_oauth": False,
        "requires_key": False,
        "wire": "openai",
        "recommended_models": ["qwen2.5-coder:14b", "qwen2.5:14b", "llama3.1:8b", "deepseek-r1:14b"],
    },
    "openai_compatible": {
        "label": "自定义 OpenAI 兼容网关",
        "tagline": "支持 OneAPI / NewAPI / LiteLLM / vLLM / Azure 等任意兼容端点",
        "base_url": "",
        "supports_oauth": False,
        "requires_key": False,
        "wire": "openai",
        "recommended_models": ["gpt-4o", "claude-sonnet-4"],
    },
}


@dataclass
class ToolCallItem:
    id: str
    name: str
    arguments: dict[str, Any]


@dataclass
class LLMResponse:
    content: str
    tool_calls: list[ToolCallItem]
    finish_reason: str = "stop"
    usage: dict[str, Any] | None = None


def get_wire_protocol(provider_type: str) -> str:
    return str(PROVIDER_PRESETS.get(provider_type, {}).get("wire", "openai"))


async def list_ollama_models(base_url: str = "http://127.0.0.1:11434") -> dict[str, Any]:
    root = base_url.rstrip("/")
    if root.endswith("/v1"):
        root = root[:-3]
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.get(f"{root}/api/tags")
            resp.raise_for_status()
            data = resp.json()
            models = [m.get("name", "") for m in data.get("models", []) if m.get("name")]
            return {"ok": True, "models": models, "base_url": f"{root}/v1"}
    except Exception as exc:
        return {"ok": False, "models": [], "error": str(exc)}


async def test_provider_connection(
    provider_type: str,
    base_url: str,
    api_key: str,
    model: str,
) -> dict[str, Any]:
    """Perform a genuine lightweight API probe against the configured provider."""
    wire = get_wire_protocol(provider_type)
    url = (base_url or PROVIDER_PRESETS.get(provider_type, {}).get("base_url", "")).rstrip("/")
    t0 = time.monotonic()

    try:
        async with httpx.AsyncClient(timeout=20.0) as client:
            if wire == "anthropic":
                if not api_key:
                    return {"ok": False, "latency_ms": 0, "detail": "Anthropic requires an API key."}
                resp = await client.post(
                    f"{url}/messages",
                    headers={
                        "x-api-key": api_key,
                        "anthropic-version": "2023-06-01",
                        "content-type": "application/json",
                    },
                    json={
                        "model": model,
                        "max_tokens": 16,
                        "messages": [{"role": "user", "content": "Reply with OK"}],
                    },
                )
                latency = int((time.monotonic() - t0) * 1000)
                if resp.status_code >= 400:
                    return {"ok": False, "latency_ms": latency, "detail": f"HTTP {resp.status_code}: {resp.text[:240]}"}
                return {"ok": True, "latency_ms": latency, "detail": f"Anthropic verified ({model})"}

            if wire == "gemini":
                if not api_key:
                    return {"ok": False, "latency_ms": 0, "detail": "Google Gemini requires an API key."}
                resp = await client.get(f"{url}/models/{model}", params={"key": api_key})
                latency = int((time.monotonic() - t0) * 1000)
                if resp.status_code >= 400:
                    return {"ok": False, "latency_ms": latency, "detail": f"HTTP {resp.status_code}: {resp.text[:240]}"}
                return {"ok": True, "latency_ms": latency, "detail": f"Gemini model reachable ({model})"}

            # OpenAI-compatible (OpenRouter, OpenAI, DeepSeek, SiliconFlow, Ollama, Custom)
            headers: dict[str, str] = {"Content-Type": "application/json"}
            if api_key:
                headers["Authorization"] = f"Bearer {api_key}"
            if provider_type == "openrouter":
                headers["HTTP-Referer"] = "https://github.com/NoOneAhead/AI-Hardware-Studio"
                headers["X-Title"] = "AI-Hardware-Studio"

            # First try /models (zero token cost), fallback to tiny completion if /models unsupported
            resp = await client.get(f"{url}/models", headers=headers)
            latency = int((time.monotonic() - t0) * 1000)
            if resp.status_code == 200:
                payload = resp.json()
                count = len(payload.get("data", [])) if isinstance(payload, dict) else 0
                return {"ok": True, "latency_ms": latency, "detail": f"Connected ({count} models listed)"}

            if resp.status_code in (404, 405):
                resp2 = await client.post(
                    f"{url}/chat/completions",
                    headers=headers,
                    json={"model": model, "max_tokens": 8, "messages": [{"role": "user", "content": "OK"}]},
                )
                latency = int((time.monotonic() - t0) * 1000)
                if resp2.status_code < 400:
                    return {"ok": True, "latency_ms": latency, "detail": f"Completion endpoint verified ({model})"}
                return {"ok": False, "latency_ms": latency, "detail": f"HTTP {resp2.status_code}: {resp2.text[:240]}"}

            return {"ok": False, "latency_ms": latency, "detail": f"HTTP {resp.status_code}: {resp.text[:240]}"}
    except Exception as exc:
        latency = int((time.monotonic() - t0) * 1000)
        return {"ok": False, "latency_ms": latency, "detail": str(exc)}


async def call_llm_with_tools(
    provider_type: str,
    base_url: str,
    api_key: str,
    model: str,
    system_prompt: str,
    messages: list[dict[str, Any]],
    tools: list[dict[str, Any]],
) -> LLMResponse:
    """Invoke configured LLM provider with canonical OpenAI-style tool definitions."""
    wire = get_wire_protocol(provider_type)
    url = (base_url or PROVIDER_PRESETS.get(provider_type, {}).get("base_url", "")).rstrip("/")

    if wire == "anthropic":
        return await _call_anthropic(url, api_key, model, system_prompt, messages, tools)
    if wire == "gemini":
        return await _call_gemini(url, api_key, model, system_prompt, messages, tools)
    return await _call_openai_compat(provider_type, url, api_key, model, system_prompt, messages, tools)


async def _call_openai_compat(
    provider_type: str,
    url: str,
    api_key: str,
    model: str,
    system_prompt: str,
    messages: list[dict[str, Any]],
    tools: list[dict[str, Any]],
) -> LLMResponse:
    headers: dict[str, str] = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    if provider_type == "openrouter":
        headers["HTTP-Referer"] = "https://github.com/NoOneAhead/AI-Hardware-Studio"
        headers["X-Title"] = "AI-Hardware-Studio"

    wire_msgs: list[dict[str, Any]] = [{"role": "system", "content": system_prompt}]
    for m in messages:
        wire_msgs.append(m)

    body: dict[str, Any] = {
        "model": model,
        "messages": wire_msgs,
        "temperature": 0.2,
    }
    if tools:
        body["tools"] = [
            {"type": "function", "function": t} for t in tools
        ]
        body["tool_choice"] = "auto"

    async with httpx.AsyncClient(timeout=120.0) as client:
        resp = await client.post(f"{url}/chat/completions", headers=headers, json=body)
        if resp.status_code >= 400:
            raise RuntimeError(f"LLM HTTP {resp.status_code}: {resp.text[:500]}")
        data = resp.json()

    choice = (data.get("choices") or [{}])[0]
    msg = choice.get("message") or {}
    content = msg.get("content") or ""
    raw_calls = msg.get("tool_calls") or []
    parsed_calls: list[ToolCallItem] = []
    for tc in raw_calls:
        fn = tc.get("function") or {}
        arg_str = fn.get("arguments") or "{}"
        try:
            args = json.loads(arg_str) if isinstance(arg_str, str) else dict(arg_str)
        except Exception:
            args = {}
        parsed_calls.append(ToolCallItem(
            id=str(tc.get("id") or f"call_{uuid.uuid4().hex[:8]}"),
            name=str(fn.get("name") or ""),
            arguments=args,
        ))
    return LLMResponse(
        content=content,
        tool_calls=parsed_calls,
        finish_reason=str(choice.get("finish_reason") or "stop"),
        usage=data.get("usage"),
    )


async def _call_anthropic(
    url: str,
    api_key: str,
    model: str,
    system_prompt: str,
    messages: list[dict[str, Any]],
    tools: list[dict[str, Any]],
) -> LLMResponse:
    anth_msgs: list[dict[str, Any]] = []
    for m in messages:
        role = m.get("role")
        if role == "user":
            anth_msgs.append({"role": "user", "content": m.get("content") or ""})
        elif role == "assistant":
            blocks: list[dict[str, Any]] = []
            if m.get("content"):
                blocks.append({"type": "text", "text": m["content"]})
            for tc in m.get("tool_calls") or []:
                fn = tc.get("function") or {}
                arg_str = fn.get("arguments") or "{}"
                args = json.loads(arg_str) if isinstance(arg_str, str) else arg_str
                blocks.append({"type": "tool_use", "id": tc["id"], "name": fn["name"], "input": args})
            anth_msgs.append({"role": "assistant", "content": blocks or [{"type": "text", "text": ""}]})
        elif role == "tool":
            block = {
                "type": "tool_result",
                "tool_use_id": m.get("tool_call_id", ""),
                "content": str(m.get("content") or ""),
            }
            if anth_msgs and anth_msgs[-1]["role"] == "user" and isinstance(anth_msgs[-1]["content"], list):
                anth_msgs[-1]["content"].append(block)
            else:
                anth_msgs.append({"role": "user", "content": [block]})

    anth_tools = [
        {
            "name": t["name"],
            "description": t["description"],
            "input_schema": t["parameters"],
        }
        for t in tools
    ]
    body: dict[str, Any] = {
        "model": model,
        "max_tokens": 4096,
        "system": system_prompt,
        "messages": anth_msgs,
        "temperature": 0.2,
    }
    if anth_tools:
        body["tools"] = anth_tools

    async with httpx.AsyncClient(timeout=120.0) as client:
        resp = await client.post(
            f"{url}/messages",
            headers={
                "x-api-key": api_key,
                "anthropic-version": "2023-06-01",
                "content-type": "application/json",
            },
            json=body,
        )
        if resp.status_code >= 400:
            raise RuntimeError(f"Anthropic HTTP {resp.status_code}: {resp.text[:500]}")
        data = resp.json()

    text_parts: list[str] = []
    parsed_calls: list[ToolCallItem] = []
    for block in data.get("content") or []:
        if block.get("type") == "text":
            text_parts.append(block.get("text") or "")
        elif block.get("type") == "tool_use":
            parsed_calls.append(ToolCallItem(
                id=str(block.get("id") or f"call_{uuid.uuid4().hex[:8]}"),
                name=str(block.get("name") or ""),
                arguments=dict(block.get("input") or {}),
            ))
    return LLMResponse(
        content="\n".join(text_parts).strip(),
        tool_calls=parsed_calls,
        finish_reason=str(data.get("stop_reason") or "end_turn"),
        usage=data.get("usage"),
    )


async def _call_gemini(
    url: str,
    api_key: str,
    model: str,
    system_prompt: str,
    messages: list[dict[str, Any]],
    tools: list[dict[str, Any]],
) -> LLMResponse:
    contents: list[dict[str, Any]] = []
    for m in messages:
        role = m.get("role")
        if role == "user":
            contents.append({"role": "user", "parts": [{"text": str(m.get("content") or "")}]})
        elif role == "assistant":
            parts: list[dict[str, Any]] = []
            if m.get("content"):
                parts.append({"text": str(m["content"])})
            for tc in m.get("tool_calls") or []:
                fn = tc.get("function") or {}
                arg_str = fn.get("arguments") or "{}"
                args = json.loads(arg_str) if isinstance(arg_str, str) else arg_str
                parts.append({"functionCall": {"name": fn["name"], "args": args}})
            contents.append({"role": "model", "parts": parts or [{"text": ""}]})
        elif role == "tool":
            part = {
                "functionResponse": {
                    "name": m.get("name") or "tool",
                    "response": {"result": str(m.get("content") or "")},
                }
            }
            if contents and contents[-1]["role"] == "user" and "functionResponse" in contents[-1]["parts"][0]:
                contents[-1]["parts"].append(part)
            else:
                contents.append({"role": "user", "parts": [part]})

    body: dict[str, Any] = {
        "system_instruction": {"parts": [{"text": system_prompt}]},
        "contents": contents,
        "generationConfig": {"temperature": 0.2},
    }
    if tools:
        body["tools"] = [{"functionDeclarations": tools}]

    async with httpx.AsyncClient(timeout=120.0) as client:
        resp = await client.post(
            f"{url}/models/{model}:generateContent",
            params={"key": api_key},
            json=body,
        )
        if resp.status_code >= 400:
            raise RuntimeError(f"Gemini HTTP {resp.status_code}: {resp.text[:500]}")
        data = resp.json()

    cand = (data.get("candidates") or [{}])[0]
    parts = (cand.get("content") or {}).get("parts") or []
    text_parts: list[str] = []
    parsed_calls: list[ToolCallItem] = []
    for part in parts:
        if "text" in part:
            text_parts.append(part["text"])
        elif "functionCall" in part:
            fc = part["functionCall"]
            parsed_calls.append(ToolCallItem(
                id=f"call_{uuid.uuid4().hex[:8]}",
                name=str(fc.get("name") or ""),
                arguments=dict(fc.get("args") or {}),
            ))
    return LLMResponse(
        content="\n".join(text_parts).strip(),
        tool_calls=parsed_calls,
        finish_reason=str(cand.get("finishReason") or "STOP"),
        usage=data.get("usageMetadata"),
    )
