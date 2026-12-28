/* ------------------------------------------------------------------
   SQL access layer.

   One asynchronous API for two drivers:
     SYCU_DB_DRIVER=sqlite   (default) node:sqlite, for the legacy development stack
     SYCU_DB_DRIVER=postgres           node-postgres pool, for the Docker stack

   SQL is written once with `?` placeholders and plain SQL text. The Postgres
   driver rewrites the placeholders to $1..$n and keeps every value bound, so no
   SQL is ever built from user input.

   Transactions use AsyncLocalStorage, so queries issued inside `tx()` use the
   transaction's own connection without threading a client through every call.
------------------------------------------------------------------- */

import { AsyncLocalStorage } from 'node:async_hooks'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

export const driver = process.env.SYCU_DB_DRIVER === 'postgres' ? 'postgres' : 'sqlite'

const scope = new AsyncLocalStorage()

let sqliteHandle = null
let sqliteLoading = null
let pool = null

/* ------------------------------- postgres -------------------------------- */

function pgPool() {
  if (pool) return pool
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) {
    throw new Error('DATABASE_URL is required when SYCU_DB_DRIVER=postgres')
  }
  // Loaded lazily so the SQLite stack never needs the pg package at runtime.
  const { Pool, types } = require('pg')
  types.setTypeParser(20, (value) => Number(value)) // bigint counts
  types.setTypeParser(1082, (value) => value) // date stays YYYY-MM-DD
  types.setTypeParser(1114, (value) => new Date(`${value}Z`).toISOString())
  types.setTypeParser(1184, (value) => new Date(value).toISOString())
  pool = new Pool({
    connectionString,
    max: Number(process.env.SYCU_DB_POOL || 20),
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
    application_name: process.env.SYCU_SERVICE || 'sycu-agency-api',
    ssl: process.env.SYCU_DB_SSL === '1' ? { rejectUnauthorized: false } : undefined,
  })
  pool.on('error', (error) => {
    console.error(JSON.stringify({ at: new Date().toISOString(), level: 'error', message: 'Unexpected database pool error', error: error.message }))
  })
  return pool
}

/* --------------------------------- sqlite -------------------------------- */

async function sqlite() {
  if (sqliteHandle) return sqliteHandle
  if (!sqliteLoading) sqliteLoading = import('./db.js').then((module) => {
    sqliteHandle = module.db
    return sqliteHandle
  })
  return sqliteLoading
}

/* ----------------------------- placeholders ------------------------------ */

export function toPostgres(sql) {
  let out = ''
  let index = 0
  let quote = null
  for (let i = 0; i < sql.length; i += 1) {
    const char = sql[i]
    if (quote) {
      out += char
      if (char === quote) {
        if (sql[i + 1] === quote) {
          out += sql[i + 1]
          i += 1
        } else {
          quote = null
        }
      }
      continue
    }
    if (char === "'" || char === '"') {
      quote = char
      out += char
      continue
    }
    if (char === '?') {
      index += 1
      out += `$${index}`
      continue
    }
    out += char
  }
  return out
}

/* -------------------------------- queries -------------------------------- */

export async function all(text, params = []) {
  const client = scope.getStore()
  if (driver === 'postgres') {
    const target = client || pgPool()
    const result = await target.query(toPostgres(text), params)
    return result.rows
  }
  const handle = await sqlite()
  return handle.prepare(text).all(...params)
}

export async function get(text, params = []) {
  const client = scope.getStore()
  if (driver === 'postgres') {
    const target = client || pgPool()
    const result = await target.query(toPostgres(text), params)
    return result.rows[0]
  }
  const handle = await sqlite()
  return handle.prepare(text).get(...params)
}

export async function run(text, params = []) {
  const client = scope.getStore()
  if (driver === 'postgres') {
    const target = client || pgPool()
    const result = await target.query(toPostgres(text), params)
    return { changes: result.rowCount }
  }
  const handle = await sqlite()
  const result = handle.prepare(text).run(...params)
  return { changes: Number(result.changes || 0) }
}

export function inTransaction() {
  return Boolean(scope.getStore())
}

/* Row locking exists only in PostgreSQL; SQLite serialises writers instead. */
export const forUpdate = () => (driver === 'postgres' ? ' FOR UPDATE' : '')

/* SQLite keeps one connection, so transactions are serialised with a promise
   chain. Postgres gets a dedicated client per transaction. */
let sqliteQueue = Promise.resolve()

export async function tx(fn) {
  if (inTransaction()) return fn()

  if (driver === 'postgres') {
    const client = await pgPool().connect()
    try {
      await client.query('BEGIN')
      const result = await scope.run(client, fn)
      await client.query('COMMIT')
      return result
    } catch (error) {
      try { await client.query('ROLLBACK') } catch { /* connection already gone */ }
      throw error
    } finally {
      client.release()
    }
  }

  const handle = await sqlite()
  const previous = sqliteQueue
  let release
  sqliteQueue = new Promise((resolve) => { release = resolve })
  await previous
  try {
    handle.exec('BEGIN IMMEDIATE')
    try {
      const result = await scope.run('sqlite', fn)
      handle.exec('COMMIT')
      return result
    } catch (error) {
      try { handle.exec('ROLLBACK') } catch { /* already rolled back */ }
      throw error
    }
  } finally {
    release()
  }
}

/* ------------------------------- utilities ------------------------------- */

export async function healthy() {
  try {
    const row = await get('SELECT 1 AS ok')
    return row?.ok === 1
  } catch {
    return false
  }
}

export async function ping() {
  const started = Date.now()
  await get('SELECT 1 AS ok')
  return Date.now() - started
}

export async function poolStats() {
  if (driver !== 'postgres') return { total: 1, idle: 1, waiting: 0 }
  const target = pgPool()
  return { total: target.totalCount, idle: target.idleCount, waiting: target.waitingCount }
}

export async function close() {
  if (driver === 'postgres' && pool) {
    await pool.end()
    pool = null
    return
  }
  if (sqliteHandle) {
    try { sqliteHandle.close() } catch { /* already closed */ }
    sqliteHandle = null
  }
}

export const describe = () => (driver === 'postgres' ? 'postgresql' : 'sqlite')
