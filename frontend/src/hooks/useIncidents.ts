import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  ApiConnectionStatus,
  Incident,
  WsConnectionStatus,
  WsMessage,
} from '../types'
import { checkBackendHealth, deleteIncident, fetchIncidents } from '../lib/api'
import { dashboardWsUrl } from '../lib/config'
import {
  createLocalDemoIncidents,
  dedupeIncidents,
  mergeIncidentList,
  removeIncidentById,
} from '../lib/incidents'
import { createHeartbeat, type Heartbeat } from '../lib/heartbeat'

const MAX_AUTO_RETRIES = 5
const BACKOFF_MS = [1000, 2000, 4000, 8000, 10000]

export interface UseIncidents {
  incidents: Incident[]
  loading: boolean
  refreshing: boolean
  apiStatus: ApiConnectionStatus
  wsStatus: WsConnectionStatus
  error: string | null
  lastSyncedAt: number | null
  flashIds: Set<string>
  snapshotCount: number
  demoPreviewActive: boolean
  refresh: () => Promise<boolean>
  reconnect: () => void
  enableDemoPreview: () => void
  exitDemoPreview: () => void
  removeIncident: (id: string) => Promise<void>
  patchIncident: (id: string, partial: Partial<Incident>) => void
}

export function useIncidents(options?: {
  onLiveIncident?: (incident: Incident, isNew: boolean) => void
}): UseIncidents {
  const [backendIncidents, setBackendIncidents] = useState<Incident[]>([])
  const [demoIncidents, setDemoIncidents] = useState<Incident[]>([])
  const [demoPreviewActive, setDemoPreviewActive] = useState(false)

  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [apiStatus, setApiStatus] = useState<ApiConnectionStatus>('checking')
  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>('connecting')
  const [error, setError] = useState<string | null>(null)
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null)
  const [flashIds, setFlashIds] = useState<Set<string>>(new Set())
  const [snapshotCount, setSnapshotCount] = useState(0)

  const wsRef = useRef<WebSocket | null>(null)
  const retryCountRef = useRef(0)
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const closedByUs = useRef(false)
  const heartbeatRef = useRef<Heartbeat | null>(null)
  const knownIdsRef = useRef<Set<string>>(new Set())
  const openSocketRef = useRef<(isRetry: boolean) => void>(() => { })
  const onLiveIncidentRef = useRef(options?.onLiveIncident)

  useEffect(() => {
    onLiveIncidentRef.current = options?.onLiveIncident
  }, [options?.onLiveIncident])

  const flash = useCallback((id: string) => {
    setFlashIds((prev) => {
      const next = new Set(prev)
      next.add(id)
      return next
    })
    setTimeout(() => {
      setFlashIds((prev) => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
    }, 1200)
  }, [])

  const syncFromApi = useCallback(async (isInitial = false): Promise<boolean> => {
    if (!isInitial) {
      setRefreshing(true)
      setApiStatus((prev) => (prev === 'reachable' ? 'reachable' : 'checking'))
    }

    try {
      const [, list] = await Promise.all([checkBackendHealth(), fetchIncidents()])
      const deduped = dedupeIncidents(list)
      knownIdsRef.current = new Set(deduped.map((i) => i.incident_id))
      setBackendIncidents(deduped)
      setDemoPreviewActive(false)
      setApiStatus('reachable')
      setError(null)
      setLastSyncedAt(Date.now())
      setSnapshotCount((n) => n + 1)
      return true
    } catch (err) {
      setApiStatus('offline')
      const message =
        err instanceof Error ? err.message : 'Unable to reach EchoSOS backend'
      setError(message)
      return false
    } finally {
      if (isInitial) setLoading(false)
      setRefreshing(false)
    }
  }, [])

  const openSocket = useCallback(
    (isRetry = false) => {
      if (reconnectTimer.current) {
        clearTimeout(reconnectTimer.current)
        reconnectTimer.current = null
      }
      if (wsRef.current) {
        try {
          wsRef.current.onopen = null
          wsRef.current.onmessage = null
          wsRef.current.onclose = null
          wsRef.current.onerror = null
          wsRef.current.close()
        } catch {
          // ignore close errors
        }
      }

      if (isRetry) setWsStatus('reconnecting')
      const ws = new WebSocket(dashboardWsUrl())
      wsRef.current = ws

      // One heartbeat per connection: ping periodically, and if the feed goes
      // quiet for too long, close so onclose runs the reconnect/backoff.
      heartbeatRef.current?.stop()
      const heartbeat = createHeartbeat({
        sendPing: () => {
          if (ws.readyState === WebSocket.OPEN) ws.send('ping')
        },
        onTimeout: () => ws.close(),
      })
      heartbeatRef.current = heartbeat

      ws.onopen = () => {
        retryCountRef.current = 0
        setWsStatus('connected')
        setApiStatus('reachable')
        setError(null)
        heartbeat.start()
      }

      ws.onmessage = (ev) => {
        heartbeat.markMessage() // any message (incl. "pong") keeps us alive
        let msg: WsMessage
        try {
          msg = JSON.parse(ev.data)
        } catch {
          return
        }

        if (msg.type === 'pong') {
          return // heartbeat reply only; not part of incident state
        } else if (msg.type === 'snapshot') {
          const deduped = dedupeIncidents(msg.incidents)
          knownIdsRef.current = new Set(deduped.map((i) => i.incident_id))
          setBackendIncidents(deduped)
          setDemoPreviewActive(false)
          setLoading(false)
          setLastSyncedAt(Date.now())
          setSnapshotCount((n) => n + 1)
        } else if (msg.type === 'incident_update') {
          const isNew = !knownIdsRef.current.has(msg.incident.incident_id)
          knownIdsRef.current.add(msg.incident.incident_id)
          setBackendIncidents((prev) => mergeIncidentList(prev, msg.incident))
          setLastSyncedAt(Date.now())
          flash(msg.incident.incident_id)
          onLiveIncidentRef.current?.(msg.incident, isNew)
        } else if (msg.type === 'incident_deleted') {
          knownIdsRef.current.delete(msg.incident_id)
          setBackendIncidents((prev) => removeIncidentById(prev, msg.incident_id))
          setLastSyncedAt(Date.now())
        } else if (msg.type === 'incident_location') {
          const point = { lat: msg.lat, lon: msg.lon, ts: msg.ts }
          setBackendIncidents((prev) =>
            prev.map((i) => {
              if (i.incident_id !== msg.id) return i
              // Drop out-of-order pings so the marker never jumps backward.
              if (i.live_location && msg.ts < i.live_location.ts) return i
              const history = [...(i.location_history ?? []), point].slice(-200)
              return { ...i, live_location: point, location_history: history }
            }),
          )
          setLastSyncedAt(Date.now())
        }
      }

      ws.onclose = () => {
        heartbeat.stop()
        if (closedByUs.current) return

        const attempt = retryCountRef.current
        if (attempt >= MAX_AUTO_RETRIES) {
          setWsStatus('offline')
          setError((prev) =>
            prev ?? 'Live WebSocket connection closed after repeated retry attempts.',
          )
          // Also check if REST API is still reachable so UI status stays accurate.
          void checkBackendHealth()
            .then(() => setApiStatus('reachable'))
            .catch(() => setApiStatus('offline'))
          return
        }

        const delay = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]
        retryCountRef.current += 1
        setWsStatus('reconnecting')
        reconnectTimer.current = setTimeout(() => {
          openSocketRef.current(true)
        }, delay)
      }

      ws.onerror = () => {
        // Let onclose drive backoff & offline transition.
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close()
        }
      }
    },
    [flash],
  )

  useEffect(() => {
    openSocketRef.current = openSocket
  }, [openSocket])

  useEffect(() => {
    closedByUs.current = false
    void syncFromApi(true)
    openSocket(false)

    return () => {
      closedByUs.current = true
      heartbeatRef.current?.stop()
      if (reconnectTimer.current) clearTimeout(reconnectTimer.current)
      wsRef.current?.close()
    }
  }, [syncFromApi, openSocket])

  const reconnect = useCallback(() => {
    retryCountRef.current = 0
    setWsStatus('connecting')
    void syncFromApi(false)
    openSocket(false)
  }, [syncFromApi, openSocket])

  const refresh = useCallback(async (): Promise<boolean> => {
    const ok = await syncFromApi(false)
    if (ok && (wsStatus === 'offline' || wsStatus === 'reconnecting')) {
      retryCountRef.current = 0
      setWsStatus('connecting')
      openSocket(false)
    }
    return ok
  }, [syncFromApi, openSocket, wsStatus])

  const enableDemoPreview = useCallback(() => {
    setDemoIncidents(createLocalDemoIncidents())
    setDemoPreviewActive(true)
    setSnapshotCount((n) => n + 1)
  }, [])

  const exitDemoPreview = useCallback(() => {
    setDemoPreviewActive(false)
    setSnapshotCount((n) => n + 1)
  }, [])

  const removeIncident = useCallback(
    async (id: string) => {
      if (demoPreviewActive) {
        setDemoIncidents((prev) => removeIncidentById(prev, id))
        return
      }
      await deleteIncident(id)
      knownIdsRef.current.delete(id)
      setBackendIncidents((prev) => removeIncidentById(prev, id))
    },
    [demoPreviewActive],
  )

  // Optimistically patch an incident in local state. For backend incidents the
  // server also broadcasts an incident_update, which reconciles authoritative
  // values (e.g. the exact response_seconds); for demo-preview incidents there
  // is no backend, so this local patch is the only update.
  const patchIncident = useCallback(
    (id: string, partial: Partial<Incident>) => {
      const apply = (prev: Incident[]) =>
        prev.map((i) => (i.incident_id === id ? { ...i, ...partial } : i))
      if (demoPreviewActive) setDemoIncidents(apply)
      else setBackendIncidents(apply)
    },
    [demoPreviewActive],
  )

  return {
    incidents: demoPreviewActive ? demoIncidents : backendIncidents,
    loading,
    refreshing,
    apiStatus,
    wsStatus,
    error,
    lastSyncedAt,
    flashIds,
    snapshotCount,
    demoPreviewActive,
    refresh,
    reconnect,
    enableDemoPreview,
    exitDemoPreview,
    removeIncident,
    patchIncident,
  }
}
