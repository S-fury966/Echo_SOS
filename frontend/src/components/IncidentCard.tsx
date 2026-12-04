import type { Incident } from '../types'
import { resolveMediaUrl } from '../lib/api'
import {
  arrivedLabel,
  audioLine,
  categoryLabel,
  formatClockTime,
  isLiveTracking,
  langLabel,
  latencyLine,
  osmLink,
  relativeTime,
  resolveToggleLabel,
  showArrivedButton,
  sttLine,
  tierStatusLabel,
  urgencyColor,
  urgencyKey,
  urgencyLabel,
  urgencySoftBg,
} from '../lib/format'
import { isDemoIncident } from '../lib/incidents'
import { ClockIcon, ExternalLinkIcon, MapPinIcon } from './Icons'

// How long to show "Finding address…" before falling back to just coordinates
// (covers the case where geocoding is disabled or the lookup failed).
const ADDRESS_WAIT_MS = 20_000

const TIER_STEPS = ['Alert', 'Text', 'Details']

interface Props {
  incident: Incident
  nowMs: number
  selected: boolean
  flash: boolean
  onSelect: (id: string) => void
  onDelete?: (id: string) => void
  onMarkArrived?: (id: string) => void
  onToggleResolved?: (id: string) => void
}

export function IncidentCard({
  incident,
  nowMs,
  selected,
  flash,
  onSelect,
  onDelete,
  onMarkArrived,
  onToggleResolved,
}: Props) {
  const u = incident.urgency
  const uKey = urgencyKey(incident)
  const lang = langLabel(incident.language)
  const isSms = incident.channel === 'sms'
  const isDemo = isDemoIncident(incident)
  const audio = isSms ? null : audioLine(incident)
  const stt = isSms ? null : sttLine(incident)
  const findingAddress =
    incident.lat != null &&
    incident.lon != null &&
    nowMs - incident.received_at * 1000 < ADDRESS_WAIT_MS
  const arrived = arrivedLabel(incident)

  return (
    <article
      className={`card card-urgency-${uKey} ${selected ? 'card-selected' : ''} ${flash ? 'card-flash' : ''} ${incident.resolved ? 'card-resolved' : ''}`}
      style={{ borderLeftColor: urgencyColor(u) }}
      onClick={() => onSelect(incident.incident_id)}
      tabIndex={0}
      role="button"
      aria-pressed={selected}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onSelect(incident.incident_id)
        }
      }}
    >
      <div className="card-top">
        <div className="card-badges">
          <span
            className="urgency-badge"
            style={{
              background: urgencySoftBg(u),
              color: urgencyColor(u),
              borderColor: urgencyColor(u),
            }}
          >
            {urgencyLabel(u)}
          </span>
          <span className="status-pill">{tierStatusLabel(incident.tier)}</span>
          {isSms && <span className="channel-badge channel-sms">SMS</span>}
          {isDemo && <span className="demo-badge">DEMO</span>}
          {incident.acked_at && (
            <span className="seen-badge" title={`Acknowledged ${incident.acked_at}`}>
              ✓ Seen {formatClockTime(incident.acked_at)}
            </span>
          )}
          {arrived && (
            <span className="arrived-badge" title={`Arrived ${incident.arrived_at}`}>
              🚑 {arrived}
            </span>
          )}
          {incident.resolved && <span className="resolved-badge">Resolved</span>}
          {isLiveTracking(incident, nowMs) && (
            <span className="live-badge" title="Live location updating">
              <span className="live-dot" aria-hidden="true" />
              LIVE
            </span>
          )}
        </div>
        <div className="card-top-right">
          <span className="card-time" title={`Incident ID: ${incident.incident_id}`}>
            <ClockIcon size={13} />
            <span>{relativeTime(incident.created_at, nowMs)}</span>
          </span>
          {onDelete && (
            <button
              type="button"
              className="btn-card-delete"
              title="Delete incident"
              aria-label={`Delete incident ${incident.incident_id}`}
              onClick={(e) => {
                e.stopPropagation()
                onDelete(incident.incident_id)
              }}
            >
              Delete
            </button>
          )}
        </div>
      </div>

      <h3 className="card-summary">
        {incident.tier === 0
          ? 'Emergency alert received — awaiting voice/text details'
          : incident.summary ?? categoryLabel(incident.incident_type)}
      </h3>

      {incident.urgency_reason && (
        <div className="urgency-reason">{incident.urgency_reason}</div>
      )}

      {incident.text && (
        <div className="card-text" lang={incident.language ?? undefined}>
          {lang && <span className="lang-chip">{lang}</span>}
          <span className="card-text-body">{incident.text}</span>
        </div>
      )}

      {incident.audio_url && (
        <div
          className="card-audio"
          onClick={(e) => e.stopPropagation()}
        >
          <span className="card-audio-label">Original voice recording</span>
          <audio
            className="card-audio-player"
            controls
            preload="none"
            src={resolveMediaUrl(incident.audio_url)}
          />
        </div>
      )}

      {(incident.caller_name || incident.emergency_contact) && (
        <div className="card-emergency-contact">
          <span className="contact-icon">🚨</span>
          <span className="contact-text">
            <strong>{incident.caller_name || 'Caller'}</strong>
            {incident.caller_mobile && ` (${incident.caller_mobile})`}
            {incident.emergency_contact && (
              <> • Alternate Accident Contact: <strong>{incident.emergency_contact}</strong></>
            )}
          </span>
        </div>
      )}

      <div className="card-facts">
        <span className="fact fact-category">
          {categoryLabel(incident.incident_type)}
        </span>
        {incident.injured_count != null && (
          <span className="fact fact-injured">
            Injured: {incident.injured_count}
          </span>
        )}
        <span className="fact fact-id">{incident.incident_id}</span>
      </div>

      <div className="tiers" aria-label={`Processing tier ${incident.tier} of 2`}>
        {TIER_STEPS.map((label, step) => (
          <div
            key={label}
            className={`tier-step ${incident.tier >= step ? 'tier-on' : 'tier-off'}`}
          >
            <span className="tier-dot" />
            <span>{label}</span>
          </div>
        ))}
      </div>

      <div className="card-meta">
        <div className="card-loc-row">
          <MapPinIcon size={14} className="meta-icon" />
          {incident.lat != null && incident.lon != null ? (
            <div className="card-loc">
              {incident.address ? (
                <span className="loc-address">{incident.address}</span>
              ) : (
                findingAddress && (
                  <span className="loc-address loc-address-pending">
                    Resolving address…
                  </span>
                )
              )}
              <div className="loc-coords">
                <code>
                  {incident.lat.toFixed(4)}, {incident.lon.toFixed(4)}
                </code>
                <a
                  className="osm-link"
                  href={osmLink(incident.lat, incident.lon)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                >
                  <span>Open in OpenStreetMap</span>
                  <ExternalLinkIcon size={12} />
                </a>
              </div>
            </div>
          ) : (
            <span className="loc-pending">GPS coordinates unavailable</span>
          )}
        </div>

        <div className="card-telemetry">
          <span>{isSms ? 'Channel: SMS webhook' : latencyLine(incident.tier_times)}</span>
          {audio && <span>{audio}</span>}
          {stt && <span>{stt}</span>}
        </div>
      </div>

      {(onMarkArrived || onToggleResolved) && (
        <div className="card-lifecycle" onClick={(e) => e.stopPropagation()}>
          {onMarkArrived && showArrivedButton(incident) && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onMarkArrived(incident.incident_id)}
            >
              Mark arrived
            </button>
          )}
          {onToggleResolved && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onToggleResolved(incident.incident_id)}
            >
              {resolveToggleLabel(incident)}
            </button>
          )}
        </div>
      )}
    </article>
  )
}
