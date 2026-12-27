/**
 * Lightweight, non-blocking analytics client supporting:
 * 1. Full-Stack FastAPI backend (/api/analytics/*) with real client IP + SQLite
 * 2. Optional Cloudflare Worker + D1 edge collector for GitHub Pages public visitors
 * 3. Honest local-browser ring buffer preview when neither backend nor edge worker is connected
 */

import { getApiBase, getRuntimeMode } from './runtime'
import type { AnalyticsEventRow, AnalyticsEventsPage, AnalyticsOverview } from './types'

const SESSION_KEY = 'studio_analytics_sid_v1'
const LOCAL_LOG_KEY = 'studio_analytics_local_events_v1'
const EDGE_URL_KEY = 'studio_edge_analytics_url'
const EDGE_KEY_KEY = 'studio_edge_analytics_admin_key'

function getSessionId(): string {
  let sid = sessionStorage.getItem(SESSION_KEY)
  if (!sid) {
    const bytes = new Uint8Array(6)
    crypto.getRandomValues(bytes)
    sid = 'ses_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
    sessionStorage.setItem(SESSION_KEY, sid)
  }
  return sid
}

export function getEdgeAnalyticsUrl(): string {
  const saved = (localStorage.getItem(EDGE_URL_KEY) || '').trim().replace(/\/+$/, '')
  if (saved) return saved
  const envUrl = String(import.meta.env.VITE_ANALYTICS_ENDPOINT || '').trim().replace(/\/+$/, '')
  return envUrl
}

export function setEdgeAnalyticsConfig(url: string, adminKey: string): void {
  const u = url.trim().replace(/\/+$/, '')
  const k = adminKey.trim()
  if (u) localStorage.setItem(EDGE_URL_KEY, u)
  else localStorage.removeItem(EDGE_URL_KEY)
  if (k) localStorage.setItem(EDGE_KEY_KEY, k)
  else localStorage.removeItem(EDGE_KEY_KEY)
}

export function getEdgeAnalyticsAdminKey(): string {
  return (localStorage.getItem(EDGE_KEY_KEY) || '').trim()
}

export function isEdgeAdminUnlocked(): boolean {
  return Boolean(getEdgeAnalyticsUrl() && getEdgeAnalyticsAdminKey())
}

export function lockEdgeAdmin(): void {
  localStorage.removeItem(EDGE_KEY_KEY)
}

export async function verifyAndUnlockEdgeAdmin(workerUrl: string, adminKey: string): Promise<{ ok: boolean; error?: string }> {
  const url = workerUrl.trim().replace(/\/+$/, '')
  const key = adminKey.trim()
  if (!url || !key) return { ok: false, error: '请填写 Worker 地址与管理员密钥' }
  try {
    const res = await fetch(`${url}/api/analytics/overview?days=1&mask_ip=true`, {
      headers: { 'X-Analytics-Admin-Key': key },
    })
    if (res.status === 403 || res.status === 401) {
      return { ok: false, error: '管理员密钥无效（Cloudflare Worker 返回 HTTP 403）' }
    }
    if (!res.ok) {
      return { ok: false, error: `验证失败（HTTP ${res.status}）` }
    }
    setEdgeAnalyticsConfig(url, key)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: `网络请求失败：${err instanceof Error ? err.message : String(err)}` }
  }
}

function readLocalRing(): AnalyticsEventRow[] {
  try {
    const raw = localStorage.getItem(LOCAL_LOG_KEY)
    return raw ? (JSON.parse(raw) as AnalyticsEventRow[]) : []
  } catch {
    return []
  }
}

function appendLocalRing(ev: Omit<AnalyticsEventRow, 'id'>): void {
  try {
    const list = readLocalRing()
    const nextId = list.length > 0 ? list[0].id + 1 : 1
    list.unshift({ ...ev, id: nextId })
    localStorage.setItem(LOCAL_LOG_KEY, JSON.stringify(list.slice(0, 400)))
  } catch {
    // ignore quota errors
  }
}

function detectClientDevice(): string {
  const ua = navigator.userAgent.toLowerCase()
  if (/ipad|tablet/.test(ua)) return 'tablet'
  if (/iphone|android|mobile/.test(ua)) return 'mobile'
  return 'desktop'
}

