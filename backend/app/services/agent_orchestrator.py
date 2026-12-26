"""AI Hardware Systems Orchestrator Agent with real tool-calling across 3+1 repos."""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any, AsyncIterator

from .llm_client import call_llm_with_tools
from .repo_bridge import (
    collect_project_telemetry,
    compute_project_homology,
    is_atlas_enabled,
    list_workspace_files,
    probe_ecosystem_health,
    query_atlas_readonly,
    resolve_jailed_path,
    run_pipeline_stage,
)


SYSTEM_PROMPT = """你是 AI-Hardware-Studio 的【主控硬件系统总师（Hardware Systems Orchestrator）】。
你直接连接当前工程工作空间背后的三大真实硬件工程引擎：
1. AI-EDA（电子窗口）：声明式原理图/PCB 自动布局布线、L4 六项离线电热与 PDN 审查、KiCad/嘉立创导出与 STEP/GLB 3D 建模。
2. AI-MCAD（结构窗口）：基于 OpenCASCADE B-Rep 的 3D 打印 / 3+2 轴 CNC 铝铠甲 / 钣金三工艺外壳生成、真实 DFM/DFA 运动学装机路径验证、2D 工程图纸与 WebGL 3D 检视器。
3. AI-FW（软件窗口）：SHA-256 锁定硬件真值合约、零幻觉引脚审计、真实 ARM Cortex-M / ARM64 交叉编译、Linux DTB / Zephyr overlay 与 QEMU ARM 真机 SIL / VHIL 仿真。
（以及在宿主机启用时作为可选只读参考中间件的 OpenHardwareAtlas。）

工作准则：
- 严格坚持“单一事实源（Single Source of Truth）”与工程诚实原则：所有状态、哈希、DFM/DRC/SIL 数据必须来自真实工具返回结果，严禁臆造数据或伪造通过。
- 明确向用户说明 `review_only` / `measured: false` / `production: false` 等真实工程边界。
- 当用户询问当前板卡状态、BOM、DFM、外壳干涉、固件占用或要求执行构建/审计/改板时，主动调用对应工具查证或执行，并用精炼清晰的中文工程简报呈现结果。
"""


