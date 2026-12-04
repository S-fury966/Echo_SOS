// A small, dependency-free countdown used by the one-tap SOS flow.
//
// It counts whole seconds from `seconds` down to 0, calling onTick with the
// number to display (seconds, …, 1) and onComplete exactly once when it
// reaches 0. It is deliberately guarded so it is safe under React strict mode
// (effects run twice) and if the same intent is delivered twice:
//   - start() is idempotent (a second start is ignored);
//   - onComplete fires at most once;
//   - cancel() stops it and, if it has not completed, prevents onComplete;
//   - cancel() after completion (or a second cancel) is a no-op.

export interface Countdown {
  /** Begin counting. Safe to call more than once; only the first takes effect. */
  start(): void
  /** Stop counting. If not yet complete, onComplete will NOT fire. */
  cancel(): void
  /** Seconds currently remaining to display. */
  readonly value: number
  /** True once the countdown has completed or been cancelled. */
  readonly settled: boolean
  /** True only if it completed (as opposed to being cancelled). */
  readonly completed: boolean
}

export interface CountdownOptions {
  /** Starting count (whole seconds). Default 3. */
  seconds?: number
  /** Milliseconds per tick. Default 1000. */
  intervalMs?: number
  /** Called with the number to display: first `seconds`, then …, then 1. */
  onTick?: (remaining: number) => void
  /** Called exactly once when the count reaches 0 (unless cancelled first). */
  onComplete: () => void
  // Timer injection (tests use fake timers; defaults use the global timers).
  setTimer?: (cb: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

export function createCountdown(opts: CountdownOptions): Countdown {
  const seconds = Math.max(0, Math.floor(opts.seconds ?? 3))
  const intervalMs = opts.intervalMs ?? 1000
  const setTimer = opts.setTimer ?? ((cb, ms) => setInterval(cb, ms))
  const clearTimer = opts.clearTimer ?? ((h) => clearInterval(h as ReturnType<typeof setInterval>))

  let remaining = seconds
  let started = false
  let settled = false
  let completed = false
  let handle: unknown = null

  const stopTimer = () => {
    if (handle !== null) {
      clearTimer(handle)
      handle = null
    }
  }

  return {
    get value() {
      return remaining
    },
    get settled() {
      return settled
    },
    get completed() {
      return completed
    },
    start() {
      if (started) return // guard: double start (strict mode / repeat intent)
      started = true
      if (remaining <= 0) {
        settled = true
        completed = true
        opts.onComplete()
        return
      }
      opts.onTick?.(remaining) // show the initial number immediately
      handle = setTimer(() => {
        if (settled) return
        remaining -= 1
        if (remaining > 0) {
          opts.onTick?.(remaining)
        } else {
          stopTimer()
          settled = true
          completed = true
          opts.onComplete() // fires exactly once
        }
      }, intervalMs)
    },
    cancel() {
      if (settled) return // guard: cancel after complete, or double cancel
      settled = true
      completed = false
      stopTimer()
    },
  }
}
