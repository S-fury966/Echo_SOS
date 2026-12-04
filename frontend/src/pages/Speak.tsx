import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { clearAuthSession, getStoredUser, type UserProfile } from '../lib/auth'
import { useRecorder } from '../hooks/useRecorder'
import { createCountdown, type Countdown } from '../lib/countdown'
import { hasQuickFlag, stripQuickFlag } from '../lib/quicklink'
import { OfflineQueue, type QueueItem } from '../lib/queue'
import { appendRun } from '../lib/runlog'
import { buildSmsMessage, makeCode, type SmsType } from '../lib/sms'
import { withCoords } from '../lib/geo'
import { checkBackendHealth, fetchIncidentStatus, postIncidentLocation } from '../lib/api'
import { shouldSendLocation, type SentPoint } from '../lib/locationTracker'
import { buildOfflineSms, shouldSendOfflineSms } from '../lib/offlineSms'
import { NativeSms } from '../lib/nativeSms'
import { ackStrings, createAckPoll, createFixedPoll, type AckPoll } from '../lib/ackPoll'
import { formatClockTime } from '../lib/format'
import { firstAidFooter, pickTipSets, tipSetsFor } from '../lib/firstAid'
import {
  etaProgress,
  etaStageLabel,
  remainingMinutes,
  totalEtaMinutes,
  type EtaUrgency,
} from '../lib/eta'
import { isNativeApp } from '../lib/native'
import { ServerSettings } from '../components/ServerSettings'

type Lang = 'en' | 'hi' | 'kn'

// Prototype-only destination for the offline SMS fallback. Never a real
// emergency number; comes from VITE_SMS_NUMBER (see frontend/.env.example).
const SMS_NUMBER = import.meta.env.VITE_SMS_NUMBER || '+910000000000'

// Show the SMS fallback once the first queued request has waited this long.
const SMS_AFTER_QUEUE_MS = 10_000

const STRINGS: Record<Lang, {
  tapToSpeak: string
  tapToStop: string
  alertSent: string
  sendingVoice: string
  done: string
  idleHelper: string
  alertSentHelper: string
  sendingHelper: string
  doneHelper: string
  smsTitle: string
  smsAccident: string
  smsFire: string
  smsMedical: string
  smsPolice: string
  smsInjured: string
  smsOpen: string
  smsNote: string
}> = {
  en: {
    tapToSpeak: 'Tap to speak',
    tapToStop: 'Tap to stop',
    alertSent: 'Alert sent',
    sendingVoice: 'Sending voice',
    done: 'Done',
    idleHelper: 'Tap once to record emergency details (20s limit)',
    alertSentHelper: 'Instant alert dispatched. Speak your emergency...',
    sendingHelper: 'Compressing and uploading low-bit audio...',
    doneHelper: 'Alert received and logged by control room',
    smsTitle: 'No data? Send an SMS',
    smsAccident: 'Accident',
    smsFire: 'Fire',
    smsMedical: 'Medical',
    smsPolice: 'Police',
    smsInjured: 'Injured',
    smsOpen: 'Open SMS app',
    smsNote: 'Prototype: do not send this to real emergency numbers',
  },
  hi: {
    tapToSpeak: 'बोलने के लिए दबाएं',
    tapToStop: 'रोकने के लिए दबाएं',
    alertSent: 'अलर्ट भेजा गया',
    sendingVoice: 'आवाज़ भेजी जा रही है',
    done: 'हो गया',
    idleHelper: 'आपातकालीन विवरण बोलने के लिए दबाएं (अधिकतम 20 सेकंड)',
    alertSentHelper: 'तत्काल अलर्ट भेजा गया। अपना विवरण बोलें...',
    sendingHelper: 'ऑडियो कंप्रेस और अपलोड हो रहा है...',
    doneHelper: 'कंट्रोल रूम को संदेश प्राप्त हो गया',
    smsTitle: 'डेटा नहीं? SMS भेजें',
    smsAccident: 'दुर्घटना',
    smsFire: 'आग',
    smsMedical: 'चिकित्सा',
    smsPolice: 'पुलिस',
    smsInjured: 'घायल',
    smsOpen: 'SMS ऐप खोलें',
    smsNote: 'प्रोटोटाइप: इसे वास्तविक आपातकालीन नंबरों पर न भेजें',
  },
  kn: {
    tapToSpeak: 'ಮಾತನಾಡಲು ಒತ್ತಿ',
    tapToStop: 'ನಿಲ್ಲಿಸಲು ಒತ್ತಿ',
    alertSent: 'ಎಚ್ಚರಿಕೆ ಕಳುಹಿಸಲಾಗಿದೆ',
    sendingVoice: 'ಧ್ವನಿ ಕಳುಹಿಸಲಾಗುತ್ತಿದೆ',
    done: 'ಮುಗಿದಿದೆ',
    idleHelper: 'ತುರ್ತು ವಿವರಗಳನ್ನು ಮಾತನಾಡಲು ಒತ್ತಿ (ಗರಿಷ್ಠ 20 ಸೆಕೆಂಡು)',
    alertSentHelper: 'ತ್ವರಿತ ಎಚ್ಚರಿಕೆ ಕಳುಹಿಸಲಾಗಿದೆ. ನಿಮ್ಮ ವಿವರಗಳನ್ನು ಮಾತನಾಡಿ...',
    sendingHelper: 'ಧ್ವನಿ ಅಪ್‌ಲೋಡ್ ಮಾಡಲಾಗುತ್ತಿದೆ...',
    doneHelper: 'ನಿಯಂತ್ರಣ ಕೊಠಡಿಗೆ ಸಂದೇಶ ತಲುಪಿದೆ',
    smsTitle: 'ಡೇಟಾ ಇಲ್ಲವೇ? SMS ಕಳುಹಿಸಿ',
    smsAccident: 'ಅಪಘಾತ',
    smsFire: 'ಬೆಂಕಿ',
    smsMedical: 'ವೈದ್ಯಕೀಯ',
    smsPolice: 'ಪೊಲೀಸ್',
    smsInjured: 'ಗಾಯಗೊಂಡವರು',
    smsOpen: 'SMS ಆ್ಯಪ್ ತೆರೆಯಿರಿ',
    smsNote: 'ಮಾದರಿ: ಇದನ್ನು ನಿಜವಾದ ತುರ್ತು ಸಂಖ್ಯೆಗಳಿಗೆ ಕಳುಹಿಸಬೇಡಿ',
  },
}

