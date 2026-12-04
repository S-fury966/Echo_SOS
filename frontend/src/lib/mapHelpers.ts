// Pure helpers for the incident map (unit-tested in mapHelpers.test.ts).

export const BENGALURU: [number, number] = [12.9716, 77.5946]

export interface LatLon {
  incident_id: string
  lat: number | null
  lon: number | null
  received_at?: number
}

/** Marker colour by urgency: red high, orange medium, grey low/unknown. */
export function urgencyToColor(u: string | null | undefined): string {
  switch (u) {
    case 'high':
      return '#ef4444'
    case 'medium':
      return '#f59e0b'
    default:
      return '#9ca3af'
  }
}

/** True if the incident was created/updated within the last 10 seconds. */
export function isRecentlyUpdated(receivedAtS: number | undefined, nowMs: number): boolean {
  if (receivedAtS == null) return false
  const ageS = nowMs / 1000 - receivedAtS
  return ageS >= 0 && ageS < 10
}

/**
 * Small deterministic offset (in degrees) derived from an incident_id, so that
 * markers sharing a location can be nudged a few metres apart and stay stable
 * across renders. Magnitude is ~4-7 m.
 */
export function deterministicJitter(id: string): [number, number] {
  // FNV-1a hash -> stable pseudo-random angle + radius.
  let h = 0x811c9dc5
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  const u = h >>> 0
  const angle = ((u % 360) * Math.PI) / 180
  const meters = 4 + ((u >>> 9) % 4) // 4..7 m, deterministic
  const degPerMeter = 1 / 111_320
  const dLat = meters * degPerMeter * Math.cos(angle)
  const dLon = meters * degPerMeter * Math.sin(angle)
  return [dLat, dLon]
}

/**
 * Resolve display positions for located incidents. Incidents that share almost
 * the same coordinates (same point to ~11 m) are offset deterministically so
 * every marker is visible; unique points are left exactly where they are.
 */
export function markerPositions(
  located: { incident_id: string; lat: number; lon: number }[],
): Record<string, [number, number]> {
  const key = (lat: number, lon: number) => `${lat.toFixed(4)},${lon.toFixed(4)}`
  const groups: Record<string, number> = {}
  for (const i of located) groups[key(i.lat, i.lon)] = (groups[key(i.lat, i.lon)] ?? 0) + 1

  const out: Record<string, [number, number]> = {}
  for (const i of located) {
    if (groups[key(i.lat, i.lon)] > 1) {
      const [dLat, dLon] = deterministicJitter(i.incident_id)
      out[i.incident_id] = [i.lat + dLat, i.lon + dLon]
    } else {
      out[i.incident_id] = [i.lat, i.lon]
    }
  }
  return out
}

/**
 * Decide which incident the map should fly to after a (non-snapshot) update,
 * or null for none. A target is an incident that just gained coordinates:
 * brand-new with coordinates, or one that previously had none and now does.
 * Only applies when auto-follow is on; when several qualify, the last in `next`
 * wins (newest).
 */
export function pickFocusTarget(
  prev: LatLon[],
  next: LatLon[],
  autoFollow: boolean,
): string | null {
  if (!autoFollow) return null
  const hadCoords = new Map<string, boolean>()
  for (const i of prev) hadCoords.set(i.incident_id, i.lat != null && i.lon != null)

  let target: string | null = null
  for (const i of next) {
    if (i.lat == null || i.lon == null) continue
    const existed = hadCoords.has(i.incident_id)
    const previouslyLocated = hadCoords.get(i.incident_id) === true
    if (!existed || !previouslyLocated) target = i.incident_id // newly located
  }
  return target
}
