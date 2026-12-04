import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ConnectPhone } from '../components/ConnectPhone'
import { IncidentCard } from '../components/IncidentCard'
import { IncidentDetailsPanel } from '../components/IncidentDetailsPanel'
import { IncidentFilters } from '../components/IncidentFilters'
import { IncidentMap } from '../components/IncidentMap'
import { AlertIcon, InfoIcon, MapPinIcon } from '../components/Icons'
import { StatsBar } from '../components/StatsBar'
import { ToastContainer, type ToastItem } from '../components/ToastContainer'
import { TopNav } from '../components/TopNav'
import { useIncidents } from '../hooks/useIncidents'
import { ackIncident, markIncidentArrived, reopenIncident, resolveIncident } from '../lib/api'
import { AUTH_CHANGE_EVENT, getStoredUser } from '../lib/auth'
import { categoryLabel } from '../lib/format'
import {
  computeIncidentStats,
  filterAndSortIncidents,
  isDemoIncident,
  partitionIncidentsByOwnership,
} from '../lib/incidents'
import type { Incident, IncidentFiltersState, OwnershipTab } from '../types'

const AUTOFOLLOW_KEY = 'echosos_autofollow'
const SPLIT_KEY = 'echosos_split_pct'
const DEVICE_ID_KEY = 'echosos_device_id'

const DEFAULT_FILTERS: IncidentFiltersState = {
  search: '',
  urgency: 'all',
  category: 'all',
  language: 'all',
  // Hide resolved incidents by default so a live demo stays uncluttered.
  status: 'active',
  sort: 'urgency',
}

