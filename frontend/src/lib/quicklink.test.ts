import { describe, expect, it } from 'vitest'
import {
  QUICK_ROUTE,
  buildConfigLink,
  hasQuickFlag,
  isConfigDeepLink,
  isSosDeepLink,
  makeSosGate,
  parseConfigServer,
  stripQuickFlag,
  validateServerUrl,
} from './quicklink'

describe('isSosDeepLink', () => {
  it('matches the widget SOS URI and tolerant variants', () => {
    expect(isSosDeepLink('echosos://sos')).toBe(true)
    expect(isSosDeepLink('echosos://sos/')).toBe(true)
    expect(isSosDeepLink('echosos://sos?x=1')).toBe(true)
    expect(isSosDeepLink('ECHOSOS://SOS')).toBe(true)
  })

  it('rejects other schemes, hosts and junk', () => {
    expect(isSosDeepLink('echosos://settings')).toBe(false)
    expect(isSosDeepLink('https://sos.example.com')).toBe(false)
    expect(isSosDeepLink('echosos://')).toBe(false)
    expect(isSosDeepLink('')).toBe(false)
    expect(isSosDeepLink(null)).toBe(false)
    expect(isSosDeepLink(undefined)).toBe(false)
    expect(isSosDeepLink('not a url at all')).toBe(false)
  })
})

describe('hasQuickFlag', () => {
  it('detects quick=1 with or without a leading ?', () => {
    expect(hasQuickFlag('?quick=1')).toBe(true)
    expect(hasQuickFlag('quick=1')).toBe(true)
    expect(hasQuickFlag('?foo=bar&quick=1')).toBe(true)
    expect(QUICK_ROUTE).toBe('/speak?quick=1')
    expect(hasQuickFlag(QUICK_ROUTE.split('?')[1])).toBe(true)
  })

  it('is false for other / missing values', () => {
    expect(hasQuickFlag('?quick=0')).toBe(false)
    expect(hasQuickFlag('?quick=2')).toBe(false)
    expect(hasQuickFlag('?other=1')).toBe(false)
    expect(hasQuickFlag('')).toBe(false)
    expect(hasQuickFlag(null)).toBe(false)
  })
})

describe('stripQuickFlag', () => {
  it('removes quick but keeps other params', () => {
    expect(stripQuickFlag('/speak', '?quick=1')).toBe('/speak')
    expect(stripQuickFlag('/speak', 'quick=1')).toBe('/speak')
    expect(stripQuickFlag('/speak', '?debug=1&quick=1')).toBe('/speak?debug=1')
    expect(stripQuickFlag('/speak', '?quick=1&kbps=12')).toBe('/speak?kbps=12')
  })

  it('leaves a quick-less URL unchanged', () => {
    expect(stripQuickFlag('/speak', '')).toBe('/speak')
    expect(stripQuickFlag('/speak', '?debug=1')).toBe('/speak?debug=1')
  })
})

describe('isConfigDeepLink', () => {
  it('matches echosos://config links and rejects sos / others', () => {
    expect(isConfigDeepLink('echosos://config?server=https://x.trycloudflare.com')).toBe(true)
    expect(isConfigDeepLink('echosos://config')).toBe(true)
    expect(isConfigDeepLink('echosos://sos')).toBe(false)
    expect(isConfigDeepLink('https://config.example.com')).toBe(false)
    expect(isConfigDeepLink('')).toBe(false)
    expect(isConfigDeepLink(null)).toBe(false)
  })
})

describe('validateServerUrl', () => {
  it('accepts an https hostname-only URL (trycloudflare)', () => {
    const r = validateServerUrl('https://quiet-river-1234.trycloudflare.com')
    expect(r.ok).toBe(true)
    expect(r.url).toBe('https://quiet-river-1234.trycloudflare.com')
    expect(r.host).toBe('quiet-river-1234.trycloudflare.com')
    // A trailing slash is tolerated and normalized away.
    expect(validateServerUrl('https://a.trycloudflare.com/').url).toBe(
      'https://a.trycloudflare.com',
    )
  })

  it('rejects http', () => {
    const r = validateServerUrl('http://a.trycloudflare.com')
    expect(r.ok).toBe(false)
    expect(r.reason).toMatch(/https/)
  })

  it('rejects non-URLs and empty', () => {
    expect(validateServerUrl('not a url').ok).toBe(false)
    expect(validateServerUrl('a.trycloudflare.com').ok).toBe(false) // no scheme
    expect(validateServerUrl('').ok).toBe(false)
    expect(validateServerUrl(null).ok).toBe(false)
  })

  it('rejects anything beyond a hostname (path / query / fragment)', () => {
    expect(validateServerUrl('https://a.trycloudflare.com/api').ok).toBe(false)
    expect(validateServerUrl('https://a.trycloudflare.com/?x=1').ok).toBe(false)
    expect(validateServerUrl('https://a.trycloudflare.com/#y').ok).toBe(false)
  })
})

describe('parseConfigServer + buildConfigLink round-trip', () => {
  it('extracts and validates the server from a config link', () => {
    const link = buildConfigLink('https://quiet-river-1234.trycloudflare.com')
    expect(link).toBe(
      'echosos://config?server=https%3A%2F%2Fquiet-river-1234.trycloudflare.com',
    )
    const r = parseConfigServer(link)
    expect(r.ok).toBe(true)
    expect(r.url).toBe('https://quiet-river-1234.trycloudflare.com')
    expect(r.host).toBe('quiet-river-1234.trycloudflare.com')
  })

  it('rejects an http server inside a config link', () => {
    const r = parseConfigServer('echosos://config?server=http%3A%2F%2Fa.trycloudflare.com')
    expect(r.ok).toBe(false)
    expect(r.reason).toMatch(/https/)
  })

  it('rejects a config link with no server, and non-config links', () => {
    expect(parseConfigServer('echosos://config').ok).toBe(false)
    expect(parseConfigServer('echosos://sos').ok).toBe(false)
    expect(parseConfigServer('garbage').ok).toBe(false)
  })
})

describe('makeSosGate (double-delivery guard)', () => {
  it('passes once then blocks the same URL within the window', () => {
    const gate = makeSosGate(2000)
    expect(gate('echosos://sos', 1000)).toBe(true)
    // Same intent delivered again ~immediately (getLaunchUrl + appUrlOpen).
    expect(gate('echosos://sos', 1050)).toBe(false)
    expect(gate('echosos://sos', 2999)).toBe(false)
  })

  it('passes again for a genuinely later tap', () => {
    const gate = makeSosGate(2000)
    expect(gate('echosos://sos', 1000)).toBe(true)
    expect(gate('echosos://sos', 3500)).toBe(true) // > window later
  })
})
