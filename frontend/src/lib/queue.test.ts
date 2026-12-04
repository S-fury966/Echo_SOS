import 'fake-indexeddb/auto'
import { clear, get, set } from 'idb-keyval'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BACKOFF_MS, OfflineQueue, type QueueItem } from './queue'

const QUEUE_KEY = 'echosos_pending'

function alertItem(incident_id = 'inc-1'): QueueItem {
  return {
    id: `${incident_id}-alert`,
    type: 'alert',
    incident_id,
    seq: 1,
    payload: { kind: 'alert', body: { incident_id, seq: 1 } },
    attempts: 0,
    nextAttemptAt: 0,
  }
}

function voiceItem(incident_id = 'inc-1'): QueueItem {
  return {
    id: `${incident_id}-voice`,
    type: 'voice',
    incident_id,
    seq: 2,
    payload: {
      kind: 'voice',
      fields: { incident_id, seq: '2' },
      blob: new Blob(['audio']),
      filename: 'clip.webm',
    },
    attempts: 0,
    nextAttemptAt: 0,
  }
}

const ok = () => Promise.resolve(new Response('', { status: 200 }))
const serverError = () => Promise.resolve(new Response('', { status: 500 }))
const badRequest = () => Promise.resolve(new Response('', { status: 400 }))
const networkError = () => Promise.reject(new Error('network down'))

beforeEach(async () => {
  await clear()
})

describe('OfflineQueue', () => {
  it('enqueues on network failure', async () => {
    const q = new OfflineQueue({ fetchFn: networkError as typeof fetch, now: () => 1000 })
    const result = await q.submit(alertItem())
    expect(result.outcome).toBe('queued')

    const items = (await get<QueueItem[]>(QUEUE_KEY))!
    expect(items).toHaveLength(1)
    expect(items[0].attempts).toBe(1)
    expect(items[0].nextAttemptAt).toBe(1000 + BACKOFF_MS[0]) // +2000
  })

  it('processes alert before voice per incident', async () => {
    const calls: string[] = []
    const fetchFn = vi.fn((url: string) => {
      calls.push(url)
      return ok()
    }) as unknown as typeof fetch

    // Seed out of order on purpose; process() must still do alert first.
    await set(QUEUE_KEY, [voiceItem(), alertItem()])
    const q = new OfflineQueue({ fetchFn, now: () => 10_000 })
    await q.process()

    expect(calls).toEqual(['/api/alert', '/api/voice'])
    expect(await q.length()).toBe(0)
  })

  it('follows the backoff schedule 2,4,8,15,15', async () => {
    let now = 0
    const q = new OfflineQueue({ fetchFn: serverError as typeof fetch, now: () => now })

    await q.submit(alertItem()) // first failure -> attempts 1, +2000
    let item = (await get<QueueItem[]>(QUEUE_KEY))![0]
    expect(item.nextAttemptAt - now).toBe(2000)

    const expected = [4000, 8000, 15000, 15000]
    for (const delay of expected) {
      now = item.nextAttemptAt // advance to when it is due
      await q.process()
      item = (await get<QueueItem[]>(QUEUE_KEY))![0]
      expect(item.nextAttemptAt - now).toBe(delay)
    }
  })

  it('removes an item on success', async () => {
    await set(QUEUE_KEY, [alertItem()])
    const q = new OfflineQueue({ fetchFn: ok as typeof fetch, now: () => 10_000 })
    await q.process()
    expect(await q.length()).toBe(0)
  })

  it('drops the item (and reports) on HTTP 400', async () => {
    const onError = vi.fn()
    const q = new OfflineQueue({ fetchFn: badRequest as typeof fetch, now: () => 0, onError })
    const result = await q.submit(alertItem())
    expect(result.outcome).toBe('dropped')
    expect(await q.length()).toBe(0)
    expect(onError).toHaveBeenCalled()
  })

  it('resumes a persisted queue after reload', async () => {
    // Simulate items left over from a previous session.
    await set(QUEUE_KEY, [alertItem('inc-9'), voiceItem('inc-9')])

    // A brand-new queue instance (as on page reload) drains them.
    const q = new OfflineQueue({ fetchFn: ok as typeof fetch, now: () => 10_000 })
    await q.process()
    expect(await q.length()).toBe(0)
  })

  // Regression: a voice upload racing a late location backfill (same incident)
  // must not clobber the queue (the two concurrent saves used to drop one item).
  it('does not drop items when submits race (voice vs late-location backfill)', async () => {
    const q = new OfflineQueue({ fetchFn: networkError as typeof fetch, now: () => 1000 })
    await q.submit(alertItem('inc-9')) // alert already queued (offline)

    const locfix: QueueItem = { ...alertItem('inc-9'), id: 'inc-9-locfix', seq: 2 }
    // Voice upload and the late-fix backfill submit at the same time.
    await Promise.all([q.submit(voiceItem('inc-9')), q.submit(locfix)])

    const items = (await get<QueueItem[]>(QUEUE_KEY))!
    expect(items.map((i) => i.id).sort()).toEqual([
      'inc-9-alert',
      'inc-9-locfix',
      'inc-9-voice',
    ])
  })

  it('voice upload completes even when a late location fix submits mid-upload', async () => {
    const calls: string[] = []
    const fetchFn = vi.fn(async (url: string) => {
      calls.push(url)
      if (url === '/api/voice') await new Promise((r) => setTimeout(r, 20)) // slow upload
      return new Response('{}', { status: 200 })
    })
    const q = new OfflineQueue({ fetchFn: fetchFn as unknown as typeof fetch, now: () => 1000 })

    const voiceP = q.submit(voiceItem('inc-7'))
    const locfix: QueueItem = { ...alertItem('inc-7'), id: 'inc-7-locfix', seq: 2 }
    const [voiceRes] = await Promise.all([voiceP, q.submit(locfix)])

    expect(voiceRes.outcome).toBe('ok') // voice sent despite the concurrent fix
    expect(calls).toContain('/api/voice')
    expect((await get<QueueItem[]>(QUEUE_KEY)) ?? []).toHaveLength(0) // nothing dropped/queued
  })
})
