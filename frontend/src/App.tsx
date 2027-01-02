import { type FormEvent, useCallback, useEffect, useState } from 'react'
import {
  Box,
  Code2,
  Download,
  FileSpreadsheet,
  FileText,
  Gauge,
  KeyRound,
  Loader2,
  MessageSquare,
  PanelRightClose,
  Terminal,
  X,
} from 'lucide-react'
import { useAuth } from './contexts/AuthContext'
import { api } from './lib/api'
import type {
  EcosystemHealth,
  PipelineRunRecord,
  ProjectRecord,
  ProjectTelemetry,
  ProviderConfig,
  RoleRouteMap,
} from './lib/types'
import { AgentChatPanel } from './components/AgentChatPanel'
import { AnalyticsDashboard } from './components/AnalyticsDashboard'
import { ArtifactsInspector } from './components/ArtifactsInspector'
import { AuthScreen } from './components/AuthScreen'
import { ComponentLibraryView } from './components/ComponentLibraryView'
import { HomologyBar } from './components/HomologyBar'
import { PipelineDrawer } from './components/PipelineDrawer'
import { ProjectsDashboard } from './components/ProjectsDashboard'
import { ProviderHub } from './components/ProviderHub'
import { type NavTab, Sidebar } from './components/Sidebar'
import { ToolchainsView } from './components/ToolchainsView'
import { Viewport3D } from './components/Viewport3D'
import {
  getEdgeAnalyticsUrl,
  isEdgeAdminUnlocked,
  trackEvent,
  verifyAndUnlockEdgeAdmin,
} from './lib/analytics'

type StudioStageTab = '3d' | 'overview' | 'drawings' | 'bom' | 'code' | 'pipeline'

