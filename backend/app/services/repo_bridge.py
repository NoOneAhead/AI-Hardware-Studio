"""Real execution bridge to AI-EDA, AI-MCAD, AI-FW, and optional OpenHardwareAtlas."""

from __future__ import annotations

import asyncio
import csv
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import time
import zipfile
from pathlib import Path
from typing import Any, Awaitable, Callable

from ..config import RepoPaths, get_repo_paths
from ..db import get_setting


LogCallback = Callable[[str], Awaitable[None]]


BENCHMARK_TEMPLATES: list[dict[str, Any]] = [
    {
        "id": "stm32-industrial-4l",
        "name": "STM32G431 4-Layer Industrial CAN/RS485/USB-C",
        "short_name": "STM32G431 4L Industrial",
        "badge": "100% Certified · 4L",
        "board_type": "industrial_mcu",
        "summary": "45/45 认证件与 LCSC 全覆盖、三工艺全齐平外壳 + 顶面螺丝刀窗 + STM32 可烧录固件与 QEMU ARM 真机 SIL 实证标杆。",
        "eda_build_dir": "stm32-industrial-can-rs485-usbc-4L",
        "mcad_build_dir": "stm32-industrial-can-rs485-usbc-4L",
        "fw_build_dir": "stm32-industrial-can-rs485-usbc-4L",
        "highlights": ["45/45 认证件", "3+2 轴 CNC + 3D + 钣金", "QEMU ARM 真机 SIL PASS", "3-Way SHA256 Locked"],
    },
    {
        "id": "rpi5-8l-sbc",
        "name": "Raspberry Pi 5 8-Layer Commercial SBC",
        "short_name": "Raspberry Pi 5 8L SBC",
        "badge": "8-Layer HDI · Flagship",
        "board_type": "linux_sbc",
        "summary": "77 器件 8 层高速主板、16/16 差分对、579 体精修 STEP、MacBook 级 3+2 侧铣 CNC 铝铠甲、ARM64 交叉编译与零警告 Linux DTB。",
        "eda_build_dir": "raspberry-pi-5-8L",
        "mcad_build_dir": "raspberry-pi-5-8L",
        "fw_build_dir": "raspberry-pi-5-8L",
        "highlights": ["16/16 差分对全通", "579 体精修 STEP 0 干涉", "ARM64 6.4 KB + 0 警 DTB", "3-Way SHA256 Locked"],
    },
    {
        "id": "eda-controller-swd",
        "name": "Declarative Controller + 1×4 SWD (Greenfield)",
        "short_name": "Controller + SWD",
        "badge": "Declarative · 2L/4L",
        "board_type": "mcu_controller",
        "summary": "从 AI-EDA 声明式工程出发，一键运行 AI-EDA → AI-MCAD → AI-FW 全链条实时生成原理图、PCB、三工艺外壳与固件。",
        "eda_example": "examples/composition/layout/controller-swd.json",
        "highlights": ["实时从零编译", "标准 1×4 SWD", "可由 AI 直接修改 JSON"],
    },
    {
        "id": "eda-serial-free",
        "name": "Free-Outline Industrial Serial Interface (Greenfield)",
        "short_name": "Industrial Serial Board",
        "badge": "Declarative · Free Outline",
        "board_type": "industrial_interface",
        "summary": "自由板框与工业接线声明式示例，适合测试板框编辑、自动布局布线与外壳联动重构。",
        "eda_example": "examples/composition/layout/serial-free.json",
        "highlights": ["自由板框示例", "工业接线端口", "全链条实时构建"],
    },
    {
        "id": "eda-ladder",
        "name": "Precision Analog Ladder Network (Greenfield)",
        "short_name": "Analog Ladder",
        "badge": "Declarative · Fast Build",
        "board_type": "analog_sensor",
        "summary": "轻量快速编译示例（数秒出板），适合快速验证 AI-EDA 声明式修改与 MCP/Agent 工具调用闭环。",
        "eda_example": "examples/composition/ladder.json",
        "highlights": ["秒级构建", "适合 Agent 交互实验"],
    },
    {
        "id": "blank",
        "name": "Blank Hardware Workspace",
        "short_name": "Blank Project",
        "badge": "Custom",
        "board_type": "custom",
        "summary": "干净的独立硬件工程目录，直接与 AI 总师对话规划 Phase 0 架构并编写声明式设计。",
        "highlights": ["独立隔离空间", "AI 从零规划"],
    },
]


def is_atlas_enabled(paths: RepoPaths | None = None) -> bool:
    rp = paths or get_repo_paths()
    if not rp.atlas_available:
        return False
    saved = get_setting("atlas_enabled", None)
    if saved is None:
        return True
    return bool(saved)


def sha256_file(path: Path) -> str:
    if not path.is_file():
        return ""
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _safe_read_json(path: Path) -> dict[str, Any] | None:
    if not path.is_file():
        return None
    try:
        return json.loads(path.read_text("utf-8"))
    except Exception:
        return None


