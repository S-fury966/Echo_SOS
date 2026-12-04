"""Tests for the /api/transcribe endpoint (provider is mocked, no download)."""

import shutil
import struct
import wave

import backend.app.main as main_module
import backend.app.stt as stt
import httpx
import pytest
from backend.app.stt import (
    AutoProvider,
    SarvamProvider,
    SttResult,
    decode_audio,
)
from fastapi.testclient import TestClient

client = TestClient(main_module.app)


class _FakeResp:
    """Minimal stand-in for an httpx.Response."""

    def __init__(self, status_code, json_body=None, text=""):
        self.status_code = status_code
        self._json = json_body or {}
        self.text = text

    def json(self):
        return self._json


class _FakeProvider:
    """Stand-in provider: returns a fixed result, never loads a real model."""

    def transcribe(self, audio_path, language):
        return SttResult(
            text="hello world",
            language=language or "en",
            duration_s=2.0,
            elapsed_s=0.5,
            provider="fake",
            model="fake-tiny",
        )


def test_transcribe_returns_expected_json(monkeypatch):
    monkeypatch.setattr(main_module, "get_provider", lambda: _FakeProvider())

    files = {"file": ("clip.wav", b"RIFFfake-audio-bytes", "audio/wav")}
    resp = client.post("/api/transcribe", files=files, data={"language": "hi"})

    assert resp.status_code == 200
    body = resp.json()
    assert body["text"] == "hello world"
    assert body["language"] == "hi"  # hint passed through
    assert body["provider"] == "fake"
    assert body["model"] == "fake-tiny"
    assert body["duration_s"] == 2.0
    assert body["elapsed_s"] == 0.5


def test_transcribe_empty_upload_returns_400(monkeypatch):
    monkeypatch.setattr(main_module, "get_provider", lambda: _FakeProvider())

    files = {"file": ("empty.wav", b"", "audio/wav")}
    resp = client.post("/api/transcribe", files=files)

    assert resp.status_code == 400


def test_transcribe_undecodable_audio_returns_400(monkeypatch):
    class _BoomProvider:
        def transcribe(self, audio_path, language):
            raise RuntimeError("could not decode audio")

    monkeypatch.setattr(main_module, "get_provider", lambda: _BoomProvider())

    files = {"file": ("bad.wav", b"not really audio", "audio/wav")}
    resp = client.post("/api/transcribe", files=files)

    assert resp.status_code == 400


@pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg not installed")
def test_decode_audio_silence_wav(tmp_path):
    # Write 1 second of silence as a 16 kHz mono 16-bit PCM wav.
    path = tmp_path / "silence.wav"
    sample_rate = 16000
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)  # 16-bit
        w.setframerate(sample_rate)
        w.writeframes(struct.pack("<%dh" % sample_rate, *([0] * sample_rate)))

    audio = decode_audio(str(path))
    # Allow a little slack for codec/filter padding.
    assert abs(len(audio) - sample_rate) < 2000


# --------------------------------------------------------------------------
# Sarvam provider (all network + ffmpeg mocked; no real calls)
# --------------------------------------------------------------------------

@pytest.fixture
def audio_file(tmp_path):
    """A file on disk so SarvamProvider.open() works; contents don't matter."""
    p = tmp_path / "hi_clip.m4a"
    p.write_bytes(b"fake-audio-bytes")
    return str(p)


def _patch_duration(monkeypatch, value=2.0):
    # Avoid ffmpeg: duration is measured via this helper.
    monkeypatch.setattr(stt, "audio_duration_s", lambda path: value)


def test_sarvam_success(monkeypatch, audio_file):
    monkeypatch.setenv("SARVAM_API_KEY", "test-key")
    _patch_duration(monkeypatch, 2.0)

    captured = {}

    def fake_post(url, headers=None, data=None, files=None, timeout=None):
        captured["headers"] = headers
        captured["data"] = data
        return _FakeResp(200, {"transcript": "नमस्ते", "language_code": "hi-IN"})

    monkeypatch.setattr(stt.httpx, "post", fake_post)

    res = SarvamProvider().transcribe(audio_file, "hi")
    assert res.provider == "sarvam"
    assert res.model == "saaras:v3"
    assert res.text == "नमस्ते"
    assert res.language == "hi"
    assert res.duration_s == 2.0
    # Hint mapped to BCP-47 and key sent in the expected header.
    assert captured["data"]["language_code"] == "hi-IN"
    assert captured["headers"]["api-subscription-key"] == "test-key"


