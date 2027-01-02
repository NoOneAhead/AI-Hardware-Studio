"""Export sanitized static dual-benchmark demo bundles into frontend/public/demo-data for GitHub Pages."""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
from collections import Counter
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


def export_certified_library(eda_root: Path) -> dict:
    """Export sanitized 1,024-part certified catalog JSON & interactive 3D showcase HTML."""
    exp_dir = eda_root / "experiments"
    if str(exp_dir) not in sys.path:
        sys.path.insert(0, str(exp_dir))
    import audit_certified_library as acl  # type: ignore
    import export_3d  # type: ignore
    import fab_pack  # type: ignore

    dev_dir = eda_root / "library" / "certified" / "devices"
    showcase_dir = eda_root / "build" / "certified-3d-showcase"
    report_path = showcase_dir / "showcase_report.json"
    html_src = showcase_dir / "certified-3d-showcase-3d.html"

    rep = json.loads(report_path.read_text("utf-8")) if report_path.is_file() else {}
    smt_map = fab_pack.DEFAULT_SMT_MAP

    parts = []
    cats: Counter[str] = Counter()
    cls_dist: Counter[str] = Counter()
    pkgs: set[str] = set()
    lcsc_mapped = 0
    lcsc_basic = 0
    lcsc_extended = 0

    for fp in sorted(dev_dir.glob("*.json")):
        card = json.loads(fp.read_text("utf-8"))
        mpn = str(card.get("mpn") or fp.stem)
        pkg = str(card.get("package") or "")
        pkgs.add(pkg)
        cat = acl.classify_certified_card(card)
        cats[cat] += 1

        pins = card.get("pins") or []
        params = card.get("parameters") if isinstance(card.get("parameters"), dict) else {}
        synth = {
            "id": "X1",
            "mpn": mpn,
            "package": {
                "kind": pkg,
                "sites": [[p.get("number", i)] for i, p in enumerate(pins)],
                "source": params,
            },
        }
        cls3d = export_3d._classify_part(synth)
        cls_dist[cls3d] += 1

        order_mpn = str(params.get("order_mpn") or "")
        hit = smt_map.get(mpn) or smt_map.get(order_mpn) or smt_map.get(fp.stem)
        lcsc_code = ""
        is_basic = False
        if isinstance(hit, dict) and str(hit.get("lcsc") or "").strip():
            lcsc_code = str(hit["lcsc"]).strip()
            is_basic = bool(hit.get("basic"))
            lcsc_mapped += 1
            if is_basic:
                lcsc_basic += 1
            else:
                lcsc_extended += 1

        sha_file = fp.with_suffix(".sha256")
        sha_hex = sha_file.read_text("utf-8").strip().split()[0] if sha_file.is_file() else ""
        body_um = card.get("body_um") or [0, 0]
        height_um = int(card.get("height_um") or 0)
        ver = card.get("verification") if isinstance(card.get("verification"), dict) else {}

        parts.append(
            {
                "mpn": mpn,
                "manufacturer": str(card.get("manufacturer") or ""),
                "package": pkg,
                "category": cat,
                "class_3d": cls3d,
                "pins": len(pins),
                "body_mm": [round(float(body_um[0]) / 1000.0, 3), round(float(body_um[1]) / 1000.0, 3)],
                "height_mm": round(float(height_um) / 1000.0, 3),
                "lcsc": lcsc_code,
                "lcsc_basic": is_basic,
                "datasheet_url": str(ver.get("datasheet_url") or ""),
                "sha256": sha_hex,
            }
        )

    try:
        eda_commit = subprocess.check_output(
            ["git", "-C", str(eda_root), "rev-parse", "--short", "HEAD"], text=True
        ).strip()
    except Exception:
        eda_commit = ""

    exp_sum = rep.get("export_summary") if isinstance(rep.get("export_summary"), dict) else {}
    summary = {
        "total_parts": len(parts),
        "unique_packages": len(pkgs),
        "supported_3d_classes": int(rep.get("supported_3d_classes_total") or len(export_3d.SUPPORTED_3D_CLASSES)),
        "used_3d_classes": len(cls_dist),
        "fallback_ic_count": int(rep.get("fallback_ic_count", 0)),
        "step_solids": int((exp_sum.get("step") or {}).get("solids") or 0),
        "glb_triangles": int((exp_sum.get("glb") or {}).get("triangles") or 0),
        "max_overhang_mm": float((exp_sum.get("envelope_check") or {}).get("max_overhang_mm", 0.0)),
        "lcsc_mapped": lcsc_mapped,
        "lcsc_basic": lcsc_basic,
        "lcsc_extended": lcsc_extended,
        "categories": dict(cats),
        "class_distribution": dict(cls_dist),
        "generated_from_commit": eda_commit,
    }

    lib_out = OUT_ROOT / "library"
    lib_out.mkdir(parents=True, exist_ok=True)
    (lib_out / "catalog.json").write_text(
        scrub_text(json.dumps({"summary": summary, "parts": parts}, ensure_ascii=False, separators=(",", ":"))),
        encoding="utf-8",
    )
    if html_src.is_file():
        copy_sanitized_text(html_src, lib_out / "showcase-3d.html")

    lib_mb = sum(p.stat().st_size for p in lib_out.rglob("*") if p.is_file()) / 1024 / 1024
    print(f"Exported library showcase: {len(parts)} parts, {len(pkgs)} pkgs, {summary['supported_3d_classes']} 3D classes ({lib_mb:.2f} MB)")
    return summary


def main() -> None:
    paths = get_repo_paths()
    if OUT_ROOT.exists():
        shutil.rmtree(OUT_ROOT)
    OUT_ROOT.mkdir(parents=True, exist_ok=True)
    TMP_STAGE.mkdir(parents=True, exist_ok=True)

    demos = {}
    for tid in ("stm32-industrial-4l", "rpi5-8l-sbc"):
        demos[tid] = export_benchmark(tid)

    library_summary = export_certified_library(paths.eda_root)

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
        "library": library_summary,
    }
    (OUT_ROOT / "catalog.json").write_text(json.dumps(catalog, indent=2, ensure_ascii=False), encoding="utf-8")

    shutil.rmtree(TMP_STAGE, ignore_errors=True)
    grand_mb = sum(p.stat().st_size for p in OUT_ROOT.rglob("*") if p.is_file()) / 1024 / 1024
    print(f"TOTAL demo-data size: {grand_mb:.2f} MB")


if __name__ == "__main__":
    main()
