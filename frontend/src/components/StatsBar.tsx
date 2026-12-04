import type { IncidentStats } from '../lib/incidents'

interface Props {
  stats: IncidentStats
  activeUrgency: string
  onToggleUrgency: (urgency: string) => void
}

export function StatsBar({ stats, activeUrgency, onToggleUrgency }: Props) {
  return (
    <section className="stats-grid" aria-label="Incident statistics">
      <button
        type="button"
        className={`stat-card ${activeUrgency === 'all' ? 'stat-card-active' : ''}`}
        onClick={() => onToggleUrgency('all')}
        aria-pressed={activeUrgency === 'all'}
      >
        <span className="stat-label">Total Incidents</span>
        <strong className="stat-value">{stats.total}</strong>
        <span className="stat-sub">{stats.located} with GPS</span>
      </button>

      <button
        type="button"
        className={`stat-card stat-card-high ${activeUrgency === 'high' ? 'stat-card-active' : ''}`}
        onClick={() => onToggleUrgency(activeUrgency === 'high' ? 'all' : 'high')}
        aria-pressed={activeUrgency === 'high'}
      >
        <span className="stat-label">High Urgency</span>
        <strong className="stat-value stat-value-high">{stats.high}</strong>
        <span className="stat-sub">Immediate triage</span>
      </button>

      <button
        type="button"
        className={`stat-card stat-card-medium ${activeUrgency === 'medium' ? 'stat-card-active' : ''}`}
        onClick={() => onToggleUrgency(activeUrgency === 'medium' ? 'all' : 'medium')}
        aria-pressed={activeUrgency === 'medium'}
      >
        <span className="stat-label">Medium Urgency</span>
        <strong className="stat-value stat-value-medium">{stats.medium}</strong>
        <span className="stat-sub">Priority dispatch</span>
      </button>

      <button
        type="button"
        className={`stat-card stat-card-low ${activeUrgency === 'low' ? 'stat-card-active' : ''}`}
        onClick={() => onToggleUrgency(activeUrgency === 'low' ? 'all' : 'low')}
        aria-pressed={activeUrgency === 'low'}
      >
        <span className="stat-label">Low Urgency</span>
        <strong className="stat-value stat-value-low">{stats.low}</strong>
        <span className="stat-sub">Standard queue</span>
      </button>

      <div className="stat-card stat-card-static">
        <span className="stat-label">Active Incidents</span>
        <strong className="stat-value stat-value-teal">{stats.active}</strong>
        <span className="stat-sub">
          {stats.pending > 0 ? `${stats.pending} awaiting details` : 'All tracked live'}
        </span>
      </div>
    </section>
  )
}
