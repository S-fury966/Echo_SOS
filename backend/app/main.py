"""FastAPI app: Tier 0 'instant alert' flow + dashboard WebSocket + STT."""

from __future__ import annotations

import asyncio
import logging
import os
import tempfile
import threading
import time
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import List, Optional

import httpx
from dotenv import load_dotenv
from fastapi import (
    FastAPI,
    File,
    Form,
    HTTPException,
    Request,
    Response,
    UploadFile,
    WebSocket,
    WebSocketDisconnect,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, PlainTextResponse

from . import audio as audio_store
from . import geocode
from .auth import router as auth_router
from .extraction import _build_summary, _classify_urgency, critical_flags, fold_text
from .models import AlertIn, Incident, LocationIn, LocationPoint, TextIn
from .sms import mask_number, parse_sms
from .pipeline import process_text
from .stt import SttResult, get_provider
from .store import store
from .ws import manager

load_dotenv()  # load .env if present

# Ensure our pipeline/STT loggers (e.g. "which provider handled each request")
# actually surface when running under uvicorn, which only configures its own.
logging.basicConfig(level=logging.INFO)


def _warmup_model() -> None:
    """Preload the STT model so the first request has no cold start."""
    try:
        provider = get_provider()
        warmup = getattr(provider, "warmup", None)
        if callable(warmup):
            warmup()
    except Exception as exc:  # noqa: BLE001 - never crash startup on warm-up
        print(f"[stt] warm-up skipped: {exc}")


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Kick off model preloading in a background thread (non-blocking)."""
    if os.getenv("STT_WARMUP", "1") != "0":
        threading.Thread(target=_warmup_model, daemon=True).start()
    geocode.warn_if_disabled()  # one clear warning if reverse geocoding is off
    yield


app = FastAPI(title="EchoSOS backend", version="0.1.0", lifespan=lifespan)

# Allowed CORS origins. The native Capacitor app is a separate origin
# (capacitor://localhost or, with androidScheme https, https://localhost) so it
# needs explicit CORS; the web dashboard/Speak page go through the Vite proxy
# and are same-origin. Override with CORS_ALLOW_ORIGINS (comma-separated).
_DEFAULT_CORS_ORIGINS: list[str] = [
    # Capacitor / native WebView origins.
    "capacitor://localhost",
    "ionic://localhost",
    "https://localhost",
    "http://localhost",
    # Existing local dev origins (Vite dev server + preview).
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
]


def _cors_origins() -> list[str]:
    raw = os.getenv("CORS_ALLOW_ORIGINS", "").strip()
    if raw:
        return [o.strip() for o in raw.split(",") if o.strip()]
    return list(_DEFAULT_CORS_ORIGINS)


app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins(),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_router)


@app.get("/health")
def health() -> dict:
    """Liveness probe."""
    return {"status": "ok"}


# --- "Connect phone" support: expose the current public (tunnel) URL. ---------
#
# The phone app can read GET /api/server-info to pick up the tunnel URL without
# the user typing it (the dashboard renders it as a QR code). The URL is
# resolved from PUBLIC_URL if set, otherwise from the local cloudflared quick
# tunnel's metrics endpoint. Start cloudflared with the metrics flag so the
# endpoint exists:
#
#   cloudflared tunnel --url http://localhost:8000 --metrics localhost:20241
#
# Then GET http://localhost:20241/quicktunnel returns JSON of the shape
# {"hostname": "<random-words>.trycloudflare.com"} (hostname only, no scheme).
_CLOUDFLARED_METRICS_URL = os.getenv(
    "CLOUDFLARED_METRICS_URL", "http://localhost:20241/quicktunnel"
)


def _quicktunnel_public_url() -> Optional[str]:
    """Best-effort query of the local cloudflared metrics server for the current
    quick-tunnel hostname. Returns an https URL, or None if cloudflared is not
    running, the endpoint is unreachable/slow (1s timeout), or the response is
    missing/malformed."""
    try:
        resp = httpx.get(_CLOUDFLARED_METRICS_URL, timeout=1.0)
        resp.raise_for_status()
        data = resp.json()
    except Exception:  # noqa: BLE001 - any failure -> public_url null
        return None
    if not isinstance(data, dict):
        return None
    hostname = data.get("hostname")
    if not isinstance(hostname, str) or not hostname.strip():
        return None
    hostname = hostname.strip()
    if hostname.startswith(("http://", "https://")):
        return hostname.rstrip("/")
    return f"https://{hostname}".rstrip("/")


def _resolve_public_url() -> Optional[str]:
    """PUBLIC_URL env wins; otherwise the cloudflared quick tunnel; else None."""
    env = os.getenv("PUBLIC_URL", "").strip()
    if env:
        return env.rstrip("/")
    return _quicktunnel_public_url()


@app.get("/api/server-info")
def server_info() -> dict:
    """Current public URL for the 'Connect phone' flow (or null if unknown)."""
    return {"public_url": _resolve_public_url()}


@app.post("/api/transcribe", response_model=SttResult)
async def transcribe(
    file: UploadFile = File(...),
    language: Optional[str] = Form(None),
) -> SttResult:
    """Transcribe an uploaded audio clip.

    Multipart form: `file` (the audio) and optional `language` hint. Not wired
    into /api/text yet — this is the standalone STT entry point.
    """
    contents = await file.read()
    if not contents:
        raise HTTPException(status_code=400, detail="Empty audio upload.")

    # Persist to a temp file (whisper reads from a path), then always clean up.
    suffix = os.path.splitext(file.filename or "")[1] or ".bin"
    tmp = tempfile.NamedTemporaryFile(delete=False, suffix=suffix)
    try:
        tmp.write(contents)
        tmp.close()
        try:
            return get_provider().transcribe(tmp.name, language)
        except Exception as exc:  # noqa: BLE001 - map decode failures to 400
            raise HTTPException(
                status_code=400, detail=f"Could not decode audio: {exc}"
            )
    finally:
        try:
            os.remove(tmp.name)
        except OSError:
            pass


@app.post("/api/alert", response_model=Incident)
async def post_alert(alert: AlertIn) -> Incident:
    """Tier 0 instant alert. Idempotent on incident_id.

    - New incident_id -> create at tier 0.
    - Existing incident_id -> return it unchanged (retry/duplicate),
      unless the incoming seq is newer (out-of-order protection keeps
      the higher seq).
    """
    existing = store.get(alert.incident_id)

    if existing is None:
        # First time we've seen this incident: create it at tier 0.
        now = time.time()
        incident = Incident(
            incident_id=alert.incident_id,
            lat=alert.lat,
            lon=alert.lon,
            device_id=alert.device_id,
            created_at=alert.created_at,
            received_at=now,
            seq=alert.seq,
            tier=0,
            tier_times={"t0": now},
            caller_name=alert.caller_name,
            caller_mobile=alert.caller_mobile,
            emergency_contact=alert.emergency_contact,
        )
        store.upsert(incident)
    else:
        # Known incident: do not create a new one (idempotent).
        incident = existing
        # Ignore stale/out-of-order packets with a lower seq.
        if alert.seq > existing.seq:
            existing.seq = alert.seq
            existing.received_at = time.time()
        # Fill coordinates if we didn't have them yet (never overwrite).
        if incident.lat is None and alert.lat is not None:
            incident.lat = alert.lat
        if incident.lon is None and alert.lon is not None:
            incident.lon = alert.lon
        if incident.caller_name is None and alert.caller_name is not None:
            incident.caller_name = alert.caller_name
        if incident.caller_mobile is None and alert.caller_mobile is not None:
            incident.caller_mobile = alert.caller_mobile
        if incident.emergency_contact is None and alert.emergency_contact is not None:
            incident.emergency_contact = alert.emergency_contact
        store.upsert(incident)

    # Tell every dashboard about the current state of this incident.
    await manager.broadcast({"type": "incident_update", "incident": incident.model_dump()})
    # Best-effort background address lookup (never delays the broadcast above).
    geocode.schedule_geocode(store, manager, incident)
    return incident


@app.post("/api/text", response_model=Incident)
async def post_text(payload: TextIn) -> Incident:
    """Tier 1 text packet + server-side Tier 2 extraction.

    Thin wrapper over the shared pipeline (see pipeline.process_text), which
    also powers POST /api/voice. Behaviour is unchanged from before the
    refactor: idempotent, out-of-order protected, tier never decreases.
    """
    return await process_text(store, manager, payload)


@app.post("/api/voice")
async def post_voice(
    file: UploadFile = File(...),
    incident_id: str = Form(...),
    device_id: str = Form(...),
    seq: int = Form(...),
    created_at: float = Form(...),
    language: Optional[str] = Form(None),
    lat: Optional[float] = Form(None),
    lon: Optional[float] = Form(None),
    caller_name: Optional[str] = Form(None),
    caller_mobile: Optional[str] = Form(None),
    emergency_contact: Optional[str] = Form(None),
) -> dict:
    """Full voice pipeline: transcribe -> Tier 1 broadcast -> Tier 2 broadcast.

    Transcription runs in a worker thread so the event loop (and WebSocket
    broadcasts) are never blocked. Returns the incident plus audio_bytes and
    stt_ms. Empty/undecodable audio -> 400; a silent (empty transcript) clip
    -> 422 without advancing the tier.
    """
    # Validate incident_id before it ever touches a file path (path traversal).
    if not audio_store.valid_incident_id(incident_id):
        raise HTTPException(
            status_code=400,
            detail="Invalid incident_id (allowed: letters, digits, '-', '_', max 64).",
        )

    contents = await file.read()
    audio_bytes = len(contents)
    if audio_bytes == 0:
        raise HTTPException(status_code=400, detail="Empty audio upload.")
    if audio_bytes > audio_store.MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=413,
            detail=f"Audio too large (max {audio_store.MAX_UPLOAD_BYTES} bytes).",
        )

    suffix = os.path.splitext(file.filename or "")[1] or ".bin"
    tmp = tempfile.NamedTemporaryFile(delete=False, suffix=suffix)
    try:
        tmp.write(contents)
        tmp.close()

        provider = get_provider()
        start = time.perf_counter()
        try:
            # Off-load the (blocking) transcription so broadcasts stay responsive.
            result = await asyncio.to_thread(provider.transcribe, tmp.name, language)
        except Exception as exc:  # noqa: BLE001 - map decode failures to 400
            raise HTTPException(
                status_code=400, detail=f"Could not decode audio: {exc}"
            )
        stt_ms = int((time.perf_counter() - start) * 1000)
    finally:
        try:
            os.remove(tmp.name)
        except OSError:
            pass

    transcript = (result.text or "").strip()
    if not transcript:
        # Silence: do not move the tier forward.
        raise HTTPException(
            status_code=422,
            detail="No speech detected in audio (empty transcript).",
        )

    # Tier 3: persist the original recording so responders can replay it, but
    # only when this packet will actually be accepted. A stale/duplicate
    # lower-seq upload must not overwrite the stored clip (same seq rule the
    # pipeline uses: a packet with seq < stored seq is ignored).
    existing = store.get(incident_id)
    accepted = existing is None or seq >= existing.seq

    audio_url: Optional[str] = None
    audio_mime: Optional[str] = None
    if accepted and audio_store.store_enabled():
        _, audio_mime = audio_store.save_audio(
            incident_id, contents, file.filename, file.content_type
        )
        audio_url = f"/api/audio/{incident_id}"

    # Feed the transcript through the shared pipeline as a text packet.
    text_payload = TextIn(
        incident_id=incident_id,
        device_id=device_id,
        text=transcript,
        language=result.language or language or "en",
        seq=seq,
        created_at=created_at,
        lat=lat,
        lon=lon,
        caller_name=caller_name,
        caller_mobile=caller_mobile,
        emergency_contact=emergency_contact,
    )
    incident = await process_text(
        store, manager, text_payload,
        extra_fields={
            "audio_bytes": audio_bytes,
            "stt_ms": stt_ms,
            "stt_provider": result.provider,
            "audio_url": audio_url,
            "audio_mime": audio_mime,
        },
    )

    return {
        "incident": incident.model_dump(),
        "audio_bytes": audio_bytes,
        "stt_ms": stt_ms,
        "audio_url": audio_url,
    }


@app.get("/api/audio/{incident_id}")
def get_audio(incident_id: str) -> FileResponse:
    """Return the stored original recording for an incident (Tier 3 replay)."""
    if not audio_store.valid_incident_id(incident_id):
        raise HTTPException(status_code=400, detail="Invalid incident_id.")
    path = audio_store.find_audio(incident_id)
    if path is None:
        raise HTTPException(status_code=404, detail="No recording for this incident.")
    return FileResponse(path, media_type=audio_store.media_type_for(path))


_SMS_HELP = (
    "EchoSOS SMS format: SOS <code> <T> <N> <lat>,<lon> [text]. "
    "code=4-8 letters/digits, T=A|F|M|P, N=0-9 injured, lat/lon decimal degrees. "
    "Example: SOS K3F9 A 2 12.9063,77.5656"
)


@app.post("/api/sms-inbound")
async def sms_inbound(request: Request):
    """Inbound SMS webhook (mock gateway shape: form fields `From` and `Body`).

    Accepts the form encoding SMS providers (e.g. Twilio) use, and JSON too.
    A valid message creates/updates one incident (id `sms-<code>`, idempotent)
    at tier 2 with channel "sms"; an invalid one returns 400 with a help string.
    This step does NOT connect to a real SMS provider.
    """
    from_number: Optional[str] = None
    body: Optional[str] = None
    content_type = request.headers.get("content-type", "")
    if "application/json" in content_type:
        try:
            data = await request.json()
        except Exception:  # noqa: BLE001
            data = {}
        from_number = data.get("From") or data.get("from")
        body = data.get("Body") or data.get("body")
    else:
        form = await request.form()
        from_number = form.get("From") or form.get("from")
        body = form.get("Body") or form.get("body")

    parsed = parse_sms(body or "")
    if parsed is None:
        return PlainTextResponse(_SMS_HELP, status_code=400)

    now = time.time()
    incident_id = f"sms-{parsed['code']}"
    injured = parsed["injured_count"]

    # Reuse the text pipeline's urgency classifier (no duplicated keyword
    # lists). Any free text is fed in as the classifier's text, so a critical
    # word there (e.g. "bleeding") or an injured count >= 3 yields HIGH with its
    # usual reason.
    norm_text = fold_text(parsed["text"])
    urgency, urgency_reason = _classify_urgency(
        norm_text, parsed["incident_type"], injured, injured is not None
    )
    # SMS-specific policy on top of the shared result:
    #   - a reported fire is always HIGH;
    #   - an SMS is never LOW (an emergency SMS is at least MEDIUM).
    if parsed["incident_type"] == "fire":
        urgency, urgency_reason = "high", "high: fire reported"
    elif urgency != "high":
        # An emergency SMS is at least MEDIUM. This also overrides the
        # extraction's category floor reason so SMS has one consistent message.
        urgency, urgency_reason = "medium", "medium: emergency SMS reported"
    summary = _build_summary(parsed["incident_type"], injured, urgency)

    existing = store.get(incident_id)
    if existing is None:
        incident = Incident(
            incident_id=incident_id,
            device_id=mask_number(from_number),
            created_at=now,
            received_at=now,
            seq=1,
            tier=2,
            tier_times={"t0": now, "t1": now, "t2": now},
            channel="sms",
        )
    else:
        # Idempotent: update the same incident, never create a duplicate.
        incident = existing
        incident.received_at = now
        incident.device_id = mask_number(from_number)

    incident.lat = parsed["lat"]
    incident.lon = parsed["lon"]
    incident.incident_type = parsed["incident_type"]
    incident.injured_count = injured
    incident.urgency = urgency
    incident.urgency_reason = urgency_reason
    incident.summary = summary
    incident.text = parsed["text"] or None
    incident.channel = "sms"
    store.upsert(incident)

    await manager.broadcast(
        {"type": "incident_update", "incident": incident.model_dump()}
    )
    # Best-effort background address lookup (never delays the broadcast above).
    geocode.schedule_geocode(store, manager, incident)
    return PlainTextResponse("EchoSOS: received")


@app.post("/api/incidents/{incident_id}/ack")
async def ack_incident(incident_id: str) -> dict:
    """Responder acknowledgement. Sets acked_at the first time only (idempotent).

    Not subject to the seq/tier guards: this is an operator action, independent
    of the incident's packet pipeline. Later calls change nothing and return the
    existing value. Only the first ack broadcasts an incident_update.
    """
    incident = store.get(incident_id)
    if incident is None:
        raise HTTPException(status_code=404, detail="Unknown incident.")
    if incident.acked_at is None:
        incident.acked_at = datetime.now(timezone.utc).isoformat()
        store.upsert(incident)
        await manager.broadcast(
            {"type": "incident_update", "incident": incident.model_dump()}
        )
    return {"acked": True, "acked_at": incident.acked_at}


@app.post("/api/incidents/{incident_id}/arrived", response_model=Incident)
async def mark_arrived(incident_id: str) -> Incident:
    """Responder on scene. Sets arrived_at (and response_seconds) once, then
    broadcasts. Idempotent: repeat calls don't overwrite the first arrival time.
    """
    incident = store.get(incident_id)
    if incident is None:
        raise HTTPException(status_code=404, detail="Unknown incident.")
    if incident.arrived_at is None:
        now = datetime.now(timezone.utc)
        incident.arrived_at = now.isoformat()
        # Time from when the caller created the incident to arrival. Guard
        # against clock skew producing a negative value.
        incident.response_seconds = max(0.0, now.timestamp() - incident.created_at)
        store.upsert(incident)
        await manager.broadcast(
            {"type": "incident_update", "incident": incident.model_dump()}
        )
    return incident


@app.post("/api/incidents/{incident_id}/resolve", response_model=Incident)
async def resolve_incident(incident_id: str) -> Incident:
    """Mark an incident resolved. Sets resolved + resolved_at once, then
    broadcasts. Repeat calls on an already-resolved incident change nothing."""
    incident = store.get(incident_id)
    if incident is None:
        raise HTTPException(status_code=404, detail="Unknown incident.")
    if not incident.resolved:
        incident.resolved = True
        incident.resolved_at = datetime.now(timezone.utc).isoformat()
        store.upsert(incident)
        await manager.broadcast(
            {"type": "incident_update", "incident": incident.model_dump()}
        )
    return incident


@app.post("/api/incidents/{incident_id}/reopen", response_model=Incident)
async def reopen_incident(incident_id: str) -> Incident:
    """Undo a resolve: clear resolved + resolved_at, then broadcast. A no-op
    (no broadcast) if the incident was already open."""
    incident = store.get(incident_id)
    if incident is None:
        raise HTTPException(status_code=404, detail="Unknown incident.")
    if incident.resolved or incident.resolved_at is not None:
        incident.resolved = False
        incident.resolved_at = None
        store.upsert(incident)
        await manager.broadcast(
            {"type": "incident_update", "incident": incident.model_dump()}
        )
    return incident


_LOCATION_HISTORY_CAP = 200


@app.post("/api/incidents/{incident_id}/location", response_model=Incident)
async def post_location(incident_id: str, loc: LocationIn) -> Incident:
    """Record a live-location fix for an active incident and broadcast it.

    Keeps the latest point in live_location and a bounded trail in
    location_history (capped at 200, oldest dropped). A point whose ts is older
    than the current live_location's ts is ignored, so an out-of-order ping from
    a flaky connection never makes the marker jump backward. 404 for unknown id.
    """
    incident = store.get(incident_id)
    if incident is None:
        raise HTTPException(status_code=404, detail="Unknown incident.")

    # Drop stale / out-of-order pings.
    if incident.live_location is not None and loc.ts < incident.live_location.ts:
        return incident

    point = LocationPoint(lat=loc.lat, lon=loc.lon, accuracy=loc.accuracy, ts=loc.ts)
    incident.live_location = point
    incident.location_history.append(point)
    if len(incident.location_history) > _LOCATION_HISTORY_CAP:
        # Drop oldest on overflow.
        del incident.location_history[: -_LOCATION_HISTORY_CAP]
    store.upsert(incident)

    await manager.broadcast(
        {
            "type": "incident_location",
            "id": incident_id,
            "lat": point.lat,
            "lon": point.lon,
            "ts": point.ts,
        }
    )
    return incident


@app.get("/api/incidents/{incident_id}/status")
def incident_status(incident_id: str) -> dict:
    """Public, minimal ack status for a sender to poll.

    Returns ONLY {acked, acked_at, category, flags}:
      - category: the incident's category slug (e.g. "road_accident") or null;
      - flags: generic first-aid slugs from the critical-word matches.
    Never exposes text, summary, urgency_reason, address or coordinates. 404 for
    an unknown id.
    """
    incident = store.get(incident_id)
    if incident is None:
        raise HTTPException(status_code=404, detail="Unknown incident.")
    return {
        "acked": incident.acked_at is not None,
        "acked_at": incident.acked_at,
        "category": incident.incident_type,
        "flags": critical_flags(incident.text),
    }


@app.get("/api/incidents", response_model=List[Incident])
def get_incidents() -> List[Incident]:
    """Return all incidents, newest first."""
    return store.all_newest_first()


@app.delete("/api/incidents/{incident_id}", status_code=204)
async def delete_incident(incident_id: str) -> Response:
    """Delete an incident from the store, remove any stored audio, and notify
    dashboards. Returns 204 on success, 404 if the id is unknown.

    The broadcast uses the existing `incident_deleted` / `incident_id` message
    (already handled by the dashboard) so every open board drops the card.
    """
    removed = store.delete(incident_id)
    if removed is None:
        raise HTTPException(status_code=404, detail="Unknown incident.")
    if audio_store.valid_incident_id(incident_id):
        audio_store.delete_audio(incident_id)
    await manager.broadcast({"type": "incident_deleted", "incident_id": incident_id})
    return Response(status_code=204)


@app.websocket("/ws/dashboard")
async def ws_dashboard(websocket: WebSocket) -> None:
    """Dashboard live feed.

    On connect, send a full snapshot; then stay open to receive
    broadcasts. Incoming client messages are ignored for now.
    """
    await manager.connect(websocket)
    try:
        snapshot = [i.model_dump() for i in store.all_newest_first()]
        await manager.send_json(websocket, {"type": "snapshot", "incidents": snapshot})
        # Keep the connection alive; we only push, so just drain input. A client
        # heartbeat "ping" is answered with a pong (not an error, not a broadcast).
        while True:
            message = await websocket.receive_text()
            if message == "ping":
                await manager.send_json(websocket, {"type": "pong"})
    except WebSocketDisconnect:
        manager.disconnect(websocket)
    except Exception:  # noqa: BLE001 - ensure we always clean up
        manager.disconnect(websocket)
