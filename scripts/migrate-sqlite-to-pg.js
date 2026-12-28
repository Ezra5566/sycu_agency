#!/usr/bin/env node
/* Repeatable SQLite -> PostgreSQL data migration.

   The source database is opened read-only and is never written.
   The target must be an empty Agency schema (migrations applied, no users),
   unless --replace is given, which truncates the Agency tables first.

   Usage:
     DATABASE_URL=postgres://... node scripts/migrate-sqlite-to-pg.js --sqlite var/snapshot.db [--replace]
*/
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { Client } = require('pg')

const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : fallback
}
const sqlitePath = flag('--sqlite', path.join('var', 'sycuagent.db'))
const replace = args.includes('--replace')
const url = process.env.DATABASE_URL

if (!url) { console.error('DATABASE_URL is required'); process.exit(1) }
if (!fs.existsSync(sqlitePath)) { console.error(`SQLite file not found: ${sqlitePath}`); process.exit(1) }

const source = new DatabaseSync(sqlitePath, { readOnly: true })
const client = new Client({ connectionString: url, application_name: 'sycu-agency-migrate-data' })

const JSON_COLUMNS = new Set(['settings.value', 'students.academic', 'notices.snapshot', 'jobs.payload'])

/* Parent tables first so foreign keys resolve. */
const TABLES = [
  'settings', 'agencies', 'users', 'intakes', 'majors', 'quotas', 'students',
  'document_requirements', 'applications', 'application_events', 'documents',
  'notices', 'audit_log', 'notifications', 'outbox', 'exports', 'counters',
]

const IDENTITY = { quotas: 'id', application_events: 'id', audit_log: 'id', notifications: 'id', outbox: 'id' }

function sqliteColumns(table) {
  return source.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name)
}

function pgColumns(table) {
  return client.query(
    `SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`,
    [table],
  ).then((result) => result.rows)
}

const EXPORT_MAPPING = {
  version: 'SYCUMAIN-STUDENT-IMPORT-2026.1',
  columns: [
    { key: 'familyName', header: 'last_name' },
    { key: 'givenName', header: 'first_name' },
    { key: 'email', header: 'email' },
    { key: 'studentId', header: 'student_id' },
  ],
  note: 'Matches POST /api/v1/students/import: student_id, first_name, last_name, email. The importer does not accept passport fields.',
}

function normalise(table, column, value, type) {
  if (value === null || value === undefined) return null
  /* The stored development mapping could never be imported: it had no
     student_id and used headers the importer rejects. */
  if (table === 'settings' && column === 'value' && value.includes('SYCUMAIN-2026.1')) {
    return JSON.stringify(EXPORT_MAPPING)
  }
  if (JSON_COLUMNS.has(`${table}.${column}`)) {
    if (typeof value !== 'string') return JSON.stringify(value)
    try { JSON.parse(value) } catch { return null }
    return value
  }
  if (type === 'timestamp with time zone' && typeof value === 'string' && !value.includes('T')) {
    return value.replace(' ', 'T') + 'Z'
  }
  return value
}

async function copyTable(table) {
  const available = new Map((await pgColumns(table)).map((row) => [row.column_name, row.data_type]))
  const columns = sqliteColumns(table).filter((column) => available.has(column))
  const rows = source.prepare(`SELECT * FROM ${table}`).all()
  if (!rows.length) return { table, rows: 0 }

  const placeholders = columns.map((_, index) => `$${index + 1}`)
  const columnList = columns.map((column) => `"${column}"`).join(', ')
  const batchSize = 200
  for (let i = 0; i < rows.length; i += batchSize) {
    const batch = rows.slice(i, i + batchSize)
    const values = []
    const tuples = batch.map((row) => {
      const tuple = columns.map((column) => {
        values.push(normalise(table, column, row[column], available.get(column)))
        return `$${values.length}`
      })
      return `(${tuple.join(', ')})`
    })
    await client.query(`INSERT INTO ${table} (${columnList}) VALUES ${tuples.join(', ')}`, values)
  }
  void placeholders
  return { table, rows: rows.length }
}

async function resetSequences() {
  for (const [table, column] of Object.entries(IDENTITY)) {
    const result = await client.query(`SELECT COALESCE(MAX(${column}), 0) AS max FROM ${table}`)
    const max = Number(result.rows[0].max)
    if (!max) continue
    await client.query(
      `SELECT setval(pg_get_serial_sequence('${table}', '${column}'), $1, true)`, [max],
    )
  }
}

/* ------------------------------- validation ------------------------------- */

function chainHash(previous, payload) {
  return crypto.createHash('sha256').update(`${previous}|${payload}`).digest('hex')
}

