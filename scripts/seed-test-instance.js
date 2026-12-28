#!/usr/bin/env node
/* Seed an ISOLATED test PostgreSQL database only.

   The database name must contain _test or -test (for example sycu_agency_test).
   It creates synthetic test accounts and a synthetic payment account. Never run
   this against the operational database.

   Usage:
     DATABASE_URL=postgres://.../sycu_agency_test SYCU_DB_DRIVER=postgres \
     node scripts/seed-test-instance.js
*/
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import * as sql from '../server/sql.js'
import { seedBrochure, INTAKE_CODE, PAYMENT_ACCOUNT } from '../server/brochure.js'
import { hashPassword } from '../server/passwords.js'
import { now } from '../server/store.js'
import { ROOT } from '../server/paths.js'

const url = process.env.DATABASE_URL || ''
let dbName = ''
try { dbName = decodeURIComponent(new URL(url).pathname.replace(/^\//, '')) } catch { dbName = '' }
if (!url || !/[_-]test/i.test(dbName)) {
  console.error('Refusing to seed: DATABASE_URL must point to an isolated test database whose name contains _test or -test.')
  console.error(`Detected database name: ${dbName || '(none)'}`)
  process.exit(2)
}

const at = now()
await seedBrochure(sql)

/* Test document rules: accept files without an external malware scanner. */
const documentRules = { allowedMime: ['application/pdf', 'image/jpeg', 'image/png', 'video/mp4'], maxBytes: 16 * 1024 * 1024, requireScan: false }
await sql.run(`INSERT INTO settings (key, value, updated_at) VALUES ('documents', ?, ?)
  ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, [JSON.stringify(documentRules), at])

/* Open the brochure intake for the test window (future close date). */
const opens = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)
const closes = new Date(Date.now() + 180 * 86400000).toISOString().slice(0, 10)
const intake = await sql.get('SELECT * FROM intakes WHERE code = ?', [INTAKE_CODE])
if (!intake) {
  console.error(`Brochure intake ${INTAKE_CODE} is missing.`)
  await sql.close()
  process.exit(1)
}
await sql.run("UPDATE intakes SET status = 'OPEN', opens_on = ?, closes_on = ? WHERE id = ?", [opens, closes, intake.id])

/* Synthetic payment account for test payments. */
const syntheticAccount = {
  ...PAYMENT_ACCOUNT,
  configured: true,
  beneficiary: 'Shenyang City University',
  bankName: 'Test Bank',
  branch: 'Test Branch',
  accountNumber: 'TEST-ACCOUNT-0001',
  swift: 'TESTCNBJ',
  paymentReference: 'Student reference',
  financeContact: 'finance@example.test',
  extraInstructions: 'Synthetic account for automated tests only.',
  currencies: ['CNY'],
}
await sql.run(`INSERT INTO settings (key, value, updated_at) VALUES ('paymentAccount', ?, ?)
  ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, [JSON.stringify(syntheticAccount), at])

/* Test quotas: enough room for repeated integration runs. */
for (const country of ['Kazakhstan', 'Nepal']) {
  const existing = await sql.get('SELECT id FROM quotas WHERE intake_id = ? AND country = ?', [intake.id, country])
  if (!existing) {
    await sql.run('INSERT INTO quotas (intake_id, country, capacity, reason, updated_by, updated_at) VALUES (?, ?, ?, ?, NULL, ?)',
      [intake.id, country, 200, 'Isolated test seed', at])
  }
}

const agencyId = 'AGY-NORTHLINE'
let agency = await sql.get('SELECT * FROM agencies WHERE id = ?', [agencyId])
if (!agency) {
  await sql.run(`INSERT INTO agencies (id, ref, name, legal_name, country, city, address, phone, website, licence,
      contact_name, contact_email, contact_phone, contract_start, contract_end, status, created_at, updated_at)
    VALUES (?, 'SYCU-AG-TEST', 'Northline Test Agency', 'Northline Test Ltd', 'Kazakhstan', 'Almaty', '1 Test Street',
      '+7 700 000 0000', 'https://test.example', 'TEST-LICENCE', 'Test Contact', 'contact@example.test', '+7 700 000 0001',
      ?, ?, 'ACTIVE', ?, ?)`, [agencyId, opens, closes, at, at])
}

const randomPassword = () => `Syc-${crypto.randomBytes(8).toString('base64url')}${crypto.randomInt(10, 99)}!`
const accounts = [
  { key: 'admin', email: 'admin.test@sycu.edu.cn', name: 'Test Administrator', role: 'ADMIN', agencyId: null },
  { key: 'management', email: 'management.test@sycu.edu.cn', name: 'Test Admissions Officer', role: 'MANAGEMENT', agencyId: null },
  { key: 'agency', email: 'agency.test@northline.edu', name: 'Test Agency Officer', role: 'AGENCY', agencyId },
]
const result = { created: at, note: 'Synthetic test accounts for an isolated test database only.', accounts: {} }
for (const account of accounts) {
  const password = randomPassword()
  const existing = await sql.get('SELECT id FROM users WHERE email = ?', [account.email])
  if (existing) {
    await sql.run(`UPDATE users SET name = ?, role = ?, agency_id = ?, password_hash = ?, must_change_password = 0,
        status = 'ACTIVE', failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?`,
    [account.name, account.role, account.agencyId, hashPassword(password), at, existing.id])
    result.accounts[account.key] = { ...account, id: existing.id, password, action: 'password-reset' }
  } else {
    const id = `USR-TEST-${account.key.toUpperCase()}`
    await sql.run(`INSERT INTO users (id, email, name, role, agency_id, password_hash, must_change_password, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, 'ACTIVE', ?, ?)`,
    [id, account.email, account.name, account.role, account.agencyId, hashPassword(password), at, at])
    result.accounts[account.key] = { ...account, id, password, action: 'created' }
  }
}

const file = path.resolve(ROOT, process.env.SYCU_DEV_ACCOUNTS_FILE || path.join('var', 'test-accounts.json'))
fs.mkdirSync(path.dirname(file), { recursive: true })
fs.writeFileSync(file, JSON.stringify(result, null, 2), { mode: 0o600 })
console.log(JSON.stringify({ ok: true, database: dbName, accountsFile: path.relative(ROOT, file), accounts: Object.fromEntries(Object.entries(result.accounts).map(([key, value]) => [key, { email: value.email, action: value.action }])) }, null, 2))
await sql.close()
