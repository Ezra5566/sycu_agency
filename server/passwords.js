import crypto from 'node:crypto'

const KEY_LENGTH = 64
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex')
  const derived = crypto.scryptSync(password, salt, KEY_LENGTH, SCRYPT).toString('hex')
  return `scrypt$${salt}$${derived}`
}

/* Asynchronous verification keeps the event loop free while scrypt runs.
   Login bursts are the main place where the synchronous version would block. */
export function verifyPasswordAsync(password, stored) {
  return new Promise((resolve) => {
    try {
      const [scheme, salt, expected] = String(stored || '').split('$')
      if (scheme !== 'scrypt' || !salt || !expected) return resolve(false)
      crypto.scrypt(password, salt, KEY_LENGTH, SCRYPT, (error, derived) => {
        if (error) return resolve(false)
        const target = Buffer.from(expected, 'hex')
        resolve(target.length === derived.length && crypto.timingSafeEqual(target, derived))
      })
    } catch {
      resolve(false)
    }
  })
}

export function verifyPassword(password, stored) {
  try {
    const [scheme, salt, expected] = String(stored || '').split('$')
    if (scheme !== 'scrypt' || !salt || !expected) return false
    const derived = crypto.scryptSync(password, salt, KEY_LENGTH, SCRYPT)
    const target = Buffer.from(expected, 'hex')
    return target.length === derived.length && crypto.timingSafeEqual(target, derived)
  } catch {
    return false
  }
}

export function passwordProblem(password) {
  const value = String(password || '')
  if (value.length < 10) return 'Use at least 10 characters.'
  if (!/[A-Za-z]/.test(value) || !/[0-9]/.test(value)) return 'Use letters and numbers.'
  if (/^(password|1234567890|qwertyuiop)/i.test(value)) return 'Choose a less common password.'
  return null
}
