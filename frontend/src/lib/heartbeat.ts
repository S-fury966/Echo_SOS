// WebSocket heartbeat timing logic, kept pure (timer-driven, no socket) so it
// can be unit-tested with fake timers.
//
//  - every `pingIntervalMs` call `sendPing` (the caller checks the socket is
//    open before actually sending);
//  - if no message has been seen for `timeoutMs`, call `onTimeout` once (the
//    caller closes the socket, which triggers the existing reconnect/backoff).
//
// `markMessage()` is called on EVERY inbound message (including "pong") and
// re-arms the inactivity watchdog.

export interface HeartbeatOptions {
  sendPing: () => void
  onTimeout: () => void
  pingIntervalMs?: number
  timeoutMs?: number
}

export interface Heartbeat {
  /** Begin pinging and arm the inactivity watchdog. */
  start: () => void
  /** A message arrived: reset the inactivity watchdog. */
  markMessage: () => void
  /** Stop all timers (idempotent). */
  stop: () => void
}

export const PING_INTERVAL_MS = 20_000
export const HEARTBEAT_TIMEOUT_MS = 45_000

export function createHeartbeat(opts: HeartbeatOptions): Heartbeat {
  const pingIntervalMs = opts.pingIntervalMs ?? PING_INTERVAL_MS
  const timeoutMs = opts.timeoutMs ?? HEARTBEAT_TIMEOUT_MS

  let pingTimer: ReturnType<typeof setInterval> | null = null
  let watchdog: ReturnType<typeof setTimeout> | null = null
  let timedOut = false

  const clearWatchdog = () => {
    if (watchdog !== null) {
      clearTimeout(watchdog)
      watchdog = null
    }
  }

  const armWatchdog = () => {
    clearWatchdog()
    watchdog = setTimeout(() => {
      timedOut = true
      opts.onTimeout()
    }, timeoutMs)
  }

  return {
    start() {
      timedOut = false
      armWatchdog()
      if (pingTimer === null) {
        pingTimer = setInterval(() => opts.sendPing(), pingIntervalMs)
      }
    },
    markMessage() {
      if (timedOut) return // already gave up; ignore late messages
      armWatchdog()
    },
    stop() {
      if (pingTimer !== null) {
        clearInterval(pingTimer)
        pingTimer = null
      }
      clearWatchdog()
    },
  }
}
