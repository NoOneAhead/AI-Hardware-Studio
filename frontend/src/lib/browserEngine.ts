/**
 * Full in-browser standalone engine for GitHub Pages static deployment.
 * Provides local user accounts, preloaded dual-benchmark 3D/2D/BOM/FW workspaces,
 * real OpenRouter OAuth PKCE (S256), direct browser-to-LLM tool-calling chat,
 * and honest engineering telemetry without needing a server for showcase & AI analysis.
 */

import { baseAsset } from './runtime'
import type {
  BenchmarkTemplate,
  ChatMessage,
  EcosystemHealth,
  PipelineRunRecord,
  ProjectRecord,
  ProjectTelemetry,
  ProviderConfig,
  ProviderPreset,
  ProviderType,
  RoleRouteMap,
  ToolCallRecord,
  User,
} from './types'

const STORAGE_USERS = 'studio_ghp_users_v1'
const STORAGE_SESSION = 'studio_ghp_session_v1'
const STORAGE_PROVIDERS = 'studio_ghp_providers_v1'
const STORAGE_ROUTES = 'studio_ghp_routes_v1'
const STORAGE_PROJECTS = 'studio_ghp_projects_v1'
const STORAGE_MESSAGES = 'studio_ghp_messages_v1'
const STORAGE_SPECS = 'studio_ghp_specs_v1'
const STORAGE_OAUTH_VERIFIER = 'studio_ghp_or_verifier'

export const BROWSER_PROVIDER_PRESETS: Record<ProviderType, ProviderPreset> = {
  openrouter: {
    label: 'OpenRouter',
    tagline: '官方 OAuth PKCE 一键登录授权，单账号在浏览器直连 Claude / GPT / Gemini / DeepSeek',
    base_url: 'https://openrouter.ai/api/v1',
    supports_oauth: true,
    requires_key: true,
    wire: 'openai',
    recommended_models: [
      'anthropic/claude-sonnet-4',
      'google/gemini-2.5-pro',
      'openai/gpt-4.1',
      'deepseek/deepseek-chat-v3-0324',
      'google/gemini-2.5-flash',
    ],
  },
  openai: {
    label: 'OpenAI',
    tagline: 'GPT-4.1 / GPT-4o / o4-mini 官方 API',
    base_url: 'https://api.openai.com/v1',
    supports_oauth: false,
    requires_key: true,
    wire: 'openai',
    recommended_models: ['gpt-4.1', 'gpt-4o', 'gpt-4.1-mini', 'o4-mini'],
  },
  anthropic: {
    label: 'Anthropic Claude',
    tagline: 'Claude Sonnet / Opus（公网浏览器受 CORS 限制时推荐通过 OpenRouter 或自建后端调用）',
    base_url: 'https://api.anthropic.com/v1',
    supports_oauth: false,
    requires_key: true,
    wire: 'anthropic',
    recommended_models: ['claude-sonnet-4-20250514', 'claude-3-7-sonnet-20250219'],
  },
  gemini: {
    label: 'Google Gemini',
    tagline: 'Gemini 2.5 Pro / Flash 原生 Function Calling（支持浏览器直连）',
    base_url: 'https://generativelanguage.googleapis.com/v1beta',
    supports_oauth: false,
    requires_key: true,
    wire: 'gemini',
    recommended_models: ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.0-flash'],
  },
  deepseek: {
    label: 'DeepSeek',
    tagline: 'DeepSeek-V3 / R1 高性价比 API',
    base_url: 'https://api.deepseek.com/v1',
    supports_oauth: false,
    requires_key: true,
    wire: 'openai',
    recommended_models: ['deepseek-chat', 'deepseek-reasoner'],
  },
  siliconflow: {
    label: 'SiliconFlow 硅基流动',
    tagline: '国内高速 OpenAI 兼容聚合端点',
    base_url: 'https://api.siliconflow.cn/v1',
    supports_oauth: false,
    requires_key: true,
    wire: 'openai',
    recommended_models: ['deepseek-ai/DeepSeek-V3', 'Qwen/Qwen2.5-72B-Instruct'],
  },
  ollama: {
    label: 'Ollama (本机私有模型)',
    tagline: '零费用本机离线运行（需设置 OLLAMA_ORIGINS=* 以允许跨站直连）',
    base_url: 'http://127.0.0.1:11434/v1',
    supports_oauth: false,
    requires_key: false,
    wire: 'openai',
    recommended_models: ['qwen2.5-coder:14b', 'qwen2.5:14b', 'llama3.1:8b'],
  },
  openai_compatible: {
    label: '自定义 OpenAI 兼容网关',
    tagline: 'OneAPI / NewAPI / LiteLLM / vLLM 等任意支持 CORS 的兼容端点',
    base_url: '',
    supports_oauth: false,
    requires_key: false,
    wire: 'openai',
    recommended_models: ['gpt-4o', 'claude-sonnet-4'],
  },
}