async function validate() {
  const problems = []
  const counts = {}
  for (const table of TABLES) {
    const local = source.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count
    const remote = (await client.query(`SELECT COUNT(*) AS count FROM ${table}`)).rows[0].count
    counts[table] = { sqlite: local, postgres: Number(remote) }
    if (Number(local) !== Number(remote)) problems.push(`${table}: ${local} rows in SQLite, ${remote} in PostgreSQL`)
  }

  const fkChecks = [
    ['users', 'agency_id', 'agencies'],
    ['applications', 'agency_id', 'agencies'],
    ['applications', 'student_id', 'students'],
    ['applications', 'major_id', 'majors'],
    ['applications', 'intake_id', 'intakes'],
    ['documents', 'application_id', 'applications'],
    ['notices', 'application_id', 'applications'],
    ['quotas', 'intake_id', 'intakes'],
  ]
  for (const [table, column, parent] of fkChecks) {
    const result = await client.query(
      `SELECT COUNT(*) AS count FROM ${table} t LEFT JOIN ${parent} p ON p.id = t.${column}
       WHERE t.${column} IS NOT NULL AND p.id IS NULL`)
    if (Number(result.rows[0].count) > 0) problems.push(`${table}.${column}: ${result.rows[0].count} orphan row(s)`)
  }

  const capacity = await client.query('SELECT COUNT(*) AS count FROM quotas WHERE reserved + consumed > capacity')
  if (Number(capacity.rows[0].count) > 0) problems.push('quota rows exceed their capacity')

  const statuses = await client.query('SELECT COUNT(*) AS count FROM applications WHERE status IS NULL')
  if (Number(statuses.rows[0].count) > 0) problems.push('applications with a null status')

  /* Audit hash chain, recomputed in id order. */
  const audit = (await client.query(
    'SELECT id, at, actor_id, actor_name, actor_role, action, entity_type, entity_id, summary, prev_hash, hash FROM audit_log ORDER BY id',
  )).rows
  let previous = 'genesis'
  let broken = null
  for (const row of audit) {
    const at = row.at instanceof Date ? row.at.toISOString() : String(row.at)
    const expected = chainHash(previous, `${at}|${row.actor_id}|${row.actor_name}|${row.actor_role}|${row.action}|${row.entity_type}|${row.entity_id}|${row.summary}`)
    if (row.prev_hash !== previous || row.hash !== expected) {
      broken = row.id
      break
    }
    previous = row.hash
  }
  if (broken) problems.push(`audit chain breaks at row ${broken}`)
  counts.auditChain = { rows: audit.length, valid: !broken }

  return { counts, problems }
}

async function documentChecks() {
  const { decrypt, checksum } = await import('../server/documents.js')
  const storageDir = process.env.SYCU_DOCUMENTS_DIR || path.join(path.dirname(sqlitePath), 'documents')
  const rows = (await client.query(`SELECT id, storage_key, sha256, mime FROM documents
    UNION ALL SELECT id, storage_key, sha256, 'application/pdf' AS mime FROM notices`)).rows
  let checked = 0
  const problems = []
  for (const row of rows) {
    const file = path.join(storageDir, row.storage_key)
    if (!fs.existsSync(file)) { problems.push(`missing file ${row.storage_key}`); continue }
    try {
      const plain = decrypt(fs.readFileSync(file))
      if (checksum(plain) !== row.sha256) problems.push(`checksum mismatch for ${row.storage_key}`)
      if (row.mime === 'application/pdf' && plain.subarray(0, 5).toString('latin1') !== '%PDF-') {
        problems.push(`not a PDF: ${row.storage_key}`)
      }
      checked += 1
    } catch (error) {
      problems.push(`cannot decrypt ${row.storage_key}: ${error.message}`)
    }
  }
  return { checked, problems }
}

/* ---------------------------------- main ---------------------------------- */

await client.connect()
const report = { source: sqlitePath, started: new Date().toISOString(), tables: [], problems: [] }

try {
  await client.query('BEGIN')

  const existing = await client.query('SELECT COUNT(*) AS count FROM users')
  if (Number(existing.rows[0].count) > 0) {
    if (!replace) throw new Error('Target database already has users. Use --replace to overwrite the Agency data.')
    await client.query(`TRUNCATE documents, notices, application_events, applications, exports,
      notifications, audit_log, outbox, jobs, sessions, password_resets, quotas, students, users,
      majors, intakes, agencies, settings, counters, document_requirements RESTART IDENTITY CASCADE`)
  }

  for (const table of TABLES) report.tables.push(await copyTable(table))
  await resetSequences()
  await client.query('COMMIT')
} catch (error) {
  await client.query('ROLLBACK')
  console.error(JSON.stringify({ ok: false, error: error.message }))
  await client.end()
  process.exit(1)
}

const validation = await validate()
const documents = await documentChecks()
report.counts = validation.counts
report.documents = documents
report.problems = [...validation.problems, ...documents.problems]
report.finished = new Date().toISOString()
report.ok = report.problems.length === 0

console.log(JSON.stringify(report, null, 2))
await client.end()
source.close()
process.exit(report.ok ? 0 : 2)
