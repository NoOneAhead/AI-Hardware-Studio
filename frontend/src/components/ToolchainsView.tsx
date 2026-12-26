import { useState } from 'react'
import { Box, CheckCircle2, Cpu, Database, Globe, Layers, Lock, RefreshCw, Server, XCircle } from 'lucide-react'
import { api } from '../lib/api'
import {
  detectRuntimeMode,
  getRuntimeMode,
  getSavedBackendUrl,
  setSavedBackendUrl,
  testBackendUrl,
} from '../lib/runtime'
import type { EcosystemHealth } from '../lib/types'

interface Props {
  health: EcosystemHealth | null
  onRefresh: () => Promise<void>
}

export function ToolchainsView({ health, onRefresh }: Props) {
  const [refreshing, setRefreshing] = useState(false)
  const [toggling, setToggling] = useState(false)
  const [backendInput, setBackendInput] = useState(() => getSavedBackendUrl() || 'http://127.0.0.1:8780')
  const [connecting, setConnecting] = useState(false)
  const [connectMsg, setConnectMsg] = useState('')
  const mode = getRuntimeMode()

  const handleConnectBackend = async () => {
    setConnecting(true)
    setConnectMsg('')
    try {
      const ok = await testBackendUrl(backendInput)
      if (!ok) {
        setConnectMsg(`无法连接到 ${backendInput}/api/ping（请确认后端已运行且允许跨域）。`)
        return
      }
      setSavedBackendUrl(backendInput)
      await detectRuntimeMode(true)
      window.location.reload()
    } finally {
      setConnecting(false)
    }
  }

  const handleDisconnectBackend = async () => {
    setSavedBackendUrl('')
    await detectRuntimeMode(true)
    window.location.reload()
  }

  const handleRefresh = async () => {
    setRefreshing(true)
    try {
      await onRefresh()
    } finally {
      setRefreshing(false)
    }
  }

  const handleToggleAtlas = async () => {
    if (!health) return
    setToggling(true)
    try {
      await api.toggleAtlas(!health.atlas_enabled)
      await onRefresh()
    } finally {
      setToggling(false)
    }
  }

  const repoCards = [
    { key: 'ai_eda', icon: Layers, accent: 'text-amber-400' },
    { key: 'ai_mcad', icon: Box, accent: 'text-indigo-400' },
    { key: 'ai_fw', icon: Cpu, accent: 'text-emerald-400' },
  ]

  const atlas = health?.repos?.atlas
  const toolEntries = Object.entries((health?.toolchains as Record<string, Record<string, unknown>>) || {})

  return (
    <div className="h-full overflow-y-auto p-6 lg:p-8 space-y-6 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="font-mono-tech text-[11px] uppercase tracking-wider text-sky-400 mb-1">
            HOST ECOSYSTEM DIAGNOSTICS
          </div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">三仓引擎与嵌入式工具链</h1>
          <p className="text-xs text-[var(--text-secondary)] mt-1">
            实时探测宿主机已挂载的 AI-EDA、AI-MCAD、AI-FW、可选私有 OpenHardwareAtlas 及真实编译仿真环境。
          </p>
        </div>
        <button
          onClick={handleRefresh}
          disabled={refreshing}
          className="btn-ghost rounded-xl px-4 py-2 text-xs font-medium inline-flex items-center gap-2 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span>重新探测宿主机</span>
        </button>
      </div>

      {/* Compute Backend Connector Card */}
      <div className="panel-surface rounded-2xl p-5 space-y-3 border-sky-500/25">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {mode === 'server' ? <Server className="w-4 h-4 text-emerald-400" /> : <Globe className="w-4 h-4 text-sky-400" />}
            <span className="text-sm font-semibold">
              当前运行模式：{mode === 'server' ? '全栈算力后端模式（Full-Stack Compute Server）' : 'GitHub Pages 静态公网模式（Browser Showcase）'}
            </span>
          </div>
          <span
            className={`font-mono-tech text-[10px] px-2.5 py-0.5 rounded-full border ${
              mode === 'server'
                ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-400'
                : 'border-sky-500/35 bg-sky-500/12 text-sky-300'
            }`}
          >
            {mode === 'server' ? 'BACKEND CONNECTED' : 'STATIC EDGE MODE'}
          </span>
        </div>

        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
          {mode === 'server'
            ? '已直连真实 FastAPI 硬件算力后端，全部 AI-EDA / AI-MCAD / AI-FW 实时构建、加密 Key 存储与嵌入式仿真均处于启用状态。'
            : 'GitHub Pages 仅托管静态页面（无法在 GitHub 服务器上运行 Rust/OpenCASCADE/ARM-GCC）。你可以直接在浏览器体验 3D/2D/BOM 和 OpenRouter/BYOK 大模型对话，或在本机/云服务器启动后端并填入下方地址以解锁完整实时编译能力。'}
        </p>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <input
            value={backendInput}
            onChange={(e) => setBackendInput(e.target.value)}
            placeholder="http://127.0.0.1:8780 或 https://your-compute-host.com"
            className="flex-1 min-w-[260px] input-precision px-3 py-2 text-xs font-mono-tech"
          />
          <button
            onClick={handleConnectBackend}
            disabled={connecting || !backendInput.trim()}
            className="btn-primary rounded-lg px-4 py-2 text-xs font-medium cursor-pointer"
          >
            {connecting ? '探测中…' : '测试并连接算力后端'}
          </button>
          {getSavedBackendUrl() && (
            <button onClick={handleDisconnectBackend} className="btn-ghost rounded-lg px-3 py-2 text-xs cursor-pointer">
              切回静态模式
            </button>
          )}
        </div>
        {connectMsg && <div className="text-xs text-rose-400">{connectMsg}</div>}
      </div>

      {/* 3 Core Public Repos */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {repoCards.map(({ key, icon: Icon, accent }) => {
          const r = health?.repos?.[key]
          return (
            <div key={key} className="panel-surface rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className={`flex items-center gap-2 text-sm font-semibold ${accent}`}>
                  <Icon className="w-4 h-4" />
                  {r?.name || key}
                </span>
                {r?.ok ? (
                  <span className="inline-flex items-center gap-1 font-mono-tech text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/14 text-emerald-400 border border-emerald-500/30">
                    <CheckCircle2 className="w-3 h-3" /> READY
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 font-mono-tech text-[10px] px-2 py-0.5 rounded-full bg-rose-500/14 text-rose-400 border border-rose-500/30">
                    <XCircle className="w-3 h-3" /> OFFLINE
                  </span>
                )}
              </div>
              <div className="font-mono-tech text-xs text-[var(--text-primary)]">{r?.version || '未检测到版本'}</div>
              <div className="font-mono-tech text-[10px] text-[var(--text-muted)] truncate" title={r?.path}>
                {r?.path || '—'}
              </div>
              <div className="font-mono-tech text-[10px] text-[var(--text-muted)]">
                PUBLIC · {r?.license || 'MIT'}
              </div>
            </div>
          )
        })}
      </div>

      {/* Optional Private OpenHardwareAtlas Plugin Toggle */}
      <div className="panel-surface rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-teal-500/25">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-teal-400" />
            <span className="text-sm font-semibold">OpenHardwareAtlas 硬件知识中间件（可选私有插件）</span>
            <span className="inline-flex items-center gap-1 font-mono-tech text-[10px] px-2 py-0.5 rounded-full border border-teal-500/30 bg-teal-500/10 text-teal-300">
              <Lock className="w-2.5 h-2.5" /> PRIVATE · READ-ONLY
            </span>
          </div>
          <p className="text-xs text-[var(--text-secondary)]">
            {health?.atlas_available
              ? `已在本机探测到 OpenHardwareAtlas（${atlas?.version || '可启用'}）。开启后 AI 总师可在 Phase 0 只读检索开源参考电路与布局先验；关闭或无本机安装时网站自动优雅降级。`
              : '本机未安装私有 OpenHardwareAtlas，网站已自动以三仓纯开源模式运行（不影响任何核心功能）。'}
          </p>
        </div>

        <button
          onClick={handleToggleAtlas}
          disabled={!health?.atlas_available || toggling}
          className={`shrink-0 px-4 py-2 rounded-xl text-xs font-medium border transition cursor-pointer disabled:opacity-45 ${
            health?.atlas_enabled
              ? 'bg-teal-500/18 border-teal-500/40 text-teal-300 hover:bg-teal-500/25'
              : 'bg-[var(--bg-canvas)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
          }`}
        >
          {toggling ? '切换中…' : health?.atlas_enabled ? '已启用（点击关闭）' : '已关闭（点击启用）'}
        </button>
      </div>

      {/* Embedded Toolchains Table */}
      <div className="panel-surface rounded-2xl overflow-hidden">
        <div className="px-5 py-3 border-b border-[var(--border-hairline)] flex items-center justify-between">
          <span className="text-xs font-semibold flex items-center gap-2">
            <span>宿主机嵌入式编译与仿真工具链实测</span>
            <code className="font-mono-tech text-[11px] px-1.5 py-0.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sky-400">
              aifw toolchains
            </code>
          </span>
          <span className="font-mono-tech text-[10px] text-[var(--text-muted)]">ZERO FABRICATION</span>
        </div>
        <div className="divide-y divide-[var(--border-hairline)]">
          {toolEntries.map(([name, info]) => {
            const installed = Boolean(info && typeof info === 'object' && (info.installed || info.available || info.status === 'installed'))
            const ver = info && typeof info === 'object' ? String(info.version || info.path || info.status || '') : String(info)
            return (
              <div key={name} className="px-5 py-2.5 flex items-center justify-between gap-4 text-xs font-mono-tech">
                <span className="font-medium text-[var(--text-primary)]">{name}</span>
                <span className="text-[11px] text-[var(--text-muted)] truncate flex-1 text-right">{ver}</span>
                <span
                  className={`text-[10px] px-2 py-0.5 rounded-full shrink-0 ${
                    installed
                      ? 'bg-emerald-500/14 text-emerald-400 border border-emerald-500/30'
                      : 'bg-[var(--bg-subtle)] text-[var(--text-muted)] border border-[var(--border-hairline)]'
                  }`}
                >
                  {installed ? 'INSTALLED' : 'NOT_INSTALLED'}
                </span>
              </div>
            )
          })}
          {toolEntries.length === 0 && (
            <div className="p-6 text-center text-xs text-[var(--text-muted)]">正在加载工具链信息…</div>
          )}
        </div>
      </div>
    </div>
  )
}
