/* ------------------------------------------------------------------
   Durable background work.

   Outbox: one row per message. A worker claims rows with FOR UPDATE SKIP
   LOCKED, so several workers can run at once without sending a message twice.
   Jobs:    scheduled maintenance described by a row, claimed the same way.
------------------------------------------------------------------- */

import fs from 'node:fs'
import path from 'node:path'
import { all, get, run, tx, forUpdate, driver } from './sql.js'
import { now, recordAudit, uuid } from './store.js'
import { VAR_DIR } from './paths.js'

const WORKER_ID = process.env.SYCU_WORKER_ID || `worker-${process.pid}`
const MAX_ATTEMPTS = 5
const BACKOFF_MS = 30000

/* --------------------------------- outbox --------------------------------- */

export async function runOutbox({ limit = 100 } = {}) {
  const claimed = await tx(async () => {
    const rows = await all(`SELECT id, to_email, subject, body, attempts FROM outbox
      WHERE status = 'QUEUED' AND attempts < ? AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
      ORDER BY id LIMIT ?${forUpdate()}`,
    [MAX_ATTEMPTS, now(), limit])
    if (!rows.length) return []
    for (const row of rows) {
      await run(`UPDATE outbox SET status = 'SENDING', locked_at = ?, locked_by = ?, attempts = attempts + 1
        WHERE id = ?`, [now(), WORKER_ID, row.id])
    }
    return rows
  })
  if (!claimed.length) return 0

  /* Development delivery: append to var/outbox.log. A production deployment
     swaps deliver() for the institution's SMTP or API provider. */
  const logFile = path.join(VAR_DIR, 'outbox.log')
  for (const row of claimed) {
    try {
      await deliver(row, logFile)
      await run("UPDATE outbox SET status = 'SENT', sent_at = ?, last_error = NULL WHERE id = ?", [now(), row.id])
    } catch (error) {
      const attempts = row.attempts + 1
      const failed = attempts >= MAX_ATTEMPTS
      const retryAt = new Date(Date.now() + BACKOFF_MS * attempts).toISOString()
      await run(`UPDATE outbox SET status = ?, last_error = ?, next_attempt_at = ?, locked_at = NULL
        WHERE id = ?`, [failed ? 'FAILED' : 'QUEUED', String(error.message).slice(0, 500), failed ? null : retryAt, row.id])
      console.error(JSON.stringify({ at: now(), level: 'error', message: 'Outbox delivery failed', id: row.id, error: error.message }))
    }
  }
  return claimed.length
}

async function deliver(row, logFile) {
  const provider = process.env.SYCU_EMAIL_PROVIDER || 'log'
  if (provider === 'webhook') {
    const url = process.env.SYCU_EMAIL_WEBHOOK
    if (!url) throw new Error('SYCU_EMAIL_WEBHOOK is required for the webhook email provider')
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ to: row.to_email, subject: row.subject, body: row.body }),
    })
    if (!response.ok) throw new Error(`email provider returned ${response.status}`)
    return
  }
  if (provider === 'smtp' || provider === 'smtp-nodemailer') {
    const smtpUrl = process.env.SMTP_URL
    if (!smtpUrl) throw new Error('SMTP_URL is required for the smtp email provider')
    /* Loaded on demand so the log provider needs no mail library at runtime. */
    const { default: nodemailer } = await import('nodemailer')
    const transport = nodemailer.createTransport(smtpUrl)
    try {
      await transport.sendMail({
        from: process.env.SYCU_EMAIL_FROM || 'Shenyang City University Admissions <international@sycu.edu.cn>',
        to: row.to_email,
        subject: row.subject,
        text: row.body,
      })
    } finally {
      if (typeof transport.close === 'function') transport.close()
    }
    return
  }
  if (provider !== 'log') throw new Error(`Unknown email provider: ${provider}`)
  fs.appendFileSync(logFile, `${JSON.stringify({ at: now(), to: row.to_email, subject: row.subject, body: row.body })}\n`)
}

/* ---------------------------------- jobs ---------------------------------- */

