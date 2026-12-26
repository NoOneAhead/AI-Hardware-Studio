import React, { useEffect, useRef, useState } from 'react'
import {
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  KeyRound,
  Loader2,
  Send,
  Sparkles,
  Trash2,
  Wrench,
  XCircle,
} from 'lucide-react'
import { api, consumeSSE } from '../lib/api'
import type { ChatMessage, ProviderConfig, ToolCallRecord } from '../lib/types'

interface Props {
  projectId: string
  providers: ProviderConfig[]
  atlasEnabled: boolean
  onGoProviders: () => void
  onWorkspaceMutated: () => void
}

const REPO_COLORS: Record<string, string> = {
  'AI-EDA': 'text-amber-400 bg-amber-500/12 border-amber-500/30',
  'AI-MCAD': 'text-indigo-400 bg-indigo-500/12 border-indigo-500/30',
  'AI-FW': 'text-emerald-400 bg-emerald-500/12 border-emerald-500/30',
  OpenHardwareAtlas: 'text-teal-400 bg-teal-500/12 border-teal-500/30',
  Orchestrator: 'text-sky-400 bg-sky-500/12 border-sky-500/30',
}

const QUICK_PROMPTS = [
  '核查当前工程的三向 SHA-256 同源状态、电子 L4 风险、三工艺 DFM 与固件仿真门禁，输出简明总师报告。',
  '检查当前板卡 BOM 与 L4 审查中有哪些 provisional 或 UNKNOWN 项需要量产前人工复核？',
  '运行 AI-FW 流水线重新提取硬件合约并验证交叉编译与仿真状态。',
  '探测本机三仓版本和嵌入式编译/仿真工具链（GCC/DTC/QEMU）状态。',
]

