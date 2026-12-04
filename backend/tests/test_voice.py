"""Tests for POST /api/voice (speech provider mocked, no real model)."""

import time

import pytest

import backend.app.audio as audio_module
import backend.app.main as main_module
from backend.app.stt import SttResult
from fastapi.testclient import TestClient

client = TestClient(main_module.app)


@pytest.fixture(autouse=True)
def _audio_tmp(tmp_path, monkeypatch):
    """Isolate stored recordings to a temp dir; default STORE_AUDIO=1 per test."""
    monkeypatch.setattr(audio_module, "AUDIO_DIR", tmp_path / "audio")
    monkeypatch.setenv("STORE_AUDIO", "1")


class _FakeProvider:
    """Returns a fixed transcript; `text` steers the silence case."""

    def __init__(self, text="accident, 2 injured", language="en", provider="fake"):
        self._text, self._language, self._provider = text, language, provider

    def transcribe(self, audio_path, language):
        return SttResult(
            text=self._text,
            language=language or self._language,
            duration_s=2.0,
            elapsed_s=0.1,
            provider=self._provider,
            model="fake-model",
        )


def _use(monkeypatch, provider):
    monkeypatch.setattr(main_module, "get_provider", lambda: provider)


def _voice_files(data_bytes=b"RIFFfake-audio-payload"):
    return {"file": ("clip.m4a", data_bytes, "audio/m4a")}


def _voice_form(incident_id, seq, language="en", **extra):
    form = {
        "incident_id": incident_id,
        "device_id": "dev-1",
        "seq": str(seq),
        "created_at": str(time.time()),
        "language": language,
    }
    form.update({k: str(v) for k, v in extra.items()})
    return form


def test_voice_flow_reaches_tier_2(monkeypatch):
    _use(monkeypatch, _FakeProvider())
    iid = "voice-flow"
    client.post("/api/alert", json={
        "incident_id": iid, "lat": 1.0, "lon": 2.0,
        "device_id": "dev-1", "created_at": time.time(), "seq": 1,
    })

    resp = client.post("/api/voice", files=_voice_files(), data=_voice_form(iid, seq=2))
    assert resp.status_code == 200
    body = resp.json()
    incident = body["incident"]
    assert incident["tier"] == 2
    assert incident["text"] == "accident, 2 injured"
    assert incident["incident_type"] == "road_accident"

    tt = incident["tier_times"]
    assert set(tt) == {"t0", "t1", "t2"}
    assert tt["t0"] <= tt["t1"] <= tt["t2"]


def test_voice_silence_returns_422(monkeypatch):
    _use(monkeypatch, _FakeProvider(text="   "))  # whitespace -> empty transcript
    iid = "voice-silence"
    resp = client.post("/api/voice", files=_voice_files(), data=_voice_form(iid, seq=1))
    assert resp.status_code == 422

    # Tier must not have advanced (incident was never created here).
    incidents = client.get("/api/incidents").json()
    assert all(i["incident_id"] != iid for i in incidents)


def test_voice_text_first_no_prior_alert(monkeypatch):
    _use(monkeypatch, _FakeProvider())
    iid = "voice-text-first"
    resp = client.post(
        "/api/voice", files=_voice_files(),
        data=_voice_form(iid, seq=1, lat=3.0, lon=4.0),
    )
    assert resp.status_code == 200
    incident = resp.json()["incident"]
    assert incident["tier"] == 2
    assert incident["lat"] == 3.0 and incident["lon"] == 4.0
    assert set(incident["tier_times"]) == {"t0", "t1", "t2"}


def test_voice_lower_seq_ignored(monkeypatch):
    _use(monkeypatch, _FakeProvider())
    iid = "voice-lowseq"
    client.post("/api/alert", json={
        "incident_id": iid, "lat": 1.0, "lon": 2.0,
        "device_id": "dev-1", "created_at": time.time(), "seq": 5,
    })
    resp = client.post("/api/voice", files=_voice_files(), data=_voice_form(iid, seq=2))
    assert resp.status_code == 200
    incident = resp.json()["incident"]
    # Stale packet ignored: still tier 0, no text, seq unchanged.
    assert incident["tier"] == 0
    assert incident["text"] is None
    assert incident["seq"] == 5


