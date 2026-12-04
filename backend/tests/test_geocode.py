"""Tests for reverse geocoding (Nominatim). No real network: httpx is mocked
via an httpx.MockTransport, and the clock/sleep are faked for timing tests."""

import asyncio
import time

import httpx
import pytest

import backend.app.geocode as geocode
from backend.app.models import Incident, TextIn
from backend.app.pipeline import process_text

SAMPLE = {
    "display_name": "100 Feet Road, Indiranagar, Bengaluru, Karnataka, 560038, India",
    "address": {
        "road": "100 Feet Road",
        "suburb": "Indiranagar",
        "city": "Bengaluru",
        "state": "Karnataka",
        "postcode": "560038",
        "country": "India",
    },
}


@pytest.fixture(autouse=True)
def _reset(tmp_path, monkeypatch):
    """Clean module state + isolated cache file + a configured contact."""
    monkeypatch.setenv("NOMINATIM_CONTACT", "team@example.org")
    monkeypatch.setenv("GEOCODING_ENABLED", "1")
    monkeypatch.setenv("ADDRESS_LANG", "en")
    monkeypatch.setattr(geocode, "CACHE_FILE", tmp_path / "geocode_cache.json")
    geocode._cache.clear()
    geocode._negative_until.clear()
    geocode._scheduled.clear()
    geocode._cache_loaded = False
    geocode._last_request_ts = 0.0
    geocode._rate_lock = asyncio.Lock()
    geocode._clock = time.monotonic
    geocode._sleep = asyncio.sleep
    geocode.TRANSPORT = None
    yield
    geocode.TRANSPORT = None


def _mock(json_body=None, status=200, raises=None):
    """Install a MockTransport; returns a dict tracking calls + headers."""
    state = {"n": 0, "headers": []}

    def handler(request: httpx.Request) -> httpx.Response:
        state["n"] += 1
        state["headers"].append(request.headers)
        if raises is not None:
            raise raises
        return httpx.Response(status, json=json_body if json_body is not None else SAMPLE)

    geocode.TRANSPORT = httpx.MockTransport(handler)
    return state


# ---------------------------------------------------------------- formatting

def test_format_address_from_sample_json():
    out = geocode.format_address(SAMPLE)
    assert out["short"] == "100 Feet Road, Indiranagar, Bengaluru, 560038"
    assert out["full"] == SAMPLE["display_name"]


def test_format_address_falls_back_to_display_name():
    out = geocode.format_address({"display_name": "Somewhere", "address": {}})
    assert out["short"] == "Somewhere"
    assert out["full"] == "Somewhere"


# ---------------------------------------------------------------- user-agent

def test_user_agent_carries_contact():
    state = _mock()
    out = asyncio.run(geocode.reverse_geocode(12.9352, 77.6245, "en"))
    assert out["short"].startswith("100 Feet Road")
    assert state["n"] == 1
    ua = state["headers"][0]["user-agent"]
    assert "EchoSOS-Hackathon-Prototype/0.1" in ua
    assert "team@example.org" in ua
    # Never the default httpx UA.
    assert "python-httpx" not in ua.lower()
    assert state["headers"][0]["accept-language"] == "en"


# ---------------------------------------------------------------- disabled

def test_disabled_without_contact_makes_no_request(monkeypatch):
    monkeypatch.setenv("NOMINATIM_CONTACT", "")
    state = _mock()
    out = asyncio.run(geocode.reverse_geocode(12.9352, 77.6245, "en"))
    assert out is None
    assert state["n"] == 0  # no request attempted


# ---------------------------------------------------------------- caching

def test_same_rounded_coords_hit_cache_once():
    state = _mock()

    async def run():
        a = await geocode.reverse_geocode(12.93521, 77.62452, "en")
        b = await geocode.reverse_geocode(12.93519, 77.62448, "en")  # rounds the same
        return a, b

    a, b = asyncio.run(run())
    assert a == b
    assert state["n"] == 1  # second lookup served from cache


# ---------------------------------------------------------------- rate limit

