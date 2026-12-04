import type { Incident } from '../types'
import { resolveMediaUrl } from '../lib/api'
import {
  audioLine,
  categoryLabel,
  formatClockTime,
  formatExactTimestamp,
  langLabel,
  languageFullName,
  osmLink,
  relativeTime,
  sttLine,
  tierStatusLabel,
  urgencyColor,
  urgencyLabel,
  urgencySoftBg,
} from '../lib/format'
import { buildTimelineEvents, isDemoIncident } from '../lib/incidents'
import {
  CloseIcon,
  ExternalLinkIcon,
  InfoIcon,
  MapPinIcon,
} from './Icons'

interface Props {
  incident: Incident
  nowMs: number
  onClose: () => void
  onFocusMap: (id: string) => void
  onDelete?: (id: string) => void
}

export function IncidentDetailsPanel({
  incident,
  nowMs,
  onClose,
  onFocusMap,
  onDelete,
}: Props) {
  const hasCoords =
    incident.lat != null &&
    incident.lon != null &&
    Number.isFinite(incident.lat) &&
    Number.isFinite(incident.lon)
  const timeline = buildTimelineEvents(incident)
  const isDemo = isDemoIncident(incident)
  const audio = audioLine(incident)
  const stt = sttLine(incident)

  return (
    <aside className="details-panel" aria-label="Selected incident details">
      <div className="details-header">
        <div className="details-header-badges">
          <span
            className="urgency-badge"
            style={{
              background: urgencySoftBg(incident.urgency),
              color: urgencyColor(incident.urgency),
              borderColor: urgencyColor(incident.urgency),
            }}
          >
            {urgencyLabel(incident.urgency)}
          </span>
          <span className="status-pill">{tierStatusLabel(incident.tier)}</span>
          <span className="channel-badge">
            {incident.channel.toUpperCase()}
          </span>
          {isDemo && <span className="demo-badge">DEMO</span>}
          {incident.acked_at && (
            <span className="seen-badge" title={`Acknowledged ${incident.acked_at}`}>
              ✓ Seen {formatClockTime(incident.acked_at)}
            </span>
          )}
        </div>
        <div className="details-header-actions">
          {onDelete && (
            <button
              type="button"
              className="btn-card-delete"
              onClick={() => onDelete(incident.incident_id)}
              aria-label="Delete incident"
            >
              Delete
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close incident details"
          >
            <CloseIcon size={18} />
          </button>
        </div>
      </div>

      <div className="details-scroll">
        <div className="details-title-block">
          <div className="details-id">ID: {incident.incident_id}</div>
          <h2 className="details-title">
            {incident.tier === 0
              ? 'Alert received — awaiting voice/text details'
              : incident.summary ?? categoryLabel(incident.incident_type)}
          </h2>
          <div className="details-submeta">
            <span>Created {formatExactTimestamp(incident.created_at)}</span>
            <span>·</span>
            <span>Updated {relativeTime(incident.received_at, nowMs)}</span>
          </div>
        </div>

        {/* Original Emergency Message (never overwritten) */}
        <section className="detail-section">
          <div className="detail-section-head">
            <h4>Original Emergency Message</h4>
            <span className="lang-pill">
              {languageFullName(incident.language)}
              {langLabel(incident.language) ? ` (${langLabel(incident.language)})` : ''}
            </span>
          </div>
          {incident.text ? (
            <blockquote
              className="original-message-box"
              lang={incident.language ?? undefined}
            >
              {incident.text}
            </blockquote>
          ) : (
            <div className="detail-muted-box">
              No voice transcript or text packet received yet (Tier {incident.tier}).
            </div>
          )}
          <p className="detail-note">
            Original message is preserved verbatim. Extracted classification and English summary are displayed separately below.
          </p>
        </section>

        {/* Extracted Classification & Summary */}
        <section className="detail-section">
          <div className="detail-section-head">
            <h4>Extracted Classification</h4>
          </div>
          <dl className="detail-kv-grid">
            <div className="detail-kv">
              <dt>Category</dt>
              <dd>{categoryLabel(incident.incident_type)}</dd>
            </div>
            <div className="detail-kv">
              <dt>Urgency</dt>
              <dd style={{ color: urgencyColor(incident.urgency), fontWeight: 700 }}>
                {urgencyLabel(incident.urgency)}
              </dd>
            </div>
            <div className="detail-kv">
              <dt>Injured Count</dt>
              <dd>{incident.injured_count != null ? incident.injured_count : 'Not reported'}</dd>
            </div>
            <div className="detail-kv">
              <dt>Device / Sender</dt>
              <dd className="mono">{incident.device_id}</dd>
            </div>
            <div className="detail-kv">
              <dt>Created At</dt>
              <dd>{formatExactTimestamp(incident.created_at)}</dd>
            </div>
            <div className="detail-kv">
              <dt>Last Received</dt>
              <dd>{formatExactTimestamp(incident.received_at)}</dd>
            </div>
          </dl>
          <div className="detail-extracted-line">
            <strong>English summary:</strong>{' '}
            {incident.summary ?? <span className="muted-inline">Not yet extracted</span>}
          </div>
          <div className="detail-extracted-line">
            <strong>Urgency reason:</strong>{' '}
            {incident.urgency_reason ?? <span className="muted-inline">Not yet classified</span>}
          </div>
        </section>

        {/* Audio & STT Telemetry if present */}
        {(incident.audio_url || audio || stt) && (
          <section className="detail-section">
            <div className="detail-section-head">
              <h4>Voice &amp; Speech-to-Text</h4>
            </div>
            {incident.audio_url && (
              <audio
                className="card-audio-player"
                controls
                preload="none"
                src={resolveMediaUrl(incident.audio_url)}
              />
            )}
            {(audio || stt) && (
              <div className="detail-telemetry-chips">
                {audio && <span className="fact">{audio}</span>}
                {stt && <span className="fact">{stt}</span>}
              </div>
            )}
          </section>
        )}

        {/* Location */}
        <section className="detail-section">
          <div className="detail-section-head">
            <h4>Location &amp; Coordinates</h4>
            {hasCoords && (
              <button
                type="button"
                className="btn-link"
                onClick={() => onFocusMap(incident.incident_id)}
              >
                <MapPinIcon size={14} />
                <span>Focus on map</span>
              </button>
            )}
          </div>
          {hasCoords ? (
            <div className="detail-location-card">
              <div className="detail-address">
                {incident.address_full ?? incident.address ?? (
                  <span className="muted-inline">Address unavailable / not resolved</span>
                )}
              </div>
              <div className="detail-coords-row">
                <span>
                  Lat: <code>{(incident.lat as number).toFixed(6)}</code>
                </span>
                <span>
                  Lon: <code>{(incident.lon as number).toFixed(6)}</code>
                </span>
              </div>
              <a
                className="osm-link"
                href={osmLink(incident.lat as number, incident.lon as number)}
                target="_blank"
                rel="noopener noreferrer"
              >
                <span>Open in OpenStreetMap</span>
                <ExternalLinkIcon size={13} />
              </a>
            </div>
          ) : (
            <div className="detail-muted-box">
              Coordinates unavailable for this incident. Listed without placing a map marker.
            </div>
          )}
        </section>

        {/* Timeline */}
        <section className="detail-section">
          <div className="detail-section-head">
            <h4>Incident Timeline</h4>
          </div>
          {timeline.length > 0 ? (
            <ol className="timeline">
              {timeline.map((ev) => (
                <li key={ev.id} className="timeline-item">
                  <span className="timeline-dot" />
                  <div className="timeline-content">
                    <div className="timeline-row">
                      <strong className="timeline-label">{ev.label}</strong>
                      <span className="timeline-time">
                        {formatExactTimestamp(ev.timestampSec)}
                        {ev.deltaSec !== undefined ? ` (+${ev.deltaSec.toFixed(1)}s)` : ''}
                      </span>
                    </div>
                    <div className="timeline-detail">{ev.detail}</div>
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <div className="detail-muted-box">No backend timeline timestamps recorded yet.</div>
          )}
        </section>

        {/* Operator acknowledgement */}
        <section className="detail-section">
          <div className="detail-section-head">
            <h4>Operator Acknowledgment</h4>
          </div>
          {incident.acked_at ? (
            <div className="ack-status-box ack-status-seen">
              <span className="seen-badge">✓ Seen</span>
              <div>
                The sender has been notified that the control room has seen this
                alert.
                <div className="ack-status-time">
                  Acknowledged at {formatExactTimestamp(new Date(incident.acked_at).getTime() / 1000)}
                </div>
              </div>
            </div>
          ) : (
            <div className="ack-status-box">
              <InfoIcon size={16} className="notice-icon" />
              <div>
                Not yet acknowledged. Opening this incident marks it as seen and
                notifies the sender automatically.
              </div>
            </div>
          )}
        </section>
      </div>
    </aside>
  )
}
