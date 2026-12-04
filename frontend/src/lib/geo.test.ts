import { describe, expect, it } from 'vitest'
import { withCoords } from './geo'

describe('withCoords', () => {
  const base = { incident_id: 'x', seq: 1 }

  it('adds lat/lon when a fix is present', () => {
    expect(withCoords(base, { lat: 12.9352, lon: 77.6245 })).toEqual({
      incident_id: 'x',
      seq: 1,
      lat: 12.9352,
      lon: 77.6245,
    })
  })

  it('leaves the payload untouched when there is no fix', () => {
    expect(withCoords(base, null)).toEqual({ incident_id: 'x', seq: 1 })
    expect(withCoords(base, undefined)).toEqual({ incident_id: 'x', seq: 1 })
    expect('lat' in withCoords(base, null)).toBe(false)
  })

  it('does not mutate the base object', () => {
    const copy = { ...base }
    withCoords(base, { lat: 1, lon: 2 })
    expect(base).toEqual(copy)
  })
})
