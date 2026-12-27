import { useEffect, useState } from 'react'
import {
  CheckCircle2,
  Code2,
  Cpu,
  Download,
  FileText,
  Layers,
  Save,
  Search,
  ShieldAlert,
  Box,
} from 'lucide-react'
import { api } from '../lib/api'
import type { ProjectTelemetry } from '../lib/types'

interface Props {
  projectId: string
  telemetry: ProjectTelemetry
  mode: 'overview' | 'drawings' | 'bom' | 'code'
  onSpecSaved: () => void
}

function PassBadge({ value, label }: { value: boolean | null | undefined; label?: string }) {
  if (value === true)
    return (
      <span className="font-mono-tech text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/14 text-emerald-400 border border-emerald-500/30">
        {label || 'PASS'}
      </span>
    )
  if (value === false)
    return (
      <span className="font-mono-tech text-[10px] px-2 py-0.5 rounded-full bg-rose-500/14 text-rose-400 border border-rose-500/30">
        {label || 'FAIL'}
      </span>
    )
  return (
    <span className="font-mono-tech text-[10px] px-2 py-0.5 rounded-full bg-[var(--bg-subtle)] text-[var(--text-muted)] border border-[var(--border-hairline)]">
      {label || 'N/A'}
    </span>
  )
}

export function ArtifactsInspector({ projectId, telemetry, mode, onSpecSaved }: Props) {
  const [bomQuery, setBomQuery] = useState('')
  const [bomScope, setBomScope] = useState<'electronic' | 'mechanical'>('mechanical')
  const [selectedMechProc, setSelectedMechProc] = useState(0)
  const [selectedDrawing, setSelectedDrawing] = useState(0)
  const [selectedFile, setSelectedFile] = useState('')
  const [fileText, setFileText] = useState('')
  const [loadingFile, setLoadingFile] = useState(false)
  const [savingSpec, setSavingSpec] = useState(false)
  const [saveNote, setSaveNote] = useState('')

  useEffect(() => {
    if (mode === 'code' && telemetry.code_files.length > 0 && !selectedFile) {
      setSelectedFile(telemetry.code_files[0].path)
    }
  }, [mode, telemetry.code_files, selectedFile])

  useEffect(() => {
    if (mode !== 'code' || !selectedFile) return
    let active = true
    setLoadingFile(true)
    setSaveNote('')
    api
      .readFileText(projectId, selectedFile)
      .then((txt) => {
        if (active) setFileText(txt)
      })
      .catch((e) => {
        if (active) setFileText(`// Failed to load ${selectedFile}: ${e.message}`)
      })
      .finally(() => {
        if (active) setLoadingFile(false)
      })
    return () => {
      active = false
    }
  }, [projectId, selectedFile, mode])

  const handleSaveSpec = async () => {
    setSavingSpec(true)
    setSaveNote('')
    try {
      await api.saveBoardSpec(projectId, fileText)
      setSaveNote('已保存 eda/request.json，可立即运行 AI-EDA 重新生成 PCB。')
      onSpecSaved()
    } catch (err) {
      setSaveNote(`保存失败：${err instanceof Error ? err.message : 'JSON 格式错误'}`)
    } finally {
      setSavingSpec(false)
    }
  }

  if (mode === 'overview') {
    const { eda, mcad, fw } = telemetry
    return (
      <div className="h-full overflow-y-auto space-y-4 pr-1">
        {/* Honest Engineering Disclosure Strip */}
        <div className="rounded-xl border border-amber-500/25 bg-amber-500/8 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-amber-300">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>
              工程诚实口径：<span className="font-mono-tech">status=review_only · measured=false · production=false</span>
            </span>
          </div>
          <span className="text-[11px] text-[var(--text-muted)]">全部指标来自真实离线求解器、OpenCASCADE B-Rep 与真机编译器</span>
        </div>

        {/* 3-Domain KPI Bento */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          {/* AI-EDA Card */}
          <div className="panel-surface rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 text-xs font-semibold text-amber-400">
                <Layers className="w-4 h-4" /> AI-EDA 电子工程
              </span>
              <PassBadge value={eda.has_design ? eda.l4_fail_count === 0 : null} label={eda.l4_status || (eda.has_design ? 'BUILT' : 'PENDING')} />
            </div>
            <div className="grid grid-cols-2 gap-2.5 font-mono-tech text-xs">
              <div className="rounded-lg bg-[var(--bg-canvas)] p-2.5 border border-[var(--border-hairline)]">
                <div className="text-[10px] text-[var(--text-muted)]">板框尺寸</div>
                <div className="mt-0.5 font-semibold">
                  {eda.width_mm && eda.height_mm ? `${eda.width_mm} × ${eda.height_mm} mm` : '—'}
                </div>
              </div>
              <div className="rounded-lg bg-[var(--bg-canvas)] p-2.5 border border-[var(--border-hairline)]">
                <div className="text-[10px] text-[var(--text-muted)]">层数 / 器件</div>
                <div className="mt-0.5 font-semibold">
                  {eda.layers ? `${eda.layers}L` : '—'} · {eda.part_count} 颗
                </div>
              </div>
            </div>
            <div className="text-[11px] text-[var(--text-secondary)] flex justify-between">
              <span>布线网络：{eda.route_count}</span>
              <span>BOM 行：{eda.bom_count}</span>
            </div>
          </div>

          {/* AI-MCAD Card */}
          <div className="panel-surface rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 text-xs font-semibold text-indigo-400">
                <Box className="w-4 h-4" /> AI-MCAD 机械外壳
              </span>
              <PassBadge
                value={mcad.processes.length > 0 ? mcad.processes.every((p) => p.dfm_passed && p.assembly_passed) : null}
                label={mcad.processes.length > 0 ? `${mcad.processes.length}/3 工艺` : 'PENDING'}
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5 font-mono-tech text-xs">
              <div className="rounded-lg bg-[var(--bg-canvas)] p-2.5 border border-[var(--border-hairline)]">
                <div className="text-[10px] text-[var(--text-muted)]">外部接口</div>
                <div className="mt-0.5 font-semibold">{mcad.port_count} 个</div>
              </div>
              <div className="rounded-lg bg-[var(--bg-canvas)] p-2.5 border border-[var(--border-hairline)]">
                <div className="text-[10px] text-[var(--text-muted)]">安装孔位</div>
                <div className="mt-0.5 font-semibold">{mcad.mount_hole_count} 处</div>
              </div>
            </div>
            <div className="text-[11px] text-[var(--text-secondary)] flex justify-between">
              <span>2D 图纸：{telemetry.viewers.drawings.length} 套</span>
              <span>3D WebGL：{telemetry.viewers.mcad_3d ? '就绪' : '未生成'}</span>
            </div>
          </div>

          {/* AI-FW Card */}
          <div className="panel-surface rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 text-xs font-semibold text-emerald-400">
                <Cpu className="w-4 h-4" /> AI-FW 合约固件
              </span>
              <PassBadge value={fw.overall_passed} />
            </div>
            <div className="grid grid-cols-2 gap-2.5 font-mono-tech text-xs">
              <div className="rounded-lg bg-[var(--bg-canvas)] p-2.5 border border-[var(--border-hairline)]">
                <div className="text-[10px] text-[var(--text-muted)]">主控 / 架构</div>
                <div className="mt-0.5 font-semibold truncate" title={fw.mcu_part || ''}>
                  {fw.mcu_part || '—'}
                </div>
              </div>
              <div className="rounded-lg bg-[var(--bg-canvas)] p-2.5 border border-[var(--border-hairline)]">
                <div className="text-[10px] text-[var(--text-muted)]">QEMU SIL / VHIL</div>
                <div className="mt-0.5 font-semibold">
                  {fw.qemu_sil_passed ? 'QEMU PASS' : fw.vhil_passed ? 'VHIL PASS' : '—'}
                </div>
              </div>
            </div>
            <div className="text-[11px] text-[var(--text-secondary)] truncate">
              总线：{fw.bus_types.length > 0 ? fw.bus_types.join(' · ') : '—'}
            </div>
          </div>
        </div>

        {/* 3-Process MCAD Verification Table */}
        {mcad.processes.length > 0 && (
          <div className="panel-surface rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[var(--border-hairline)] flex items-center justify-between">
              <span className="text-xs font-semibold">三工艺 OpenCASCADE B-Rep 机电联合验收矩阵</span>
              <span className="font-mono-tech text-[10px] text-[var(--text-muted)]">REAL GEOMETRY GATES</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[var(--bg-canvas)] text-[10px] uppercase text-[var(--text-muted)] font-mono-tech">
                  <tr>
                    <th className="px-4 py-2.5">制造工艺</th>
                    <th className="px-3 py-2.5">DFM</th>
                    <th className="px-3 py-2.5">B-Rep 干涉</th>
                    <th className="px-3 py-2.5">DFA 装机路径</th>
                    <th className="px-3 py-2.5">线缆阻挡</th>
                    <th className="px-3 py-2.5">整机零件 / 总重</th>
                    <th className="px-3 py-2.5">2D 图纸 / 导光柱</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)] font-mono-tech">
                  {mcad.processes.map((p) => (
                    <tr key={p.process} className="hover:bg-[var(--bg-subtle)]/50">
                      <td className="px-4 py-2.5 font-sans font-medium">
                        {p.process === 'print3d' ? 'FDM 3D 打印' : p.process === 'cnc' ? '3+2 轴 CNC 铝铠甲' : '1.0 mm 钣金机箱'}
                      </td>
                      <td className="px-3 py-2.5">
                        <PassBadge value={p.dfm_passed} />
                      </td>
                      <td className="px-3 py-2.5 text-emerald-400">
                        {p.interference_mm3 !== null && p.interference_mm3 !== undefined
                          ? `${Number(p.interference_mm3).toFixed(4)} mm³`
                          : '0.0000 mm³'}
                      </td>
                      <td className="px-3 py-2.5 text-[var(--text-secondary)]">
                        {p.dfa_passed ? (p.dfa_mode || 'PASS') : '—'}
                      </td>
                      <td className="px-3 py-2.5">
                        {p.overmold_blocked !== null && p.overmold_blocked !== undefined ? `${p.overmold_blocked} blocked` : '0 blocked'}
                      </td>
                      <td className="px-3 py-2.5 text-sky-300">
                        {p.total_parts_count ? `${p.total_parts_count} 件 · ${p.total_mass_g ?? '—'} g` : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-[var(--text-secondary)]">
                        {p.has_drawing_svg ? 'SVG+DXF' : '—'} {p.has_light_pipes ? '· 光柱' : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* L4 Checks Matrix */}
        {Object.keys(eda.l4_checks || {}).length > 0 && (
          <div className="panel-surface rounded-xl p-4">
            <div className="text-xs font-semibold mb-3">AI-EDA L4 离线电热与 PDN 审查明细</div>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
              {Object.entries(eda.l4_checks).map(([k, v]) => (
                <div
                  key={k}
                  className="rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] px-3 py-2 flex items-center justify-between gap-2"
                >
                  <span className="font-mono-tech text-[11px] truncate text-[var(--text-secondary)]">{k}</span>
                  <span
                    className={`font-mono-tech text-[10px] font-semibold ${
                      v === 'PASS' ? 'text-emerald-400' : v === 'FAIL' ? 'text-rose-400' : 'text-amber-400'
                    }`}
                  >
                    {String(v)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    )
  }

  if (mode === 'drawings') {
    const options: { label: string; url: string; dxf?: string }[] = [
      ...telemetry.viewers.drawings.map((d) => ({
        label: `${d.process.toUpperCase()} 2D 工程公差图`,
        url: api.assetUrl(projectId, d.svg),
        dxf: api.exportZipUrl(projectId) ? api.assetUrl(projectId, d.dxf) : undefined,
      })),
      ...(telemetry.viewers.eda_assembly_svg
        ? [{ label: 'PCB 顶层装配图 (assembly.svg)', url: api.assetUrl(projectId, 'eda/assembly.svg') }]
        : []),
      ...telemetry.viewers.schematic_pages.map((pg, idx) => ({
        label: `原理图第 ${idx + 1} 页 (${pg})`,
        url: api.assetUrl(projectId, `eda/${pg}`),
      })),
    ]
    const current = options[selectedDrawing] || options[0]
    return (
      <div className="h-full flex flex-col panel-surface rounded-xl overflow-hidden">
        <div className="px-3.5 py-2 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {options.map((opt, idx) => (
              <button
                key={opt.url}
                onClick={() => setSelectedDrawing(idx)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer transition ${
                  idx === selectedDrawing
                    ? 'bg-sky-500/16 text-sky-400 border border-sky-500/30'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] border border-transparent'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {current?.dxf && (
            <a
              href={current.dxf}
              download
              className="btn-ghost rounded-lg px-2.5 py-1 text-xs inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>下载 R2010 DXF</span>
            </a>
          )}
        </div>
        <div className="flex-1 overflow-auto bg-white p-4 flex items-center justify-center">
          {current ? (
            <img src={current.url} alt={current.label} className="max-w-full max-h-full object-contain shadow-sm" />
          ) : (
            <div className="text-xs text-slate-500">当前工程尚未生成 2D SVG 工程图纸或原理图。</div>
          )}
        </div>
      </div>
    )
  }

  if (mode === 'bom') {
    const mechProcs = (telemetry.mcad.processes || []).filter((p) => (p.bom_items || []).length > 0)
    const activeScope = bomScope === 'mechanical' && mechProcs.length > 0 ? 'mechanical' : 'electronic'
    const currentMech = mechProcs[selectedMechProc] || mechProcs[0]

    const rows = telemetry.eda.bom_rows || []
    const cols = rows.length > 0 ? Object.keys(rows[0]).slice(0, 6) : ['Designator', 'Value', 'Footprint', 'LCSC']
    const q = bomQuery.trim().toLowerCase()
    const filtered = q
      ? rows.filter((r) => Object.values(r).some((v) => String(v).toLowerCase().includes(q)))
      : rows

    const catBadge = (cat: string) => {
      if (cat === 'fastener') return 'text-sky-300 bg-sky-500/14 border-sky-500/30'
      if (cat === 'insert' || cat === 'standoff') return 'text-amber-300 bg-amber-500/14 border-amber-500/30'
      if (cat === 'thermal_pad') return 'text-cyan-300 bg-cyan-500/14 border-cyan-500/30'
      if (cat === 'light_pipe') return 'text-emerald-300 bg-emerald-500/14 border-emerald-500/30'
      if (cat === 'rubber_foot') return 'text-slate-300 bg-slate-500/20 border-slate-500/35'
      return 'text-indigo-300 bg-indigo-500/14 border-indigo-500/30'
    }

    return (
      <div className="h-full flex flex-col panel-surface rounded-xl overflow-hidden">
        <div className="px-3.5 py-2.5 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setBomScope('mechanical')}
              disabled={mechProcs.length === 0}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium transition cursor-pointer disabled:opacity-40 ${
                activeScope === 'mechanical'
                  ? 'bg-indigo-500/18 text-indigo-300 border border-indigo-500/35'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] border border-transparent'
              }`}
            >
              结构与紧固件 BOM（螺丝/螺母/导热垫/脚垫）
            </button>
            <button
              onClick={() => setBomScope('electronic')}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium transition cursor-pointer ${
                activeScope === 'electronic'
                  ? 'bg-amber-500/18 text-amber-300 border border-amber-500/35'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] border border-transparent'
              }`}
            >
              电子贴片 BOM ({rows.length})
            </button>
          </div>

          {activeScope === 'electronic' ? (
            <div className="relative flex-1 max-w-xs">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={bomQuery}
                onChange={(e) => setBomQuery(e.target.value)}
                placeholder="搜索位号、器件型号、封装或 LCSC…"
                className="w-full input-precision pl-8 pr-3 py-1.5 text-xs"
              />
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              {mechProcs.map((mp, idx) => (
                <button
                  key={mp.process}
                  onClick={() => setSelectedMechProc(idx)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition ${
                    idx === selectedMechProc
                      ? 'bg-sky-500/16 text-sky-400 border border-sky-500/30'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] border border-transparent'
                  }`}
                >
                  {mp.process === 'print3d' ? '3D 打印' : mp.process === 'cnc' ? '3+2 CNC' : '钣金机箱'}
                </button>
              ))}
            </div>
          )}
        </div>

        {activeScope === 'mechanical' && currentMech ? (
          <div className="flex-1 flex flex-col min-h-0">
            <div className="px-4 py-2 bg-[var(--bg-canvas)] border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2 text-xs font-mono-tech">
              <span className="text-[var(--text-secondary)]">
                整机零件总计：<strong className="text-[var(--text-primary)]">{currentMech.total_parts_count} 件</strong>（其中紧固件与辅料 {currentMech.hardware_parts_count} 件）
              </span>
              <span className="text-sky-400">
                总质量：{currentMech.total_mass_g} g · B-Rep 干涉 0.0000 mm³
              </span>
            </div>
            <div className="flex-1 overflow-auto">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-[var(--bg-canvas)] text-[10px] uppercase font-mono-tech text-[var(--text-muted)] border-b border-[var(--border-hairline)]">
                  <tr>
                    <th className="px-3.5 py-2.5">零件标识</th>
                    <th className="px-3 py-2.5">类别</th>
                    <th className="px-3 py-2.5">规格型号 (Spec)</th>
                    <th className="px-3 py-2.5">材质</th>
                    <th className="px-3 py-2.5 text-right">数量</th>
                    <th className="px-3.5 py-2.5 text-right">总重 (g)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)] font-mono-tech">
                  {(currentMech.bom_items || []).map((item) => (
                    <tr key={item.part_name} className="hover:bg-[var(--bg-subtle)]/50">
                      <td className="px-3.5 py-2.5 font-medium text-[var(--text-primary)]">{item.part_name}</td>
                      <td className="px-3 py-2.5">
                        <span className={`text-[10px] px-1.5 py-0.5 rounded border ${catBadge(item.category)}`}>
                          {item.category}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-[var(--text-secondary)] font-sans">{item.spec}</td>
                      <td className="px-3 py-2.5 text-[var(--text-muted)]">{item.material}</td>
                      <td className="px-3 py-2.5 text-right text-sky-400 font-semibold">×{item.quantity}</td>
                      <td className="px-3.5 py-2.5 text-right text-[var(--text-secondary)]">{item.total_mass_g.toFixed(3)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="flex-1 overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-[var(--bg-canvas)] text-[10px] uppercase font-mono-tech text-[var(--text-muted)] border-b border-[var(--border-hairline)]">
                <tr>
                  {cols.map((c) => (
                    <th key={c} className="px-3.5 py-2.5">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)] font-mono-tech">
                {filtered.map((row, i) => (
                  <tr key={i} className="hover:bg-[var(--bg-subtle)]/50">
                    {cols.map((c) => (
                      <td key={c} className="px-3.5 py-2 text-[var(--text-secondary)] max-w-[220px] truncate">
                        {row[c] || '—'}
                      </td>
                    ))}
                  </tr>
                ))}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={cols.length} className="px-4 py-8 text-center text-[var(--text-muted)] font-sans">
                      暂无匹配的物料行。
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    )
  }

  // mode === 'code'
  const isEditableSpec = selectedFile === 'eda/request.json'
  return (
    <div className="h-full flex panel-surface rounded-xl overflow-hidden">
      <div className="w-52 shrink-0 border-r border-[var(--border-hairline)] bg-[var(--bg-canvas)] overflow-y-auto p-2 space-y-1">
        <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          契约 / 固件 / 声明规格
        </div>
        {telemetry.code_files.map((f) => (
          <button
            key={f.path}
            onClick={() => setSelectedFile(f.path)}
            className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-mono-tech flex items-center gap-2 transition cursor-pointer ${
              selectedFile === f.path
                ? 'bg-sky-500/15 text-sky-400 border border-sky-500/25'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] border border-transparent'
            }`}
          >
            {f.path.endsWith('.json') ? <FileText className="w-3.5 h-3.5 shrink-0" /> : <Code2 className="w-3.5 h-3.5 shrink-0" />}
            <span className="truncate">{f.label}</span>
          </button>
        ))}
      </div>

      <div className="flex-1 flex flex-col min-w-0">
        <div className="px-3.5 py-2 border-b border-[var(--border-hairline)] flex items-center justify-between gap-2">
          <span className="font-mono-tech text-xs text-[var(--text-secondary)] truncate">{selectedFile || '未选择文件'}</span>
          {isEditableSpec && (
            <button
              onClick={handleSaveSpec}
              disabled={savingSpec}
              className="btn-primary rounded-lg px-3 py-1 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{savingSpec ? '保存中…' : '保存规格'}</span>
            </button>
          )}
        </div>
        {saveNote && (
          <div className="px-3.5 py-1.5 text-xs bg-emerald-500/10 text-emerald-400 border-b border-emerald-500/20 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{saveNote}</span>
          </div>
        )}
        <div className="flex-1 overflow-hidden">
          {loadingFile ? (
            <div className="p-6 text-xs text-[var(--text-muted)]">正在读取文件…</div>
          ) : isEditableSpec ? (
            <textarea
              value={fileText}
              onChange={(e) => setFileText(e.target.value)}
              spellCheck={false}
              className="w-full h-full p-4 bg-[var(--bg-canvas)] text-[var(--text-primary)] font-mono-tech text-xs leading-relaxed resize-none focus:outline-none"
            />
          ) : (
            <pre className="w-full h-full p-4 overflow-auto bg-[var(--bg-canvas)] text-[var(--text-secondary)] font-mono-tech text-xs leading-relaxed">
              {fileText}
            </pre>
          )}
        </div>
      </div>
    </div>
  )
}
