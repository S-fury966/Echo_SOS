import { describe, expect, it } from 'vitest'
import {
  haversineMeters,
  shouldSendLocation,
  LOCATION_MIN_INTERVAL_MS,
  type SentPoint,
} from './locationTracker'

describe('haversineMeters', () => {
  it('is ~0 for the same point', () => {
    expect(haversineMeters({ lat: 12.9, lon: 77.5 }, { lat: 12.9, lon: 77.5 })).toBeCloseTo(0)
  })

  it('measures a known short distance (~111m per 0.001 deg latitude)', () => {
    const d = haversineMeters({ lat: 12.9, lon: 77.5 }, { lat: 12.901, lon: 77.5 })
    expect(d).toBeGreaterThan(100)
    expect(d).toBeLessThan(120)
  })
})

describe('shouldSendLocation', () => {
  const base: SentPoint = { lat: 12.9, lon: 77.5, sentAtMs: 10_000 }

  it('always sends the first point (no previous)', () => {
    expect(shouldSendLocation(null, { lat: 12.9, lon: 77.5 }, 10_000)).toBe(true)
  })

  it('does not send a near-identical point within the interval', () => {
    // ~0m moved, 1s elapsed -> below both thresholds.
    expect(shouldSendLocation(base, { lat: 12.9, lon: 77.5 }, 11_000)).toBe(false)
  })

  it('sends once at least 5s has elapsed, even if stationary', () => {
    expect(
      shouldSendLocation(base, { lat: 12.9, lon: 77.5 }, base.sentAtMs + LOCATION_MIN_INTERVAL_MS),
    ).toBe(true)
  })

  it('sends early when moved more than ~10m, before the interval', () => {
    // ~0.0002 deg lat ~= 22m, only 1s later.
    expect(shouldSendLocation(base, { lat: 12.9002, lon: 77.5 }, 11_000)).toBe(true)
  })

  it('does not send for a small (<10m) move within the interval', () => {
    // ~0.00005 deg lat ~= 5.5m, 2s later -> both thresholds not met.
    expect(shouldSendLocation(base, { lat: 12.90005, lon: 77.5 }, 12_000)).toBe(false)
  })
})
