"""API tests using FastAPI's TestClient."""

import time

from fastapi.testclient import TestClient

from backend.app.main import app

client = TestClient(app)


def _alert(incident_id, seq, lat=12.9, lon=77.5):
    return {
        "incident_id": incident_id,
        "lat": lat,
        "lon": lon,
        "device_id": "dev-1",
        "created_at": time.time(),
        "seq": seq,
    }


def _text(incident_id, seq, text="accident, 2 injured", language="en",
          lat=None, lon=None):
    return {
        "incident_id": incident_id,
        "device_id": "dev-1",
        "text": text,
        "language": language,
        "seq": seq,
        "created_at": time.time(),
        "lat": lat,
        "lon": lon,
    }


def test_alert_then_text_flow_reaches_tier_2():
    iid = "flow-alert-text"
    r0 = client.post("/api/alert", json=_alert(iid, seq=1))
    assert r0.status_code == 200
    assert r0.json()["tier"] == 0

    r = client.post("/api/text", json=_text(iid, seq=2))
    assert r.status_code == 200
    body = r.json()
    assert body["tier"] == 2
    assert body["text"] == "accident, 2 injured"
    assert body["incident_type"] == "road_accident"

    tt = body["tier_times"]
    assert set(tt) == {"t0", "t1", "t2"}
    assert tt["t0"] <= tt["t1"] <= tt["t2"]


def test_text_first_flow_no_prior_alert():
    iid = "flow-text-first"
    r = client.post("/api/text", json=_text(iid, seq=1, lat=1.0, lon=2.0))
    assert r.status_code == 200
    body = r.json()
    assert body["tier"] == 2
    assert body["lat"] == 1.0 and body["lon"] == 2.0
    assert set(body["tier_times"]) == {"t0", "t1", "t2"}
    assert body["summary"] is not None


def test_duplicate_text_is_idempotent():
    iid = "flow-duplicate"
    first = client.post("/api/text", json=_text(iid, seq=1)).json()
    second = client.post("/api/text", json=_text(iid, seq=1)).json()

    # Tier does not move backwards, and the first timestamps are preserved.
    assert second["tier"] == 2
    assert second["tier_times"]["t1"] == first["tier_times"]["t1"]
    assert second["tier_times"]["t2"] == first["tier_times"]["t2"]

    # Exactly one incident with this id exists.
    incidents = client.get("/api/incidents").json()
    assert sum(1 for i in incidents if i["incident_id"] == iid) == 1


def test_alert_without_coordinates():
    iid = "flow-no-coords"
    r = client.post("/api/alert", json={
        "incident_id": iid, "device_id": "dev-1",
        "created_at": time.time(), "seq": 1,
    })
    assert r.status_code == 200
    body = r.json()
    assert body["tier"] == 0
    assert body["lat"] is None and body["lon"] is None


def test_coordinates_backfilled_by_later_text():
    iid = "flow-backfill-text"
    # Alert arrives without GPS.
    client.post("/api/alert", json={
        "incident_id": iid, "device_id": "dev-1", "created_at": time.time(), "seq": 1,
    })
    # Later text supplies coordinates -> they get filled in.
    r = client.post("/api/text", json=_text(iid, seq=2, lat=12.5, lon=77.5))
    body = r.json()
    assert body["lat"] == 12.5 and body["lon"] == 77.5


def test_existing_coordinates_are_never_overwritten():
    iid = "flow-no-overwrite"
    # Alert arrives WITH coordinates.
    client.post("/api/alert", json=_alert(iid, seq=1, lat=1.0, lon=2.0))
    # A later packet with different coordinates must not overwrite them.
    r = client.post("/api/text", json=_text(iid, seq=2, lat=9.9, lon=9.9))
    body = r.json()
    assert body["lat"] == 1.0 and body["lon"] == 2.0


def test_coordinates_backfilled_by_later_alert():
    iid = "flow-backfill-alert"
    client.post("/api/alert", json={
        "incident_id": iid, "device_id": "dev-1", "created_at": time.time(), "seq": 1,
    })
    # A second alert (higher seq) carrying coordinates fills them in.
    r = client.post("/api/alert", json=_alert(iid, seq=2, lat=13.1, lon=77.7))
    body = r.json()
    assert body["lat"] == 13.1 and body["lon"] == 77.7


def test_lower_seq_text_is_ignored():
    iid = "flow-lowseq"
    client.post("/api/alert", json=_alert(iid, seq=5))
    r = client.post("/api/text", json=_text(iid, seq=2))
    body = r.json()

    # Stale packet ignored: still tier 0, no text stored, seq unchanged.
    assert body["tier"] == 0
    assert body["text"] is None
    assert body["seq"] == 5
    assert "t1" not in body["tier_times"]


