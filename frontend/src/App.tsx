import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { Dashboard } from './pages/Dashboard'
import { Speak } from './pages/Speak'
import { isNativeApp } from './lib/native'
import { useDeepLinks } from './hooks/useDeepLinks'
import { Auth } from './pages/Auth'

// Inner component: lives inside the Router so it can use navigation. It wires
// the native custom deep links — the SOS widget (echosos://sos) and the
// "Connect phone" config link (echosos://config?server=...) — to the Speak
// page. On the web the hook is a no-op.
function Routed() {
  useDeepLinks()

  // In the native Android app the dashboard / control-room navigation is hidden
  // and the app opens straight on /speak. The web build is unchanged.
  const native = isNativeApp()

  return (
    <Routes>
      {native ? (
        <>
          <Route path="/speak" element={<Speak />} />
          <Route path="/login" element={<Auth />} />
          <Route path="/auth" element={<Auth />} />
          <Route path="*" element={<Navigate to="/speak" replace />} />
        </>
      ) : (
        <>
          <Route path="/" element={<Dashboard />} />
          <Route path="/speak" element={<Speak />} />
          <Route path="/login" element={<Auth />} />
          <Route path="/auth" element={<Auth />} />
        </>
      )}
    </Routes>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <Routed />
    </BrowserRouter>
  )
}
