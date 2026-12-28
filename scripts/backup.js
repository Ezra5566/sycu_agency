#!/usr/bin/env node
/* Backup of the Docker stack: PostgreSQL dump, encrypted document volume and
   the document key. A database dump alone is not a complete backup.

   Usage: node scripts/backup.js [target-dir]
*/
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const target = path.resolve(process.argv[2] || path.join(root, 'backups', new Date().toISOString().replace(/[:.]/g, '-')))
fs.mkdirSync(target, { recursive: true })

function env() {
  const text = fs.readFileSync(path.join(root, '.env'), 'utf8')
  const values = {}
  for (const line of text.split('\n')) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
    if (match) values[match[1]] = match[2]
  }
  return values
}

const config = env()
const user = config.POSTGRES_USER || 'sycu_agency'
const database = config.POSTGRES_DB || 'sycu_agency'
const compose = ['compose', '--project-directory', root, 'exec', '-T', '-e', `PGPASSWORD=${config.POSTGRES_PASSWORD}`, 'db']

const dumpFile = path.join(target, 'database.dump')
const dump = execFileSync('docker', [...compose, 'pg_dump', '-U', user, '-d', database, '-Fc'], { maxBuffer: 512 * 1024 * 1024 })
fs.writeFileSync(dumpFile, dump)

/* The document volume holds AES-256-GCM files; the key is stored separately. */
const documentsFile = path.join(target, 'documents.tar.gz')
execFileSync('docker', [
  'run', '--rm', '-v', 'sycu-agency-documents:/data:ro', '-v', `${target}:/out`,
  'alpine', 'tar', 'czf', '/out/documents.tar.gz', '-C', '/data', '.',
])

const keyFile = path.join(target, 'storage.key')
fs.copyFileSync(path.join(root, 'secrets', 'storage.key'), keyFile)
fs.chmodSync(keyFile, 0o600)
fs.chmodSync(dumpFile, 0o600)

const checksum = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const counts = JSON.parse(execFileSync('docker', [
  ...compose, 'psql', '-U', user, '-d', database, '-tAc',
  `SELECT json_build_object(
     'users', (SELECT count(*) FROM users),
     'applications', (SELECT count(*) FROM applications),
     'documents', (SELECT count(*) FROM documents),
     'audit', (SELECT count(*) FROM audit_log),
     'notices', (SELECT count(*) FROM notices),
     'exports', (SELECT count(*) FROM exports))`,
]).toString().trim())

const manifest = {
  createdAt: new Date().toISOString(),
  database,
  counts,
  files: {
    database: { name: 'database.dump', bytes: fs.statSync(dumpFile).size, sha256: checksum(dumpFile) },
    documents: { name: 'documents.tar.gz', bytes: fs.statSync(documentsFile).size, sha256: checksum(documentsFile) },
    key: { name: 'storage.key', sha256: checksum(keyFile) },
  },
  restore: 'Run node scripts/restore-check.js <this directory> to verify it.',
}
fs.writeFileSync(path.join(target, 'manifest.json'), JSON.stringify(manifest, null, 2))
console.log(JSON.stringify(manifest, null, 2))
