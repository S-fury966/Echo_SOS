import { describe, expect, it } from 'vitest'
import {
  arrivedLabel,
  formatResponseTime,
  resolveToggleLabel,
  showArrivedButton,
} from './format'
import type { Incident } from '../types'

function incident(overrides: Partial<Incident> = {}): Incident {
  return {
    incident_id: 'inc-1',
    lat: 12.97,
    lon: 77.59,
    device_id: 'dev-1',
    created_at: 1000,
    received_at: 1001,
    seq: 1,
    tier: 2,
    channel: 'app',
    tier_times: { t0: 1000.5 },
    text: null,
    language: null,
    incident_type: null,
    injured_count: null,
    urgency: null,
    urgency_reason: null,
    summary: null,
    audio_bytes: null,
    stt_ms: null,
    stt_provider: null,
    audio_url: null,
    audio_mime: null,
    address: null,
    address_full: null,
    acked_at: null,
    ...overrides,
  }
}

describe('formatResponseTime', () => {
  it('formats minutes and seconds', () => {
    expect(formatResponseTime(125)).toBe('2m 5s')
    expect(formatResponseTime(60)).toBe('1m 0s')
    expect(formatResponseTime(45)).toBe('45s')
  })

  it('clamps invalid or negative input to 0s', () => {
    expect(formatResponseTime(null)).toBe('0s')
    expect(formatResponseTime(undefined)).toBe('0s')
    expect(formatResponseTime(-5)).toBe('0s')
    expect(formatResponseTime(NaN)).toBe('0s')
  })
})

describe('arrived button visibility', () => {
  it('shows the Mark arrived button only before arrival', () => {
    expect(showArrivedButton(incident())).toBe(true)
    expect(showArrivedButton(incident({ arrived_at: '2026-01-01T00:00:00Z' }))).toBe(false)
  })

  it('shows the "Arrived in Xm Ys" label once arrived', () => {
    expect(arrivedLabel(incident())).toBeNull()
    expect(
      arrivedLabel(incident({ arrived_at: '2026-01-01T00:00:00Z', response_seconds: 95 })),
    ).toBe('Arrived in 1m 35s')
  })
})

describe('resolve toggle label', () => {
  it('reflects the resolved state', () => {
    expect(resolveToggleLabel(incident({ resolved: false }))).toBe('Mark resolved')
    expect(resolveToggleLabel(incident({ resolved: true }))).toBe('Reopen')
  })
})
