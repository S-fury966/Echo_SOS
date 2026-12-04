import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHeartbeat } from './heartbeat'

describe('createHeartbeat', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('pings every 20s while running', () => {
    const sendPing = vi.fn()
    const onTimeout = vi.fn()
    const hb = createHeartbeat({ sendPing, onTimeout })
    hb.start()

    expect(sendPing).not.toHaveBeenCalled()
    vi.advanceTimersByTime(20_000)
    expect(sendPing).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(20_000)
    expect(sendPing).toHaveBeenCalledTimes(2)

    hb.stop()
  })

  it('times out after 45s with no message', () => {
    const onTimeout = vi.fn()
    const hb = createHeartbeat({ sendPing: vi.fn(), onTimeout })
    hb.start()

    vi.advanceTimersByTime(44_999)
    expect(onTimeout).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(onTimeout).toHaveBeenCalledTimes(1)

    hb.stop()
  })

  it('a message resets the inactivity watchdog', () => {
    const onTimeout = vi.fn()
    const hb = createHeartbeat({ sendPing: vi.fn(), onTimeout })
    hb.start()

    vi.advanceTimersByTime(30_000)
    hb.markMessage() // reset at 30s
    vi.advanceTimersByTime(30_000) // 60s total, but only 30s since the message
    expect(onTimeout).not.toHaveBeenCalled()
    vi.advanceTimersByTime(15_000) // now 45s since the message
    expect(onTimeout).toHaveBeenCalledTimes(1)

    hb.stop()
  })

  it('stop() halts pings and the watchdog', () => {
    const sendPing = vi.fn()
    const onTimeout = vi.fn()
    const hb = createHeartbeat({ sendPing, onTimeout })
    hb.start()
    hb.stop()

    vi.advanceTimersByTime(100_000)
    expect(sendPing).not.toHaveBeenCalled()
    expect(onTimeout).not.toHaveBeenCalled()
  })

  it('fires onTimeout at most once and ignores late messages', () => {
    const onTimeout = vi.fn()
    const hb = createHeartbeat({ sendPing: vi.fn(), onTimeout })
    hb.start()

    vi.advanceTimersByTime(45_000)
    expect(onTimeout).toHaveBeenCalledTimes(1)
    hb.markMessage() // late message after giving up: must not re-arm
    vi.advanceTimersByTime(45_000)
    expect(onTimeout).toHaveBeenCalledTimes(1)

    hb.stop()
  })
})
