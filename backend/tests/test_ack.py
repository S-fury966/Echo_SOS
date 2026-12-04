"""Tests for the responder acknowledgement flow (/ack + /status)."""

import time

from fastapi.testclient import TestClient

from backend.app.extraction import critical_flags
from backend.app.main import app

client = TestClient(app)


def _alert(incident_id, seq=1, lat=12.9, lon=77.5):
    return {
        "incident_id": incident_id,
        "lat": lat,
        "lon": lon,
        "device_id": "dev-1",
        "created_at": time.time(),
        "seq": seq,
    }


def _text(incident_id, seq, text="accident, 2 injured", lat=None, lon=None):
    return {
        "incident_id": incident_id,
        "device_id": "dev-1",
        "text": text,
        "language": "en",
        "seq": seq,
        "created_at": time.time(),
        "lat": lat,
        "lon": lon,
    }


def test_ack_is_idempotent():
    iid = "ack-idem"
    client.post("/api/alert", json=_alert(iid, seq=1))

    r1 = client.post(f"/api/incidents/{iid}/ack")
    assert r1.status_code == 200
    body1 = r1.json()
    assert body1["acked"] is True
    assert body1["acked_at"] is not None

    # A second ack changes nothing and returns the same timestamp.
    r2 = client.post(f"/api/incidents/{iid}/ack")
    assert r2.status_code == 200
    assert r2.json()["acked_at"] == body1["acked_at"]


def test_ack_survives_later_text_and_location_packets():
    iid = "ack-survives"
    client.post("/api/alert", json=_alert(iid, seq=1, lat=None, lon=None))
    acked_at = client.post(f"/api/incidents/{iid}/ack").json()["acked_at"]
    assert acked_at is not None

    # A later Tier 1/2 text packet must not clear the ack.
    client.post("/api/text", json=_text(iid, seq=2))
    assert client.get(f"/api/incidents/{iid}/status").json()["acked_at"] == acked_at

    # A later location backfill (another alert) must not clear it either.
    client.post("/api/alert", json=_alert(iid, seq=3, lat=13.0, lon=77.6))
    status = client.get(f"/api/incidents/{iid}/status").json()
    assert status["acked"] is True
    assert status["acked_at"] == acked_at

    # And the incident still carries acked_at in the full record.
    full = client.get("/api/incidents").json()
    inc = next(i for i in full if i["incident_id"] == iid)
    assert inc["acked_at"] == acked_at


def test_ack_unknown_id_is_404():
    assert client.post("/api/incidents/does-not-exist/ack").status_code == 404


def test_status_unknown_id_is_404():
    assert client.get("/api/incidents/nope/status").status_code == 404


ALLOWED_STATUS_FIELDS = {"acked", "acked_at", "category", "flags"}


def test_status_exposes_only_allowed_fields():
    iid = "status-minimal"
    # Rich incident: has text, urgency, category, coords, address, etc.
    client.post("/api/alert", json=_alert(iid, seq=1))
    client.post("/api/text", json=_text(iid, seq=2, text="fire, 3 trapped"))

    r = client.get(f"/api/incidents/{iid}/status")
    assert r.status_code == 200
    body = r.json()
    # Exactly the allowed fields — nothing else leaks (no text/summary/address…).
    assert set(body.keys()) == ALLOWED_STATUS_FIELDS
    assert body["acked"] is False and body["acked_at"] is None

    # After acking, the same fields, now populated.
    client.post(f"/api/incidents/{iid}/ack")
    body2 = client.get(f"/api/incidents/{iid}/status").json()
    assert set(body2.keys()) == ALLOWED_STATUS_FIELDS
    assert body2["acked"] is True and body2["acked_at"] is not None


def test_status_category_and_flags_from_extraction():
    iid = "status-flags"
    client.post("/api/alert", json=_alert(iid, seq=1))
    # Tier 0 only: no text yet -> category null, no flags.
    s0 = client.get(f"/api/incidents/{iid}/status").json()
    assert s0["category"] is None and s0["flags"] == []

    # A road accident with heavy bleeding.
    client.post(
        "/api/text",
        json=_text(iid, seq=2, text="car accident, a man is bleeding badly"),
    )
    s1 = client.get(f"/api/incidents/{iid}/status").json()
    assert set(s1.keys()) == ALLOWED_STATUS_FIELDS
    assert s1["category"] == "road_accident"
    assert "bleeding" in s1["flags"]
    # Still nothing leaking beyond the allowed fields.
    assert "text" not in s1 and "summary" not in s1


def test_status_fire_flag():
    iid = "status-fire"
    client.post("/api/alert", json=_alert(iid, seq=1))
    client.post("/api/text", json=_text(iid, seq=2, text="there is a fire in the building"))
    s = client.get(f"/api/incidents/{iid}/status").json()
    assert s["category"] == "fire"
    assert "fire" in s["flags"]


def test_burn_flag_english():
    assert "burn" in critical_flags("my hand got burnt on the stove")
    assert "burn" in critical_flags("she was scalded by hot water")
    assert "burn" in critical_flags("spilled hot oil on his arm")


def test_burn_flag_hindi():
    # Devanagari + romanized.
    assert "burn" in critical_flags("उसका हाथ जल गया")
    assert "burn" in critical_flags("garam tel se jhulas gaya")


def test_burn_flag_kannada():
    # Script + romanized.
    assert "burn" in critical_flags("ಅವನ ಕೈ ಸುಟ್ಟಗಾಯವಾಗಿದೆ")
    assert "burn" in critical_flags("bisi niru biddu sutta")


def test_burn_flag_negation():
    # A negated burn must NOT raise the flag, in each language.
    assert "burn" not in critical_flags("no burns, everyone is fine")
    assert "burn" not in critical_flags("he was not burnt")
    assert "burn" not in critical_flags("कोई जला नहीं")
    assert "burn" not in critical_flags("ಸುಟ್ಟಗಾಯ ಇಲ್ಲ")


def test_burn_flag_via_status_endpoint():
    iid = "status-burn"
    client.post("/api/alert", json=_alert(iid, seq=1))
    client.post(
        "/api/text",
        json=_text(iid, seq=2, text="kitchen fire, her arm is badly burnt"),
    )
    s = client.get(f"/api/incidents/{iid}/status").json()
    assert set(s.keys()) == ALLOWED_STATUS_FIELDS
    assert "burn" in s["flags"]


def test_ack_broadcasts_incident_update():
    iid = "ack-broadcast"
    client.post("/api/alert", json=_alert(iid, seq=1))
    with client.websocket_connect("/ws/dashboard") as ws:
        first = ws.receive_json()
        assert first["type"] == "snapshot"
        client.post(f"/api/incidents/{iid}/ack")
        msg = ws.receive_json()
        assert msg["type"] == "incident_update"
        assert msg["incident"]["incident_id"] == iid
        assert msg["incident"]["acked_at"] is not None
