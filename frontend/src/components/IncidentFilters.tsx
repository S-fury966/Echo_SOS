import type { IncidentFiltersState, SortMode } from '../types'
import { CloseIcon, SearchIcon } from './Icons'

interface Props {
  filters: IncidentFiltersState
  categories: string[]
  languages: string[]
  visibleCount: number
  totalCount: number
  onChange: (next: IncidentFiltersState) => void
  onClear: () => void
}

export function IncidentFilters({
  filters,
  categories,
  languages,
  visibleCount,
  totalCount,
  onChange,
  onClear,
}: Props) {
  const hasActiveFilter =
    filters.search.trim() !== '' ||
    filters.urgency !== 'all' ||
    filters.category !== 'all' ||
    filters.language !== 'all' ||
    filters.status !== 'active'

  return (
    <div className="filters-bar" aria-label="Filter and search incidents">
      <div className="search-field">
        <SearchIcon size={16} className="search-icon" />
        <input
          type="search"
          className="search-input"
          placeholder="Search message, summary, address, ID…"
          value={filters.search}
          onChange={(e) => onChange({ ...filters, search: e.target.value })}
          aria-label="Search incidents"
        />
        {filters.search && (
          <button
            type="button"
            className="search-clear"
            onClick={() => onChange({ ...filters, search: '' })}
            aria-label="Clear search"
          >
            <CloseIcon size={14} />
          </button>
        )}
      </div>

      <div className="filter-selects">
        <select
          className="filter-select"
          aria-label="Filter by urgency"
          value={filters.urgency}
          onChange={(e) => onChange({ ...filters, urgency: e.target.value })}
        >
          <option value="all">All Urgencies</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
          <option value="unknown">Pending</option>
        </select>

        <select
          className="filter-select"
          aria-label="Filter by status"
          value={filters.status}
          onChange={(e) =>
            onChange({ ...filters, status: e.target.value as IncidentFiltersState['status'] })
          }
        >
          <option value="active">Active</option>
          <option value="resolved">Resolved</option>
          <option value="all">All Statuses</option>
        </select>

        <select
          className="filter-select"
          aria-label="Filter by category"
          value={filters.category}
          onChange={(e) => onChange({ ...filters, category: e.target.value })}
        >
          <option value="all">All Categories</option>
          {categories.map((cat) => (
            <option key={cat} value={cat}>
              {cat === 'unclassified'
                ? 'Unclassified'
                : cat.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
            </option>
          ))}
        </select>

        <select
          className="filter-select"
          aria-label="Filter by language"
          value={filters.language}
          onChange={(e) => onChange({ ...filters, language: e.target.value })}
        >
          <option value="all">All Languages</option>
          {languages.map((lang) => (
            <option key={lang} value={lang}>
              {lang === 'en'
                ? 'English (EN)'
                : lang === 'hi'
                  ? 'Hindi (HI)'
                  : lang === 'kn'
                    ? 'Kannada (KN)'
                    : lang.toUpperCase()}
            </option>
          ))}
        </select>

        <select
          className="filter-select"
          aria-label="Sort incidents"
          value={filters.sort}
          onChange={(e) => onChange({ ...filters, sort: e.target.value as SortMode })}
        >
          <option value="urgency">Sort: Urgency</option>
          <option value="newest">Sort: Newest</option>
        </select>
      </div>

      <div className="filters-meta">
        <span>
          Showing <strong>{visibleCount}</strong> of <strong>{totalCount}</strong>
        </span>
        {hasActiveFilter && (
          <button type="button" className="btn-link" onClick={onClear}>
            Clear filters
          </button>
        )}
      </div>
    </div>
  )
}
