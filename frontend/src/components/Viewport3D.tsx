import { useRef, useState } from 'react'
import { Box, ExternalLink, Layers, Maximize2, Minimize2, PanelRightClose, PanelRightOpen, Play, RefreshCw } from 'lucide-react'
import { api } from '../lib/api'
import type { ProjectTelemetry } from '../lib/types'

interface Props {
  projectId: string
  telemetry: ProjectTelemetry
  onRunMcad: () => void
  runningPipeline: boolean
}

export function Viewport3D({ projectId, telemetry, onRunMcad, runningPipeline }: Props) {
  const [source, setSource] = useState<'mcad' | 'eda'>(telemetry.viewers.mcad_3d ? 'mcad' : 'eda')
  const [reloadNonce, setReloadNonce] = useState(0)
  const [expanded, setExpanded] = useState(false)
  const [compactHud, setCompactHud] = useState(false)
  const iframeRef = useRef<HTMLIFrameElement>(null)

  const applyIframePolish = (hidePanel: boolean) => {
    try {
      const doc = iframeRef.current?.contentDocument
      if (!doc || !doc.head) return
      let styleEl = doc.getElementById('studio-embed-polish') as HTMLStyleElement | null
      if (!styleEl) {
        styleEl = doc.createElement('style')
        styleEl.id = 'studio-embed-polish'
        doc.head.appendChild(styleEl)
      }
      styleEl.textContent = `
        header {
          height: 44px !important;
          padding: 0 12px !important;
          gap: 8px !important;
          overflow-x: auto !important;
        }
        header .logo, header .meta-pill {
          display: none !important;
        }
        header .proc-tabs {
          margin-left: 0 !important;
          gap: 6px !important;
          flex-wrap: nowrap !important;
        }
        header .proc-btn {
          padding: 5px 11px !important;
          font-size: 11.5px !important;
          white-space: nowrap !important;
        }
        .cam-bar {
          top: 10px !important;
          left: 10px !important;
          right: 10px !important;
          gap: 5px !important;
        }
        .cam-btn {
          padding: 4px 8px !important;
          font-size: 11px !important;
        }
        .hud-status {
          top: auto !important;
          bottom: 44px !important;
          right: 10px !important;
          min-width: 175px !important;
          padding: 7px 10px !important;
          font-size: 11px !important;
          opacity: 0.92 !important;
          pointer-events: none !important;
        }
        .hud-bottom {
          left: 10px !important;
          bottom: 10px !important;
          padding: 4px 9px !important;
          font-size: 11px !important;
        }
        aside {
          width: ${hidePanel ? '0px' : '248px'} !important;
          padding: ${hidePanel ? '0px' : '12px'} !important;
          ${hidePanel ? 'display: none !important;' : ''}
        }
      `
      iframeRef.current?.contentWindow?.dispatchEvent(new Event('resize'))
    } catch {
      // ignore cross-origin
    }
  }

  const toggleCompactHud = () => {
    const next = !compactHud
    setCompactHud(next)
    applyIframePolish(next)
  }

  const hasMcad = telemetry.viewers.mcad_3d
  const hasEda = telemetry.viewers.eda_3d
  const rawSrc =
    source === 'mcad' && hasMcad
      ? api.assetUrl(projectId, 'mcad/viewer.html')
      : hasEda
        ? api.assetUrl(projectId, 'eda/pcb_3d.html')
        : ''
  const activeSrc = rawSrc ? `${rawSrc}${rawSrc.includes('?') ? '&' : '?'}v=${reloadNonce}` : null

  return (
    <div
      className={`flex flex-col bg-[#06080d] border border-[var(--border-hairline)] overflow-hidden transition-all ${
        expanded ? 'fixed inset-4 z-50 rounded-2xl shadow-2xl' : 'h-full rounded-xl'
      }`}
    >
      {/* Viewport Toolbar */}
      <div className="px-3.5 py-2 bg-[var(--bg-surface)] border-b border-[var(--border-hairline)] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setSource('mcad')}
            disabled={!hasMcad}
            className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 transition cursor-pointer disabled:opacity-40 ${
              source === 'mcad' && hasMcad
                ? 'bg-indigo-500/18 text-indigo-300 border border-indigo-500/30'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] border border-transparent'
            }`}
          >
            <Box className="w-3.5 h-3.5" />
            <span>三工艺整机外壳 (AI-MCAD)</span>
          </button>
          {hasEda && (
            <button
              onClick={() => setSource('eda')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 transition cursor-pointer ${
                source === 'eda'
                  ? 'bg-amber-500/18 text-amber-300 border border-amber-500/30'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] border border-transparent'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>裸板 PBR 3D (AI-EDA)</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {activeSrc && (
            <>
              <button
                onClick={toggleCompactHud}
                className="px-2 py-1 rounded-md text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] inline-flex items-center gap-1 cursor-pointer"
                title={compactHud ? '展开 3D 剖切控制栏' : '收起控制栏（纯净 3D 画布）'}
              >
                {compactHud ? <PanelRightOpen className="w-3.5 h-3.5 text-sky-400" /> : <PanelRightClose className="w-3.5 h-3.5" />}
                <span className="hidden sm:inline">{compactHud ? '展开控制' : '纯净 3D'}</span>
              </button>
              <button
                onClick={() => setReloadNonce((n) => n + 1)}
                className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                title="刷新 3D 场景"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
              <a
                href={activeSrc}
                target="_blank"
                rel="noreferrer"
                className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                title="新标签页全屏打开"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
              <button
                onClick={() => setExpanded((e) => !e)}
                className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                title={expanded ? '退出全屏' : '最大化视口'}
              >
                {expanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Viewport Stage */}
      <div className="flex-1 relative min-h-[420px]">
        {activeSrc ? (
          <iframe
            ref={iframeRef}
            key={activeSrc}
            src={activeSrc}
            onLoad={() => applyIframePolish(compactHud)}
            title="3D Electromechanical PBR Viewport"
            className="w-full h-full border-0 bg-[#070a10]"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center bg-lab-grid">
            <div className="w-14 h-14 rounded-2xl bg-indigo-500/12 border border-indigo-500/25 flex items-center justify-center mb-4">
              <Box className="w-7 h-7 text-indigo-400" />
            </div>
            <h3 className="font-display text-base font-semibold mb-1.5">尚未生成 3D 机电装配视图</h3>
            <p className="text-xs text-[var(--text-secondary)] max-w-sm mb-5 leading-relaxed">
              {telemetry.eda.has_design
                ? '已检测到 AI-EDA design.json，立即运行 AI-MCAD 三工艺流水线即可生成 3D 打印 / CNC / 钣金装配与交互式 WebGL PBR 检视器。'
                : '请先在左侧「代码与规格」或右侧 AI 对话中构建 AI-EDA 电路板，随后自动生成三工艺 3D 外壳。'}
            </p>
            {telemetry.eda.has_design && (
              <button
                onClick={onRunMcad}
                disabled={runningPipeline}
                className="btn-primary rounded-xl px-4 py-2 text-xs font-medium inline-flex items-center gap-2 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                <span>运行 AI-MCAD 生成 3D 外壳</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
