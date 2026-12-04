/**
 * Mock "help arriving" ETA for the Speak page (sender side).
 *
 * This is an ESTIMATE, not live tracking. The total ETA is derived
 * deterministically from the incident id (so the same incident always shows
 * the same total, with no Math.random), and the remaining time is always
 * recomputed from the real acked_at timestamp — never a client-side countdown
 * that resets on reload.
 */

export type EtaUrgency = 'low' | 'medium' | 'high'

/** Inclusive [min, max] total-ETA ranges (minutes) per urgency. */
const ETA_RANGES: Record<EtaUrgency, [number, number]> = {
  high: [5, 9],
  medium: [8, 14],
  low: [12, 20],
}

// Stage thresholds as a fraction of the total ETA still remaining.
const NEARBY_FRACTION = 0.2 // last ~20% -> "nearby"
const ONWAY_FRACTION = 0.6 // 20%-60% remaining -> "on the way"

/**
 * djb2 string hash -> unsigned 32-bit int. Deterministic and dependency-free;
 * used so an incident's ETA is stable across renders and reloads.
 */
function hashString(s: string): number {
  let h = 5381
  for (let i = 0; i < s.length; i++) {
    h = (h * 33 + s.charCodeAt(i)) >>> 0
  }
  return h >>> 0
}

/**
 * Deterministic total ETA in whole minutes for an incident, mapped into the
 * urgency range. The same incidentId + urgency always yields the same value.
 */
export function totalEtaMinutes(incidentId: string, urgency: EtaUrgency): number {
  const [min, max] = ETA_RANGES[urgency] ?? ETA_RANGES.medium
  const span = max - min + 1
  return min + (hashString(incidentId) % span)
}

/**
 * Minutes remaining, derived from the real acknowledgement time:
 *   max(0, totalMinutes - elapsedMinutesSince(ackedAt))
 * Returns a float; callers round for display. If ackedAt is unparseable, treats
 * elapsed as 0 (returns the full total) rather than going negative.
 */
export function remainingMinutes(totalMinutes: number, ackedAt: string, now: Date): number {
  const ackedMs = Date.parse(ackedAt)
  if (Number.isNaN(ackedMs)) return Math.max(0, totalMinutes)
  const elapsedMin = (now.getTime() - ackedMs) / 60000
  return Math.max(0, totalMinutes - elapsedMin)
}

/**
 * Progress-bar fill as a fraction in [0, 1]: 1 = just acknowledged (full),
 * 0 = arrived. Clamped, and safe against a non-positive total.
 */
export function etaProgress(totalMinutes: number, remainingMinutes: number): number {
  if (totalMinutes <= 0) return 0
  return Math.min(1, Math.max(0, remainingMinutes / totalMinutes))
}

/**
 * Short stage subtitle that advances with progress. Exactly four stages:
 *   "Responder dispatched"   — just started (> 60% remaining)
 *   "Responder is on the way" — mid (20%-60% remaining)
 *   "Responder is nearby"    — last ~20% remaining
 *   "Should be arriving now" — at 0
 */
export function etaStageLabel(remainingMinutes: number, totalMinutes: number): string {
  if (remainingMinutes <= 0) return 'Should be arriving now'
  const fraction = totalMinutes > 0 ? remainingMinutes / totalMinutes : 0
  if (fraction <= NEARBY_FRACTION) return 'Responder is nearby'
  if (fraction <= ONWAY_FRACTION) return 'Responder is on the way'
  return 'Responder dispatched'
}