def _copy_if_exists(src: Path, dst: Path) -> bool:
    if not src.exists():
        return False
    dst.parent.mkdir(parents=True, exist_ok=True)
    if src.is_dir():
        shutil.copytree(src, dst, dirs_exist_ok=True)
    else:
        shutil.copy2(src, dst)
    return True


def seed_project_workspace(workspace: Path, template_id: str) -> dict[str, Any]:
    """Populate an isolated project workspace with eda/, mcad/, fw/ directories."""
    paths = get_repo_paths()
    eda_dir = workspace / "eda"
    mcad_dir = workspace / "mcad"
    fw_dir = workspace / "fw"
    for d in (eda_dir, mcad_dir, fw_dir):
        d.mkdir(parents=True, exist_ok=True)

    tpl = next((t for t in BENCHMARK_TEMPLATES if t["id"] == template_id), None)
    if tpl is None:
        tpl = BENCHMARK_TEMPLATES[-1]

    copied_items: list[str] = []

    if tpl.get("eda_build_dir"):
        bname = tpl["eda_build_dir"]
        src_eda = paths.eda_root / "build" / bname
        if src_eda.is_dir():
            for rel in [
                "design.json",
                "schematic.json",
                "thermal_power_budget.json",
                "l4_electrical_audit.json",
                "audit_summary.json",
                "stage4_acceptance_summary.json",
                "request.json",
                "receipt.json",
                "assembly.svg",
                "fab_release",
                "mechanical",
            ]:
                if _copy_if_exists(src_eda / rel, eda_dir / rel):
                    copied_items.append(f"eda/{rel}")
            # Copy schematic SVG pages
            for svg in sorted(src_eda.glob("page-*.svg")):
                _copy_if_exists(svg, eda_dir / svg.name)
            # Optional standalone EDA 3D HTML viewer
            eda_html = paths.eda_root / "build" / f"{bname}-3d.html"
            if eda_html.is_file():
                _copy_if_exists(eda_html, eda_dir / "pcb_3d.html")
                copied_items.append("eda/pcb_3d.html")

        src_mcad = paths.mcad_root / "build" / tpl["mcad_build_dir"]
        if src_mcad.is_dir():
            for rel in ["viewer.html", "mechanical_contract.json", "pipeline_summary.json"]:
                if _copy_if_exists(src_mcad / rel, mcad_dir / rel):
                    copied_items.append(f"mcad/{rel}")
            for proc in ("print3d", "cnc", "sheet_metal"):
                p_src = src_mcad / proc
                if p_src.is_dir():
                    p_dst = mcad_dir / proc
                    p_dst.mkdir(parents=True, exist_ok=True)
                    for fname in [
                        "design_ir.json",
                        "dfm_report.json",
                        "assembly_verification.json",
                        "verification_report.json",
                        "mechanical_bom.json",
                        "engineering_drawing.svg",
                        "engineering_drawing.dxf",
                        "led_light_pipes.step",
                        "enclosure_3dprint_assembly.step",
                        "cnc_assembly.step",
                        "sheet_metal_assembly.step",
                    ]:
                        _copy_if_exists(p_src / fname, p_dst / fname)
                    for dxf in p_src.glob("*.dxf"):
                        _copy_if_exists(dxf, p_dst / dxf.name)
                    for svg in p_src.glob("*.svg"):
                        _copy_if_exists(svg, p_dst / svg.name)
                    copied_items.append(f"mcad/{proc}")

        src_fw = paths.fw_root / "build" / tpl["fw_build_dir"]
        if src_fw.is_dir():
            for rel in ["hardware_contract.json", "validation_report.json", "firmware", "obj"]:
                if _copy_if_exists(src_fw / rel, fw_dir / rel):
                    copied_items.append(f"fw/{rel}")

    elif tpl.get("eda_example"):
        ex_path = paths.eda_root / tpl["eda_example"]
        if ex_path.is_file():
            _copy_if_exists(ex_path, eda_dir / "request.json")
            copied_items.append("eda/request.json")
    else:
        starter = {
            "kind": "hardware_project",
            "title": "Custom Hardware Board",
            "notes": "Edit this declarative spec or ask the AI Orchestrator to design your PCB.",
        }
        (eda_dir / "request.json").write_text(json.dumps(starter, indent=2, ensure_ascii=False), encoding="utf-8")
        copied_items.append("eda/request.json")

    return {"template_id": tpl["id"], "board_type": tpl["board_type"], "copied": copied_items}


