// Appends completed-run telemetry to localStorage for the later benchmark page.

const RUNS_KEY = 'echosos_runs'
const MAX_RUNS = 50

export interface RunRecord {
  run_id: string
  timestamp: number
  language: string
  kbps: number
  mime: string
  audio_bytes: number | null
  alert_bytes: number | null
  tap_to_alert_ack_ms: number | null
  upload_to_response_ms: number | null
  stt_ms: number | null
  queue_used: boolean
}

export function appendRun(record: RunRecord): void {
  try {
    const raw = localStorage.getItem(RUNS_KEY)
    const runs: RunRecord[] = raw ? JSON.parse(raw) : []
    runs.push(record)
    // Keep only the most recent MAX_RUNS.
    const trimmed = runs.slice(-MAX_RUNS)
    localStorage.setItem(RUNS_KEY, JSON.stringify(trimmed))
  } catch {
    // localStorage may be unavailable (private mode); telemetry is best-effort.
  }
}

export function loadRuns(): RunRecord[] {
  try {
    const raw = localStorage.getItem(RUNS_KEY)
    return raw ? (JSON.parse(raw) as RunRecord[]) : []
  } catch {
    return []
  }
}