def test_ws_dashboard_ping_gets_pong():
    """A heartbeat 'ping' is answered with a pong and nothing else changes."""
    with client.websocket_connect("/ws/dashboard") as ws:
        first = ws.receive_json()
        assert first["type"] == "snapshot"  # existing snapshot behaviour intact
        ws.send_text("ping")
        reply = ws.receive_json()
        assert reply == {"type": "pong"}


def _spy_geocode(monkeypatch):
    """Replace schedule_geocode with a spy; returns the recorded call list."""
    import backend.app.geocode as geocode
    calls: list[tuple] = []
    monkeypatch.setattr(
        geocode, "schedule_geocode",
        lambda store, manager, inc: calls.append((inc.incident_id, inc.lat, inc.lon)),
    )
    return calls


def test_alert_without_coords_then_packet_fills_and_geocodes(monkeypatch):
    calls = _spy_geocode(monkeypatch)
    iid = "fill-later"
    # Tier 0 alert with NO coordinates (the reported bug: first send had none).
    r0 = client.post("/api/alert", json={
        "incident_id": iid, "device_id": "d", "created_at": time.time(), "seq": 1,
    })
    assert r0.json()["lat"] is None and r0.json()["lon"] is None

    # A later packet carrying coordinates fills them in...
    r = client.post("/api/text", json=_text(iid, seq=2, lat=12.9352, lon=77.6245))
    body = r.json()
    assert body["lat"] == 12.9352 and body["lon"] == 77.6245
    # ...and the reverse-geocode background task is triggered for the fix.
    assert any(c == (iid, 12.9352, 77.6245) for c in calls)


def test_stale_lower_seq_packet_still_fills_coords(monkeypatch):
    calls = _spy_geocode(monkeypatch)
    iid = "stale-fill"
    # Alert at a high seq, still without coordinates.
    client.post("/api/alert", json={
        "incident_id": iid, "device_id": "d", "created_at": time.time(), "seq": 5,
    })
    # A lower-seq (stale) packet that happens to carry coordinates: tiers must
    # not advance, but the coordinates should still be filled in + geocoded.
    r = client.post("/api/text", json=_text(iid, seq=2, lat=1.0, lon=2.0))
    body = r.json()
    assert body["lat"] == 1.0 and body["lon"] == 2.0
    assert body["tier"] == 0            # stale packet did not advance the tier
    assert "t1" not in body["tier_times"]
    assert any(c == (iid, 1.0, 2.0) for c in calls)


def test_later_packet_without_coords_keeps_existing():
    iid = "keep-coords"
    client.post("/api/alert", json=_alert(iid, seq=1, lat=13.0, lon=77.0))
    # A text packet with NO coordinates must never erase the existing ones.
    r = client.post("/api/text", json=_text(iid, seq=2, lat=None, lon=None))
    body = r.json()
    assert body["lat"] == 13.0 and body["lon"] == 77.0


def test_duplicate_alert_with_coords_fills_missing():
    iid = "dup-alert-coords"
    # First alert: no coordinates.
    client.post("/api/alert", json={
        "incident_id": iid, "device_id": "d", "created_at": time.time(), "seq": 1,
    })
    # A duplicate alert (same seq) that now carries coordinates fills them in.
    r = client.post("/api/alert", json=_alert(iid, seq=1, lat=12.9, lon=77.6))
    body = r.json()
    assert body["lat"] == 12.9 and body["lon"] == 77.6


def test_delete_incident_and_missing():
    iid = "del-test-1"
    client.post("/api/alert", json=_alert(iid, seq=1))
    r = client.delete(f"/api/incidents/{iid}")
    assert r.status_code == 204
    assert r.content == b""  # 204 has no body

    # Gone from GET /api/incidents and GET on it afterward 404s.
    ids = [item["incident_id"] for item in client.get("/api/incidents").json()]
    assert iid not in ids
    assert client.get(f"/api/incidents/{iid}/status").status_code == 404

    # A second DELETE returns 404.
    assert client.delete(f"/api/incidents/{iid}").status_code == 404


def test_delete_nonexistent_returns_404():
    assert client.delete("/api/incidents/never-existed").status_code == 404


