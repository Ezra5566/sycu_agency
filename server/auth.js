import crypto from 'node:crypto'
import { get, run, now } from './store.js'
import { verifyPasswordAsync } from './passwords.js'

const SESSION_TTL_MS = 12 * 60 * 60 * 1000
const MAX_FAILURES = 8
const LOCK_MS = 15 * 60 * 1000

/* In-memory login throttle. It is per process on purpose: the durable lockout
   is stored on the user row, so a restart or a second API instance cannot be
   used to bypass it. */
const attempts = new Map()

export function loginThrottleKey(ip, email) {
  return `${ip || 'unknown'}|${String(email || '').trim().toLowerCase()}`
}

export function tooManyAttempts(key) {
  const entry = attempts.get(key)
  if (!entry) return false
  if (Date.now() - entry.first > LOCK_MS) {
    attempts.delete(key)
    return false
  }
  return entry.count >= MAX_FAILURES
}

function noteFailure(key) {
  const entry = attempts.get(key)
  if (!entry || Date.now() - entry.first > LOCK_MS) attempts.set(key, { count: 1, first: Date.now() })
  else entry.count += 1
}

export function clearAttempts(key) {
  attempts.delete(key)
}

export const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex')

export async function createSession(user, { ip = null, userAgent = null } = {}) {
  const token = crypto.randomBytes(32).toString('hex')
  const created = now()
  const expires = new Date(Date.now() + SESSION_TTL_MS).toISOString()
  await run(`INSERT INTO sessions (token_hash, user_id, created_at, expires_at, ip, user_agent)
    VALUES (?, ?, ?, ?, ?, ?)`,
  [hashToken(token), user.id, created, expires, ip, String(userAgent || '').slice(0, 300)])
  return { token, expiresAt: expires, expiresIn: SESSION_TTL_MS / 1000 }
}

export async function sessionUser(token) {
  if (!token) return null
  const row = await get(`SELECT s.token_hash, s.expires_at, s.revoked_at, u.*
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`, [hashToken(token)])
  if (!row) return null
  if (row.revoked_at || new Date(row.expires_at).getTime() < Date.now()) {
    await run('UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL', [now(), row.token_hash])
    return null
  }
  if (row.status !== 'ACTIVE') return null
  if (row.role === 'AGENCY') {
    const agency = await get('SELECT * FROM agencies WHERE id = ?', [row.agency_id])
    if (!agency) return null
    if (agency.status === 'SUSPENDED') return null
    if (agency.status === 'EXPIRED') return null
    return { ...row, agency }
  }
  return { ...row, agency: null }
}

export async function revokeSession(token) {
  if (!token) return
  await run('UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL', [now(), hashToken(token)])
}

export async function revokeUserSessions(userId) {
  await run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [now(), userId])
}

/* -------------------------------- login ---------------------------------- */

export async function authenticate({ email, password, ip }) {
  const key = loginThrottleKey(ip, email)
  if (tooManyAttempts(key)) {
    return { error: { code: 'rate_limited', status: 429, message: 'Too many sign-in attempts. Try again later.' } }
  }
  const user = await get('SELECT * FROM users WHERE email = ?', [String(email || '').trim()])
  const valid = user ? await verifyPasswordAsync(String(password || ''), user.password_hash) : false
  if (!valid) {
    noteFailure(key)
    if (user) {
      const failures = user.failed_attempts + 1
      const lock = failures >= MAX_FAILURES ? new Date(Date.now() + LOCK_MS).toISOString() : user.locked_until
      await run('UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?', [failures, lock, user.id])
    }
    return { error: { code: 'invalid_credentials', status: 401, message: 'Email or password is not correct.' } }
  }
  if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
    return { error: { code: 'account_locked', status: 423, message: 'This account is locked. Contact the admissions office.' } }
  }
  if (user.status !== 'ACTIVE') {
    return { error: { code: 'account_inactive', status: 403, message: 'This account is not active.' } }
  }
  if (user.role === 'AGENCY') {
    const agency = await get('SELECT * FROM agencies WHERE id = ?', [user.agency_id])
    if (!agency) return { error: { code: 'agency_missing', status: 403, message: 'This agency is not registered.' } }
    if (agency.status === 'SUSPENDED') {
      return { error: { code: 'agency_suspended', status: 403, message: 'This agency account is suspended.' } }
    }
    if (agency.status === 'EXPIRED') {
      return { error: { code: 'contract_expired', status: 403, message: 'The agency contract has expired.' } }
    }
  }
  clearAttempts(key)
  await run('UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = ? WHERE id = ?', [now(), user.id])
  return { user }
}

/* --------------------------------- MFA ----------------------------------- */

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function newTotpSecret(length = 20) {
  const bytes = crypto.randomBytes(length)
  let out = ''
  let bits = 0
  let value = 0
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31]
  return out
}

function base32Decode(input) {
  const clean = String(input).toUpperCase().replace(/[^A-Z2-7]/g, '')
  const bytes = []
  let bits = 0
  let value = 0
  for (const char of clean) {
    const index = B32.indexOf(char)
    if (index < 0) continue
    value = (value << 5) | index
    bits += 5
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  return Buffer.from(bytes)
}

export function totpCode(secret, counter = Math.floor(Date.now() / 30000)) {
  const key = base32Decode(secret)
  const buffer = Buffer.alloc(8)
  buffer.writeBigUInt64BE(BigInt(counter))
  const digest = crypto.createHmac('sha1', key).update(buffer).digest()
  const offset = digest[digest.length - 1] & 0xf
  const value = ((digest[offset] & 0x7f) << 24) | (digest[offset + 1] << 16) | (digest[offset + 2] << 8) | digest[offset + 3]
  return String(value % 1_000_000).padStart(6, '0')
}

export function verifyTotp(secret, code) {
  if (!secret || !/^\d{6}$/.test(String(code || ''))) return false
  const counter = Math.floor(Date.now() / 30000)
  for (let drift = -1; drift <= 1; drift += 1) {
    if (totpCode(secret, counter + drift) === String(code)) return true
  }
  return false
}

export const SESSION_COOKIE = 'sycu_agency_session'
export const SESSION_TTL = SESSION_TTL_MS
