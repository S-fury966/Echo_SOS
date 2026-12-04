"""Tests for the SMS parser and the POST /api/sms-inbound endpoint."""

import backend.app.main as main_module
from backend.app.sms import mask_number, parse_sms
from fastapi.testclient import TestClient

client = TestClient(main_module.app)


# --------------------------------------------------------------------------
# parse_sms
# --------------------------------------------------------------------------

def test_parse_valid():
    r = parse_sms("SOS K3F9 A 2 12.9063,77.5656")
    assert r == {
        "code": "K3F9",
        "incident_type": "road_accident",
        "injured_count": 2,
        "lat": 12.9063,
        "lon": 77.5656,
        "text": "",
    }


def test_parse_valid_with_free_text():
    r = parse_sms("SOS K3F9 A 2 12.9063,77.5656 bike and lorry near bus stand")
    assert r["incident_type"] == "road_accident"
    assert r["text"] == "bike and lorry near bus stand"


def test_parse_extra_spaces():
    r = parse_sms("  SOS   AB12   F   1   10.0000 , 20.0000  ")
    assert r is not None
    assert r["code"] == "AB12"
    assert r["incident_type"] == "fire"
    assert r["lat"] == 10.0 and r["lon"] == 20.0


def test_parse_lowercase():
    r = parse_sms("sos fire1 m 0 12.3456,65.4321")
    assert r is not None
    assert r["code"] == "FIRE1"  # normalized upper
    assert r["incident_type"] == "medical"
    assert r["injured_count"] is None  # 0 -> None


def test_parse_bad_coordinates_returns_none():
    assert parse_sms("SOS K3F9 A 2 200.0000,77.5656") is None  # lat out of range
    assert parse_sms("SOS K3F9 A 2 12.9063,999.0000") is None  # lon out of range


def test_parse_unknown_type_returns_none():
    assert parse_sms("SOS K3F9 X 2 12.9063,77.5656") is None


def test_parse_n_out_of_range_returns_none():
    # A multi-digit count is not a single 0-9 digit -> rejected.
    assert parse_sms("SOS K3F9 A 12 12.9063,77.5656") is None


def test_parse_over_long_free_text_returns_none():
    long_text = "x" * 400
    assert parse_sms(f"SOS K3F9 A 2 12.9063,77.5656 {long_text}") is None


def test_parse_garbage_returns_none():
    assert parse_sms("hello world") is None
    assert parse_sms("") is None


def test_mask_number_keeps_last_two():
    assert mask_number("+911234567890") == "+**********90"
    assert mask_number(None) == "unknown"


# --------------------------------------------------------------------------
# POST /api/sms-inbound
# --------------------------------------------------------------------------

def _post_sms(from_number, body):
    return client.post(
        "/api/sms-inbound", data={"From": from_number, "Body": body}
    )


def test_sms_inbound_creates_tier2_incident():
    resp = _post_sms("+911234567890", "SOS AAA1 A 2 12.9063,77.5656 near market")
    assert resp.status_code == 200
    assert "received" in resp.text.lower()

    incidents = client.get("/api/incidents").json()
    inc = next(i for i in incidents if i["incident_id"] == "sms-AAA1")
    assert inc["tier"] == 2
    assert inc["channel"] == "sms"
    assert inc["incident_type"] == "road_accident"
    assert inc["injured_count"] == 2
    assert inc["lat"] == 12.9063 and inc["lon"] == 77.5656
    assert set(inc["tier_times"]) == {"t0", "t1", "t2"}


def test_sms_inbound_duplicate_is_idempotent():
    body = "SOS DUP7 F 1 10.0000,20.0000"
    _post_sms("+911112223334", body)
    _post_sms("+911112223334", body)
    incidents = client.get("/api/incidents").json()
    matches = [i for i in incidents if i["incident_id"] == "sms-DUP7"]
    assert len(matches) == 1


def test_sms_inbound_invalid_returns_400():
    resp = _post_sms("+911234567890", "SOS BAD msg")
    assert resp.status_code == 400
    assert "SOS" in resp.text  # help string describes the format


def test_sms_inbound_masks_sender():
    _post_sms("+919876543210", "SOS MSK2 M 1 12.0000,77.0000")
    incidents = client.get("/api/incidents").json()
    inc = next(i for i in incidents if i["incident_id"] == "sms-MSK2")
    assert inc["device_id"].endswith("10")
    assert "9876543" not in inc["device_id"]  # raw number not stored


def test_sms_inbound_urgency_high_for_three_injured():
    _post_sms("+911234567890", "SOS HI33 A 3 12.9000,77.6000")
    incidents = client.get("/api/incidents").json()
    inc = next(i for i in incidents if i["incident_id"] == "sms-HI33")
    assert inc["urgency"] == "high"
    assert inc["urgency_reason"] == "high: 3 or more injured"


def test_sms_inbound_free_text_bleeding_is_high():
    _post_sms("+911234567890", "SOS BLD5 M 1 12.9000,77.6000 patient is bleeding badly")
    incidents = client.get("/api/incidents").json()
    inc = next(i for i in incidents if i["incident_id"] == "sms-BLD5")
    assert inc["urgency"] == "high"
    assert "bleeding" in inc["urgency_reason"]


# --- SMS urgency policy: fire always HIGH, SMS never LOW -------------------

def test_sms_inbound_fire_zero_injured_is_high():
    _post_sms("+911112223334", "SOS FIR0 F 0 12.9000,77.5000")
    incidents = client.get("/api/incidents").json()
    inc = next(i for i in incidents if i["incident_id"] == "sms-FIR0")
    assert inc["urgency"] == "high"
    assert inc["urgency_reason"] == "high: fire reported"
    assert inc["summary"] == "Fire, urgency HIGH"


def test_sms_inbound_police_zero_injured_is_medium():
    _post_sms("+911112223334", "SOS POL0 P 0 12.9000,77.5000")
    incidents = client.get("/api/incidents").json()
    inc = next(i for i in incidents if i["incident_id"] == "sms-POL0")
    assert inc["urgency"] == "medium"
    assert inc["urgency_reason"] == "medium: emergency SMS reported"


def test_sms_inbound_accident_zero_injured_is_medium():
    _post_sms("+911112223334", "SOS ACC0 A 0 12.9000,77.5000")
    incidents = client.get("/api/incidents").json()
    inc = next(i for i in incidents if i["incident_id"] == "sms-ACC0")
    assert inc["urgency"] == "medium"
    assert inc["urgency_reason"] == "medium: emergency SMS reported"


def test_sms_inbound_accepts_json():
    resp = client.post(
        "/api/sms-inbound",
        json={"From": "+911234567890", "Body": "SOS JSN1 P 0 1.0000,2.0000"},
    )
    assert resp.status_code == 200
    incidents = client.get("/api/incidents").json()
    inc = next(i for i in incidents if i["incident_id"] == "sms-JSN1")
    assert inc["incident_type"] == "crime"
    assert inc["channel"] == "sms"