function ToolCallCard({ tc }: { tc: ToolCallRecord }) {
  const [open, setOpen] = useState(false)
  const color = REPO_COLORS[tc.repo] || REPO_COLORS.Orchestrator

  return (
    <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] overflow-hidden text-xs">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full px-2.5 py-1.5 flex items-center justify-between gap-2 hover:bg-[var(--bg-subtle)] transition cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          {tc.running ? (
            <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin shrink-0" />
          ) : tc.ok === false ? (
            <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          )}
          <span className={`font-mono-tech text-[10px] px-1.5 py-0.5 rounded border shrink-0 ${color}`}>
            {tc.repo}
          </span>
          <span className="font-mono-tech text-[11px] truncate text-[var(--text-primary)]">{tc.name}</span>
        </div>
        <div className="flex items-center gap-2 shrink-0 text-[10px] font-mono-tech text-[var(--text-muted)]">
          {tc.duration_ms !== undefined && <span>{tc.duration_ms} ms</span>}
          {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
        </div>
      </button>
      {open && (
        <div className="px-3 py-2 border-t border-[var(--border-hairline)] space-y-1.5 font-mono-tech text-[11px]">
          {Object.keys(tc.arguments || {}).length > 0 && (
            <div>
              <div className="text-[10px] text-[var(--text-muted)] mb-0.5">ARGUMENTS</div>
              <pre className="p-2 rounded bg-[var(--bg-surface)] overflow-x-auto text-[var(--text-secondary)]">
                {JSON.stringify(tc.arguments, null, 2)}
              </pre>
            </div>
          )}
          {tc.preview && (
            <div>
              <div className="text-[10px] text-[var(--text-muted)] mb-0.5">OUTPUT PREVIEW</div>
              <pre className="p-2 rounded bg-[var(--bg-surface)] overflow-x-auto max-h-40 whitespace-pre-wrap break-all text-[var(--text-secondary)]">
                {tc.preview}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export function AgentChatPanel({
  projectId,
  providers,
  atlasEnabled,
  onGoProviders,
  onWorkspaceMutated,
}: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [selectedProviderId, setSelectedProviderId] = useState<string>('')
  const [streaming, setStreaming] = useState(false)
  const [streamStatus, setStreamStatus] = useState('')
  const [liveContent, setLiveContent] = useState('')
  const [liveTools, setLiveTools] = useState<ToolCallRecord[]>([])
  const [error, setError] = useState('')
  const scrollRef = useRef<HTMLDivElement>(null)

  const enabledProviders = providers.filter((p) => p.is_enabled)

  useEffect(() => {
    if (!selectedProviderId && enabledProviders.length > 0) {
      const def = enabledProviders.find((p) => p.is_default) || enabledProviders[0]
      setSelectedProviderId(def.id)
    }
  }, [enabledProviders, selectedProviderId])

  useEffect(() => {
    let active = true
    api.listMessages(projectId).then((res) => {
      if (active) setMessages(res.messages)
    })
    return () => {
      active = false
    }
  }, [projectId])

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })
  }, [messages, liveContent, liveTools])

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim()
    if (!text || streaming) return
    if (enabledProviders.length === 0) {
      setError('请先配置至少一个大模型 API 或连接 OpenRouter / 本地 Ollama。')
      return
    }
    setError('')
    setInput('')
    setStreaming(true)
    setLiveContent('')
    setLiveTools([])
    setStreamStatus('正在连接模型…')

    const tempUser: ChatMessage = {
      id: `tmp_${Date.now()}`,
      role: 'user',
      content: text,
      tool_calls: [],
      created_at: new Date().toISOString(),
    }
    setMessages((prev) => [...prev, tempUser])

    let accText = ''
    let accTools: ToolCallRecord[] = []

    try {
      await consumeSSE(
        `/api/projects/${projectId}/chat`,
        {
          message: text,
          provider_id: selectedProviderId || undefined,
          allow_atlas: atlasEnabled,
        },
        (ev, data) => {
          if (ev === 'status') {
            setStreamStatus(data.phase === 'synthesizing' ? '正在汇总硬件工程证据…' : `正在调用 ${data.model || 'LLM'}…`)
          } else if (ev === 'delta') {
            accText += String(data.text || '')
            setLiveContent(accText)
          } else if (ev === 'tool_start') {
            const item: ToolCallRecord = {
              id: String(data.id),
              name: String(data.name),
              repo: String(data.repo || 'Orchestrator'),
              arguments: (data.arguments as Record<string, unknown>) || {},
              running: true,
            }
            accTools = [...accTools, item]
            setLiveTools(accTools)
            setStreamStatus(`正在执行 ${item.repo} · ${item.name}…`)
          } else if (ev === 'tool_result') {
            accTools = accTools.map((t) =>
              t.id === data.id
                ? {
                    ...t,
                    running: false,
                    ok: Boolean(data.ok),
                    duration_ms: Number(data.duration_ms || 0),
                    preview: String(data.preview || ''),
                  }
                : t,
            )
            setLiveTools(accTools)
          } else if (ev === 'homology_updated') {
            onWorkspaceMutated()
          } else if (ev === 'error') {
            setError(String(data.message || '模型调用失败'))
          } else if (ev === 'done') {
            const finalMsg: ChatMessage = {
              id: String(data.message_id || `asst_${Date.now()}`),
              role: 'assistant',
              content: String(data.content || accText),
              tool_calls: (data.tool_calls as ToolCallRecord[]) || accTools,
              provider_name: String(data.provider_name || ''),
              model_name: String(data.model_name || ''),
              created_at: new Date().toISOString(),
            }
            setMessages((prev) => [...prev, finalMsg])
            setLiveContent('')
            setLiveTools([])
            onWorkspaceMutated()
          }
        },
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : '流式请求失败')
    } finally {
      setStreaming(false)
      setStreamStatus('')
    }
  }

  const handleClear = async () => {
    await api.clearMessages(projectId)
    setMessages([])
  }

  return (
    <div className="h-full flex flex-col panel-surface rounded-xl overflow-hidden">
      {/* Header */}
      <div className="px-3.5 py-2.5 border-b border-[var(--border-hairline)] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-sky-500/15 border border-sky-500/30 flex items-center justify-center shrink-0">
            <Bot className="w-4 h-4 text-sky-400" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold truncate">AI 主控硬件总师</div>
            <div className="text-[10px] text-[var(--text-muted)] truncate">
              Tool Calling · AI-EDA / MCAD / FW{atlasEnabled ? ' / Atlas' : ''}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {enabledProviders.length > 0 ? (
            <select
              value={selectedProviderId}
              onChange={(e) => setSelectedProviderId(e.target.value)}
              className="input-precision px-2 py-1 text-[11px] font-mono-tech max-w-[165px] cursor-pointer"
              title="选择当前对话使用的模型配置"
            >
              {enabledProviders.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {p.default_model}
                </option>
              ))}
            </select>
          ) : (
            <button
              onClick={onGoProviders}
              className="px-2.5 py-1 rounded-lg bg-amber-500/14 border border-amber-500/30 text-amber-400 text-[11px] font-medium flex items-center gap-1.5 cursor-pointer hover:bg-amber-500/20"
            >
              <KeyRound className="w-3 h-3" />
              <span>配置模型 API</span>
            </button>
          )}
          {messages.length > 0 && (
            <button
              onClick={handleClear}
              className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
              title="清空对话"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Messages Timeline */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-3.5 space-y-4">
        {enabledProviders.length === 0 && (
          <div className="rounded-xl border border-sky-500/25 bg-sky-500/8 p-4 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-sky-400">
              <Sparkles className="w-4 h-4" />
              <span>接入大模型即可用自然语言指挥三大仓库</span>
            </div>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              左侧 3D 外壳、2D 图纸、BOM 与流水线按钮无需 API 即可直接运行。配置你的 OpenRouter OAuth 一键登录、API Key
              或本机 Ollama 后，可让 AI 总师自动查证、改板、重验外壳并生成固件。
            </p>
            <button
              onClick={onGoProviders}
              className="btn-primary rounded-lg px-3 py-1.5 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>前往模型与 API 配置中心</span>
            </button>
          </div>
        )}

        {messages.length === 0 && !streaming && (
          <div className="space-y-2 pt-2">
            <div className="text-[11px] font-medium text-[var(--text-muted)] flex items-center gap-1.5">
              <Wrench className="w-3 h-3" />
              <span>快捷工程指令</span>
            </div>
            {QUICK_PROMPTS.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => sendMessage(q)}
                className="w-full text-left px-3 py-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:border-sky-500/35 hover:bg-[var(--bg-elevated)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition leading-relaxed cursor-pointer"
              >
                {q}
              </button>
            ))}
          </div>
        )}

        {messages.map((m) => (
          <div key={m.id} className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
            {m.role === 'user' ? (
              <div className="max-w-[88%] rounded-2xl rounded-tr-sm px-3.5 py-2.5 bg-sky-500/18 border border-sky-500/30 text-xs text-[var(--text-primary)] leading-relaxed whitespace-pre-wrap">
                {m.content}
              </div>
            ) : (
              <div className="w-full space-y-2">
                {m.tool_calls && m.tool_calls.length > 0 && (
                  <div className="space-y-1.5">
                    {m.tool_calls.map((tc) => (
                      <ToolCallCard key={tc.id} tc={tc} />
                    ))}
                  </div>
                )}
                <div className="rounded-2xl rounded-tl-sm px-3.5 py-3 bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-xs text-[var(--text-primary)] leading-relaxed whitespace-pre-wrap">
                  {m.content}
                  {m.model_name && (
                    <div className="mt-2 pt-1.5 border-t border-[var(--border-hairline)] font-mono-tech text-[10px] text-[var(--text-muted)]">
                      {m.provider_name} · {m.model_name}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        ))}

        {streaming && (
          <div className="space-y-2">
            {liveTools.map((tc) => (
              <ToolCallCard key={tc.id} tc={tc} />
            ))}
            <div className="rounded-2xl rounded-tl-sm px-3.5 py-3 bg-[var(--bg-elevated)] border border-sky-500/30 text-xs leading-relaxed whitespace-pre-wrap">
              {liveContent || (
                <span className="inline-flex items-center gap-2 text-[var(--text-secondary)]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />
                  <span>{streamStatus || '思考中…'}</span>
                </span>
              )}
            </div>
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
            {error}
          </div>
        )}
      </div>

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          sendMessage()
        }}
        className="p-3 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] shrink-0"
      >
        <div className="flex items-end gap-2">
          <textarea
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                sendMessage()
              }
            }}
            placeholder="向 AI 硬件总师下达指令（例如：审计 L4 电气风险、重跑三工艺 CNC 外壳、检查固件占用…）"
            className="flex-1 input-precision px-3 py-2 text-xs resize-none leading-relaxed"
          />
          <button
            type="submit"
            disabled={streaming || !input.trim()}
            className="btn-primary rounded-xl p-2.5 shrink-0 cursor-pointer"
            title="发送（Enter）"
          >
            {streaming ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          </button>
        </div>
      </form>
    </div>
  )
}
