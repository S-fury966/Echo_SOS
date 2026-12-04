# Building the EchoSOS Android app (Capacitor) on Fedora

The React frontend is wrapped with Capacitor. `appId = com.echosos.app`,
`appName = EchoSOS`, `webDir = dist`. This scaffold targets **compileSdk 36**,
**minSdk 24**, **AGP 8.13**, **Gradle 8.14** (via the wrapper). AGP 8.x needs
**JDK 17**.

> Status in this repo: the Android SDK was **not** installed in the dev
> environment, so the Gradle build was **not** run here. Follow the steps below
> on a machine with the SDK to produce the APK.

## 1. Prerequisites (Fedora)

```bash
# JDK 17 (AGP 8.x requires 17; newer JDKs can break the build)
sudo dnf install -y java-17-openjdk-devel
# point the build at JDK 17 explicitly
export JAVA_HOME=/usr/lib/jvm/java-17-openjdk
export PATH="$JAVA_HOME/bin:$PATH"
java -version   # should say 17

# Node 20+ and the repo deps (already present if you ran the app)
node -v
```

## 2. Android command-line tools + SDK (sdkmanager)

```bash
# Download the command-line tools (check developer.android.com for the latest)
export ANDROID_HOME="$HOME/Android/Sdk"
mkdir -p "$ANDROID_HOME/cmdline-tools"
cd /tmp
curl -LO https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip
unzip -q commandlinetools-linux-*.zip -d "$ANDROID_HOME/cmdline-tools"
# sdkmanager expects to live in cmdline-tools/latest/
mv "$ANDROID_HOME/cmdline-tools/cmdline-tools" "$ANDROID_HOME/cmdline-tools/latest"

# PATH + env (add these to ~/.bashrc to persist)
export ANDROID_HOME="$HOME/Android/Sdk"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$PATH"

# Install the platform + build tools this project needs (compileSdk 36)
sdkmanager --install "platform-tools" "platforms;android-36" "build-tools;36.0.0"

# Accept all SDK licenses
yes | sdkmanager --licenses
```

## 3. Build the debug APK

```bash
cd frontend
npm run cap:apk
# runs: npm run build  ->  npx cap sync android  ->  (cd android && ./gradlew assembleDebug)
# then prints the APK path, which is:
#   frontend/android/app/build/outputs/apk/debug/app-debug.apk
```

For a native build that must reach a real backend (no Vite proxy), set the base
URL at build time or at runtime:

```bash
# build-time (baked in):
VITE_API_BASE="https://your-tunnel.trycloudflare.com" npm run cap:apk
# or leave it empty and set the "Server address" in the in-app gear → Server settings
```

## 4. Install on a USB phone with adb

```bash
# On the phone: Settings → About → tap "Build number" 7x to unlock Developer
# options, then Settings → System → Developer options → enable "USB debugging".
# Plug in over USB and accept the "Allow USB debugging?" prompt on the phone.

adb devices                 # the phone should be listed as "device" (not "unauthorized")
adb install -r frontend/android/app/build/outputs/apk/debug/app-debug.apk
```

`-r` reinstalls/updates while keeping app data. If you see `INSTALL_FAILED_*`,
uninstall the old copy first: `adb uninstall com.echosos.app`.

## WebView behaviour notes (things that can differ from a desktop browser)

- **Mic (getUserMedia/MediaRecorder):** works only in a secure context. The app
  is served over `https://localhost` (`androidScheme: https`), so it is secure.
  `MainActivity` requests `RECORD_AUDIO` at launch; Capacitor's WebChromeClient
  grants the in-page permission once the OS permission is held.
- **Opus/WebM recording:** Chromium WebView (recent) supports
  `audio/webm;codecs=opus`. On very old System WebView builds it may be absent;
  `pickMimeType()` already falls back to `audio/ogg;codecs=opus` then
  `audio/mp4`. Update Android System WebView (Play Store) if recording fails.
- **Geolocation:** needs `ACCESS_FINE_LOCATION`/`ACCESS_COARSE_LOCATION` (in the
  manifest, requested at launch). The WebView geolocation prompt is handled by
  Capacitor. Accuracy/background behaviour follows the OS location settings.
- **IndexedDB offline queue:** works in the WebView (DOM storage + databases are
  enabled by default). Note the OS can clear app storage under pressure, and
  "Clear data" wipes the queue — same tradeoff as a browser.
- **No cleartext:** `usesCleartextTraffic="false"`, so the backend/tunnel must be
  **HTTPS**. A plain `http://…` server address will be blocked.
- **Portrait only:** the activity is locked to portrait.
