import type { Incident, Urgency } from '../types'

export const URGENCY_RANK: Record<string, number> = {
  high: 0,
  medium: 1,
  low: 2,
  unknown: 3,
}

export function urgencyKey(i: Incident): string {
  return i.urgency ?? 'unknown'
}

/**
 * Format a response time (seconds) as "Xm Ys" for the "Arrived in …" label.
 * Negative/NaN inputs clamp to 0s.
 */
export function formatResponseTime(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '0s'
  const total = Math.floor(seconds)
  const m = Math.floor(total / 60)
  const s = total % 60
  return m > 0 ? `${m}m ${s}s` : `${s}s`
}

/** The "Mark arrived" button shows only until a responder has arrived. */
export function showArrivedButton(i: Incident): boolean {
  return !i.arrived_at
}

/** The "Arrived in …" label text, or null while no arrival is recorded. */
export function arrivedLabel(i: Incident): string | null {
  if (!i.arrived_at) return null
  return `Arrived in ${formatResponseTime(i.response_seconds)}`
}

/** Label for the resolve/reopen toggle button. */
export function resolveToggleLabel(i: Incident): string {
  return i.resolved ? 'Reopen' : 'Mark resolved'
}

/** How recent a live-location ping must be (ms) to count as "LIVE" now. */
export const LIVE_FRESH_MS = 15_000

/**
 * True when the incident has a live-location fix from within the last ~15s, so
 * the dashboard can flag a moving incident apart from a static one at a glance.
 */
export function isLiveTracking(i: Incident, nowMs: number): boolean {
  const live = i.live_location
  if (!live || !Number.isFinite(live.ts)) return false
  return nowMs - live.ts < LIVE_FRESH_MS
}

export function urgencyColor(u: Urgency | string | null | undefined): string {
  switch (u) {
    case 'high':
      return '#DC2626'
    case 'medium':
      return '#D97706'
    case 'low':
      return '#15803D'
    default:
      return '#64748B'
  }
}

export function urgencySoftBg(u: Urgency | string | null | undefined): string {
  switch (u) {
    case 'high':
      return '#FEF2F2'
    case 'medium':
      return '#FFFBEB'
    case 'low':
      return '#F0FDF4'
    default:
      return '#F1F5F9'
  }
}

export function urgencyLabel(u: Urgency | string | null | undefined): string {
  switch (u) {
    case 'high':
      return 'HIGH'
    case 'medium':
      return 'MEDIUM'
    case 'low':
      return 'LOW'
    default:
      return 'PENDING'
  }
}

/** Sort: urgency (high→unknown), then newest first by received_at. */
export function sortIncidents(list: Incident[]): Incident[] {
  return [...list].sort((a, b) => {
    const ua = URGENCY_RANK[urgencyKey(a)] ?? 3
    const ub = URGENCY_RANK[urgencyKey(b)] ?? 3
    if (ua !== ub) return ua - ub
    return b.received_at - a.received_at
  })
}

/** Sort: newest first by received_at. */
export function sortIncidentsNewest(list: Incident[]): Incident[] {
  return [...list].sort((a, b) => b.received_at - a.received_at)
}

const LANG_LABELS: Record<string, string> = { en: 'EN', hi: 'HI', kn: 'KN' }
const LANG_NAMES: Record<string, string> = {
  en: 'English',
  hi: 'Hindi',
  kn: 'Kannada',
}

export function langLabel(lang: string | null): string | null {
  if (!lang) return null
  return LANG_LABELS[lang.toLowerCase()] ?? lang.toUpperCase()
}

export function languageFullName(lang: string | null): string {
  if (!lang) return 'Undetected'
  return LANG_NAMES[lang.toLowerCase()] ?? lang.toUpperCase()
}

export function categoryLabel(category: string | null): string {
  if (!category) return 'Unclassified'
  return category
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

export function tierStatusLabel(tier: number): string {
  if (tier >= 2) return 'Details Extracted'
  if (tier === 1) return 'Message Received'
  return 'Alert Received'
}

/** Relative time like "12s ago" / "3m ago" from a unix-seconds timestamp. */
export function relativeTime(tsSeconds: number, nowMs: number): string {
  const diff = Math.max(0, nowMs - tsSeconds * 1000)
  const s = Math.floor(diff / 1000)
  if (s < 60) return `${s}s ago`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  const d = Math.floor(h / 24)
  return `${d}d ago`
}

/** Short local clock time (e.g. "14:03") from an ISO-8601 string. */
export function formatClockTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

export function formatExactTimestamp(tsSeconds: number): string {
  return new Date(tsSeconds * 1000).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

/**
 * Latency line from tier_times. Returns a human string describing when the
 * first alert landed and how long text / details took after it. Handles
 * missing t1/t2 gracefully.
 */
export function latencyLine(tt: Record<string, number>): string {
  const t0 = tt.t0
  if (t0 === undefined) return 'Timing pending'
  const parts = ['Alert at T0']
  if (tt.t1 !== undefined) parts.push(`Text +${(tt.t1 - t0).toFixed(1)}s`)
  if (tt.t2 !== undefined) parts.push(`Details +${(tt.t2 - t0).toFixed(1)}s`)
  return parts.join(' · ')
}

export function audioLine(i: Incident): string | null {
  if (i.audio_bytes == null) return null
  const kb = (i.audio_bytes / 1024).toFixed(0)
  return `Audio: ${kb} KB`
}

export function sttLine(i: Incident): string | null {
  if (i.stt_ms == null) return null
  const prov = i.stt_provider ? ` (${i.stt_provider})` : ''
  return `STT: ${i.stt_ms} ms${prov}`
}

/** Link to the location on openstreetmap.org (opens a pin at zoom 18). */
export function osmLink(lat: number, lon: number): string {
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=18/${lat}/${lon}`
}
