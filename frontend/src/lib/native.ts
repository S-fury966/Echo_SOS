// Native-platform detection, isolated so the rest of the app never imports
// Capacitor directly. On the web this returns false and nothing changes; in the
// Android (Capacitor) build it returns true, which we use as an extra
// "standalone" signal: hide the control-room/dashboard navigation, open on
// /speak, and skip any service-worker registration.

import { Capacitor } from '@capacitor/core'

/** True when running inside the Capacitor native shell (Android app). */
export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform()
  } catch {
    return false
  }
}
