import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { QRCodeSVG } from 'qrcode.react'
import { fetchServerInfo } from '../lib/api'
import { buildConfigLink } from '../lib/quicklink'

/**
 * "Connect phone" dialog (dashboard header). Fetches the current public tunnel
 * URL from GET /api/server-info (through the dashboard's own proxy, same as
 * every other call) and shows it with a Copy button and a QR code of the deep
 * link echosos://config?server=<url>. The phone app opens that link (camera /
 * scanner) to pick up the server address with no typing. If the backend has no
 * public URL yet, it shows how to start cloudflared with the metrics flag and
 * keeps polling every 3s, so starting the tunnel after opening the dialog
 * picks it up without reopening.
 *
 * Rendered through a portal into document.body with a fixed, full-screen
 * backdrop above every Leaflet pane/control (z-index 2000+), so it is never
 * clipped by or painted under the map. Closes on the close button, a backdrop
 * click, or the Escape key.
 */
export function ConnectPhone({ onClose }: { onClose: () => void }) {
  const [state, setState] = useState<{
    loading: boolean
    url: string | null
    error: string | null
  }>({ loading: true, url: null, error: null })
  const [copied, setCopied] = useState(false)

  // Escape closes the dialog.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // Fetch the public URL; while there is none yet, retry every 3s so that
  // starting the tunnel after opening this dialog is picked up automatically.
  // Polling stops as soon as a URL is found or the dialog closes (unmount).
  useEffect(() => {
    let cancelled = false
    let timer: number | undefined

    const load = () => {
      fetchServerInfo()
        .then((info) => {
          if (cancelled) return
          setState({ loading: false, url: info.public_url, error: null })
          if (!info.public_url) timer = window.setTimeout(load, 3000)
        })
        .catch((e: unknown) => {
          if (cancelled) return
          setState({
            loading: false,
            url: null,
            error: e instanceof Error ? e.message : 'Could not reach the backend',
          })
          timer = window.setTimeout(load, 3000)
        })
    }

    load()
    return () => {
      cancelled = true
      if (timer) window.clearTimeout(timer)
    }
  }, [])

  const configLink = state.url ? buildConfigLink(state.url) : null

  const copy = async () => {
    if (!state.url) return
    try {
      await navigator.clipboard.writeText(state.url)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      /* clipboard blocked — the URL is shown for manual copy */
    }
  }

  return createPortal(
    <div
      className="server-settings-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Connect phone"
      onClick={onClose}
    >
      <div className="connect-phone" onClick={(e) => e.stopPropagation()}>
        <div className="server-settings-head">
          <h2>Connect phone</h2>
          <button
            type="button"
            className="server-settings-close"
            onClick={onClose}
            aria-label="Close"
          >
            ×
          </button>
        </div>

        {state.loading ? (
          <p className="connect-phone-muted">Finding the current public URL…</p>
        ) : configLink && state.url ? (
          <>
            <p className="connect-phone-lead">
              Scan this with the phone running the EchoSOS app. It will point the
              app at this server — no typing.
            </p>

            <div className="connect-phone-qr">
              <QRCodeSVG value={configLink} size={240} includeMargin level="M" />
            </div>

            <div className="connect-phone-url-row">
              <code className="connect-phone-url" title={state.url}>
                {state.url}
              </code>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void copy()}>
                {copied ? 'Copied ✓' : 'Copy'}
              </button>
            </div>

            <p className="connect-phone-muted connect-phone-small">
              The QR encodes <code>echosos://config?server=…</code>. If the phone
              can’t scan, open the app’s Server settings and paste the URL above.
            </p>
          </>
        ) : (
          <div className="connect-phone-instructions">
            <p className="connect-phone-lead">
              No public URL yet{state.error ? ` (${state.error})` : ''}. Start a
              tunnel with the metrics flag so the backend can report it:
            </p>
            <pre className="connect-phone-code">
cloudflared tunnel --url http://localhost:8000 \
  --metrics localhost:20241
            </pre>
            <p className="connect-phone-muted connect-phone-small">
              Or set <code>PUBLIC_URL</code> in the backend environment. This
              dialog keeps checking every few seconds and will update on its own.
            </p>
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}
