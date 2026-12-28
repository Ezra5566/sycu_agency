#!/usr/bin/env node
/* Versioned PostgreSQL migration runner.

   Usage:
     DATABASE_URL=postgres://... node scripts/migrate.js [--status]

   Applies every *.sql file in migrations/ in name order, exactly once, and
   records it in schema_migrations. It is never called from application startup,
   so an operator chooses when a schema change happens. */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { Client } = require('pg')

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const dir = path.join(root, 'migrations')
const url = process.env.DATABASE_URL
const LOCK = 731100

if (!url) {
  console.error('DATABASE_URL is required')
  process.exit(1)
}

const files = fs.readdirSync(dir).filter((name) => name.endsWith('.sql')).sort()
const statusOnly = process.argv.includes('--status')

const client = new Client({ connectionString: url, application_name: 'sycu-agency-migrate' })
await client.connect()

await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
  version text PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`)

if (statusOnly) {
  const { rows } = await client.query('SELECT version, applied_at FROM schema_migrations ORDER BY version')
  const applied = new Set(rows.map((row) => row.version))
  for (const file of files) console.log(`${applied.has(file) ? 'applied ' : 'pending '} ${file}`)
  await client.end()
  process.exit(0)
}

await client.query('SELECT pg_advisory_lock($1)', [LOCK])
let applied = 0
try {
  const { rows } = await client.query('SELECT version FROM schema_migrations')
  const done = new Set(rows.map((row) => row.version))
  for (const file of files) {
    if (done.has(file)) continue
    const sql = fs.readFileSync(path.join(dir, file), 'utf8')
    process.stdout.write(`applying ${file} ... `)
    await client.query('BEGIN')
    try {
      await client.query(sql)
      await client.query('INSERT INTO schema_migrations (version, name) VALUES ($1, $2)', [file, file])
      await client.query('COMMIT')
      applied += 1
      console.log('ok')
    } catch (error) {
      await client.query('ROLLBACK')
      console.log('failed')
      throw error
    }
  }
} finally {
  await client.query('SELECT pg_advisory_unlock($1)', [LOCK])
  await client.end()
}

console.log(applied ? `applied ${applied} migration(s)` : 'schema is up to date')
