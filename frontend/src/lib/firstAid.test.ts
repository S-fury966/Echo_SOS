import { describe, expect, it } from 'vitest'
import {
  FIRST_AID,
  FIRST_AID_FOOTER,
  firstAidFooter,
  pickTipSets,
  tipSetsFor,
  type TipSetId,
} from './firstAid'

const ALL_IDS: TipSetId[] = [
  'general',
  'road_accident',
  'bleeding',
  'burn_fire',
  'collapse_cpr',
]

describe('pickTipSets', () => {
  it('always includes general', () => {
    expect(pickTipSets(null, [])).toEqual(['general'])
    expect(pickTipSets('other', [])).toEqual(['general'])
    expect(pickTipSets('crime', [])).toEqual(['general'])
  })

  it('adds road_accident for road accident category', () => {
    expect(pickTipSets('road_accident', [])).toEqual(['road_accident', 'general'])
  })

  it('adds bleeding when the bleeding flag is present', () => {
    expect(pickTipSets(null, ['bleeding'])).toEqual(['bleeding', 'general'])
  })

  it('adds burn_fire for fire category or fire/burn flags', () => {
    expect(pickTipSets('fire', [])).toEqual(['burn_fire', 'general'])
    expect(pickTipSets(null, ['fire'])).toEqual(['burn_fire', 'general'])
    expect(pickTipSets(null, ['burn'])).toEqual(['burn_fire', 'general'])
  })

  it('adds collapse_cpr only for unconscious/not_breathing flags', () => {
    expect(pickTipSets(null, ['unconscious'])).toEqual(['collapse_cpr', 'general'])
    expect(pickTipSets(null, ['not_breathing'])).toEqual(['collapse_cpr', 'general'])
  })

  it('does NOT add collapse_cpr for the medical category on its own', () => {
    expect(pickTipSets('medical', [])).toEqual(['general'])
    // ...but a medical incident with an acute flag still gets it.
    expect(pickTipSets('medical', ['not_breathing'])).toEqual([
      'collapse_cpr',
      'general',
    ])
  })

  it('caps at 3 sets, most dangerous first (general drops out first)', () => {
    const got = pickTipSets('road_accident', ['bleeding', 'not_breathing'])
    expect(got).toHaveLength(3)
    expect(got).toEqual(['collapse_cpr', 'bleeding', 'road_accident'])
  })

  it('orders by danger (collapse > bleeding > burn_fire > road_accident > general)', () => {
    expect(pickTipSets('fire', ['bleeding'])).toEqual([
      'bleeding',
      'burn_fire',
      'general',
    ])
  })
})

describe('first-aid table completeness', () => {
  it('has every set in all three languages with matching line counts', () => {
    for (const id of ALL_IDS) {
      const en = FIRST_AID.en[id]
      expect(en).toBeDefined()
      expect(en.lines.length).toBeGreaterThan(0)
      expect(en.lines.length).toBeLessThanOrEqual(6)
      for (const lang of ['hi', 'kn'] as const) {
        const set = FIRST_AID[lang][id]
        expect(set, `${lang}.${id}`).toBeDefined()
        expect(set.title.length, `${lang}.${id} title`).toBeGreaterThan(0)
        // Same number of lines across languages.
        expect(set.lines.length, `${lang}.${id} lines`).toBe(en.lines.length)
        for (const line of set.lines) expect(line.length).toBeGreaterThan(0)
      }
    }
  })

  it('has a footer in each language', () => {
    for (const lang of ['en', 'hi', 'kn'] as const) {
      expect(FIRST_AID_FOOTER[lang].length).toBeGreaterThan(0)
    }
    expect(firstAidFooter('fr')).toBe(FIRST_AID_FOOTER.en)
  })

  it('tipSetsFor resolves ids in the chosen language and falls back to English', () => {
    const hi = tipSetsFor('hi', ['general', 'bleeding'])
    expect(hi.map((t) => t.id)).toEqual(['general', 'bleeding'])
    expect(hi[0].title).toBe(FIRST_AID.hi.general.title)
    expect(tipSetsFor('fr', ['general'])[0].title).toBe(FIRST_AID.en.general.title)
  })
})
