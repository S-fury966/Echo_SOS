"""Reverse geocoding of incident coordinates via OpenStreetMap Nominatim.

This is a courteous client for the *public* Nominatim service and follows its
usage policy (https://operations.osmfoundation.org/policies/nominatim/):

  * a descriptive, non-default User-Agent carrying a contact address;
  * at most ONE request per second for the whole app (a single lock plus a
    minimum 1.1 s spacing between requests), never run in parallel;
  * an on-disk + in-memory cache so a place is never looked up twice;
  * a short negative cache so failures are not retried in a loop;
  * no bulk geocoding and no autocomplete.

It is strictly best-effort: any error returns None and it must never delay or
block the Tier 0/1/2 incident broadcasts (callers schedule it as a background
task). If NOMINATIM_CONTACT is empty, geocoding is disabled entirely.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import time
from pathlib import Path
from typing import Optional

import httpx

logger = logging.getLogger(__name__)

USER_AGENT_PRODUCT = "EchoSOS-Hackathon-Prototype/0.1"

# Nominatim asks for >= 1 s between requests; 1.1 s gives a little headroom.
MIN_INTERVAL_S = 1.1
REQUEST_TIMEOUT_S = 4.0
NEGATIVE_TTL_S = 60.0  # how long a failed lookup is remembered before retrying

# backend/data/geocode_cache.json (this file lives in backend/app/).
CACHE_FILE = Path(__file__).resolve().parent.parent / "data" / "geocode_cache.json"

# --- Indirections that tests may monkeypatch (fake clock / mock transport). ---
_clock = time.monotonic
_sleep = asyncio.sleep
# When set (tests), used as the AsyncClient transport so no real network is hit.
TRANSPORT: Optional[httpx.BaseTransport] = None

# --- Global single-flight rate limiter state. ---
_rate_lock = asyncio.Lock()
_last_request_ts = 0.0

# --- Cache state. ---
# Positive entries: {"short": str, "full": str}. Negative entries: None with an
# expiry tracked separately in _negative_until.
_cache: dict[str, Optional[dict]] = {}
_negative_until: dict[str, float] = {}
_cache_loaded = False

# --- De-dup of scheduled background lookups, keyed by incident_id -> coord key.
_scheduled: dict[str, str] = {}


def _contact() -> str:
    """The team contact (email or URL) put into the User-Agent. Empty = off."""
    return os.getenv("NOMINATIM_CONTACT", "").strip()


def geocoding_enabled() -> bool:
    """Geocoding runs only when enabled AND a contact address is configured."""
    return os.getenv("GEOCODING_ENABLED", "1") == "1" and bool(_contact())


def _base_url() -> str:
    return os.getenv("NOMINATIM_URL", "https://nominatim.openstreetmap.org").rstrip("/")


def _user_agent() -> str:
    return f"{USER_AGENT_PRODUCT} (contact: {_contact()})"


def coord_key(lat: float, lon: float) -> str:
    """Cache key: coordinates rounded to 4 decimals (~11 m)."""
    return f"{round(lat, 4):.4f},{round(lon, 4):.4f}"


def warn_if_disabled() -> None:
    """Log a single clear warning at startup when geocoding can't run."""
    if not _contact():
        logger.warning(
            "NOMINATIM_CONTACT is empty: reverse geocoding is DISABLED. "
            "Set NOMINATIM_CONTACT to your team's email or URL to enable it "
            "(required by the Nominatim usage policy)."
        )


def _load_cache() -> None:
    global _cache_loaded
    if _cache_loaded:
        return
    _cache_loaded = True
    try:
        raw = json.loads(CACHE_FILE.read_text("utf-8"))
        if isinstance(raw, dict):
            for k, v in raw.items():
                if isinstance(v, dict) and "full" in v:
                    _cache[k] = {"short": v.get("short", ""), "full": v.get("full", "")}
    except FileNotFoundError:
        pass
    except Exception as exc:  # noqa: BLE001 - a bad cache file must never crash us
        logger.warning("Could not read geocode cache %s: %s", CACHE_FILE, exc)


def _save_cache() -> None:
    """Persist only positive results (failures are in-memory negative cache)."""
    try:
        CACHE_FILE.parent.mkdir(parents=True, exist_ok=True)
        positive = {k: v for k, v in _cache.items() if v is not None}
        CACHE_FILE.write_text(json.dumps(positive, ensure_ascii=False, indent=0), "utf-8")
    except Exception as exc:  # noqa: BLE001 - best effort
        logger.warning("Could not write geocode cache %s: %s", CACHE_FILE, exc)


