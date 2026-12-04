/**
 * Pure helpers for the Speak page's live-location push throttle, kept
 * dependency-free and unit-testable (same pattern as eta.ts / lifecycle helpers).
 *
 * Policy: once an alert is active, push a location update when EITHER at least
 * 5s has passed since the last push OR the phone has moved more than ~10m,
 * whichever comes first — so a fast-moving (e.g. kidnapping) incident updates
 * promptly without flooding a stationary one.
 */

export interface LatLon {
  lat: number
  lon: number
}

export interface SentPoint extends LatLon {
  sentAtMs: number
}

export const LOCATION_MIN_INTERVAL_MS = 5000
export const LOCATION_MIN_DISTANCE_M = 10

/** Great-circle distance between two lat/lon points, in metres (haversine). */
export function haversineMeters(a: LatLon, b: LatLon): number {
  const R = 6_371_000 // Earth radius, metres
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLon = toRad(b.lon - a.lon)
  const lat1 = toRad(a.lat)
  const lat2 = toRad(b.lat)
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)))
}

/**
 * Should a new location be pushed now? True when there is no previous push, or
 * at least LOCATION_MIN_INTERVAL_MS has elapsed, or the position has moved more
 * than LOCATION_MIN_DISTANCE_M since the last push.
 */
export function shouldSendLocation(
  last: SentPoint | null,
  next: LatLon,
  nowMs: number,
): boolean {
  if (!last) return true
  if (nowMs - last.sentAtMs >= LOCATION_MIN_INTERVAL_MS) return true
  if (haversineMeters(last, next) > LOCATION_MIN_DISTANCE_M) return true
  return false
}