export default function App() {
  const { user, loading, runtimeMode, refresh } = useAuth()
  const [activeTab, setActiveTab] = useState<NavTab>('studio')
  const [stageTab, setStageTab] = useState<StudioStageTab>('3d')
  const [edgeAdminUnlocked, setEdgeAdminUnlocked] = useState<boolean>(() => isEdgeAdminUnlocked())
  const [showAdminUnlockModal, setShowAdminUnlockModal] = useState<boolean>(false)
  const [adminWorkerInput, setAdminWorkerInput] = useState<string>(() => getEdgeAnalyticsUrl())
  const [adminTokenInput, setAdminTokenInput] = useState<string>('')
  const [adminUnlockErr, setAdminUnlockErr] = useState<string>('')
  const [adminUnlocking, setAdminUnlocking] = useState<boolean>(false)

  const canAccessAnalytics = runtimeMode === 'server' ? user?.role === 'admin' : edgeAdminUnlocked

  const [projects, setProjects] = useState<ProjectRecord[]>([])
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null)
  const [projectDetail, setProjectDetail] = useState<{
    project: ProjectRecord
    telemetry: ProjectTelemetry
    runs: PipelineRunRecord[]
  } | null>(null)

  const [providers, setProviders] = useState<ProviderConfig[]>([])
  const [routes, setRoutes] = useState<RoleRouteMap>({})
  const [health, setHealth] = useState<EcosystemHealth | null>(null)
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [runningPipeline, setRunningPipeline] = useState(false)
  const [oauthBanner, setOauthBanner] = useState<string | null>(null)
  const [workspaceLoading, setWorkspaceLoading] = useState(true)
  const [showAgentPane, setShowAgentPane] = useState(true)

  const loadGlobalData = useCallback(async () => {
    const [pRes, prRes, hRes] = await Promise.all([
      api.listProjects(),
      api.listProviders(),
      api.getHealth(),
    ])
    setProjects(pRes.projects)
    setProviders(prRes.providers)
    setRoutes(prRes.routes)
    setHealth(hRes)
    setActiveProjectId((prev) => {
      if (prev && pRes.projects.some((x) => x.id === prev)) return prev
      return pRes.projects[0]?.id || null
    })
  }, [])

  // Detect OpenRouter OAuth callback and hidden ?admin=1 unlock portal
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const tab = params.get('tab')
    const oauth = params.get('oauth')
    const code = params.get('code')
    const adminFlag = params.get('admin')
    if (!loading && adminFlag === '1' && runtimeMode === 'browser') {
      if (isEdgeAdminUnlocked()) {
        setEdgeAdminUnlocked(true)
        setActiveTab('analytics')
        if (!user) {
          api.enterVerifiedAdminSession().then(() => refresh())
        }
      } else {
        setAdminWorkerInput(getEdgeAnalyticsUrl())
        setShowAdminUnlockModal(true)
      }
      window.history.replaceState({}, '', window.location.pathname)
    }
    if (tab === 'providers') setActiveTab('providers')
    if (oauth === 'connected') {
      setOauthBanner('OpenRouter OAuth 授权成功！已自动保存专属凭证并可立即调度全系主流模型。')
      window.history.replaceState({}, '', window.location.pathname)
    } else if (code) {
      api.completeBrowserOpenRouterOAuth(code).then((ok) => {
        setActiveTab('providers')
        if (ok) {
          setOauthBanner('OpenRouter OAuth PKCE 授权成功！凭证已保存在当前浏览器本地，可立即调度全系模型。')
          loadGlobalData()
        }
        window.history.replaceState({}, '', window.location.pathname)
      })
    }
  }, [loadGlobalData, runtimeMode, loading, user, refresh])

  const handleUnlockAdmin = async (e: FormEvent) => {
    e.preventDefault()
    setAdminUnlockErr('')
    setAdminUnlocking(true)
    try {
      const res = await verifyAndUnlockEdgeAdmin(adminWorkerInput, adminTokenInput)
      if (!res.ok) {
        setAdminUnlockErr(res.error || '管理员密钥验证失败')
        return
      }
      if (!user && runtimeMode === 'browser') {
        await api.enterVerifiedAdminSession()
        await refresh()
      }
      setEdgeAdminUnlocked(true)
      setShowAdminUnlockModal(false)
      setAdminTokenInput('')
      setActiveTab('analytics')
    } finally {
      setAdminUnlocking(false)
    }
  }

  const loadProjectDetail = useCallback(async (id: string) => {
    const res = await api.getProject(id)
    setProjectDetail(res)
  }, [])

  useEffect(() => {
    if (user) {
      setWorkspaceLoading(true)
      loadGlobalData().finally(() => setWorkspaceLoading(false))
    } else {
      setProjects([])
      setProjectDetail(null)
      setWorkspaceLoading(false)
    }
  }, [user, loadGlobalData])

  useEffect(() => {
    if (user && activeProjectId) {
      loadProjectDetail(activeProjectId)
    }
  }, [user, activeProjectId, loadProjectDetail])

  // Track real page views across tabs (including initial Auth page)
  useEffect(() => {
    if (loading) return
    if (!user) {
      trackEvent('page_view', 'view:auth', { path: '/auth' })
      return
    }
    trackEvent('page_view', `view:${activeTab}`, {
      path: `/${activeTab}`,
      username: user.username,
      projectId: activeProjectId || '',
    })
  }, [loading, user, activeTab, activeProjectId])

  if (loading) {
    return (
      <div className="h-screen w-screen bg-lab-grid flex items-center justify-center">
        <div className="flex items-center gap-3 text-sm text-[var(--text-secondary)]">
          <Loader2 className="w-5 h-5 animate-spin text-sky-400" />
          <span className="font-mono-tech">INITIALIZING AI-HARDWARE-STUDIO…</span>
        </div>
      </div>
    )
  }

  const adminUnlockModalNode = showAdminUnlockModal ? (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-md panel-elevated rounded-2xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-sky-400" />
            <h3 className="font-display text-base font-semibold">管理员统计后台鉴权</h3>
          </div>
          <button
            onClick={() => setShowAdminUnlockModal(false)}
            className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
          该入口仅限管理员使用。输入 Cloudflare Worker 收集端地址与私有 <span className="font-mono-tech">ADMIN_TOKEN</span> 并经服务端核验通过后，立即进入后台数据统计大盘。
        </p>
        <form onSubmit={handleUnlockAdmin} className="space-y-3">
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">Edge Worker 地址</label>
            <input
              required
              value={adminWorkerInput}
              onChange={(e) => setAdminWorkerInput(e.target.value)}
              placeholder="https://ai-hardware-studio-analytics.nooneahead.workers.dev"
              className="w-full input-precision px-3 py-2 text-xs font-mono-tech"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">ADMIN_TOKEN</label>
            <input
              type="password"
              required
              autoFocus
              value={adminTokenInput}
              onChange={(e) => setAdminTokenInput(e.target.value)}
              placeholder="输入你的管理员密钥…"
              className="w-full input-precision px-3 py-2 text-xs font-mono-tech"
            />
          </div>
          {adminUnlockErr && (
            <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
              {adminUnlockErr}
            </div>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowAdminUnlockModal(false)}
              className="btn-ghost rounded-lg px-4 py-2 text-xs cursor-pointer"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={adminUnlocking}
              className="btn-primary rounded-lg px-4 py-2 text-xs font-medium cursor-pointer"
            >
              {adminUnlocking ? '核验中…' : '验证并进入统计后台'}
            </button>
          </div>
        </form>
      </div>
    </div>
  ) : null

  if (!user) {
    return (
      <>
        <AuthScreen />
        {adminUnlockModalNode}
      </>
    )
  }

  const stageTabs: { id: StudioStageTab; label: string; icon: typeof Box }[] = [
    { id: '3d', label: '3D 机电视口', icon: Box },
    { id: 'overview', label: '验收总览', icon: Gauge },
    { id: 'drawings', label: '2D 图纸', icon: FileText },
    { id: 'bom', label: 'BOM 物料', icon: FileSpreadsheet },
    { id: 'code', label: '代码与规格', icon: Code2 },
    { id: 'pipeline', label: '流水线终端', icon: Terminal },
  ]

  const refreshActive = async () => {
    await loadGlobalData()
    if (activeProjectId) await loadProjectDetail(activeProjectId)
  }

  return (
    <div className="h-screen w-screen flex overflow-hidden bg-lab-grid">
      <Sidebar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        projects={projects}
        activeProjectId={activeProjectId}
        onSelectProject={(id) => setActiveProjectId(id)}
        onOpenNewProject={() => {
          setActiveTab('projects')
          setShowCreateModal(true)
        }}
        providerCount={providers.filter((p) => p.is_enabled).length}
        canAccessAnalytics={canAccessAnalytics}
      />

      <main className="flex-1 min-w-0 h-full flex flex-col overflow-hidden">
        {activeTab === 'library' && <ComponentLibraryView />}

        {activeTab === 'projects' && (
          <ProjectsDashboard
            projects={projects}
            onSelect={(id) => {
              setActiveProjectId(id)
              setActiveTab('studio')
            }}
            onRefresh={loadGlobalData}
            showCreateModal={showCreateModal}
            setShowCreateModal={setShowCreateModal}
          />
        )}

        {activeTab === 'providers' && (
          <ProviderHub
            providers={providers}
            routes={routes}
            onRefresh={loadGlobalData}
            oauthBanner={oauthBanner}
          />
        )}

        {activeTab === 'toolchains' && <ToolchainsView health={health} onRefresh={loadGlobalData} />}

        {activeTab === 'analytics' && canAccessAnalytics && (
          <AnalyticsDashboard
            onLockAdmin={() => {
              setEdgeAdminUnlocked(false)
              setActiveTab('studio')
            }}
          />
        )}

        {activeTab === 'studio' && (
          <>
            {projectDetail ? (
              <div className="h-full flex flex-col overflow-hidden">
                {/* Top Studio Telemetry Header */}
                <header className="px-5 py-3 panel-surface border-t-0 border-l-0 border-r-0 flex flex-wrap items-center justify-between gap-3 shrink-0">
                  <div className="min-w-0 flex items-center gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h1 className="font-display font-semibold text-sm truncate">{projectDetail.project.name}</h1>
                        <span className="font-mono-tech text-[10px] px-2 py-0.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-muted)] shrink-0">
                          review_only
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <HomologyBar homology={projectDetail.telemetry.homology} />
                    <button
                      onClick={() => setShowAgentPane((s) => !s)}
                      className="btn-ghost rounded-lg px-2.5 py-1.5 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      title={showAgentPane ? '收起右侧 AI 总师以获得全宽 3D 视野' : '展开右侧 AI 总师对话'}
                    >
                      {showAgentPane ? (
                        <PanelRightClose className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                      ) : (
                        <MessageSquare className="w-3.5 h-3.5 text-sky-400" />
                      )}
                      <span>{showAgentPane ? '收起助手' : 'AI 总师'}</span>
                    </button>
                    {api.exportZipUrl(projectDetail.project.id) ? (
                      <a
                        href={api.exportZipUrl(projectDetail.project.id)!}
                        onClick={() =>
                          trackEvent('click', 'btn:export_zip', {
                            projectId: projectDetail.project.id,
                            username: user.username,
                          })
                        }
                        className="btn-ghost rounded-lg px-3 py-1.5 text-xs font-medium inline-flex items-center gap-1.5"
                        title="下载完整三仓交付包 ZIP"
                      >
                        <Download className="w-3.5 h-3.5 text-sky-400" />
                        <span>导出整机包</span>
                      </a>
                    ) : (
                      <button
                        onClick={() => {
                          trackEvent('click', 'btn:export_telemetry', {
                            projectId: projectDetail.project.id,
                            username: user.username,
                          })
                          const blob = new Blob([JSON.stringify(projectDetail.telemetry, null, 2)], {
                            type: 'application/json',
                          })
                          const u = URL.createObjectURL(blob)
                          const a = document.createElement('a')
                          a.href = u
                          a.download = `${projectDetail.project.slug}-telemetry.json`
                          a.click()
                          URL.revokeObjectURL(u)
                        }}
                        className="btn-ghost rounded-lg px-3 py-1.5 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                        title="导出工程遥测与同源哈希报告 JSON"
                      >
                        <Download className="w-3.5 h-3.5 text-sky-400" />
                        <span>导出遥测</span>
                      </button>
                    )}
                  </div>
                </header>

                {/* Split Precision Workbench: Left Artifact Stage + Right AI Orchestrator */}
                <div className="flex-1 min-h-0 p-3.5 grid grid-cols-1 lg:grid-cols-12 gap-3.5 overflow-y-auto lg:overflow-hidden">
                  {/* Left Stage */}
                  <section
                    className={`${
                      showAgentPane ? 'lg:col-span-8' : 'lg:col-span-12'
                    } flex flex-col min-h-[540px] lg:min-h-0 gap-2.5`}
                  >
                    {/* Segmented Stage Bar */}
                    <div className="flex items-center gap-1 p-1 rounded-xl panel-surface overflow-x-auto shrink-0">
                      {stageTabs.map((t) => {
                        const Icon = t.icon
                        const active = stageTab === t.id
                        return (
                          <button
                            key={t.id}
                            onClick={() => {
                              setStageTab(t.id)
                              trackEvent('feature_use', `stage:${t.id}`, {
                                projectId: projectDetail.project.id,
                                username: user.username,
                              })
                            }}
                            className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition cursor-pointer ${
                              active
                                ? 'bg-sky-500/16 text-sky-400 border border-sky-500/30'
                                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] border border-transparent'
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5" />
                            <span>{t.label}</span>
                          </button>
                        )
                      })}
                    </div>

                    {/* Stage Viewport Body */}
                    <div className="flex-1 min-h-0">
                      {stageTab === '3d' && (
                        <Viewport3D
                          projectId={projectDetail.project.id}
                          telemetry={projectDetail.telemetry}
                          onRunMcad={() => setStageTab('pipeline')}
                          runningPipeline={runningPipeline}
                        />
                      )}
                      {(stageTab === 'overview' || stageTab === 'drawings' || stageTab === 'bom' || stageTab === 'code') && (
                        <ArtifactsInspector
                          projectId={projectDetail.project.id}
                          telemetry={projectDetail.telemetry}
                          mode={stageTab}
                          onSpecSaved={refreshActive}
                        />
                      )}
                      {stageTab === 'pipeline' && (
                        <PipelineDrawer
                          projectId={projectDetail.project.id}
                          runs={projectDetail.runs}
                          atlasEnabled={Boolean(health?.atlas_enabled)}
                          running={runningPipeline}
                          setRunning={setRunningPipeline}
                          onRunComplete={refreshActive}
                          onGoToolchains={() => setActiveTab('toolchains')}
                        />
                      )}
                    </div>
                  </section>

                  {/* Right AI Hardware Orchestrator Chat */}
                  {showAgentPane && (
                    <section className="lg:col-span-4 min-h-[420px] lg:min-h-0 h-full">
                      <AgentChatPanel
                        projectId={projectDetail.project.id}
                        providers={providers}
                        atlasEnabled={Boolean(health?.atlas_enabled)}
                        onGoProviders={() => setActiveTab('providers')}
                        onWorkspaceMutated={refreshActive}
                      />
                    </section>
                  )}
                </div>
              </div>
            ) : workspaceLoading ? (
              <div className="h-full flex items-center justify-center gap-2.5 text-xs text-[var(--text-secondary)]">
                <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
                <span className="font-mono-tech">LOADING WORKSPACE TELEMETRY…</span>
              </div>
            ) : (
              <div className="h-full flex flex-col items-center justify-center p-8 text-center">
                <p className="text-sm text-[var(--text-secondary)] mb-4">还没有打开任何硬件项目。</p>
                <button
                  onClick={() => {
                    setActiveTab('projects')
                    setShowCreateModal(true)
                  }}
                  className="btn-primary rounded-xl px-4 py-2 text-xs font-medium cursor-pointer"
                >
                  新建或导入标杆项目
                </button>
              </div>
            )}
          </>
        )}
      </main>
      {adminUnlockModalNode}
    </div>
  )
}
