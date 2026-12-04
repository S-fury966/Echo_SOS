import { describe, expect, it } from 'vitest'
import {
  buildTimelineEvents,
  computeIncidentStats,
  createLocalDemoIncidents,
  dedupeIncidents,
  filterAndSortIncidents,
  isDemoIncident,
  isMyIncident,
  mergeIncidentList,
  partitionIncidentsByOwnership,
  removeIncidentById,
} from './incidents'
import type { Incident, IncidentFiltersState } from '../types'

// Base filter state with a given status; status defaults to 'all' here so the
// existing non-status assertions see every incident.
function filters(overrides: Partial<IncidentFiltersState> = {}): IncidentFiltersState {
  return {
    search: '',
    urgency: 'all',
    category: 'all',
    language: 'all',
    status: 'all',
    sort: 'urgency',
    ...overrides,
  }
}

function sampleIncident(overrides: Partial<Incident> = {}): Incident {
  return {
    incident_id: 'inc-1',
    lat: 12.97,
    lon: 77.59,
    device_id: 'dev-1',
    created_at: 1000,
    received_at: 1001,
    seq: 1,
    tier: 1,
    channel: 'app',
    tier_times: { t0: 1000.5, t1: 1001 },
    text: 'Road accident near MG Road',
    language: 'en',
    incident_type: 'road_accident',
    injured_count: 1,
    urgency: 'medium',
    urgency_reason: 'medium: injuries reported',
    summary: 'Road accident, 1 injured',
    audio_bytes: null,
    stt_ms: null,
    stt_provider: null,
    audio_url: null,
    audio_mime: null,
    address: 'MG Road, Bengaluru',
    address_full: null,
    acked_at: null,
    ...overrides,
  }
}

describe('computeIncidentStats', () => {
  it('computes urgency and GPS counts from real incident array', () => {
    const list = createLocalDemoIncidents(2000)
    const stats = computeIncidentStats(list)
    expect(stats.total).toBe(4)
    expect(stats.high).toBe(2)
    expect(stats.medium).toBe(1)
    expect(stats.low).toBe(0)
    expect(stats.pending).toBe(1)
    expect(stats.active).toBe(4)
    expect(stats.located).toBe(4)
  })
})

describe('isDemoIncident', () => {
  it('flags demo-* and seed-* incidents while leaving live field IDs unflagged', () => {
    expect(isDemoIncident(sampleIncident({ incident_id: 'demo-fire-kn' }))).toBe(true)
    expect(isDemoIncident(sampleIncident({ device_id: 'seed-123' }))).toBe(true)
    expect(isDemoIncident(sampleIncident({ incident_id: 'ws-demo-42' }))).toBe(true)
    expect(isDemoIncident(sampleIncident({ incident_id: 'phone-9811', device_id: 'dev-9' }))).toBe(false)
  })
})

describe('mergeIncidentList & dedupeIncidents', () => {
  it('prevents duplicate incident_ids and never regresses tier/seq', () => {
    const t1 = sampleIncident({ incident_id: 'inc-a', tier: 1, seq: 1 })
    const t2 = sampleIncident({ incident_id: 'inc-a', tier: 2, seq: 2, urgency: 'high' })
    const stale = sampleIncident({ incident_id: 'inc-a', tier: 0, seq: 1, urgency: null })

    let list = mergeIncidentList([], t1)
    list = mergeIncidentList(list, t2)
    list = mergeIncidentList(list, stale)

    expect(list).toHaveLength(1)
    expect(list[0].tier).toBe(2)
    expect(list[0].urgency).toBe('high')

    expect(dedupeIncidents([t1, t2, stale])).toHaveLength(1)
  })
})

describe('filterAndSortIncidents', () => {
  const list = [
    sampleIncident({
      incident_id: 'a',
      urgency: 'low',
      incident_type: 'crime',
      language: 'en',
      received_at: 300,
      text: 'Theft near market',
    }),
    sampleIncident({
      incident_id: 'b',
      urgency: 'high',
      incident_type: 'fire',
      language: 'kn',
      received_at: 200,
      text: 'ಬೆಂಕಿ',
    }),
  ]

  it('filters by urgency, category, language, and search', () => {
    expect(
      filterAndSortIncidents(list, filters({ search: 'market' })).map((i) => i.incident_id),
    ).toEqual(['a'])

    expect(
      filterAndSortIncidents(
        list,
        filters({ urgency: 'high', category: 'fire', language: 'kn' }),
      ).map((i) => i.incident_id),
    ).toEqual(['b'])
  })

  it('sorts by urgency or newest first', () => {
    expect(
      filterAndSortIncidents(list, filters({ sort: 'urgency' })).map((i) => i.incident_id),
    ).toEqual(['b', 'a'])

    expect(
      filterAndSortIncidents(list, filters({ sort: 'newest' })).map((i) => i.incident_id),
    ).toEqual(['a', 'b'])
  })

  it('Active/Resolved/All status filter selects the right incidents', () => {
    const mixed = [
      sampleIncident({ incident_id: 'open-1', resolved: false }),
      sampleIncident({ incident_id: 'done-1', resolved: true }),
    ]
    expect(
      filterAndSortIncidents(mixed, filters({ status: 'active' })).map((i) => i.incident_id),
    ).toEqual(['open-1'])
    expect(
      filterAndSortIncidents(mixed, filters({ status: 'resolved' })).map((i) => i.incident_id),
    ).toEqual(['done-1'])
    expect(
      filterAndSortIncidents(mixed, filters({ status: 'all' })).map((i) => i.incident_id).sort(),
    ).toEqual(['done-1', 'open-1'])
  })

  it('sorts resolved incidents to the bottom regardless of urgency', () => {
    const mixed = [
      sampleIncident({ incident_id: 'resolved-high', urgency: 'high', resolved: true }),
      sampleIncident({ incident_id: 'active-low', urgency: 'low', resolved: false }),
    ]
    // Urgency sort would normally put the high-urgency one first, but resolved
    // sinks to the bottom.
    expect(
      filterAndSortIncidents(mixed, filters({ status: 'all', sort: 'urgency' })).map(
        (i) => i.incident_id,
      ),
    ).toEqual(['active-low', 'resolved-high'])
  })
})

