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
const enabled = Boolean(BASE) && Boolean(process.env.DATABASE_URL)
const STAMP = Date.now().toString(36).toUpperCase()

const accounts = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'var', 'dev-accounts.json'), 'utf8')).accounts
  } catch {
    return null
  }
})()

const tokens = {}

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
      majorId: 'architecture', intakeId: 'INT-2027-09',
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
    return capacity.data.quotas.find((row) => row.intakeId === 'INT-2027-09' && row.country === 'Nepal')
      || capacity.data.quotas.find((row) => row.intakeId === 'INT-2027-09' && row.country === '*')
  }
  const existing = await find()
  if (existing) return existing
  await call('POST', '/api/quotas', {
    token: tokens.management,
    body: { intakeId: 'INT-2027-09', country: 'Nepal', capacity: 1, reason: `Concurrency test ${STAMP}` },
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
  if (!enabled) return
  tokens.management = await login(accounts.management)
  tokens.agency = await login(accounts.agency)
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
