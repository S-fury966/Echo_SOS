# EchoSOS — Phone App Setup Guide

This guide walks you through getting the **EchoSOS Android app** onto someone
else's phone and connecting it to your running backend, start to finish. By the
end, the other person can open the app, tap the big button (or the home-screen
SOS widget), and have their emergency voice message land live on your responder
dashboard.

> **What this is.** EchoSOS has two sides:
> - a **responder dashboard** that you run on a PC, and
> - a **phone side** for the person in trouble.
>
> The phone side can run two ways: in a **mobile browser** (quickest, no install
> — see the "Run on a phone" section of the main [README](../README.md)), or as
> the **native Android app** (home-screen icon, one-tap SOS widget, QR-based
> setup). **This guide covers the native Android app.**

---

## How the pieces fit together

```
   [ Android phone ]                        [ Your PC ]
   EchoSOS app  ──────── internet ────────▶ cloudflared tunnel ──▶ Backend (:8000)
   (talks to the tunnel URL)                                        ▲
                                            Dashboard (:5173) ───────┘
                                            shows the "Connect phone" QR
```

- The **backend** (FastAPI, port 8000) receives alerts and runs the triage
  pipeline.
- The **dashboard** (Vite dev server, port 5173) is the responder view on your
  PC, and it shows the **"Connect phone" QR code**.
- A **cloudflared tunnel** gives the backend a public HTTPS address so the phone
  can reach it over the internet. A phone microphone needs HTTPS — this is what
  provides it.
- The **phone app** stores a "Server address". It is set either by **scanning
  the QR** (no typing) or by **pasting the URL** into the app's Server settings.

The tunnel URL changes every time you restart cloudflared, so the QR / paste
step is how the phone picks up the current address.

---

## Part A — One-time: build the APK (done on your PC)

You only need to do this once (or whenever the app code changes). The result is
a single `app-debug.apk` file you send to the other phone.

### A.1 Prerequisites for building

| Tool | Why |
|---|---|
| **Node.js 20+** and **npm** | Build the web bundle Capacitor wraps |
| **JDK 17+** | Android Gradle build |
| **Android SDK** | Compiles the APK. Easiest via [Android Studio](https://developer.android.com/studio); or the command-line tools |
| **`adb`** (Android Platform Tools) | Optional — installs the APK over USB |

Make sure the Android SDK location is known to Gradle. Either install Android
Studio (which sets it up), or set `ANDROID_HOME` / create
`frontend/android/local.properties` with:

```
sdk.dir=/absolute/path/to/Android/Sdk
```

### A.2 Build the debug APK

From the project root:

```bash
cd frontend
npm install
npm run cap:apk
```

`cap:apk` does three things: builds the web app (`npm run build`), syncs it into
the Android project (`npx cap sync android`), then runs the Gradle debug build.
When it finishes it prints the APK path, which will be:

```
frontend/android/app/build/outputs/apk/debug/app-debug.apk
```

> If Gradle complains it can't find the SDK, revisit **A.1** (`local.properties`
> / `ANDROID_HOME`). If you have Android Studio, you can instead open
> `frontend/android` in it and use **Build → Build APK(s)**.

### A.3 Get the APK onto the other phone

Pick whichever is convenient:

- **USB (adb):** plug in the phone with USB debugging enabled, then
  `adb install -r frontend/android/app/build/outputs/apk/debug/app-debug.apk`
- **File transfer:** copy `app-debug.apk` to the phone (email, cloud drive,
  cable, QR share, etc.) and open it on the phone to install.

Because this is a debug APK (not from the Play Store), the phone will ask you to
allow **"Install unknown apps"** for whatever app opened the file (Files,
Chrome, etc.). Allow it, then confirm the install. You should now see an
**EchoSOS** icon in the app drawer.

---

## Part B — Every session: start the backend, dashboard, and tunnel (on your PC)

Follow the main [README](../README.md) → **Install** section first if you have
not set up the backend/frontend dependencies (`uv sync`, and
`cd frontend && npm install`). Then, from the project root, use **three
terminals**:

```bash
# Terminal 1 — Backend (FastAPI on :8000).
# Drop `--extra indic` if you only need English (Whisper).
uv run --extra indic uvicorn backend.app.main:app --reload --port 8000

# Terminal 2 — Dashboard (Vite dev server on :5173).
cd frontend && npm run dev

# Terminal 3 — Public HTTPS tunnel to the BACKEND, with the metrics flag.
cloudflared tunnel --url http://localhost:8000 --metrics localhost:20241
```

Two things are important here:

