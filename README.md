<div align="center">

<img src="docs/logo.svg" alt="EchoSOS logo" width="96" height="96" />

# EchoSOS

**Speak your emergency. Works on weak networks.**

[![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.165%2B-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Capacitor 9](https://img.shields.io/badge/Capacitor-9-119EFF?logo=capacitor&logoColor=white)](https://capacitorjs.com/)
[![Tests](https://img.shields.io/badge/tests-436%20passing-success)](#testing)

</div>

---

## The problem

In an emergency, a person in trouble often has only a bad network — the edge of a
cell, congested 2G, or a nearly-dead connection. Uploading a full voice recording
or waiting on a phone call can take tens of seconds or simply fail, and a
responder sees **nothing** until the whole thing arrives. People also panic in
their own language, not in a form. And when the mobile data drops out entirely —
mid-incident, while someone is being moved — the map goes stale at the worst
possible moment.

## The solution

EchoSOS splits one emergency message into **tiers** so the control room gets
*something* almost immediately and *more* as bandwidth allows:

- The moment the caller taps, a tiny **alert packet** (~0.4 KB) goes out — a dot
  on the map within a round trip.
- The voice clip is captured at a **low bitrate** (16/12 kbps Opus) so it is a
  few KB, not a few hundred.
- The backend **transcribes** it (English / Hindi / Kannada) and **extracts**
  structured fields — incident type, injured count, a scored urgency with a
  plain-language reason — using simple rules, no LLM.

Once help is on the way, EchoSOS keeps the two sides connected: the caller's
phone **streams its live location** to the dashboard, the caller sees an **ETA
card** counting down, and if mobile data disappears the phone **falls back to
automatic SMS location updates** — every 60 seconds, with no interaction at all.

A responder **dashboard** shows every incident live over WebSocket, with a map,
response-time tracking, and a resolve/reopen lifecycle.

---

## Screenshots

|  Dashboard — live incident + location tracking (responder, PC)  |  Incident details  |
|:---:|:---:|
| ![Dashboard with live location tracking](docs/screenshots/dashboard_overview.png) | ![Incident details](docs/screenshots/incident_details.png) |

|  Speak page (caller app)  |  "Help arriving" ETA + acknowledgement + first-aid  |
|:---:|:---:|
| <img src="docs/screenshots/phone-speak.jpeg" width="220" alt="Speak page" /> | <img src="docs/screenshots/phone-ack-tips.png" width="220" alt="ETA tracker, acknowledgement and first-aid tips" /> |

> See also the [**Connect phone** QR flow](docs/screenshots/connect_phone_qr.png)
> and the [home-screen SOS widget](docs/screenshots/phone-widget.jpeg).

---

## How the tiers work

Each tier is a separate broadcast over the same WebSocket, so the dashboard
updates progressively. The tier only ever moves forward.

```mermaid
flowchart LR
    T0["Tier 0 — Instant alert<br/>~0.4 KB<br/>id, lat/lon, time"]
    T1["Tier 1 — Transcript<br/>~17-27 KB voice clip<br/>(16 kbps Opus) → text"]
    T2["Tier 2 — Extraction<br/>tiny JSON<br/>type, injured, urgency + reason"]
    T3["Tier 3 — Stored audio<br/>clip kept on disk<br/>for replay"]
    T0 --> T1 --> T2 --> T3
```

| Tier | What it carries | Approx. size | Source |
|---|---|---|---|
| **Tier 0** | Instant alert: incident id, coordinates, device, timestamp | ~0.4 KB (422 B measured, incl. headers) | tap |
| **Tier 1** | Low-bitrate voice clip, then its transcript | ~17–27 KB clip (16 kbps Opus) | recording → STT |
| **Tier 2** | Extracted fields: incident type, injured count, scored urgency + reason, summary | tiny JSON | rule-based `extract()` |
| **Tier 3** | The uploaded clip stored locally so responders can replay it | on-disk only (`STORE_AUDIO=1`) | server |

Sizes are the real measured values from [`docs/BENCHMARK.md`](docs/BENCHMARK.md).

---

## Architecture

```mermaid
flowchart TD
    subgraph Phone["📱 Caller phone (Android app / browser)"]
        Speak["Speak page<br/>record + low-bitrate encode"]
        Widget["Home-screen SOS widget<br/>one-tap deep link"]
        Live["Live location<br/>watchPosition → /location"]
        SMSc["Auto SMS fallback<br/>(no data, native plugin)"]
    end

    subgraph Net["Public HTTPS"]
        CF["cloudflared quick tunnel"]
    end

    subgraph Backend["FastAPI backend"]
        API["API + WebSocket<br/>/api/alert, /api/transcribe,<br/>/location, /ws/dashboard"]
        Pipe["Pipeline<br/>Tier 0→1→2→3"]
        STT["STT<br/>Whisper / IndicConformer"]
        Extract["Extraction<br/>rule-based triage"]
        Store["Store<br/>in-memory incidents"]
    end

    Dash["🖥️ Responder dashboard<br/>live cards + map + lifecycle"]
    Geo["Nominatim<br/>address lookup"]

    Speak -->|alert + voice| CF --> API
    Widget -->|echosos://sos| Speak
    Live -->|GPS pings| CF
    API --> Pipe --> STT --> Extract --> Store
    Store -->|WebSocket: incidents, location, lifecycle| Dash
    Store -.best effort.-> Geo
    SMSc -.->|SOS + location text| Gateway["SMS gateway<br/>(mock: simulate_sms.py)"] -->|/api/sms-inbound| API
```

---

## Features

**Voice triage**
- Record in **English, Hindi or Kannada**; low-bitrate Opus keeps packets tiny.
- **Scored urgency** (low / medium / high) with a **visible plain-language
  reason**, so responders see *why* something was ranked high.
- **Hard-trigger keywords** for life-critical categories — including
  **kidnapping / abduction** (English, Hindi and Kannada, in both native script
  and romanized forms), which forces **HIGH urgency + crime**.
- **Code-switched loanwords** handled: common English emergency words spoken
  inside a Hindi/Kannada sentence (e.g. *accident*, *bleeding*, *fire*, *police*
  transliterated into Devanagari/Kannada) are matched, so a mixed-language
  message no longer under-triages.

**Live tracking & ETA**
- **Live location tracking** for active incidents: while the phone has data, it
  streams its GPS fix to the backend, which broadcasts it over WebSocket. The
  dashboard shows a **pulsing "LIVE" marker**, the **path travelled**, and marks
  the incident live when a fix arrived in the last few seconds.
- **"Help arriving" ETA card** on the caller's screen once the alert is
  acknowledged — a countdown and progress bar ("Responder dispatched" → "on the
  way" → "nearby" → "arriving now"). It is clearly labelled *estimated — not
  live tracking*.

**Resilience**
- **Automatic offline SMS (no data):** on the native Android app, if the phone
  goes offline while an incident is active, EchoSOS sends **one SOS SMS
  immediately and then one every 60 seconds** with the latest GPS fix — **zero
  user interaction** — via a custom Capacitor plugin that calls Android's
  `SmsManager` directly. It stops automatically on reconnect.
- **Manual SMS fallback:** builds one short SMS and opens the messaging app
  pre-filled. Format (fits in 160 chars):
  ```
  SOS <code> <T> <N> <lat>,<lon>   [optional free text]
  ```
  `<T>` = `A` accident / `F` fire / `M` medical / `P` police. Example:
  `SOS K3F9 A 2 12.9063,77.5656`
- **Offline queue:** a message captured while offline is held and retried
  automatically.

**Responder tools**
- **Incident lifecycle:** mark **arrived** (records a server-computed response
  time), **resolve** / **reopen**, and **delete**. Resolved incidents grey out
  and sort to the bottom; an **Active / Resolved / All** filter (default Active)
  keeps the board focused. All changes broadcast live over WebSocket.
- **Acknowledgement** so the caller can see help is coming, plus **first-aid
  tips** surfaced on the phone.
- **Address lookup** from coordinates via OpenStreetMap Nominatim (best-effort,
  rate-limited, cached).

**Android app**
- Native Android wrapper with a **home-screen SOS widget** and a **Connect phone
  QR** flow to point the app at the server with no typing — see
  [`docs/PHONE_APP_SETUP.md`](docs/PHONE_APP_SETUP.md).

---

## Benchmark

Real measured sizes/times over **modeled** network links — an estimate, not a
field measurement. Compression accounts for the byte savings; the Tier 0 alert
accounts for the near-instant *first signal*. Full method and per-clip values
are in [`docs/BENCHMARK.md`](docs/BENCHMARK.md).

**Link profile: 2G-like** _(modeled: 50 kbps up, 800 ms RTT)_

| Language | Scenario | First signal (s) | Text (s) | Full details (s) | Bytes sent | Bytes saved % |
|---|---|--:|--:|--:|--:|--:|
| en | Baseline (raw upload) | 35.62 | 35.62 | 35.62 | 145,526 | 0.0% |
| en | Baseline + Opus (no Tier 0, 16 kbps) | 15.63 | 15.63 | 15.63 | 20,566 | 85.9% |
| en | EchoSOS (tiered, 16 kbps) | **2.47** | 14.03 | 14.03 | 20,988 | 85.6% |
| en | EchoSOS (tiered, 12 kbps) | **2.47** | 13.43 | 13.43 | 16,739 | 88.5% |
| hi | EchoSOS (tiered, 16 kbps) | **2.47** | 18.06 | 18.06 | 24,952 | 85.7% |
| kn | EchoSOS (tiered, 16 kbps) | **2.47** | 19.02 | 19.02 | 27,302 | 85.4% |

**Assumptions (stated honestly):** a 300-byte HTTP overhead per request, a
2-RTT connection handshake on the first request, and three modeled link profiles
(2G-like, Slow 3G, 4G). STT time, clip sizes and alert bytes are measured on the
dev machine; the network link is modeled. Real-network results from a phone may
differ. See [`docs/BENCHMARK.md`](docs/BENCHMARK.md) for the Slow 3G / 4G tables
and the full assumptions.

---

## Quick start

### Prerequisites (Fedora)

```bash
# System tools
sudo dnf install ffmpeg          # audio decode for STT (incl. ffprobe)
curl -LsSf https://astral.sh/uv/install.sh | sh   # uv (Python runner)

# Node.js 20+ — via dnf, nvm, or nodejs.org
sudo dnf install nodejs npm

# cloudflared (only for the phone test) — see Cloudflare's downloads page
```

| Tool | Why |
|---|---|
| [`uv`](https://docs.astral.sh/uv/) | Runs the Python backend, manages deps + Python version |
| **ffmpeg** (incl. `ffprobe`) | Backend decodes uploaded audio for STT |
| **Node.js 20+** / **npm** | Builds and serves the frontend |
| [`cloudflared`](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) | HTTPS tunnel — only for the phone test |
| Hugging Face account + token | Only for gated Hindi/Kannada STT model |

### Install

```bash
# Backend (English/Whisper only — lighter, no PyTorch)
uv sync
# …or include Hindi/Kannada STT (CPU torch + transformers)
uv sync --extra indic

# Frontend
cd frontend && npm install && cd ..
```

### Configure (optional)

Copy [`.env.example`](.env.example) → `.env` (backend) and
[`frontend/.env.example`](frontend/.env.example) → `frontend/.env.local`.
Defaults work out of the box. Key variables:

| Variable | What it does |
|---|---|
| `WHISPER_MODEL` | Whisper size: `tiny`…`large-v3` (bigger = slower, better). Default `small`. |
| `WHISPER_COMPUTE` | CTranslate2 compute type: `int8` (default) … `float32`. |
| `WHISPER_BEAM` | Beam size; `1` = greedy (fastest). |
| `STT_PROVIDER` | `auto` (default) / `whisper` / `indic` / `sarvam`. |
| `STORE_AUDIO` | `1` keep the clip for replay (default), `0` keep nothing on disk. |
| `INDIC_DECODER` | IndicConformer decoder: `rnnt` (default) or `ctc`. |
| `INDIC_REVISION` / `TORCH_THREADS` | Optional: pin HF model revision / cap torch threads. |
| `SARVAM_API_KEY` | Required only when `STT_PROVIDER=sarvam`. |
| `NOMINATIM_CONTACT` | **Required for address lookup** — your real email / project URL. Empty disables geocoding. |
| `GEOCODING_ENABLED` | `1` on (default), `0` never geocode. |
| `ADDRESS_LANG` | Language for returned addresses (default `en`). |
| `NOMINATIM_URL` | Optional: point at a self-hosted Nominatim. |
| `VITE_SMS_NUMBER` (frontend) | SMS fallback / auto-SMS destination. **Fake placeholder by default — never a real emergency number.** |
| `VITE_API_BASE` (frontend) | Absolute API base for the native build; empty for web. |

### Run (local, three terminals from the project root)

```bash
# 1. Backend — FastAPI on :8000 (drop --extra indic for English only)
uv run --extra indic uvicorn backend.app.main:app --reload --port 8000

# 2. Frontend — Vite dev server on :5173 (proxies /api and /ws to :8000)
cd frontend && npm run dev

# 3. (optional) Seed demo incidents
uv run python scripts/seed_demo.py
```

Open **http://localhost:5173/** (dashboard) and **http://localhost:5173/speak**
(caller). The recorder works on `localhost` in a desktop browser.

### Run on a phone

A real phone mic needs HTTPS. Expose the backend with a tunnel — the
`--metrics` flag lets the **Connect phone** QR pick up the URL automatically:

```bash
cloudflared tunnel --url http://localhost:8000 --metrics localhost:20241
```

> **Note:** live location tracking and the automatic offline-SMS fallback are
> features of the **native Android app** (GPS + `SmsManager`), not the mobile
> browser.

### Build & install the Android APK

```bash
cd frontend
npm run cap:apk
#  → frontend/android/app/build/outputs/apk/debug/app-debug.apk
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

The app requests microphone, location and **SMS** permissions at launch (SMS is
used only for the no-data location fallback). Full phone walkthrough (QR connect,
widget, troubleshooting): [`docs/PHONE_APP_SETUP.md`](docs/PHONE_APP_SETUP.md).

### Simulate inbound SMS

```bash
# with the backend running on :8000
PYTHONPATH=. uv run python scripts/simulate_sms.py
```

Posts example `From`/`Body` webhook messages (plus one invalid and one
duplicate) to `/api/sms-inbound`. **It does not talk to any real SMS provider.**

---

## Testing

```bash
# Backend (pytest) — 312 tests
uv run pytest -q

# Frontend (vitest) + production build — 124 tests
cd frontend && npm test && npm run build
```

**436 tests pass** in total (312 backend + 124 frontend).

The **golden triage set** ([`backend/tests/golden_triage.yaml`](backend/tests/golden_triage.yaml))
is a regression suite of **138 cases** covering English, Hindi and Kannada in
both native script and romanized forms — fire, drowning, stabbing, armed
threats, kidnapping, theft-with-screaming, medical collapse, minor cuts,
negations, code-switched loanwords, and more. Each case asserts a `min_urgency`
(under-triage is a **hard failure**) and optionally a `max_urgency` (over-triage
is reported). See
[`backend/tests/test_golden_triage.py`](backend/tests/test_golden_triage.py).

---

## Honest limitations and roadmap

**Current limitations**
- **Mock SMS gateway** — `scripts/simulate_sms.py` only; no real provider wired.
  The native auto-SMS fallback sends through the phone's own carrier, but the
  *inbound* side is still mocked.
- **Quick tunnel for the demo** — cloudflared's URL changes every restart.
- **Rule-based extraction** — no LLM; triage is keyword/pattern scoring.
- **In-memory store** — incidents (and their location history) are lost on
  backend restart.
- **ETA is a mock** — the "help arriving" countdown is a deterministic estimate,
  not real dispatch data, and is labelled as such.
- **Hindi/Kannada tips need native-speaker review** before any real use.
- **Public Nominatim** — bound by its usage policy; self-host for production.

**Roadmap** _(not built yet)_
- Persistent storage for incidents and location history.
- A real SMS provider integration (e.g. Twilio) behind `/api/sms-inbound`.
- Real responder-position data behind the ETA card.
- A stable hosted deployment instead of a quick tunnel.
- Reviewed, localized first-aid guidance.

---

## Project structure

```
EchoSOS/
├── backend/        # FastAPI app, pipeline, STT, extraction, store, tests
│   ├── app/
│   ├── data/
│   └── tests/      # incl. golden_triage.yaml
├── frontend/       # React + Vite dashboard & Speak page; Capacitor Android
│   ├── android/    # native wrapper + custom SMS plugin
│   ├── public/
│   └── src/
├── docs/           # BENCHMARK.md, PHONE_APP_SETUP.md, screenshots, logo
├── samples/        # sample audio clips
├── scripts/        # benchmark, seed_demo, simulate_sms, STT tools
├── pyproject.toml
└── README.md
```

---

## Team

| Name | GitHub |
|---|---|
| Sayan | [@S-fury966](https://github.com/S-fury966) |
| _teammate_ | _@placeholder_ |
| _teammate_ | _@placeholder_ |
