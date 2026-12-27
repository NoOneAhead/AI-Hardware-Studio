import React, { useEffect, useState } from 'react'
import {
  CheckCircle2,
  Cpu,
  ExternalLink,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  Wifi,
  X,
  XCircle,
} from 'lucide-react'
import { api } from '../lib/api'
import { trackEvent } from '../lib/analytics'
import type { ProviderConfig, ProviderPreset, ProviderType, RoleRouteMap } from '../lib/types'

interface Props {
  providers: ProviderConfig[]
  routes: RoleRouteMap
  onRefresh: () => Promise<void>
  oauthBanner?: string | null
}

const ROLE_LABELS: Record<string, { title: string; desc: string }> = {
  orchestrator: { title: '主控硬件总师 (Orchestrator)', desc: '跨仓规划、工具编排与总装验收结论' },
  eda: { title: 'AI-EDA 电子专员', desc: '原理图、器件选型与 L4 审查解析' },
  mcad: { title: 'AI-MCAD 结构专员', desc: '三工艺外壳 DFM/DFA 与干涉分析' },
  fw: { title: 'AI-FW 固件专员', desc: '引脚合约、设备树与仿真诊断' },
}

export function ProviderHub({ providers, routes, onRefresh, oauthBanner }: Props) {
  const [presets, setPresets] = useState<Record<ProviderType, ProviderPreset> | null>(null)
  const [showModal, setShowModal] = useState(false)
  const [providerType, setProviderType] = useState<ProviderType>('openrouter')
  const [name, setName] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [defaultModel, setDefaultModel] = useState('')
  const [isDefault, setIsDefault] = useState(false)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')

  const [testingId, setTestingId] = useState<string | null>(null)
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; latency_ms: number; detail: string }>>({})
  const [ollamaModels, setOllamaModels] = useState<string[]>([])
  const [probingOllama, setProbingOllama] = useState(false)
  const [oauthStarting, setOauthStarting] = useState(false)

  const [localRoutes, setLocalRoutes] = useState<RoleRouteMap>(routes)
  const [savingRoutes, setSavingRoutes] = useState(false)
  const [routesSaved, setRoutesSaved] = useState(false)

  useEffect(() => {
    setLocalRoutes(routes)
  }, [routes])

  useEffect(() => {
    api.getPresets().then((res) => setPresets(res.presets))
  }, [])

  const openAddModal = (pt: ProviderType) => {
    const p = presets?.[pt]
    setProviderType(pt)
    setName(p ? `${p.label}` : pt)
    setBaseUrl(p?.base_url || '')
    setDefaultModel(p?.recommended_models?.[0] || '')
    setApiKey('')
    setIsDefault(providers.length === 0)
    setFormError('')
    setOllamaModels([])
    setShowModal(true)
  }

  const handleOpenRouterOAuth = async () => {
    trackEvent('click', 'btn:openrouter_oauth')
    setOauthStarting(true)
    try {
      const res = await api.startOpenRouterOAuth()
      window.location.href = res.auth_url
    } catch (err) {
      alert(err instanceof Error ? err.message : '启动 OpenRouter OAuth 失败')
      setOauthStarting(false)
    }
  }

  const handleDiscoverOllama = async () => {
    setProbingOllama(true)
    try {
      const res = await api.discoverOllama(baseUrl || 'http://127.0.0.1:11434')
      if (res.ok && res.models.length > 0) {
        setOllamaModels(res.models)
        setDefaultModel(res.models[0])
        if (res.base_url) setBaseUrl(res.base_url)
      } else {
        setFormError(res.error ? `未连接到本机 Ollama：${res.error}` : '本机 Ollama 已连接，但尚未拉取任何模型（可运行 ollama pull qwen2.5-coder:14b）。')
      }
    } finally {
      setProbingOllama(false)
    }
  }

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    setFormError('')
    setSaving(true)
    try {
      await api.createProvider({
        name,
        provider_type: providerType,
        base_url: baseUrl,
        api_key: apiKey,
        default_model: defaultModel,
        is_default: isDefault,
      })
      trackEvent('feature_use', `provider:add:${providerType}`)
      await onRefresh()
      setShowModal(false)
    } catch (err) {
      setFormError(err instanceof Error ? err.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const handleTest = async (id: string) => {
    trackEvent('click', 'btn:provider_test')
    setTestingId(id)
    try {
      const res = await api.testProvider(id)
      setTestResults((prev) => ({ ...prev, [id]: res }))
      await onRefresh()
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [id]: { ok: false, latency_ms: 0, detail: err instanceof Error ? err.message : '测试异常' },
      }))
    } finally {
      setTestingId(null)
    }
  }

  const handleSetDefault = async (id: string) => {
    await api.updateProvider(id, { is_default: true })
    await onRefresh()
  }

  const handleDelete = async (id: string) => {
    if (!confirm('确认删除此模型凭证配置？')) return
    await api.deleteProvider(id)
    await onRefresh()
  }

  const handleSaveRoutes = async () => {
    setSavingRoutes(true)
    setRoutesSaved(false)
    try {
      await api.updateRoleRoutes(localRoutes)
      await onRefresh()
      setRoutesSaved(true)
      setTimeout(() => setRoutesSaved(false), 2000)
    } finally {
      setSavingRoutes(false)
    }
  }

  const activePreset = presets?.[providerType]

  return (
    <div className="h-full overflow-y-auto p-6 lg:p-8 space-y-6 max-w-6xl mx-auto">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="font-mono-tech text-[11px] uppercase tracking-wider text-sky-400 mb-1">
            MODEL & CREDENTIAL HUB
          </div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">模型与 API 配置中心</h1>
          <p className="text-xs text-[var(--text-secondary)] mt-1">
            支持 OpenRouter 官方 OAuth PKCE 一键登录、多厂商 BYOK 加密 API Key（OpenAI / Claude / Gemini / DeepSeek）及本机零成本 Ollama。
          </p>
        </div>
        <button
          onClick={() => openAddModal('deepseek')}
          className="btn-primary rounded-xl px-4 py-2 text-xs font-medium inline-flex items-center gap-2 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>添加 API 配置</span>
        </button>
      </div>

      {oauthBanner && (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/12 px-4 py-3 text-xs text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{oauthBanner}</span>
        </div>
      )}

      {/* OpenRouter OAuth PKCE Spotlight Hero */}
      <div className="rounded-2xl p-6 relative overflow-hidden border border-sky-500/30 bg-gradient-to-br from-sky-500/12 via-[var(--bg-surface)] to-indigo-500/12">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5 relative z-10">
          <div className="space-y-2 max-w-2xl">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-sky-500/15 border border-sky-500/30 text-[11px] text-sky-300 font-medium">
              <Sparkles className="w-3 h-3" />
              <span>官方 OAuth PKCE (S256) · 最接近“登录模型账户”的合规方式</span>
            </div>
            <h2 className="font-display text-lg font-semibold">一键登录 OpenRouter，同时调度 Claude / GPT / Gemini / DeepSeek</h2>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              无需手动复制粘贴 API Key，也不碰非合规网页 Cookie 代理。点击授权后 OpenRouter 官方安全回传你的专属加密凭证，即可在工作台直接指挥三大硬件仓库。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              onClick={handleOpenRouterOAuth}
              disabled={oauthStarting}
              className="btn-primary rounded-xl px-5 py-2.5 text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              {oauthStarting ? <Loader2 className="w-4 h-4 animate-spin" /> : <ExternalLink className="w-4 h-4" />}
              <span>连接 OpenRouter 账号</span>
            </button>
            <button
              onClick={() => openAddModal('ollama')}
              className="btn-ghost rounded-xl px-4 py-2.5 text-xs font-medium inline-flex items-center gap-2 cursor-pointer"
            >
              <Cpu className="w-4 h-4 text-emerald-400" />
              <span>接入本机 Ollama</span>
            </button>
          </div>
        </div>
      </div>

      {/* Configured Providers List */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            已配置模型通道（后端 Fernet 加密存储，永不回传明文 Key）
          </h3>
          <span className="font-mono-tech text-xs text-[var(--text-muted)]">{providers.length} 个通道</span>
        </div>

        {providers.length === 0 ? (
          <div className="panel-surface rounded-xl p-8 text-center space-y-3">
            <KeyRound className="w-8 h-8 text-[var(--text-muted)] mx-auto" />
            <div className="text-sm font-medium">还没有配置大模型接口</div>
            <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto">
              你可以点击上方「连接 OpenRouter 账号」一键授权，或从下方选择任意厂商填写 API Key，或直接接入本机 Ollama。
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {providers.map((p) => {
              const liveTest = testResults[p.id]
              return (
                <div
                  key={p.id}
                  className={`panel-surface rounded-xl p-4 space-y-3 transition ${
                    p.is_default ? 'border-sky-500/40 shadow-[0_0_24px_-12px_rgba(56,189,248,0.4)]' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-sm truncate">{p.name}</span>
                        {p.is_default && (
                          <span className="font-mono-tech text-[10px] px-2 py-0.5 rounded-full bg-sky-500/16 text-sky-400 border border-sky-500/30">
                            DEFAULT
                          </span>
                        )}
                        <span className="font-mono-tech text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-muted)]">
                          {p.auth_mode === 'oauth_pkce' ? 'OAuth PKCE' : p.auth_mode === 'none' ? 'Local' : 'BYOK'}
                        </span>
                      </div>
                      <div className="mt-1 font-mono-tech text-xs text-sky-400 truncate">{p.default_model}</div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {!p.is_default && (
                        <button
                          onClick={() => handleSetDefault(p.id)}
                          className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-amber-400 hover:bg-amber-500/10 cursor-pointer"
                          title="设为默认模型"
                        >
                          <Star className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        onClick={() => handleDelete(p.id)}
                        className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                        title="删除配置"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] px-3 py-2 font-mono-tech text-[11px] text-[var(--text-muted)] space-y-1">
                    <div className="truncate">Endpoint: {p.base_url}</div>
                    <div className="flex items-center justify-between">
                      <span>Key: {p.api_key_hint || '(未填)'}</span>
                      {p.last_latency_ms !== null && p.last_latency_ms !== undefined && (
                        <span className={p.last_status === 'ok' ? 'text-emerald-400' : 'text-rose-400'}>
                          {p.last_status === 'ok' ? `${p.last_latency_ms} ms` : 'ERR'}
                        </span>
                      )}
                    </div>
                  </div>

                  {liveTest && (
                    <div
                      className={`rounded-lg px-3 py-1.5 text-[11px] flex items-center gap-2 border ${
                        liveTest.ok
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                          : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                      }`}
                    >
                      {liveTest.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <XCircle className="w-3.5 h-3.5 shrink-0" />}
                      <span className="truncate">
                        {liveTest.detail} ({liveTest.latency_ms} ms)
                      </span>
                    </div>
                  )}

                  <div className="flex justify-end">
                    <button
                      onClick={() => handleTest(p.id)}
                      disabled={testingId === p.id}
                      className="btn-ghost rounded-lg px-3 py-1.5 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {testingId === p.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wifi className="w-3.5 h-3.5 text-sky-400" />}
                      <span>测试连通性</span>
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Quick Add Provider Preset Cards */}
      {presets && (
        <div className="space-y-3">
          <h3 className="text-sm font-semibold">支持的模型协议与快速添加</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {(Object.entries(presets) as [ProviderType, ProviderPreset][]).map(([key, p]) => (
              <button
                key={key}
                onClick={() => openAddModal(key)}
                className="text-left panel-surface hover:border-sky-500/40 rounded-xl p-3.5 transition group cursor-pointer"
              >
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-xs font-semibold group-hover:text-sky-400 transition">{p.label}</span>
                  <span className="font-mono-tech text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-canvas)] text-[var(--text-muted)]">
                    {p.wire}
                  </span>
                </div>
                <p className="text-[11px] text-[var(--text-muted)] leading-relaxed line-clamp-2">{p.tagline}</p>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Role Model Routing Matrix */}
      {providers.length > 0 && (
        <div className="panel-surface rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold">分角色模型路由（可选）</h3>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                为总师与三大专业窗口指定不同模型（留空则自动继承默认通道）。
              </p>
            </div>
            <button
              onClick={handleSaveRoutes}
              disabled={savingRoutes}
              className="btn-primary rounded-lg px-3.5 py-1.5 text-xs font-medium cursor-pointer"
            >
              {savingRoutes ? '保存中…' : routesSaved ? '已保存 ✓' : '保存路由策略'}
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {Object.entries(ROLE_LABELS).map(([roleKey, meta]) => {
              const cur = localRoutes[roleKey] || { provider_id: '', model_override: '' }
              return (
                <div key={roleKey} className="rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3.5 space-y-2">
                  <div>
                    <div className="text-xs font-semibold">{meta.title}</div>
                    <div className="text-[11px] text-[var(--text-muted)]">{meta.desc}</div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={cur.provider_id || ''}
                      onChange={(e) =>
                        setLocalRoutes((prev) => ({
                          ...prev,
                          [roleKey]: { ...cur, provider_id: e.target.value || null },
                        }))
                      }
                      className="input-precision px-2.5 py-1.5 text-xs"
                    >
                      <option value="">跟随默认通道</option>
                      {providers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    <input
                      value={cur.model_override || ''}
                      onChange={(e) =>
                        setLocalRoutes((prev) => ({
                          ...prev,
                          [roleKey]: { ...cur, model_override: e.target.value },
                        }))
                      }
                      placeholder="模型覆盖（可选）"
                      className="input-precision px-2.5 py-1.5 text-xs font-mono-tech"
                    />
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Add Provider Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg panel-elevated rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold">
                添加模型通道 · {activePreset?.label || providerType}
              </h3>
              <button onClick={() => setShowModal(false)} className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreate} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[var(--text-secondary)] mb-1">通道类型</label>
                  <select
                    value={providerType}
                    onChange={(e) => {
                      const pt = e.target.value as ProviderType
                      setProviderType(pt)
                      const p = presets?.[pt]
                      if (p) {
                        setName(p.label)
                        setBaseUrl(p.base_url)
                        setDefaultModel(p.recommended_models[0] || '')
                      }
                    }}
                    className="w-full input-precision px-3 py-2 text-xs"
                  >
                    {presets &&
                      (Object.entries(presets) as [ProviderType, ProviderPreset][]).map(([k, p]) => (
                        <option key={k} value={k}>
                          {p.label}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-[var(--text-secondary)] mb-1">显示名称</label>
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full input-precision px-3 py-2 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-[var(--text-secondary)] mb-1">API Base URL</label>
                <input
                  required
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="https://api.openai.com/v1"
                  className="w-full input-precision px-3 py-2 text-xs font-mono-tech"
                />
              </div>

              {providerType !== 'ollama' && (
                <div>
                  <label className="block text-xs text-[var(--text-secondary)] mb-1">
                    API Key（Fernet 加密保存）
                  </label>
                  <input
                    type="password"
                    required={activePreset?.requires_key}
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder="sk-..."
                    className="w-full input-precision px-3 py-2 text-xs font-mono-tech"
                  />
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs text-[var(--text-secondary)]">默认模型 ID</label>
                  {providerType === 'ollama' && (
                    <button
                      type="button"
                      onClick={handleDiscoverOllama}
                      disabled={probingOllama}
                      className="text-[11px] text-emerald-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw className={`w-3 h-3 ${probingOllama ? 'animate-spin' : ''}`} />
                      <span>探测本机 Ollama 模型</span>
                    </button>
                  )}
                </div>
                <input
                  required
                  value={defaultModel}
                  onChange={(e) => setDefaultModel(e.target.value)}
                  placeholder="例如 claude-sonnet-4 / deepseek-chat / qwen2.5-coder:14b"
                  className="w-full input-precision px-3 py-2 text-xs font-mono-tech"
                />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {(ollamaModels.length > 0 ? ollamaModels : activePreset?.recommended_models || []).map((m) => (
                    <button
                      type="button"
                      key={m}
                      onClick={() => setDefaultModel(m)}
                      className="font-mono-tech text-[10px] px-2 py-0.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:border-sky-500/40 text-[var(--text-secondary)] cursor-pointer"
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
                <input type="checkbox" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} />
                <span>设为工作台默认模型</span>
              </label>

              {formError && (
                <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
                  {formError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowModal(false)} className="btn-ghost rounded-lg px-4 py-2 text-xs cursor-pointer">
                  取消
                </button>
                <button type="submit" disabled={saving} className="btn-primary rounded-lg px-4 py-2 text-xs font-medium cursor-pointer">
                  {saving ? '保存中…' : '加密保存通道'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