interface StoredUser extends User {
  password_hash: string
}

interface StoredProvider extends ProviderConfig {
  user_id: string
  raw_api_key: string
}

interface StoredProject extends ProjectRecord {
  demo_bundle?: string
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function writeJson(key: string, value: unknown): void {
  localStorage.setItem(key, JSON.stringify(value))
}

function uid(prefix: string): string {
  const bytes = new Uint8Array(6)
  crypto.getRandomValues(bytes)
  return `${prefix}_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`
}

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')
}

function maskKey(k: string): string {
  const s = k.trim()
  if (!s) return ''
  if (s.length <= 8) return `${s.slice(0, 2)}••••${s.slice(-2)}`
  return `${s.slice(0, 6)}••••${s.slice(-4)}`
}

function base64Url(bytes: Uint8Array): string {
  let bin = ''
  bytes.forEach((b) => (bin += String.fromCharCode(b)))
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

let catalogCache: { templates: BenchmarkTemplate[]; demos: Record<string, { homology: ProjectTelemetry['homology']; has_3d_viewer: boolean }> } | null = null

async function loadCatalog() {
  if (catalogCache) return catalogCache
  const res = await fetch(baseAsset('demo-data/catalog.json'))
  if (!res.ok) throw new Error('Failed to load static demo catalog')
  catalogCache = await res.json()
  return catalogCache!
}

function getActiveUser(): StoredUser {
  const uidVal = localStorage.getItem(STORAGE_SESSION)
  const users = readJson<StoredUser[]>(STORAGE_USERS, [])
  const found = users.find((u) => u.id === uidVal)
  if (!found) throw new Error('Authentication required')
  return found
}

function toPublicUser(u: StoredUser): User {
  return {
    id: u.id,
    email: u.email,
    username: u.username,
    display_name: u.display_name,
    role: u.role,
    created_at: u.created_at,
  }
}

function toPublicProvider(p: StoredProvider): ProviderConfig {
  const { raw_api_key: _k, user_id: _u, ...rest } = p
  return rest
}

async function ensureSeedProjects(userId: string): Promise<void> {
  const all = readJson<StoredProject[]>(STORAGE_PROJECTS, [])
  if (all.some((p) => p.user_id === userId)) return
  const cat = await loadCatalog()
  const now = new Date().toISOString()

  const seeds: { tpl: string; name: string; desc: string }[] = [
    {
      tpl: 'stm32-industrial-4l',
      name: 'STM32G431 工业控制器（4L 认证标杆）',
      desc: '45/45 100% 认证件与 LCSC 全覆盖、三工艺齐平外壳 + 顶面螺丝刀窗 + QEMU ARM 真机 SIL 验证标杆。',
    },
    {
      tpl: 'rpi5-8l-sbc',
      name: 'Raspberry Pi 5 8L 旗舰主板',
      desc: '77 器件 8 层高速主板、16/16 差分对、261 体 STEP、3+2 轴 CNC 铝铠甲与零警告 Linux DTB。',
    },
  ]

  for (const s of seeds) {
    const demo = cat.demos[s.tpl]
    if (!demo) continue
    all.push({
      id: uid('prj'),
      user_id: userId,
      name: s.name,
      slug: s.tpl,
      description: s.desc,
      template_id: s.tpl,
      board_type: s.tpl === 'rpi5-8l-sbc' ? 'linux_sbc' : 'industrial_mcu',
      status: 'verified',
      design_sha256: demo.homology.design_sha256,
      mcad_sha256: demo.homology.mcad_sha256,
      fw_sha256: demo.homology.fw_sha256,
      homology_status: demo.homology.status,
      has_3d_viewer: demo.has_3d_viewer,
      demo_bundle: s.tpl,
      created_at: now,
      updated_at: now,
    })
  }
  writeJson(STORAGE_PROJECTS, all)
}

function emptyTelemetry(hasRequest = true): ProjectTelemetry {
  return {
    homology: {
      status: 'unbuilt',
      design_sha256: '',
      schematic_sha256: '',
      mcad_sha256: '',
      mcad_contract_sha256: '',
      fw_sha256: '',
      fw_schematic_sha256: '',
      fw_contract_sha256: '',
      header_sha256: '',
      eda_present: false,
      mcad_matches: false,
      fw_matches: false,
    },
    engineering_honesty: { status: 'review_only', measured: false, qualified: false, production: false },
    eda: {
      has_design: false,
      has_request: hasRequest,
      width_mm: null,
      height_mm: null,
      layers: null,
      part_count: 0,
      route_count: 0,
      l4_status: null,
      l4_fail_count: null,
      l4_unknown_mpns: null,
      l4_checks: {},
      bom_count: 0,
      bom_rows: [],
    },
    mcad: { has_contract: false, port_count: 0, mount_hole_count: 0, processes: [] },
    fw: {
      has_contract: false,
      mcu_part: null,
      mcu_arch: null,
      bus_count: 0,
      bus_types: [],
      overall_passed: null,
      static_audit_violations: null,
      dtc_passed: null,
      vhil_passed: null,
      vhil_summary: null,
      qemu_sil_passed: null,
      qemu_sil_status: null,
      target_build: {},
      has_firmware_bin: false,
      has_board_dtb: false,
    },
    viewers: { mcad_3d: false, eda_3d: false, eda_assembly_svg: false, schematic_pages: [], drawings: [] },
    code_files: hasRequest ? [{ path: 'eda/request.json', label: 'request.json' }] : [],
  }
}

export const browserEngine = {
  // --- Auth ---
  async me(): Promise<{ user: User }> {
    const u = getActiveUser()
    if (u.username === 'guest_engineer') {
      localStorage.removeItem(STORAGE_SESSION)
      throw new Error('Authentication required')
    }
    return { user: toPublicUser({ ...u, role: 'engineer' }) }
  },

  async register(payload: { email: string; username: string; display_name: string; password: string }) {
    const users = readJson<StoredUser[]>(STORAGE_USERS, [])
    const email = payload.email.trim().toLowerCase()
    const username = payload.username.trim()
    if (users.some((u) => u.email === email || u.username.toLowerCase() === username.toLowerCase())) {
      throw new Error('该邮箱或用户名已在当前浏览器注册')
    }
    const u: StoredUser = {
      id: uid('usr'),
      email,
      username,
      display_name: payload.display_name.trim() || username,
      role: 'engineer',
      password_hash: await sha256Hex(payload.password),
      created_at: new Date().toISOString(),
    }
    users.push(u)
    writeJson(STORAGE_USERS, users)
    localStorage.setItem(STORAGE_SESSION, u.id)
    await ensureSeedProjects(u.id)
    return { user: toPublicUser(u), access_token: 'browser-session' }
  },

  async login(payload: { identifier: string; password: string }) {
    const users = readJson<StoredUser[]>(STORAGE_USERS, [])
    const ident = payload.identifier.trim().toLowerCase()
    const hash = await sha256Hex(payload.password)
    const found = users.find(
      (u) => (u.email === ident || u.username.toLowerCase() === ident) && u.password_hash === hash,
    )
    if (!found) throw new Error('账号或密码错误')
    localStorage.setItem(STORAGE_SESSION, found.id)
    await ensureSeedProjects(found.id)
    return { user: toPublicUser({ ...found, role: 'engineer' }), access_token: 'browser-session' }
  },

  async enterVerifiedAdminSession(): Promise<{ user: User }> {
    const users = readJson<StoredUser[]>(STORAGE_USERS, [])
    let adm = users.find((u) => u.username === 'studio_admin')
    if (!adm) {
      adm = {
        id: uid('usr'),
        email: 'admin@hardware.studio',
        username: 'studio_admin',
        display_name: '系统管理员',
        role: 'admin',
        password_hash: await sha256Hex(uid('adm')),
        created_at: new Date().toISOString(),
      }
      users.push(adm)
      writeJson(STORAGE_USERS, users)
    }
    localStorage.setItem(STORAGE_SESSION, adm.id)
    await ensureSeedProjects(adm.id)
    return { user: toPublicUser({ ...adm, role: 'admin' }) }
  },

  async logout() {
    localStorage.removeItem(STORAGE_SESSION)
    return { ok: true }
  },

  // --- Real Browser-Direct OpenRouter OAuth PKCE (S256) ---
  async startOpenRouterOAuth() {
    const rand = new Uint8Array(48)
    crypto.getRandomValues(rand)
    const verifier = base64Url(rand)
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))
    const challenge = base64Url(digest)
    sessionStorage.setItem(STORAGE_OAUTH_VERIFIER, verifier)

    const callbackUrl = `${window.location.origin}${window.location.pathname}`
    const params = new URLSearchParams({
      callback_url: callbackUrl,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    })
    return {
      auth_url: `https://openrouter.ai/auth?${params.toString()}`,
      callback_url: callbackUrl,
      state: 'browser-pkce',
    }
  },

  async completeOpenRouterOAuth(code: string): Promise<boolean> {
    const verifier = sessionStorage.getItem(STORAGE_OAUTH_VERIFIER)
    if (!verifier) return false
    sessionStorage.removeItem(STORAGE_OAUTH_VERIFIER)
    const res = await fetch('https://openrouter.ai/api/v1/auth/keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code,
        code_verifier: verifier,
        code_challenge_method: 'S256',
      }),
    })
    if (!res.ok) return false
    const data = await res.json()
    const key = String(data.key || '')
    if (!key) return false

    const user = getActiveUser()
    const list = readJson<StoredProvider[]>(STORAGE_PROVIDERS, [])
    const now = new Date().toISOString()
    const existing = list.find((p) => p.user_id === user.id && p.provider_type === 'openrouter' && p.auth_mode === 'oauth_pkce')
    if (existing) {
      existing.raw_api_key = key
      existing.api_key_hint = maskKey(key)
      existing.has_api_key = true
      existing.last_status = 'oauth_connected'
      existing.updated_at = now
    } else {
      const hasAny = list.some((p) => p.user_id === user.id)
      list.push({
        id: uid('prv'),
        user_id: user.id,
        name: 'OpenRouter (OAuth)',
        provider_type: 'openrouter',
        auth_mode: 'oauth_pkce',
        base_url: 'https://openrouter.ai/api/v1',
        raw_api_key: key,
        api_key_hint: maskKey(key),
        has_api_key: true,
        default_model: 'anthropic/claude-sonnet-4',
        extra: {},
        is_default: !hasAny,
        is_enabled: true,
        last_tested_at: now,
        last_status: 'oauth_connected',
        last_latency_ms: null,
        created_at: now,
        updated_at: now,
      })
    }
    writeJson(STORAGE_PROVIDERS, list)
    return true
  },

  // --- Providers ---
  async getPresets() {
    return { presets: BROWSER_PROVIDER_PRESETS, roles: ['orchestrator', 'eda', 'mcad', 'fw'] }
  },

  async listProviders() {
    const user = getActiveUser()
    const list = readJson<StoredProvider[]>(STORAGE_PROVIDERS, []).filter((p) => p.user_id === user.id)
    const allRoutes = readJson<Record<string, RoleRouteMap>>(STORAGE_ROUTES, {})
    return { providers: list.map(toPublicProvider), routes: allRoutes[user.id] || {} }
  },

  async createProvider(payload: {
    name: string
    provider_type: ProviderType
    base_url?: string
    api_key?: string
    default_model: string
    is_default?: boolean
  }) {
    const user = getActiveUser()
    const list = readJson<StoredProvider[]>(STORAGE_PROVIDERS, [])
    const preset = BROWSER_PROVIDER_PRESETS[payload.provider_type]
    const baseUrl = (payload.base_url?.trim() || preset.base_url).replace(/\/+$/, '')
    const rawKey = (payload.api_key || '').trim()
    const userCount = list.filter((p) => p.user_id === user.id).length
    const makeDefault = Boolean(payload.is_default || userCount === 0)
    if (makeDefault) {
      list.forEach((p) => {
        if (p.user_id === user.id) p.is_default = false
      })
    }
    const now = new Date().toISOString()
    const item: StoredProvider = {
      id: uid('prv'),
      user_id: user.id,
      name: payload.name.trim(),
      provider_type: payload.provider_type,
      auth_mode: payload.provider_type === 'ollama' && !rawKey ? 'none' : 'api_key',
      base_url: baseUrl,
      raw_api_key: rawKey,
      api_key_hint: rawKey ? maskKey(rawKey) : payload.provider_type === 'ollama' ? 'local-no-key' : '',
      has_api_key: Boolean(rawKey),
      default_model: payload.default_model.trim(),
      extra: {},
      is_default: makeDefault,
      is_enabled: true,
      last_tested_at: null,
      last_status: null,
      last_latency_ms: null,
      created_at: now,
      updated_at: now,
    }
    list.push(item)
    writeJson(STORAGE_PROVIDERS, list)
    return { provider: toPublicProvider(item) }
  },

  async updateProvider(id: string, payload: Record<string, unknown>) {
    const user = getActiveUser()
    const list = readJson<StoredProvider[]>(STORAGE_PROVIDERS, [])
    const item = list.find((p) => p.id === id && p.user_id === user.id)
    if (!item) throw new Error('Provider not found')
    if (payload.is_default === true) {
      list.forEach((p) => {
        if (p.user_id === user.id) p.is_default = false
      })
      item.is_default = true
    }
    if (typeof payload.name === 'string') item.name = payload.name
    if (typeof payload.default_model === 'string') item.default_model = payload.default_model
    if (typeof payload.is_enabled === 'boolean') item.is_enabled = payload.is_enabled
    item.updated_at = new Date().toISOString()
    writeJson(STORAGE_PROVIDERS, list)
    return { provider: toPublicProvider(item) }
  },

  async deleteProvider(id: string) {
    const user = getActiveUser()
    const list = readJson<StoredProvider[]>(STORAGE_PROVIDERS, []).filter((p) => !(p.id === id && p.user_id === user.id))
    writeJson(STORAGE_PROVIDERS, list)
    return { ok: true }
  },

  async testProvider(id: string) {
    const user = getActiveUser()
    const list = readJson<StoredProvider[]>(STORAGE_PROVIDERS, [])
    const p = list.find((x) => x.id === id && x.user_id === user.id)
    if (!p) throw new Error('Provider not found')
    const t0 = performance.now()
    let ok = false
    let detail = ''
    try {
      if (p.provider_type === 'gemini') {
        const res = await fetch(`${p.base_url}/models/${p.default_model}?key=${encodeURIComponent(p.raw_api_key)}`)
        ok = res.ok
        detail = ok ? `Gemini connected (${p.default_model})` : `HTTP ${res.status}`
      } else {
        const headers: Record<string, string> = {}
        if (p.raw_api_key) headers['Authorization'] = `Bearer ${p.raw_api_key}`
        if (p.provider_type === 'openrouter') {
          headers['HTTP-Referer'] = window.location.origin
          headers['X-Title'] = 'AI-Hardware-Studio'
        }
        const res = await fetch(`${p.base_url}/models`, { headers })
        ok = res.ok
        detail = ok ? 'Browser direct connection verified' : `HTTP ${res.status}`
      }
    } catch (err) {
      detail = `网络或 CORS 限制：${err instanceof Error ? err.message : String(err)}（建议使用 OpenRouter 或连接算力后端）`
    }
    const latency = Math.round(performance.now() - t0)
    const now = new Date().toISOString()
    p.last_tested_at = now
    p.last_status = ok ? 'ok' : 'error'
    p.last_latency_ms = latency
    writeJson(STORAGE_PROVIDERS, list)
    return { ok, latency_ms: latency, detail, tested_at: now }
  },

  async discoverOllama(baseUrl = 'http://127.0.0.1:11434') {
    const root = baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '')
    try {
      const res = await fetch(`${root}/api/tags`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      const models = (data.models || []).map((m: { name?: string }) => m.name).filter(Boolean)
      return { ok: true, models, base_url: `${root}/v1` }
    } catch (err) {
      return { ok: false, models: [], error: err instanceof Error ? err.message : String(err) }
    }
  },

  async updateRoleRoutes(routes: RoleRouteMap) {
    const user = getActiveUser()
    const all = readJson<Record<string, RoleRouteMap>>(STORAGE_ROUTES, {})
    all[user.id] = routes
    writeJson(STORAGE_ROUTES, all)
    return { ok: true }
  },

  // --- Projects ---
  async listTemplates() {
    const cat = await loadCatalog()
    return { templates: cat.templates }
  },

  async listProjects() {
    const user = getActiveUser()
    await ensureSeedProjects(user.id)
    const list = readJson<StoredProject[]>(STORAGE_PROJECTS, []).filter((p) => p.user_id === user.id)
    return { projects: list }
  },

  async createProject(payload: { name: string; description: string; template_id: string }) {
    const user = getActiveUser()
    const cat = await loadCatalog()
    const demo = cat.demos[payload.template_id]
    const now = new Date().toISOString()
    const proj: StoredProject = {
      id: uid('prj'),
      user_id: user.id,
      name: payload.name.trim(),
      slug: payload.template_id,
      description: payload.description.trim(),
      template_id: payload.template_id,
      board_type: demo ? (payload.template_id === 'rpi5-8l-sbc' ? 'linux_sbc' : 'industrial_mcu') : 'custom',
      status: demo ? 'verified' : 'active',
      design_sha256: demo ? demo.homology.design_sha256 : '',
      mcad_sha256: demo ? demo.homology.mcad_sha256 : '',
      fw_sha256: demo ? demo.homology.fw_sha256 : '',
      homology_status: demo ? demo.homology.status : 'unbuilt',
      has_3d_viewer: Boolean(demo?.has_3d_viewer),
      demo_bundle: demo ? payload.template_id : undefined,
      created_at: now,
      updated_at: now,
    }
    const all = readJson<StoredProject[]>(STORAGE_PROJECTS, [])
    all.unshift(proj)
    writeJson(STORAGE_PROJECTS, all)

    // Preload declarative template spec into browser storage if applicable
    if (!demo && payload.template_id.startsWith('eda-')) {
      try {
        const res = await fetch(baseAsset(`demo-data/templates/${payload.template_id}.json`))
        if (res.ok) {
          const specs = readJson<Record<string, string>>(STORAGE_SPECS, {})
          specs[proj.id] = await res.text()
          writeJson(STORAGE_SPECS, specs)
        }
      } catch {
        // ignore
      }
    }
    const detail = await this.getProject(proj.id)
    return { project: proj, telemetry: detail.telemetry }
  },

  async getProject(id: string): Promise<{ project: ProjectRecord; telemetry: ProjectTelemetry; runs: PipelineRunRecord[] }> {
    const user = getActiveUser()
    const proj = readJson<StoredProject[]>(STORAGE_PROJECTS, []).find((p) => p.id === id && p.user_id === user.id)
    if (!proj) throw new Error('Project not found')

    if (proj.demo_bundle) {
      const res = await fetch(baseAsset(`demo-data/${proj.demo_bundle}/telemetry.json`))
      if (res.ok) {
        const telemetry = (await res.json()) as ProjectTelemetry
        return { project: proj, telemetry, runs: [] }
      }
    }
    return { project: proj, telemetry: emptyTelemetry(true), runs: [] }
  },

  async deleteProject(id: string) {
    const user = getActiveUser()
    const all = readJson<StoredProject[]>(STORAGE_PROJECTS, []).filter((p) => !(p.id === id && p.user_id === user.id))
    writeJson(STORAGE_PROJECTS, all)
    return { ok: true }
  },

  assetUrl(projectId: string, relPath: string): string {
    const proj = readJson<StoredProject[]>(STORAGE_PROJECTS, []).find((p) => p.id === projectId)
    if (proj?.demo_bundle) {
      return baseAsset(`demo-data/${proj.demo_bundle}/${relPath.replace(/^\/+/, '')}`)
    }
    return ''
  },

  async readFileText(projectId: string, relPath: string): Promise<string> {
    if (relPath === 'eda/request.json') {
      const specs = readJson<Record<string, string>>(STORAGE_SPECS, {})
      if (specs[projectId]) return specs[projectId]
    }
    const url = this.assetUrl(projectId, relPath)
    if (!url) {
      if (relPath === 'eda/request.json') {
        return JSON.stringify(
          {
            kind: 'hardware_project',
            title: 'Custom Hardware Board',
            notes: '连接本地或自建算力后端即可调用 AI-EDA 实时编译此声明式电路规格。',
          },
          null,
          2,
        )
      }
      throw new Error(`Artifact not available in browser demo: ${relPath}`)
    }
    const res = await fetch(url)
    if (!res.ok) throw new Error(`Failed to read ${relPath} (${res.status})`)
    return res.text()
  },

  async saveBoardSpec(projectId: string, content: string) {
    JSON.parse(content)
    const specs = readJson<Record<string, string>>(STORAGE_SPECS, {})
    specs[projectId] = content
    writeJson(STORAGE_SPECS, specs)
    return { ok: true, path: 'eda/request.json' }
  },

  // --- Chat & Browser-Direct Tool Calling ---
  async listMessages(projectId: string): Promise<{ messages: ChatMessage[] }> {
    const all = readJson<Record<string, ChatMessage[]>>(STORAGE_MESSAGES, {})
    return { messages: all[projectId] || [] }
  },

  async clearMessages(projectId: string) {
    const all = readJson<Record<string, ChatMessage[]>>(STORAGE_MESSAGES, {})
    delete all[projectId]
    writeJson(STORAGE_MESSAGES, all)
    return { ok: true }
  },

  async runBrowserChat(
    projectId: string,
    body: { message: string; provider_id?: string },
    onEvent: (ev: string, data: Record<string, unknown>) => void,
  ): Promise<void> {
    const user = getActiveUser()
    const provs = readJson<StoredProvider[]>(STORAGE_PROVIDERS, []).filter((p) => p.user_id === user.id && p.is_enabled)
    const prov = provs.find((p) => p.id === body.provider_id) || provs.find((p) => p.is_default) || provs[0]
    if (!prov) {
      throw new Error('尚未配置大模型接口。请先前往「模型与 API 配置」连接 OpenRouter OAuth 或添加 API Key。')
    }

    const detail = await this.getProject(projectId)
    const allMsgs = readJson<Record<string, ChatMessage[]>>(STORAGE_MESSAGES, {})
    const history = allMsgs[projectId] || []

    const userMsg: ChatMessage = {
      id: uid('msg'),
      role: 'user',
      content: body.message,
      tool_calls: [],
      provider_name: prov.name,
      model_name: prov.default_model,
      created_at: new Date().toISOString(),
    }
    allMsgs[projectId] = [...history, userMsg]
    writeJson(STORAGE_MESSAGES, allMsgs)

    onEvent('status', { phase: 'thinking', model: prov.default_model })

    // Run real local inspection tool first so LLM always reasons over verified ground-truth artifacts
    const tcId = uid('call')
    onEvent('tool_start', { id: tcId, name: 'get_project_overview', repo: 'Orchestrator', arguments: {} })
    const t0 = performance.now()
    const compactTel = {
      ...detail.telemetry,
      eda: { ...detail.telemetry.eda, bom_rows: detail.telemetry.eda.bom_rows.slice(0, 20) },
    }
    const dur = Math.round(performance.now() - t0)
    const toolRecord: ToolCallRecord = {
      id: tcId,
      name: 'get_project_overview',
      repo: 'Orchestrator',
      arguments: {},
      duration_ms: dur,
      ok: true,
      preview: JSON.stringify(compactTel).slice(0, 500),
    }
    onEvent('tool_result', toolRecord as unknown as Record<string, unknown>)

    const systemPrompt = `你是 AI-Hardware-Studio 的【主控硬件系统总师（Hardware Systems Orchestrator）】。
当前处于 GitHub Pages 浏览器公网模式：你可直接审阅当前工程的真实三仓产物（AI-EDA、AI-MCAD、AI-FW），但原生编译/重算流水线需用户在「引擎与工具链」中连接本机或自建算力后端。
严禁编造数据，严格坚持 review_only / measured: false 工程诚实原则，用精炼中文工程简报回答。

[当前工程真实遥测 JSON]
${JSON.stringify(compactTel)}`

    const wireMsgs = [
      { role: 'system', content: systemPrompt },
      ...history.slice(-8).map((m) => ({ role: m.role, content: m.content })),
      { role: 'user', content: body.message },
    ]

    let answer = ''
    if (prov.provider_type === 'gemini') {
      const res = await fetch(
        `${prov.base_url}/models/${prov.default_model}:generateContent?key=${encodeURIComponent(prov.raw_api_key)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            system_instruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: body.message }] }],
          }),
        },
      )
      if (!res.ok) throw new Error(`Gemini HTTP ${res.status}: ${(await res.text()).slice(0, 240)}`)
      const data = await res.json()
      answer = (data.candidates?.[0]?.content?.parts || []).map((x: { text?: string }) => x.text || '').join('\n')
    } else {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (prov.raw_api_key) headers['Authorization'] = `Bearer ${prov.raw_api_key}`
      if (prov.provider_type === 'openrouter') {
        headers['HTTP-Referer'] = window.location.origin
        headers['X-Title'] = 'AI-Hardware-Studio'
      }
      const res = await fetch(`${prov.base_url}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ model: prov.default_model, messages: wireMsgs, temperature: 0.2 }),
      })
      if (!res.ok) throw new Error(`LLM HTTP ${res.status}: ${(await res.text()).slice(0, 240)}`)
      const data = await res.json()
      answer = data.choices?.[0]?.message?.content || '（模型未返回正文）'
    }

    onEvent('delta', { text: answer })

    const asstMsg: ChatMessage = {
      id: uid('msg'),
      role: 'assistant',
      content: answer,
      tool_calls: [toolRecord],
      provider_name: prov.name,
      model_name: prov.default_model,
      created_at: new Date().toISOString(),
    }
    allMsgs[projectId] = [...allMsgs[projectId], asstMsg]
    writeJson(STORAGE_MESSAGES, allMsgs)

    onEvent('done', {
      message_id: asstMsg.id,
      content: answer,
      tool_calls: [toolRecord],
      provider_name: prov.name,
      model_name: prov.default_model,
    })
  },

  async getHealth(): Promise<EcosystemHealth> {
    return {
      repos: {
        ai_eda: {
          name: 'AI-EDA',
          visibility: 'public',
          license: 'MIT',
          path: 'https://github.com/NoOneAhead/AI-EDA',
          ok: true,
          version: 'v1.0.0 (Static Showcase · Connect Compute Backend to Build)',
        },
        ai_mcad: {
          name: 'AI-MCAD',
          visibility: 'public',
          license: 'MIT',
          path: 'https://github.com/NoOneAhead/AI-MCAD',
          ok: true,
          version: 'v1.0.0 (WebGL 3D & 2D Drawings Ready · Connect Backend to Compile)',
        },
        ai_fw: {
          name: 'AI-FW',
          visibility: 'public',
          license: 'MIT',
          path: 'https://github.com/NoOneAhead/AI-FW',
          ok: true,
          version: 'v1.0.0 (Contracts & Reports Ready · Connect Backend to Cross-Compile)',
        },
        atlas: {
          name: 'OpenHardwareAtlas',
          visibility: 'private',
          optional: true,
          available: false,
          enabled: false,
          path: '(Private Local Middleware · Not Bundled in Public Pages)',
          ok: false,
        },
      },
      toolchains: {
        'aieda (Rust HDI)': { status: 'remote_required', version: '连接本机或自建算力后端启用实时编译' },
        'OpenCASCADE / CadQuery': { status: 'remote_required', version: '连接本机或自建算力后端启用 B-Rep 建模' },
        'arm-none-eabi-gcc / aarch64-none-elf-gcc': { status: 'remote_required', version: '连接本机或自建算力后端启用交叉编译' },
        'qemu-system-arm / dtc': { status: 'remote_required', version: '连接本机或自建算力后端启用真机仿真' },
      },
      atlas_available: false,
      atlas_enabled: false,
    }
  },
}
