# AI-Hardware-Studio

**AI-Hardware-Studio** 是连接全栈开源硬件三仓（[`AI-EDA`](https://github.com/NoOneAhead/AI-EDA) · [`AI-MCAD`](https://github.com/NoOneAhead/AI-MCAD) · [`AI-FW`](https://github.com/NoOneAhead/AI-FW)）与可选本机私有知识中间件（`OpenHardwareAtlas`）的一体化 Web 工作台。

## 核心能力

- **用户与隔离工程工作区**：邮箱/用户名注册登录（PBKDF2-SHA256 + HttpOnly JWT 会话），每个硬件项目独享沙盒目录，支持一键导入已验收的 STM32G431 4L 认证标杆、Raspberry Pi 5 8L 旗舰标杆，或从 AI-EDA 声明式模板从零构建。
- **灵活合规的多模型接入**：
  - **OpenRouter OAuth PKCE (S256) 一键登录授权**：合规连接单个账号即可调度 Claude / GPT / Gemini / DeepSeek 全系模型。
  - **BYOK 多厂商加密 API Key**：原生支持 OpenAI 兼容协议、Anthropic Messages、Google Gemini Function Calling，后端 Fernet 加密存储永不回传明文，支持连通性测速与分角色模型路由。
  - **本机 Ollama 零成本接入**：自动探测 `127.0.0.1:11434` 已安装模型。
- **三仓真实引擎直连（零模拟）**：
  - AI 硬件总师通过流式 SSE Tool Calling 实时调用 `AI-EDA`、`AI-MCAD`、`AI-FW` 及可选 `OpenHardwareAtlas`；
  - 即使暂未配置大模型 API，也可直接使用嵌入式 3D PBR 机电视口、2D ISO 图纸检视、BOM/LCSC 检索、三向 SHA-256 同源校验与一键流水线调度。

## 快速启动

```powershell
# 1. 构建前端（首次或更新前端代码后）
cd E:\Project\AI-Hardware-Studio\frontend
npm.cmd install
npm.cmd run build

# 2. 启动 Studio（同时提供 API 与已构建的 Web UI）
cd E:\Project\AI-Hardware-Studio
.\start_studio.ps1
```

默认访问地址：`http://127.0.0.1:8780`

## 环境变量（可选）

- `AIEDA_ROOT` / `AIMCAD_ROOT` / `AIFW_ROOT` / `OPENHARDWARE_ATLAS_ROOT`：指定各仓路径（默认自动探测同级目录 `../AI-EDA` 等）
- `STUDIO_PORT`：服务监听端口（默认 `8780`）
- `STUDIO_SECRET_KEY`：生产环境主密钥（未设置时自动在 `.studio_data/.master.key` 生成持久化本机密钥）
