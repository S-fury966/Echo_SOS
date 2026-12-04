import type { ApiConnectionStatus, WsConnectionStatus } from '../types'

interface Props {
  wsStatus: WsConnectionStatus
  apiStatus?: ApiConnectionStatus
}

const WS_META: Record<WsConnectionStatus, { label: string; cls: string }> = {
  connected: { label: 'Live', cls: 'conn-connected' },
  connecting: { label: 'Reconnecting', cls: 'conn-reconnecting' },
  reconnecting: { label: 'Reconnecting', cls: 'conn-reconnecting' },
  offline: { label: 'Offline', cls: 'conn-offline' },
}

const API_META: Record<ApiConnectionStatus, { label: string; cls: string }> = {
  reachable: { label: 'API: Connected', cls: 'api-online' },
  checking: { label: 'API: Checking', cls: 'api-checking' },
  offline: { label: 'API: Offline', cls: 'api-offline' },
}

export function ConnectionBadge({ wsStatus, apiStatus }: Props) {
  const ws = WS_META[wsStatus]
  const api = apiStatus ? API_META[apiStatus] : null

  return (
    <div className="conn-group" role="status" aria-live="polite">
      {api && (
        <span
          className={`conn-pill ${api.cls}`}
          title="Backend REST API reachability (/health & /api/incidents)"
        >
          <span className="conn-dot" />
          <span>{api.label}</span>
        </span>
      )}
      <span
        className={`conn-pill ${ws.cls}`}
        title="WebSocket live stream (/ws/dashboard)"
      >
        <span className="conn-dot" />
        <span>WS: {ws.label}</span>
      </span>
    </div>
  )
}
