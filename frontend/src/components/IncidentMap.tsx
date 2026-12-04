import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import {
  CircleMarker,
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  ZoomControl,
  useMap,
} from 'react-leaflet'
import type { Incident } from '../types'
import { categoryLabel, osmLink, urgencyColor, urgencyLabel } from '../lib/format'
import {
  BENGALURU,
  isRecentlyUpdated,
  markerPositions,
  pickFocusTarget,
} from '../lib/mapHelpers'

type LatLng = [number, number]

function divIcon(color: string, selected: boolean, pulse: boolean): L.DivIcon {
  const cls = ['marker-dot']
  if (selected) cls.push('marker-dot-selected')
  if (pulse) cls.push('marker-dot-pulse')
  return L.divIcon({
    className: 'marker-wrap',
    html: `<span class="${cls.join(' ')}" style="--dot:${color}"></span>`,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
    popupAnchor: [0, -14],
  })
}

function isMapVisible(map: L.Map): boolean {
  const container = map.getContainer()
  if (container.clientWidth <= 0 || container.clientHeight <= 0) return false
  const size = map.getSize()
  return size.x > 0 && size.y > 0
}

function fitAll(map: L.Map, positions: Record<string, LatLng>): void {
  if (!isMapVisible(map)) return
  const pts = Object.values(positions)
  if (pts.length === 0) {
    map.setView(BENGALURU, 12)
  } else if (pts.length === 1) {
    map.setView(pts[0], 15)
  } else {
    map.fitBounds(pts as L.LatLngBoundsExpression, { padding: [50, 50], maxZoom: 15 })
  }
}

