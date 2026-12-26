import { browserEngine } from './browserEngine'
import { detectRuntimeMode, getApiBase, getRuntimeMode } from './runtime'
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
  User,
} from './types'

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const fullUrl = `${getApiBase()}${url}`
  const res = await fetch(fullUrl, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
    ...init,
  })
  if (!res.ok) {
    let msg = `HTTP ${res.status}`
    try {
      const data = await res.json()
      msg = data.detail || data.message || msg
    } catch {
      msg = (await res.text()) || msg
    }
    throw new Error(msg)
  }
  return res.json() as Promise<T>
}

export async function consumeSSE(
  url: string,
  body: unknown,
  onEvent: (event: string, data: Record<string, unknown>) => void,
  signal?: AbortSignal,
): Promise<void> {
  if (getRuntimeMode() === 'browser') {
    const chatMatch = url.match(/^\/api\/projects\/([^/]+)\/chat$/)
    if (chatMatch) {
      await browserEngine.runBrowserChat(chatMatch[1], body as { message: string; provider_id?: string }, onEvent)
      return
    }
    throw new Error('当前处于 GitHub Pages 纯静态浏览器模式。请先前往「引擎与工具链」连接本机或自建算力后端后再运行原生编译流水线。')
  }

  const res = await fetch(`${getApiBase()}${url}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
  if (!res.ok) {
    let msg = `HTTP ${res.status}`
    try {
      const j = await res.json()
      msg = j.detail || msg
    } catch {
      // ignore
    }
    throw new Error(msg)
  }
  const reader = res.body?.getReader()
  if (!reader) return

  const decoder = new TextDecoder()
  let buffer = ''

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const parts = buffer.split('\n\n')
    buffer = parts.pop() || ''
    for (const chunk of parts) {
      let eventName = 'message'
      let dataLine = ''
      for (const line of chunk.split('\n')) {
        if (line.startsWith('event:')) eventName = line.slice(6).trim()
        else if (line.startsWith('data:')) dataLine += line.slice(5).trim()
      }
      if (!dataLine) continue
      try {
        onEvent(eventName, JSON.parse(dataLine))
      } catch {
        onEvent(eventName, { raw: dataLine })
      }
    }
  }
}

export const api = {
  initMode: () => detectRuntimeMode(),

  assetUrl: (projectId: string, relPath: string): string => {
    const clean = relPath.replace(/^\/+/, '')
    if (getRuntimeMode() === 'browser') {
      return browserEngine.assetUrl(projectId, clean)
    }
    return `${getApiBase()}/api/projects/${projectId}/files/${clean}`
  },

  exportZipUrl: (projectId: string): string | null => {
    if (getRuntimeMode() === 'browser') return null
    return `${getApiBase()}/api/projects/${projectId}/export.zip`
  },

  // Auth
  me: async (): Promise<{ user: User }> => {
    await detectRuntimeMode()
    if (getRuntimeMode() === 'browser') return browserEngine.me()
    return requestJson<{ user: User }>('/api/auth/me')
  },
  quickDemoEnter: async (): Promise<{ user: User }> => {
    await detectRuntimeMode()
    return browserEngine.quickDemoEnter()
  },
  register: async (payload: { email: string; username: string; display_name: string; password: string }) => {
    await detectRuntimeMode()
    if (getRuntimeMode() === 'browser') return browserEngine.register(payload)
    return requestJson<{ user: User; access_token: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },
  login: async (payload: { identifier: string; password: string }) => {
    await detectRuntimeMode()
    if (getRuntimeMode() === 'browser') return browserEngine.login(payload)
    return requestJson<{ user: User; access_token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },
  logout: async () => {
    if (getRuntimeMode() === 'browser') return browserEngine.logout()
    return requestJson<{ ok: boolean }>('/api/auth/logout', { method: 'POST' })
  },
  startOpenRouterOAuth: async () => {
    if (getRuntimeMode() === 'browser') return browserEngine.startOpenRouterOAuth()
    return requestJson<{ auth_url: string; callback_url: string; state: string }>(
      `/api/auth/openrouter/start?frontend_origin=${encodeURIComponent(window.location.origin)}`,
      { method: 'POST' },
    )
  },
  completeBrowserOpenRouterOAuth: (code: string) => browserEngine.completeOpenRouterOAuth(code),

  // Providers
  getPresets: async () => {
    if (getRuntimeMode() === 'browser') return browserEngine.getPresets()
    return requestJson<{ presets: Record<ProviderType, ProviderPreset>; roles: string[] }>('/api/providers/presets')
  },
  listProviders: async () => {
    if (getRuntimeMode() === 'browser') return browserEngine.listProviders()
    return requestJson<{ providers: ProviderConfig[]; routes: RoleRouteMap }>('/api/providers')
  },
  createProvider: async (payload: {
    name: string
    provider_type: ProviderType
    base_url?: string
    api_key?: string
    default_model: string
    is_default?: boolean
  }) => {
    if (getRuntimeMode() === 'browser') return browserEngine.createProvider(payload)
    return requestJson<{ provider: ProviderConfig }>('/api/providers', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },
  updateProvider: async (id: string, payload: Record<string, unknown>) => {
    if (getRuntimeMode() === 'browser') return browserEngine.updateProvider(id, payload)
    return requestJson<{ provider: ProviderConfig }>(`/api/providers/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    })
  },
  deleteProvider: async (id: string) => {
    if (getRuntimeMode() === 'browser') return browserEngine.deleteProvider(id)
    return requestJson<{ ok: boolean }>(`/api/providers/${id}`, { method: 'DELETE' })
  },
  testProvider: async (id: string) => {
    if (getRuntimeMode() === 'browser') return browserEngine.testProvider(id)
    return requestJson<{ ok: boolean; latency_ms: number; detail: string; tested_at: string }>(`/api/providers/${id}/test`, {
      method: 'POST',
    })
  },
  discoverOllama: async (baseUrl = 'http://127.0.0.1:11434') => {
    if (getRuntimeMode() === 'browser') return browserEngine.discoverOllama(baseUrl)
    return requestJson<{ ok: boolean; models: string[]; base_url?: string; error?: string }>(
      `/api/providers/ollama/models?base_url=${encodeURIComponent(baseUrl)}`,
    )
  },
  updateRoleRoutes: async (routes: RoleRouteMap) => {
    if (getRuntimeMode() === 'browser') return browserEngine.updateRoleRoutes(routes)
    return requestJson<{ ok: boolean }>('/api/providers/routes', {
      method: 'PUT',
      body: JSON.stringify({ routes }),
    })
  },

  // Projects
  listTemplates: async () => {
    if (getRuntimeMode() === 'browser') return browserEngine.listTemplates()
    return requestJson<{ templates: BenchmarkTemplate[] }>('/api/projects/templates')
  },
  listProjects: async () => {
    if (getRuntimeMode() === 'browser') return browserEngine.listProjects()
    return requestJson<{ projects: ProjectRecord[] }>('/api/projects')
  },
  createProject: async (payload: { name: string; description: string; template_id: string }) => {
    if (getRuntimeMode() === 'browser') return browserEngine.createProject(payload)
    return requestJson<{ project: ProjectRecord; telemetry: ProjectTelemetry }>('/api/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },
  getProject: async (id: string) => {
    if (getRuntimeMode() === 'browser') return browserEngine.getProject(id)
    return requestJson<{ project: ProjectRecord; telemetry: ProjectTelemetry; runs: PipelineRunRecord[] }>(
      `/api/projects/${id}`,
    )
  },
  deleteProject: async (id: string) => {
    if (getRuntimeMode() === 'browser') return browserEngine.deleteProject(id)
    return requestJson<{ ok: boolean }>(`/api/projects/${id}`, { method: 'DELETE' })
  },
  readFileText: async (id: string, path: string): Promise<string> => {
    if (getRuntimeMode() === 'browser') return browserEngine.readFileText(id, path)
    const res = await fetch(`${getApiBase()}/api/projects/${id}/files/${path}`, { credentials: 'include' })
    if (!res.ok) throw new Error(`Failed to read ${path} (${res.status})`)
    return res.text()
  },
  saveBoardSpec: async (id: string, content: string) => {
    if (getRuntimeMode() === 'browser') return browserEngine.saveBoardSpec(id, content)
    return requestJson<{ ok: boolean; path: string }>(`/api/projects/${id}/spec`, {
      method: 'PUT',
      body: JSON.stringify({ content }),
    })
  },

  // Chat
  listMessages: async (projectId: string) => {
    if (getRuntimeMode() === 'browser') return browserEngine.listMessages(projectId)
    return requestJson<{ messages: ChatMessage[] }>(`/api/projects/${projectId}/messages`)
  },
  clearMessages: async (projectId: string) => {
    if (getRuntimeMode() === 'browser') return browserEngine.clearMessages(projectId)
    return requestJson<{ ok: boolean }>(`/api/projects/${projectId}/messages`, { method: 'DELETE' })
  },

  // Ecosystem health
  getHealth: async () => {
    if (getRuntimeMode() === 'browser') return browserEngine.getHealth()
    return requestJson<EcosystemHealth>('/api/system/health')
  },
  toggleAtlas: async (enabled: boolean) => {
    if (getRuntimeMode() === 'browser') return browserEngine.getHealth()
    return requestJson<EcosystemHealth>('/api/system/atlas', {
      method: 'PUT',
      body: JSON.stringify({ enabled }),
    })
  },
}