export function trackEvent(
  eventType: string,
  eventName: string,
  opts?: { projectId?: string; username?: string; path?: string; meta?: Record<string, unknown> },
): void {
  const sid = getSessionId()
  const path = opts?.path || `${window.location.pathname}${window.location.search}`
  const payload = {
    event_type: eventType,
    event_name: eventName,
    path,
    session_id: sid,
    project_id: opts?.projectId || '',
    username: opts?.username || '',
    referrer: document.referrer || '',
    meta: opts?.meta || {},
  }

  // Record to local preview ring buffer in browser mode so admin sees immediate local interactions
  if (getRuntimeMode() === 'browser') {
    appendLocalRing({
      created_at: new Date().toISOString(),
      event_type: eventType,
      event_name: eventName,
      path,
      user_id: '',
      username: opts?.username || 'browser-visitor',
      session_id: sid,
      project_id: opts?.projectId || '',
      ip: 'local-browser (仅本机预览)',
      country: 'LOCAL',
      city: '',
      device_type: detectClientDevice(),
      meta: opts?.meta || {},
    })
  }

  // Send to real collector endpoint (FastAPI backend in server mode OR Cloudflare Worker in browser mode)
  let collectUrl = ''
  if (getRuntimeMode() === 'server') {
    collectUrl = `${getApiBase()}/api/analytics/collect`
  } else {
    const edge = getEdgeAnalyticsUrl()
    if (edge) collectUrl = `${edge}/api/analytics/collect`
  }

  if (!collectUrl) return

  fetch(collectUrl, {
    method: 'POST',
    credentials: getRuntimeMode() === 'server' ? 'include' : 'omit',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    keepalive: true,
  }).catch(() => {
    // Analytics must never interrupt user workflows
  })
}

function buildLocalPreviewOverview(days: number, maskIp: boolean): AnalyticsOverview {
  const cutoff = Date.now() - days * 86400 * 1000
  const todayStr = new Date().toISOString().slice(0, 10)
  const rows = readLocalRing().filter((r) => new Date(r.created_at).getTime() >= cutoff)

  const sessions = new Set(rows.map((r) => r.session_id))
  const todayRows = rows.filter((r) => r.created_at.startsWith(todayStr))
  const bucketLen = days === 1 ? 13 : 10

  const seriesMap = new Map<string, { bucket: string; events: number; page_views: number; unique_ips: number }>()
  const topMap = new Map<string, { event_type: string; event_name: string; count: number; unique_ips: number }>()
  const devMap = new Map<string, number>()

  for (const r of rows) {
    const b = r.created_at.slice(0, bucketLen)
    const curB = seriesMap.get(b) || { bucket: b, events: 0, page_views: 0, unique_ips: 1 }
    curB.events += 1
    if (r.event_type === 'page_view') curB.page_views += 1
    seriesMap.set(b, curB)

    const k = `${r.event_type}::${r.event_name}`
    const curE = topMap.get(k) || { event_type: r.event_type, event_name: r.event_name, count: 0, unique_ips: 1 }
    curE.count += 1
    topMap.set(k, curE)

    devMap.set(r.device_type, (devMap.get(r.device_type) || 0) + 1)
  }

  return {
    days,
    mask_ip: maskIp,
    source: 'browser_local_preview',
    kpi: {
      total_events: rows.length,
      page_views: rows.filter((r) => r.event_type === 'page_view').length,
      interactions: rows.filter((r) => r.event_type === 'click' || r.event_type === 'feature_use').length,
      compute_actions: rows.filter((r) => r.event_type === 'pipeline_run' || r.event_type === 'agent_chat').length,
      unique_visitors: sessions.size,
      unique_ips: rows.length > 0 ? 1 : 0,
      active_users: rows.length > 0 ? 1 : 0,
      today_events: todayRows.length,
      today_unique_ips: todayRows.length > 0 ? 1 : 0,
      today_visitors: new Set(todayRows.map((r) => r.session_id)).size,
    },
    series: Array.from(seriesMap.values()).sort((a, b) => a.bucket.localeCompare(b.bucket)),
    top_events: Array.from(topMap.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 12),
    devices: Array.from(devMap.entries()).map(([device_type, count]) => ({ device_type, count })),
    countries: rows.length > 0 ? [{ country: 'LOCAL (Browser Preview)', count: rows.length, unique_ips: 1 }] : [],
    top_ips:
      rows.length > 0
        ? [
            {
              ip: maskIp ? 'local.*' : 'local-browser (连接后端/Worker后记录真实公网 IP)',
              country: 'LOCAL',
              city: '',
              hits: rows.length,
              actions: topMap.size,
              last_user: rows[0].username,
              last_seen: rows[0].created_at,
            },
          ]
        : [],
  }
}