def compute_project_homology(workspace: Path) -> dict[str, Any]:
    """Compute true 3-way SHA-256 homology across AI-EDA, AI-MCAD, and AI-FW."""
    design_path = workspace / "eda" / "design.json"
    schem_path = workspace / "eda" / "schematic.json"
    mcad_contract_path = workspace / "mcad" / "mechanical_contract.json"
    fw_contract_path = workspace / "fw" / "hardware_contract.json"
    board_h_path = workspace / "fw" / "firmware" / "include" / "board_contract.h"

    design_sha = sha256_file(design_path)
    schem_sha = sha256_file(schem_path)

    mcad_doc = _safe_read_json(mcad_contract_path) or {}
    mcad_source = mcad_doc.get("source") if isinstance(mcad_doc.get("source"), dict) else {}
    mcad_sha = str(mcad_source.get("design_sha256") or mcad_doc.get("source_design_sha256") or "")
    mcad_contract_sha = str(mcad_doc.get("contract_sha256") or "")

    fw_doc = _safe_read_json(fw_contract_path) or {}
    fw_ev = fw_doc.get("source_evidence") if isinstance(fw_doc.get("source_evidence"), dict) else {}
    fw_sha = str(
        fw_ev.get("design_sha256")
        or fw_doc.get("design_sha256")
        or (fw_doc.get("source") or {}).get("design_sha256")
        or ""
    )
    fw_schem_sha = str(fw_ev.get("schematic_sha256") or fw_doc.get("schematic_sha256") or "")
    fw_contract_sha = str(fw_doc.get("contract_sha256") or "")

    header_sha = ""
    if board_h_path.is_file():
        txt = board_h_path.read_text("utf-8", errors="ignore")
        m = re.search(r'#define\s+BOARD_DESIGN_SHA256\s+"([0-9a-fA-F]{64})"', txt)
        if m:
            header_sha = m.group(1).lower()

    if not design_sha:
        status = "unbuilt"
    else:
        downstream = [x for x in (mcad_sha, fw_sha) if x]
        if not downstream:
            status = "partial"
        elif mcad_sha == design_sha and fw_sha == design_sha and (not header_sha or header_sha == design_sha):
            status = "locked"
        elif any(x != design_sha for x in downstream) or (header_sha and header_sha != design_sha):
            status = "drift"
        else:
            status = "partial"

    return {
        "status": status,
        "design_sha256": design_sha,
        "schematic_sha256": schem_sha,
        "mcad_sha256": mcad_sha,
        "mcad_contract_sha256": mcad_contract_sha,
        "fw_sha256": fw_sha,
        "fw_schematic_sha256": fw_schem_sha,
        "fw_contract_sha256": fw_contract_sha,
        "header_sha256": header_sha,
        "eda_present": bool(design_sha),
        "mcad_matches": bool(design_sha and mcad_sha == design_sha),
        "fw_matches": bool(design_sha and fw_sha == design_sha and (not header_sha or header_sha == design_sha)),
    }


def _read_mcad_process_summary(proc_dir: Path) -> dict[str, Any] | None:
    if not proc_dir.is_dir():
        return None
    dfm = _safe_read_json(proc_dir / "dfm_report.json") or {}
    ver = _safe_read_json(proc_dir / "assembly_verification.json") or _safe_read_json(proc_dir / "verification_report.json") or {}
    ir = _safe_read_json(proc_dir / "design_ir.json") or {}
    mbom = _safe_read_json(proc_dir / "mechanical_bom.json") or {}
    if not dfm and not ver and not ir:
        return None

    dfa = ver.get("dfa_insertion") or {}
    overmold = ver.get("cable_overmold") or {}
    om_summary = overmold.get("summary") or {}
    checks = ver.get("checks") or {}
    interference = checks.get("pcb_interference") or ver.get("pcb_interference") or {}
    step_check = ver.get("companion_step_verification") or checks.get("detailed_step_interference") or ver.get("detailed_step_interference") or {}
    coax = ver.get("mounting_coaxiality") or checks.get("mounting_coaxiality") or {}
    hw_gate = ver.get("hardware_parts_present") or {}
    mbom_sum = mbom.get("summary") or {}

    return {
        "process": proc_dir.name,
        "material": (ir.get("material") or {}).get("name") or ir.get("process") or proc_dir.name,
        "dfm_passed": dfm.get("passed"),
        "assembly_passed": ver.get("passed"),
        "interference_mm3": ver.get("interference_volume_mm3", interference.get("volume_mm3")),
        "step_interference_mm3": step_check.get("interference_volume_mm3", step_check.get("volume_mm3")),
        "coaxiality_max_mm": coax.get("max_eccentricity_mm", coax.get("max_offset_mm")),
        "dfa_passed": dfa.get("passed"),
        "dfa_mode": dfa.get("summary_mode") or dfa.get("mode") or (
            ", ".join(
                sorted({str(v.get("mode") or "") for v in (dfa.get("parts") or {}).values() if isinstance(v, dict) and v.get("mode")})
            )
            if isinstance(dfa.get("parts"), dict)
            else None
        ),
        "overmold_blocked": om_summary.get("blocked", overmold.get("blocked_count")),
        "has_drawing_svg": (proc_dir / "engineering_drawing.svg").is_file(),
        "has_drawing_dxf": (proc_dir / "engineering_drawing.dxf").is_file(),
        "has_light_pipes": (proc_dir / "led_light_pipes.step").is_file(),
        "hardware_passed": hw_gate.get("passed") if isinstance(hw_gate, dict) else None,
        "total_parts_count": mbom_sum.get("total_parts_count"),
        "hardware_parts_count": mbom_sum.get("hardware_parts_count"),
        "total_mass_g": mbom_sum.get("total_mass_g"),
        "bom_items": mbom.get("items") if isinstance(mbom.get("items"), list) else [],
    }


