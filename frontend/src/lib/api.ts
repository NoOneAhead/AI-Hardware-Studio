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
  const res = await fetch(url, {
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
  const res = await fetch(url, {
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
  // Auth
  me: () => requestJson<{ user: User }>('/api/auth/me'),
  register: (payload: { email: string; username: string; display_name: string; password: string }) =>
    requestJson<{ user: User; access_token: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  login: (payload: { identifier: string; password: string }) =>
    requestJson<{ user: User; access_token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  logout: () => requestJson<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  startOpenRouterOAuth: () =>
    requestJson<{ auth_url: string; callback_url: string; state: string }>(
      `/api/auth/openrouter/start?frontend_origin=${encodeURIComponent(window.location.origin)}`,
      { method: 'POST' },
    ),

  // Providers
  getPresets: () => requestJson<{ presets: Record<ProviderType, ProviderPreset>; roles: string[] }>('/api/providers/presets'),
  listProviders: () => requestJson<{ providers: ProviderConfig[]; routes: RoleRouteMap }>('/api/providers'),
  createProvider: (payload: {
    name: string
    provider_type: ProviderType
    base_url?: string
    api_key?: string
    default_model: string
    is_default?: boolean
  }) =>
    requestJson<{ provider: ProviderConfig }>('/api/providers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateProvider: (id: string, payload: Record<string, unknown>) =>
    requestJson<{ provider: ProviderConfig }>(`/api/providers/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteProvider: (id: string) => requestJson<{ ok: boolean }>(`/api/providers/${id}`, { method: 'DELETE' }),
  testProvider: (id: string) =>
    requestJson<{ ok: boolean; latency_ms: number; detail: string; tested_at: string }>(`/api/providers/${id}/test`, {
      method: 'POST',
    }),
  discoverOllama: (baseUrl = 'http://127.0.0.1:11434') =>
    requestJson<{ ok: boolean; models: string[]; base_url?: string; error?: string }>(
      `/api/providers/ollama/models?base_url=${encodeURIComponent(baseUrl)}`,
    ),
  updateRoleRoutes: (routes: RoleRouteMap) =>
    requestJson<{ ok: boolean }>('/api/providers/routes', {
      method: 'PUT',
      body: JSON.stringify({ routes }),
    }),

  // Projects
  listTemplates: () => requestJson<{ templates: BenchmarkTemplate[] }>('/api/projects/templates'),
  listProjects: () => requestJson<{ projects: ProjectRecord[] }>('/api/projects'),
  createProject: (payload: { name: string; description: string; template_id: string }) =>
    requestJson<{ project: ProjectRecord; telemetry: ProjectTelemetry }>('/api/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getProject: (id: string) =>
    requestJson<{ project: ProjectRecord; telemetry: ProjectTelemetry; runs: PipelineRunRecord[] }>(
      `/api/projects/${id}`,
    ),
  deleteProject: (id: string) => requestJson<{ ok: boolean }>(`/api/projects/${id}`, { method: 'DELETE' }),
  listFiles: (id: string) =>
    requestJson<{ files: { path: string; size: number; domain: string }[] }>(`/api/projects/${id}/files`),
  readFileText: async (id: string, path: string): Promise<string> => {
    const res = await fetch(`/api/projects/${id}/files/${path}`, { credentials: 'include' })
    if (!res.ok) throw new Error(`Failed to read ${path} (${res.status})`)
    return res.text()
  },
  saveBoardSpec: (id: string, content: string) =>
    requestJson<{ ok: boolean; path: string }>(`/api/projects/${id}/spec`, {
      method: 'PUT',
      body: JSON.stringify({ content }),
    }),

  // Chat
  listMessages: (projectId: string) => requestJson<{ messages: ChatMessage[] }>(`/api/projects/${projectId}/messages`),
  clearMessages: (projectId: string) =>
    requestJson<{ ok: boolean }>(`/api/projects/${projectId}/messages`, { method: 'DELETE' }),

  // Ecosystem health
  getHealth: () => requestJson<EcosystemHealth>('/api/system/health'),
  toggleAtlas: (enabled: boolean) =>
    requestJson<EcosystemHealth>('/api/system/atlas', {
      method: 'PUT',
      body: JSON.stringify({ enabled }),
    }),
}
