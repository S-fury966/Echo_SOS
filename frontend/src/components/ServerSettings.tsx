import { useState } from 'react'
import { getServerOverride, setServerOverride } from '../lib/config'

/**
 * In-app "Server settings" screen (native app only — the Speak page renders it
 * behind a gear that is hidden on the web). Lets the user point the app at the
 * current backend/tunnel URL, because the native build has no Vite proxy and
 * the tunnel URL changes on every dev-server restart.
 */
export function ServerSettings({ onClose }: { onClose: () => void }) {
  const [value, setValue] = useState(() => getServerOverride())
  const [saved, setSaved] = useState(false)
  const [testing, setTesting] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; msg: string } | null>(null)

  const save = () => {
    setServerOverride(value)
    setSaved(true)
    setResult(null)
    window.setTimeout(() => setSaved(false), 1500)
  }

  const test = async () => {
    setTesting(true)
    setResult(null)
    const base = value.trim().replace(/\/+$/, '')
    const url = `${base}/health`
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 6000)
    try {
      const res = await fetch(url, {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      })
      setResult(
        res.ok
          ? { ok: true, msg: `OK (HTTP ${res.status})` }
          : { ok: false, msg: `HTTP ${res.status}` },
      )
    } catch (err) {
      const msg =
        err instanceof DOMException && err.name === 'AbortError'
          ? 'Timed out'
          : err instanceof Error
            ? err.message
            : 'Connection failed'
      setResult({ ok: false, msg })
    } finally {
      window.clearTimeout(timer)
      setTesting(false)
    }
  }

  return (
    <div
      className="server-settings-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Server settings"
    >
      <div className="server-settings">
        <div className="server-settings-head">
          <h2>Server settings</h2>
          <button
            type="button"
            className="server-settings-close"
            onClick={onClose}
            aria-label="Close"
          >
            ×
          </button>
        </div>

        <label className="server-settings-label" htmlFor="server-addr">
          Server address
        </label>
        <input
          id="server-addr"
          className="server-settings-input"
          type="url"
          inputMode="url"
          placeholder="https://xxxx.trycloudflare.com"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
        />
        <p className="server-settings-hint">
          The tunnel URL changes every time the dev server restarts — paste the
          current one here. Leave empty to use the built-in default.
        </p>

        <div className="server-settings-actions">
          <button type="button" className="btn btn-primary" onClick={save}>
            {saved ? 'Saved ✓' : 'Save'}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void test()}
            disabled={testing}
          >
            {testing ? 'Testing…' : 'Test connection'}
          </button>
        </div>

        {result && (
          <div
            className={`server-settings-result ${result.ok ? 'ok' : 'err'}`}
            aria-live="polite"
          >
            {result.ok ? `Connection OK — ${result.msg}` : `Failed — ${result.msg}`}
          </div>
        )}
      </div>
    </div>
  )
}