export async function enqueue(kind, payload = {}, { runAt = null } = {}) {
  const id = uuid()
  await run(`INSERT INTO jobs (id, kind, payload, status, attempts, run_at, created_at, updated_at)
    VALUES (?, ?, ?, 'QUEUED', 0, ?, ?, ?)`,
  [id, kind, JSON.stringify(payload), runAt || now(), now(), now()])
  return id
}

async function claimJob(kind) {
  return tx(async () => {
    const row = await get(`SELECT * FROM jobs WHERE kind = ? AND status = 'QUEUED' AND run_at <= ?
      ORDER BY run_at LIMIT 1${forUpdate()}`, [kind, now()])
    if (!row) return null
    const changed = await run(`UPDATE jobs SET status = 'RUNNING', attempts = attempts + 1, locked_at = ?,
      locked_by = ?, updated_at = ? WHERE id = ? AND status = 'QUEUED'`, [now(), WORKER_ID, now(), row.id])
    return changed.changes === 1 ? row : null
  })
}

async function finishJob(id, error = null) {
  if (!error) {
    await run("UPDATE jobs SET status = 'DONE', completed_at = ?, locked_at = NULL, locked_by = NULL, updated_at = ? WHERE id = ?",
      [now(), now(), id])
    return
  }
  const row = await get('SELECT attempts FROM jobs WHERE id = ?', [id])
  const failed = (row?.attempts || 0) >= MAX_ATTEMPTS
  await run('UPDATE jobs SET status = ?, last_error = ?, run_at = ?, locked_at = NULL, locked_by = NULL, updated_at = ? WHERE id = ?', [
    failed ? 'FAILED' : 'QUEUED', String(error.message).slice(0, 500),
    new Date(Date.now() + BACKOFF_MS).toISOString(), now(), id,
  ])
}

/* ------------------------------ maintenance ------------------------------- */

export async function contractSweep() {
  const today = now().slice(0, 10)
  const expired = await all(`SELECT * FROM agencies WHERE status = 'ACTIVE' AND contract_end IS NOT NULL AND contract_end < ?`, [today])
  for (const agency of expired) {
    await tx(async () => {
      await run("UPDATE agencies SET status = 'EXPIRED', updated_at = ? WHERE id = ? AND status = 'ACTIVE'", [now(), agency.id])
      await run(`UPDATE sessions SET revoked_at = ? WHERE user_id IN
        (SELECT id FROM users WHERE agency_id = ?) AND revoked_at IS NULL`, [now(), agency.id])
      await recordAudit({
        actorId: null, actorName: 'system', actorRole: 'SYSTEM', agencyId: agency.id,
        action: 'Agency contract expired', entityType: 'agency', entityId: agency.id,
        summary: `${agency.name}: contract ended ${agency.contract_end}`,
      })
      await run(`INSERT INTO notifications (audience, type, title, body, entity_type, entity_id, created_at)
        VALUES ('STAFF', 'AGENCY_STATUS', 'Agency contract expired', ?, 'agency', ?, ?)`,
      [`${agency.name} can no longer submit applications.`, agency.id, now()])
    })
  }

  const horizon = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10)
  const expiring = await all(`SELECT * FROM agencies WHERE status = 'ACTIVE' AND contract_end IS NOT NULL
    AND contract_end >= ? AND contract_end <= ?`, [today, horizon])
  const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString()
  for (const agency of expiring) {
    const exists = await get(`SELECT 1 AS seen FROM notifications WHERE type = 'CONTRACT_EXPIRING' AND entity_id = ?
      AND created_at > ?`, [agency.id, weekAgo])
    if (exists) continue
    await run(`INSERT INTO notifications (audience, type, title, body, entity_type, entity_id, created_at)
      VALUES ('STAFF', 'CONTRACT_EXPIRING', 'Agency contract expiring', ?, 'agency', ?, ?)`,
    [`${agency.name} contract ends ${agency.contract_end}.`, agency.id, now()])
  }
  await run('DELETE FROM sessions WHERE expires_at < ?', [new Date(Date.now() - 7 * 86400000).toISOString()])
  await run('DELETE FROM password_resets WHERE expires_at < ?', [new Date(Date.now() - 7 * 86400000).toISOString()])
}