export function Dashboard() {
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [focusNonce, setFocusNonce] = useState(0)
  const [mobileTab, setMobileTab] = useState<'list' | 'map'>('list')
  const [showConnectPhone, setShowConnectPhone] = useState(false)
  const [ownershipTab, setOwnershipTab] = useState<OwnershipTab>('others')
  const [filters, setFilters] = useState<IncidentFiltersState>(DEFAULT_FILTERS)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [currentUser, setCurrentUser] = useState(() => getStoredUser())
  const [deviceId, setDeviceId] = useState<string | null>(() =>
    localStorage.getItem(DEVICE_ID_KEY),
  )
  const [autoFollow, setAutoFollow] = useState(
    () => localStorage.getItem(AUTOFOLLOW_KEY) !== '0',
  )
  const [splitPct, setSplitPct] = useState(() => {
    const raw = Number(localStorage.getItem(SPLIT_KEY))
    return Number.isFinite(raw) && raw >= 30 && raw <= 65 ? raw : 45
  })

  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({})
  const workspaceRef = useRef<HTMLDivElement | null>(null)
  const draggingRef = useRef(false)
  const userPickedTabRef = useRef(false)

  const pushToast = useCallback(
    (tone: ToastItem['tone'], title: string, message: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      setToasts((prev) => [...prev.slice(-2), { id, tone, title, message }])
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id))
      }, 5000)
    },
    [],
  )

  const handleLiveIncident = useCallback(
    (incident: Incident, isNew: boolean) => {
      if (isNew && incident.urgency === 'high') {
        pushToast(
          'high',
          'New High-Urgency Incident',
          incident.summary ?? `${categoryLabel(incident.incident_type)} (${incident.incident_id})`,
        )
      }
    },
    [pushToast],
  )

  const {
    incidents,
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
  } = useIncidents({ onLiveIncident: handleLiveIncident })

  // Tick so relative times stay fresh.
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])

  // Keep user & device identity synced if login/logout or /speak runs in another tab.
  useEffect(() => {
    const syncIdentity = () => {
      setCurrentUser(getStoredUser())
      setDeviceId(localStorage.getItem(DEVICE_ID_KEY))
    }
    window.addEventListener(AUTH_CHANGE_EVENT, syncIdentity)
    window.addEventListener('storage', syncIdentity)
    return () => {
      window.removeEventListener(AUTH_CHANGE_EVENT, syncIdentity)
      window.removeEventListener('storage', syncIdentity)
    }
  }, [])

  useEffect(() => {
    localStorage.setItem(AUTOFOLLOW_KEY, autoFollow ? '1' : '0')
  }, [autoFollow])

  useEffect(() => {
    localStorage.setItem(SPLIT_KEY, String(splitPct))
  }, [splitPct])

  // Escape closes details drawer cleanly.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && selectedId) setSelectedId(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selectedId])

  // Scroll selected card into view.
  useEffect(() => {
    if (selectedId) {
      cardRefs.current[selectedId]?.scrollIntoView({
        block: 'nearest',
        behavior: 'smooth',
      })
    }
  }, [selectedId])

  // Acknowledge an incident the first time a responder opens it (once per
  // incident per page session). Never ack local demo-preview incidents; failures
  // are ignored with a console.warn.
  const ackedRef = useRef<Set<string>>(new Set())
  useEffect(() => {
    if (!selectedId || demoPreviewActive) return
    if (ackedRef.current.has(selectedId)) return
    const inc = incidents.find((i) => i.incident_id === selectedId)
    if (!inc || isDemoIncident(inc)) return
    ackedRef.current.add(selectedId)
    void ackIncident(selectedId).catch((err) => {
      console.warn('[dashboard] ack failed for', selectedId, err)
    })
  }, [selectedId, demoPreviewActive, incidents])

  // Desktop split-pane drag handling.
  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      if (!draggingRef.current || !workspaceRef.current) return
      const rect = workspaceRef.current.getBoundingClientRect()
      if (rect.width <= 0) return
      const pct = ((e.clientX - rect.left) / rect.width) * 100
      setSplitPct(Math.min(65, Math.max(30, Math.round(pct))))
    }
    const onPointerUp = () => {
      draggingRef.current = false
      document.body.classList.remove('is-resizing')
    }
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
    }
  }, [])

  const stats = useMemo(() => computeIncidentStats(incidents), [incidents])

  const categories = useMemo(() => {
    const set = new Set<string>(['road_accident', 'fire', 'medical', 'crime', 'disaster'])
    for (const i of incidents) {
      set.add(i.incident_type ?? 'unclassified')
    }
    return Array.from(set)
  }, [incidents])

  const languages = useMemo(() => {
    const set = new Set<string>(['en', 'hi', 'kn'])
    for (const i of incidents) {
      if (i.language) set.add(i.language.toLowerCase())
    }
    return Array.from(set)
  }, [incidents])

  const { mine: mineIncidents, others: othersIncidents } = useMemo(
    () =>
      partitionIncidentsByOwnership(incidents, {
        deviceId,
        mobileNumber: currentUser?.mobile_number ?? null,
      }),
    [incidents, deviceId, currentUser],
  )

  // Pick a helpful initial tab once incidents first arrive (if the user hasn't clicked a tab yet).
  useEffect(() => {
    if (userPickedTabRef.current || incidents.length === 0) return
    userPickedTabRef.current = true
    setOwnershipTab(mineIncidents.length > 0 ? 'mine' : 'others')
  }, [incidents.length, mineIncidents.length])

  const tabIncidents = ownershipTab === 'mine' ? mineIncidents : othersIncidents

  const filteredIncidents = useMemo(
    () => filterAndSortIncidents(tabIncidents, filters),
    [tabIncidents, filters],
  )

  const selectedIncident = useMemo(
    () => incidents.find((i) => i.incident_id === selectedId) ?? null,
    [incidents, selectedId],
  )

  const locatedFilteredCount = useMemo(
    () =>
      filteredIncidents.filter(
        (i) => i.lat != null && i.lon != null && Number.isFinite(i.lat) && Number.isFinite(i.lon),
      ).length,
    [filteredIncidents],
  )

  const handleRefresh = async () => {
    const ok = await refresh()
    if (ok) {
      pushToast('info', 'Incidents Synced', 'Control room refreshed from backend.')
    } else {
      pushToast('error', 'Backend Unreachable', 'Could not reach the EchoSOS backend API.')
    }
  }

  const handleFocusMap = (id: string) => {
    setSelectedId(id)
    setFocusNonce((n) => n + 1)
    setMobileTab('map')
  }

  const clearFilters = () => setFilters(DEFAULT_FILTERS)

  const selectOwnershipTab = (tab: OwnershipTab) => {
    userPickedTabRef.current = true
    setOwnershipTab(tab)
  }

  const handleDeleteIncident = async (id: string) => {
    if (!window.confirm(`Delete incident ${id}? This cannot be undone.`)) return
    try {
      await removeIncident(id)
      if (selectedId === id) setSelectedId(null)
      pushToast('info', 'Incident Deleted', `Removed incident ${id}.`)
    } catch (err) {
      pushToast(
        'error',
        'Delete Failed',
        err instanceof Error ? err.message : 'Could not delete incident.',
      )
    }
  }

  const handleMarkArrived = async (id: string) => {
    const inc = incidents.find((i) => i.incident_id === id)
    if (!inc || inc.arrived_at) return
    // Optimistic local patch (also the only update in demo-preview mode).
    patchIncident(id, {
      arrived_at: new Date().toISOString(),
      response_seconds: Math.max(0, Date.now() / 1000 - inc.created_at),
    })
    if (demoPreviewActive) return
    try {
      await markIncidentArrived(id)
    } catch (err) {
      pushToast(
        'error',
        'Update Failed',
        err instanceof Error ? err.message : 'Could not mark arrived.',
      )
    }
  }

  const handleToggleResolved = async (id: string) => {
    const inc = incidents.find((i) => i.incident_id === id)
    if (!inc) return
    const nextResolved = !inc.resolved
    patchIncident(id, {
      resolved: nextResolved,
      resolved_at: nextResolved ? new Date().toISOString() : null,
    })
    if (demoPreviewActive) return
    try {
      await (nextResolved ? resolveIncident(id) : reopenIncident(id))
    } catch (err) {
      pushToast(
        'error',
        'Update Failed',
        err instanceof Error ? err.message : 'Could not update status.',
      )
    }
  }

  const showOfflineBanner =
    !demoPreviewActive && (apiStatus === 'offline' || wsStatus === 'offline')

  return (
    <div className="dashboard">
      <TopNav
        totalCount={stats.total}
        highCount={stats.high}
        apiStatus={apiStatus}
        wsStatus={wsStatus}
        refreshing={refreshing}
        language={filters.language}
        demoPreviewActive={demoPreviewActive}
        onLanguageChange={(language) => setFilters((f) => ({ ...f, language }))}
        onRefresh={handleRefresh}
        onReconnect={reconnect}
        onConnectPhone={() => setShowConnectPhone(true)}
      />

      {showConnectPhone && <ConnectPhone onClose={() => setShowConnectPhone(false)} />}

      {demoPreviewActive && (
        <div className="banner banner-demo" role="status">
          <div className="banner-content">
            <InfoIcon size={17} />
            <span>
              <strong>Local Demo Preview Active:</strong> Displaying local sample incidents (not live backend data).
            </span>
          </div>
          <div className="banner-actions">
            <button type="button" className="btn btn-sm btn-primary" onClick={reconnect}>
              Connect to Backend
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={exitDemoPreview}>
              Exit Preview
            </button>
          </div>
        </div>
      )}

      {showOfflineBanner && (
        <div className="banner banner-offline" role="alert">
          <div className="banner-content">
            <AlertIcon size={18} />
            <div>
              <strong>
                {apiStatus === 'offline'
                  ? 'Backend API Unreachable'
                  : 'WebSocket Live Stream Offline'}
              </strong>
              <span className="banner-detail">
                {error ?? 'Unable to maintain real-time connection to the EchoSOS backend.'}
                {lastSyncedAt
                  ? ` Last synced ${Math.floor((nowMs - lastSyncedAt) / 1000)}s ago.`
                  : ''}
              </span>
            </div>
          </div>
          <div className="banner-actions">
            <button type="button" className="btn btn-sm btn-primary" onClick={reconnect}>
              Retry Connection
            </button>
            {incidents.length === 0 && (
              <button
                type="button"
                className="btn btn-sm btn-secondary"
                onClick={enableDemoPreview}
              >
                Preview Demo Data
              </button>
            )}
          </div>
        </div>
      )}

      <div className="dashboard-subbar">
        <StatsBar
          stats={stats}
          activeUrgency={filters.urgency}
          onToggleUrgency={(urgency) => setFilters((f) => ({ ...f, urgency }))}
        />

        {/* Mobile / Tablet primary view switcher */}
        <div className="mobile-tabs" role="tablist" aria-label="Control room view">
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'list'}
            className={`mobile-tab ${mobileTab === 'list' ? 'mobile-tab-active' : ''}`}
            onClick={() => setMobileTab('list')}
          >
            Incidents ({filteredIncidents.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'map'}
            className={`mobile-tab ${mobileTab === 'map' ? 'mobile-tab-active' : ''}`}
            onClick={() => setMobileTab('map')}
          >
            <MapPinIcon size={15} />
            <span>Map ({locatedFilteredCount})</span>
          </button>
        </div>
      </div>

      <main
        ref={workspaceRef}
        className={`workspace ${selectedIncident ? 'has-details' : ''}`}
        style={{ ['--split-left' as string]: `${splitPct}%` }}
      >
        <section
          className={`list-col ${mobileTab === 'list' ? 'mobile-panel-active' : 'mobile-panel-hidden'}`}
          aria-label="Incident queue"
        >
          <div className="ownership-tabs" role="tablist" aria-label="Incident ownership">
            <button
              type="button"
              role="tab"
              aria-selected={ownershipTab === 'mine'}
              className={`ownership-tab ${ownershipTab === 'mine' ? 'ownership-tab-active' : ''}`}
              onClick={() => selectOwnershipTab('mine')}
            >
              <span>By Me</span>
              <span className="ownership-tab-count">{mineIncidents.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={ownershipTab === 'others'}
              className={`ownership-tab ${ownershipTab === 'others' ? 'ownership-tab-active' : ''}`}
              onClick={() => selectOwnershipTab('others')}
            >
              <span>By Others</span>
              <span className="ownership-tab-count">{othersIncidents.length}</span>
            </button>
          </div>

          <IncidentFilters
            filters={filters}
            categories={categories}
            languages={languages}
            visibleCount={filteredIncidents.length}
            totalCount={tabIncidents.length}
            onChange={setFilters}
            onClear={clearFilters}
          />

          <div className="list-scroll">
            {loading && incidents.length === 0 ? (
              <div className="skeleton-stack" aria-label="Loading incidents">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="skeleton-card">
                    <div className="skeleton-line skeleton-short" />
                    <div className="skeleton-line skeleton-long" />
                    <div className="skeleton-line skeleton-med" />
                  </div>
                ))}
              </div>
            ) : filteredIncidents.length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon">
                  <MapPinIcon size={26} />
                </div>
                <h3>
                  {incidents.length === 0
                    ? apiStatus === 'offline'
                      ? 'Backend is currently offline'
                      : 'Waiting for emergency incidents'
                    : tabIncidents.length === 0
                      ? ownershipTab === 'mine'
                        ? 'No incidents reported by you'
                        : 'No incidents reported by others'
                      : 'No matching incidents'}
                </h3>
                <p>
                  {incidents.length === 0
                    ? apiStatus === 'offline'
                      ? 'Start the FastAPI backend and click Retry Connection, or load local demo preview data.'
                      : 'New voice alerts, text packets, and SMS emergencies will appear here automatically over WebSocket.'
                    : tabIncidents.length === 0
                      ? ownershipTab === 'mine'
                        ? 'Alerts and voice emergencies sent from this device or your signed-in account will appear here.'
                        : 'Alerts and voice emergencies sent by other devices and callers will appear here.'
                      : 'Try adjusting or clearing your active search and filter criteria.'}
                </p>
                {tabIncidents.length > 0 ? (
                  <button type="button" className="btn btn-secondary" onClick={clearFilters}>
                    Clear all filters
                  </button>
                ) : incidents.length > 0 ? (
                  <div className="empty-actions">
                    {ownershipTab === 'mine' && (
                      <Link to="/speak" className="btn btn-primary">
                        Open Speak Page
                      </Link>
                    )}
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() =>
                        selectOwnershipTab(ownershipTab === 'mine' ? 'others' : 'mine')
                      }
                    >
                      {ownershipTab === 'mine'
                        ? `View By Others (${othersIncidents.length})`
                        : `View By Me (${mineIncidents.length})`}
                    </button>
                  </div>
                ) : (
                  apiStatus === 'offline' && (
                    <div className="empty-actions">
                      <button type="button" className="btn btn-primary" onClick={reconnect}>
                        Retry Connection
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={enableDemoPreview}
                      >
                        Load Local Demo Preview
                      </button>
                    </div>
                  )
                )}
              </div>
            ) : (
              filteredIncidents.map((i) => (
                <div
                  key={i.incident_id}
                  ref={(el) => {
                    cardRefs.current[i.incident_id] = el
                  }}
                >
                  <IncidentCard
                    incident={i}
                    nowMs={nowMs}
                    selected={i.incident_id === selectedId}
                    flash={flashIds.has(i.incident_id)}
                    onSelect={setSelectedId}
                    onDelete={ownershipTab === 'mine' ? handleDeleteIncident : undefined}
                    onMarkArrived={handleMarkArrived}
                    onToggleResolved={handleToggleResolved}
                  />
                </div>
              ))
            )}
          </div>
        </section>

        {/* Resizable desktop divider */}
        <div
          className="split-resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize incident list and map panels"
          aria-valuenow={splitPct}
          aria-valuemin={30}
          aria-valuemax={65}
          tabIndex={0}
          onPointerDown={() => {
            draggingRef.current = true
            document.body.classList.add('is-resizing')
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') setSplitPct((p) => Math.max(30, p - 2))
            if (e.key === 'ArrowRight') setSplitPct((p) => Math.min(65, p + 2))
          }}
        >
          <span className="split-grip" />
        </div>

        <section
          className={`map-col ${mobileTab === 'map' ? 'mobile-panel-active' : 'mobile-panel-hidden'}`}
          aria-label="Incident map"
        >
          <IncidentMap
            incidents={filteredIncidents}
            selectedId={selectedId}
            focusNonce={focusNonce}
            onSelect={setSelectedId}
            autoFollow={autoFollow}
            onToggleAutoFollow={setAutoFollow}
            snapshotCount={snapshotCount}
            nowMs={nowMs}
          />
        </section>

        {selectedIncident && (
          <div className="details-backdrop" onClick={() => setSelectedId(null)} />
        )}
        {selectedIncident && (
          <IncidentDetailsPanel
            incident={selectedIncident}
            nowMs={nowMs}
            onClose={() => setSelectedId(null)}
            onFocusMap={handleFocusMap}
            onDelete={handleDeleteIncident}
          />
        )}
      </main>

      <ToastContainer
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  )
}
