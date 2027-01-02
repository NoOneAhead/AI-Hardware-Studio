import {
  BarChart3,
  Cpu,
  FolderKanban,
  KeyRound,
  Layers,
  LogOut,
  Moon,
  Plus,
  Sparkles,
  Sun,
  Wrench,
} from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useTheme } from '../contexts/ThemeContext'
import type { ProjectRecord } from '../lib/types'
import { Logo } from './Logo'

export type NavTab = 'studio' | 'library' | 'projects' | 'providers' | 'toolchains' | 'analytics'

interface Props {
  activeTab: NavTab
  setActiveTab: (t: NavTab) => void
  projects: ProjectRecord[]
  activeProjectId: string | null
  onSelectProject: (id: string) => void
  onOpenNewProject: () => void
  providerCount: number
  canAccessAnalytics: boolean
}

function statusDot(status: string) {
  if (status === 'locked') return 'bg-emerald-400 shadow-[0_0_8px_rgba(16,185,129,0.7)]'
  if (status === 'drift') return 'bg-rose-400 shadow-[0_0_8px_rgba(244,63,94,0.7)]'
  if (status === 'partial') return 'bg-amber-400'
  return 'bg-slate-500'
}

export function Sidebar({
  activeTab,
  setActiveTab,
  projects,
  activeProjectId,
  onSelectProject,
  onOpenNewProject,
  providerCount,
  canAccessAnalytics,
}: Props) {
  const { user, logout } = useAuth()
  const { theme, toggleTheme } = useTheme()

  const navItems: { id: NavTab; label: string; icon: typeof Cpu; badge?: string }[] = [
    { id: 'studio', label: '硬件工作台', icon: Sparkles },
    { id: 'library', label: '元器件 3D 库', icon: Layers, badge: '1024' },
    { id: 'projects', label: '项目总览', icon: FolderKanban, badge: String(projects.length) },
    {
      id: 'providers',
      label: '模型与 API 配置',
      icon: KeyRound,
      badge: providerCount > 0 ? String(providerCount) : '未配',
    },
    { id: 'toolchains', label: '引擎与工具链', icon: Wrench },
    ...(canAccessAnalytics
      ? [{ id: 'analytics' as NavTab, label: '后台数据统计', icon: BarChart3, badge: 'ADMIN' }]
      : []),
  ]

  return (
    <aside className="w-[248px] shrink-0 h-full panel-surface border-t-0 border-b-0 border-l-0 flex flex-col justify-between select-none">
      <div className="flex flex-col min-h-0 flex-1">
        {/* Brand Header */}
        <div className="px-4 py-4 border-b border-[var(--border-hairline)] flex items-center gap-2.5">
          <Logo size={30} />
          <div className="min-w-0">
            <div className="font-display font-semibold text-sm tracking-tight truncate">AI-Hardware-Studio</div>
            <div className="font-mono-tech text-[10px] text-[var(--text-muted)]">EDA · MCAD · FW v1.0</div>
          </div>
        </div>

        {/* Main Navigation */}
        <div className="p-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon
            const active = activeTab === item.id
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition cursor-pointer ${
                  active
                    ? 'bg-sky-500/14 text-sky-400 border border-sky-500/25'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] border border-transparent'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {item.badge && (
                  <span
                    className={`font-mono-tech text-[10px] px-1.5 py-0.5 rounded-md ${
                      item.badge === '未配'
                        ? 'bg-amber-500/15 text-amber-400'
                        : 'bg-[var(--bg-canvas)] text-[var(--text-muted)]'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            )
          })}
        </div>

        {/* Recent Projects Switcher */}
        <div className="px-3 pt-3 pb-2 flex items-center justify-between">
          <span className="text-[10px] uppercase tracking-wider font-semibold text-[var(--text-muted)] px-1">
            工作区项目
          </span>
          <button
            onClick={onOpenNewProject}
            className="p-1 rounded-md text-[var(--text-muted)] hover:text-sky-400 hover:bg-[var(--bg-subtle)] transition cursor-pointer"
            title="新建硬件项目"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="px-3 flex-1 overflow-y-auto space-y-1">
          {projects.map((p) => {
            const selected = p.id === activeProjectId && activeTab === 'studio'
            return (
              <button
                key={p.id}
                onClick={() => {
                  onSelectProject(p.id)
                  setActiveTab('studio')
                }}
                className={`w-full text-left px-2.5 py-2 rounded-lg transition cursor-pointer border ${
                  selected
                    ? 'bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--text-primary)]'
                    : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className={`w-2 h-2 rounded-full shrink-0 ${statusDot(p.homology_status)}`} />
                  <span className="text-xs font-medium truncate flex-1">{p.name}</span>
                </div>
                <div className="mt-1 pl-4 font-mono-tech text-[10px] text-[var(--text-muted)] truncate">
                  {p.design_sha256 ? `SHA ${p.design_sha256.slice(0, 10)}` : p.template_id}
                </div>
              </button>
            )
          })}
        </div>
      </div>

      {/* Footer: Theme & User */}
      <div className="p-3 border-t border-[var(--border-hairline)] space-y-2">
        <button
          onClick={toggleTheme}
          className="w-full btn-ghost rounded-lg px-3 py-1.5 text-xs flex items-center justify-between cursor-pointer"
        >
          <span className="flex items-center gap-2 text-[var(--text-secondary)]">
            {theme === 'dark' ? <Moon className="w-3.5 h-3.5 text-indigo-400" /> : <Sun className="w-3.5 h-3.5 text-amber-500" />}
            <span>{theme === 'dark' ? 'Dark Precision Lab' : 'Swiss Light Lab'}</span>
          </span>
          <span className="font-mono-tech text-[10px] text-[var(--text-muted)]">切换</span>
        </button>

        {user && (
          <div className="flex items-center justify-between px-2.5 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-sky-500/30 to-indigo-500/30 border border-sky-400/30 flex items-center justify-center font-display font-semibold text-xs text-sky-300 shrink-0">
                {(user.display_name || user.username).slice(0, 1).toUpperCase()}
              </div>
              <div className="min-w-0">
                <div className="text-xs font-medium truncate">{user.display_name || user.username}</div>
                <div className="font-mono-tech text-[10px] text-[var(--text-muted)] truncate">{user.email}</div>
              </div>
            </div>
            <button
              onClick={() => logout()}
              className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-rose-400 hover:bg-rose-500/10 transition cursor-pointer"
              title="退出登录"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </aside>
  )
}
