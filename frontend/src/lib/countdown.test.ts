import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCountdown } from './countdown'

describe('createCountdown', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it('ticks 3, 2, 1 then completes exactly once', () => {
    const ticks: number[] = []
    let completes = 0
    const cd = createCountdown({
      seconds: 3,
      intervalMs: 1000,
      onTick: (n) => ticks.push(n),
      onComplete: () => {
        completes += 1
      },
    })
    cd.start()
    expect(ticks).toEqual([3]) // initial shown immediately
    expect(cd.value).toBe(3)

    vi.advanceTimersByTime(1000)
    expect(ticks).toEqual([3, 2])
    vi.advanceTimersByTime(1000)
    expect(ticks).toEqual([3, 2, 1])
    expect(completes).toBe(0)

    vi.advanceTimersByTime(1000)
    expect(ticks).toEqual([3, 2, 1])
    expect(completes).toBe(1)
    expect(cd.settled).toBe(true)
    expect(cd.completed).toBe(true)

    // Running past completion never fires again.
    vi.advanceTimersByTime(5000)
    expect(completes).toBe(1)
  })

  it('cancel before completion sends nothing', () => {
    let completes = 0
    const cd = createCountdown({
      seconds: 3,
      onComplete: () => {
        completes += 1
      },
    })
    cd.start()
    vi.advanceTimersByTime(1500) // between 2 and 1
    cd.cancel()
    expect(cd.settled).toBe(true)
    expect(cd.completed).toBe(false)
    vi.advanceTimersByTime(5000)
    expect(completes).toBe(0)
  })

  it('cancel after completion is a no-op (no un-fire, no throw)', () => {
    let completes = 0
    const cd = createCountdown({ seconds: 1, onComplete: () => (completes += 1) })
    cd.start()
    vi.advanceTimersByTime(1000)
    expect(completes).toBe(1)
    expect(cd.completed).toBe(true)
    cd.cancel() // after completion
    expect(cd.completed).toBe(true)
    expect(completes).toBe(1)
  })

  it('double start is ignored (strict mode / repeat intent guard)', () => {
    const ticks: number[] = []
    let completes = 0
    const cd = createCountdown({
      seconds: 3,
      onTick: (n) => ticks.push(n),
      onComplete: () => (completes += 1),
    })
    cd.start()
    cd.start() // second start must NOT add a second timer
    cd.start()
    expect(ticks).toEqual([3]) // only one initial tick
    vi.advanceTimersByTime(3000)
    expect(ticks).toEqual([3, 2, 1])
    expect(completes).toBe(1) // fired exactly once despite 3 starts
  })

  it('double cancel is safe', () => {
    const cd = createCountdown({ seconds: 3, onComplete: () => {} })
    cd.start()
    cd.cancel()
    expect(() => cd.cancel()).not.toThrow()
    expect(cd.settled).toBe(true)
  })

  it('seconds<=0 completes immediately on start', () => {
    let completes = 0
    const cd = createCountdown({ seconds: 0, onComplete: () => (completes += 1) })
    cd.start()
    expect(completes).toBe(1)
    expect(cd.completed).toBe(true)
  })
})
