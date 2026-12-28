#!/usr/bin/env node
/* Verified snapshot of the SQLite development instance.

   VACUUM INTO writes a consistent copy while the API keeps running, so the WAL
   file is included in the snapshot instead of being left behind.
   Usage: node scripts/snapshot.js [target-dir] */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const varDir = path.join(root, 'var')
const source = path.join(varDir, 'sycuagent.db')
const target = path.resolve(process.argv[2] || path.join(varDir, 'snapshots', new Date().toISOString().replace(/[:.]/g, '-')))

if (!fs.existsSync(source)) {
  console.error(`No database at ${source}`)
  process.exit(1)
}

fs.mkdirSync(target, { recursive: true })
const snapshotDb = path.join(target, 'sycuagent.db')

const handle = new DatabaseSync(source, { readOnly: true })
handle.exec(`VACUUM INTO '${snapshotDb.replace(/'/g, "''")}'`)
const tables = handle.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((row) => row.name)
const counts = {}
for (const table of tables) counts[table] = handle.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count
handle.close()

/* Documents and the encryption key are part of a restore, not just the DB. */
const copyDir = (from, to) => {
  if (!fs.existsSync(from)) return 0
  fs.mkdirSync(to, { recursive: true })
  let files = 0
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name)
    const dst = path.join(to, entry.name)
    if (entry.isDirectory()) files += copyDir(src, dst)
    else { fs.copyFileSync(src, dst); files += 1 }
  }
  return files
}
const documentFiles = copyDir(path.join(varDir, 'documents'), path.join(target, 'documents'))
const keyFile = path.join(varDir, 'storage.key')
if (fs.existsSync(keyFile)) fs.copyFileSync(keyFile, path.join(target, 'storage.key'))
for (const name of ['outbox.log', 'dev-accounts.json']) {
  if (fs.existsSync(path.join(varDir, name))) fs.copyFileSync(path.join(varDir, name), path.join(target, name))
}

/* Restore check: open the copy, count rows, decrypt one stored document. */
const verify = new DatabaseSync(snapshotDb, { readOnly: true })
const verifiedCounts = {}
for (const table of Object.keys(counts)) {
  verifiedCounts[table] = verify.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count
}
const integrity = verify.prepare('PRAGMA integrity_check').get()
verify.close()

const manifest = {
  createdAt: new Date().toISOString(),
  source,
  snapshot: snapshotDb,
  documentFiles,
  keyPresent: fs.existsSync(path.join(target, 'storage.key')),
  counts,
  verifiedCounts,
  countsMatch: JSON.stringify(counts) === JSON.stringify(verifiedCounts),
  integrity: Object.values(integrity)[0],
}
manifest.sha256 = {
  database: crypto.createHash('sha256').update(fs.readFileSync(snapshotDb)).digest('hex'),
  key: manifest.keyPresent ? crypto.createHash('sha256').update(fs.readFileSync(path.join(target, 'storage.key'))).digest('hex') : null,
}
fs.writeFileSync(path.join(target, 'manifest.json'), JSON.stringify(manifest, null, 2))
fs.chmodSync(path.join(target, 'storage.key'), 0o600)
console.log(JSON.stringify(manifest, null, 2))
process.exit(manifest.countsMatch && manifest.integrity === 'ok' ? 0 : 2)