describe('removeIncidentById (WebSocket incident_deleted handler)', () => {
  it('removes the matching incident and leaves the rest untouched', () => {
    const list = [
      sampleIncident({ incident_id: 'keep-1' }),
      sampleIncident({ incident_id: 'drop-1' }),
      sampleIncident({ incident_id: 'keep-2' }),
    ]
    expect(removeIncidentById(list, 'drop-1').map((i) => i.incident_id)).toEqual([
      'keep-1',
      'keep-2',
    ])
    // A no-op for an unknown id.
    expect(removeIncidentById(list, 'nope')).toHaveLength(3)
  })
})

describe('mergeIncidentList lifecycle patch', () => {
  it('applies a same-tier/seq update (arrived/resolved) in place', () => {
    const base = sampleIncident({ incident_id: 'inc-x', tier: 2, seq: 2 })
    const patched = sampleIncident({
      incident_id: 'inc-x',
      tier: 2,
      seq: 2,
      resolved: true,
      resolved_at: '2026-01-01T00:00:00Z',
      arrived_at: '2026-01-01T00:00:00Z',
      response_seconds: 42,
    })
    const next = mergeIncidentList([base], patched)
    expect(next).toHaveLength(1)
    expect(next[0].resolved).toBe(true)
    expect(next[0].response_seconds).toBe(42)
  })
})

describe('buildTimelineEvents', () => {
  it('builds timeline entries strictly from backend timestamps', () => {
    const events = buildTimelineEvents(
      sampleIncident({
        created_at: 100,
        tier_times: { t0: 101, t1: 102.5, t2: 103 },
      }),
    )
    expect(events.map((e) => e.id)).toEqual(['created', 't0', 't1', 't2'])
    expect(events[2].deltaSec).toBeCloseTo(1.5)
  })
})

describe('isMyIncident & partitionIncidentsByOwnership', () => {
  it('separates incidents reported by current device/account from others', () => {
    const mineByDevice = sampleIncident({
      incident_id: 'inc-dev',
      device_id: 'dev-me',
      caller_mobile: null,
    })
    const mineByAccount = sampleIncident({
      incident_id: 'inc-acct',
      device_id: 'phone-other',
      caller_mobile: '+919999999999',
    })
    const otherUserSameBrowser = sampleIncident({
      incident_id: 'inc-other-user',
      device_id: 'dev-me',
      caller_mobile: '+918888888888',
    })
    const demoOther = sampleIncident({
      incident_id: 'demo-fire-kn',
      device_id: 'seed-demo-fire-kn',
      caller_mobile: null,
    })

    const identity = { deviceId: 'dev-me', mobileNumber: '+919999999999' }
    expect(isMyIncident(mineByDevice, identity)).toBe(true)
    expect(isMyIncident(mineByAccount, identity)).toBe(true)
    expect(isMyIncident(otherUserSameBrowser, identity)).toBe(false)
    expect(isMyIncident(demoOther, identity)).toBe(false)

    const { mine, others } = partitionIncidentsByOwnership(
      [mineByDevice, mineByAccount, otherUserSameBrowser, demoOther],
      identity,
    )
    expect(mine.map((i) => i.incident_id)).toEqual(['inc-dev', 'inc-acct'])
    expect(others.map((i) => i.incident_id)).toEqual(['inc-other-user', 'demo-fire-kn'])
  })

  it('falls back to device_id when not logged in', () => {
    const mineAnon = sampleIncident({ incident_id: 'inc-1', device_id: 'dev-me' })
    const otherAnon = sampleIncident({ incident_id: 'inc-2', device_id: 'dev-2' })

    const { mine, others } = partitionIncidentsByOwnership([mineAnon, otherAnon], {
      deviceId: 'dev-me',
      mobileNumber: null,
    })
    expect(mine.map((i) => i.incident_id)).toEqual(['inc-1'])
    expect(others.map((i) => i.incident_id)).toEqual(['inc-2'])
  })
})
