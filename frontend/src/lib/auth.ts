// Authentication service and storage for EchoSOS

export interface UserProfile {
  _id: string
  name: string
  age: number
  mobile_number: string
  nationality: string
  sex: string
  alternate_number: string
  username: string
  is_verified: boolean
}

export interface AuthResponse {
  status: string
  message: string
  token: string
  user: UserProfile
}

const TOKEN_KEY = 'echosos_auth_token'
const USER_KEY = 'echosos_auth_user'

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY)
}

export function getStoredUser(): UserProfile | null {
  const data = localStorage.getItem(USER_KEY)
  if (!data) return null
  try {
    return JSON.parse(data) as UserProfile
  } catch {
    return null
  }
}

export const AUTH_CHANGE_EVENT = 'echosos-auth-change'

export function saveAuthSession(token: string, user: UserProfile): void {
  localStorage.setItem(TOKEN_KEY, token)
  localStorage.setItem(USER_KEY, JSON.stringify(user))
  window.dispatchEvent(new Event(AUTH_CHANGE_EVENT))
}

export function clearAuthSession(): void {
  localStorage.removeItem(TOKEN_KEY)
  localStorage.removeItem(USER_KEY)
  window.dispatchEvent(new Event(AUTH_CHANGE_EVENT))
}

export async function sendOtp(mobileNumber: string, purpose: 'signup' | 'forgot_password', username?: string): Promise<{ message: string }> {
  const res = await fetch('/api/auth/send-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mobile_number: mobileNumber,
      purpose,
      username: username || undefined,
    }),
  })
  const data = await res.json()
  if (!res.ok) {
    throw new Error(data.detail || 'Failed to send OTP')
  }
  return data
}

export async function registerUser(payload: {
  name: string
  age: number
  mobile_number: string
  nationality: string
  sex: string
  alternate_number: string
  username: string
  password: string
  otp: string
}): Promise<AuthResponse> {
  const res = await fetch('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const data = await res.json()
  if (!res.ok) {
    throw new Error(data.detail || 'Registration failed')
  }
  saveAuthSession(data.token, data.user)
  return data
}

export async function loginUser(username: string, password: string): Promise<AuthResponse> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  })
  const data = await res.json()
  if (!res.ok) {
    throw new Error(data.detail || 'Login failed')
  }
  saveAuthSession(data.token, data.user)
  return data
}

export async function forgotPassword(identifier: string, otp: string, newPassword: string): Promise<AuthResponse> {
  const res = await fetch('/api/auth/forgot-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier,
      otp,
      new_password: newPassword,
    }),
  })
  const data = await res.json()
  if (!res.ok) {
    throw new Error(data.detail || 'Password reset failed')
  }
  saveAuthSession(data.token, data.user)
  return data
}

export async function fetchCurrentUser(): Promise<UserProfile | null> {
  const token = getStoredToken()
  if (!token) return null
  try {
    const res = await fetch('/api/auth/me', {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!res.ok) {
      clearAuthSession()
      return null
    }
    const data = await res.json()
    saveAuthSession(token, data.user)
    return data.user
  } catch {
    return getStoredUser()
  }
}
