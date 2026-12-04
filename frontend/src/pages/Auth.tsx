import React, { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  forgotPassword,
  loginUser,
  registerUser,
  sendOtp,
} from '../lib/auth'

type AuthMode = 'login' | 'signup' | 'forgot'

export function Auth() {
  const navigate = useNavigate()
  const [mode, setMode] = useState<AuthMode>('login')

  // Error & Status feedback
  const [error, setError] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  // Login fields
  const [loginUsername, setLoginUsername] = useState('')
  const [loginPassword, setLoginPassword] = useState('')

  // Signup fields
  const [name, setName] = useState('')
  const [age, setAge] = useState<number | ''>(24)
  const [sex, setSex] = useState('Male')
  const [nationality, setNationality] = useState('Indian')
  const [mobileNumber, setMobileNumber] = useState('')
  const [alternateNumber, setAlternateNumber] = useState('')
  const [signupUsername, setSignupUsername] = useState('')
  const [signupPassword, setSignupPassword] = useState('')
  const [signupOtp, setSignupOtp] = useState('')
  const [otpSent, setOtpSent] = useState(false)
  const [otpCountdown, setOtpCountdown] = useState(0)

  // Forgot Password fields
  const [forgotIdent, setForgotIdent] = useState('')
  const [forgotOtp, setForgotOtp] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [forgotOtpSent, setForgotOtpSent] = useState(false)

  // Countdown timer helper
  const startTimer = (seconds = 60) => {
    setOtpCountdown(seconds)
    const interval = setInterval(() => {
      setOtpCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(interval)
          return 0
        }
        return prev - 1
      })
    }, 1000)
  }

  // --- Handlers ---

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setSuccessMsg(null)
    if (!loginUsername.trim() || !loginPassword) {
      setError('Please enter both username and password.')
      return
    }

    try {
      setLoading(true)
      const res = await loginUser(loginUsername.trim(), loginPassword)
      setSuccessMsg(`Welcome back, ${res.user.name || res.user.username}!`)
      setTimeout(() => navigate('/speak'), 800)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Login failed')
    } finally {
      setLoading(false)
    }
  }

  const handleSendSignupOtp = async () => {
    setError(null)
    setSuccessMsg(null)
    if (!mobileNumber.trim()) {
      setError('Please provide a valid mobile number first.')
      return
    }
    try {
      setLoading(true)
      const res = await sendOtp(mobileNumber.trim(), 'signup')
      setOtpSent(true)
      setSuccessMsg(res.message || 'OTP sent successfully to your mobile number.')
      startTimer(60)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not send OTP')
    } finally {
      setLoading(false)
    }
  }

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setSuccessMsg(null)

    if (!name.trim()) return setError('Please enter your full name.')
    if (!age || age < 1 || age > 120) return setError('Please enter a valid age.')
    if (!mobileNumber.trim()) return setError('Mobile number is required.')
    if (!alternateNumber.trim()) return setError('Emergency alternate contact is required.')
    if (!signupUsername.trim()) return setError('Please choose a username.')
    if (signupPassword.length < 6) return setError('Password must be at least 6 characters.')
    if (!signupOtp.trim()) return setError('Please enter the 6-digit OTP sent to your phone.')

    try {
      setLoading(true)
      await registerUser({
        name: name.trim(),
        age: Number(age),
        mobile_number: mobileNumber.trim(),
        nationality: nationality.trim(),
        sex,
        alternate_number: alternateNumber.trim(),
        username: signupUsername.trim(),
        password: signupPassword,
        otp: signupOtp.trim(),
      })
      setSuccessMsg('Account registered and verified successfully! Logging you in...')
      setTimeout(() => navigate('/speak'), 800)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Registration failed')
    } finally {
      setLoading(false)
    }
  }

  const handleSendForgotOtp = async () => {
    setError(null)
    setSuccessMsg(null)
    if (!forgotIdent.trim()) {
      setError('Please enter your username or registered phone number.')
      return
    }
    try {
      setLoading(true)
      const res = await sendOtp(forgotIdent.trim(), 'forgot_password', forgotIdent.trim())
      setForgotOtpSent(true)
      setSuccessMsg(res.message || 'Reset code dispatched to your registered phone.')
      startTimer(60)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'User not found or OTP failed')
    } finally {
      setLoading(false)
    }
  }

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setSuccessMsg(null)
    if (!forgotOtp.trim()) return setError('Please enter the verification OTP.')
    if (newPassword.length < 6) return setError('New password must be at least 6 characters.')

    try {
      setLoading(true)
      await forgotPassword(forgotIdent.trim(), forgotOtp.trim(), newPassword)
      setSuccessMsg('Password updated successfully! Logging you in...')
      setTimeout(() => navigate('/speak'), 800)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Password reset failed')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        {/* Brand Header */}
        <header className="auth-header">
          <div className="auth-brand">
            <span className="auth-logo-dot" />
            <span className="auth-brand-name">EchoSOS</span>
          </div>
          <p className="auth-subtitle">Emergency Voice Communications Network</p>
        </header>

        {/* Tab Switcher */}
        <div className="auth-tabs">
          <button
            type="button"
            className={`auth-tab ${mode === 'login' ? 'auth-tab-active' : ''}`}
            onClick={() => {
              setMode('login')
              setError(null)
              setSuccessMsg(null)
            }}
          >
            Sign In
          </button>
          <button
            type="button"
            className={`auth-tab ${mode === 'signup' ? 'auth-tab-active' : ''}`}
            onClick={() => {
              setMode('signup')
              setError(null)
              setSuccessMsg(null)
            }}
          >
            Create Account
          </button>
        </div>

        {/* Alerts */}
        {error && <div className="auth-alert alert-error">{error}</div>}
        {successMsg && <div className="auth-alert alert-success">{successMsg}</div>}

        {/* ==================== SIGN IN ==================== */}
        {mode === 'login' && (
          <form className="auth-form" onSubmit={handleLogin}>
            <div className="form-group">
              <label htmlFor="login-username">Username</label>
              <input
                id="login-username"
                type="text"
                className="auth-input"
                placeholder="Enter username"
                value={loginUsername}
                onChange={(e) => setLoginUsername(e.target.value)}
                autoComplete="username"
                required
              />
            </div>

            <div className="form-group">
              <div className="label-row">
                <label htmlFor="login-password">Password</label>
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => {
                    setMode('forgot')
                    setError(null)
                    setSuccessMsg(null)
                  }}
                >
                  Forgot Password?
                </button>
              </div>
              <input
                id="login-password"
                type="password"
                className="auth-input"
                placeholder="Enter password"
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
            </div>

            <button type="submit" className="auth-btn" disabled={loading}>
              {loading ? 'Authenticating…' : 'Sign In'}
            </button>

            <div className="auth-footer">
              Don't have an account?{' '}
              <button
                type="button"
                className="link-btn"
                onClick={() => {
                  setMode('signup')
                  setError(null)
                  setSuccessMsg(null)
                }}
              >
                Create Account
              </button>
            </div>
          </form>
        )}

        {/* ==================== SIGN UP ==================== */}
        {mode === 'signup' && (
          <form className="auth-form" onSubmit={handleRegister}>
            <div className="form-row">
              <div className="form-group flex-2">
                <label htmlFor="reg-name">Full Name *</label>
                <input
                  id="reg-name"
                  type="text"
                  className="auth-input"
                  placeholder="e.g. Devansh Chauhan"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </div>
              <div className="form-group flex-1">
                <label htmlFor="reg-age">Age *</label>
                <input
                  id="reg-age"
                  type="number"
                  className="auth-input"
                  placeholder="Age"
                  min="1"
                  max="120"
                  value={age}
                  onChange={(e) => setAge(e.target.value === '' ? '' : Number(e.target.value))}
                  required
                />
              </div>
            </div>

            <div className="form-row">
              <div className="form-group flex-1">
                <label htmlFor="reg-sex">Sex / Gender *</label>
                <select
                  id="reg-sex"
                  className="auth-select"
                  value={sex}
                  onChange={(e) => setSex(e.target.value)}
                >
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div className="form-group flex-1">
                <label htmlFor="reg-nat">Nationality *</label>
                <input
                  id="reg-nat"
                  type="text"
                  className="auth-input"
                  placeholder="Nationality"
                  value={nationality}
                  onChange={(e) => setNationality(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="form-group">
              <label htmlFor="reg-mobile">Primary Mobile Number (OTP Verification) *</label>
              <div className="input-with-action">
                <input
                  id="reg-mobile"
                  type="tel"
                  className="auth-input"
                  placeholder="e.g. 8354053230 or +91XXXXXXXXXX"
                  value={mobileNumber}
                  onChange={(e) => setMobileNumber(e.target.value)}
                  required
                />
                <button
                  type="button"
                  className="inline-action-btn"
                  onClick={handleSendSignupOtp}
                  disabled={loading || otpCountdown > 0 || !mobileNumber.trim()}
                >
                  {otpCountdown > 0 ? `Resend in ${otpCountdown}s` : otpSent ? 'Resend OTP' : 'Send OTP'}
                </button>
              </div>
            </div>

            {otpSent && (
              <div className="form-group otp-group">
                <label htmlFor="reg-otp">6-Digit Phone Verification OTP *</label>
                <input
                  id="reg-otp"
                  type="text"
                  className="auth-input otp-input"
                  placeholder="Enter 6-digit code"
                  maxLength={6}
                  value={signupOtp}
                  onChange={(e) => setSignupOtp(e.target.value)}
                  required
                />
                <span className="field-hint">Twilio OTP sent via SMS to your phone</span>
              </div>
            )}

            <div className="form-group">
              <label htmlFor="reg-alt">Emergency Alternate Contact (In Case of Accidents) *</label>
              <input
                id="reg-alt"
                type="tel"
                className="auth-input"
                placeholder="Family / Friend phone number"
                value={alternateNumber}
                onChange={(e) => setAlternateNumber(e.target.value)}
                required
              />
              <span className="field-hint">Used by first responders if you are unconscious or injured</span>
            </div>

            <div className="form-row">
              <div className="form-group flex-1">
                <label htmlFor="reg-username">Username *</label>
                <input
                  id="reg-username"
                  type="text"
                  className="auth-input"
                  placeholder="Unique username"
                  value={signupUsername}
                  onChange={(e) => setSignupUsername(e.target.value)}
                  autoComplete="username"
                  required
                />
              </div>
              <div className="form-group flex-1">
                <label htmlFor="reg-password">Password (min 6 chars) *</label>
                <input
                  id="reg-password"
                  type="password"
                  className="auth-input"
                  placeholder="Create password"
                  value={signupPassword}
                  onChange={(e) => setSignupPassword(e.target.value)}
                  autoComplete="new-password"
                  required
                />
              </div>
            </div>

            <button type="submit" className="auth-btn" disabled={loading || !otpSent}>
              {loading ? 'Verifying & Registering…' : 'Verify Phone & Create Account'}
            </button>

            <div className="auth-footer">
              Already registered?{' '}
              <button
                type="button"
                className="link-btn"
                onClick={() => {
                  setMode('login')
                  setError(null)
                  setSuccessMsg(null)
                }}
              >
                Sign In
              </button>
            </div>
          </form>
        )}

        {/* ==================== FORGOT PASSWORD ==================== */}
        {mode === 'forgot' && (
          <form className="auth-form" onSubmit={handleResetPassword}>
            <div className="form-group">
              <label htmlFor="forgot-ident">Username or Registered Phone Number</label>
              <div className="input-with-action">
                <input
                  id="forgot-ident"
                  type="text"
                  className="auth-input"
                  placeholder="Enter username or mobile"
                  value={forgotIdent}
                  onChange={(e) => setForgotIdent(e.target.value)}
                  required
                />
                <button
                  type="button"
                  className="inline-action-btn"
                  onClick={handleSendForgotOtp}
                  disabled={loading || otpCountdown > 0 || !forgotIdent.trim()}
                >
                  {otpCountdown > 0 ? `${otpCountdown}s` : forgotOtpSent ? 'Resend' : 'Send Code'}
                </button>
              </div>
            </div>

            {forgotOtpSent && (
              <>
                <div className="form-group">
                  <label htmlFor="forgot-otp">Verification OTP</label>
                  <input
                    id="forgot-otp"
                    type="text"
                    className="auth-input otp-input"
                    placeholder="Enter 6-digit OTP"
                    maxLength={6}
                    value={forgotOtp}
                    onChange={(e) => setForgotOtp(e.target.value)}
                    required
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="new-password">New Password (min 6 chars)</label>
                  <input
                    id="new-password"
                    type="password"
                    className="auth-input"
                    placeholder="Enter new password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    required
                  />
                </div>

                <button type="submit" className="auth-btn" disabled={loading}>
                  {loading ? 'Updating Password…' : 'Reset Password & Log In'}
                </button>
              </>
            )}

            <div className="auth-footer">
              Remember your password?{' '}
              <button
                type="button"
                className="link-btn"
                onClick={() => {
                  setMode('login')
                  setError(null)
                  setSuccessMsg(null)
                }}
              >
                Back to Sign In
              </button>
            </div>
          </form>
        )}

        <div className="auth-back-link">
          <Link to="/speak">← Back to Emergency Voice</Link>
          <span className="auth-divider">•</span>
          <Link to="/">Control Room Dashboard</Link>
        </div>
      </div>
    </div>
  )
}
