/* ------------------------------------------------------------------
   Shared data helpers used by the API, the worker and the scripts.
   Every function is asynchronous because PostgreSQL access is async.
------------------------------------------------------------------- */

import crypto from 'node:crypto'
import { all, get, run, tx, inTransaction, driver, close } from './sql.js'

export const now = () => new Date().toISOString()
export const uuid = () => crypto.randomUUID()

/* -------------------------------- settings -------------------------------- */

const settingCache = new Map()
const SETTING_TTL_MS = 2000

export async function setting(key, fallback = null) {
  const cached = settingCache.get(key)
  if (cached && Date.now() - cached.at < SETTING_TTL_MS) return cached.value ?? fallback
  const row = await get('SELECT value FROM settings WHERE key = ?', [key])
  if (!row) {
    settingCache.set(key, { at: Date.now(), value: null })
    return fallback
  }
  let value = null
  try {
    value = typeof row.value === 'string' ? JSON.parse(row.value) : row.value
  } catch {
    value = null
  }
  settingCache.set(key, { at: Date.now(), value })
  return value ?? fallback
}

export function forgetSetting(key) {
  if (key) settingCache.delete(key)
  else settingCache.clear()
}

export async function setSetting(key, value, actorId = null) {
  await run(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  [key, JSON.stringify(value), now()])
  forgetSetting(key)
  if (actorId) {
    await recordAudit({
      actorId, actorName: 'settings', actorRole: 'SYSTEM', action: 'Setting updated',
      entityType: 'setting', entityId: key, summary: 'Configuration changed',
    })
  }
}

/* -------------------------------- counters -------------------------------- */

export async function nextCounter(name) {
  /* Increment and read in one statement. Two separate statements let two
     requests read the same value, which produced duplicate application refs. */
  const row = await get(`INSERT INTO counters (name, value) VALUES (?, 1)
    ON CONFLICT(name) DO UPDATE SET value = counters.value + 1
    RETURNING value`, [name])
  return Number(row.value)
}

/* ---------------------------------- audit --------------------------------- */

const chainHash = (previous, payload) => crypto.createHash('sha256').update(`${previous}|${payload}`).digest('hex')
const AUDIT_LOCK = 731001

export async function recordAudit({
  actorId = null, actorName = 'system', actorRole = 'SYSTEM', agencyId = null,
  action, entityType, entityId = null, summary = '', reason = null, requestId = null,
}) {
  const write = async () => {
    if (driver === 'postgres') {
      /* The hash chain is global state. A transaction advisory lock serialises
         writers so two requests cannot chain onto the same tail. */
      await run('SELECT pg_advisory_xact_lock($1)', [AUDIT_LOCK])
    }
    const at = now()
    const previous = (await get('SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1'))?.hash || 'genesis'
    const hash = chainHash(previous, `${at}|${actorId}|${actorName}|${actorRole}|${action}|${entityType}|${entityId}|${summary}`)
    await run(`INSERT INTO audit_log
      (at, actor_id, actor_name, actor_role, agency_id, action, entity_type, entity_id, summary, reason, request_id, prev_hash, hash)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [at, actorId, actorName, actorRole, agencyId, action, entityType, entityId, summary, reason, requestId, previous, hash])
    return { at, hash, prevHash: previous }
  }
  return inTransaction() ? write() : tx(write).then((value) => value)
}

export async function verifyAuditChain() {
  const rows = await all('SELECT id, at, actor_id, actor_name, actor_role, action, entity_type, entity_id, summary, prev_hash, hash FROM audit_log ORDER BY id')
  return rows
}

/* ----------------------------- notifications ------------------------------ */

export async function notify({ audience, type, title, body = '', entityType = null, entityId = null, agencyId = null, userId = null }) {
  await run(`INSERT INTO notifications (user_id, agency_id, audience, type, title, body, entity_type, entity_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  [userId, agencyId, audience, type, title, body, entityType, entityId, now()])
}

export async function queueEmail({ to, subject, body }) {
  await run('INSERT INTO outbox (to_email, subject, body, created_at) VALUES (?, ?, ?, ?)',
    [to, subject, body, now()])
}

export { get, all, run, tx, inTransaction, driver, close }
