// Mirrors the backend Incident model (backend/app/models.py).

export type Urgency = 'low' | 'medium' | 'high'

export interface LocationPoint {
  lat: number
  lon: number
  accuracy?: number | null
  ts: number // client timestamp (ms since epoch)
}

export interface Incident {
  incident_id: string
  lat: number | null
  lon: number | null
  device_id: string
  created_at: number
  received_at: number
  seq: number
  tier: number
  channel: string // "app" | "sms"
  tier_times: Record<string, number> // "t0" | "t1" | "t2" -> unix seconds
  text: string | null
  language: string | null
  incident_type: string | null
  injured_count: number | null
  urgency: Urgency | null
  urgency_reason: string | null
  summary: string | null
  audio_bytes: number | null
  stt_ms: number | null
  stt_provider: string | null
  audio_url: string | null
  audio_mime: string | null
  address: string | null
  address_full: string | null
  acked_at: string | null
  caller_name?: string | null
  caller_mobile?: string | null
  emergency_contact?: string | null
  // Incident lifecycle (operator-driven). Optional so existing fixtures/demo
  // data without these fields still satisfy the type.
  arrived_at?: string | null
  resolved?: boolean
  resolved_at?: string | null
  response_seconds?: number | null
  // Live location tracking.
  live_location?: LocationPoint | null
  location_history?: LocationPoint[]
}

export type WsMessage =
  | { type: 'snapshot'; incidents: Incident[] }
  | { type: 'incident_update'; incident: Incident }
  | { type: 'incident_deleted'; incident_id: string }
  | { type: 'incident_location'; id: string; lat: number; lon: number; ts: number }
  | { type: 'pong' }

export type WsConnectionStatus = 'connected' | 'connecting' | 'reconnecting' | 'offline'

export type ApiConnectionStatus = 'reachable' | 'checking' | 'offline'

// Kept for compatibility with existing imports.
export type ConnectionStatus = WsConnectionStatus

export type SortMode = 'urgency' | 'newest'

export type OwnershipTab = 'mine' | 'others'

export type StatusFilter = 'all' | 'active' | 'resolved'

export interface IncidentFiltersState {
  search: string
  urgency: string // 'all' | 'high' | 'medium' | 'low' | 'unknown'
  category: string // 'all' | 'unclassified' | backend incident_type
  language: string // 'all' | 'en' | 'hi' | 'kn' | ...
  status: StatusFilter // 'active' (default) | 'resolved' | 'all'
  sort: SortMode
}
