import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { App as CapApp } from '@capacitor/app'
import { isNativeApp } from '../lib/native'
import { setServerOverride } from '../lib/config'
import {
  QUICK_ROUTE,
  isConfigDeepLink,
  isSosDeepLink,
  makeSosGate,
  parseConfigServer,
} from '../lib/quicklink'

/**
 * Native-only: handle the app's custom deep links, both on cold start
 * (App.getLaunchUrl) and while running (the appUrlOpen listener):
 *
 *   echosos://sos                  -> /speak?quick=1 (one-tap SOS countdown)
 *   echosos://config?server=<url>  -> validate + save the server address, then
 *                                     /speak?connected=<host> (or ?connecterror)
 *
 * A gate drops the SAME intent delivered twice (both paths firing for one
 * cold-start tap). On the web this is a no-op, so web/dashboard behaviour is
 * unchanged.
 */
export function useDeepLinks(): void {
  const navigate = useNavigate()

  useEffect(() => {
    if (!isNativeApp()) return

    let disposed = false
    const gate = makeSosGate()

    const handle = (url: string | null | undefined) => {
      if (disposed || !url) return

      if (isSosDeepLink(url)) {
        if (!gate(url, Date.now())) return
        navigate(QUICK_ROUTE, { replace: true })
        return
      }

      if (isConfigDeepLink(url)) {
        if (!gate(url, Date.now())) return
        const res = parseConfigServer(url)
        if (res.ok && res.url && res.host) {
          // Save as the Server address; the Speak page then calls /health and
          // shows "Connected to <host>".
          setServerOverride(res.url)
          navigate(`/speak?connected=${encodeURIComponent(res.host)}`, { replace: true })
        } else {
          navigate(
            `/speak?connecterror=${encodeURIComponent(res.reason ?? 'invalid link')}`,
            { replace: true },
          )
        }
      }
    }

    // Cold start: the URL the app was launched with (if any).
    void CapApp.getLaunchUrl()
      .then((res) => handle(res?.url))
      .catch(() => {})

    // While running: a widget tap or a scanned config link.
    const listener = CapApp.addListener('appUrlOpen', (event) => handle(event?.url))

    return () => {
      disposed = true
      void listener.then((l) => l.remove()).catch(() => {})
    }
  }, [navigate])
}
