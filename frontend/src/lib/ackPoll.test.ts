import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ACK_STRINGS,
  ackStrings,
  createAckPoll,
  createFixedPoll,
  pollIntervalFor,
} from './ackPoll'

describe('pollIntervalFor', () => {
  it('is fast before the backoff point and slow after', () => {
    expect(pollIntervalFor(0)).toBe(3_000)
    expect(pollIntervalFor(119_999)).toBe(3_000)
    expect(pollIntervalFor(120_000)).toBe(10_000)
    expect(pollIntervalFor(500_000)).toBe(10_000)
  })
})

describe('ackStrings table', () => {
  it('has all three languages with both keys', () => {
    for (const lang of ['en', 'hi', 'kn'] as const) {
      expect(ACK_STRINGS[lang].received.length).toBeGreaterThan(0)
      expect(ACK_STRINGS[lang].seenAt.length).toBeGreaterThan(0)
    }
    // Translations differ from English.
    expect(ACK_STRINGS.hi.received).not.toBe(ACK_STRINGS.en.received)
    expect(ACK_STRINGS.kn.received).not.toBe(ACK_STRINGS.en.received)
  })

  it('falls back to English for an unknown language', () => {
    expect(ackStrings('fr')).toBe(ACK_STRINGS.en)
    expect(ackStrings('hi')).toBe(ACK_STRINGS.hi)
  })
})

describe('createAckPoll', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  const notAcked = () => Promise.resolve({ acked: false, acked_at: null })

  it('polls on the fast cadence and stops once acked', async () => {
    const fetchStatus = vi
      .fn()
      .mockResolvedValueOnce({ acked: false, acked_at: null })
      .mockResolvedValueOnce({ acked: true, acked_at: '2026-01-01T00:00:00Z' })
    const onAcked = vi.fn()
    const poll = createAckPoll({ fetchStatus, onAcked })

    poll.start()
    await vi.advanceTimersByTimeAsync(3_000) // first poll -> not acked
    expect(fetchStatus).toHaveBeenCalledTimes(1)
    expect(onAcked).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(3_000) // second poll -> acked
    expect(fetchStatus).toHaveBeenCalledTimes(2)
    expect(onAcked).toHaveBeenCalledWith('2026-01-01T00:00:00Z')

    // No further polling after ack.
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fetchStatus).toHaveBeenCalledTimes(2)
  })

  it('backs off to 10s after 2 minutes', async () => {
    const fetchStatus = vi.fn(notAcked)
    const poll = createAckPoll({ fetchStatus, onAcked: vi.fn() })
    poll.start()

    // 2 minutes of fast (3s) polling = 40 calls.
    await vi.advanceTimersByTimeAsync(120_000)
    const callsAt2Min = fetchStatus.mock.calls.length
    expect(callsAt2Min).toBeGreaterThanOrEqual(39)

    // Next 30s should now be on the 10s cadence => ~3 more calls, not ~10.
    await vi.advanceTimersByTimeAsync(30_000)
    expect(fetchStatus.mock.calls.length - callsAt2Min).toBeLessThanOrEqual(4)
    poll.stop()
  })

  it('pauses while the tab is hidden and resumes when visible', async () => {
    let hidden = true
    const fetchStatus = vi.fn(notAcked)
    const poll = createAckPoll({ fetchStatus, onAcked: vi.fn(), isHidden: () => hidden })
    poll.start()

    await vi.advanceTimersByTimeAsync(30_000)
    expect(fetchStatus).not.toHaveBeenCalled() // paused: no fetches while hidden

    hidden = false
    await vi.advanceTimersByTimeAsync(3_000)
    expect(fetchStatus).toHaveBeenCalled() // resumes once visible
    poll.stop()
  })

  it('stops after the 30 minute cap', async () => {
    const fetchStatus = vi.fn(notAcked)
    const poll = createAckPoll({ fetchStatus, onAcked: vi.fn() })
    poll.start()

    await vi.advanceTimersByTimeAsync(1_800_000)
    const calls = fetchStatus.mock.calls.length
    await vi.advanceTimersByTimeAsync(120_000)
    expect(fetchStatus.mock.calls.length).toBe(calls) // no polling past the cap
  })
})

describe('createFixedPoll (post-ack tip refresh)', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it('ticks every 5s for 2 minutes, then stops', () => {
    const onTick = vi.fn()
    const poll = createFixedPoll({ onTick, intervalMs: 5_000, durationMs: 120_000 })
    poll.start()

    vi.advanceTimersByTime(120_000) // 2 minutes => ~24 ticks at 5s
    const atTwoMin = onTick.mock.calls.length
    expect(atTwoMin).toBeGreaterThanOrEqual(23) // ~24 (boundary tick is racy)
    expect(atTwoMin).toBeLessThanOrEqual(24)

    // No further ticks once the 2-minute window closes.
    vi.advanceTimersByTime(60_000)
    expect(onTick).toHaveBeenCalledTimes(atTwoMin)
  })

  it('stop() halts ticks immediately', () => {
    const onTick = vi.fn()
    const poll = createFixedPoll({ onTick, intervalMs: 5_000, durationMs: 120_000 })
    poll.start()
    vi.advanceTimersByTime(10_000)
    expect(onTick).toHaveBeenCalledTimes(2)
    poll.stop()
    vi.advanceTimersByTime(60_000)
    expect(onTick).toHaveBeenCalledTimes(2)
  })
})
