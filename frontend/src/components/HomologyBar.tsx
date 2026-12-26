import { useState } from 'react'
import { AlertTriangle, Check, Copy, Link2, Lock, Unlock } from 'lucide-react'
import type { HomologyInfo } from '../lib/types'

export function HomologyBar({ homology }: { homology: HomologyInfo }) {
  const [copied, setCopied] = useState(false)

  const copyHash = () => {
    if (!homology.design_sha256) return
    navigator.clipboard.writeText(homology.design_sha256)
    setCopied(true)
    setTimeout(() => setCopied(false), 1600)
  }

  const badgeStyle =
    homology.status === 'locked'
      ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-400'
      : homology.status === 'drift'
        ? 'border-rose-500/40 bg-rose-500/12 text-rose-400'
        : homology.status === 'partial'
          ? 'border-amber-500/35 bg-amber-500/12 text-amber-400'
          : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-muted)]'

  const statusLabel =
    homology.status === 'locked'
      ? '三向同源锁死'
      : homology.status === 'drift'
        ? '检测到哈希漂移'
        : homology.status === 'partial'
          ? '部分构建'
          : '待生成 PCB'

  return (
    <div className="flex flex-wrap items-center gap-2 text-[11px]">
      <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border font-medium ${badgeStyle}`}>
        {homology.status === 'locked' ? (
          <Lock className="w-3 h-3" />
        ) : homology.status === 'drift' ? (
          <AlertTriangle className="w-3 h-3" />
        ) : (
          <Unlock className="w-3 h-3" />
        )}
        {statusLabel}
      </span>

      <div className="hidden xl:flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--bg-canvas)] border border-[var(--border-hairline)] font-mono-tech">
        <span className={homology.eda_present ? 'text-amber-400' : 'text-[var(--text-muted)]'}>
          EDA {homology.design_sha256 ? homology.design_sha256.slice(0, 8) : '--------'}
        </span>
        <Link2 className="w-3 h-3 text-[var(--text-muted)]" />
        <span className={homology.mcad_matches ? 'text-indigo-400' : 'text-[var(--text-muted)]'}>
          MCAD {homology.mcad_matches ? 'SYNC' : homology.mcad_sha256 ? 'DRIFT' : 'NONE'}
        </span>
        <Link2 className="w-3 h-3 text-[var(--text-muted)]" />
        <span className={homology.fw_matches ? 'text-emerald-400' : 'text-[var(--text-muted)]'}>
          FW {homology.fw_matches ? 'SYNC' : homology.fw_sha256 ? 'DRIFT' : 'NONE'}
        </span>
        {homology.design_sha256 && (
          <button
            onClick={copyHash}
            className="ml-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            title={`复制完整 design_sha256: ${homology.design_sha256}`}
          >
            {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
          </button>
        )}
      </div>
    </div>
  )
}
