"""Export sanitized static dual-benchmark demo bundles into frontend/public/demo-data for GitHub Pages."""

from __future__ import annotations

import json
import re
import shutil
import sys
from pathlib import Path

STUDIO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(STUDIO_ROOT / "backend"))

from app.config import get_repo_paths  # noqa: E402
from app.services.repo_bridge import (  # noqa: E402
    BENCHMARK_TEMPLATES,
    collect_project_telemetry,
    seed_project_workspace,
)

OUT_ROOT = STUDIO_ROOT / "frontend" / "public" / "demo-data"
TMP_STAGE = STUDIO_ROOT / ".studio_data" / "static_export_stage"

PATH_SCRUB_PATTERNS = [
    (re.compile(r"C:\\\\Users\\\\Administrator[^\"]*\\\\bin\\\\", re.I), "<toolchain>/bin/"),
    (re.compile(r"C:\\Users\\Administrator[^\"]*\\bin\\", re.I), "<toolchain>/bin/"),
    (re.compile(r"C:\\\\Tools\\\\", re.I), "<tools>/"),
    (re.compile(r"C:\\Tools\\", re.I), "<tools>/"),
    (re.compile(r"C:\\\\Program Files\\\\qemu", re.I), "<tools>/qemu"),
    (re.compile(r"C:\\Program Files\\qemu", re.I), "<tools>/qemu"),
    (re.compile(r"E:\\\\Project\\\\", re.I), "<repos>/"),
    (re.compile(r"E:\\Project\\", re.I), "<repos>/"),
    (re.compile(r"E:/Project/", re.I), "<repos>/"),
    (re.compile(r"C:\\\\Users\\\\Administrator", re.I), "<user>"),
    (re.compile(r"C:\\Users\\Administrator", re.I), "<user>"),
]


def scrub_text(text: str) -> str:
    out = text
    for pat, repl in PATH_SCRUB_PATTERNS:
        out = pat.sub(repl, out)
    return out


def copy_sanitized_text(src: Path, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    raw = src.read_text("utf-8", errors="replace")
    dst.write_text(scrub_text(raw), encoding="utf-8")


def copy_binary(src: Path, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, dst)


def export_benchmark(template_id: str) -> dict:
    stage = TMP_STAGE / template_id
    if stage.exists():
        shutil.rmtree(stage)
    seed_project_workspace(stage, template_id)
    tel = collect_project_telemetry(stage)

    dest = OUT_ROOT / template_id
    if dest.exists():
        shutil.rmtree(dest)
    dest.mkdir(parents=True, exist_ok=True)

    # Copy sanitized HTML viewers, SVGs & mechanical BOMs
    for rel in [
        "mcad/viewer.html",
        "eda/pcb_3d.html",
        "eda/assembly.svg",
        "mcad/cnc/engineering_drawing.svg",
        "mcad/print3d/engineering_drawing.svg",
        "mcad/sheet_metal/engineering_drawing.svg",
        "mcad/cnc/mechanical_bom.json",
        "mcad/print3d/mechanical_bom.json",
        "mcad/sheet_metal/mechanical_bom.json",
    ]:
        src = stage / rel
        if src.is_file():
            copy_sanitized_text(src, dest / rel)

    # Schematic pages (cap at first 4 pages to keep repo nimble)
    kept_pages = []
    for p in sorted((stage / "eda").glob("page-*.svg"))[:4]:
        copy_sanitized_text(p, dest / "eda" / p.name)
        kept_pages.append(p.name)
    tel["viewers"]["schematic_pages"] = kept_pages

    # Copy sanitized code/contract/spec files listed in telemetry
    kept_code = []
    for cf in tel.get("code_files", []):
        rel = cf["path"]
        src = stage / rel
        if src.is_file() and src.stat().st_size < 450_000:
            copy_sanitized_text(src, dest / rel)
            kept_code.append(cf)
    tel["code_files"] = kept_code

    # Save sanitized telemetry.json
    (dest / "telemetry.json").write_text(
        scrub_text(json.dumps(tel, indent=2, ensure_ascii=False)),
        encoding="utf-8",
    )

    total_bytes = sum(p.stat().st_size for p in dest.rglob("*") if p.is_file())
    print(f"Exported {template_id}: {total_bytes / 1024 / 1024:.2f} MB | homology={tel['homology']['status']}")
    return {
        "template_id": template_id,
        "homology": tel["homology"],
        "has_3d_viewer": tel["viewers"]["mcad_3d"] or tel["viewers"]["eda_3d"],
    }


def main() -> None:
    paths = get_repo_paths()
    if OUT_ROOT.exists():
        shutil.rmtree(OUT_ROOT)
    OUT_ROOT.mkdir(parents=True, exist_ok=True)
    TMP_STAGE.mkdir(parents=True, exist_ok=True)

    demos = {}
    for tid in ("stm32-industrial-4l", "rpi5-8l-sbc"):
        demos[tid] = export_benchmark(tid)

    # Export declarative starter specs for browser-mode project creation
    tpl_dir = OUT_ROOT / "templates"
    tpl_dir.mkdir(parents=True, exist_ok=True)
    for t in BENCHMARK_TEMPLATES:
        ex = t.get("eda_example")
        if ex:
            src = paths.eda_root / ex
            if src.is_file():
                copy_sanitized_text(src, tpl_dir / f"{t['id']}.json")

    catalog = {
        "templates": BENCHMARK_TEMPLATES,
        "demos": demos,
    }
    (OUT_ROOT / "catalog.json").write_text(json.dumps(catalog, indent=2, ensure_ascii=False), encoding="utf-8")

    shutil.rmtree(TMP_STAGE, ignore_errors=True)
    grand_mb = sum(p.stat().st_size for p in OUT_ROOT.rglob("*") if p.is_file()) / 1024 / 1024
    print(f"TOTAL demo-data size: {grand_mb:.2f} MB")


if __name__ == "__main__":
    main()