function MapController({
  located,
  positions,
  selectedId,
  focusNonce,
  autoFollow,
  snapshotCount,
  showAllNonce,
  markersRef,
}: {
  located: Incident[]
  positions: Record<string, LatLng>
  selectedId: string | null
  focusNonce: number
  autoFollow: boolean
  snapshotCount: number
  showAllNonce: number
  markersRef: React.MutableRefObject<Record<string, L.Marker | null>>
}) {
  const map = useMap()

  const positionsRef = useRef(positions)
  const autoFollowRef = useRef(autoFollow)
  const selectedIdRef = useRef(selectedId)

  useEffect(() => {
    positionsRef.current = positions
    autoFollowRef.current = autoFollow
    selectedIdRef.current = selectedId
  }, [positions, autoFollow, selectedId])

  const prevLocatedRef = useRef<Incident[]>([])
  const prevSnapRef = useRef<number>(-1)

  const focus = (id: string) => {
    const pos = positionsRef.current[id]
    if (!pos) return
    const container = map.getContainer()
    if (container.clientWidth <= 0 || container.clientHeight <= 0) return
    map.invalidateSize({ animate: false })
    if (!isMapVisible(map)) return
    map.flyTo(pos, 16, { duration: 1.0 })
    setTimeout(() => markersRef.current[id]?.openPopup(), 50)
  }

  // Keep Leaflet crisp whenever the map container resizes (split drag / mobile tab switch).
  useEffect(() => {
    const container = map.getContainer()
    let wasHidden = container.clientWidth === 0 || container.clientHeight === 0
    const observer = new ResizeObserver(() => {
      const isVisible = container.clientWidth > 0 && container.clientHeight > 0
      map.invalidateSize({ animate: false })
      if (wasHidden && isVisible) {
        const currentSelected = selectedIdRef.current
        if (currentSelected && positionsRef.current[currentSelected]) {
          const pos = positionsRef.current[currentSelected]
          map.setView(pos, 16, { animate: false })
          setTimeout(() => markersRef.current[currentSelected]?.openPopup(), 50)
        } else {
          fitAll(map, positionsRef.current)
        }
      }
      wasHidden = !isVisible
    })
    observer.observe(container)
    return () => observer.disconnect()
  }, [map, markersRef])

  // Data-driven: snapshot => fit; incremental => maybe auto-follow.
  useEffect(() => {
    const snapshotChanged = prevSnapRef.current !== snapshotCount
    const prev = prevLocatedRef.current
    prevLocatedRef.current = located
    prevSnapRef.current = snapshotCount

    if (snapshotChanged) {
      fitAll(map, positionsRef.current)
      return
    }
    const target = pickFocusTarget(prev, located, autoFollowRef.current)
    if (target) focus(target)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [located, snapshotCount])

  // Selection or explicit focus trigger: fly to and open the selected incident.
  useEffect(() => {
    if (selectedId && positionsRef.current[selectedId]) focus(selectedId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, focusNonce])

  // "Show all" button.
  useEffect(() => {
    if (showAllNonce > 0) fitAll(map, positionsRef.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showAllNonce])

  return null
}

interface Props {
  incidents: Incident[]
  selectedId: string | null
  focusNonce?: number
  onSelect: (id: string) => void
  autoFollow: boolean
  onToggleAutoFollow: (next: boolean) => void
  snapshotCount: number
  nowMs: number
}

export function IncidentMap({
  incidents,
  selectedId,
  focusNonce = 0,
  onSelect,
  autoFollow,
  onToggleAutoFollow,
  snapshotCount,
  nowMs,
}: Props) {
  const [showAllNonce, setShowAllNonce] = useState(0)
  const markersRef = useRef<Record<string, L.Marker | null>>({})

  const located = useMemo(
    () =>
      incidents.filter(
        (i) =>
          i.lat != null &&
          i.lon != null &&
          Number.isFinite(i.lat) &&
          Number.isFinite(i.lon),
      ),
    [incidents],
  )

  const unlocatedCount = incidents.length - located.length

  const positions = useMemo(
    () =>
      markerPositions(
        located.map((i) => ({
          incident_id: i.incident_id,
          lat: i.lat as number,
          lon: i.lon as number,
        })),
      ) as Record<string, LatLng>,
    [located],
  )

  const pulsingKey = located
    .filter((i) => isRecentlyUpdated(i.received_at, nowMs))
    .map((i) => i.incident_id)
    .sort()
    .join(',')

  const icons = useMemo(() => {
    const pulsing = new Set(pulsingKey ? pulsingKey.split(',') : [])
    const map: Record<string, L.DivIcon> = {}
    for (const i of located) {
      map[i.incident_id] = divIcon(
        urgencyColor(i.urgency),
        i.incident_id === selectedId,
        pulsing.has(i.incident_id),
      )
    }
    return map
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [located, selectedId, pulsingKey])

  return (
    <div className="map-wrap">
      <div className="map-overlay-bar">
        <div className="map-legend">
          <span className="legend-item">
            <span className="legend-dot" style={{ background: '#DC2626' }} />
            High
          </span>
          <span className="legend-item">
            <span className="legend-dot" style={{ background: '#D97706' }} />
            Medium
          </span>
          <span className="legend-item">
            <span className="legend-dot" style={{ background: '#15803D' }} />
            Low
          </span>
          {unlocatedCount > 0 && (
            <span className="legend-muted">
              {unlocatedCount} without GPS
            </span>
          )}
        </div>

        <div className="map-actions">
          <label className="autofollow">
            <input
              type="checkbox"
              checked={autoFollow}
              onChange={(e) => onToggleAutoFollow(e.target.checked)}
            />
            <span>Auto-follow</span>
          </label>
          <button
            type="button"
            className="map-showall"
            onClick={() => setShowAllNonce((n) => n + 1)}
          >
            Fit all ({located.length})
          </button>
        </div>
      </div>

      <MapContainer
        center={BENGALURU}
        zoom={12}
        className="map"
        scrollWheelZoom
        zoomControl={false}
      >
        <ZoomControl position="bottomright" />
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        {/* Live-location trail + current point for actively tracked incidents.
            The path shows direction of movement; the teal dot updates in place
            as new WebSocket location pings arrive. */}
        {incidents.map((i) => {
          const live = i.live_location
          if (!live || !Number.isFinite(live.lat) || !Number.isFinite(live.lon)) return null
          const path: LatLng[] = (i.location_history ?? [])
            .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon))
            .map((p) => [p.lat, p.lon])
          return (
            <Fragment key={`live-${i.incident_id}`}>
              {path.length >= 2 && (
                <Polyline
                  positions={path}
                  pathOptions={{ color: '#14B8A6', weight: 2, opacity: 0.85 }}
                />
              )}
              <CircleMarker
                center={[live.lat, live.lon]}
                radius={7}
                pathOptions={{
                  color: '#0F766E',
                  fillColor: '#14B8A6',
                  fillOpacity: 0.9,
                  weight: 2,
                }}
                eventHandlers={{ click: () => onSelect(i.incident_id) }}
              />
            </Fragment>
          )
        })}
        {located.map((i) => {
          const pos = positions[i.incident_id]
          return (
            <Marker
              key={i.incident_id}
              position={pos}
              icon={icons[i.incident_id]}
              ref={(m) => {
                markersRef.current[i.incident_id] = m
              }}
              eventHandlers={{ click: () => onSelect(i.incident_id) }}
            >
              <Popup>
                <div className="map-popup">
                  <span
                    className="popup-badge"
                    style={{ background: urgencyColor(i.urgency) }}
                  >
                    {urgencyLabel(i.urgency)}
                  </span>
                  <div className="popup-type">
                    {categoryLabel(i.incident_type)}
                  </div>
                  {i.injured_count != null && (
                    <div>Injured: {i.injured_count}</div>
                  )}
                  {i.summary && <div className="popup-summary">{i.summary}</div>}
                  {i.address && <div className="popup-address">{i.address}</div>}
                  <div className="popup-coords">
                    {(i.lat as number).toFixed(5)}, {(i.lon as number).toFixed(5)}
                  </div>
                  <div className="popup-links">
                    <button
                      type="button"
                      className="popup-detail-btn"
                      onClick={() => onSelect(i.incident_id)}
                    >
                      Open details
                    </button>
                    <a
                      className="osm-link"
                      href={osmLink(i.lat as number, i.lon as number)}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Open in OpenStreetMap
                    </a>
                  </div>
                </div>
              </Popup>
            </Marker>
          )
        })}
        <MapController
          located={located}
          positions={positions}
          selectedId={selectedId}
          focusNonce={focusNonce}
          autoFollow={autoFollow}
          snapshotCount={snapshotCount}
          showAllNonce={showAllNonce}
          markersRef={markersRef}
        />
      </MapContainer>
    </div>
  )
}
