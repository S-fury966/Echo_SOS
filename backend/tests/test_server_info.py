"""GET /api/server-info resolves the public (tunnel) URL for 'Connect phone'.

The cloudflared metrics call is mocked in every test (no real network)."""

import httpx
import pytest
from fastapi.testclient import TestClient

from backend.app import main
from backend.app.main import app

client = TestClient(app)


class _FakeResp:
    def __init__(self, payload, status=200):
        self._payload = payload
        self.status_code = status

    def raise_for_status(self):
        if self.status_code >= 400:
            raise httpx.HTTPStatusError("err", request=None, response=None)

    def json(self):
        if isinstance(self._payload, Exception):
            raise self._payload
        return self._payload


@pytest.fixture(autouse=True)
def _no_public_url_env(monkeypatch):
    # Default: PUBLIC_URL unset so tests exercise the cloudflared path unless
    # they set it themselves.
    monkeypatch.delenv("PUBLIC_URL", raising=False)


def test_public_url_env_wins_without_querying_cloudflared(monkeypatch):
    monkeypatch.setenv("PUBLIC_URL", "https://fixed.example.com/")

    def _boom(*a, **k):  # must NOT be called when PUBLIC_URL is set
        raise AssertionError("cloudflared should not be queried")

    monkeypatch.setattr(main.httpx, "get", _boom)
    r = client.get("/api/server-info")
    assert r.status_code == 200
    assert r.json() == {"public_url": "https://fixed.example.com"}  # trailing / stripped


def test_quicktunnel_hostname_becomes_https_url(monkeypatch):
    def _get(url, timeout=None):
        assert "quicktunnel" in url
        return _FakeResp({"hostname": "random-words-123.trycloudflare.com"})

    monkeypatch.setattr(main.httpx, "get", _get)
    r = client.get("/api/server-info")
    assert r.status_code == 200
    assert r.json() == {"public_url": "https://random-words-123.trycloudflare.com"}


def test_quicktunnel_unreachable_gives_null(monkeypatch):
    def _get(url, timeout=None):
        raise httpx.ConnectError("connection refused")

    monkeypatch.setattr(main.httpx, "get", _get)
    assert client.get("/api/server-info").json() == {"public_url": None}


def test_quicktunnel_timeout_gives_null(monkeypatch):
    def _get(url, timeout=None):
        assert timeout == 1.0  # 1 second timeout as specified
        raise httpx.TimeoutException("timed out")

    monkeypatch.setattr(main.httpx, "get", _get)
    assert client.get("/api/server-info").json() == {"public_url": None}


def test_quicktunnel_missing_hostname_gives_null(monkeypatch):
    monkeypatch.setattr(main.httpx, "get", lambda url, timeout=None: _FakeResp({}))
    assert client.get("/api/server-info").json() == {"public_url": None}


def test_quicktunnel_blank_hostname_gives_null(monkeypatch):
    monkeypatch.setattr(
        main.httpx, "get", lambda url, timeout=None: _FakeResp({"hostname": "   "})
    )
    assert client.get("/api/server-info").json() == {"public_url": None}


def test_quicktunnel_non_json_gives_null(monkeypatch):
    monkeypatch.setattr(
        main.httpx,
        "get",
        lambda url, timeout=None: _FakeResp(ValueError("not json")),
    )
    assert client.get("/api/server-info").json() == {"public_url": None}


def test_quicktunnel_http_error_status_gives_null(monkeypatch):
    monkeypatch.setattr(
        main.httpx, "get", lambda url, timeout=None: _FakeResp({"hostname": "x"}, status=503)
    )
    assert client.get("/api/server-info").json() == {"public_url": None}
