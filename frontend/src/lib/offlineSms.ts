/**
 * Pure logic for the fully-automatic offline SMS location fallback.
 *
 * When a native phone goes offline while an incident is active, EchoSOS sends
 * one SOS SMS immediately and then one every 60s with the latest GPS fix, with
 * zero user interaction, via the custom native SMS plugin (see nativeSms.ts).
 * This module holds only the pure, unit-testable formatting + scheduling logic;
 * the browser/native wiring (online/offline events, watchPosition, plugin call)
 * lives in the Speak page.
 */

import { buildSmsMessage, type SmsParts, type SmsType } from './sms'
import type { LatLon } from './locationTracker'

/** How often an offline location-update SMS is sent, in ms. */
export const OFFLINE_SMS_INTERVAL_MS = 60_000

export interface OfflineSmsInput {
  code: string
  type: SmsType
  injured: number
  coords: LatLon | null
}

/**
 * Build the auto location-update SMS body, reusing the standard SOS format.
 * Returns null when there is no GPS fix yet — a location update with no
 * coordinates carries no useful information, so nothing is sent.
 */
export function buildOfflineSms(input: OfflineSmsInput): string | null {
  if (!input.coords) return null
  const parts: SmsParts = {
    code: input.code,
    type: input.type,
    injured: input.injured,
    lat: input.coords.lat,
    lon: input.coords.lon,
  }
  return buildSmsMessage(parts)
}

/**
 * Whether to send the next offline SMS now. Sends immediately when nothing has
 * been sent yet (the offline transition resets lastSentMs to null), then once
 * per interval thereafter.
 */
export function shouldSendOfflineSms(
  lastSentMs: number | null,
  nowMs: number,
  intervalMs: number = OFFLINE_SMS_INTERVAL_MS,
): boolean {
  if (lastSentMs === null) return true
  return nowMs - lastSentMs >= intervalMs
}
