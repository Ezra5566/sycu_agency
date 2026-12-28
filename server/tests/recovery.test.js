/* Password recovery test in production mode (SYCU_DEMO=0, no login hints).
   Starts the real server against a temporary SQLite data directory and checks:
   demo accounts are hidden, the reset token is not returned in the API response,
   the reset email is queued with a link, and the link really changes the password.
   Run: node --test server/tests/recovery.test.js */

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(here, '..', '..')
const PORT = 5600 + Math.floor(Math.random() * 200)
const BASE = `http://127.0.0.1:${PORT}/api`
const ADMIN_EMAIL = 'recovery.admin@sycu.edu.cn'
const OLD_PASSWORD = 'OldPass!2026'
const NEW_PASSWORD = 'NewPass!2026'
const PUBLIC_URL = 'https://agency.example.edu'
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sycuagent-recovery-'))
let child = null

async function waitForServer() {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try { const response = await fetch(`${BASE}/health`); if (response.ok) return } catch { /* not ready */ }
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  throw new Error('Test server did not start')
}

async function call(pathname, { method = 'GET', body, token } = {}) {
  const headers = { accept: 'application/json', 'x-sycu-csrf': 'agency' }
  if (body !== undefined) headers['content-type'] = 'application/json'
  if (token) headers.authorization = `Bearer ${token}`
  const response = await fetch(`${BASE}${pathname}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  const payload = await response.json().catch(() => ({}))
  return { status: response.status, data: payload }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

before(async () => {
  const env = { ...process.env }
  delete env.SYCU_LOGIN_HINTS
  delete env.SYCU_DB_DRIVER
  delete env.DATABASE_URL
  child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...env,
      PORT: String(PORT), HOST: '127.0.0.1', SYCU_VAR_DIR: tempDir,
      SYCU_DEMO: '0', SYCU_ADMIN_EMAIL: ADMIN_EMAIL, SYCU_ADMIN_PASSWORD: OLD_PASSWORD,
      SYCU_PUBLIC_URL: PUBLIC_URL, SYCU_EMAIL_PROVIDER: 'log', SYCU_INLINE_WORKER: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout.on('data', () => {})
  child.stderr.on('data', () => {})
  await waitForServer()
})

after(() => {
  if (child) child.kill('SIGTERM')
  fs.rmSync(tempDir, { recursive: true, force: true })
})

test('production mode hides demo hints and sends a real reset link by email', async () => {
  const meta = await call('/meta')
  assert.equal(meta.status, 200)
  assert.equal(meta.data.demoAccounts, null, 'no demo accounts are shown in production mode')
  assert.notEqual(meta.data.demoAccounts, undefined)

  const forgot = await call('/auth/forgot-password', { method: 'POST', body: { email: ADMIN_EMAIL } })
  assert.equal(forgot.status, 200)
  assert.equal(forgot.data.resetToken, undefined, 'the reset token is not exposed in the API response')

  /* The inline worker writes the log-provider message to var/outbox.log. */
  const logFile = path.join(tempDir, 'outbox.log')
  let token = null
  for (let i = 0; i < 80 && !token; i += 1) {
    if (fs.existsSync(logFile)) {
      const text = fs.readFileSync(logFile, 'utf8')
      const match = text.match(new RegExp(`${PUBLIC_URL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/\\?resetToken=([a-f0-9]{64})`))
      if (match) token = match[1]
    }
    if (!token) await sleep(150)
  }
  assert.ok(token, 'queued email contains the reset link with a token')

  const reset = await call('/auth/reset-password', { method: 'POST', body: { token, password: NEW_PASSWORD } })
  assert.equal(reset.status, 200, JSON.stringify(reset.data))

  const signedIn = await call('/auth/login', { method: 'POST', body: { email: ADMIN_EMAIL, password: NEW_PASSWORD } })
  assert.equal(signedIn.status, 200, JSON.stringify(signedIn.data))
  assert.ok(signedIn.data.token)

  const oldLogin = await call('/auth/login', { method: 'POST', body: { email: ADMIN_EMAIL, password: OLD_PASSWORD } })
  assert.equal(oldLogin.status, 401)

  const reused = await call('/auth/reset-password', { method: 'POST', body: { token, password: 'Another!2026' } })
  assert.equal(reused.status, 400)
  assert.equal(reused.data.error?.code, 'invalid_reset')
})
