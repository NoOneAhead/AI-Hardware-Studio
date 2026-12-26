/**
 * Dual-mode runtime detector:
 * - 'server': Connected to a live FastAPI compute backend (local 127.0.0.1:8780 or self-hosted URL)
 * - 'browser': Running on static edge hosting (e.g. GitHub Pages) with in-browser demos + direct LLM API
 */

export type RuntimeMode = 'server' | 'browser'

const BACKEND_URL_KEY = 'studio_compute_backend_url'

let detectedMode: RuntimeMode = 'browser'
let activeApiBase = ''
let detectionPromise: Promise<RuntimeMode> | null = null

export function getSavedBackendUrl(): string {
  return (localStorage.getItem(BACKEND_URL_KEY) || '').trim().replace(/\/+$/, '')
}

export function setSavedBackendUrl(url: string): void {
  const clean = url.trim().replace(/\/+$/, '')
  if (clean) localStorage.setItem(BACKEND_URL_KEY, clean)
  else localStorage.removeItem(BACKEND_URL_KEY)
  detectionPromise = null
}

export function getRuntimeMode(): RuntimeMode {
  return detectedMode
}

export function getApiBase(): string {
  return activeApiBase
}

export function baseAsset(rel: string): string {
  const base = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '')
  const clean = rel.replace(/^\/+/, '')
  return `${base}/${clean}`
}

async function pingBackend(base: string): Promise<boolean> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), 2200)
  try {
    const res = await fetch(`${base}/api/ping`, {
      method: 'GET',
      credentials: 'include',
      signal: controller.signal,
    })
    if (!res.ok) return false
    const data = await res.json()
    return data && data.status === 'ok'
  } catch {
    return false
  } finally {
    window.clearTimeout(timer)
  }
}

export async function testBackendUrl(url: string): Promise<boolean> {
  return pingBackend(url.trim().replace(/\/+$/, ''))
}

export async function detectRuntimeMode(force = false): Promise<RuntimeMode> {
  if (detectionPromise && !force) return detectionPromise
  detectionPromise = (async () => {
    const saved = getSavedBackendUrl()
    if (saved) {
      if (await pingBackend(saved)) {
        detectedMode = 'server'
        activeApiBase = saved
        return 'server'
      }
    }
    // Try same-origin FastAPI backend (localhost:8780 or Vite proxy)
    if (await pingBackend('')) {
      detectedMode = 'server'
      activeApiBase = ''
      return 'server'
    }
    detectedMode = 'browser'
    activeApiBase = ''
    return 'browser'
  })()
  return detectionPromise
}
