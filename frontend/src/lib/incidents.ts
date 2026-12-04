import type { Incident, IncidentFiltersState } from '../types'
import { sortIncidents, sortIncidentsNewest, urgencyKey } from './format'

export interface IncidentStats {
  total: number
  high: number
  medium: number
  low: number
  pending: number
  active: number
  located: number
}

export interface TimelineEvent {
  id: string
  label: string
  detail: string
  timestampSec: number
  deltaSec?: number
  status: 'done'
}

export interface OwnershipIdentity {
  deviceId?: string | null
  mobileNumber?: string | null
}

/**
 * Determine whether an incident was reported by the current user/device.
 * When both caller_mobile and signed-in mobileNumber are present, mobileNumber
 * is authoritative (works across devices and distinguishes accounts sharing a browser).
 * Otherwise falls back to matching the browser's persistent device_id.
 */
export function isMyIncident(incident: Incident, identity: OwnershipIdentity): boolean {
  const myMobile = identity.mobileNumber?.trim()
  const incMobile = incident.caller_mobile?.trim()
  if (myMobile && incMobile) {
    return incMobile === myMobile
  }
  const myDevice = identity.deviceId?.trim()
  if (myDevice && incident.device_id === myDevice) {
    return true
  }
  return false
}

export function partitionIncidentsByOwnership(
  incidents: Incident[],
  identity: OwnershipIdentity,
): { mine: Incident[]; others: Incident[] } {
  const mine: Incident[] = []
  const others: Incident[] = []
  for (const inc of incidents) {
    if (isMyIncident(inc, identity)) {
      mine.push(inc)
    } else {
      others.push(inc)
    }
  }
  return { mine, others }
}

/**
 * True when an incident was created by the repository's demo seed/test scripts
 * (`scripts/seed_demo.py` or `scripts/ws_test.py`) so operators can tell demo
 * data apart from live field reports.
 */
export function isDemoIncident(incident: Incident): boolean {
  return (
    incident.incident_id.startsWith('demo-') ||
    incident.incident_id.startsWith('ws-demo-') ||
    incident.device_id.startsWith('seed-')
  )
}

export function computeIncidentStats(incidents: Incident[]): IncidentStats {
  let high = 0
  let medium = 0
  let low = 0
  let pending = 0
  let located = 0

  for (const inc of incidents) {
    if (inc.urgency === 'high') high += 1
    else if (inc.urgency === 'medium') medium += 1
    else if (inc.urgency === 'low') low += 1
    else pending += 1

    if (inc.lat != null && inc.lon != null) located += 1
  }

  return {
    total: incidents.length,
    high,
    medium,
    low,
    pending,
    active: incidents.length,
    located,
  }
}

/**
 * Deduplicate and merge an incoming incident into the list.
 * Never regresses an existing incident to a lower tier or a lower seq,
 * and allows address enrichment updates at the same tier/seq.
 */
export function mergeIncidentList(list: Incident[], incoming: Incident): Incident[] {
  const idx = list.findIndex((i) => i.incident_id === incoming.incident_id)
  if (idx === -1) return [incoming, ...list]

  const current = list[idx]
  if (incoming.tier < current.tier || incoming.seq < current.seq) {
    return list
  }
  const next = [...list]
  next[idx] = incoming
  return next
}

/** Remove an incident by id (used by the WebSocket incident_deleted handler). */
export function removeIncidentById(list: Incident[], id: string): Incident[] {
  return list.filter((i) => i.incident_id !== id)
}

/** Merge a full snapshot cleanly while deduplicating by incident_id. */
export function dedupeIncidents(incidents: Incident[]): Incident[] {
  const byId = new Map<string, Incident>()
  for (const item of incidents) {
    const existing = byId.get(item.incident_id)
    if (!existing) {
      byId.set(item.incident_id, item)
    } else if (item.tier >= existing.tier && item.seq >= existing.seq) {
      byId.set(item.incident_id, item)
    }
  }
  return Array.from(byId.values())
}

