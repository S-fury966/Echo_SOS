// Polls the public GET /api/incidents/{id}/status endpoint for a sender until
// the control room acknowledges their alert. Kept framework-free and timer-
// injectable so it can be unit-tested with fake timers.
//
// Behaviour:
//  - poll every `fastMs` (default 3s);
//  - after `backoffAfterMs` (default 2 min) slow to `slowMs` (default 10s);
//  - pause entirely while the tab is hidden (no fetch), resume when visible;
//  - stop once acked, or after `stopAfterMs` (default 30 min).
// Fetch errors (incl. a 404 while a queued alert has not reached the server
// yet) are swallowed: the loop simply keeps waiting.

export interface AckPollStatus {
  acked: boolean
  acked_at: string | null
}

export interface AckPollOptions {
  fetchStatus: () => Promise<AckPollStatus>
  onAcked: (ackedAt: string | null) => void
  isHidden?: () => boolean
  now?: () => number
  fastMs?: number
  slowMs?: number
  backoffAfterMs?: number
  stopAfterMs?: number
  setTimeoutFn?: (cb: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimeoutFn?: (handle: ReturnType<typeof setTimeout>) => void
}

export interface AckPoll {
  start: () => void
  stop: () => void
  /** Call when the tab becomes visible to check again promptly. */
  wake: () => void
}

export const ACK_POLL_FAST_MS = 3_000
export const ACK_POLL_SLOW_MS = 10_000
export const ACK_POLL_BACKOFF_AFTER_MS = 120_000
export const ACK_POLL_STOP_AFTER_MS = 1_800_000

/** The interval to use given how long we've been polling. */
export function pollIntervalFor(
  elapsedMs: number,
  fastMs = ACK_POLL_FAST_MS,
  slowMs = ACK_POLL_SLOW_MS,
  backoffAfterMs = ACK_POLL_BACKOFF_AFTER_MS,
): number {
  return elapsedMs >= backoffAfterMs ? slowMs : fastMs
}

export function createAckPoll(opts: AckPollOptions): AckPoll {
  const fastMs = opts.fastMs ?? ACK_POLL_FAST_MS
  const slowMs = opts.slowMs ?? ACK_POLL_SLOW_MS
  const backoffAfterMs = opts.backoffAfterMs ?? ACK_POLL_BACKOFF_AFTER_MS
  const stopAfterMs = opts.stopAfterMs ?? ACK_POLL_STOP_AFTER_MS
  const isHidden = opts.isHidden ?? (() => false)
  const now = opts.now ?? (() => Date.now())
  const setTimer = opts.setTimeoutFn ?? ((cb, ms) => setTimeout(cb, ms))
  const clearTimer = opts.clearTimeoutFn ?? ((h) => clearTimeout(h))

  let handle: ReturnType<typeof setTimeout> | null = null
  let startedAt = 0
  let running = false

  const clearPending = () => {
    if (handle !== null) {
      clearTimer(handle)
      handle = null
    }
  }

  const schedule = (ms: number) => {
    clearPending()
    handle = setTimer(() => void tick(), ms)
  }

  const stopInternal = () => {
    running = false
    clearPending()
  }

  const tick = async () => {
    if (!running) return
    const elapsed = now() - startedAt
    if (elapsed >= stopAfterMs) {
      stopInternal()
      return
    }
    // Paused while hidden: don't fetch, just check back on the fast cadence.
    if (isHidden()) {
      schedule(fastMs)
      return
    }
    try {
      const status = await opts.fetchStatus()
      if (!running) return
      if (status.acked) {
        running = false
        clearPending()
        opts.onAcked(status.acked_at)
        return
      }
    } catch {
      // 404 (not on server yet) / network error: keep waiting.
    }
    if (!running) return
    schedule(pollIntervalFor(now() - startedAt, fastMs, slowMs, backoffAfterMs))
  }

  return {
    start() {
      if (running) return
      running = true
      startedAt = now()
      schedule(fastMs)
    },
    stop: stopInternal,
    wake() {
      if (running) schedule(0)
    },
  }
}

/**
 * A fixed-cadence refresh that runs `onTick` every `intervalMs` for at most
 * `durationMs`, then stops. Used post-ack to refresh first-aid category/flags
 * every 5s for 2 minutes. Pure/timer-injectable for tests.
 */
export function createFixedPoll(opts: {
  onTick: () => void
  intervalMs: number
  durationMs: number
  setIntervalFn?: (cb: () => void, ms: number) => ReturnType<typeof setInterval>
  clearIntervalFn?: (h: ReturnType<typeof setInterval>) => void
  setTimeoutFn?: (cb: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimeoutFn?: (h: ReturnType<typeof setTimeout>) => void
}): { start: () => void; stop: () => void } {
  const setIv = opts.setIntervalFn ?? ((cb, ms) => setInterval(cb, ms))
  const clearIv = opts.clearIntervalFn ?? ((h) => clearInterval(h))
  const setTo = opts.setTimeoutFn ?? ((cb, ms) => setTimeout(cb, ms))
  const clearTo = opts.clearTimeoutFn ?? ((h) => clearTimeout(h))

  let interval: ReturnType<typeof setInterval> | null = null
  let timer: ReturnType<typeof setTimeout> | null = null

  const stop = () => {
    if (interval !== null) {
      clearIv(interval)
      interval = null
    }
    if (timer !== null) {
      clearTo(timer)
      timer = null
    }
  }

  return {
    start() {
      stop()
      interval = setIv(() => opts.onTick(), opts.intervalMs)
      timer = setTo(stop, opts.durationMs)
    },
    stop,
  }
}

// --- Confirmation strings, per language ------------------------------------

export type AckLang = 'en' | 'hi' | 'kn'

export interface AckStrings {
  received: string
  seenAt: string
}

export const ACK_STRINGS: Record<AckLang, AckStrings> = {
  en: {
    received: 'Your request has been received. The control room has seen your alert.',
    seenAt: 'Seen at',
  },
  hi: {
    received:
      'आपका अनुरोध प्राप्त हो गया है। कंट्रोल रूम ने आपका अलर्ट देख लिया है।',
    seenAt: 'देखा गया',
  },
  kn: {
    received:
      'ನಿಮ್ಮ ವಿನಂತಿ ಸ್ವೀಕರಿಸಲಾಗಿದೆ. ನಿಯಂತ್ರಣ ಕೊಠಡಿ ನಿಮ್ಮ ಎಚ್ಚರಿಕೆಯನ್ನು ನೋಡಿದೆ.',
    seenAt: 'ನೋಡಿದ ಸಮಯ',
  },
}

export function ackStrings(lang: string): AckStrings {
  return ACK_STRINGS[(lang as AckLang)] ?? ACK_STRINGS.en
}
