import { useRef, useState } from 'react'
import { Box, Cpu, Database, Layers, Loader2, Play, Server, ShieldCheck, Terminal, Zap } from 'lucide-react'
import { consumeSSE } from '../lib/api'
import { getRuntimeMode } from '../lib/runtime'
import type { PipelineRunRecord } from '../lib/types'

interface Props {
  projectId: string
  runs: PipelineRunRecord[]
  atlasEnabled: boolean
  running: boolean
  setRunning: (v: boolean) => void
  onRunComplete: () => void
  onGoToolchains?: () => void
}

export function PipelineDrawer({ projectId, runs, atlasEnabled, running, setRunning, onRunComplete, onGoToolchains }: Props) {
  const isBrowserMode = getRuntimeMode() === 'browser'
  const [logs, setLogs] = useState<string[]>([])
  const [activeStage, setActiveStage] = useState<string>('')
  const [lastResult, setLastResult] = useState<{ status: string; duration_ms: number } | null>(null)
  const termRef = useRef<HTMLDivElement>(null)

  const trigger = async (stage: 'eda' | 'l4' | 'mcad' | 'fw' | 'full' | 'atlas_brief') => {
    if (running) return
    setRunning(true)
    setActiveStage(stage)
    setLastResult(null)
    setLogs([`[Studio] Dispatching real local toolchain pipeline: ${stage.toUpperCase()} ...`])

    try {
      await consumeSSE(
        `/api/projects/${projectId}/runs`,
        { stage, options: stage === 'atlas_brief' ? { query: 'STM32 CAN' } : {} },
        (ev, data) => {
          if (ev === 'log') {
            setLogs((prev) => [...prev.slice(-600), String(data.line || '')])
            setTimeout(() => {
              termRef.current?.scrollTo({ top: termRef.current.scrollHeight })
            }, 10)
          } else if (ev === 'run_finished') {
            setLastResult({
              status: String(data.status || 'done'),
              duration_ms: Number(data.duration_ms || 0),
            })
            onRunComplete()
          }
        },
      )
    } catch (err) {
      setLogs((prev) => [...prev, `[ERROR] ${err instanceof Error ? err.message : 'Execution failed'}`])
      setLastResult({ status: 'failed', duration_ms: 0 })
    } finally {
      setRunning(false)
      setActiveStage('')
    }
  }

  const actions = [
    {
      id: 'full' as const,
      label: '全链条闭环 (EDA→L4→MCAD→FW)',
      icon: Zap,
      accent: 'border-sky-500/35 bg-sky-500/14 text-sky-300 hover:bg-sky-500/22',
    },
    {
      id: 'eda' as const,
      label: 'AI-EDA 构建/回读',
      icon: Layers,
      accent: 'border-amber-500/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/18',
    },
    {
      id: 'l4' as const,
      label: 'AI-EDA L4 电气审查',
      icon: ShieldCheck,
      accent: 'border-amber-500/25 bg-[var(--bg-canvas)] text-amber-400 hover:bg-amber-500/10',
    },
    {
      id: 'mcad' as const,
      label: 'AI-MCAD 三工艺外壳 + 3D',
      icon: Box,
      accent: 'border-indigo-500/30 bg-indigo-500/10 text-indigo-300 hover:bg-indigo-500/18',
    },
    {
      id: 'fw' as const,
      label: 'AI-FW 合约固件 + 仿真',
      icon: Cpu,
      accent: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/18',
    },
  ]

  return (
    <div className="h-full flex flex-col gap-3">
      {isBrowserMode && (
        <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs shrink-0">
          <div className="flex items-center gap-2.5 text-sky-200">
            <Server className="w-4 h-4 text-sky-400 shrink-0" />
            <span>
              当前为 <strong>GitHub Pages 静态公网模式</strong>：3D/2D/BOM 检视与浏览器直连 AI 总师已就绪；原生 Rust/OpenCASCADE/ARM-GCC 编译需连接本机或自建算力后端。
            </span>
          </div>
          {onGoToolchains && (
            <button
              onClick={onGoToolchains}
              className="btn-primary rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer shrink-0"
            >
              连接算力后端
            </button>
          )}
        </div>
      )}
      {/* Control Buttons */}
      <div className="panel-surface rounded-xl p-3.5 space-y-2.5 shrink-0">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold flex items-center gap-2">
            <Play className="w-3.5 h-3.5 text-sky-400" />
            直接调度本地三仓引擎（无需大模型 API）
          </span>
          {lastResult && (
            <span
              className={`font-mono-tech text-[11px] px-2 py-0.5 rounded-full border ${
                lastResult.status === 'passed'
                  ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-400'
                  : 'border-rose-500/35 bg-rose-500/12 text-rose-400'
              }`}
            >
              {lastResult.status.toUpperCase()} · {(lastResult.duration_ms / 1000).toFixed(2)}s
            </span>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          {actions.map((a) => {
            const Icon = a.icon
            const isThis = running && activeStage === a.id
            return (
              <button
                key={a.id}
                onClick={() => trigger(a.id)}
                disabled={running}
                className={`px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-45 ${a.accent}`}
              >
                {isThis ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Icon className="w-3.5 h-3.5" />}
                <span>{a.label}</span>
              </button>
            )
          })}
          {atlasEnabled && (
            <button
              onClick={() => trigger('atlas_brief')}
              disabled={running}
              className="px-3 py-1.5 rounded-lg border border-teal-500/30 bg-teal-500/10 text-teal-300 hover:bg-teal-500/18 text-xs font-medium inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-45"
            >
              <Database className="w-3.5 h-3.5" />
              <span>Atlas 参考检索</span>
            </button>
          )}
        </div>
      </div>

      {/* Live Terminal + Run History */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-3 gap-3">
        <div className="lg:col-span-2 flex flex-col rounded-xl bg-[#05070c] border border-[var(--border-hairline)] overflow-hidden">
          <div className="px-3.5 py-2 border-b border-white/8 flex items-center justify-between text-[11px] font-mono-tech text-slate-400">
            <span className="flex items-center gap-2">
              <Terminal className="w-3.5 h-3.5 text-sky-400" />
              LIVE SUBPROCESS STREAM
            </span>
            {running && <span className="text-sky-400 animate-pulse-soft">RUNNING {activeStage.toUpperCase()}…</span>}
          </div>
          <div
            ref={termRef}
            className="flex-1 overflow-auto p-3.5 font-mono-tech text-[11px] leading-relaxed text-slate-300 whitespace-pre-wrap"
          >
            {logs.length > 0 ? logs.join('\n') : '点击上方任意流水线按钮，实时查看 AI-EDA / AI-MCAD / AI-FW 原始执行日志与哈希同步结果。'}
          </div>
        </div>

        <div className="panel-surface rounded-xl flex flex-col overflow-hidden">
          <div className="px-3.5 py-2 border-b border-[var(--border-hairline)] text-xs font-semibold">最近执行记录</div>
          <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-hairline)]">
            {runs.map((r) => (
              <div key={r.id} className="px-3.5 py-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-mono-tech font-medium uppercase">{r.stage}</span>
                  <span
                    className={`font-mono-tech text-[10px] px-1.5 py-0.5 rounded ${
                      r.status === 'passed'
                        ? 'bg-emerald-500/14 text-emerald-400'
                        : r.status === 'failed'
                          ? 'bg-rose-500/14 text-rose-400'
                          : 'bg-sky-500/14 text-sky-400'
                    }`}
                  >
                    {r.status}
                  </span>
                </div>
                <div className="mt-1 font-mono-tech text-[10px] text-[var(--text-muted)] flex justify-between">
                  <span>{new Date(r.started_at).toLocaleTimeString()}</span>
                  <span>{r.duration_ms ? `${(r.duration_ms / 1000).toFixed(2)}s` : '—'}</span>
                </div>
              </div>
            ))}
            {runs.length === 0 && (
              <div className="p-6 text-center text-xs text-[var(--text-muted)]">暂无执行记录</div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
