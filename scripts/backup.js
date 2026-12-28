#!/usr/bin/env node
/* Backup of the Docker stack: PostgreSQL dump, encrypted document volume and
   the document key. A database dump alone is not a complete backup.

   Usage: node scripts/backup.js [target-dir] [--keep N]

   Environment (process.env overrides .env):
     SYCU_STACK_NAME       Compose project / container prefix (default sycu-agency)
     POSTGRES_USER, POSTGRES_DB, POSTGRES_PASSWORD
     SYCU_BACKUP_KEEP      Number of backup folders to keep (default 14, 0 = keep all)
     SYCU_STORAGE_KEY_FILE Source of the document encryption key
   Existing backup folders are never overwritten and pruning only removes old
   timestamp folders under the same backup root.
*/
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
let keep = Number(process.env.SYCU_BACKUP_KEEP || 14)
let targetArg = null
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--keep') { keep = Number(args[++i]); continue }
  if (args[i].startsWith('--')) { console.error(`Unknown option: ${args[i]}`); process.exit(1) }
  if (!targetArg) targetArg = args[i]
}
if (!Number.isInteger(keep) || keep < 0) { console.error('--keep must be a whole number'); process.exit(1) }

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
const database = setting('POSTGRES_DB', 'sycu_agency')
const password = setting('POSTGRES_PASSWORD')
if (!password) { console.error('POSTGRES_PASSWORD is required'); process.exit(1) }

const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const target = path.resolve(targetArg || path.join(root, 'backups', stamp))
if (fs.existsSync(target) && fs.readdirSync(target).length) {
  console.error(`Refusing to overwrite an existing backup directory: ${target}`)
  process.exit(1)
}
fs.mkdirSync(target, { recursive: true })
try { fs.chmodSync(target, 0o700) } catch { /* best effort */ }

const compose = ['compose', '-p', project, '--project-directory', root, 'exec', '-T', '-e', `PGPASSWORD=${password}`, 'db']
const documentsVolume = `${project}-documents`
const keySource = path.resolve(root, setting('SYCU_STORAGE_KEY_FILE', path.join('secrets', 'storage.key')))
if (!fs.existsSync(keySource)) { console.error(`Storage key is missing: ${keySource}`); process.exit(1) }

const dumpFile = path.join(target, 'database.dump')
const dump = execFileSync('docker', [...compose, 'pg_dump', '-U', user, '-d', database, '-Fc'], { maxBuffer: 1024 * 1024 * 1024 })
fs.writeFileSync(dumpFile, dump, { mode: 0o600 })

/* The documents hold AES-256-GCM files; the key is stored separately.
   With the agency-lv overlay the documents live in a host directory instead of
   the named Docker volume, so the backup must read that directory. */
const storageRoot = setting('SYCU_STORAGE_ROOT', '')
const documentsFile = path.join(target, 'documents.tar.gz')
if (storageRoot) {
  const source = path.resolve(root, storageRoot)
  if (!fs.existsSync(source)) { console.error(`Storage directory is missing: ${source}`); process.exit(1) }
  execFileSync('tar', ['czf', documentsFile, '-C', source, '.'])
} else {
  execFileSync('docker', [
    'run', '--rm', '-v', `${documentsVolume}:/data:ro`, '-v', `${target}:/out`,
    'alpine', 'tar', 'czf', '/out/documents.tar.gz', '-C', '/data', '.',
  ])
}
fs.chmodSync(documentsFile, 0o600)

const keyFile = path.join(target, 'storage.key')
fs.copyFileSync(keySource, keyFile)
fs.chmodSync(keyFile, 0o600)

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

/* Retention: only timestamp folders beside this backup that contain a manifest.
   The newest `keep` folders (including this one) stay. */
const pruned = []
if (keep > 0) {
  const parent = path.dirname(target)
  const siblings = fs.readdirSync(parent, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}/.test(entry.name))
    .map((entry) => path.join(parent, entry.name))
    .filter((dir) => dir !== target && fs.existsSync(path.join(dir, 'manifest.json')))
    .sort()
    .reverse()
  for (const dir of siblings.slice(Math.max(0, keep - 1))) {
    fs.rmSync(dir, { recursive: true, force: true })
    pruned.push(path.basename(dir))
  }
}

const manifest = {
  createdAt: new Date().toISOString(),
  stack: project,
  database,
  documentsSource: storageRoot ? { type: 'host-directory', path: storageRoot } : { type: 'docker-volume', volume: documentsVolume },
  counts,
  files: {
    database: { name: 'database.dump', bytes: fs.statSync(dumpFile).size, sha256: checksum(dumpFile) },
    documents: { name: 'documents.tar.gz', bytes: fs.statSync(documentsFile).size, sha256: checksum(documentsFile) },
    key: { name: 'storage.key', sha256: checksum(keyFile) },
  },
  retention: { keep, pruned },
  restore: 'Run node scripts/restore-check.js <this directory> to verify it.',
}
fs.writeFileSync(path.join(target, 'manifest.json'), JSON.stringify(manifest, null, 2))
console.log(JSON.stringify(manifest, null, 2))
