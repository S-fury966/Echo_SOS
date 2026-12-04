// Build the EchoSOS low-bandwidth SMS message, mirroring the backend parser
// (backend/app/sms.py). Standard message must fit in 160 characters.

export type SmsType = 'A' | 'F' | 'M' | 'P' // Accident, Fire, Medical, Police

// Mirror of the backend parser's shape for the standard (no-free-text) message.
// Single spaces, uppercase code, 4-decimal coordinates.
export const SMS_STANDARD_REGEX =
  /^SOS ([A-Z0-9]{4,8}) ([AFMP]) ([0-9]) (-?\d+\.\d{4}),(-?\d+\.\d{4})$/

export const MAX_SMS_LEN = 160

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // no easily-confused chars

/** Make a 4-6 character dedupe code (default 5). */
export function makeCode(len = 5): string {
  const n = Math.max(4, Math.min(6, len))
  let out = ''
  for (let i = 0; i < n; i++) {
    out += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)]
  }
  return out
}

/** Clamp injured count to a single 0-9 digit (the "4+" button sends 4). */
export function clampInjured(n: number): number {
  if (!Number.isFinite(n) || n < 0) return 0
  return Math.min(9, Math.floor(n))
}

function coord(n: number): string {
  return (Number.isFinite(n) ? n : 0).toFixed(4)
}

export interface SmsParts {
  code: string
  type: SmsType
  injured: number
  lat: number
  lon: number
  text?: string
}

/** Build the message string: "SOS <code> <T> <N> <lat>,<lon>" [+ free text]. */
export function buildSmsMessage(p: SmsParts): string {
  const base = `SOS ${p.code} ${p.type} ${clampInjured(p.injured)} ${coord(
    p.lat,
  )},${coord(p.lon)}`
  const text = (p.text ?? '').trim()
  return text ? `${base} ${text}` : base
}
