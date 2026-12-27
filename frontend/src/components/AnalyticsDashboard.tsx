import { useCallback, useEffect, useState } from 'react'
import {
  Activity,
  BarChart3,
  Cloud,
  Download,
  Eye,
  EyeOff,
  Globe,
  Lock,
  Monitor,
  MousePointerClick,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Users,
} from 'lucide-react'
import {
  downloadAnalyticsCsv,
  fetchAnalyticsEvents,
  fetchAnalyticsOverview,
  getEdgeAnalyticsAdminKey,
  getEdgeAnalyticsUrl,
  lockEdgeAdmin,
  verifyAndUnlockEdgeAdmin,
} from '../lib/analytics'
import { getRuntimeMode } from '../lib/runtime'
import type { AnalyticsEventRow, AnalyticsOverview } from '../lib/types'

const EVENT_TYPE_BADGE: Record<string, string> = {
  page_view: 'text-sky-400 bg-sky-500/12 border-sky-500/30',
  click: 'text-amber-400 bg-amber-500/12 border-amber-500/30',
  feature_use: 'text-indigo-400 bg-indigo-500/12 border-indigo-500/30',
  pipeline_run: 'text-emerald-400 bg-emerald-500/12 border-emerald-500/30',
  agent_chat: 'text-teal-400 bg-teal-500/12 border-teal-500/30',
  auth_login: 'text-slate-300 bg-slate-500/15 border-slate-500/30',
  auth_register: 'text-emerald-300 bg-emerald-500/15 border-emerald-500/30',
}

