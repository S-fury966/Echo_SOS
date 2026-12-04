import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.echosos.app',
  appName: 'EchoSOS',
  webDir: 'dist',
  server: {
    // Serve the bundled app over https://localhost inside the WebView. This
    // keeps it a secure context (getUserMedia/MediaRecorder need one) and lets
    // the backend whitelist a single, stable origin for CORS. No cleartext.
    androidScheme: 'https',
  },
}

export default config
