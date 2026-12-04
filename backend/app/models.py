"""Pydantic data models for EchoSOS."""

from __future__ import annotations

from typing import Optional

from pydantic import BaseModel, Field


class LocationPoint(BaseModel):
    """One live-location fix pushed by the phone while an incident is active."""

    lat: float
    lon: float
    accuracy: Optional[float] = None  # metres, if the device reported it
    ts: float  # client timestamp (ms since epoch); used to drop out-of-order pings


class LocationIn(LocationPoint):
    """Request body for POST /api/incidents/{id}/location (same shape)."""


class Incident(BaseModel):
    """A single emergency incident, built up across escalating tiers."""

    incident_id: str  # client-supplied, stable across retries/tiers
    # Optional: an incident may first arrive as text if the Tier 0 packet was lost.
    lat: Optional[float] = None
    lon: Optional[float] = None
    device_id: str
    created_at: float  # client unix timestamp (seconds)
    received_at: float  # server unix timestamp (seconds)
    seq: int  # last accepted sequence number
    tier: int  # highest tier received so far
    channel: str = "app"  # "app" (phone pipeline) or "sms" (low-bandwidth gateway)
    # Server timestamps keyed "t0"/"t1"/"t2", set when each tier is first reached
    # (used later for a latency benchmark).
    tier_times: dict[str, float] = Field(default_factory=dict)

    # Richer fields filled in by later tiers (all optional for now).
    text: Optional[str] = None
    language: Optional[str] = None
    incident_type: Optional[str] = None
    injured_count: Optional[int] = None
    urgency: Optional[str] = None  # "low" | "medium" | "high"
    urgency_reason: Optional[str] = None  # which rule set the urgency
    summary: Optional[str] = None

    # Voice-pipeline telemetry (set by POST /api/voice).
    audio_bytes: Optional[int] = None  # size of the uploaded clip
    stt_ms: Optional[int] = None  # time spent transcribing (ms)
    stt_provider: Optional[str] = None  # which STT provider transcribed it

    # Tier 3: stored original recording (set when STORE_AUDIO=1).
    audio_url: Optional[str] = None  # "/api/audio/<incident_id>" to replay it
    audio_mime: Optional[str] = None  # media type of the stored clip

    # Human-readable address for lat/lon (filled in later by reverse geocoding).
    address: Optional[str] = None  # short, readable line
    address_full: Optional[str] = None  # Nominatim display_name

    # Responder acknowledgement: ISO-8601 UTC timestamp set the first time the
    # control room opens this incident. Stored as a string so it serializes
    # cleanly over the dashboard WebSocket (which uses plain json.dumps). Once
    # set it is never cleared by later voice/text/location packets.
    acked_at: Optional[str] = None

    # Incident lifecycle (operator-driven, independent of the packet pipeline).
    # Timestamps are ISO-8601 UTC strings for the same JSON-serialization reason
    # as acked_at above.
    arrived_at: Optional[str] = None  # responder on scene; set once (idempotent)
    resolved: bool = False
    resolved_at: Optional[str] = None  # when the incident was marked resolved
    # Seconds from the caller's created_at to arrived_at, computed server-side so
    # the dashboard needs no clock math. Set when arrived_at is first recorded.
    response_seconds: Optional[float] = None

    # Live location tracking (online case). live_location is the latest fix;
    # location_history is a bounded trail (newest last, capped in the endpoint)
    # the dashboard draws as a path to show direction of movement.
    live_location: Optional[LocationPoint] = None
    location_history: list[LocationPoint] = Field(default_factory=list)

    # Registered user & emergency contact details
    caller_name: Optional[str] = None
    caller_mobile: Optional[str] = None
    emergency_contact: Optional[str] = None  # alternate number in case of accidents


class AlertIn(BaseModel):
    """Tier 0 'instant alert' request body sent by the phone.

    lat/lon are optional: GPS may be denied or slow, so the alert can go out
    without coordinates and have them filled in by a later packet.
    """

    incident_id: str
    lat: Optional[float] = None
    lon: Optional[float] = None
    device_id: str
    created_at: float  # client unix timestamp (seconds)
    seq: int
    caller_name: Optional[str] = None
    caller_mobile: Optional[str] = None
    emergency_contact: Optional[str] = None


class TextIn(BaseModel):
    """Tier 1 text packet (e.g. a transcribed low-bit voice message)."""

    incident_id: str
    device_id: str
    text: str
    language: str = "en"  # one of "en", "hi", "kn"
    seq: int
    created_at: float  # client unix timestamp (seconds)
    lat: Optional[float] = None
    lon: Optional[float] = None
    caller_name: Optional[str] = None
    caller_mobile: Optional[str] = None
    emergency_contact: Optional[str] = None