def test_location_accepts_point_and_builds_history():
    iid = "loc-test-1"
    client.post("/api/alert", json=_alert(iid, seq=1))

    r = client.post(
        f"/api/incidents/{iid}/location",
        json={"lat": 12.90, "lon": 77.50, "accuracy": 8.0, "ts": 1000.0},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["live_location"]["lat"] == 12.90
    assert body["live_location"]["ts"] == 1000.0
    assert len(body["location_history"]) == 1

    # A newer point advances live_location and extends the trail.
    r2 = client.post(
        f"/api/incidents/{iid}/location",
        json={"lat": 12.91, "lon": 77.51, "accuracy": 6.0, "ts": 2000.0},
    )
    body2 = r2.json()
    assert body2["live_location"]["lat"] == 12.91
    assert body2["live_location"]["ts"] == 2000.0
    assert len(body2["location_history"]) == 2


def test_location_ignores_out_of_order_older_point():
    iid = "loc-test-2"
    client.post("/api/alert", json=_alert(iid, seq=1))
    client.post(
        f"/api/incidents/{iid}/location",
        json={"lat": 12.90, "lon": 77.50, "ts": 5000.0},
    )
    # An older ts must not move the marker backward or grow the history.
    r = client.post(
        f"/api/incidents/{iid}/location",
        json={"lat": 1.0, "lon": 1.0, "ts": 4000.0},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["live_location"]["lat"] == 12.90  # unchanged
    assert body["live_location"]["ts"] == 5000.0
    assert len(body["location_history"]) == 1


def test_location_broadcasts_over_websocket():
    iid = "loc-test-3"
    client.post("/api/alert", json=_alert(iid, seq=1))
    with client.websocket_connect("/ws/dashboard") as ws:
        ws.receive_json()  # initial snapshot
        client.post(
            f"/api/incidents/{iid}/location",
            json={"lat": 12.95, "lon": 77.55, "ts": 7000.0},
        )
        msg = ws.receive_json()
        assert msg["type"] == "incident_location"
        assert msg["id"] == iid
        assert msg["lat"] == 12.95
        assert msg["ts"] == 7000.0


def test_location_unknown_incident_404():
    r = client.post(
        "/api/incidents/nope/location",
        json={"lat": 1.0, "lon": 1.0, "ts": 1.0},
    )
    assert r.status_code == 404


def test_location_history_caps_at_200():
    iid = "loc-test-cap"
    client.post("/api/alert", json=_alert(iid, seq=1))
    for i in range(1, 251):
        client.post(
            f"/api/incidents/{iid}/location",
            json={"lat": 12.0, "lon": 77.0, "ts": float(i)},
        )
    body = client.get("/api/incidents").json()
    inc = next(x for x in body if x["incident_id"] == iid)
    assert len(inc["location_history"]) == 200
    # Oldest dropped: trail starts at ts=51, ends at the latest ts=250.
    assert inc["location_history"][0]["ts"] == 51.0
    assert inc["location_history"][-1]["ts"] == 250.0


def test_mark_arrived_sets_response_seconds_and_is_idempotent():
    iid = "arrived-test-1"
    # created_at ~5s in the past so response_seconds is a small positive number.
    created = time.time() - 5
    client.post("/api/alert", json={
        "incident_id": iid, "lat": 12.9, "lon": 77.5,
        "device_id": "dev-1", "created_at": created, "seq": 1,
    })

    r = client.post(f"/api/incidents/{iid}/arrived")
    assert r.status_code == 200
    body = r.json()
    assert body["arrived_at"] is not None
    assert body["response_seconds"] is not None
    assert body["response_seconds"] >= 0
    first_arrived = body["arrived_at"]
    first_response = body["response_seconds"]

    # Idempotent: a second call must not overwrite the first arrival time.
    r2 = client.post(f"/api/incidents/{iid}/arrived")
    assert r2.status_code == 200
    body2 = r2.json()
    assert body2["arrived_at"] == first_arrived
    assert body2["response_seconds"] == first_response

    # 404 for an unknown id.
    assert client.post("/api/incidents/nope/arrived").status_code == 404


def test_resolve_then_reopen():
    iid = "resolve-test-1"
    client.post("/api/alert", json=_alert(iid, seq=1))

    # Resolve sets resolved=True and resolved_at.
    r = client.post(f"/api/incidents/{iid}/resolve")
    assert r.status_code == 200
    body = r.json()
    assert body["resolved"] is True
    assert body["resolved_at"] is not None

    # Reopen clears resolved and resolved_at.
    r2 = client.post(f"/api/incidents/{iid}/reopen")
    assert r2.status_code == 200
    body2 = r2.json()
    assert body2["resolved"] is False
    assert body2["resolved_at"] is None

    # 404 for unknown ids on both endpoints.
    assert client.post("/api/incidents/nope/resolve").status_code == 404
    assert client.post("/api/incidents/nope/reopen").status_code == 404
