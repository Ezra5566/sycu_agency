#!/usr/bin/env node
/* Restore drill. Restores a backup into a scratch PostgreSQL database inside the
   same container, verifies row counts and document decryption, then removes the
   scratch database. The live database is never touched.

   Usage: node scripts/restore-check.js <backup-dir>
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

const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const problems = []

for (const [key, file] of Object.entries(manifest.files)) {
  const actual = sha(path.join(dir, file.name))
  if (actual !== file.sha256) problems.push(`${key} checksum differs from the manifest`)
}

const env = {}
for (const line of fs.readFileSync(path.join(root, '.env'), 'utf8').split('\n')) {
  const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
  if (match) env[match[1]] = match[2]
}
const user = env.POSTGRES_USER || 'sycu_agency'
const scratch = 'sycu_agency_restore_check'
const psql = (database, sql) => execFileSync('docker', [
  'compose', '--project-directory', root, 'exec', '-T', '-e', `PGPASSWORD=${env.POSTGRES_PASSWORD}`,
  'db', 'psql', '-U', user, '-d', database, '-tAc', sql,
], { maxBuffer: 64 * 1024 * 1024 }).toString().trim()

psql('postgres', `DROP DATABASE IF EXISTS ${scratch}`)
psql('postgres', `CREATE DATABASE ${scratch}`)

const dumpPath = path.join(dir, 'database.dump')
/* pg_restore needs a path, so the dump is copied into the container first. */
const inner = '/tmp/sycu-restore-check.dump'
execFileSync('docker', ['cp', dumpPath, `sycu-agency-db:${inner}`])
try {
  execFileSync('docker', [
    'compose', '--project-directory', root, 'exec', '-T', '-e', `PGPASSWORD=${env.POSTGRES_PASSWORD}`,
    'db', 'pg_restore', '-U', user, '-d', scratch, '--no-owner', '--no-privileges', '-1', inner,
  ], { maxBuffer: 512 * 1024 * 1024 })
} finally {
  try {
    execFileSync('docker', ['compose', '--project-directory', root, 'exec', '-T', 'db', 'rm', '-f', inner])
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

/* Extract the document archive and decrypt one file with the backed-up key. */
const extract = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'sycu-restore-'))
execFileSync('tar', ['xzf', path.join(dir, 'documents.tar.gz'), '-C', extract])
const storageKey = fs.readFileSync(path.join(dir, 'storage.key'), 'utf8').trim()
let decrypted = 0
const files = fs.readdirSync(extract).filter((name) => name.endsWith('.bin')).slice(0, 5)
for (const name of files) {
  const raw = fs.readFileSync(path.join(extract, name))
  const decipher = crypto.createDecipheriv('aes-256-gcm', Buffer.from(storageKey, 'hex'), raw.subarray(0, 12))
  decipher.setAuthTag(raw.subarray(12, 28))
  const plain = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()])
  if (!plain.length) problems.push(`${name} decrypted to an empty file`)
  else decrypted += 1
}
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
