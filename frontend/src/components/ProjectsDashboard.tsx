import React, { useEffect, useState } from 'react'
import { ArrowRight, Box, FolderPlus, Lock, Plus, Trash2, X } from 'lucide-react'
import { api } from '../lib/api'
import { trackEvent } from '../lib/analytics'
import type { BenchmarkTemplate, ProjectRecord } from '../lib/types'

interface Props {
  projects: ProjectRecord[]
  onSelect: (id: string) => void
  onRefresh: () => Promise<void>
  showCreateModal: boolean
  setShowCreateModal: (v: boolean) => void
}

export function ProjectsDashboard({
  projects,
  onSelect,
  onRefresh,
  showCreateModal,
  setShowCreateModal,
}: Props) {
  const [templates, setTemplates] = useState<BenchmarkTemplate[]>([])
  const [selectedTpl, setSelectedTpl] = useState('stm32-industrial-4l')
  const [name, setName] = useState('')
  const [desc, setDesc] = useState('')
  const [creating, setCreating] = useState(false)

  useEffect(() => {
    api.listTemplates().then((res) => setTemplates(res.templates))
  }, [])

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    setCreating(true)
    try {
      const res = await api.createProject({ name, description: desc, template_id: selectedTpl })
      trackEvent('feature_use', `project:create:${selectedTpl}`, { projectId: res.project.id })
      await onRefresh()
      setShowCreateModal(false)
      setName('')
      setDesc('')
      onSelect(res.project.id)
    } finally {
      setCreating(false)
    }
  }

  const handleDelete = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation()
    if (!confirm('确认删除此项目及其隔离工作空间？')) return
    await api.deleteProject(id)
    await onRefresh()
  }

  return (
    <div className="h-full overflow-y-auto p-6 lg:p-8 space-y-6 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="font-mono-tech text-[11px] uppercase tracking-wider text-sky-400 mb-1">
            HARDWARE WORKSPACES
          </div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">硬件项目总览</h1>
          <p className="text-xs text-[var(--text-secondary)] mt-1">
            每个项目拥有独立隔离的 <span className="font-mono-tech">eda / mcad / fw</span> 沙盒目录，不污染三仓源码，支持一键克隆标杆工程或从零构建。
          </p>
        </div>
        <button
          onClick={() => setShowCreateModal(true)}
          className="btn-primary rounded-xl px-4 py-2 text-xs font-medium inline-flex items-center gap-2 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>新建硬件项目</span>
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {projects.map((p) => (
          <div
            key={p.id}
            onClick={() => onSelect(p.id)}
            className="panel-surface hover:border-sky-500/45 rounded-2xl p-5 flex flex-col justify-between gap-4 cursor-pointer transition group"
          >
            <div className="space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <span
                  className={`inline-flex items-center gap-1 font-mono-tech text-[10px] px-2 py-0.5 rounded-full border ${
                    p.homology_status === 'locked'
                      ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-400'
                      : p.homology_status === 'drift'
                        ? 'border-rose-500/35 bg-rose-500/12 text-rose-400'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-muted)]'
                  }`}
                >
                  {p.homology_status === 'locked' && <Lock className="w-2.5 h-2.5" />}
                  {p.homology_status.toUpperCase()}
                </span>
                <button
                  onClick={(e) => handleDelete(e, p.id)}
                  className="p-1 rounded-md text-[var(--text-muted)] hover:text-rose-400 hover:bg-rose-500/10 opacity-0 group-hover:opacity-100 transition cursor-pointer"
                  title="删除项目"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>

              <div>
                <h3 className="font-display font-semibold text-base group-hover:text-sky-400 transition">{p.name}</h3>
                <p className="text-xs text-[var(--text-secondary)] mt-1 line-clamp-2 leading-relaxed">
                  {p.description || '独立全栈硬件项目工作区'}
                </p>
              </div>
            </div>

            <div className="pt-3 border-t border-[var(--border-hairline)] flex items-center justify-between text-[11px]">
              <span className="font-mono-tech text-[var(--text-muted)]">
                {p.design_sha256 ? `SHA ${p.design_sha256.slice(0, 10)}` : p.template_id}
              </span>
              <span className="inline-flex items-center gap-1 text-sky-400 font-medium">
                {p.has_3d_viewer && <Box className="w-3 h-3 text-indigo-400" />}
                <span>进入工作台</span>
                <ArrowRight className="w-3 h-3 group-hover:translate-x-0.5 transition" />
              </span>
            </div>
          </div>
        ))}
      </div>

      {/* Create Project Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-2xl panel-elevated rounded-2xl p-6 space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FolderPlus className="w-5 h-5 text-sky-400" />
                <h3 className="font-display text-base font-semibold">新建全栈硬件项目</h3>
              </div>
              <button onClick={() => setShowCreateModal(false)} className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreate} className="space-y-4">
              <div>
                <label className="block text-xs text-[var(--text-secondary)] mb-2">选择起步模板</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {templates.map((t) => {
                    const active = selectedTpl === t.id
                    return (
                      <button
                        type="button"
                        key={t.id}
                        onClick={() => {
                          setSelectedTpl(t.id)
                          if (!name) setName(t.short_name)
                        }}
                        className={`text-left rounded-xl p-3.5 border transition cursor-pointer ${
                          active
                            ? 'border-sky-500/60 bg-sky-500/12'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="text-xs font-semibold truncate">{t.short_name}</span>
                          <span className="font-mono-tech text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-surface)] text-sky-400 shrink-0">
                            {t.badge}
                          </span>
                        </div>
                        <p className="text-[11px] text-[var(--text-muted)] line-clamp-2 leading-relaxed">{t.summary}</p>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[var(--text-secondary)] mb-1">项目名称</label>
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="例如：树莓派 5 铝铠甲整机研发"
                    className="w-full input-precision px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[var(--text-secondary)] mb-1">工程备注（可选）</label>
                  <input
                    value={desc}
                    onChange={(e) => setDesc(e.target.value)}
                    placeholder="工艺目标 / 接口约束 / 交付阶段"
                    className="w-full input-precision px-3 py-2 text-xs"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowCreateModal(false)} className="btn-ghost rounded-lg px-4 py-2 text-xs cursor-pointer">
                  取消
                </button>
                <button type="submit" disabled={creating} className="btn-primary rounded-lg px-5 py-2 text-xs font-medium cursor-pointer">
                  {creating ? '正在初始化工作区…' : '创建并进入工作台'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
