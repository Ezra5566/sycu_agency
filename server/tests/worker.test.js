/* Worker and maintenance tests against a temporary SQLite data directory.
   Covers contract expiry scheduling, reminder deduplication, outbox delivery
   through the webhook provider, and reaping rows left by a stopped worker.
   Run: node --test server/tests/worker.test.js */

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sycuagent-worker-'))
const webhookHits = []
const hook = http.createServer((req, res) => {
  const chunks = []
  req.on('data', (chunk) => chunks.push(chunk))
  req.on('end', () => {
    try { webhookHits.push(JSON.parse(Buffer.concat(chunks).toString('utf8'))) } catch { webhookHits.push(null) }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end('{"ok":true}')
  })
})

let sql
let store
let jobs
let port

before(async () => {
  await new Promise((resolve) => hook.listen(0, '127.0.0.1', resolve))
  port = hook.address().port
  process.env.SYCU_VAR_DIR = tempDir
  process.env.SYCU_DEMO = '1'
  process.env.SYCU_EMAIL_PROVIDER = 'webhook'
  process.env.SYCU_EMAIL_WEBHOOK = `http://127.0.0.1:${port}/hook`
  process.env.SYCU_MAINTENANCE_INTERVAL_MS = '60000'
  sql = await import('../sql.js')
  store = await import('../store.js')
  jobs = await import('../jobs.js')
})

after(async () => {
  try { await sql?.close() } catch { /* closed */ }
  await new Promise((resolve) => hook.close(resolve))
  fs.rmSync(tempDir, { recursive: true, force: true })
})

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

test('worker sweeps expired agency contracts and notifies once', async () => {
  const at = store.now()
  await sql.run(`INSERT INTO agencies (id, ref, name, country, contact_email, contract_start, contract_end, status, created_at, updated_at)
    VALUES ('AGY-EXPIRED', 'SYCU-AG-EXP', 'Expired Test Agency', 'Kazakhstan', 'expired@example.test', '2020-01-01', '2020-12-31', 'ACTIVE', ?, ?)`, [at, at])
  await sql.run(`INSERT INTO users (id, email, name, role, agency_id, password_hash, must_change_password, status, created_at, updated_at)
    VALUES ('USR-EXP', 'expired.user@example.test', 'Expired Officer', 'AGENCY', 'AGY-EXPIRED', 'x', 0, 'ACTIVE', ?, ?)`, [at, at])
  await sql.run(`INSERT INTO sessions (token_hash, user_id, created_at, expires_at, revoked_at, ip, user_agent)
    VALUES ('token-expired', 'USR-EXP', ?, ?, NULL, '127.0.0.1', 'test')`, [at, new Date(Date.now() + 86400000).toISOString()])

  const worker = jobs.startWorker({ log: () => {} })
  try {
    for (let i = 0; i < 80; i += 1) {
      const agency = await sql.get("SELECT status FROM agencies WHERE id = 'AGY-EXPIRED'")
      if (agency?.status === 'EXPIRED') break
      await sleep(25)
    }
  } finally {
    worker.stop()
  }

  const agency = await sql.get("SELECT status FROM agencies WHERE id = 'AGY-EXPIRED'")
  assert.equal(agency.status, 'EXPIRED')
  const session = await sql.get("SELECT revoked_at FROM sessions WHERE token_hash = 'token-expired'")
  assert.ok(session.revoked_at, 'agency sessions are revoked')
  const notices = await sql.all("SELECT * FROM notifications WHERE type = 'AGENCY_STATUS' AND entity_id = 'AGY-EXPIRED'")
  assert.equal(notices.length, 1)

  /* A second sweep must not create a duplicate notification. */
  await jobs.runMaintenance()
  const again = await sql.all("SELECT * FROM notifications WHERE type = 'AGENCY_STATUS' AND entity_id = 'AGY-EXPIRED'")
  assert.equal(again.length, 1)
})

test('outbox delivers once through the webhook and stale SENDING rows are reaped', async () => {
  const at = store.now()
  const old = new Date(Date.now() - 3600000).toISOString()
  await sql.run(`INSERT INTO outbox (to_email, subject, body, status, attempts, locked_at, locked_by, created_at)
    VALUES ('stale@example.test', 'Stale message', 'body', 'SENDING', 1, ?, 'dead-worker', ?)`, [old, at])
  await sql.run(`INSERT INTO jobs (id, kind, payload, status, attempts, run_at, locked_at, locked_by, created_at, updated_at)
    VALUES ('job-stale', 'CONTRACT_SWEEP', '{}', 'RUNNING', 1, ?, ?, 'dead-worker', ?, ?)`, [at, old, at, at])

  const reaped = await jobs.reapStale({ outboxMs: 60000 })
  assert.ok(reaped.outbox >= 1)
  assert.ok(reaped.jobs >= 1)
  assert.equal((await sql.get("SELECT status FROM outbox WHERE to_email = 'stale@example.test'")).status, 'QUEUED')
  assert.equal((await sql.get("SELECT status FROM jobs WHERE id = 'job-stale'")).status, 'QUEUED')
  await sql.run("UPDATE jobs SET status = 'DONE' WHERE id = 'job-stale'")

  await store.queueEmail({ to: 'fresh@example.test', subject: 'Fresh message', body: 'hello' })
  const beforeCount = webhookHits.length
  const sent = await jobs.runOutbox()
  assert.ok(sent >= 2)
  await sleep(50)
  assert.equal(webhookHits.length - beforeCount, 2)
  assert.deepEqual(new Set(webhookHits.slice(beforeCount).map((hit) => hit.to)), new Set(['stale@example.test', 'fresh@example.test']))

  const states = await sql.all("SELECT status FROM outbox WHERE to_email IN ('stale@example.test', 'fresh@example.test')")
  assert.ok(states.every((row) => row.status === 'SENT'))

  /* Running the outbox pass again sends nothing twice. */
  assert.equal(await jobs.runOutbox(), 0)
  await sleep(30)
  assert.equal(webhookHits.length - beforeCount, 2)
})
