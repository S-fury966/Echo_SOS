"""In-memory incident store (no database yet)."""

from __future__ import annotations

from typing import Dict, List, Optional

from .models import Incident


class IncidentStore:
    """Thread-unsafe, process-local store keyed by incident_id.

    Good enough for the hackathon prototype; swap for a DB later.
    """

    def __init__(self) -> None:
        # Preserves insertion order (Python 3.7+ dict ordering).
        self._incidents: Dict[str, Incident] = {}

    def get(self, incident_id: str) -> Optional[Incident]:
        """Return the incident, or None if unknown."""
        return self._incidents.get(incident_id)

    def upsert(self, incident: Incident) -> Incident:
        """Insert or replace an incident, returning what was stored."""
        self._incidents[incident.incident_id] = incident
        return incident

    def delete(self, incident_id: str) -> Optional[Incident]:
        """Remove and return an incident, or None if unknown."""
        return self._incidents.pop(incident_id, None)

    def all_newest_first(self) -> List[Incident]:
        """Return every incident, most recently received first."""
        return sorted(
            self._incidents.values(),
            key=lambda i: i.received_at,
            reverse=True,
        )


# Single shared store instance for the app process.
store = IncidentStore()
