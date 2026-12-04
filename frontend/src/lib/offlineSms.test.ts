import { describe, expect, it } from 'vitest'
import {
  OFFLINE_SMS_INTERVAL_MS,
  buildOfflineSms,
  shouldSendOfflineSms,
} from './offlineSms'
import { SMS_STANDARD_REGEX } from './sms'

describe('buildOfflineSms', () => {
  it('returns null when there is no GPS fix', () => {
    expect(buildOfflineSms({ code: 'AB12C', type: 'A', injured: 0, coords: null })).toBeNull()
  })

  it('builds a standard-format SOS message from the latest fix', () => {
    const body = buildOfflineSms({
      code: 'AB12C',
      type: 'M',
      injured: 2,
      coords: { lat: 12.9063, lon: 77.5656 },
    })
    expect(body).toBe('SOS AB12C M 2 12.9063,77.5656')
    // Must still match the backend's strict standard-message parser.
    expect(SMS_STANDARD_REGEX.test(body as string)).toBe(true)
  })

  it('clamps the injured count into the 0-9 single digit the format allows', () => {
    const body = buildOfflineSms({
      code: 'XY34Z',
      type: 'F',
      injured: 42,
      coords: { lat: 1, lon: 2 },
    })
    expect(body).toBe('SOS XY34Z F 9 1.0000,2.0000')
  })
})

describe('shouldSendOfflineSms', () => {
  it('sends immediately when nothing has been sent yet (offline transition)', () => {
    expect(shouldSendOfflineSms(null, 1_000)).toBe(true)
  })

  it('does not send again before the 60s interval', () => {
    expect(shouldSendOfflineSms(1_000, 1_000 + 30_000)).toBe(false)
    expect(shouldSendOfflineSms(1_000, 1_000 + 59_999)).toBe(false)
  })

  it('sends again once the 60s interval has elapsed', () => {
    expect(shouldSendOfflineSms(1_000, 1_000 + OFFLINE_SMS_INTERVAL_MS)).toBe(true)
    expect(shouldSendOfflineSms(1_000, 1_000 + 120_000)).toBe(true)
  })

  it('honors a custom interval', () => {
    expect(shouldSendOfflineSms(0, 5_000, 10_000)).toBe(false)
    expect(shouldSendOfflineSms(0, 10_000, 10_000)).toBe(true)
  })
})
