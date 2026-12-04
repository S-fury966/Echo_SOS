"""Shared incident pipeline: Tier 1 (text) + Tier 2 (extraction) broadcasts.

Both POST /api/text and POST /api/voice funnel through process_text() so the
tiering, out-of-order protection and broadcast behaviour stay identical.
"""

from __future__ import annotations

import time
from typing import Optional

from . import geocode
from .extraction import extract
from .models import Incident, TextIn


def _fill_coords(incident: Incident, lat: Optional[float],
                 lon: Optional[float]) -> bool:
    """Fill lat/lon only when missing; never overwrite with null.

    Returns True if a coordinate was newly set.
    """
    changed = False
    if incident.lat is None and lat is not None:
        incident.lat = lat
        changed = True
    if incident.lon is None and lon is not None:
        incident.lon = lon
        changed = True
    return changed


async def process_text(store, manager, payload: TextIn,
                       *, extra_fields: Optional[dict] = None) -> Incident:
    """Apply a text packet to the store and broadcast tiers 1 then 2.

    - Unknown incident_id -> create it with tier 0 semantics (lat/lon if given).
    - Stale packets (seq lower than stored) are ignored entirely.
    - Otherwise: store text/language, advance to tier 1 (record t1) and
      broadcast; then run extract(), advance to tier 2 (record t2) and
      broadcast again. The tier never decreases.

    `extra_fields` are stamped onto the incident before the tier-1 broadcast
    (used by the voice endpoint for audio_bytes / stt_ms / stt_provider so the
    dashboard sees them from the first update).

    Idempotent: a repeated identical request creates no duplicates and does not
    move the tier backwards.
    """
    existing = store.get(payload.incident_id)

    if existing is None:
        # No prior alert: create the incident at tier 0 from this packet.
        now = time.time()
        incident = Incident(
            incident_id=payload.incident_id,
            lat=payload.lat,
            lon=payload.lon,
            device_id=payload.device_id,
            created_at=payload.created_at,
            received_at=now,
            seq=payload.seq,
            tier=0,
            tier_times={"t0": now},
            caller_name=payload.caller_name,
            caller_mobile=payload.caller_mobile,
            emergency_contact=payload.emergency_contact,
        )
        store.upsert(incident)
    else:
        incident = existing
        # Backfill coordinates from this packet even if it is stale / a
        # duplicate / lower tier (never overwriting existing coords with null).
        coords_filled = _fill_coords(incident, payload.lat, payload.lon)
        # Out-of-order protection: ignore stale packets for everything else,
        # but still publish (and geocode) a late coordinate fill.
        if payload.seq < incident.seq:
            if coords_filled:
                incident.received_at = time.time()
                store.upsert(incident)
                await manager.broadcast(
                    {"type": "incident_update", "incident": incident.model_dump()}
                )
                geocode.schedule_geocode(store, manager, incident)
            return incident
        incident.seq = payload.seq

    # Stamp any extra telemetry so it rides along with the tier-1 broadcast.
    if extra_fields:
        for key, value in extra_fields.items():
            setattr(incident, key, value)

    # --- Tier 1: record the raw text, broadcast immediately. ---
    incident.text = payload.text
    incident.language = payload.language
    # Fill coordinates only if we didn't already have them (never overwrite).
    _fill_coords(incident, payload.lat, payload.lon)
    if incident.caller_name is None and payload.caller_name is not None:
        incident.caller_name = payload.caller_name
    if incident.caller_mobile is None and payload.caller_mobile is not None:
        incident.caller_mobile = payload.caller_mobile
    if incident.emergency_contact is None and payload.emergency_contact is not None:
        incident.emergency_contact = payload.emergency_contact
    now = time.time()
    incident.received_at = now
    if incident.tier < 1:
        incident.tier = 1  # tier never decreases
    incident.tier_times.setdefault("t1", now)  # record only on first reach
    store.upsert(incident)
    await manager.broadcast({"type": "incident_update", "incident": incident.model_dump()})

    # --- Tier 2: rule-based extraction, broadcast again. ---
    fields = extract(payload.text, payload.language)
    incident.incident_type = fields["incident_type"]
    incident.injured_count = fields["injured_count"]
    incident.urgency = fields["urgency"]
    incident.urgency_reason = fields["urgency_reason"]
    incident.summary = fields["summary"]
    now = time.time()
    incident.received_at = now
    if incident.tier < 2:
        incident.tier = 2
    incident.tier_times.setdefault("t2", now)
    store.upsert(incident)
    await manager.broadcast({"type": "incident_update", "incident": incident.model_dump()})

    # Best-effort: enrich with a human-readable address in the background. This
    # never delays the tier broadcasts above (it just schedules a task).
    geocode.schedule_geocode(store, manager, incident)

    return incident