def build_tool_schemas(include_atlas: bool) -> list[dict[str, Any]]:
    tools: list[dict[str, Any]] = [
        {
            "name": "get_project_overview",
            "description": "获取当前工程完整实时遥测：PCB 尺寸/层数/器件数/L4 审查、三工艺外壳 DFM/DFA/干涉/导光柱状态、固件交叉编译/DTB/QEMU SIL 状态以及三向 SHA-256 同源状态。",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
        {
            "name": "check_homology",
            "description": "重新实时计算并核对 AI-EDA design.json、AI-MCAD mechanical_contract.json 与 AI-FW hardware_contract.json / board_contract.h 三向 SHA-256 是否完全同源锁死。",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
        {
            "name": "list_workspace_files",
            "description": "列出当前项目隔离工作空间（eda/、mcad/、fw/）下的文件列表。",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
        {
            "name": "read_workspace_file",
            "description": "读取当前项目工作空间内某个文本/代码/JSON/CSV 文件的内容（例如 eda/request.json、fw/firmware/include/board_contract.h、fw/validation_report.json）。",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "相对于项目根目录的文件路径，如 fw/firmware/include/board_contract.h"},
                    "max_chars": {"type": "integer", "description": "最多返回字符数，默认 6000"},
                },
                "required": ["path"],
            },
        },
        {
            "name": "update_board_spec",
            "description": "更新当前项目的 AI-EDA 声明式工程文件 eda/request.json（必须是合法 JSON）。修改后需调用 run_eda_build 才会重新生成 PCB。",
            "parameters": {
                "type": "object",
                "properties": {
                    "json_content": {"type": "string", "description": "完整的合法 JSON 字符串"}
                },
                "required": ["json_content"],
            },
        },
        {
            "name": "run_eda_build",
            "description": "调用真实 AI-EDA (aieda.exe) 构建或校验当前项目的 PCB 设计，更新 eda/design.json。",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
        {
            "name": "run_eda_l4_audit",
            "description": "调用真实 AI-EDA L4 离线六项电热与 PDN 审查脚本审计 eda/design.json。",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
        {
            "name": "run_mcad_pipeline",
            "description": "基于当前 eda/design.json 调用真实 AI-MCAD (OpenCASCADE) 生成 3D 打印、CNC、钣金三工艺外壳、DFM/DFA 报告、2D 图纸与 WebGL 3D viewer.html。",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
        {
            "name": "run_fw_pipeline",
            "description": "基于当前 eda/design.json 调用真实 AI-FW 提取硬件合约、生成合约锁定固件、运行真实交叉编译/DTC 与 QEMU/VHIL 仿真验证。",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
        {
            "name": "probe_toolchains",
            "description": "探测宿主机 AI-EDA、AI-MCAD、AI-FW、OpenHardwareAtlas 及嵌入式工具链（arm-none-eabi-gcc、aarch64-none-elf-gcc、dtc、QEMU）的真实安装与版本状态。",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    ]
    if include_atlas:
        tools.append({
            "name": "search_hardware_atlas",
            "description": "查询本机只读硬件知识中间件 OpenHardwareAtlas，检索开源参考板、商业布局先验或器件连接证据。",
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "检索关键词，如 'STM32 CAN' 或 board_type 如 'sbc'"},
                    "mode": {"type": "string", "enum": ["search", "styles", "summary"], "description": "查询模式"},
                },
                "required": ["query"],
            },
        })
    return tools


def _tool_repo_tag(name: str) -> str:
    if name.startswith("run_eda") or name == "update_board_spec":
        return "AI-EDA"
    if name.startswith("run_mcad"):
        return "AI-MCAD"
    if name.startswith("run_fw") or name == "probe_toolchains":
        return "AI-FW"
    if "atlas" in name:
        return "OpenHardwareAtlas"
    return "Orchestrator"


async def execute_tool(
    name: str,
    arguments: dict[str, Any],
    workspace: Path,
    include_atlas: bool,
) -> dict[str, Any]:
    """Execute one Orchestrator tool against the real isolated workspace & 3+1 repos."""
    if name == "get_project_overview":
        tel = collect_project_telemetry(workspace)
        # Keep BOM compact for LLM context
        eda = dict(tel["eda"])
        eda["bom_rows"] = eda.get("bom_rows", [])[:25]
        tel["eda"] = eda
        return tel

    if name == "check_homology":
        return compute_project_homology(workspace)

    if name == "list_workspace_files":
        return {"files": list_workspace_files(workspace, limit=120)}

    if name == "read_workspace_file":
        rel = str(arguments.get("path") or "")
        max_chars = int(arguments.get("max_chars") or 6000)
        try:
            target = resolve_jailed_path(workspace, rel)
            if not target.is_file():
                return {"error": f"File not found: {rel}"}
            text = target.read_text("utf-8", errors="replace")
            truncated = len(text) > max_chars
            return {"path": rel, "content": text[:max_chars], "truncated": truncated, "total_chars": len(text)}
        except Exception as exc:
            return {"error": str(exc)}

    if name == "update_board_spec":
        raw = str(arguments.get("json_content") or "")
        try:
            parsed = json.loads(raw)
        except Exception as exc:
            return {"ok": False, "error": f"Invalid JSON: {exc}"}
        req_path = workspace / "eda" / "request.json"
        req_path.parent.mkdir(parents=True, exist_ok=True)
        req_path.write_text(json.dumps(parsed, indent=2, ensure_ascii=False), encoding="utf-8")
        return {"ok": True, "path": "eda/request.json", "bytes": req_path.stat().st_size}

    if name == "run_eda_build":
        res = await run_pipeline_stage(workspace, "eda")
        return {"ok": res["ok"], "duration_ms": res["duration_ms"], "homology": res["homology"], "log_tail": res["log_text"][-2500:]}

    if name == "run_eda_l4_audit":
        res = await run_pipeline_stage(workspace, "l4")
        return {"ok": res["ok"], "duration_ms": res["duration_ms"], "log_tail": res["log_text"][-2500:]}

    if name == "run_mcad_pipeline":
        res = await run_pipeline_stage(workspace, "mcad")
        return {"ok": res["ok"], "duration_ms": res["duration_ms"], "homology": res["homology"], "log_tail": res["log_text"][-2500:]}

    if name == "run_fw_pipeline":
        res = await run_pipeline_stage(workspace, "fw")
        return {"ok": res["ok"], "duration_ms": res["duration_ms"], "homology": res["homology"], "log_tail": res["log_text"][-2500:]}

    if name == "probe_toolchains":
        return probe_ecosystem_health()

    if name == "search_hardware_atlas":
        if not include_atlas:
            return {"available": False, "reason": "OpenHardwareAtlas disabled"}
        return query_atlas_readonly(
            query=str(arguments.get("query") or ""),
            mode=str(arguments.get("mode") or "search"),
        )

    return {"error": f"Unknown tool: {name}"}


async def run_orchestrator_turn(
    provider_type: str,
    base_url: str,
    api_key: str,
    model: str,
    workspace: Path,
    history: list[dict[str, Any]],
    user_message: str,
    allow_atlas: bool | None = None,
) -> AsyncIterator[dict[str, Any]]:
    """Run up to 6 LLM tool-calling rounds and yield real-time SSE event dicts."""
    atlas_on = is_atlas_enabled() if allow_atlas is None else (allow_atlas and is_atlas_enabled())
    tools = build_tool_schemas(include_atlas=atlas_on)

    # Seed contextual snapshot header so the LLM knows exact project state immediately
    homology = compute_project_homology(workspace)
    ctx_system = (
        f"{SYSTEM_PROMPT}\n\n"
        f"[当前工程实时状态快照]\n"
        f"- Homology: {homology['status']}\n"
        f"- design_sha256: {homology['design_sha256'] or '(未生成)'}\n"
        f"- mcad_matches: {homology['mcad_matches']} | fw_matches: {homology['fw_matches']}\n"
        f"- OpenHardwareAtlas 插件: {'已启用（可调用 search_hardware_atlas）' if atlas_on else '未启用/本机未安装'}\n"
    )

    messages: list[dict[str, Any]] = []
    for h in history[-12:]:
        if h.get("role") in ("user", "assistant") and h.get("content"):
            messages.append({"role": h["role"], "content": h["content"]})
    messages.append({"role": "user", "content": user_message})

    recorded_tools: list[dict[str, Any]] = []
    final_content = ""

    yield {"event": "status", "data": {"phase": "thinking", "model": model, "provider_type": provider_type}}

    for step in range(6):
        try:
            resp = await call_llm_with_tools(
                provider_type=provider_type,
                base_url=base_url,
                api_key=api_key,
                model=model,
                system_prompt=ctx_system,
                messages=messages,
                tools=tools,
            )
        except Exception as exc:
            yield {"event": "error", "data": {"message": str(exc)}}
            return

        if not resp.tool_calls:
            final_content = resp.content or "（模型未返回正文内容）"
            # Stream final text cleanly in crisp chunks for smooth UI rendering
            chunk_size = 48
            for i in range(0, len(final_content), chunk_size):
                yield {"event": "delta", "data": {"text": final_content[i : i + chunk_size]}}
            break

        # Append assistant tool call turn to conversation state
        messages.append({
            "role": "assistant",
            "content": resp.content or "",
            "tool_calls": [
                {
                    "id": tc.id,
                    "type": "function",
                    "function": {"name": tc.name, "arguments": json.dumps(tc.arguments, ensure_ascii=False)},
                }
                for tc in resp.tool_calls
            ],
        })

        if resp.content:
            yield {"event": "delta", "data": {"text": resp.content + "\n\n"}}

        for tc in resp.tool_calls:
            repo_tag = _tool_repo_tag(tc.name)
            yield {
                "event": "tool_start",
                "data": {"id": tc.id, "name": tc.name, "repo": repo_tag, "arguments": tc.arguments},
            }
            t0 = time.monotonic()
            result = await execute_tool(tc.name, tc.arguments, workspace, include_atlas=atlas_on)
            dur_ms = int((time.monotonic() - t0) * 1000)
            result_str = json.dumps(result, ensure_ascii=False)
            if len(result_str) > 10000:
                result_str = result_str[:10000] + '..."(truncated)"}'

            tool_record = {
                "id": tc.id,
                "name": tc.name,
                "repo": repo_tag,
                "arguments": tc.arguments,
                "duration_ms": dur_ms,
                "ok": not bool(result.get("error")) and result.get("ok", True) is not False,
                "preview": result_str[:600],
            }
            recorded_tools.append(tool_record)
            yield {"event": "tool_result", "data": tool_record}

            messages.append({
                "role": "tool",
                "tool_call_id": tc.id,
                "name": tc.name,
                "content": result_str,
            })

            if tc.name.startswith("run_") or tc.name == "update_board_spec":
                new_h = compute_project_homology(workspace)
                yield {"event": "homology_updated", "data": new_h}

        yield {"event": "status", "data": {"phase": "synthesizing", "step": step + 1}}
    else:
        final_content = "已达到单轮最大工具调用步数（6 步），请继续发送指令以推进下一步。"
        yield {"event": "delta", "data": {"text": final_content}}

    yield {
        "event": "done",
        "data": {
            "content": final_content,
            "tool_calls": recorded_tools,
            "homology": compute_project_homology(workspace),
        },
    }
