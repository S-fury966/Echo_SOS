// Offline-first send queue, persisted in IndexedDB (idb-keyval).
//
// Every send first tries the network directly (8s timeout). On a network
// error, timeout, HTTP 408/429/5xx it is enqueued and retried with backoff
// (2, 4, 8, 15s, capped at 15s). A 2xx removes the item; other 4xx drop it.
// Items are processed in order per incident (alert before voice). The backend
// is idempotent, so duplicate sends are safe.

import { get, set, type UseStore } from 'idb-keyval'
import { apiUrl } from './config'

export const BACKOFF_MS = [2000, 4000, 8000, 15000]
const QUEUE_KEY = 'echosos_pending'

export type QueueItemType = 'alert' | 'voice'

export interface AlertPayload {
  kind: 'alert'
  body: Record<string, unknown>
}
export interface VoicePayload {
  kind: 'voice'
  fields: Record<string, string>
  blob: Blob
  filename: string
}
export type Payload = AlertPayload | VoicePayload

export interface QueueItem {
  id: string
  type: QueueItemType
  incident_id: string
  seq: number // 1 = alert, 2 = voice; also the per-incident ordering key
  payload: Payload
  attempts: number
  nextAttemptAt: number // epoch ms; 0 = due now
}

export interface QueueOptions {
  fetchFn?: typeof fetch
  now?: () => number
  onError?: (msg: string) => void
  onChange?: () => void // fired whenever the persisted queue changes
  onSent?: (item: QueueItem) => void // fired when an item is accepted (2xx)
  timeoutMs?: number
  store?: UseStore
}

type SendResult = 'ok' | 'retry' | 'drop'

export interface SubmitResult {
  outcome: 'ok' | 'queued' | 'dropped'
  response?: Response // present when the direct send succeeded (2xx)
}

export class OfflineQueue {
  private fetchFn: typeof fetch
  private now: () => number
  private onError: (msg: string) => void
  private onChange: () => void
  private onSent: (item: QueueItem) => void
  private timeoutMs: number
  private store?: UseStore
  // Serializes every persisted read-modify-write so concurrent submit/process
  // calls can never clobber each other's save (which would silently drop an
  // item — e.g. a voice upload racing a late location backfill).
  private mutex: Promise<unknown> = Promise.resolve()

  constructor(opts: QueueOptions = {}) {
    this.fetchFn = opts.fetchFn ?? ((...a: Parameters<typeof fetch>) => fetch(...a))
    this.now = opts.now ?? (() => Date.now())
    this.onError = opts.onError ?? (() => {})
    this.onChange = opts.onChange ?? (() => {})
    this.onSent = opts.onSent ?? (() => {})
    this.timeoutMs = opts.timeoutMs ?? 8000
    this.store = opts.store
  }

  async load(): Promise<QueueItem[]> {
    return (await get<QueueItem[]>(QUEUE_KEY, this.store)) ?? []
  }

  async length(): Promise<number> {
    return (await this.load()).length
  }

  private async save(items: QueueItem[]): Promise<void> {
    await set(QUEUE_KEY, items, this.store)
    this.onChange()
  }

  /** Run `fn` with exclusive access to the persisted queue (FIFO mutex). */
  private runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.mutex.then(fn, fn)
    // Keep the chain alive regardless of fn's outcome; swallow here so a
    // rejection doesn't poison later waiters.
    this.mutex = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  private async enqueue(item: QueueItem): Promise<void> {
    await this.runExclusive(async () => {
      const items = await this.load()
      items.push(item)
      await this.save(items)
    })
  }

  private backoff(attempts: number): number {
    return BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)]
  }

  /**
   * Entry point for a fresh request: try the network once, and on a retryable
   * failure persist it for later. Returns what happened.
   */
  async submit(item: QueueItem): Promise<SubmitResult> {
    const { result, response } = await this.trySend(item)
    if (result === 'ok') {
      this.onSent(item)
      this.onChange()
      return { outcome: 'ok', response }
    }
    if (result === 'drop') {
      this.onError(`${item.type} rejected by server (not retrying)`)
      return { outcome: 'dropped' }
    }
    item.attempts += 1
    item.nextAttemptAt = this.now() + this.backoff(item.attempts)
    await this.enqueue(item)
    return { outcome: 'queued' }
  }

  private async trySend(
    item: QueueItem,
  ): Promise<{ result: SendResult; response?: Response }> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    try {
      let resp: Response
      if (item.payload.kind === 'alert') {
        resp = await this.fetchFn(apiUrl('/api/alert'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(item.payload.body),
          signal: controller.signal,
        })
      } else {
        const fd = new FormData()
        for (const [k, v] of Object.entries(item.payload.fields)) fd.append(k, v)
        fd.append('file', item.payload.blob, item.payload.filename)
        resp = await this.fetchFn(apiUrl('/api/voice'), {
          method: 'POST',
          body: fd,
          signal: controller.signal,
        })
      }
      if (resp.ok) return { result: 'ok', response: resp }
      if (resp.status === 408 || resp.status === 429 || resp.status >= 500) {
        return { result: 'retry' }
      }
      return { result: 'drop' } // other 4xx -> permanent client error
    } catch {
      return { result: 'retry' } // network error or timeout
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * Drain the persisted queue. Processes each incident's items in seq order
   * (alert before voice) and stops that incident on the first item that is not
   * due yet or that fails retryably, so order is never violated.
   */
  async process(): Promise<void> {
    await this.runExclusive(() => this.processLocked())
  }

  private async processLocked(): Promise<void> {
    const items = await this.load()
    if (items.length === 0) return
    const now = this.now()

    // Group by incident, preserving first-seen order of incidents.
    const groups = new Map<string, QueueItem[]>()
    for (const it of items) {
      const arr = groups.get(it.incident_id) ?? []
      arr.push(it)
      groups.set(it.incident_id, arr)
    }

    const remaining: QueueItem[] = []
    for (const group of groups.values()) {
      group.sort((a, b) => a.seq - b.seq) // alert (seq 1) before voice (seq 2)
      let blocked = false
      for (const it of group) {
        if (blocked || it.nextAttemptAt > now) {
          remaining.push(it)
          blocked = true
          continue
        }
        const { result } = await this.trySend(it)
        if (result === 'ok') {
          this.onSent(it)
          continue // success -> remove
        }
        if (result === 'drop') {
          this.onError(`${it.type} rejected by server (dropped)`)
          continue
        }
        it.attempts += 1
        it.nextAttemptAt = this.now() + this.backoff(it.attempts)
        remaining.push(it)
        blocked = true // don't send later items for this incident
      }
    }
    await this.save(remaining)
  }
}
