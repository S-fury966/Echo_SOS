import { useCallback, useRef, useState } from 'react'

export const MAX_RECORD_MS = 20_000

/** Pick the first MediaRecorder MIME type the browser supports. */
export function pickMimeType(): string {
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/ogg;codecs=opus',
    'audio/mp4',
  ]
  const MR = typeof MediaRecorder !== 'undefined' ? MediaRecorder : undefined
  for (const t of candidates) {
    if (MR && MR.isTypeSupported(t)) return t
  }
  return ''
}

export interface RecorderState {
  recording: boolean
  elapsedMs: number
  level: number // 0..1 audio level for the meter
  mimeType: string
  error: string | null
}

export interface UseRecorder extends RecorderState {
  start: (kbps: number) => Promise<void>
  stop: () => Promise<Blob | null>
}

export function useRecorder(): UseRecorder {
  const [recording, setRecording] = useState(false)
  const [elapsedMs, setElapsedMs] = useState(0)
  const [level, setLevel] = useState(0)
  const [mimeType, setMimeType] = useState('')
  const [error, setError] = useState<string | null>(null)

  const mediaRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const audioCtxRef = useRef<AudioContext | null>(null)
  const rafRef = useRef<number | null>(null)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const autoStopRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const startedAtRef = useRef(0)
  const stopResolveRef = useRef<((b: Blob | null) => void) | null>(null)

  const cleanup = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current)
    if (timerRef.current) clearInterval(timerRef.current)
    if (autoStopRef.current) clearTimeout(autoStopRef.current)
    rafRef.current = null
    timerRef.current = null
    autoStopRef.current = null
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    audioCtxRef.current?.close().catch(() => {})
    audioCtxRef.current = null
    setLevel(0)
  }, [])

  const start = useCallback(async (kbps: number) => {
    setError(null)
    // getUserMedia needs a secure context (https or localhost).
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setError('Microphone needs HTTPS (or localhost). Open the page over https.')
      throw new Error('insecure-context')
    }
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      })
    } catch {
      setError('Microphone blocked. Allow mic access and try again.')
      throw new Error('mic-blocked')
    }
    streamRef.current = stream

    const mime = pickMimeType()
    setMimeType(mime)
    const options: MediaRecorderOptions = { audioBitsPerSecond: kbps * 1000 }
    if (mime) options.mimeType = mime

    const recorder = new MediaRecorder(stream, options)
    mediaRef.current = recorder
    chunksRef.current = []
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunksRef.current.push(e.data)
    }
    recorder.onstop = () => {
      const blob = new Blob(chunksRef.current, { type: mime || 'audio/webm' })
      cleanup()
      setRecording(false)
      stopResolveRef.current?.(blob)
      stopResolveRef.current = null
    }

    // Audio level meter via AnalyserNode.
    try {
      const Ctx = window.AudioContext || (window as unknown as {
        webkitAudioContext: typeof AudioContext
      }).webkitAudioContext
      const ctx = new Ctx()
      audioCtxRef.current = ctx
      const source = ctx.createMediaStreamSource(stream)
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 512
      source.connect(analyser)
      const data = new Uint8Array(analyser.frequencyBinCount)
      const tick = () => {
        analyser.getByteTimeDomainData(data)
        let sum = 0
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128
          sum += v * v
        }
        setLevel(Math.min(1, Math.sqrt(sum / data.length) * 3))
        rafRef.current = requestAnimationFrame(tick)
      }
      tick()
    } catch {
      // Meter is optional; recording still works without it.
    }

    startedAtRef.current = performance.now()
    setElapsedMs(0)
    timerRef.current = setInterval(() => {
      setElapsedMs(performance.now() - startedAtRef.current)
    }, 100)
    autoStopRef.current = setTimeout(() => {
      void stop()
    }, MAX_RECORD_MS)

    recorder.start()
    setRecording(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cleanup])

  const stop = useCallback(async (): Promise<Blob | null> => {
    const recorder = mediaRef.current
    if (!recorder || recorder.state === 'inactive') return null
    return new Promise<Blob | null>((resolve) => {
      stopResolveRef.current = resolve
      recorder.stop()
    })
  }, [])

  return { recording, elapsedMs, level, mimeType, error, start, stop }
}