const LANG_BUTTONS: { lang: Lang; code: string; label: string; native: string }[] = [
  { lang: 'en', code: 'EN', label: 'English', native: 'English' },
  { lang: 'hi', code: 'HI', label: 'Hindi', native: 'हिन्दी' },
  { lang: 'kn', code: 'KN', label: 'Kannada', native: 'ಕನ್ನಡ' },
]

interface Coords {
  lat: number
  lon: number
}

interface DebugInfo {
  mime: string
  kbps: number
  audioBytes: number | null
  alertBytes: number | null
  tapToAlertAckMs: number | null
  uploadToResponseMs: number | null
  sttMs: number | null
  queueLen: number
}

type SimpleStatus = 'sending' | 'alert-sent' | 'message-sent' | 'queued' | 'failed'

// Plain-words sender status (English); the acked confirmation below is localized.
const SIMPLE_STATUS_TEXT: Record<SimpleStatus, string> = {
  sending: 'Sending your alert...',
  'alert-sent': 'Alert sent',
  'message-sent': 'Message sent',
  queued: 'Saved. Will send when you are back online',
  failed: 'Could not send. Tap to retry',
}

// sessionStorage key so polling resumes across a page reload.
const POLL_KEY = 'echosos_poll_id'

function getDeviceId(): string {
  let id = localStorage.getItem('echosos_device_id')
  if (!id) {
    id = crypto.randomUUID()
    localStorage.setItem('echosos_device_id', id)
  }
  return id
}

function byteLen(s: string): number {
  return new Blob([s]).size
}

function extForMime(mime: string): string {
  if (mime.includes('ogg')) return 'ogg'
  if (mime.includes('mp4')) return 'mp4'
  return 'webm'
}

function MicIcon({ recording = false }: { recording?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={recording ? '2.5' : '2'}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="speak-mic-svg"
      width="34"
      height="34"
    >
      <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
      <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
      <line x1="12" x2="12" y1="19" y2="22" />
    </svg>
  )
}

function StopIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className="speak-mic-svg" width="30" height="30">
      <rect x="6" y="6" width="12" height="12" rx="2" />
    </svg>
  )
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" width="16" height="16">
      <path
        fillRule="evenodd"
        d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
        clipRule="evenodd"
      />
    </svg>
  )
}