def test_voice_stores_audio_bytes_and_stt_ms(monkeypatch):
    _use(monkeypatch, _FakeProvider(provider="indic"))
    iid = "voice-telemetry"
    payload = b"RIFF" + b"x" * 1234
    resp = client.post(
        "/api/voice", files=_voice_files(payload), data=_voice_form(iid, seq=1),
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["audio_bytes"] == len(payload)
    assert isinstance(body["stt_ms"], int) and body["stt_ms"] >= 0

    incident = body["incident"]
    assert incident["audio_bytes"] == len(payload)
    assert incident["stt_ms"] == body["stt_ms"]
    assert incident["stt_provider"] == "indic"


def test_voice_backfills_coordinates(monkeypatch):
    _use(monkeypatch, _FakeProvider())
    iid = "voice-backfill"
    # Alert first, no coordinates.
    client.post("/api/alert", json={
        "incident_id": iid, "device_id": "dev-1", "created_at": time.time(), "seq": 1,
    })
    # Voice upload carries lat/lon -> they get filled in.
    resp = client.post(
        "/api/voice", files=_voice_files(),
        data=_voice_form(iid, seq=2, lat=12.34, lon=77.66),
    )
    assert resp.status_code == 200
    incident = resp.json()["incident"]
    assert incident["lat"] == 12.34 and incident["lon"] == 77.66


def test_voice_empty_upload_returns_400(monkeypatch):
    _use(monkeypatch, _FakeProvider())
    resp = client.post(
        "/api/voice", files={"file": ("empty.m4a", b"", "audio/m4a")},
        data=_voice_form("voice-empty", seq=1),
    )
    assert resp.status_code == 400


def test_voice_undecodable_returns_400(monkeypatch):
    class _Boom:
        def transcribe(self, audio_path, language):
            raise RuntimeError("could not decode audio")

    _use(monkeypatch, _Boom())
    resp = client.post(
        "/api/voice", files=_voice_files(), data=_voice_form("voice-bad", seq=1),
    )
    assert resp.status_code == 400


# --------------------------------------------------------------------------
# Tier 3: stored recording (save + replay)
# --------------------------------------------------------------------------

def test_voice_saves_audio_and_sets_url(monkeypatch):
    _use(monkeypatch, _FakeProvider())
    iid = "voice-store-on"
    payload = b"RIFF" + b"a" * 500
    resp = client.post(
        "/api/voice", files=_voice_files(payload), data=_voice_form(iid, seq=1),
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["audio_url"] == f"/api/audio/{iid}"

    incident = body["incident"]
    assert incident["audio_url"] == f"/api/audio/{iid}"
    assert incident["audio_mime"] == "audio/mp4"  # .m4a upload

    # File really landed on disk with the uploaded bytes.
    saved = audio_module.AUDIO_DIR / f"{iid}.m4a"
    assert saved.exists()
    assert saved.read_bytes() == payload


def test_voice_store_disabled_saves_nothing(monkeypatch):
    monkeypatch.setenv("STORE_AUDIO", "0")
    _use(monkeypatch, _FakeProvider())
    iid = "voice-store-off"
    resp = client.post(
        "/api/voice", files=_voice_files(), data=_voice_form(iid, seq=1),
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["audio_url"] is None
    assert body["incident"]["audio_url"] is None
    assert body["incident"]["audio_mime"] is None
    assert not (audio_module.AUDIO_DIR / f"{iid}.m4a").exists()


def test_get_audio_returns_bytes_and_content_type(monkeypatch):
    _use(monkeypatch, _FakeProvider())
    iid = "voice-replay"
    payload = b"RIFF" + b"z" * 777
    client.post(
        "/api/voice", files=_voice_files(payload), data=_voice_form(iid, seq=1),
    )

    resp = client.get(f"/api/audio/{iid}")
    assert resp.status_code == 200
    assert resp.content == payload
    assert resp.headers["content-type"] == "audio/mp4"


def test_voice_invalid_incident_id_rejected(monkeypatch):
    _use(monkeypatch, _FakeProvider())
    resp = client.post(
        "/api/voice", files=_voice_files(), data=_voice_form("../x", seq=1),
    )
    assert resp.status_code == 400
    # And nothing was written anywhere under the audio dir.
    assert not any(audio_module.AUDIO_DIR.glob("*")) if audio_module.AUDIO_DIR.exists() else True


def test_voice_oversize_returns_413(monkeypatch):
    _use(monkeypatch, _FakeProvider())
    big = b"x" * (audio_module.MAX_UPLOAD_BYTES + 1)
    resp = client.post(
        "/api/voice", files=_voice_files(big), data=_voice_form("voice-big", seq=1),
    )
    assert resp.status_code == 413


def test_get_audio_missing_returns_404():
    resp = client.get("/api/audio/no-such-incident")
    assert resp.status_code == 404


def test_get_audio_invalid_id_returns_400():
    # A bad character that is still a legal single path segment.
    resp = client.get("/api/audio/bad.id!")
    assert resp.status_code == 400


def test_voice_stale_upload_does_not_overwrite_stored_audio(monkeypatch):
    _use(monkeypatch, _FakeProvider())
    iid = "voice-stale-store"
    # An alert at seq 5 establishes the stored seq.
    client.post("/api/alert", json={
        "incident_id": iid, "device_id": "dev-1", "created_at": time.time(), "seq": 5,
    })
    # A stale voice upload (seq 2 < 5) is ignored by the pipeline AND must not
    # write/overwrite a stored clip.
    resp = client.post(
        "/api/voice", files=_voice_files(b"RIFF-stale"), data=_voice_form(iid, seq=2),
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["audio_url"] is None  # not accepted -> not persisted
    assert body["incident"]["tier"] == 0
    assert not any(audio_module.AUDIO_DIR.glob(f"{iid}.*"))