def test_sarvam_missing_key(monkeypatch, audio_file):
    monkeypatch.delenv("SARVAM_API_KEY", raising=False)
    with pytest.raises(ValueError, match="SARVAM_API_KEY"):
        SarvamProvider().transcribe(audio_file, "hi")


def test_sarvam_http_error(monkeypatch, audio_file):
    monkeypatch.setenv("SARVAM_API_KEY", "test-key")
    _patch_duration(monkeypatch)
    monkeypatch.setattr(
        stt.httpx, "post",
        lambda *a, **k: _FakeResp(500, text="internal error"),
    )
    with pytest.raises(ValueError, match="500"):
        SarvamProvider().transcribe(audio_file, "hi")


def test_sarvam_timeout(monkeypatch, audio_file):
    monkeypatch.setenv("SARVAM_API_KEY", "test-key")
    _patch_duration(monkeypatch)

    def raise_timeout(*a, **k):
        raise httpx.TimeoutException("timed out")

    monkeypatch.setattr(stt.httpx, "post", raise_timeout)
    with pytest.raises(ValueError, match="timed out"):
        SarvamProvider().transcribe(audio_file, "hi")


# --------------------------------------------------------------------------
# Auto provider routing / fallback
# --------------------------------------------------------------------------

def _stub_result(provider_name, language="hi"):
    return SttResult(
        text="x", language=language, duration_s=1.0, elapsed_s=0.1,
        provider=provider_name, model="m",
    )


class _StubProvider:
    def __init__(self, result=None, exc=None):
        self.result, self.exc = result, exc
        self.calls = []  # languages it was called with

    @property
    def called(self):
        return bool(self.calls)

    def transcribe(self, audio_path, language):
        self.calls.append(language)
        if self.exc:
            raise self.exc
        return self.result


def _auto_with_stubs(indic=None, whisper=None):
    auto = AutoProvider()
    auto.indic = indic or _StubProvider(result=_stub_result("indic"))
    auto.whisper = whisper or _StubProvider(result=_stub_result("whisper"))
    return auto


def test_auto_hi_uses_indic():
    auto = _auto_with_stubs()
    res = auto.transcribe("x.m4a", "hi")
    assert res.provider == "indic"
    assert auto.indic.calls == ["hi"] and not auto.whisper.called


def test_auto_kn_uses_indic():
    auto = _auto_with_stubs()
    res = auto.transcribe("x.m4a", "kn")
    assert res.provider == "indic"
    assert auto.indic.calls == ["kn"] and not auto.whisper.called


def test_auto_en_uses_whisper():
    auto = _auto_with_stubs()
    res = auto.transcribe("x.wav", "en")
    assert res.provider == "whisper"
    assert auto.whisper.calls == ["en"] and not auto.indic.called


def test_auto_no_hint_detected_kn_reruns_indic():
    # Whisper detects kn with no hint, so auto re-runs with indic.
    whisper = _StubProvider(result=_stub_result("whisper", language="kn"))
    indic = _StubProvider(result=_stub_result("indic", language="kn"))
    auto = _auto_with_stubs(indic=indic, whisper=whisper)
    res = auto.transcribe("x.wav", None)
    assert res.provider == "indic"
    assert whisper.calls == [None] and indic.calls == ["kn"]


def test_auto_no_hint_detected_en_stays_whisper():
    whisper = _StubProvider(result=_stub_result("whisper", language="en"))
    indic = _StubProvider(result=_stub_result("indic"))
    auto = _auto_with_stubs(indic=indic, whisper=whisper)
    res = auto.transcribe("x.wav", None)
    assert res.provider == "whisper"
    assert whisper.calls == [None] and not indic.called


def test_auto_indic_failure_falls_back_to_whisper():
    indic = _StubProvider(exc=RuntimeError("indic extra not installed"))
    whisper = _StubProvider(result=_stub_result("whisper"))
    auto = _auto_with_stubs(indic=indic, whisper=whisper)
    res = auto.transcribe("x.m4a", "hi")
    assert res.provider == "whisper"
    assert indic.calls == ["hi"] and whisper.calls == ["hi"]
