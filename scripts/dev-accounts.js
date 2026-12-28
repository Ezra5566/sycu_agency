/* Development-only account provisioning.
   Creates one account for each role in the development database, whichever
   driver is configured (SQLite or PostgreSQL).
   Refuses to run when SYCU_DEMO=0 (production mode).

   Usage: node scripts/dev-accounts.js
*/

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { get, run, now, close } from '../server/store.js'
import { ROOT } from '../server/paths.js'
import { hashPassword } from '../server/passwords.js'

if (process.env.SYCU_DEMO === '0') {
  console.error('Refusing to create development accounts because SYCU_DEMO=0.')
  process.exit(1)
}

const agency = await get('SELECT * FROM agencies WHERE id = ?', ['AGY-NORTHLINE'])
if (!agency) {
  console.error('The seeded agency AGY-NORTHLINE is missing. Start the server once to seed the database.')
  process.exit(1)
}

const randomPassword = () => `Syc-${crypto.randomBytes(8).toString('base64url')}${crypto.randomInt(10, 99)}!`

const accounts = [
  { key: 'admin', email: 'admin.dev@sycu.edu.cn', name: 'Dev Administrator', role: 'ADMIN', agencyId: null },
  { key: 'management', email: 'management.dev@sycu.edu.cn', name: 'Dev Admissions Officer', role: 'MANAGEMENT', agencyId: null },
  { key: 'agency', email: 'agency.dev@northline.edu', name: 'Dev Agency Officer', role: 'AGENCY', agencyId: agency.id },
]

const result = { created: now(), note: 'Development only. Never use these accounts in production.', accounts: {} }

for (const account of accounts) {
  const password = randomPassword()
  const existing = await get('SELECT id FROM users WHERE email = ?', [account.email])
  if (existing) {
    await run(`UPDATE users SET name = ?, role = ?, agency_id = ?, password_hash = ?, must_change_password = 0,
        status = 'ACTIVE', failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?`,
    [account.name, account.role, account.agencyId, hashPassword(password), now(), existing.id])
    result.accounts[account.key] = { ...account, id: existing.id, password, action: 'password-reset' }
  } else {
    const id = `USR-DEV-${account.key.toUpperCase()}`
    await run(`INSERT INTO users (id, email, name, role, agency_id, password_hash, must_change_password, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, 'ACTIVE', ?, ?)`,
    [id, account.email, account.name, account.role, account.agencyId, hashPassword(password), now(), now()])
    result.accounts[account.key] = { ...account, id, password, action: 'created' }
  }
}

const file = path.resolve(ROOT, process.env.SYCU_DEV_ACCOUNTS_FILE || path.join('var', 'dev-accounts.json'))
fs.mkdirSync(path.dirname(file), { recursive: true })
fs.writeFileSync(file, JSON.stringify(result, null, 2), { mode: 0o600 })

console.log(`Development accounts written to ${file}\n`)
for (const [key, value] of Object.entries(result.accounts)) {
  console.log(`${key.toUpperCase().padEnd(10)} ${value.email}  ${value.password}  (${value.action})`)
}
if (result.accounts.agency) console.log(`\nAgency scope: ${agency.name} (${agency.ref})`)
await close()