1. **The tunnel points at port 8000 (the backend)** — not 5173. The native app
   talks to the backend directly (it has no Vite proxy), so the public URL must
   be the backend's.
2. **The `--metrics localhost:20241` flag is required.** It lets the backend's
   `GET /api/server-info` read the current tunnel hostname and render it as the
   QR code. Without it, the "Connect phone" dialog will just show instructions
   instead of a QR.

cloudflared will print a URL like `https://<random-words>.trycloudflare.com`.
You don't need to copy it by hand — the dashboard reads it automatically.

> **CORS note:** no extra configuration is needed. The app's WebView origin
> (`https://localhost`) is already in the backend's default CORS allowlist. You
> can override it with the `CORS_ALLOW_ORIGINS` env var if you ever need to.

---

## Part C — Connect the phone (the QR flow)

1. On your **PC**, open the dashboard: **http://localhost:5173/**
2. In the top bar, click **"Connect phone"**. A dialog appears with a **QR
   code** and the current server URL.
   - If it instead shows *"No public URL yet"* with cloudflared instructions,
     your tunnel in Terminal 3 isn't up yet or is missing `--metrics
     localhost:20241`. Fix that — **the dialog refreshes itself every few
     seconds**, so once the tunnel is running the QR appears on its own (no need
     to close and reopen).
3. On the **phone**, open the regular **camera app** and point it at the QR
   code. The QR encodes a link of the form `echosos://config?server=<url>`. Tap
   the notification/prompt the camera shows — it will open the **EchoSOS app**.
4. The app saves the server address and jumps to the Speak screen showing
   **"Connected to &lt;host&gt;"**. That's it — the phone is pointed at your
   backend.

### If the camera can't scan it

Open the **EchoSOS app → Server settings** and **paste** the URL shown next to
the QR (use the **Copy** button on the dashboard to copy it, then send it to the
phone). Save, and the app will connect the same way.

> The saved address persists on the phone. But remember the **tunnel URL changes
> each time you restart cloudflared** — after a restart, just scan the new QR (or
> paste the new URL) again.

---

## Part D — Use it (end-to-end test)

On the **phone**, in the EchoSOS app:

1. Pick a language (English / Hindi / Kannada).
2. Tap the big button to **record**, then tap again (or wait for the ~20s
   auto-stop) to **send**. Grant the **microphone** and **location** permissions
   when prompted.
3. On the **PC dashboard** (http://localhost:5173/), the incident should appear
   **live** within a second or two — first as an instant alert, then filling in
   the transcript, extracted fields, and map location.

### One-tap SOS widget (optional)

The app also installs a home-screen **SOS widget**. Long-press the phone's home
screen → **Widgets** → find **EchoSOS** → drag it onto the home screen. Tapping
it opens the app straight into a short SOS countdown (with a Cancel button)
before sending — for the fastest possible alert.

---

## Troubleshooting

| Symptom | Likely cause / fix |
|---|---|
| "Connect phone" shows cloudflared instructions, no QR | Tunnel (Terminal 3) not running, or missing `--metrics localhost:20241`. Start it; the dialog auto-refreshes. |
| Camera scans the QR but nothing opens | The app isn't installed, or the phone didn't register the `echosos://` link handler. Reinstall the APK, then try again — or use the paste method (Part C). |
| App says it can't reach the server | The tunnel URL changed (cloudflared was restarted). Re-scan the current QR / re-paste the URL. Also confirm the backend (Terminal 1) is running. |
| Recording fails / no mic | Grant the app Microphone permission (Android Settings → Apps → EchoSOS → Permissions). HTTPS is required for the mic — the tunnel provides it, so make sure you connected via the tunnel URL, not a plain `http://` address. |
| No location on the incident | Grant the Location permission; location is best-effort and the alert still sends without it. |
| Gradle build can't find the Android SDK | Set `ANDROID_HOME` or add `sdk.dir=...` to `frontend/android/local.properties` (Part A.1). |

---

## Quick reference

```bash
# Build the APK (once):
cd frontend && npm install && npm run cap:apk
#   → frontend/android/app/build/outputs/apk/debug/app-debug.apk

# Install over USB:
adb install -r frontend/android/app/build/outputs/apk/debug/app-debug.apk

# Each session (three terminals, from the project root):
uv run --extra indic uvicorn backend.app.main:app --reload --port 8000
cd frontend && npm run dev
cloudflared tunnel --url http://localhost:8000 --metrics localhost:20241

# Then: PC dashboard http://localhost:5173/  →  "Connect phone"  →  scan QR on phone.
```
