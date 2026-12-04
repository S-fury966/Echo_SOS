// Small geolocation helpers for the Speak page, kept pure so they can be
// unit-tested without a browser.

export interface LatLon {
  lat: number
  lon: number
}

/**
 * Stamp the latest known coordinates onto a request payload, if we have any.
 * Never adds null/undefined lat/lon, so a request sent before a GPS fix simply
 * goes out without coordinates (Tier 0 is never delayed for location).
 */
export function withCoords<T extends Record<string, unknown>>(
  base: T,
  coords: LatLon | null | undefined,
): T {
  if (!coords) return base
  return { ...base, lat: coords.lat, lon: coords.lon }
}
