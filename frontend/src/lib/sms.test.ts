import { describe, expect, it } from 'vitest'
import {
  buildSmsMessage,
  clampInjured,
  makeCode,
  MAX_SMS_LEN,
  SMS_STANDARD_REGEX,
  type SmsType,
} from './sms'

describe('buildSmsMessage', () => {
  it('builds a standard message matching the parser regex', () => {
    const msg = buildSmsMessage({
      code: makeCode(),
      type: 'A',
      injured: 2,
      lat: 12.9063,
      lon: 77.5656,
    })
    expect(SMS_STANDARD_REGEX.test(msg)).toBe(true)
  })

  it('is at most 160 characters for every type and injured value', () => {
    const types: SmsType[] = ['A', 'F', 'M', 'P']
    for (const type of types) {
      for (let n = 0; n <= 9; n++) {
        const msg = buildSmsMessage({
          code: makeCode(6),
          type,
          injured: n,
          lat: -179.9999,
          lon: -89.9999,
        })
        expect(msg.length).toBeLessThanOrEqual(MAX_SMS_LEN)
      }
    }
  })

  it('always emits 4 decimal places and single spaces', () => {
    const msg = buildSmsMessage({ code: 'K3F9', type: 'F', injured: 0, lat: 1, lon: 2 })
    expect(msg).toBe('SOS K3F9 F 0 1.0000,2.0000')
    expect(SMS_STANDARD_REGEX.test(msg)).toBe(true)
  })

  it('appends free text when provided (no longer the standard shape)', () => {
    const msg = buildSmsMessage({
      code: 'K3F9',
      type: 'A',
      injured: 1,
      lat: 12.9,
      lon: 77.5,
      text: 'near market',
    })
    expect(msg).toBe('SOS K3F9 A 1 12.9000,77.5000 near market')
  })
})

describe('makeCode', () => {
  it('produces 4-6 uppercase alphanumeric characters', () => {
    for (const len of [4, 5, 6]) {
      const c = makeCode(len)
      expect(c).toMatch(/^[A-Z0-9]{4,6}$/)
      expect(c.length).toBe(len)
    }
  })
})

describe('clampInjured', () => {
  it('clamps to a single 0-9 digit', () => {
    expect(clampInjured(-1)).toBe(0)
    expect(clampInjured(4)).toBe(4)
    expect(clampInjured(12)).toBe(9)
  })
})
