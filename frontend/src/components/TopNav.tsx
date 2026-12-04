import { useState } from 'react'
import { Link } from 'react-router-dom'
import { clearAuthSession, getStoredUser, type UserProfile } from '../lib/auth'
import type { ApiConnectionStatus, WsConnectionStatus } from '../types'
import { ConnectionBadge } from './ConnectionBadge'
import { EchoSosLogo, GlobeIcon, MicIcon, QrIcon, RefreshIcon } from './Icons'

interface Props {
  totalCount: number
  highCount: number
  apiStatus: ApiConnectionStatus
  wsStatus: WsConnectionStatus
  refreshing: boolean
  language: string
  demoPreviewActive: boolean
  onLanguageChange: (lang: string) => void
  onRefresh: () => void
  onReconnect: () => void
  onConnectPhone: () => void
}

export function TopNav({
  totalCount,
  highCount,
  apiStatus,
  wsStatus,
  refreshing,
  language,
  demoPreviewActive,
  onLanguageChange,
  onRefresh,
  onReconnect,
  onConnectPhone,
}: Props) {
  const needsReconnect = wsStatus === 'offline' || wsStatus === 'reconnecting'
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(() => getStoredUser())

  return (
    <header className="topnav">
      <div className="topnav-brand">
        <EchoSosLogo size={32} />
        <div className="brand-text">
          <div className="brand-row">
            <span className="brand-name">EchoSOS</span>
            <span className="brand-tag">Control Room</span>
            {demoPreviewActive && <span className="demo-mode-chip">DEMO PREVIEW</span>}
          </div>
          <span className="brand-sub">Emergency Voice &amp; SMS Triage Dispatch</span>
        </div>
      </div>

      <div className="topnav-metrics" aria-label="Live summary counts">
        <div className="metric-chip">
          <span className="metric-label">Total</span>
          <strong className="metric-value">{totalCount}</strong>
        </div>
        <div className={`metric-chip ${highCount > 0 ? 'metric-chip-high' : ''}`}>
          <span className="metric-label">High Urgency</span>
          <strong className="metric-value">{highCount}</strong>
        </div>
      </div>

      <div className="topnav-controls">
        <label className="lang-select-wrap" title="Filter incidents by detected language">
          <GlobeIcon size={15} className="lang-select-icon" />
          <select
            aria-label="Language filter"
            className="lang-select"
            value={language}
            onChange={(e) => onLanguageChange(e.target.value)}
          >
            <option value="all">All Languages</option>
            <option value="en">English (EN)</option>
            <option value="hi">Hindi (HI)</option>
            <option value="kn">Kannada (KN)</option>
          </select>
        </label>

        <Link to="/speak" className="nav-action-link" title="Open caller Speak / SMS fallback page">
          <MicIcon size={15} />
          <span>Speak Page</span>
        </Link>

        <button
          type="button"
          className="btn btn-secondary btn-icon-text"
          onClick={onConnectPhone}
          title="Show a QR code to point the phone app at this server"
        >
          <QrIcon size={15} />
          <span>Connect phone</span>
        </button>

        {currentUser ? (
          <div className="header-user-pill">
            <span>👤 {currentUser.username}</span>
            <button
              type="button"
              className="link-logout"
              onClick={() => {
                clearAuthSession()
                setCurrentUser(null)
              }}
            >
              Logout
            </button>
          </div>
        ) : (
          <Link to="/login" className="nav-action-link login-pill" title="Sign in or register account">
            <span>Sign In</span>
          </Link>
        )}

        <ConnectionBadge apiStatus={apiStatus} wsStatus={wsStatus} />

        <button
          type="button"
          className={`btn btn-secondary btn-icon-text ${refreshing ? 'is-busy' : ''}`}
          onClick={needsReconnect ? onReconnect : onRefresh}
          disabled={refreshing}
          title={needsReconnect ? 'Reconnect WebSocket and refresh incidents' : 'Refresh incidents from backend'}
        >
          <RefreshIcon size={15} className={refreshing ? 'spin' : undefined} />
          <span>{needsReconnect ? 'Reconnect' : 'Refresh'}</span>
        </button>
      </div>
    </header>
  )
}
