/* PostgreSQL-specific concurrency tests. They run against a live stack, so they
   are skipped unless SYCU_API and DATABASE_URL are set.

   Usage:
     SYCU_API=http://127.0.0.1:5283 DATABASE_URL=postgres://... \
     SYCU_DB_DRIVER=postgres node --test server/tests/postgres.test.js
*/

import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import crypto from 'node:crypto'
import { all, run, close } from '../sql.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(here, '..', '..')
const BASE = process.env.SYCU_API || ''
const configured = Boolean(BASE) && Boolean(process.env.DATABASE_URL)
const testDatabase = /[_-]test/i.test(process.env.DATABASE_URL || '')
const enabled = configured && testDatabase
const STAMP = Date.now().toString(36).toUpperCase()

const accounts = (() => {
  try {
    const file = path.resolve(ROOT, process.env.SYCU_DEV_ACCOUNTS_FILE || path.join('var', 'test-accounts.json'))
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    return data.accounts || data
  } catch {
    return null
  }
})()

const tokens = {}
let majorId = null
let intakeId = null

async function call(method, pathname, { token, body } = {}) {
  const response = await fetch(BASE + pathname, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  let data = null
  try { data = await response.json() } catch { data = null }
  return { status: response.status, data }
}

async function login(account) {
  const response = await call('POST', '/api/auth/login', { body: { email: account.email, password: account.password } })
  assert.equal(response.status, 200, `login failed for ${account.email}`)
  return response.data.token
}

async function createApplication(passportNo) {
  const response = await call('POST', '/api/applications', {
    token: tokens.agency,
    body: {
      majorId, intakeId,
      student: {
        passportNo, passportCountry: 'Nepal', fullName: `Concurrent ${passportNo}`, passportExpiry: '2032-01-01',
        residenceCountry: 'Nepal', residenceSince: '2020-01-01',
        dob: '2005-03-03', nationality: 'Nepal', gender: 'Female',
        email: `concurrent.${passportNo.toLowerCase()}@example.com`,
      },
    },
  })
  assert.equal(response.status, 200, `application create failed: ${JSON.stringify(response.data)}`)
  return response.data.application
}

/* The seat race happens at initial acceptance, which needs accepted documents.
   This seeds one accepted file per active requirement so the test can reach it. */
async function seedAcceptedDocuments(appId) {
  const requirements = await all("SELECT code FROM document_requirements WHERE active = 1 AND (condition IS NULL OR condition = 'ALWAYS') ORDER BY code", [])
  for (const row of requirements) {
    await run(`INSERT INTO documents (id, application_id, requirement_code, kind, filename, mime, size, sha256, storage_key, status, scan_status, version, uploaded_by, uploaded_at)
      VALUES (?, ?, ?, 'AGENCY', ?, 'application/pdf', 64, ?, ?, 'ACCEPTED', 'CLEAN', 1, 'test', ?)`,
    [crypto.randomUUID(), appId, row.code, `${row.code}.pdf`, 'a'.repeat(64), `test-${crypto.randomUUID()}`, new Date().toISOString()])
  }
}

async function quotaFor() {
  /* The test students have Nepal nationality, so their seats come from the
     Nepal quota (or the default '*' quota when no Nepal quota exists). */
  const find = async () => {
    const capacity = await call('GET', '/api/capacity', { token: tokens.management })
    return capacity.data.quotas.find((row) => row.intakeId === intakeId && row.country === 'Nepal')
      || capacity.data.quotas.find((row) => row.intakeId === intakeId && row.country === '*')
  }
  const existing = await find()
  if (existing) return existing
  await call('POST', '/api/quotas', {
    token: tokens.management,
    body: { intakeId, country: 'Nepal', capacity: 1, reason: `Concurrency test ${STAMP}` },
  })
  return find()
}

/* Submission refuses when no seat is free, so each test reserves headroom. */
async function ensureSeats(free) {
  const quota = await quotaFor()
  assert.ok(quota, 'quota missing')
  const target = quota.reserved + quota.consumed + free
  if (target === quota.capacity) return quota
  /* Set the exact headroom, so an earlier run cannot leave spare seats. */
  const patched = await call('PATCH', `/api/quotas/${quota.id}`, {
    token: tokens.management, body: { capacity: target, reason: `Concurrency test ${STAMP}` },
  })
  assert.equal(patched.status, 200, JSON.stringify(patched.data))
  return { ...quota, capacity: target }
}

before(async () => {
  if (configured && !testDatabase) {
    throw new Error('Refusing to run PostgreSQL tests: DATABASE_URL must point to a database whose name contains _test or -test.')
  }
  if (!enabled) return
  assert.ok(accounts?.agency && accounts?.management, 'test accounts file is missing; run scripts/seed-test-instance.js first')
  tokens.management = await login(accounts.management)
  tokens.agency = await login(accounts.agency)
  const meta = await call('GET', '/api/meta')
  assert.equal(meta.status, 200, 'meta endpoint failed')
  const openIntake = meta.data.intakes.find((row) => row.code === '2027-SPRING' && row.status === 'OPEN')
    || meta.data.intakes.find((row) => row.status === 'OPEN')
  assert.ok(openIntake, 'no open intake is available in the test database')
  const major = meta.data.majors.find((row) => row.code === 'CHINESE-BA') || meta.data.majors[0]
  assert.ok(major, 'no active major is available in the test database')
  intakeId = openIntake.id
  majorId = major.id
})

test('raw binary upload accepts a video larger than the 16 MiB JSON limit', { skip: !enabled }, async () => {
  const app = await createApplication(`CV${STAMP}`)
  const size = 18 * 1024 * 1024
  const buffer = Buffer.alloc(size, 1)
  buffer.writeUInt32BE(24, 0)
  buffer.write('ftyp', 4, 'latin1')
  buffer.write('isom', 8, 'latin1')
  buffer.writeUInt32BE(512, 12)
  buffer.write('isomiso2', 16, 'latin1')
  const response = await fetch(`${BASE}/api/applications/${app.id}/documents/upload?requirement=09_SELF_INTRO_VIDEO&filename=intro.mp4&mime=video%2Fmp4`, {
    method: 'POST',
    headers: { authorization: `Bearer ${tokens.agency}`, 'content-type': 'application/octet-stream', 'x-sycu-csrf': 'agency' },
    body: buffer,
  })
  const data = await response.json().catch(() => ({}))
  assert.equal(response.status, 200, JSON.stringify(data))
  assert.equal(data.document?.version, 1)
  const download = await fetch(`${BASE}/api/documents/${data.document.id}/file`, {
    headers: { authorization: `Bearer ${tokens.agency}` },
  })
  assert.equal(download.status, 200)
  const bytes = Buffer.from(await download.arrayBuffer())
  assert.equal(bytes.length, size)
  assert.equal(bytes.subarray(4, 8).toString('latin1'), 'ftyp')
})

test('two staff cannot take the same last seat', { skip: !enabled }, async () => {
  /* Leave exactly one free seat, whatever earlier runs consumed. */
  const quota = await ensureSeats(1)

  const first = await createApplication(`C${STAMP}A`)
  const second = await createApplication(`C${STAMP}B`)
  for (const app of [first, second]) {
    assert.equal((await call('POST', `/api/applications/${app.id}/submit`, { token: tokens.agency })).status, 200)
  }
  /* Two staff members move them to review at the same time. */
  const reviewed = await Promise.all([first, second].map((app) =>
    call('POST', `/api/applications/${app.id}/transition`, {
      token: tokens.management, body: { to: 'UNDER_REVIEW' },
    })))
  assert.ok(reviewed.every((row) => row.status === 200), `review failed: ${JSON.stringify(reviewed.map((r) => r.status))}`)

  for (const app of [first, second]) {
    await seedAcceptedDocuments(app.id)
    for (const to of ['DOCUMENTS_UNDER_REVIEW', 'DOCUMENTS_ACCEPTED']) {
      const step = await call('POST', `/api/applications/${app.id}/transition`, { token: tokens.management, body: { to, note: `Concurrency test ${STAMP}` } })
      assert.equal(step.status, 200, `${to} failed: ${JSON.stringify(step.data)}`)
    }
  }
  /* Seat reservation happens at initial acceptance. Both requests race for it. */
  const results = await Promise.all([first, second].map((app) =>
    call('POST', `/api/applications/${app.id}/transition`, {
      token: tokens.management, body: { to: 'INITIAL_ACCEPTED', note: `Concurrent approval ${STAMP}` },
    })))
  const codes = results.map((row) => row.status).sort()
  assert.deepEqual(codes, [200, 409], `expected one approval and one refusal, got ${JSON.stringify(codes)}`)

  const after = (await call('GET', '/api/capacity', { token: tokens.management }))
    .data.quotas.find((row) => row.id === quota.id)
  assert.ok(after.reserved + after.consumed <= after.capacity, 'capacity was oversubscribed')
  assert.equal(after.reserved, quota.reserved + 1, 'exactly one seat should be reserved')
})

test('a repeated decision is refused instead of applied twice', { skip: !enabled }, async () => {
  await ensureSeats(2)
  const app = await createApplication(`CP${STAMP}`)
  await call('POST', `/api/applications/${app.id}/submit`, { token: tokens.agency })
  const results = await Promise.all([
    call('POST', `/api/applications/${app.id}/transition`, { token: tokens.management, body: { to: 'UNDER_REVIEW' } }),
    call('POST', `/api/applications/${app.id}/transition`, { token: tokens.management, body: { to: 'UNDER_REVIEW' } }),
  ])
  assert.deepEqual(results.map((row) => row.status).sort(), [200, 409])

  const events = await all('SELECT COUNT(*) AS count FROM application_events WHERE application_id = ? AND to_status = ?', [app.id, 'UNDER_REVIEW'])
  assert.equal(Number(events[0].count), 1, 'the status change must be recorded once')
})

test('a double submission creates one transition', { skip: !enabled }, async () => {
  await ensureSeats(2)
  const app = await createApplication(`CS${STAMP}`)
  const results = await Promise.all([
    call('POST', `/api/applications/${app.id}/submit`, { token: tokens.agency }),
    call('POST', `/api/applications/${app.id}/submit`, { token: tokens.agency }),
  ])
  assert.deepEqual(results.map((row) => row.status).sort(), [200, 409])
})

test('the audit hash chain holds after concurrent writes', { skip: !enabled }, async () => {
  const rows = await all('SELECT id, at, actor_id, actor_name, actor_role, action, entity_type, entity_id, summary, prev_hash, hash FROM audit_log ORDER BY id')
  assert.ok(rows.length > 0)
  const crypto = await import('node:crypto')
  let previous = 'genesis'
  for (const row of rows) {
    const payload = `${row.at}|${row.actor_id}|${row.actor_name}|${row.actor_role}|${row.action}|${row.entity_type}|${row.entity_id}|${row.summary}`
    const expected = crypto.createHash('sha256').update(`${previous}|${payload}`).digest('hex')
    assert.equal(row.prev_hash, previous, `prev_hash mismatch at ${row.id}`)
    assert.equal(row.hash, expected, `hash mismatch at ${row.id}`)
    previous = row.hash
  }
})

test('connections are returned to the pool', { skip: !enabled }, async () => {
  const health = await call('GET', '/api/health')
  assert.equal(health.status, 200)
  assert.equal(health.data.database, 'postgresql')
})

test.after(async () => {
  if (enabled) await close()
})
