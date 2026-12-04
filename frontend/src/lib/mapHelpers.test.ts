import { describe, expect, it } from 'vitest'
import {
  deterministicJitter,
  isRecentlyUpdated,
  markerPositions,
  pickFocusTarget,
  urgencyToColor,
  type LatLon,
} from './mapHelpers'

describe('urgencyToColor', () => {
  it('maps urgency to the right colour', () => {
    expect(urgencyToColor('high')).toBe('#ef4444')
    expect(urgencyToColor('medium')).toBe('#f59e0b')
    expect(urgencyToColor('low')).toBe('#9ca3af')
    expect(urgencyToColor(null)).toBe('#9ca3af')
    expect(urgencyToColor(undefined)).toBe('#9ca3af')
  })
})

describe('isRecentlyUpdated', () => {
  const now = 1_000_000_000_000 // ms
  it('is true within 10s and false outside', () => {
    expect(isRecentlyUpdated(now / 1000, now)).toBe(true)
    expect(isRecentlyUpdated(now / 1000 - 5, now)).toBe(true)
    expect(isRecentlyUpdated(now / 1000 - 11, now)).toBe(false)
    expect(isRecentlyUpdated(undefined, now)).toBe(false)
  })
})

describe('deterministicJitter', () => {
  it('is deterministic for the same id', () => {
    expect(deterministicJitter('abc')).toEqual(deterministicJitter('abc'))
  })
  it('differs for different ids', () => {
    expect(deterministicJitter('abc')).not.toEqual(deterministicJitter('xyz'))
  })
  it('stays within a few metres (<1e-4 deg)', () => {
    const [dLat, dLon] = deterministicJitter('some-incident-id')
    expect(Math.abs(dLat)).toBeLessThan(1e-4)
    expect(Math.abs(dLon)).toBeLessThan(1e-4)
  })
})

describe('markerPositions', () => {
  it('leaves a lone marker exactly at its coordinates', () => {
    const pos = markerPositions([{ incident_id: 'a', lat: 12.9, lon: 77.6 }])
    expect(pos.a).toEqual([12.9, 77.6])
  })
  it('offsets markers that share a location, deterministically', () => {
    const input = [
      { incident_id: 'a', lat: 12.9, lon: 77.6 },
      { incident_id: 'b', lat: 12.9, lon: 77.6 },
    ]
    const pos = markerPositions(input)
    expect(pos.a).not.toEqual([12.9, 77.6])
    expect(pos.b).not.toEqual([12.9, 77.6])
    expect(pos.a).not.toEqual(pos.b)
    // Still within a few metres of the true point.
    expect(Math.abs(pos.a[0] - 12.9)).toBeLessThan(1e-4)
    // Stable across calls.
    expect(markerPositions(input).a).toEqual(pos.a)
  })
})

describe('pickFocusTarget', () => {
  const loc = (id: string, lat: number | null = 12.9, lon: number | null = 77.6): LatLon => ({
    incident_id: id,
    lat,
    lon,
  })

  it('returns null when auto-follow is off', () => {
    expect(pickFocusTarget([], [loc('a')], false)).toBeNull()
  })
  it('targets a brand-new located incident', () => {
    expect(pickFocusTarget([], [loc('a')], true)).toBe('a')
  })
  it('targets an incident whose coordinates were just backfilled', () => {
    const prev = [loc('a', null, null)]
    const next = [loc('a', 12.9, 77.6)]
    expect(pickFocusTarget(prev, next, true)).toBe('a')
  })
  it('ignores incidents that already had coordinates', () => {
    const prev = [loc('a')]
    const next = [loc('a')]
    expect(pickFocusTarget(prev, next, true)).toBeNull()
  })
  it('ignores a new incident that still has no coordinates', () => {
    expect(pickFocusTarget([], [loc('a', null, null)], true)).toBeNull()
  })
  it('picks the newest when several qualify', () => {
    expect(pickFocusTarget([], [loc('a'), loc('b')], true)).toBe('b')
  })
})