export function filterAndSortIncidents(
  incidents: Incident[],
  filters: IncidentFiltersState,
): Incident[] {
  const q = filters.search.trim().toLowerCase()

  const filtered = incidents.filter((inc) => {
    if (filters.status === 'active' && inc.resolved) return false
    if (filters.status === 'resolved' && !inc.resolved) return false

    if (filters.urgency !== 'all') {
      if (urgencyKey(inc) !== filters.urgency) return false
    }

    if (filters.category !== 'all') {
      const cat = inc.incident_type ?? 'unclassified'
      if (cat !== filters.category) return false
    }

    if (filters.language !== 'all') {
      if ((inc.language ?? '').toLowerCase() !== filters.language.toLowerCase()) {
        return false
      }
    }

    if (q) {
      const haystack = [
        inc.incident_id,
        inc.summary,
        inc.text,
        inc.incident_type,
        inc.address,
        inc.address_full,
        inc.urgency_reason,
        inc.device_id,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      if (!haystack.includes(q)) return false
    }

    return true
  })

  const sorted =
    filters.sort === 'newest' ? sortIncidentsNewest(filtered) : sortIncidents(filtered)

  // Resolved incidents always sink to the bottom, regardless of urgency or
  // recency, so the live queue stays focused on what still needs action.
  const active = sorted.filter((i) => !i.resolved)
  const resolved = sorted.filter((i) => i.resolved)
  return [...active, ...resolved]
}

/** Build timeline strictly from real backend timestamps without fabricating events. */
export function buildTimelineEvents(incident: Incident): TimelineEvent[] {
  const events: TimelineEvent[] = []
  const tt = incident.tier_times ?? {}
  const t0 = tt.t0

  if (incident.created_at) {
    events.push({
      id: 'created',
      label: 'Alert triggered on device',
      detail: `Device ${incident.device_id} (${incident.channel.toUpperCase()})`,
      timestampSec: incident.created_at,
      status: 'done',
    })
  }

  if (t0 !== undefined) {
    events.push({
      id: 't0',
      label: 'Tier 0 — Instant alert received',
      detail: 'Backend created/updated incident record',
      timestampSec: t0,
      status: 'done',
    })
  }

  if (tt.t1 !== undefined) {
    events.push({
      id: 't1',
      label: 'Tier 1 — Emergency message received',
      detail: incident.language
        ? `Transcript/message stored (${incident.language.toUpperCase()})`
        : 'Transcript/message stored',
      timestampSec: tt.t1,
      deltaSec: t0 !== undefined ? Math.max(0, tt.t1 - t0) : undefined,
      status: 'done',
    })
  }

  if (tt.t2 !== undefined) {
    events.push({
      id: 't2',
      label: 'Tier 2 — Classification & details extracted',
      detail: incident.summary ?? 'Rule-based emergency extraction complete',
      timestampSec: tt.t2,
      deltaSec: t0 !== undefined ? Math.max(0, tt.t2 - t0) : undefined,
      status: 'done',
    })
  }

  return events
}

/**
 * Mirrors scripts/seed_demo.py for explicit offline preview mode only.
 * Never shown as live backend data.
 */
export function createLocalDemoIncidents(nowSec = Date.now() / 1000): Incident[] {
  return [
    {
      incident_id: 'demo-fire-kn',
      lat: 12.9611,
      lon: 77.6387,
      device_id: 'seed-demo-fire-kn',
      created_at: nowSec - 45,
      received_at: nowSec - 43,
      seq: 2,
      tier: 2,
      channel: 'app',
      tier_times: { t0: nowSec - 45, t1: nowSec - 44.2, t2: nowSec - 43.9 },
      text: 'ಕಟ್ಟಡದಲ್ಲಿ ಬೆಂಕಿ ಹೊತ್ತಿಕೊಂಡಿದೆ ಇಬ್ಬರು ವ್ಯಕ್ತಿಗಳಿಗೆ ಗಾಯಗಳಾಗಿವೆ',
      language: 'kn',
      incident_type: 'fire',
      injured_count: 2,
      urgency: 'high',
      urgency_reason: "high: matched 'ಬೆಂಕಿ'",
      summary: 'Fire, 2 injured, urgency HIGH',
      audio_bytes: null,
      stt_ms: null,
      stt_provider: null,
      audio_url: null,
      audio_mime: null,
      address: 'HAL Old Airport Rd, Bengaluru',
      address_full: null,
      acked_at: null,
    },
    {
      incident_id: 'demo-accident-hi',
      lat: 12.9345,
      lon: 77.6101,
      device_id: 'seed-demo-accident-hi',
      created_at: nowSec - 130,
      received_at: nowSec - 128,
      seq: 2,
      tier: 2,
      channel: 'app',
      tier_times: { t0: nowSec - 130, t1: nowSec - 129, t2: nowSec - 128.4 },
      text: 'सड़क दुर्घटना हुई है दो लोग घायल हैं एक एम्बुलेंस भेजो',
      language: 'hi',
      incident_type: 'road_accident',
      injured_count: 2,
      urgency: 'medium',
      urgency_reason: 'medium: injuries reported, no critical words',
      summary: 'Road accident, 2 injured, urgency MEDIUM',
      audio_bytes: null,
      stt_ms: null,
      stt_provider: null,
      audio_url: null,
      audio_mime: null,
      address: 'Koramangala, Bengaluru',
      address_full: null,
      acked_at: null,
    },
    {
      incident_id: 'demo-medical-en',
      lat: 12.9782,
      lon: 77.6408,
      device_id: 'seed-demo-medical-en',
      created_at: nowSec - 210,
      received_at: nowSec - 208,
      seq: 2,
      tier: 2,
      channel: 'app',
      tier_times: { t0: nowSec - 210, t1: nowSec - 209.2, t2: nowSec - 208.7 },
      text: 'My father had a heart attack and is unconscious, please send help',
      language: 'en',
      incident_type: 'medical',
      injured_count: null,
      urgency: 'high',
      urgency_reason: "high: matched 'unconscious'",
      summary: 'Medical emergency, urgency HIGH',
      audio_bytes: null,
      stt_ms: null,
      stt_provider: null,
      audio_url: null,
      audio_mime: null,
      address: 'Indiranagar, Bengaluru',
      address_full: null,
      acked_at: null,
    },
    {
      incident_id: 'demo-alert-only',
      lat: 12.9898,
      lon: 77.5731,
      device_id: 'seed-demo-alert-only',
      created_at: nowSec - 18,
      received_at: nowSec - 17,
      seq: 1,
      tier: 0,
      channel: 'app',
      tier_times: { t0: nowSec - 17 },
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
    },
  ]
}
