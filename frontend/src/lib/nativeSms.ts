import { registerPlugin } from '@capacitor/core'

/**
 * Bridge to the custom Android SMS plugin (see
 * android/.../com/echosos/app/SmsPlugin.java). Sends an SMS directly via the
 * system SmsManager with no user interaction. Android-only; on other platforms
 * the call rejects, which the caller handles.
 */
export interface SmsPlugin {
  sendSms(options: { to: string; message: string }): Promise<void>
}

export const NativeSms = registerPlugin<SmsPlugin>('Sms')
