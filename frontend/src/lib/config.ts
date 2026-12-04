/**
 * Environment-driven API & WebSocket endpoints.
 *
 * Resolution order for the API base URL:
 *   1. a runtime "Server address" saved in localStorage (native app override);
 *   2. VITE_API_BASE baked in at build time (empty in the web build);
 *   3. VITE_API_BASE_URL (legacy build-time var, kept for compatibility);
 *   4. "" — relative paths, so the Vite dev proxy / same-origin hosting routes.
 *
 * The web build leaves 1 and 2 empty, so web behaviour is unchanged. The native
 * Android app has no Vite proxy, so it needs an absolute base — set once at
 * build time (VITE_API_BASE) and/or overridden at runtime from the in-app
 * "Server settings" screen (the tunnel URL changes on every restart).
 */

const SERVER_URL_KEY = 'echosos_server_url'

/** The runtime "Server address" override, or "" if none/unavailable. */
export function getServerOverride(): string {
  try {
    return (localStorage.getItem(SERVER_URL_KEY) ?? '').trim()
  } catch {
    return '' // no localStorage (SSR/tests) — fall back to the build-time base
  }
}

/** Save (or clear, when empty) the runtime "Server address" override. */
export function setServerOverride(url: string): void {
  try {
    const v = url.trim().replace(/\/+$/, '')
    if (v) localStorage.setItem(SERVER_URL_KEY, v)
    else localStorage.removeItem(SERVER_URL_KEY)
  } catch {
    /* ignore — nothing to persist to */
  }
}

export function apiBaseUrl(): string {
  const override = getServerOverride()
  if (override) return override.replace(/\/+$/, '')

  const build = (
    import.meta.env.VITE_API_BASE ?? import.meta.env.VITE_API_BASE_URL
  )?.trim()
  if (!build) return ''
  return build.replace(/\/+$/, '')
}

export function apiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`
  return `${apiBaseUrl()}${normalized}`
}

export function dashboardWsUrl(): string {
  const configured = import.meta.env.VITE_WS_URL?.trim()
  if (configured) return configured

  const base = apiBaseUrl()
  if (base) {
    try {
      const url = new URL(base)
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
      url.pathname = '/ws/dashboard'
      url.search = ''
      url.hash = ''
      return url.toString()
    } catch {
      // Fall through to window.location if the base is relative.
    }
  }

  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${proto}//${window.location.host}/ws/dashboard`
}