def collect_project_telemetry(workspace: Path) -> dict[str, Any]:
    """Extract live structured telemetry from workspace artifacts across all 3 repos."""
    homology = compute_project_homology(workspace)
    eda_dir = workspace / "eda"
    mcad_dir = workspace / "mcad"
    fw_dir = workspace / "fw"

    # --- EDA telemetry ---
    design = _safe_read_json(eda_dir / "design.json") or {}
    board = design.get("board") if isinstance(design.get("board"), dict) else {}
    parts = board.get("parts") if isinstance(board.get("parts"), list) else []
    routes = design.get("routes") if isinstance(design.get("routes"), list) else []
    outline = board.get("outline") or {}
    board_size = board.get("size") if isinstance(board.get("size"), list) and len(board.get("size")) >= 2 else None
    mcad_contract = _safe_read_json(mcad_dir / "mechanical_contract.json") or {}
    mcad_board = mcad_contract.get("board") if isinstance(mcad_contract.get("board"), dict) else {}
    fw_contract = _safe_read_json(fw_dir / "hardware_contract.json") or {}
    fw_ev = fw_contract.get("source_evidence") if isinstance(fw_contract.get("source_evidence"), dict) else {}
    fw_size_um = fw_ev.get("board_size_um") if isinstance(fw_ev.get("board_size_um"), list) and len(fw_ev.get("board_size_um")) >= 2 else None

    width_mm = (
        round(float(outline.get("w")) / 1000.0, 2)
        if isinstance(outline, dict) and outline.get("w")
        else round(float(board_size[0]) / 1000.0, 2)
        if board_size
        else mcad_board.get("width_mm")
        or (round(float(fw_size_um[0]) / 1000.0, 2) if fw_size_um else None)
    )
    height_mm = (
        round(float(outline.get("h")) / 1000.0, 2)
        if isinstance(outline, dict) and outline.get("h")
        else round(float(board_size[1]) / 1000.0, 2)
        if board_size
        else mcad_board.get("height_mm")
        or (round(float(fw_size_um[1]) / 1000.0, 2) if fw_size_um else None)
    )
    copper = board.get("copper") if isinstance(board.get("copper"), list) else []
    layers = board.get("layers") or len(copper) or mcad_board.get("layer_count") or fw_ev.get("layer_count") or None

    l4 = _safe_read_json(eda_dir / "l4_electrical_audit.json") or {}
    l4_summary = l4.get("summary") if isinstance(l4.get("summary"), dict) else {}
    l4_checks = l4.get("checks") if isinstance(l4.get("checks"), dict) else {}

    bom_rows: list[dict[str, str]] = []
    bom_path = eda_dir / "fab_release" / "BOM_SMT.csv"
    if bom_path.is_file():
        try:
            with bom_path.open("r", encoding="utf-8-sig", newline="") as f:
                reader = csv.DictReader(f)
                for row in reader:
                    bom_rows.append({k.strip(): (v or "").strip() for k, v in row.items() if k})
        except Exception:
            pass
    elif parts:
        for p in parts:
            src = p.get("source") if isinstance(p.get("source"), dict) else {}
            bom_rows.append({
                "Designator": str(p.get("id") or p.get("name") or p.get("ref") or ""),
                "Value": str(p.get("mpn") or p.get("value") or src.get("mpn") or ""),
                "Footprint": str((p.get("package") or {}).get("kind") if isinstance(p.get("package"), dict) else p.get("package") or ""),
                "LCSC": str(src.get("lcsc") or ""),
                "Tier": str(src.get("library_tier") or "standard"),
            })

    # --- MCAD telemetry ---
    mcad_processes: list[dict[str, Any]] = []
    for proc in ("print3d", "cnc", "sheet_metal"):
        ps = _read_mcad_process_summary(mcad_dir / proc)
        if ps:
            mcad_processes.append(ps)

    # --- FW telemetry ---
    fw_val = _safe_read_json(fw_dir / "validation_report.json") or {}
    mcu = fw_contract.get("mcu") if isinstance(fw_contract.get("mcu"), dict) else {}
    arch_hint = mcu.get("arch_hint") if isinstance(mcu.get("arch_hint"), dict) else {}
    buses = fw_contract.get("buses") if isinstance(fw_contract.get("buses"), list) else []
    target_build = fw_val.get("target_compile") or fw_val.get("arm_bare_metal") or fw_val.get("target_build") or {}
    qemu_sil = fw_val.get("qemu_arm_sil") or {}
    vhil = fw_val.get("vhil") or {}
    dtc_res = fw_val.get("dtc") or fw_val.get("device_tree") or {}
    audit_res = fw_val.get("static_audit") or fw_val.get("pin_audit") or {}

    # Discover inspectable files
    viewers = {
        "mcad_3d": (mcad_dir / "viewer.html").is_file(),
        "eda_3d": (eda_dir / "pcb_3d.html").is_file(),
        "eda_assembly_svg": (eda_dir / "assembly.svg").is_file(),
        "schematic_pages": [p.name for p in sorted(eda_dir.glob("page-*.svg"))],
        "drawings": [
            {"process": proc, "svg": f"mcad/{proc}/engineering_drawing.svg", "dxf": f"mcad/{proc}/engineering_drawing.dxf"}
            for proc in ("cnc", "print3d", "sheet_metal")
            if (mcad_dir / proc / "engineering_drawing.svg").is_file()
        ],
    }

    code_files: list[dict[str, str]] = []
    for rel in [
        "eda/request.json",
        "fw/firmware/include/board_contract.h",
        "fw/firmware/zephyr/board.overlay",
        "fw/firmware/flash/flash_openocd.cfg",
        "fw/validation_report.json",
        "mcad/mechanical_contract.json",
        "eda/l4_electrical_audit.json",
    ]:
        if (workspace / rel).is_file():
            code_files.append({"path": rel, "label": Path(rel).name})
    for dts in sorted((fw_dir / "firmware" / "dts").glob("*.dts")) if (fw_dir / "firmware" / "dts").is_dir() else []:
        rel = dts.relative_to(workspace).as_posix()
        code_files.append({"path": rel, "label": dts.name})
    for src_c in sorted((fw_dir / "firmware" / "src").glob("*.c")) if (fw_dir / "firmware" / "src").is_dir() else []:
        rel = src_c.relative_to(workspace).as_posix()
        code_files.append({"path": rel, "label": src_c.name})

    return {
        "homology": homology,
        "engineering_honesty": {
            "status": "review_only",
            "measured": False,
            "qualified": False,
            "production": False,
        },
        "eda": {
            "has_design": (eda_dir / "design.json").is_file(),
            "has_request": (eda_dir / "request.json").is_file(),
            "width_mm": width_mm,
            "height_mm": height_mm,
            "layers": layers,
            "part_count": len(parts),
            "route_count": len(routes),
            "l4_status": l4_summary.get("overall_status") or l4.get("status"),
            "l4_fail_count": l4_summary.get("fail_count"),
            "l4_unknown_mpns": l4_summary.get("unknown_mpn_count"),
            "l4_checks": {k: (v.get("status") if isinstance(v, dict) else v) for k, v in l4_checks.items()},
            "bom_count": len(bom_rows),
            "bom_rows": bom_rows[:200],
        },
        "mcad": {
            "has_contract": bool(mcad_contract),
            "port_count": len(mcad_contract.get("ports") or []),
            "mount_hole_count": len(mcad_contract.get("mounting_holes") or []),
            "processes": mcad_processes,
        },
        "fw": {
            "has_contract": bool(fw_contract),
            "mcu_part": mcu.get("mpn") or mcu.get("part") or mcu.get("name"),
            "mcu_arch": arch_hint.get("arch") or mcu.get("arch") or mcu.get("architecture"),
            "bus_count": len(buses),
            "bus_types": sorted({str(b.get("type") or b.get("kind") or "") for b in buses if isinstance(b, dict) and (b.get("type") or b.get("kind"))}),
            "overall_passed": fw_val.get("overall_pass") if "overall_pass" in fw_val else fw_val.get("passed"),
            "static_audit_violations": audit_res.get("violation_count", 0 if audit_res.get("passed") else None),
            "dtc_passed": dtc_res.get("passed"),
            "vhil_passed": vhil.get("passed"),
            "vhil_summary": vhil.get("summary") or (f"{vhil.get('passed_cases')}/{vhil.get('total_cases')}" if vhil.get("total_cases") else None),
            "qemu_sil_passed": qemu_sil.get("passed") if qemu_sil else None,
            "qemu_sil_status": qemu_sil.get("status") if qemu_sil else None,
            "target_build": target_build if isinstance(target_build, dict) else {},
            "has_firmware_bin": (fw_dir / "obj" / "firmware.bin").is_file(),
            "has_board_dtb": (fw_dir / "obj" / "board.dtb").is_file(),
        },
        "viewers": viewers,
        "code_files": code_files,
    }


