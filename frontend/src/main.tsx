import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'leaflet/dist/leaflet.css'
import './index.css'
import App from './App.tsx'
import { isNativeApp } from './lib/native'

// This app registers no service worker (neither web nor native). In the native
// Android build we additionally unregister any that might somehow exist, so the
// WebView always loads the bundled assets directly — never a cached SW copy.
if (isNativeApp() && 'serviceWorker' in navigator) {
  void navigator.serviceWorker
    .getRegistrations()
    .then((regs) => regs.forEach((r) => void r.unregister()))
    .catch(() => {})
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