export function Speak() {
  const [lang, setLang] = useState<Lang>(
    () => (localStorage.getItem('echosos_lang') as Lang) || 'en',
  )
  const [phase, setPhase] = useState<'idle' | 'recording' | 'sending' | 'done'>('idle')
  const [simpleStatus, setSimpleStatus] = useState<SimpleStatus | null>(null)
  const [confirmation, setConfirmation] = useState<{ ackedAt: string | null } | null>(null)
  const [pollId, setPollId] = useState<string | null>(null)
  // Latest category/flags for first-aid tips (shown only after ack).
  const [statusMeta, setStatusMeta] = useState<{ category: string | null; flags: string[] }>({
    category: null,
    flags: [],
  })
  const [debug, setDebug] = useState<DebugInfo | null>(null)
  const [showDebug, setShowDebug] = useState(false)
  // Wall-clock "now", advanced every ~15s so the ETA card recomputes remaining
  // time from the real acked_at each tick (never a self-decrementing counter).
  const [now, setNow] = useState(() => new Date())
  const [queueCount, setQueueCount] = useState(0)
  const [banner, setBanner] = useState<string | null>(null)
  const [geoStatus, setGeoStatus] = useState<'getting' | 'ready' | 'blocked'>('getting')
  // Native app only: the in-app "Server settings" screen (behind a gear).
  const native = useMemo(() => isNativeApp(), [])
  const [showSettings, setShowSettings] = useState(false)
  // One-tap SOS (home-screen widget -> /speak?quick=1): a 3-2-1 countdown.
  // `quickCount` is the number to show, or null when no countdown is running.
  const location = useLocation()
  const [quickCount, setQuickCount] = useState<number | null>(null)
  const quickHandledRef = useRef(false) // guard: handle each launch's quick link once
  const quickCountdownRef = useRef<Countdown | null>(null)
  // "Connect phone" result banner (native only): shown after a config deep link
  // (echosos://config) saved a server address and we checked /health.
  const [connect, setConnect] = useState<
    { state: 'checking' | 'ok' | 'error'; host?: string; msg?: string } | null
  >(null)
  const connectKeyRef = useRef<string | null>(null) // last location.key handled
  // Technical per-run status + run log live behind ?debug=1 only.
  const [runStatus, setRunStatus] = useState<string | null>(null)
  const debugMode = useMemo(
    () => new URLSearchParams(window.location.search).get('debug') === '1',
    [],
  )

  // Offline SMS fallback state.
  const [online, setOnline] = useState(() => navigator.onLine)
  const [smsVisible, setSmsVisible] = useState(false)
  const [smsType, setSmsType] = useState<SmsType>('A')
  const [smsInjured, setSmsInjured] = useState(0)
  const [smsCode] = useState(() => makeCode(5))
  const [smsCoords, setSmsCoords] = useState<Coords | null>(null)
  // Fully-automatic offline SMS location fallback (native only): true while it
  // is actively pushing periodic SMS location updates.
  const [offlineSmsActive, setOfflineSmsActive] = useState(false)
  const queueSinceRef = useRef<number | null>(null)
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(() => getStoredUser())

  const rec = useRecorder()

  const kbps = useMemo(() => {
    const q = new URLSearchParams(window.location.search).get('kbps')
    const n = q ? parseInt(q, 10) : NaN
    return Number.isFinite(n) && n > 0 ? n : 16
  }, [])

  const queue = useMemo(
    () =>
      new OfflineQueue({
        onError: (m) => setBanner(m),
        onChange: () => {
          void refreshQueueCount()
        },
        // A queued alert finally reached the server: now it's safe to poll its
        // ack status (part 10 — polling starts only after the server accepts).
        onSent: (item) => {
          if (
            item.type === 'alert' &&
            pendingAcceptRef.current &&
            item.incident_id === pendingAcceptRef.current
          ) {
            pendingAcceptRef.current = null
            setSimpleStatus('alert-sent')
            startPollRef.current(item.incident_id)
          }
        },
      }),
    [],
  )

  const refreshQueueCount = useCallback(async () => {
    setQueueCount(await queue.length())
  }, [queue])

  // Begin polling ack status for an accepted incident (persisted so it survives
  // a reload). Swapping pollId re-points the polling effect below.
  const startPolling = useCallback((incidentId: string) => {
    sessionStorage.setItem(POLL_KEY, incidentId)
    setPollId(incidentId)
  }, [])
  useEffect(() => {
    startPollRef.current = startPolling
  }, [startPolling])

  // Resume polling after a reload if we were waiting on an ack.
  useEffect(() => {
    const saved = sessionStorage.getItem(POLL_KEY)
    if (saved) setPollId(saved)
  }, [])

  // Poll GET /api/incidents/{id}/status until acked (or the helper gives up).
  useEffect(() => {
    if (!pollId) return
    const poll = createAckPoll({
      fetchStatus: async () => {
        const s = await fetchIncidentStatus(pollId)
        // Keep tips' category/flags fresh (tips only render after ack).
        setStatusMeta({ category: s.category, flags: s.flags })
        return s
      },
      onAcked: (ackedAt) => {
        setConfirmation({ ackedAt })
        sessionStorage.removeItem(POLL_KEY)
      },
      isHidden: () => document.hidden,
    })
    pollRef.current = poll
    poll.start()
    const onVisible = () => {
      if (!document.hidden) poll.wake()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      poll.stop()
      pollRef.current = null
    }
  }, [pollId])

  // After ack, keep refreshing category/flags every 5s for up to 2 minutes so
  // tips update when the extraction lands later; then stop.
  useEffect(() => {
    if (!confirmation || !pollId) return
    let stopped = false
    const refresh = async () => {
      try {
        const s = await fetchIncidentStatus(pollId)
        if (!stopped) setStatusMeta({ category: s.category, flags: s.flags })
      } catch {
        /* ignore — keep showing the last known tips */
      }
    }
    void refresh()
    const poll = createFixedPoll({
      onTick: () => void refresh(),
      intervalMs: 5_000,
      durationMs: 120_000,
    })
    poll.start()
    return () => {
      stopped = true
      poll.stop()
    }
  }, [confirmation, pollId])

  // Advance "now" every ~15s while the ETA card is shown, so remaining time is
  // recomputed from acked_at each tick (correct even if the tab was backgrounded).
  const ackedAt = confirmation?.ackedAt ?? null
  useEffect(() => {
    if (!ackedAt) return
    setNow(new Date())
    const id = setInterval(() => setNow(new Date()), 15_000)
    return () => clearInterval(id)
  }, [ackedAt])

  // Point live-location pushes at the current incident, and reset the throttle
  // so the first fix for a new incident is sent immediately.
  useEffect(() => {
    pollIdForLocRef.current = pollId
    lastSentLocRef.current = null
  }, [pollId])

  // Part 3: a fix just arrived — send a coordinate update (same incident_id,
  // higher seq) for every alert that went out before we had a location.
  const backfillPendingLocations = useCallback(async () => {
    const coords = coordsRef.current
    if (!coords || pendingLocRef.current.size === 0) return
    const entries = [...pendingLocRef.current.entries()]
    pendingLocRef.current.clear()
    for (const [incidentId, meta] of entries) {
      const body = withCoords(
        {
          incident_id: incidentId,
          device_id: meta.deviceId,
          created_at: meta.createdAt,
          seq: 2, // higher than the original Tier 0 alert (seq 1)
        },
        coords,
      )
      const item: QueueItem = {
        id: `${incidentId}-locfix`,
        type: 'alert',
        incident_id: incidentId,
        seq: 2,
        payload: { kind: 'alert', body },
        attempts: 0,
        nextAttemptAt: 0,
      }
      await queue.submit(item)
    }
    await refreshQueueCount()
  }, [queue, refreshQueueCount])

  // Live-location push: once an alert is active (pollId set), stream the phone's
  // position to the backend from the same watchPosition subscription, throttled
  // (>=5s OR >~10m moved). Online-only — the offline case is a separate 60s
  // mechanism, so we skip silently rather than queue/retry.
  const pollIdForLocRef = useRef<string | null>(null)
  const lastSentLocRef = useRef<SentPoint | null>(null)
  const pushLiveLocation = useCallback((pos: GeolocationPosition) => {
    const id = pollIdForLocRef.current
    if (!id) return
    if (!navigator.onLine) return // offline handled separately; don't queue
    const next = { lat: pos.coords.latitude, lon: pos.coords.longitude }
    const nowMs = Date.now()
    if (!shouldSendLocation(lastSentLocRef.current, next, nowMs)) return
    lastSentLocRef.current = { ...next, sentAtMs: nowMs }
    void postIncidentLocation(id, {
      lat: next.lat,
      lon: next.lon,
      accuracy: pos.coords.accuracy ?? null,
      ts: pos.timestamp || nowMs,
    }).catch(() => {
      /* skip silently — the offline path is a separate mechanism */
    })
  }, [])

  // Part 1: watch geolocation for the whole lifetime of the page so a fix is
  // ready the moment the user taps send. clearWatch on unmount / retry.
  const startGeoWatch = useCallback(() => {
    if (!navigator.geolocation) {
      setGeoStatus('blocked')
      return
    }
    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current)
    }
    setGeoStatus('getting')
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        coordsRef.current = { lat: pos.coords.latitude, lon: pos.coords.longitude }
        setGeoStatus('ready')
        void backfillPendingLocations()
        pushLiveLocation(pos) // stream to the backend while an alert is active
      },
      () => setGeoStatus('blocked'),
      { enableHighAccuracy: true, maximumAge: 30000, timeout: 15000 },
    )
  }, [backfillPendingLocations, pushLiveLocation])

  useEffect(() => {
    startGeoWatch()
    return () => {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current)
        watchIdRef.current = null
      }
    }
  }, [startGeoWatch])

  // Latest geolocation fix (kept fresh by a watchPosition on mount), plus the
  // watch id and the set of incidents that were sent before a fix existed.
  const coordsRef = useRef<Coords | null>(null)
  const watchIdRef = useRef<number | null>(null)
  const pendingLocRef = useRef<Map<string, { deviceId: string; createdAt: number }>>(
    new Map(),
  )
  // Ack polling plumbing.
  const pollRef = useRef<AckPoll | null>(null)
  const pendingAcceptRef = useRef<string | null>(null) // alert awaiting server accept
  const startPollRef = useRef<(id: string) => void>(() => {})
  const runRef = useRef<{
    incidentId: string
    tTap: number
    createdAt: number
    tapToAlertAckMs: number | null
    alertBytes: number | null
    queueUsed: boolean
  } | null>(null)

  useEffect(() => {
    localStorage.setItem('echosos_lang', lang)
  }, [lang])

  // Track connectivity for the SMS fallback.
  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])

  // Keep the auto-SMS controller reading the latest type/injured without
  // restarting its interval on every selection change.
  const smsTypeRef = useRef(smsType)
  const smsInjuredRef = useRef(smsInjured)
  useEffect(() => {
    smsTypeRef.current = smsType
  }, [smsType])
  useEffect(() => {
    smsInjuredRef.current = smsInjured
  }, [smsInjured])
  const offlineSmsLastRef = useRef<number | null>(null)

  // Fully-automatic offline SMS location fallback (native only): once an alert
  // is active and the phone goes offline, send one SOS SMS immediately then one
  // every 60s with the latest GPS fix, via the native SMS plugin — zero user
  // interaction. Stops on reconnect, when the incident clears, or on unmount.
  useEffect(() => {
    if (!native || !pollId || online) {
      offlineSmsLastRef.current = null
      setOfflineSmsActive(false)
      return
    }
    setOfflineSmsActive(true)
    offlineSmsLastRef.current = null // force an immediate send on the transition

    let stopped = false
    const tick = () => {
      if (stopped || !navigator.onLine) return
      const nowMs = Date.now()
      if (!shouldSendOfflineSms(offlineSmsLastRef.current, nowMs)) return
      const body = buildOfflineSms({
        code: smsCode,
        type: smsTypeRef.current,
        injured: smsInjuredRef.current,
        coords: coordsRef.current,
      })
      if (!body) return // no GPS fix yet — retry on the next tick
      offlineSmsLastRef.current = nowMs
      void NativeSms.sendSms({ to: SMS_NUMBER, message: body }).catch((e) => {
        console.error('[speak] offline SMS send failed', e)
      })
    }

    tick() // immediate on the offline transition
    // Check often; shouldSendOfflineSms gates the real 60s cadence (and lets an
    // early tick fire the first SMS once a GPS fix finally arrives).
    const id = setInterval(tick, 15_000)
    return () => {
      stopped = true
      clearInterval(id)
    }
  }, [native, pollId, online, smsCode])

  // Note when the queue first became non-empty (for the 10s wait trigger).
  useEffect(() => {
    if (queueCount > 0 && queueSinceRef.current === null) {
      queueSinceRef.current = Date.now()
    } else if (queueCount === 0) {
      queueSinceRef.current = null
    }
  }, [queueCount])

  // Show the SMS fallback when offline, or when the first queued request has
  // been waiting longer than 10s. Re-evaluate on a 1s tick.
  useEffect(() => {
    const evaluate = () => {
      const waited =
        queueSinceRef.current !== null &&
        Date.now() - queueSinceRef.current > SMS_AFTER_QUEUE_MS
      setSmsVisible(!online || waited)
    }
    evaluate()
    const id = setInterval(evaluate, 1000)
    return () => clearInterval(id)
  }, [online, queueCount])

  // Resume the queue on load, on reconnect, and periodically.
  useEffect(() => {
    void refreshQueueCount()
    void queue.process().then(refreshQueueCount)
    const onOnline = () => void queue.process().then(refreshQueueCount)
    window.addEventListener('online', onOnline)
    const id = setInterval(() => void queue.process().then(refreshQueueCount), 5000)
    return () => {
      window.removeEventListener('online', onOnline)
      clearInterval(id)
    }
  }, [queue, refreshQueueCount])

  const requestCoords = useCallback((): Promise<Coords | null> => {
    return new Promise((resolve) => {
      if (!navigator.geolocation) return resolve(null)
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const c = { lat: pos.coords.latitude, lon: pos.coords.longitude }
          coordsRef.current = c
          resolve(c)
        },
        () => resolve(null),
        { enableHighAccuracy: false, timeout: 4000, maximumAge: 60000 },
      )
    })
  }, [])

  // Fetch GPS when the SMS panel appears (geolocation works offline).
  useEffect(() => {
    if (smsVisible && !smsCoords) {
      void requestCoords().then((c) => {
        if (c) setSmsCoords(c)
      })
    }
  }, [smsVisible, smsCoords, requestCoords])

  // Build the SMS message from the current panel selections.
  const smsMessage = useMemo(
    () =>
      buildSmsMessage({
        code: smsCode,
        type: smsType,
        injured: smsInjured,
        lat: smsCoords?.lat ?? 0,
        lon: smsCoords?.lon ?? 0,
      }),
    [smsCode, smsType, smsInjured, smsCoords],
  )
  const smsHref = `sms:${SMS_NUMBER}?body=${encodeURIComponent(smsMessage)}`

  const begin = useCallback(async () => {
    setBanner(null)
    setRunStatus(null)
    // Reset any previous confirmation + polling and begin a fresh run (part 9).
    setConfirmation(null)
    setStatusMeta({ category: null, flags: [] })
    setSimpleStatus('sending')
    sessionStorage.removeItem(POLL_KEY)
    setPollId(null)
    // NB: do NOT reset coordsRef here — it holds the latest watchPosition fix.
    const incidentId = crypto.randomUUID()
    const createdAt = Date.now() / 1000
    const tTap = performance.now()
    runRef.current = {
      incidentId,
      tTap,
      createdAt,
      tapToAlertAckMs: null,
      alertBytes: null,
      queueUsed: false,
    }

    // Start recording immediately (Tier 0 must not wait for anything slow).
    try {
      await rec.start(kbps)
    } catch {
      return // rec.error is set by the hook
    }
    setPhase('recording')

    // Fire the Tier 0 alert immediately. Use the latest GPS fix if we already
    // have one; if not, send without coordinates (never delay Tier 0) and
    // remember the incident so a later fix can be sent as an update.
    void (async () => {
      const coords = coordsRef.current
      const deviceId = getDeviceId()
      const baseBody: Record<string, unknown> = {
        incident_id: incidentId,
        device_id: deviceId,
        created_at: createdAt,
        seq: 1,
      }
      if (currentUser) {
        baseBody.caller_name = currentUser.name
        baseBody.caller_mobile = currentUser.mobile_number
        baseBody.emergency_contact = currentUser.alternate_number
      }
      const body = withCoords(baseBody, coords)
      if (!coords) {
        pendingLocRef.current.set(incidentId, { deviceId, createdAt })
      }
      // Mark this alert as awaiting server acceptance (for ack polling).
      pendingAcceptRef.current = incidentId
      const item: QueueItem = {
        id: `${incidentId}-alert`,
        type: 'alert',
        incident_id: incidentId,
        seq: 1,
        payload: { kind: 'alert', body },
        attempts: 0,
        nextAttemptAt: 0,
      }
      const alertBytes = byteLen(JSON.stringify(body))
      try {
        const res = await queue.submit(item)
        const run = runRef.current
        if (run && run.incidentId === incidentId) {
          run.tapToAlertAckMs = performance.now() - tTap
          run.alertBytes = alertBytes
          if (res.outcome === 'queued') run.queueUsed = true
        }
        if (res.outcome === 'ok') {
          // Accepted now: start ack polling. (If queued, onSent starts it later.)
          pendingAcceptRef.current = null
          setSimpleStatus('alert-sent')
          startPolling(incidentId)
          setRunStatus('Alert sent')
        } else if (res.outcome === 'queued') {
          setSimpleStatus('queued')
          setRunStatus('Queued offline')
        } else {
          setSimpleStatus('failed')
          setRunStatus('Failed: alert dropped by server')
        }
      } catch (err) {
        console.error('[speak] alert send failed', err)
        setSimpleStatus('failed')
        setRunStatus('Failed: alert send error')
      }
      await refreshQueueCount()
    })()
  }, [rec, kbps, queue, refreshQueueCount, startPolling, currentUser])

  const finish = useCallback(async () => {
    const run = runRef.current
    if (!run) return
    setPhase('sending')
    let blob: Blob | null = null
    try {
      blob = await rec.stop()
    } catch (err) {
      console.error('[speak] recorder stop failed', err)
    }
    if (!blob) {
      console.error('[speak] no audio blob to upload for', run.incidentId)
      setSimpleStatus('failed')
      setRunStatus('Failed: no audio recorded')
      setPhase('idle')
      return
    }

    // The voice upload is built and sent independently of any location state;
    // a late GPS fix / backfill can never block or drop it.
    setSimpleStatus('sending')
    setRunStatus('Voice uploading')
    const coords = coordsRef.current
    const fields: Record<string, string> = {
      incident_id: run.incidentId,
      device_id: getDeviceId(),
      seq: '2',
      created_at: String(run.createdAt),
      language: lang,
    }
    if (currentUser) {
      fields.caller_name = currentUser.name
      fields.caller_mobile = currentUser.mobile_number
      fields.emergency_contact = currentUser.alternate_number
    }
    if (coords) {
      fields.lat = String(coords.lat)
      fields.lon = String(coords.lon)
    }

    const mime = rec.mimeType || 'audio/webm'
    const item: QueueItem = {
      id: `${run.incidentId}-voice`,
      type: 'voice',
      incident_id: run.incidentId,
      seq: 2,
      payload: {
        kind: 'voice',
        fields,
        blob,
        filename: `voice.${extForMime(mime)}`,
      },
      attempts: 0,
      nextAttemptAt: 0,
    }

    const uploadStart = performance.now()
    let res: Awaited<ReturnType<typeof queue.submit>>
    try {
      res = await queue.submit(item)
    } catch (err) {
      console.error('[speak] voice submit threw', err)
      setSimpleStatus('failed')
      setRunStatus('Failed: voice upload error')
      setPhase('done')
      return
    }
    const uploadMs = performance.now() - uploadStart

    let sttMs: number | null = null
    if (res.outcome === 'ok' && res.response) {
      setSimpleStatus('message-sent')
      setRunStatus('Voice sent')
      try {
        const data = await res.response.json()
        const inc = data.incident ?? {}
        sttMs = data.stt_ms ?? inc.stt_ms ?? null
      } catch (err) {
        console.error('[speak] could not parse voice response', err)
      }
    } else if (res.outcome === 'queued') {
      run.queueUsed = true
      setSimpleStatus('queued')
      setRunStatus('Queued offline')
      setBanner('Voice queued — will send when back online.')
    } else {
      console.error('[speak] voice upload dropped by server', run.incidentId)
      setSimpleStatus('failed')
      setRunStatus('Failed: server rejected voice')
    }

    setDebug({
      mime,
      kbps,
      audioBytes: blob.size,
      alertBytes: run.alertBytes,
      tapToAlertAckMs: run.tapToAlertAckMs,
      uploadToResponseMs: uploadMs,
      sttMs,
      queueLen: await queue.length(),
    })

    appendRun({
      run_id: run.incidentId,
      timestamp: Date.now(),
      language: lang,
      kbps,
      mime,
      audio_bytes: blob.size,
      alert_bytes: run.alertBytes,
      tap_to_alert_ack_ms: run.tapToAlertAckMs,
      upload_to_response_ms: uploadMs,
      stt_ms: sttMs,
      queue_used: run.queueUsed,
    })

    await refreshQueueCount()
    setPhase('done')
  }, [rec, lang, kbps, queue, refreshQueueCount, currentUser])

  const onTap = useCallback(() => {
    if (phase === 'recording') void finish()
    else void begin()
  }, [phase, begin, finish])

  // ---- One-tap SOS: 3-2-1 countdown, then the normal alert flow ------------

  const cancelQuick = useCallback(() => {
    quickCountdownRef.current?.cancel()
    quickCountdownRef.current = null
    setQuickCount(null) // back to the normal Speak page; nothing is sent
  }, [])

  const startQuickCountdown = useCallback(() => {
    // Replace any existing countdown (there should be none).
    quickCountdownRef.current?.cancel()
    const cd = createCountdown({
      seconds: 3,
      intervalMs: 1000,
      onTick: (n) => setQuickCount(n),
      onComplete: () => {
        quickCountdownRef.current = null
        setQuickCount(null)
        // Exactly as if the user had tapped the main button: Tier 0 alert,
        // recording, upload, status, location handling, ack polling.
        void begin()
      },
    })
    quickCountdownRef.current = cd
    cd.start()
  }, [begin])

  // Detect /speak?quick=1 from the SOS widget deep link. Native only. Handle it
  // once per launch (quickHandledRef survives strict mode's double effect), and
  // strip quick=1 from the URL immediately so a reload cannot resend.
  useEffect(() => {
    if (!native) return
    if (!hasQuickFlag(window.location.search)) return
    if (quickHandledRef.current) return
    quickHandledRef.current = true
    window.history.replaceState(
      window.history.state,
      '',
      stripQuickFlag(window.location.pathname, window.location.search),
    )
    startQuickCountdown()
  }, [native, location.key, startQuickCountdown])

  // Cancel the countdown if the page unmounts mid-count (no stray fire).
  useEffect(() => () => quickCountdownRef.current?.cancel(), [])

  // "Connect phone": a config deep link (handled in useDeepLinks) saved the
  // server address and routed here with ?connected=<host> or ?connecterror=...
  // We confirm with /health and show a clear banner. Keyed on location.key so a
  // later re-scan re-runs, while the ref dedupes strict mode's double effect.
  useEffect(() => {
    if (!native) return
    if (connectKeyRef.current === location.key) return
    const params = new URLSearchParams(window.location.search)
    const connected = params.get('connected')
    const err = params.get('connecterror')
    if (!connected && !err) return
    connectKeyRef.current = location.key
    // Strip the one-shot params so a reload doesn't repeat this.
    window.history.replaceState(window.history.state, '', window.location.pathname)
    if (err) {
      setConnect({ state: 'error', msg: err })
      return
    }
    const host = connected as string
    setConnect({ state: 'checking', host })
    void checkBackendHealth()
      .then(() => setConnect({ state: 'ok', host }))
      .catch((e: unknown) =>
        setConnect({
          state: 'error',
          host,
          msg: e instanceof Error ? e.message : 'health check failed',
        }),
      )
  }, [native, location.key])

  const s = STRINGS[lang]

  const buttonLabel =
    phase === 'recording'
      ? s.tapToStop
      : phase === 'sending'
        ? s.sendingVoice
        : phase === 'done'
          ? s.done
          : s.tapToSpeak

  const helperText =
    phase === 'recording'
      ? s.alertSentHelper
      : phase === 'sending'
        ? s.sendingHelper
        : phase === 'done'
          ? s.doneHelper
          : s.idleHelper

  const elapsedSec = Math.floor(rec.elapsedMs / 1000)
  const timerStr = `00:${String(elapsedSec).padStart(2, '0')} / 00:20`

  // Mock "help arriving" ETA card — only after ack, same condition as the tips.
  // Estimate, not live tracking. Remaining time is derived from the real
  // acked_at each render/tick, so a reload shows the correct remaining. Shown at
  // the top of the page (in place of the prototype banner) once tracking starts.
  let etaCard: ReactNode = null
  if (confirmation?.ackedAt && pollId) {
    // Urgency isn't exposed on the sender's status feed; derive it from the
    // acute first-aid flags already in state (no refetch). Acute flag -> high.
    const acuteFlags = ['bleeding', 'not_breathing', 'unconscious', 'fire']
    const urgency: EtaUrgency = statusMeta.flags.some((f) => acuteFlags.includes(f))
      ? 'high'
      : 'medium'
    const total = totalEtaMinutes(pollId, urgency)
    const remaining = remainingMinutes(total, confirmation.ackedAt, now)
    const progress = etaProgress(total, remaining)
    const stage = etaStageLabel(remaining, total)
    const minsLeft = Math.max(0, Math.ceil(remaining))
    const arriving = remaining <= 0
    etaCard = (
      <section className="eta-card" aria-live="polite">
        <div className="eta-head">
          <span className="eta-icon" aria-hidden="true">🚑</span>
          <div className="eta-head-text">
            <div className="eta-headline">
              {arriving ? 'Arriving now' : `Arriving in ${minsLeft} min`}
            </div>
            <div className="eta-stage">{stage}</div>
          </div>
        </div>
        <div
          className="eta-bar"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)}
          aria-label="Estimated time until help arrives"
        >
          <div className="eta-bar-fill" style={{ width: `${progress * 100}%` }} />
        </div>
        <p className="eta-disclaimer">Estimated — not live tracking.</p>
      </section>
    )
  }

  return (
    <div className="speak">
      {quickCount !== null && (
        <div className="quick-overlay" role="alertdialog" aria-modal="true">
          <div className="quick-overlay-label">Sending emergency alert in</div>
          <div className="quick-overlay-count" aria-live="assertive">
            {quickCount}
          </div>
          <button
            type="button"
            className="quick-cancel-btn"
            onClick={cancelQuick}
            autoFocus
          >
            Cancel
          </button>
        </div>
      )}

      {native && (
        <button
          type="button"
          className="server-gear"
          onClick={() => setShowSettings(true)}
          aria-label="Server settings"
          title="Server settings"
        >
          ⚙
        </button>
      )}
      {native && showSettings && (
        <ServerSettings onClose={() => setShowSettings(false)} />
      )}

      {/* Tactical Top Bar */}
      <header className="speak-header">
        <div className="speak-brand">
          <span className="speak-logo-dot" />
          <span className="speak-brand-title">EchoSOS</span>
          <span className="speak-badge-tag">VOICE SOS</span>
        </div>
        <div className="speak-status-chips">
          {currentUser ? (
            <div className="speak-user-chip">
              <span className="user-name">👤 {currentUser.name.split(' ')[0]}</span>
              <button
                type="button"
                className="user-logout-btn"
                onClick={() => {
                  clearAuthSession()
                  setCurrentUser(null)
                }}
                title="Logout"
              >
                Sign out
              </button>
            </div>
          ) : (
            <Link to="/login" className="speak-login-link">
              Sign In
            </Link>
          )}
          <span className={`speak-chip ${online ? 'chip-online' : 'chip-offline'}`}>
            <span className="chip-dot" />
            {online ? 'Online' : 'Offline'}
          </span>
          <span className={`speak-chip ${geoStatus === 'ready' ? 'chip-gps-on' : 'chip-gps-off'}`}>
            <span className="chip-dot" />
            {geoStatus === 'ready' ? 'GPS Active' : geoStatus === 'blocked' ? 'GPS Blocked' : 'GPS Getting'}
          </span>
        </div>
      </header>

      {/* Once the control room acknowledges, the "help arriving" ETA tracker
          takes the top slot; before that, the prototype/112 safety notice shows. */}
      {etaCard ?? (
        <div className="prototype-banner">
          <span className="banner-icon">⚠</span>
          <span>Prototype demo. In life-threatening emergencies, call <strong>112</strong> immediately.</span>
        </div>
      )}

      {/* Fully-automatic offline SMS location updates (native, no data). */}
      {offlineSmsActive && (
        <div className="offline-sms-banner" role="status" aria-live="polite">
          <span className="offline-sms-dot" aria-hidden="true" />
          <span>
            No data — sending your location by SMS automatically every 60s to{' '}
            <strong>{SMS_NUMBER}</strong>.
          </span>
        </div>
      )}

      {connect && (
        <div
          className={`connect-banner connect-banner-${connect.state}`}
          role="status"
          aria-live="polite"
        >
          <span className="connect-banner-text">
            {connect.state === 'checking' && `Connecting to ${connect.host}…`}
            {connect.state === 'ok' && `✓ Connected to ${connect.host}`}
            {connect.state === 'error' &&
              `Could not connect${connect.host ? ` to ${connect.host}` : ''}: ${connect.msg}`}
          </span>
          <button
            type="button"
            className="connect-banner-close"
            onClick={() => setConnect(null)}
            aria-label="Dismiss"
          >
            ×
          </button>
        </div>
      )}

      {/* Language Segmented Control */}
      <div className="lang-selector-group">
        <div className="lang-selector-label">Spoken Language / भाषा / ಭಾಷೆ</div>
        <div className="lang-row">
          {LANG_BUTTONS.map((b) => (
            <button
              key={b.lang}
              className={`lang-btn ${lang === b.lang ? 'lang-btn-on' : ''}`}
              onClick={() => setLang(b.lang)}
              type="button"
            >
              <span className="lang-btn-native">{b.native}</span>
              <span className="lang-btn-code">{b.code}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="geo-row">
        {geoStatus === 'blocked' ? (
          <button
            className="geo-chip geo-chip-blocked"
            onClick={() => startGeoWatch()}
            type="button"
          >
            Location: blocked (tap to retry)
          </button>
        ) : (
          <span className={`geo-chip geo-chip-${geoStatus}`}>
            {geoStatus === 'ready' ? 'Location: ready' : 'Location: getting...'}
          </span>
        )}
      </div>

      {/* Localized confirmation once the control room has seen the alert. */}
      {confirmation && (
        <div className="ack-confirm" role="status" aria-live="polite">
          <span className="ack-check" aria-hidden="true">✓</span>
          <div className="ack-confirm-text">
            <div>{ackStrings(lang).received}</div>
            {confirmation.ackedAt && (
              <div className="ack-confirm-time">
                {ackStrings(lang).seenAt} {formatClockTime(confirmation.ackedAt)}
              </div>
            )}
          </div>
        </div>
      )}

      {/* First-aid tips — only after acknowledgement. */}
      {confirmation && (
        <details className="firstaid" open>
          <summary className="firstaid-summary">While help is on the way</summary>
          <div className="firstaid-body" aria-live="polite">
            {tipSetsFor(lang, pickTipSets(statusMeta.category, statusMeta.flags)).map(
              (set) => (
                <section key={set.id} className="firstaid-set">
                  <h3 className="firstaid-title">{set.title}</h3>
                  <ol className="firstaid-lines">
                    {set.lines.map((line, i) => (
                      <li key={i}>{line}</li>
                    ))}
                  </ol>
                </section>
              ),
            )}
            <p className="firstaid-footer">{firstAidFooter(lang)}</p>
          </div>
        </details>
      )}

      {/* One plain-words sender status line. */}
      {simpleStatus && !confirmation && (
        <button
          type="button"
          className={`send-status ${simpleStatus === 'failed' ? 'send-status-fail' : ''}`}
          onClick={
            simpleStatus === 'failed'
              ? () => void queue.process().then(refreshQueueCount)
              : undefined
          }
          disabled={simpleStatus !== 'failed'}
          aria-live="polite"
        >
          {SIMPLE_STATUS_TEXT[simpleStatus]}
        </button>
      )}

      {/* Technical run status — only with ?debug=1. */}
      {debugMode && runStatus && (
        <div
          className={`run-status ${
            runStatus.startsWith('Failed') ? 'run-status-fail' : ''
          }`}
        >
          {runStatus}
        </div>
      )}

      {rec.error && <div className="error-box">{rec.error}</div>}
      {banner && <div className="info-box">{banner}</div>}

      {queueCount > 0 && (
        <div className="queue-banner">
          <div className="queue-text">
            <strong>Offline Queue:</strong> {queueCount} item{queueCount > 1 ? 's' : ''} waiting to sync
          </div>
          <button
            type="button"
            className="retry-btn"
            onClick={() => void queue.process().then(refreshQueueCount)}
          >
            Retry Now
          </button>
        </div>
      )}

      {smsVisible && (
        <div className="sms-panel">
          <div className="sms-panel-title">{s.smsTitle}</div>
          <div className="sms-panel-note">{s.smsNote}</div>

          <div className="sms-type-grid">
            {([
              ['A', s.smsAccident],
              ['F', s.smsFire],
              ['M', s.smsMedical],
              ['P', s.smsPolice],
            ] as [SmsType, string][]).map(([t, label]) => (
              <button
                key={t}
                className={`sms-type-btn ${smsType === t ? 'sms-type-btn-on' : ''}`}
                onClick={() => setSmsType(t)}
              >
                {label}
              </button>
            ))}
          </div>

          <div>
            <div className="sms-field-label">{s.smsInjured}</div>
            <div className="sms-injured-row">
              {[
                { label: '0', v: 0 },
                { label: '1', v: 1 },
                { label: '2', v: 2 },
                { label: '3', v: 3 },
                { label: '4+', v: 4 },
              ].map((o) => (
                <button
                  key={o.label}
                  className={`sms-injured-btn ${smsInjured === o.v ? 'sms-injured-btn-on' : ''}`}
                  onClick={() => setSmsInjured(o.v)}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>

          <div className="sms-message">{smsMessage}</div>

          <a className="sms-open-btn" href={smsHref}>
            {s.smsOpen}
          </a>
          <div className="sms-dest">→ {SMS_NUMBER}</div>
        </div>
      )}

      {/* Main Tactical Transmitter Area */}
      <main className="speak-main">
        <div className={`speak-btn-wrapper ${rec.recording ? 'wrapper-recording' : ''}`}>
          <button
            type="button"
            className={`speak-btn ${rec.recording ? 'speak-btn-rec' : ''} ${phase === 'done' ? 'speak-btn-done' : ''}`}
            onClick={onTap}
            disabled={phase === 'sending'}
            aria-label={buttonLabel}
          >
            <div className="speak-btn-content">
              {rec.recording ? <StopIcon /> : phase === 'done' ? <CheckIcon /> : <MicIcon />}
              <span className="speak-btn-label">{buttonLabel}</span>

              {rec.recording && (
                <div className="speak-rec-telemetry">
                  <span className="timer">{timerStr}</span>
                  <div className="meter" aria-hidden="true">
                    <span className="meter-fill" style={{ width: `${Math.max(8, rec.level * 100)}%` }} />
                  </div>
                </div>
              )}
            </div>
          </button>
        </div>

        <div className={`speak-helper ${rec.recording ? 'helper-active' : ''}`}>
          {rec.recording && <span className="helper-pulse" />}
          <span>{helperText}</span>
        </div>
      </main>

      {/* Technical run log — only with ?debug=1. */}
      {debugMode && (
        <div className="debug-section">
          <button
            type="button"
            className="debug-toggle"
            onClick={() => setShowDebug((v) => !v)}
            aria-expanded={showDebug}
          >
            <span>{showDebug ? '▾' : '▸'} Packet &amp; Transmission Metrics</span>
            <span className="debug-toggle-meta">{kbps} kbps • {rec.mimeType ? 'Opus' : 'Idle'}</span>
          </button>

          {showDebug && (
            <div className="debug">
              <div className="debug-grid">
                <div className="debug-item">
                  <span className="debug-key">Audio Codec</span>
                  <span className="debug-val">{debug?.mime ?? (rec.mimeType || '—')}</span>
                </div>
                <div className="debug-item">
                  <span className="debug-key">Target Bitrate</span>
                  <span className="debug-val">{kbps} kbps</span>
                </div>
                <div className="debug-item">
                  <span className="debug-key">Audio Payload</span>
                  <span className="debug-val">
                    {debug?.audioBytes != null ? `${(debug.audioBytes / 1024).toFixed(1)} KB` : '—'}
                  </span>
                </div>
                <div className="debug-item">
                  <span className="debug-key">Alert Packet</span>
                  <span className="debug-val">
                    {debug?.alertBytes != null ? `${debug.alertBytes} B` : '—'}
                  </span>
                </div>
                <div className="debug-item">
                  <span className="debug-key">Tier 0 Latency</span>
                  <span className="debug-val">{fmt(debug?.tapToAlertAckMs)} ms</span>
                </div>
                <div className="debug-item">
                  <span className="debug-key">Tier 1 Roundtrip</span>
                  <span className="debug-val">{fmt(debug?.uploadToResponseMs)} ms</span>
                </div>
                <div className="debug-item">
                  <span className="debug-key">Server STT Latency</span>
                  <span className="debug-val">{debug?.sttMs != null ? `${debug.sttMs} ms` : '—'}</span>
                </div>
                <div className="debug-item">
                  <span className="debug-key">Offline Queue</span>
                  <span className="debug-val">{queueCount} pending</span>
                </div>
                <div className="debug-item">
                  <span className="debug-key">Poll ID</span>
                  <span className="debug-val">{pollId ?? '—'}</span>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function fmt(n: number | null | undefined): string {
  return n == null ? '—' : n.toFixed(0)
}
