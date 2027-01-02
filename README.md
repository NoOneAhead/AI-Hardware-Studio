# AI-Hardware-Studio

[![Live on GitHub Pages](https://img.shields.io/badge/Live%20Demo-GitHub%20Pages-0ea5e9?style=flat-square&logo=github)](https://nooneahead.github.io/AI-Hardware-Studio/)
[![License: MIT](https://img.shields.io/badge/License-MIT-10b981?style=flat-square)](LICENSE)
[![Ecosystem](https://img.shields.io/badge/Ecosystem-AI--EDA%20%C2%B7%20AI--MCAD%20%C2%B7%20AI--FW-818cf8?style=flat-square)](#connected-repositories)

**AI-Hardware-Studio** is an AI-native full-stack hardware engineering web workbench that unifies [**AI-EDA**](https://github.com/NoOneAhead/AI-EDA) (PCB & L4 electrical audit), [**AI-MCAD**](https://github.com/NoOneAhead/AI-MCAD) (3D Print / 3+2 CNC / Sheet Metal OpenCASCADE B-Rep enclosures), and [**AI-FW**](https://github.com/NoOneAhead/AI-FW) (contract-locked firmware, Device Tree, and QEMU ARM SIL) under a single **3-way SHA-256 Single Source of Truth** workspace.

> **Live Public Workbench**: **[https://nooneahead.github.io/AI-Hardware-Studio/](https://nooneahead.github.io/AI-Hardware-Studio/)**

---

## Dual-Mode Architecture (Public Edge + Full-Stack Compute)

```mermaid
flowchart LR
    UI["AI-Hardware-Studio Web UI\nDark Precision Lab / Swiss Light\nWebGL 3D · 2D ISO SVG · BOM · Agent Chat"]
    subgraph EDGE["Mode A · GitHub Pages (Zero-Install Public Web)"]
        DEMO["Bundled Verified Benchmarks\nSTM32G431 4L + Raspberry Pi 5 8L"]
        LLM_B["Direct Browser LLM\nOpenRouter OAuth PKCE · BYOK · Ollama"]
    end
    subgraph SERVER["Mode B · Local / Self-Hosted FastAPI Compute Backend"]
        API["FastAPI + SQLite + Fernet Vault\nJWT Auth · SSE Streaming Orchestrator"]
        EDA["AI-EDA v1.0.0\nRust HDI · L4 Audit · STEP/GLB"]
        MCAD["AI-MCAD v1.0.0\nOpenCASCADE 3-Process DFM/DFA"]
        FW["AI-FW v1.0.0\nARM/ARM64 GCC · DTC · QEMU SIL"]
    end
    UI --> DEMO
    UI --> LLM_B
    UI -. "Connect Compute Backend URL" .-> API
    API --> EDA
    API --> MCAD
    API --> FW
```

- **GitHub Pages Public Edition (`https://nooneahead.github.io/AI-Hardware-Studio/`)**:
  - Works immediately in any browser with **zero installation** (create a local account or sign in to enter the workbench).
  - Preloaded with both verified dual-benchmark deliverables (**STM32G431 4L Industrial** & **Raspberry Pi 5 8L SBC**): refined 579/404-solid PCB + interactive WebGL PBR 3D enclosures (with full stainless screws, brass inserts, PEM standoffs, thermal pads, rubber feet, XYZ clipping, layered explode, 3-process switching), 2D ISO engineering drawings, searchable electronic & mechanical hardware BOMs, L4/DFM/DFA/QEMU verification telemetry, and C/DTS/Zephyr contracts.
  - Includes the built-in **1,024 Certified Commercial Components & 131 Autonomous 3D Model Library** (`683` unique packages, `17,237` OpenCASCADE watertight solids, zero third-party static meshes) with interactive 3D showcase and instant catalog search.
  - Supports **real browser-direct OpenRouter OAuth PKCE (`S256`) one-click login**, BYOK API keys (stored locally in your browser only), and local Ollama for live AI Orchestrator analysis.
- **Full-Stack Compute Mode (Local or Self-Hosted Server)**:
  - Runs the included FastAPI backend (`backend/`) with PBKDF2-SHA256 auth, Fernet-encrypted API keys, isolated per-project sandboxes, and real subprocess execution of `AI-EDA`, `AI-MCAD`, `AI-FW`, plus optional read-only `OpenHardwareAtlas` when present on host.
  - Even when opened from GitHub Pages, you can enter your local or cloud backend URL inside **引擎与工具链 → 算力后端连接器** to unlock native real-time PCB/CAD/firmware builds!

---

## Connected Repositories

| Repository | Role | License |
| :--- | :--- | :---: |
| [**NoOneAhead/AI-EDA**](https://github.com/NoOneAhead/AI-EDA) | Declarative schematic/PCB layout & routing, L4 PDN/thermal audit, KiCad/JLCPCB & STEP/GLB export | MIT |
| [**NoOneAhead/AI-MCAD**](https://github.com/NoOneAhead/AI-MCAD) | OpenCASCADE B-Rep 3D Print / 3+2 CNC / Sheet Metal enclosures, DFM/DFA, 2D drawings & WebGL viewer | MIT |
| [**NoOneAhead/AI-FW**](https://github.com/NoOneAhead/AI-FW) | SHA-256 hardware contracts, zero-hallucination pin audit, ARM/ARM64 cross-compile, DTB & QEMU SIL | MIT |

---

## Quick Start (Full-Stack Local Compute Mode)

Prerequisites: **Python 3.11+**, **Node.js 20+**, and sibling checkouts of `AI-EDA`, `AI-MCAD`, and `AI-FW` (or configure paths via `AIEDA_ROOT`, `AIMCAD_ROOT`, `AIFW_ROOT`).

```bash
# 1. Clone AI-Hardware-Studio alongside AI-EDA, AI-MCAD, and AI-FW
git clone https://github.com/NoOneAhead/AI-Hardware-Studio.git
cd AI-Hardware-Studio

# 2. Install backend dependencies
python -m pip install -r backend/requirements.txt

# 3. Build frontend
cd frontend
npm install
npm run build
cd ..

# 4. Run full-stack Studio (serves Web UI + FastAPI compute backend on http://127.0.0.1:8780)
PYTHONPATH=backend python -m uvicorn app.main:app --host 127.0.0.1 --port 8780
```

On Windows PowerShell, you can also run `./start_studio.ps1` after building the frontend.

### Run Backend Tests

```bash
python -m pytest tests/test_studio_api.py -v
```

---

## Admin Analytics & Visitor Audit Dashboard

- **Built-In Admin Dashboard (`后台数据统计`)**: Restricted strictly to admin accounts (the first registered user or emails listed in `STUDIO_ADMIN_EMAILS`; non-admins receive `HTTP 403`). Tracks timestamps, client IP (with 1-click Masked `a.b.c.*` vs Raw IP toggle), country/city, device type, page views, clicks, 3D/2D/BOM interactions, pipeline runs, and AI chat usage, with UTF-8 CSV export.
- **Public GitHub Pages Edge Collector ([edge-analytics/](edge-analytics/README.md))**: Includes a zero-cost **Cloudflare Worker + D1 SQLite** collector (100,000 free requests/day) implementing the exact same `/api/analytics/*` contract so global visitors to `https://nooneahead.github.io/AI-Hardware-Studio/` are tracked with real `CF-Connecting-IP` and geolocation.

---

## Engineering Honesty & Security

- All automated hardware deliverables retain `status: "review_only"`, `measured: false`, `qualified: false`, and `production: false` until physical EVT/DVT bench validation and qualified human engineering sign-off.
- Full-stack server mode encrypts user API keys at rest with Fernet (never returned in plaintext) and jails all project file access strictly within each project's isolated workspace.
- GitHub Pages mode keeps user credentials strictly inside the visitor's own browser storage and never transmits keys to any proxy owned by this project.

## License

Released under the [MIT License](LICENSE).