export async function runMaintenance() {
  /* One pass at a time across every API process. */
  await tx(async () => {
    if (driver === 'postgres') await run('SELECT pg_advisory_xact_lock($1)', [731002])
    await contractSweep()
  })
}

/* Rows that were claimed by a worker that stopped before the delivery or job
   finished stay in SENDING/RUNNING. Put them back in the queue once they are
   older than the stale window; a new worker then handles them again. */
export async function reapStale({ outboxMs = Number(process.env.SYCU_OUTBOX_STALE_MS) || 10 * 60 * 1000 } = {}) {
  const at = now()
  /* PostgreSQL needs an explicit type inside a CASE expression that also has
     NULL, otherwise the parameter is inferred as text. SQLite has no cast. */
  const timestamp = driver === 'postgres' ? '?::timestamptz' : '?'
  const outboxCutoff = new Date(Date.now() - outboxMs).toISOString()
  const requeued = await run(`UPDATE outbox SET
      status = CASE WHEN attempts >= ? THEN 'FAILED' ELSE 'QUEUED' END,
      last_error = COALESCE(last_error, 'Worker stopped before delivery finished'),
      next_attempt_at = CASE WHEN attempts >= ? THEN NULL ELSE ${timestamp} END,
      locked_at = NULL, locked_by = NULL
    WHERE status = 'SENDING' AND (locked_at IS NULL OR locked_at < ?)`,
  [MAX_ATTEMPTS, MAX_ATTEMPTS, at, outboxCutoff])
  const jobCutoff = new Date(Date.now() - outboxMs).toISOString()
  const jobs = await run(`UPDATE jobs SET
      status = CASE WHEN attempts >= ? THEN 'FAILED' ELSE 'QUEUED' END,
      last_error = COALESCE(last_error, 'Worker stopped before job finished'),
      run_at = CASE WHEN attempts >= ? THEN run_at ELSE ${timestamp} END,
      locked_at = NULL, locked_by = NULL, updated_at = ?
    WHERE status = 'RUNNING' AND (locked_at IS NULL OR locked_at < ?)`,
  [MAX_ATTEMPTS, MAX_ATTEMPTS, at, at, jobCutoff])
  return { outbox: requeued.changes, jobs: jobs.changes }
}

/* --------------------------------- runner --------------------------------- */
export function startWorker({ log = console.log, keepAlive = false } = {}) {
  let running = false
  let lastMaintenance = 0
  const maintenanceMs = Number(process.env.SYCU_MAINTENANCE_INTERVAL_MS) || 60 * 60 * 1000

  const tick = async () => {
    if (running) return
    running = true
    try {
      await reapStale()
      const sent = await runOutbox()
      if (sent) log('info', 'Outbox delivered', { messages: sent })
      for (;;) {
        const job = await claimJob('CONTRACT_SWEEP')
        if (!job) break
        try {
          await contractSweep()
          await finishJob(job.id)
          log('info', 'Maintenance job finished', { job: job.id })
        } catch (error) {
          await finishJob(job.id, error)
          log('error', 'Maintenance job failed', { job: job.id, error: error.message })
        }
      }
      if (Date.now() - lastMaintenance >= maintenanceMs) {
        lastMaintenance = Date.now()
        try {
          await runMaintenance()
          log('info', 'Maintenance sweep finished')
        } catch (error) {
          log('error', 'Maintenance sweep failed', { error: error.message })
        }
      }
    } catch (error) {
      log('error', 'Worker pass failed', { error: error.message })
    } finally {
      running = false
    }
  }

  log('info', 'Worker started', { worker: WORKER_ID })
  void tick()
  const timer = setInterval(tick, Number(process.env.SYCU_WORKER_INTERVAL_MS) || 5000)
  /* A dedicated worker process must stay open. The in-process API timer and
     test timers do not hold the event loop open. */
  if (keepAlive) {
    process.on('SIGTERM', () => clearInterval(timer))
    process.on('SIGINT', () => clearInterval(timer))
  } else {
    timer.unref?.()
  }
  return { stop: () => clearInterval(timer), tick }
}
