"""CORS must be returned for the native (Capacitor) app origins."""

from fastapi.testclient import TestClient

from backend.app.main import app

client = TestClient(app)

NATIVE_ORIGINS = ["capacitor://localhost", "https://localhost", "http://localhost"]


def test_cors_headers_for_native_origins():
    # A simple request with an allowed Origin gets it echoed back.
    for origin in NATIVE_ORIGINS:
        r = client.get("/health", headers={"Origin": origin})
        assert r.status_code == 200
        assert r.headers.get("access-control-allow-origin") == origin
        assert r.headers.get("access-control-allow-credentials") == "true"


def test_cors_preflight_for_capacitor_alert_post():
    # The browser preflight for POST /api/alert from the native app succeeds.
    r = client.options(
        "/api/alert",
        headers={
            "Origin": "capacitor://localhost",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
        },
    )
    assert r.status_code in (200, 204)
    assert r.headers.get("access-control-allow-origin") == "capacitor://localhost"
    allow_methods = (r.headers.get("access-control-allow-methods") or "").upper()
    assert "POST" in allow_methods or "*" in allow_methods


def test_cors_env_override(monkeypatch):
    # CORS_ALLOW_ORIGINS replaces the defaults when set.
    monkeypatch.setenv("CORS_ALLOW_ORIGINS", "https://example.test, capacitor://localhost")
    from backend.app.main import _cors_origins

    origins = _cors_origins()
    assert origins == ["https://example.test", "capacitor://localhost"]