def list_workspace_files(workspace: Path, limit: int = 250) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    if not workspace.is_dir():
        return items
    for p in sorted(workspace.rglob("*")):
        if p.is_file():
            rel = p.relative_to(workspace).as_posix()
            items.append({
                "path": rel,
                "size": p.stat().st_size,
                "domain": rel.split("/", 1)[0] if "/" in rel else "root",
            })
            if len(items) >= limit:
                break
    return items


def resolve_jailed_path(workspace: Path, rel_path: str) -> Path:
    clean = rel_path.lstrip("/\\")
    root = workspace.resolve()
    target = (root / clean).resolve()
    if not target.is_relative_to(root):
        raise PermissionError("Path escapes project workspace")
    return target


def build_workspace_zip_bytes(workspace: Path) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for p in sorted(workspace.rglob("*")):
            if p.is_file():
                zf.write(p, arcname=p.relative_to(workspace).as_posix())
    return buf.getvalue()


def _merged_host_env(env_extra: dict[str, str] | None = None) -> dict[str, str]:
    """Build subprocess environment with refreshed Windows User+Machine PATH so newly installed toolchains are visible."""
    env = os.environ.copy()
    env["PYTHONUTF8"] = "1"
    env["PYTHONUNBUFFERED"] = "1"
    if os.name == "nt":
        extra_paths: list[str] = []
        try:
            import winreg  # type: ignore

            for hive, subkey in [
                (winreg.HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment"),
                (winreg.HKEY_CURRENT_USER, r"Environment"),
            ]:
                try:
                    with winreg.OpenKey(hive, subkey) as k:
                        val, _ = winreg.QueryValueEx(k, "Path")
                        if isinstance(val, str):
                            extra_paths.extend(p.strip() for p in val.split(";") if p.strip())
                except OSError:
                    pass
        except Exception:
            pass
        # Also include standard Windows embedded toolchain install locations if present
        for std_dir in [
            r"C:\Tools\arm-none-eabi\bin",
            r"C:\Tools\aarch64-none-elf\bin",
            r"C:\Program Files\qemu",
            os.path.expandvars(r"%LOCALAPPDATA%\Microsoft\WinGet\Links"),
        ]:
            if os.path.isdir(std_dir):
                extra_paths.append(std_dir)
        existing = [p.strip() for p in env.get("PATH", "").split(";") if p.strip()]
        seen = {p.lower() for p in existing}
        for p in extra_paths:
            expanded = os.path.expandvars(p)
            if expanded and expanded.lower() not in seen and os.path.isdir(expanded):
                existing.append(expanded)
                seen.add(expanded.lower())
        env["PATH"] = ";".join(existing)
    if env_extra:
        env.update(env_extra)
    return env


async def _run_subprocess_stream(
    cmd: list[str],
    cwd: Path,
    env_extra: dict[str, str] | None,
    on_log: LogCallback | None = None,
    timeout_s: int = 420,
) -> tuple[int, str]:
    env = _merged_host_env(env_extra)

    if on_log:
        await on_log(f"$ {' '.join(cmd)}")

    proc = await asyncio.create_subprocess_exec(
        *cmd,
        cwd=str(cwd),
        env=env,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.STDOUT,
    )
    lines: list[str] = []

    async def _pump() -> None:
        assert proc.stdout is not None
        while True:
            raw = await proc.stdout.readline()
            if not raw:
                break
            line = raw.decode("utf-8", errors="replace").rstrip("\r\n")
            lines.append(line)
            if on_log:
                await on_log(line)

    try:
        await asyncio.wait_for(_pump(), timeout=timeout_s)
        rc = await asyncio.wait_for(proc.wait(), timeout=30)
    except asyncio.TimeoutError:
        proc.kill()
        msg = f"[TIMEOUT] Command exceeded {timeout_s}s and was terminated."
        lines.append(msg)
        if on_log:
            await on_log(msg)
        return 124, "\n".join(lines)

    return rc, "\n".join(lines)


async def run_pipeline_stage(
    workspace: Path,
    stage: str,
    on_log: LogCallback | None = None,
    options: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Execute a real stage (eda, l4, mcad, fw, full, atlas_brief) inside project workspace."""
    paths = get_repo_paths()
    opts = options or {}
    t0 = time.monotonic()
    eda_dir = workspace / "eda"
    mcad_dir = workspace / "mcad"
    fw_dir = workspace / "fw"
    eda_dir.mkdir(parents=True, exist_ok=True)
    mcad_dir.mkdir(parents=True, exist_ok=True)
    fw_dir.mkdir(parents=True, exist_ok=True)

    logs: list[str] = []

    async def emit(line: str) -> None:
        logs.append(line)
        if on_log:
            await on_log(line)

    stages = ["eda", "l4", "mcad", "fw"] if stage == "full" else [stage]
    stage_results: dict[str, Any] = {}
    overall_ok = True

    for st in stages:
        await emit(f"\n━━━ [{st.upper()}] Starting real toolchain execution ━━━")
        if st == "eda":
            req_path = eda_dir / "request.json"
            if not paths.aieda_exe:
                await emit("[ERROR] AI-EDA binary (aieda.exe) not found.")
                stage_results[st] = {"ok": False, "error": "aieda.exe not found"}
                overall_ok = False
                break
            if not req_path.is_file():
                if (eda_dir / "design.json").is_file():
                    await emit("[INFO] Existing design.json found without request.json; running independent verification...")
                    rc, _ = await _run_subprocess_stream(
                        [str(paths.aieda_exe), "verify", str(eda_dir)],
                        cwd=paths.eda_root,
                        env_extra={"AIEDA_LIBRARY": str(paths.eda_root / "library")},
                        on_log=emit,
                    )
                    stage_results[st] = {"ok": rc == 0, "returncode": rc, "mode": "verify"}
                    if rc != 0:
                        overall_ok = False
                else:
                    await emit("[ERROR] eda/request.json is missing. Create or edit a declarative board spec first.")
                    stage_results[st] = {"ok": False, "error": "Missing eda/request.json"}
                    overall_ok = False
                    break
            else:
                out_tmp = eda_dir
                rc, _ = await _run_subprocess_stream(
                    [str(paths.aieda_exe), "hdi", str(req_path), "--out", str(out_tmp)],
                    cwd=paths.eda_root,
                    env_extra={"AIEDA_LIBRARY": str(paths.eda_root / "library")},
                    on_log=emit,
                )
                stage_results[st] = {"ok": rc == 0, "returncode": rc, "design_sha256": sha256_file(eda_dir / "design.json")}
                if rc != 0:
                    overall_ok = False
                    if stage == "full":
                        break

        elif st == "l4":
            design_path = eda_dir / "design.json"
            l4_script = paths.eda_root / "experiments" / "l4_electrical_audit.py"
            if not design_path.is_file():
                await emit("[ERROR] eda/design.json not found. Run AI-EDA build first.")
                stage_results[st] = {"ok": False, "error": "Missing eda/design.json"}
                overall_ok = False
                break
            rc, _ = await _run_subprocess_stream(
                [paths.python_exe, str(l4_script), str(design_path), "--out", str(eda_dir / "l4_electrical_audit.json")],
                cwd=paths.eda_root,
                env_extra=None,
                on_log=emit,
            )
            stage_results[st] = {"ok": rc == 0, "returncode": rc}
            if rc != 0:
                overall_ok = False

        elif st == "mcad":
            design_path = eda_dir / "design.json"
            if not design_path.is_file():
                await emit("[ERROR] eda/design.json not found. Run AI-EDA build first.")
                stage_results[st] = {"ok": False, "error": "Missing eda/design.json"}
                overall_ok = False
                break
            rc, _ = await _run_subprocess_stream(
                [paths.python_exe, "-B", "-m", "ai_mcad", "pipeline", str(design_path), "-o", str(mcad_dir)],
                cwd=paths.mcad_root,
                env_extra={"PYTHONPATH": str(paths.mcad_root)},
                on_log=emit,
                timeout_s=600,
            )
            stage_results[st] = {"ok": rc == 0, "returncode": rc, "viewer": (mcad_dir / "viewer.html").is_file()}
            if rc != 0:
                overall_ok = False

        elif st == "fw":
            design_path = eda_dir / "design.json"
            if not design_path.is_file():
                await emit("[ERROR] eda/design.json not found. Run AI-EDA build first.")
                stage_results[st] = {"ok": False, "error": "Missing eda/design.json"}
                overall_ok = False
                break
            rc, _ = await _run_subprocess_stream(
                [paths.python_exe, "-B", "-m", "aifw", "run", str(design_path), "-o", str(fw_dir)],
                cwd=paths.fw_root,
                env_extra={"PYTHONPATH": str(paths.fw_root)},
                on_log=emit,
                timeout_s=300,
            )
            stage_results[st] = {"ok": rc == 0, "returncode": rc}
            if rc != 0:
                overall_ok = False

        elif st == "atlas_brief":
            if not is_atlas_enabled(paths):
                await emit("[INFO] OpenHardwareAtlas is disabled or not installed on this host (graceful fallback).")
                stage_results[st] = {"ok": True, "available": False}
            else:
                query = str(opts.get("query") or "STM32 CAN")
                rc, _ = await _run_subprocess_stream(
                    [paths.atlas_python_exe or paths.python_exe, "-B", "-m", "atlas", "search", query, "--limit", "5"],
                    cwd=paths.atlas_root,
                    env_extra={
                        "PYTHONPATH": str(paths.atlas_root),
                        "ATLAS_HOME": str(paths.atlas_root / ".local"),
                    },
                    on_log=emit,
                    timeout_s=60,
                )
                stage_results[st] = {"ok": rc == 0, "returncode": rc, "available": True}
                if rc != 0:
                    overall_ok = False

    duration_ms = int((time.monotonic() - t0) * 1000)
    homology = compute_project_homology(workspace)
    await emit(f"\n━━━ Pipeline finished ({'PASS' if overall_ok else 'FAILED'}) in {duration_ms} ms | Homology={homology['status']} ━━━")
    return {
        "ok": overall_ok,
        "duration_ms": duration_ms,
        "stages": stage_results,
        "homology": homology,
        "log_text": "\n".join(logs),
    }


def query_atlas_readonly(query: str, limit: int = 5, mode: str = "search") -> dict[str, Any]:
    """Synchronously query optional OpenHardwareAtlas read-only CLI if enabled & installed."""
    paths = get_repo_paths()
    if not paths.atlas_available:
        return {"available": False, "enabled": False, "reason": "OpenHardwareAtlas repository not found on host."}
    if not is_atlas_enabled(paths):
        return {"available": True, "enabled": False, "reason": "OpenHardwareAtlas plugin is disabled in Studio settings."}

    env = os.environ.copy()
    env["PYTHONPATH"] = str(paths.atlas_root)
    env["ATLAS_HOME"] = str(paths.atlas_root / ".local")
    env["PYTHONUTF8"] = "1"
    py = paths.atlas_python_exe or paths.python_exe

    if mode == "styles":
        cmd = [py, "-B", "-m", "atlas", "styles", "--board-type", query or "sbc"]
    elif mode == "summary":
        cmd = [py, "-B", "-m", "atlas", "summary", "--brief"]
    else:
        cmd = [py, "-B", "-m", "atlas", "search", query, "--limit", str(max(1, min(limit, 10)))]

    proc = subprocess.run(cmd, cwd=str(paths.atlas_root), env=env, capture_output=True, text=True, timeout=45)
    if proc.returncode != 0:
        return {"available": True, "enabled": True, "ok": False, "error": (proc.stderr or proc.stdout).strip()[:1200]}
    out = proc.stdout.strip()
    try:
        parsed = json.loads(out)
    except Exception:
        parsed = {"raw_output": out[:4000]}
    return {"available": True, "enabled": True, "ok": True, "data": parsed}


def probe_ecosystem_health() -> dict[str, Any]:
    """Probe all 3 public repos + optional private OpenHardwareAtlas + embedded toolchains."""
    paths = get_repo_paths()
    result: dict[str, Any] = {
        "repos": {},
        "toolchains": {},
        "atlas_available": paths.atlas_available,
        "atlas_enabled": is_atlas_enabled(paths),
    }

    # 1. AI-EDA
    eda_info: dict[str, Any] = {"name": "AI-EDA", "visibility": "public", "license": "MIT", "path": str(paths.eda_root), "ok": False}
    if paths.aieda_exe and paths.aieda_exe.is_file():
        p = subprocess.run([str(paths.aieda_exe), "-V"], capture_output=True, text=True, timeout=15)
        if p.returncode == 0:
            eda_info["ok"] = True
            eda_info["version"] = p.stdout.strip()
    result["repos"]["ai_eda"] = eda_info

    # 2. AI-MCAD
    mcad_info: dict[str, Any] = {"name": "AI-MCAD", "visibility": "public", "license": "MIT", "path": str(paths.mcad_root), "ok": False}
    if paths.mcad_root.is_dir():
        env = os.environ.copy()
        env["PYTHONPATH"] = str(paths.mcad_root)
        p = subprocess.run(
            [paths.python_exe, "-B", "-c", "import ai_mcad, cadquery; print(ai_mcad.__version__)"],
            env=env, capture_output=True, text=True, timeout=20,
        )
        if p.returncode == 0:
            mcad_info["ok"] = True
            mcad_info["version"] = f"ai-mcad {p.stdout.strip()} (OpenCASCADE/CadQuery)"
    result["repos"]["ai_mcad"] = mcad_info

    # 3. AI-FW + real embedded toolchains
    fw_info: dict[str, Any] = {"name": "AI-FW", "visibility": "public", "license": "MIT", "path": str(paths.fw_root), "ok": False}
    if paths.fw_root.is_dir():
        env = _merged_host_env({"PYTHONPATH": str(paths.fw_root)})
        p = subprocess.run(
            [paths.python_exe, "-B", "-c", "import aifw; print(aifw.__version__)"],
            env=env, capture_output=True, text=True, timeout=15,
        )
        if p.returncode == 0:
            fw_info["ok"] = True
            fw_info["version"] = f"aifw {p.stdout.strip()}"
        tp = subprocess.run(
            [paths.python_exe, "-B", "-m", "aifw", "toolchains"],
            cwd=str(paths.fw_root), env=env, capture_output=True, text=True, timeout=25,
        )
        if tp.returncode == 0:
            try:
                result["toolchains"] = json.loads(tp.stdout)
            except Exception:
                result["toolchains"] = {"raw": tp.stdout.strip()[:1000]}
    result["repos"]["ai_fw"] = fw_info

    # 4. Optional OpenHardwareAtlas (private read-only middleware)
    atlas_info: dict[str, Any] = {
        "name": "OpenHardwareAtlas",
        "visibility": "private",
        "optional": True,
        "available": paths.atlas_available,
        "enabled": is_atlas_enabled(paths),
        "path": str(paths.atlas_root),
        "ok": False,
    }
    if paths.atlas_available and is_atlas_enabled(paths):
        env = os.environ.copy()
        env["PYTHONPATH"] = str(paths.atlas_root)
        env["ATLAS_HOME"] = str(paths.atlas_root / ".local")
        p = subprocess.run(
            [paths.atlas_python_exe or paths.python_exe, "-B", "-c", "import atlas; print(atlas.__version__)"],
            env=env, capture_output=True, text=True, timeout=15,
        )
        if p.returncode == 0:
            atlas_info["ok"] = True
            atlas_info["version"] = f"atlas {p.stdout.strip()} (Read-Only Local MCP)"
    result["repos"]["atlas"] = atlas_info
    return result