export async function fetchAnalyticsOverview(days: number, maskIp: boolean): Promise<AnalyticsOverview> {
  if (getRuntimeMode() === 'server') {
    const res = await fetch(`${getApiBase()}/api/analytics/overview?days=${days}&mask_ip=${maskIp}`, {
      credentials: 'include',
    })
    if (!res.ok) {
      const err = await res.json().catch(() => ({}))
      throw new Error(err.detail || `HTTP ${res.status}`)
    }
    return res.json()
  }

  const edge = getEdgeAnalyticsUrl()
  const adminKey = getEdgeAnalyticsAdminKey()
  if (edge && adminKey) {
    const res = await fetch(`${edge}/api/analytics/overview?days=${days}&mask_ip=${maskIp}`, {
      headers: { 'X-Analytics-Admin-Key': adminKey },
    })
    if (!res.ok) {
      const err = await res.json().catch(() => ({}))
      throw new Error(err.detail || `Edge Worker HTTP ${res.status}`)
    }
    return res.json()
  }

  return buildLocalPreviewOverview(days, maskIp)
}

export async function fetchAnalyticsEvents(params: {
  days: number
  maskIp: boolean
  eventType?: string
  search?: string
  limit?: number
  offset?: number
}): Promise<AnalyticsEventsPage> {
  const qs = new URLSearchParams({
    days: String(params.days),
    mask_ip: String(params.maskIp),
    limit: String(params.limit || 80),
    offset: String(params.offset || 0),
  })
  if (params.eventType) qs.set('event_type', params.eventType)
  if (params.search) qs.set('search', params.search)

  if (getRuntimeMode() === 'server') {
    const res = await fetch(`${getApiBase()}/api/analytics/events?${qs.toString()}`, { credentials: 'include' })
    if (!res.ok) {
      const err = await res.json().catch(() => ({}))
      throw new Error(err.detail || `HTTP ${res.status}`)
    }
    return res.json()
  }

  const edge = getEdgeAnalyticsUrl()
  const adminKey = getEdgeAnalyticsAdminKey()
  if (edge && adminKey) {
    const res = await fetch(`${edge}/api/analytics/events?${qs.toString()}`, {
      headers: { 'X-Analytics-Admin-Key': adminKey },
    })
    if (!res.ok) {
      const err = await res.json().catch(() => ({}))
      throw new Error(err.detail || `Edge Worker HTTP ${res.status}`)
    }
    return res.json()
  }

  const cutoff = Date.now() - params.days * 86400 * 1000
  let rows = readLocalRing().filter((r) => new Date(r.created_at).getTime() >= cutoff)
  if (params.eventType) rows = rows.filter((r) => r.event_type === params.eventType)
  if (params.search) {
    const q = params.search.toLowerCase()
    rows = rows.filter(
      (r) =>
        r.event_name.toLowerCase().includes(q) ||
        r.ip.toLowerCase().includes(q) ||
        r.username.toLowerCase().includes(q),
    )
  }
  return {
    total: rows.length,
    limit: params.limit || 80,
    offset: params.offset || 0,
    mask_ip: params.maskIp,
    events: rows.slice(params.offset || 0, (params.offset || 0) + (params.limit || 80)),
  }
}

export async function downloadAnalyticsCsv(days: number, maskIp: boolean): Promise<void> {
  if (getRuntimeMode() === 'server') {
    window.open(`${getApiBase()}/api/analytics/export.csv?days=${days}&mask_ip=${maskIp}`, '_blank')
    return
  }

  const edge = getEdgeAnalyticsUrl()
  const adminKey = getEdgeAnalyticsAdminKey()
  if (edge && adminKey) {
    const res = await fetch(`${edge}/api/analytics/export.csv?days=${days}&mask_ip=${maskIp}`, {
      headers: { 'X-Analytics-Admin-Key': adminKey },
    })
    if (!res.ok) throw new Error(`Export failed (${res.status})`)
    const blob = await res.blob()
    const u = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = u
    a.download = `studio-edge-analytics-${days}d.csv`
    a.click()
    URL.revokeObjectURL(u)
    return
  }

  // Export local preview ring as CSV
  const page = await fetchAnalyticsEvents({ days, maskIp, limit: 500 })
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const lines = [
    'id,created_at,event_type,event_name,path,username,session_id,ip,country,device_type',
    ...page.events.map((e) =>
      [e.id, e.created_at, e.event_type, e.event_name, e.path, e.username, e.session_id, e.ip, e.country, e.device_type]
        .map(esc)
        .join(','),
    ),
  ]
  const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })
  const u = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = u
  a.download = `studio-local-analytics-${days}d.csv`
  a.click()
  URL.revokeObjectURL(u)
}
