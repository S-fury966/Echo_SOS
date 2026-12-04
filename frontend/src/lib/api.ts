import type { Incident } from '../types'
import { apiUrl } from './config'

export class ApiError extends Error {
  status: number | null

  constructor(message: string, status: number | null = null) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

async function requestJson<T>(path: string, timeoutMs = 6000): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(apiUrl(path), {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    })
    if (!res.ok) {
      throw new ApiError(`Backend returned HTTP ${res.status} for ${path}`, res.status)
    }
    return (await res.json()) as T
  } catch (err) {
    if (err instanceof ApiError) throw err
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiError(`Request timed out for ${path}`)
    }
    throw new ApiError(
      err instanceof Error ? err.message : `Network error reaching ${path}`,
    )
  } finally {
    clearTimeout(timer)
  }
}

export interface HealthResponse {
  status: string
}

/** Check backend liveness via GET /health (the FastAPI route in main.py). */
export async function checkBackendHealth(): Promise<HealthResponse> {
  return requestJson<HealthResponse>('/health')
}

export interface ServerInfo {
  public_url: string | null
}

/** The current public (tunnel) URL for the "Connect phone" flow, or null. */
export async function fetchServerInfo(): Promise<ServerInfo> {
  return requestJson<ServerInfo>('/api/server-info', 4000)
}

/** Fetch all incidents newest-first via GET /api/incidents. */
export async function fetchIncidents(): Promise<Incident[]> {
  return requestJson<Incident[]>('/api/incidents')
}

export interface AckStatus {
  acked: boolean
  acked_at: string | null
  category: string | null
  flags: string[]
}

/** Minimal public ack status for a sender to poll. Throws ApiError (404 while
 * the incident is not yet on the server, e.g. a still-queued alert). */
export async function fetchIncidentStatus(id: string): Promise<AckStatus> {
  return requestJson<AckStatus>(`/api/incidents/${encodeURIComponent(id)}/status`, 5000)
}

/** Responder acknowledgement (POST /api/incidents/{id}/ack). */
export async function ackIncident(id: string): Promise<AckStatus & { acked: true }> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5000)
  try {
    const res = await fetch(apiUrl(`/api/incidents/${encodeURIComponent(id)}/ack`), {
      method: 'POST',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    })
    if (!res.ok) {
      throw new ApiError(`Ack failed: HTTP ${res.status}`, res.status)
    }
    return (await res.json()) as AckStatus & { acked: true }
  } finally {
    clearTimeout(timer)
  }
}

/** Delete an incident (DELETE /api/incidents/{id}). Resolves on 204. */
export async function deleteIncident(id: string): Promise<void> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5000)
  try {
    const res = await fetch(apiUrl(`/api/incidents/${encodeURIComponent(id)}`), {
      method: 'DELETE',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    })
    if (!res.ok) {
      throw new ApiError(`Delete failed: HTTP ${res.status}`, res.status)
    }
  } finally {
    clearTimeout(timer)
  }
}

/** POST an incident lifecycle action that returns the updated incident. */
async function postIncidentAction(id: string, action: string): Promise<Incident> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5000)
  try {
    const res = await fetch(
      apiUrl(`/api/incidents/${encodeURIComponent(id)}/${action}`),
      { method: 'POST', headers: { Accept: 'application/json' }, signal: controller.signal },
    )
    if (!res.ok) {
      throw new ApiError(`${action} failed: HTTP ${res.status}`, res.status)
    }
    return (await res.json()) as Incident
  } finally {
    clearTimeout(timer)
  }
}

/** Mark a responder as on scene (POST /api/incidents/{id}/arrived). */
export function markIncidentArrived(id: string): Promise<Incident> {
  return postIncidentAction(id, 'arrived')
}

/** Mark an incident resolved (POST /api/incidents/{id}/resolve). */
export function resolveIncident(id: string): Promise<Incident> {
  return postIncidentAction(id, 'resolve')
}

/** Reopen a resolved incident (POST /api/incidents/{id}/reopen). */
export function reopenIncident(id: string): Promise<Incident> {
  return postIncidentAction(id, 'reopen')
}

export interface LocationPing {
  lat: number
  lon: number
  accuracy?: number | null
  ts: number
}

/**
 * Push a live-location fix for an active incident
 * (POST /api/incidents/{id}/location). Fire-and-forget: the caller only sends
 * while online and does not retry, so a short timeout is used.
 */
export async function postIncidentLocation(id: string, ping: LocationPing): Promise<void> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 4000)
  try {
    const res = await fetch(apiUrl(`/api/incidents/${encodeURIComponent(id)}/location`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(ping),
      signal: controller.signal,
    })
    if (!res.ok) {
      throw new ApiError(`Location push failed: HTTP ${res.status}`, res.status)
    }
  } finally {
    clearTimeout(timer)
  }
}

/** Resolve relative audio URLs (e.g. /api/audio/<id>) against VITE_API_BASE_URL if set. */
export function resolveMediaUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path
  return apiUrl(path)
}
