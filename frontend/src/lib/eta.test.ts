import { describe, expect, it } from 'vitest'
import {
  etaProgress,
  etaStageLabel,
  remainingMinutes,
  totalEtaMinutes,
  type EtaUrgency,
} from './eta'

describe('totalEtaMinutes', () => {
  it('is deterministic for the same incident + urgency', () => {
    const a = totalEtaMinutes('incident-abc', 'high')
    const b = totalEtaMinutes('incident-abc', 'high')
    expect(a).toBe(b)
  })

  it('maps each urgency into its inclusive range', () => {
    const ranges: Record<EtaUrgency, [number, number]> = {
      high: [5, 9],
      medium: [8, 14],
      low: [12, 20],
    }
    // Sweep many ids so we exercise the full span of the hash modulo.
    for (const urgency of ['high', 'medium', 'low'] as EtaUrgency[]) {
      const [min, max] = ranges[urgency]
      for (let i = 0; i < 500; i++) {
        const v = totalEtaMinutes(`id-${i}`, urgency)
        expect(Number.isInteger(v)).toBe(true)
        expect(v).toBeGreaterThanOrEqual(min)
        expect(v).toBeLessThanOrEqual(max)
      }
    }
  })

  it('actually reaches both ends of a range across ids', () => {
    const vals = new Set<number>()
    for (let i = 0; i < 500; i++) vals.add(totalEtaMinutes(`x-${i}`, 'high'))
    expect(Math.min(...vals)).toBe(5)
    expect(Math.max(...vals)).toBe(9)
  })

  it('different urgencies can yield different totals for the same id', () => {
    // Not guaranteed for every id, but the function must honor the urgency arg;
    // pick an id where the ranges differ.
    const high = totalEtaMinutes('demo-1', 'high')
    const low = totalEtaMinutes('demo-1', 'low')
    expect(low).toBeGreaterThanOrEqual(12)
    expect(high).toBeLessThanOrEqual(9)
  })
})

describe('remainingMinutes', () => {
  const acked = '2026-01-01T00:00:00.000Z'
  const at = (minutesLater: number) => new Date(Date.parse(acked) + minutesLater * 60000)

  it('equals the total at the moment of acknowledgement', () => {
    expect(remainingMinutes(10, acked, at(0))).toBe(10)
  })

  it('subtracts elapsed minutes', () => {
    expect(remainingMinutes(10, acked, at(3))).toBeCloseTo(7)
    expect(remainingMinutes(10, acked, at(9.5))).toBeCloseTo(0.5)
  })

  it('never goes negative once the total has elapsed', () => {
    expect(remainingMinutes(10, acked, at(10))).toBe(0)
    expect(remainingMinutes(10, acked, at(25))).toBe(0)
  })

  it('reflects real elapsed time (reload shows correct remaining, not a reset)', () => {
    // Two "renders" at different wall-clock times derive from the same ackedAt.
    expect(remainingMinutes(12, acked, at(4))).toBeCloseTo(8)
    expect(remainingMinutes(12, acked, at(4))).toBeCloseTo(8)
  })

  it('falls back to the full total when ackedAt is unparseable', () => {
    expect(remainingMinutes(10, 'not-a-date', new Date())).toBe(10)
  })
})

describe('etaProgress', () => {
  it('is 1 just after acknowledgement and 0 on arrival', () => {
    expect(etaProgress(10, 10)).toBe(1)
    expect(etaProgress(10, 0)).toBe(0)
  })

  it('is the remaining fraction in between', () => {
    expect(etaProgress(10, 5)).toBeCloseTo(0.5)
    expect(etaProgress(8, 2)).toBeCloseTo(0.25)
  })

  it('clamps to [0, 1] and is safe for a non-positive total', () => {
    expect(etaProgress(10, 15)).toBe(1)
    expect(etaProgress(10, -3)).toBe(0)
    expect(etaProgress(0, 5)).toBe(0)
  })
})

describe('etaStageLabel', () => {
  it('shows "Responder dispatched" when just started (> 60% remaining)', () => {
    expect(etaStageLabel(10, 10)).toBe('Responder dispatched') // 100%
    expect(etaStageLabel(6.1, 10)).toBe('Responder dispatched') // 61%
  })

  it('shows "Responder is on the way" in the middle (20%-60%)', () => {
    expect(etaStageLabel(6, 10)).toBe('Responder is on the way') // 60% boundary
    expect(etaStageLabel(4, 10)).toBe('Responder is on the way')
    expect(etaStageLabel(2.1, 10)).toBe('Responder is on the way') // 21%
  })

  it('shows "Responder is nearby" in the last ~20%', () => {
    expect(etaStageLabel(2, 10)).toBe('Responder is nearby') // 20% boundary
    expect(etaStageLabel(0.5, 10)).toBe('Responder is nearby')
  })

  it('shows "Should be arriving now" at or below 0', () => {
    expect(etaStageLabel(0, 10)).toBe('Should be arriving now')
    expect(etaStageLabel(-1, 10)).toBe('Should be arriving now')
  })
})