def test_requests_are_spaced_by_at_least_one_second():
    state = _mock()
    fake = {"t": 1000.0}
    sleeps = []

    async def fake_sleep(d):
        sleeps.append(d)
        fake["t"] += d

    geocode._clock = lambda: fake["t"]
    geocode._sleep = fake_sleep

    async def run():
        await geocode.reverse_geocode(12.9000, 77.6000, "en")
        await geocode.reverse_geocode(12.9500, 77.6500, "en")  # different place

    asyncio.run(run())
    assert state["n"] == 2
    assert sleeps, "second request should have waited"
    assert max(sleeps) >= 1.0


# ---------------------------------------------------------------- failures

def test_http_error_returns_none_and_is_negative_cached():
    state = _mock(status=500)

    async def run():
        a = await geocode.reverse_geocode(12.9352, 77.6245, "en")
        b = await geocode.reverse_geocode(12.9352, 77.6245, "en")
        return a, b

    a, b = asyncio.run(run())
    assert a is None and b is None
    assert state["n"] == 1  # second call short-circuited by the negative cache


def test_timeout_returns_none():
    state = _mock(raises=httpx.ReadTimeout("slow"))
    out = asyncio.run(geocode.reverse_geocode(12.9352, 77.6245, "en"))
    assert out is None
    assert state["n"] == 1


def test_negative_cache_expires():
    state = _mock(status=500)
    fake = {"t": 1000.0}
    geocode._clock = lambda: fake["t"]

    async def fast_sleep(d):
        fake["t"] += d

    geocode._sleep = fast_sleep

    asyncio.run(geocode.reverse_geocode(12.9352, 77.6245, "en"))
    assert state["n"] == 1
    fake["t"] += geocode.NEGATIVE_TTL_S + 1  # let the negative entry expire
    asyncio.run(geocode.reverse_geocode(12.9352, 77.6245, "en"))
    assert state["n"] == 2  # retried after the TTL


# ------------------------------------------------ pipeline integration order

class _FakeStore:
    def __init__(self):
        self.d = {}

    def get(self, iid):
        return self.d.get(iid)

    def upsert(self, inc):
        self.d[inc.incident_id] = inc


class _FakeManager:
    def __init__(self):
        self.msgs = []

    async def broadcast(self, msg):
        self.msgs.append(msg)


def test_pipeline_tier_order_unchanged_and_address_arrives_later():
    _mock()
    # Make the rate limiter instant for the test.
    geocode._sleep = lambda d: asyncio.sleep(0)

    store = _FakeStore()
    manager = _FakeManager()
    payload = TextIn(
        incident_id="geo-1", device_id="d1", text="accident, 2 injured",
        language="en", seq=1, created_at=time.time(),
        lat=12.9352, lon=77.6245,
    )

    async def run():
        await process_text(store, manager, payload)
        # Drain the background geocode task scheduled by the pipeline.
        pending = [t for t in asyncio.all_tasks() if t is not asyncio.current_task()]
        if pending:
            await asyncio.gather(*pending)

    asyncio.run(run())

    # Tier 1 then Tier 2 broadcast first, neither carrying an address...
    assert len(manager.msgs) == 3
    assert manager.msgs[0]["incident"]["tier"] == 1
    assert manager.msgs[0]["incident"]["address"] is None
    assert manager.msgs[1]["incident"]["tier"] == 2
    assert manager.msgs[1]["incident"]["address"] is None
    # ...and the address lands as a separate, later broadcast.
    assert manager.msgs[2]["incident"]["address"] == "100 Feet Road, Indiranagar, Bengaluru, 560038"
    assert store.d["geo-1"].address_full == SAMPLE["display_name"]


def test_pipeline_skips_geocode_when_no_coords():
    _mock()
    store = _FakeStore()
    manager = _FakeManager()
    payload = TextIn(
        incident_id="geo-2", device_id="d1", text="accident", language="en",
        seq=1, created_at=time.time(),  # no lat/lon
    )

    async def run():
        await process_text(store, manager, payload)
        pending = [t for t in asyncio.all_tasks() if t is not asyncio.current_task()]
        if pending:
            await asyncio.gather(*pending)

    asyncio.run(run())
    # Only the two tier broadcasts; nothing to geocode.
    assert len(manager.msgs) == 2
    assert all(m["incident"]["address"] is None for m in manager.msgs)
