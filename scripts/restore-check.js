#!/usr/bin/env node
/* Restore drill. Restores a backup into a scratch PostgreSQL database inside the
   same container, verifies row counts and document decryption, then removes the
   scratch database. The live database is never touched.

   Usage: node scripts/restore-check.js <backup-dir>

   Environment (process.env overrides .env):
     SYCU_STACK_NAME, POSTGRES_USER, POSTGRES_PASSWORD
*/
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const dir = path.resolve(process.argv[2] || '')
if (!dir || !fs.existsSync(path.join(dir, 'manifest.json'))) {
  console.error('Pass a backup directory that contains manifest.json')
  process.exit(1)
}

const envFile = {}
for (const candidate of [process.env.SYCU_ENV_FILE, '.env.backup', '.env', '.env.production'].filter(Boolean)) {
  const full = path.resolve(root, candidate)
  if (!fs.existsSync(full)) continue
  try {
    for (const line of fs.readFileSync(full, 'utf8').split('\n')) {
      const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
      if (match) envFile[match[1]] = match[2]
    }
    break
  } catch { /* try the next file */ }
}
const setting = (key, fallback = '') => process.env[key] ?? envFile[key] ?? fallback
const project = setting('SYCU_STACK_NAME', 'sycu-agency')
const user = setting('POSTGRES_USER', 'sycu_agency')
const password = setting('POSTGRES_PASSWORD')
if (!password) { console.error('POSTGRES_PASSWORD is required'); process.exit(1) }
const container = `${project}-db`
const scratch = `${String(manifestDatabase()).replace(/[^a-z0-9_]/gi, '_')}_restore_check`

function manifestDatabase() {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')).database || 'sycu_agency' } catch { return 'sycu_agency' }
}

const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const problems = []

for (const [key, file] of Object.entries(manifest.files)) {
  const actual = sha(path.join(dir, file.name))
  if (actual !== file.sha256) problems.push(`${key} checksum differs from the manifest`)
}

const compose = ['compose', '-p', project, '--project-directory', root, 'exec', '-T', '-e', `PGPASSWORD=${password}`, 'db']
const psql = (database, sql) => execFileSync('docker', [
  ...compose, 'psql', '-U', user, '-d', database, '-tAc', sql,
], { maxBuffer: 64 * 1024 * 1024 }).toString().trim()

psql('postgres', `DROP DATABASE IF EXISTS ${scratch}`)
psql('postgres', `CREATE DATABASE ${scratch}`)

const dumpPath = path.join(dir, 'database.dump')
/* pg_restore needs a path, so the dump is copied into the container first. */
const inner = `/tmp/sycu-restore-check-${process.pid}.dump`
execFileSync('docker', ['cp', dumpPath, `${container}:${inner}`])
try {
  execFileSync('docker', [
    ...compose, 'pg_restore', '-U', user, '-d', scratch, '--no-owner', '--no-privileges', '-1', inner,
  ], { maxBuffer: 1024 * 1024 * 1024 })
} finally {
  try {
    execFileSync('docker', [...compose, 'rm', '-f', inner])
  } catch { /* temporary file already gone */ }
}

const counts = JSON.parse(psql(scratch, `SELECT json_build_object(
  'users', (SELECT count(*) FROM users),
  'applications', (SELECT count(*) FROM applications),
  'documents', (SELECT count(*) FROM documents),
  'audit', (SELECT count(*) FROM audit_log),
  'notices', (SELECT count(*) FROM notices),
  'exports', (SELECT count(*) FROM exports))`))
for (const [table, expected] of Object.entries(manifest.counts)) {
  if (Number(counts[table]) !== Number(expected)) problems.push(`${table}: ${counts[table]} restored, ${expected} in manifest`)
}

/* Extract the document archive and decrypt up to five files with the backed-up key. */
const extract = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'sycu-restore-'))
execFileSync('tar', ['xzf', path.join(dir, 'documents.tar.gz'), '-C', extract])
const storageKey = fs.readFileSync(path.join(dir, 'storage.key'), 'utf8').trim()
let decrypted = 0
const files = fs.readdirSync(extract).filter((name) => name.endsWith('.bin')).slice(0, 5)
const expectedDecrypt = Math.min(Number(manifest.counts?.documents || 0), 5)
for (const name of files) {
  const raw = fs.readFileSync(path.join(extract, name))
  const decipher = crypto.createDecipheriv('aes-256-gcm', Buffer.from(storageKey, 'hex'), raw.subarray(0, 12))
  decipher.setAuthTag(raw.subarray(12, 28))
  const plain = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()])
  if (!plain.length) problems.push(`${name} decrypted to an empty file`)
  else decrypted += 1
}
if (decrypted < expectedDecrypt) problems.push(`decrypted ${decrypted} of ${expectedDecrypt} expected document files`)
fs.rmSync(extract, { recursive: true, force: true })

psql('postgres', `DROP DATABASE ${scratch}`)

console.log(JSON.stringify({
  ok: problems.length === 0,
  database: manifest.database,
  restored: counts,
  documentsDecrypted: decrypted,
  problems,
}, null, 2))
process.exit(problems.length ? 2 : 0)
