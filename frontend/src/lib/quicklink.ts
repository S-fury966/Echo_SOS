// SOS deep-link helpers (native Android widget -> app).
//
// The home-screen widget opens the app with an ACTION_VIEW intent for the URI
// echosos://sos. Capacitor surfaces that URL on cold start (App.getLaunchUrl)
// and while running (the appUrlOpen listener). We translate it into an in-app
// navigation to /speak?quick=1, which the Speak page turns into a 3-2-1
// countdown before firing the normal alert flow.
//
// These helpers are pure (no Capacitor, no DOM) so they can be unit-tested.

export const SOS_SCHEME = 'echosos'
export const SOS_HOST = 'sos'
export const CONFIG_HOST = 'config'
export const CONFIG_SERVER_PARAM = 'server'
export const QUICK_PARAM = 'quick'
/** The route we navigate to when an SOS deep link arrives. */
export const QUICK_ROUTE = `/speak?${QUICK_PARAM}=1`

/** Parse an echosos:// deep link into its host + query. null if not ours. */
function parseEchoLink(
  url: string | null | undefined,
): { host: string; params: URLSearchParams } | null {
  if (!url) return null
  const raw = url.trim()
  try {
    const u = new URL(raw)
    if (u.protocol !== `${SOS_SCHEME}:`) return null
    let host = (u.hostname || '').toLowerCase()
    // Some URL parsers put the authority in pathname for custom schemes.
    if (!host) host = (u.pathname || '').replace(/\//g, '').toLowerCase()
    if (!host) return null
    return { host, params: u.searchParams }
  } catch {
    return null
  }
}

/** True when `url` is the widget's SOS deep link (echosos://sos). */
export function isSosDeepLink(url: string | null | undefined): boolean {
  return parseEchoLink(url)?.host === SOS_HOST
}

/** True when a query string carries quick=1. Accepts "?quick=1" or "quick=1". */
export function hasQuickFlag(search: string | null | undefined): boolean {
  if (!search) return false
  const s = search.startsWith('?') ? search.slice(1) : search
  try {
    return new URLSearchParams(s).get(QUICK_PARAM) === '1'
  } catch {
    return false
  }
}

/**
 * Return "pathname[?rest]" with the quick flag removed but every other query
 * param preserved. Used to rewrite the URL (history.replaceState) once a quick
 * link has been consumed, so a reload cannot resend the alert.
 */
export function stripQuickFlag(pathname: string, search: string | null | undefined): string {
  const s = !search ? '' : search.startsWith('?') ? search.slice(1) : search
  const params = new URLSearchParams(s)
  params.delete(QUICK_PARAM)
  const rest = params.toString()
  return rest ? `${pathname}?${rest}` : pathname
}

// --- "Connect phone" config deep link: echosos://config?server=<url> --------

/** True when `url` is a config deep link (echosos://config?server=...). */
export function isConfigDeepLink(url: string | null | undefined): boolean {
  const parsed = parseEchoLink(url)
  return parsed?.host === CONFIG_HOST
}

export interface ServerValidation {
  ok: boolean
  /** Normalized "https://host[:port]" when ok. */
  url?: string
  /** The hostname (for "Connected to <host>") when ok. */
  host?: string
  /** Why it was rejected when not ok. */
  reason?: string
}

/**
 * Validate a server address for the phone: it must be an https URL that is a
 * hostname only (no path, query or fragment). Rejects http and non-URLs.
 * Accepts e.g. https://random-words.trycloudflare.com (optionally trailing /).
 */
export function validateServerUrl(raw: string | null | undefined): ServerValidation {
  if (!raw || !raw.trim()) return { ok: false, reason: 'empty server address' }
  let u: URL
  try {
    u = new URL(raw.trim())
  } catch {
    return { ok: false, reason: 'not a valid URL' }
  }
  if (u.protocol !== 'https:') return { ok: false, reason: 'server must use https' }
  if (!u.hostname) return { ok: false, reason: 'missing host' }
  if (u.pathname && u.pathname !== '/') {
    return { ok: false, reason: 'server must be a hostname only (no path)' }
  }
  if (u.search || u.hash) {
    return { ok: false, reason: 'server must be a hostname only' }
  }
  return { ok: true, url: `https://${u.host}`, host: u.hostname }
}

/**
 * Extract and validate the `server` param from a config deep link. Returns the
 * same shape as validateServerUrl (ok + normalized url/host, or ok:false +
 * reason). Rejects links that are not echosos://config or carry no server.
 */
export function parseConfigServer(url: string | null | undefined): ServerValidation {
  const parsed = parseEchoLink(url)
  if (!parsed || parsed.host !== CONFIG_HOST) {
    return { ok: false, reason: 'not a config link' }
  }
  const server = parsed.params.get(CONFIG_SERVER_PARAM)
  if (!server) return { ok: false, reason: 'no server in link' }
  return validateServerUrl(server)
}

/** Build the config deep link encoding a public URL (used by the dashboard QR). */
export function buildConfigLink(publicUrl: string): string {
  return `${SOS_SCHEME}://${CONFIG_HOST}?${CONFIG_SERVER_PARAM}=${encodeURIComponent(publicUrl)}`
}

/**
 * A guard against the SAME SOS intent being delivered twice in quick
 * succession (e.g. both App.getLaunchUrl() and the appUrlOpen listener firing
 * for one cold-start widget tap). Returns a function that yields true at most
 * once per identical URL within `windowMs`; a genuinely later tap passes again.
 */
export function makeSosGate(windowMs = 2000): (url: string, now: number) => boolean {
  let last: { url: string; at: number } | null = null
  return (url: string, now: number): boolean => {
    if (last && last.url === url && now - last.at < windowMs) return false
    last = { url, at: now }
    return true
  }
}