export function AnalyticsDashboard({ onLockAdmin }: { onLockAdmin?: () => void }) {
  const [days, setDays] = useState<number>(7)
  const [maskIp, setMaskIp] = useState<boolean>(true)
  const [eventTypeFilter, setEventTypeFilter] = useState<string>('')
  const [search, setSearch] = useState<string>('')
  const [overview, setOverview] = useState<AnalyticsOverview | null>(null)
  const [events, setEvents] = useState<AnalyticsEventRow[]>([])
  const [totalEvents, setTotalEvents] = useState<number>(0)
  const [loading, setLoading] = useState<boolean>(true)
  const [error, setError] = useState<string>('')

  const [edgeUrl, setEdgeUrl] = useState<string>(() => getEdgeAnalyticsUrl())
  const [edgeKey, setEdgeKey] = useState<string>(() => getEdgeAnalyticsAdminKey())
  const [showEdgePanel, setShowEdgePanel] = useState<boolean>(false)

  const mode = getRuntimeMode()

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [ov, ev] = await Promise.all([
        fetchAnalyticsOverview(days, maskIp),
        fetchAnalyticsEvents({ days, maskIp, eventType: eventTypeFilter, search, limit: 80 }),
      ])
      setOverview(ov)
      setEvents(ev.events)
      setTotalEvents(ev.total)
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载统计数据失败')
    } finally {
      setLoading(false)
    }
  }, [days, maskIp, eventTypeFilter, search])

  useEffect(() => {
    load()
  }, [load])

  const handleSaveEdge = async () => {
    setError('')
    const res = await verifyAndUnlockEdgeAdmin(edgeUrl, edgeKey)
    if (!res.ok) {
      setError(res.error || '管理员密钥验证失败')
      return
    }
    setShowEdgePanel(false)
    await load()
  }

  const handleLock = () => {
    lockEdgeAdmin()
    onLockAdmin?.()
  }

  const series = overview?.series || []
  const maxSeriesVal = Math.max(1, ...series.map((s) => s.events))
  const topEvents = overview?.top_events || []
  const maxTopVal = Math.max(1, ...topEvents.map((t) => t.count))

  const sourceBadge =
    overview?.source === 'backend_sqlite'
      ? { label: 'FASTAPI SQLITE · REAL CLIENT IP', cls: 'border-emerald-500/35 bg-emerald-500/12 text-emerald-400', Icon: Server }
      : overview?.source === 'cloudflare_edge_d1'
        ? { label: 'CLOUDFLARE EDGE D1 · GLOBAL REAL IP', cls: 'border-sky-500/35 bg-sky-500/12 text-sky-300', Icon: Cloud }
        : { label: 'LOCAL BROWSER PREVIEW (未接公网收集端)', cls: 'border-amber-500/35 bg-amber-500/12 text-amber-300', Icon: Globe }

  return (
    <div className="h-full overflow-y-auto p-6 lg:p-8 space-y-6 max-w-6xl mx-auto">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="font-mono-tech text-[11px] uppercase tracking-wider text-sky-400">
              ADMIN TELEMETRY & ACCESS AUDIT
            </span>
            <span className="font-mono-tech text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/14 text-emerald-400 border border-emerald-500/30 inline-flex items-center gap-1">
              <ShieldCheck className="w-3 h-3" /> ADMIN ONLY
            </span>
          </div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">后台数据统计与访客审计</h1>
          <p className="text-xs text-[var(--text-secondary)] mt-1">
            实时监控访问量、点击热度、功能使用、访客时间、客户端 IP 与地域分布。普通工程师账号无权查看。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Range Picker */}
          <div className="flex p-1 rounded-xl panel-surface">
            {[
              { d: 1, label: '24小时' },
              { d: 7, label: '7天' },
              { d: 30, label: '30天' },
            ].map((item) => (
              <button
                key={item.d}
                onClick={() => setDays(item.d)}
                className={`px-3 py-1 rounded-lg text-xs font-medium transition cursor-pointer ${
                  days === item.d
                    ? 'bg-sky-500/18 text-sky-400 border border-sky-500/30'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-transparent'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {/* Mask IP Toggle */}
          <button
            onClick={() => setMaskIp((m) => !m)}
            className={`px-3 py-1.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 transition cursor-pointer ${
              maskIp
                ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-400'
                : 'border-amber-500/40 bg-amber-500/14 text-amber-300'
            }`}
            title="一键切换脱敏 IP (a.b.c.*) 与原始完整 IP"
          >
            {maskIp ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            <span>{maskIp ? 'IP 已脱敏' : '显示完整 IP'}</span>
          </button>

          <button
            onClick={load}
            disabled={loading}
            className="btn-ghost rounded-xl px-3 py-1.5 text-xs inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>刷新</span>
          </button>

          <button
            onClick={() => downloadAnalyticsCsv(days, maskIp)}
            className="btn-primary rounded-xl px-3.5 py-1.5 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>导出 CSV</span>
          </button>

          {mode === 'browser' && (
            <button
              onClick={handleLock}
              className="btn-ghost rounded-xl px-3 py-1.5 text-xs text-rose-400 hover:border-rose-500/40 inline-flex items-center gap-1.5 cursor-pointer"
              title="清除本浏览器保存的管理员密钥并隐藏统计入口"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>锁定退出管理态</span>
            </button>
          )}
        </div>
      </div>

      {/* Data Source & Optional Cloudflare Edge Collector Bar */}
      <div className="panel-surface rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs">
            <span className={`font-mono-tech text-[10px] px-2.5 py-1 rounded-full border inline-flex items-center gap-1.5 ${sourceBadge.cls}`}>
              <sourceBadge.Icon className="w-3 h-3" />
              {sourceBadge.label}
            </span>
            <span className="text-[var(--text-secondary)]">
              {overview?.source === 'backend_sqlite'
                ? '正在实时读取本地/自建 FastAPI SQLite 全量访问日志（含真实 IP 与代理头）。'
                : overview?.source === 'cloudflare_edge_d1'
                  ? '已接入 Cloudflare Worker + D1，正在实时汇总全球公网访客 IP、国家/城市与点击明细。'
                  : '当前为 GitHub Pages 纯静态本地预览。部署仓库内 edge-analytics/ Cloudflare Worker（免费 10 万次/天）并填入下方地址即可记录全球访客真实 IP。'}
            </span>
          </div>
          {mode === 'browser' && (
            <button
              onClick={() => setShowEdgePanel((s) => !s)}
              className="btn-ghost rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer shrink-0"
            >
              {showEdgePanel ? '收起配置' : '配置公网 Edge 收集端'}
            </button>
          )}
        </div>

        {mode === 'browser' && showEdgePanel && (
          <div className="pt-3 border-t border-[var(--border-hairline)] grid grid-cols-1 md:grid-cols-3 gap-2.5">
            <input
              value={edgeUrl}
              onChange={(e) => setEdgeUrl(e.target.value)}
              placeholder="Worker URL: https://ai-hardware-studio-analytics.xxx.workers.dev"
              className="input-precision px-3 py-2 text-xs font-mono-tech"
            />
            <input
              type="password"
              value={edgeKey}
              onChange={(e) => setEdgeKey(e.target.value)}
              placeholder="ADMIN_TOKEN（wrangler secret 设置的管理员密钥）"
              className="input-precision px-3 py-2 text-xs font-mono-tech"
            />
            <div className="flex gap-2">
              <button onClick={handleSaveEdge} className="btn-primary rounded-lg px-4 py-2 text-xs font-medium flex-1 cursor-pointer">
                保存并拉取全球日志
              </button>
              <button
                onClick={handleLock}
                className="btn-ghost rounded-lg px-3 py-2 text-xs cursor-pointer"
              >
                清除并锁定
              </button>
            </div>
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400">
          {error}
        </div>
      )}

      {/* KPI Bento Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="panel-surface rounded-2xl p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>总事件 / 活跃度</span>
            <Activity className="w-4 h-4 text-sky-400" />
          </div>
          <div className="font-display text-2xl font-semibold font-mono-tech">
            {overview?.kpi.total_events.toLocaleString() ?? '—'}
          </div>
          <div className="text-[11px] font-mono-tech text-emerald-400">
            今日 +{overview?.kpi.today_events ?? 0} 次事件
          </div>
        </div>

        <div className="panel-surface rounded-2xl p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>页面访问 (PV)</span>
            <BarChart3 className="w-4 h-4 text-indigo-400" />
          </div>
          <div className="font-display text-2xl font-semibold font-mono-tech">
            {overview?.kpi.page_views.toLocaleString() ?? '—'}
          </div>
          <div className="text-[11px] font-mono-tech text-[var(--text-muted)]">
            点击/功能使用：{overview?.kpi.interactions ?? 0}
          </div>
        </div>

        <div className="panel-surface rounded-2xl p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>独立访客 (UV) / 独立 IP</span>
            <Users className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="font-display text-2xl font-semibold font-mono-tech">
            {overview?.kpi.unique_visitors ?? 0}
            <span className="text-sm text-[var(--text-muted)] font-normal"> / {overview?.kpi.unique_ips ?? 0} IP</span>
          </div>
          <div className="text-[11px] font-mono-tech text-emerald-400">
            今日独立 IP：{overview?.kpi.today_unique_ips ?? 0}
          </div>
        </div>

        <div className="panel-surface rounded-2xl p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>三仓流水线 & AI 调用</span>
            <MousePointerClick className="w-4 h-4 text-amber-400" />
          </div>
          <div className="font-display text-2xl font-semibold font-mono-tech">
            {overview?.kpi.compute_actions ?? 0}
          </div>
          <div className="text-[11px] font-mono-tech text-[var(--text-muted)]">
            活跃登录账号：{overview?.kpi.active_users ?? 0}
          </div>
        </div>
      </div>

      {/* Traffic Trend Bar Chart */}
      <div className="panel-surface rounded-2xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold">访问与交互趋势（按{days === 1 ? '小时' : '日'}聚合）</span>
          <span className="font-mono-tech text-[10px] text-[var(--text-muted)]">
            {series.length} 个时间桶
          </span>
        </div>
        {series.length > 0 ? (
          <div className="h-44 flex items-end gap-2 pt-4 pb-1 px-1 overflow-x-auto">
            {series.map((b) => {
              const pct = Math.max(8, Math.round((b.events / maxSeriesVal) * 100))
              const label = days === 1 ? b.bucket.slice(11, 13) + ':00' : b.bucket.slice(5)
              return (
                <div key={b.bucket} className="flex-1 min-w-[34px] h-full flex flex-col items-center justify-end gap-1.5 group">
                  <div className="text-[10px] font-mono-tech text-[var(--text-muted)] group-hover:text-sky-400 transition">
                    {b.events}
                  </div>
                  <div className="w-full max-w-[38px] flex-1 flex items-end">
                    <div
                      style={{ height: `${pct}%` }}
                      className="w-full rounded-t-md bg-gradient-to-t from-sky-600/80 to-cyan-400/90 group-hover:brightness-115 transition-all"
                      title={`${b.bucket} | 总事件 ${b.events} | PV ${b.page_views} | 独立 IP ${b.unique_ips}`}
                    />
                  </div>
                  <div className="text-[10px] font-mono-tech text-[var(--text-muted)]">{label}</div>
                </div>
              )
            })}
          </div>
        ) : (
          <div className="h-32 flex items-center justify-center text-xs text-[var(--text-muted)]">
            当前时间范围内暂无事件数据。
          </div>
        )}
      </div>

      {/* Two-Column Breakdown: Top Actions + Active IPs & Devices */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Top Features / Clicks */}
        <div className="panel-surface rounded-2xl p-5 space-y-3.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold">热门功能与按钮点击排行</span>
            <span className="font-mono-tech text-[10px] text-[var(--text-muted)]">TOP 12</span>
          </div>
          <div className="space-y-2.5">
            {topEvents.map((item) => {
              const pct = Math.max(4, Math.round((item.count / maxTopVal) * 100))
              return (
                <div key={`${item.event_type}:${item.event_name}`} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-2 min-w-0">
                      <span
                        className={`font-mono-tech text-[9px] px-1.5 py-0.5 rounded border shrink-0 ${
                          EVENT_TYPE_BADGE[item.event_type] || EVENT_TYPE_BADGE.click
                        }`}
                      >
                        {item.event_type}
                      </span>
                      <span className="font-mono-tech truncate text-[var(--text-primary)]">{item.event_name}</span>
                    </span>
                    <span className="font-mono-tech text-[11px] text-[var(--text-secondary)] shrink-0 ml-2">
                      {item.count} 次 · {item.unique_ips} IP
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[var(--bg-canvas)] overflow-hidden">
                    <div
                      style={{ width: `${pct}%` }}
                      className="h-full rounded-full bg-gradient-to-r from-sky-500 to-indigo-400"
                    />
                  </div>
                </div>
              )
            })}
            {topEvents.length === 0 && (
              <div className="text-xs text-[var(--text-muted)] py-6 text-center">暂无点击记录</div>
            )}
          </div>
        </div>

        {/* Active IP Leaderboard + Device Split */}
        <div className="panel-surface rounded-2xl p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold">活跃访客 IP 与地区分布</span>
              <span className="font-mono-tech text-[10px] text-[var(--text-muted)]">
                {maskIp ? 'MASKED VIEW' : 'RAW IP VIEW'}
              </span>
            </div>
            <div className="divide-y divide-[var(--border-hairline)] max-h-60 overflow-y-auto">
              {(overview?.top_ips || []).map((row, idx) => (
                <div key={`${row.ip}-${idx}`} className="py-2 flex items-center justify-between gap-2 text-xs font-mono-tech">
                  <div className="min-w-0">
                    <div className="text-[var(--text-primary)] truncate">{row.ip}</div>
                    <div className="text-[10px] text-[var(--text-muted)]">
                      {[row.country || 'UNKNOWN', row.city, row.last_user].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-sky-400">{row.hits} 次</div>
                    <div className="text-[10px] text-[var(--text-muted)]">
                      {new Date(row.last_seen).toLocaleString()}
                    </div>
                  </div>
                </div>
              ))}
              {(overview?.top_ips || []).length === 0 && (
                <div className="text-xs text-[var(--text-muted)] py-6 text-center font-sans">暂无 IP 记录</div>
              )}
            </div>
          </div>

          <div className="pt-3 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="flex items-center gap-1.5 text-[var(--text-muted)]">
              <Monitor className="w-3.5 h-3.5" /> 设备终端分布：
            </span>
            <div className="flex flex-wrap gap-2 font-mono-tech text-[11px]">
              {(overview?.devices || []).map((d) => (
                <span
                  key={d.device_type}
                  className="px-2 py-0.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-secondary)]"
                >
                  {d.device_type}: {d.count}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Real-Time Audit Log Table */}
      <div className="panel-surface rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold">实时访问与操作明细日志</span>
            <span className="font-mono-tech text-[10px] text-[var(--text-muted)]">共 {totalEvents} 条</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={eventTypeFilter}
              onChange={(e) => setEventTypeFilter(e.target.value)}
              className="input-precision px-2.5 py-1.5 text-xs"
            >
              <option value="">全部事件类型</option>
              <option value="page_view">页面浏览 (page_view)</option>
              <option value="feature_use">功能使用 (feature_use)</option>
              <option value="click">按钮点击 (click)</option>
              <option value="pipeline_run">三仓流水线 (pipeline_run)</option>
              <option value="agent_chat">AI 总师对话 (agent_chat)</option>
              <option value="auth_login">登录 (auth_login)</option>
              <option value="auth_register">注册 (auth_register)</option>
            </select>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="筛选 IP / 用户名 / 事件名…"
                className="input-precision pl-8 pr-3 py-1.5 text-xs w-52"
              />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[420px]">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-[var(--bg-canvas)] text-[10px] uppercase font-mono-tech text-[var(--text-muted)] border-b border-[var(--border-hairline)]">
              <tr>
                <th className="px-4 py-2.5">访问时间</th>
                <th className="px-3 py-2.5">IP 地址</th>
                <th className="px-3 py-2.5">地区</th>
                <th className="px-3 py-2.5">用户 / 会话</th>
                <th className="px-3 py-2.5">类型</th>
                <th className="px-3 py-2.5">事件 / 模块</th>
                <th className="px-3 py-2.5">设备</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)] font-mono-tech text-[11px]">
              {events.map((ev) => (
                <tr key={ev.id} className="hover:bg-[var(--bg-subtle)]/50">
                  <td className="px-4 py-2 whitespace-nowrap text-[var(--text-secondary)]">
                    {new Date(ev.created_at).toLocaleString()}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap text-[var(--text-primary)]">{ev.ip}</td>
                  <td className="px-3 py-2 whitespace-nowrap text-[var(--text-muted)]">
                    {[ev.country, ev.city].filter(Boolean).join(' ') || '—'}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap text-[var(--text-secondary)]">
                    {ev.username || ev.session_id.slice(0, 12)}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded border ${
                        EVENT_TYPE_BADGE[ev.event_type] || EVENT_TYPE_BADGE.click
                      }`}
                    >
                      {ev.event_type}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-[var(--text-primary)] max-w-[240px] truncate" title={ev.path}>
                    {ev.event_name}
                  </td>
                  <td className="px-3 py-2 text-[var(--text-muted)]">{ev.device_type}</td>
                </tr>
              ))}
              {events.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-[var(--text-muted)] font-sans">
                    暂无匹配的访问日志。
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
