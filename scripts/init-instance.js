#!/usr/bin/env node
/* Prepare a clean first-use PostgreSQL instance.

   - Runs only against PostgreSQL (DATABASE_URL is required).
   - Refuses to touch an instance that already has business records
     (agencies, applications or students), unless SYCU_INIT_ALLOW_NONEMPTY=1.
   - Seeds the approved brochure reference data and the base settings.
   - Creates one initial ADMIN account with must_change_password = 1.
   - Safe to run again on the same clean instance.

   Usage:
     DATABASE_URL=postgres://... SYCU_DB_DRIVER=postgres \
     SYCU_INIT_ADMIN_EMAIL=admin@example.edu SYCU_INIT_ADMIN_PASSWORD=... \
     node scripts/init-instance.js
*/
import crypto from 'node:crypto'
import * as sql from '../server/sql.js'
import { seedBrochure, FEES, PAYMENT_ACCOUNT, DOCUMENT_RULES, WORKFLOW_RULES, COUNTRY_POLICY, ELIGIBILITY } from '../server/brochure.js'
import { hashPassword, passwordProblem } from '../server/passwords.js'
import { now, uuid, recordAudit } from '../server/store.js'

const allowed = process.env.SYCU_INIT_ALLOW_NONEMPTY === '1'
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is required. Use a separate clean database for first use.')
  process.exit(1)
}

const count = async (table) => Number((await sql.get(`SELECT COUNT(*) AS count FROM ${table}`, [])).count)
const business = {
  agencies: await count('agencies'),
  applications: await count('applications'),
  students: await count('students'),
}
if (!allowed && (business.agencies || business.applications || business.students)) {
  console.error('Refusing to initialise: this database already contains business records.')
  console.error(JSON.stringify(business))
  console.error('Use a separate empty database. Set SYCU_INIT_ALLOW_NONEMPTY=1 only when you intentionally add missing reference data.')
  await sql.close()
  process.exit(2)
}

const at = now()
const putSetting = async (key, value) => {
  const existing = await sql.get('SELECT key FROM settings WHERE key = ?', [key])
  if (existing) return false
  await sql.run('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)', [key, JSON.stringify(value), at])
  return true
}

const institution = {
  nameEn: 'Shenyang City University',
  nameZh: '沈阳城市学院',
  addressEn: 'No. 2, Wenhua Road, Hunnan District, Shenyang, Liaoning, China',
  addressZh: '中国辽宁省沈阳市浑南区文化路2号',
  website: 'https://www.shenyangcu.edu.cn',
  admissionsEmail: process.env.SYCU_INSTITUTION_EMAIL || 'international@sycu.edu.cn',
  admissionsPhone: process.env.SYCU_INSTITUTION_PHONE || '+86 24 8959 7666',
  publicUrl: String(process.env.SYCU_PUBLIC_URL || '').replace(/\/+$/, ''),
}

/* Approved release defaults. Admission settings come from server/brochure.js. */
const baseSettings = {
  institution,
  eligibility: ELIGIBILITY,
  countryPolicy: COUNTRY_POLICY,
  fees: FEES,
  paymentAccount: { ...PAYMENT_ACCOUNT, configured: false },
  workflow: WORKFLOW_RULES,
  documentRules: DOCUMENT_RULES,
  scholarship: { policy: '', deadline: '' },
  documents: { allowedMime: ['application/pdf', 'image/jpeg', 'image/png', 'video/mp4'], maxBytes: 16 * 1024 * 1024, requireScan: false },
  exportMapping: {
    version: 'SYCUMAIN-STUDENT-IMPORT-2026.1',
    columns: [
      { key: 'familyName', header: 'last_name' },
      { key: 'givenName', header: 'first_name' },
      { key: 'email', header: 'email' },
      { key: 'studentId', header: 'student_id' },
    ],
    note: 'Matches POST /api/v1/students/import: student_id, first_name, last_name, email. The importer does not accept passport fields.',
  },
  studentNumber: {
    enabled: true,
    pattern: 'SYCU-{year}-{seq:6}',
    scope: 'intake',
    note: 'Proposal: assign at export time, once per student, never reused. Confirm the format with the registrar before the first production import.',
  },
  notifications: { from: institution.admissionsEmail, provider: 'outbox' },
  payments: { bankDetailsApproved: false, note: 'The verified institutional payment account must be entered by an administrator.' },
}

const createdSettings = []
for (const [key, value] of Object.entries(baseSettings)) {
  if (await putSetting(key, value)) createdSettings.push(key)
}

/* Broker and document requirements are inserted only when they are missing. */
const brochure = await seedBrochure(sql)

/* One active administrator is enough to start. Existing administrators are
   never changed. */
const admins = await sql.all("SELECT id, email FROM users WHERE role = 'ADMIN' ORDER BY created_at", [])
let adminCreated = null
if (!admins.length) {
  const email = String(process.env.SYCU_INIT_ADMIN_EMAIL || '').trim().toLowerCase()
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    console.error('SYCU_INIT_ADMIN_EMAIL is required when no administrator exists.')
    await sql.close()
    process.exit(1)
  }
  let password = String(process.env.SYCU_INIT_ADMIN_PASSWORD || '')
  const generated = !password
  if (generated) {
    password = `Syc-${crypto.randomBytes(9).toString('base64url')}-${crypto.randomInt(1000, 9999)}!`
  } else {
    const problem = passwordProblem(password)
    if (problem) {
      console.error(`SYCU_INIT_ADMIN_PASSWORD is not acceptable: ${problem}`)
      await sql.close()
      process.exit(1)
    }
  }
  const id = uuid()
  await sql.run(`INSERT INTO users (id, email, name, role, agency_id, password_hash, must_change_password, status, created_at, updated_at)
    VALUES (?, ?, ?, 'ADMIN', NULL, ?, 1, 'ACTIVE', ?, ?)`,
  [id, email, String(process.env.SYCU_INIT_ADMIN_NAME || 'System Administrator').trim() || 'System Administrator', hashPassword(password), at, at])
  adminCreated = { id, email, password: generated ? password : null }
  await recordAudit({
    actorId: null, actorName: 'system', actorRole: 'SYSTEM', action: 'First-use instance initialised',
    entityType: 'user', entityId: id, summary: `Initial administrator ${email} created; must change password at first sign-in`,
  })
} else {
  await recordAudit({
    actorId: null, actorName: 'system', actorRole: 'SYSTEM', action: 'First-use instance checked',
    entityType: 'setting', entityId: 'instance', summary: 'Initialisation run again; existing reference data kept',
  })
}

const result = {
  ok: true,
  business,
  created: { settings: createdSettings, brochure, admin: Boolean(adminCreated) },
  admin: adminCreated ? { email: adminCreated.email, generatedPassword: adminCreated.password } : { existing: admins.map((row) => row.email) },
  counts: {
    users: await count('users'),
    admins: Number((await sql.get("SELECT COUNT(*) AS count FROM users WHERE role = 'ADMIN' AND status = 'ACTIVE'", [])).count),
    majors: await count('majors'),
    intakes: await count('intakes'),
    documentRequirements: await count('document_requirements'),
    agencies: await count('agencies'),
    applications: await count('applications'),
    students: await count('students'),
    documents: await count('documents'),
    paymentRequests: await count('payment_requests'),
    notices: await count('notices'),
  },
}
console.log(JSON.stringify(result, null, 2))
if (adminCreated?.password) {
  console.error('\nStore this temporary password now. It is shown once and must be changed at first sign-in.')
}
await sql.close()