def format_address(data: dict) -> dict:
    """Build {short, full} from a Nominatim jsonv2 reverse response.

    short: road, neighbourhood/suburb, city/town/village, postcode (those that
    are present); falls back to display_name. full: display_name.
    """
    addr = data.get("address") or {}
    display = (data.get("display_name") or "").strip()
    road = addr.get("road")
    area = addr.get("neighbourhood") or addr.get("suburb")
    city = addr.get("city") or addr.get("town") or addr.get("village")
    postcode = addr.get("postcode")
    parts = [p for p in (road, area, city, postcode) if p]
    short = ", ".join(parts) if parts else display
    return {"short": short or display, "full": display}


async def _fetch(lat: float, lon: float, lang: str) -> Optional[dict]:
    """Perform exactly one rate-limited Nominatim request. Any error -> None."""
    global _last_request_ts
    url = f"{_base_url()}/reverse"
    params = {
        "format": "jsonv2",
        "addressdetails": "1",
        "zoom": "18",
        "lat": f"{lat}",
        "lon": f"{lon}",
    }
    headers = {"User-Agent": _user_agent(), "Accept-Language": lang or "en"}

    # Serialize every request and enforce the minimum spacing under the lock, so
    # the whole app makes at most one request per ~1.1 s and never in parallel.
    async with _rate_lock:
        wait = _last_request_ts + MIN_INTERVAL_S - _clock()
        if wait > 0:
            await _sleep(wait)
        try:
            async with httpx.AsyncClient(
                transport=TRANSPORT, timeout=REQUEST_TIMEOUT_S
            ) as client:
                resp = await client.get(url, params=params, headers=headers)
            resp.raise_for_status()
            return format_address(resp.json())
        except Exception as exc:  # noqa: BLE001 - one attempt, no retries
            logger.info("Reverse geocode failed for %s,%s: %r", lat, lon, exc)
            return None
        finally:
            _last_request_ts = _clock()


async def reverse_geocode(lat: float, lon: float, lang: str = "en") -> Optional[dict]:
    """Reverse geocode (lat, lon) to {short, full}, or None.

    Disabled (no contact / GEOCODING_ENABLED=0) -> None with no request.
    Cached (positive or within the negative TTL) -> no request.
    """
    if not geocoding_enabled():
        return None
    _load_cache()
    key = coord_key(lat, lon)

    if key in _cache:
        return _cache[key]  # positive hit
    neg = _negative_until.get(key)
    if neg is not None:
        if _clock() < neg:
            return None  # negative cache still fresh: don't retry
        del _negative_until[key]  # expired: allow a fresh attempt

    result = await _fetch(lat, lon, lang)
    if result is None:
        _negative_until[key] = _clock() + NEGATIVE_TTL_S
        return None
    _cache[key] = result
    _save_cache()
    return result


async def _geocode_and_broadcast(store, manager, incident_id: str, lat: float,
                                 lon: float, lang: str) -> None:
    """Background worker: look up the address and broadcast the enriched incident."""
    key = coord_key(lat, lon)
    try:
        result = await reverse_geocode(lat, lon, lang)
        if result is None:
            # Allow a later coordinate-bearing packet to try again (the negative
            # cache still prevents an immediate network retry).
            _scheduled.pop(incident_id, None)
            return
        incident = store.get(incident_id)
        if incident is None:
            return
        # The incident may have moved; only apply if coords still match.
        if incident.lat is None or incident.lon is None:
            return
        if coord_key(incident.lat, incident.lon) != key:
            return
        incident.address = result["short"]
        incident.address_full = result["full"]
        store.upsert(incident)
        await manager.broadcast(
            {"type": "incident_update", "incident": incident.model_dump()}
        )
    except Exception as exc:  # noqa: BLE001 - never let a bg task crash the loop
        logger.info("Geocode task error for %s: %s", incident_id, exc)
        _scheduled.pop(incident_id, None)


def schedule_geocode(store, manager, incident) -> None:
    """Kick off a background reverse-geocode for `incident` if it's worth doing.

    Non-blocking: returns immediately (creates an asyncio task), so it never
    delays the Tier 0/1/2 broadcasts. No-op when geocoding is disabled, the
    incident has no coordinates, or its address was already resolved/in-flight
    for the same rounded coordinates.
    """
    if not geocoding_enabled():
        return
    if incident.lat is None or incident.lon is None:
        return
    key = coord_key(incident.lat, incident.lon)
    if _scheduled.get(incident.incident_id) == key:
        return  # already resolved or in flight for these rounded coordinates
    _scheduled[incident.incident_id] = key
    lang = os.getenv("ADDRESS_LANG", "en")
    try:
        asyncio.create_task(
            _geocode_and_broadcast(
                store, manager, incident.incident_id,
                incident.lat, incident.lon, lang,
            )
        )
    except RuntimeError:
        # No running loop (e.g. called outside async context): skip silently.
        _scheduled.pop(incident.incident_id, None)
