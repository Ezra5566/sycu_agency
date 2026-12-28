/* End-to-end API tests. They start the real server on a random port with a
   temporary data directory, so no development or production data is touched.
   Covers the admission state machine on SQLite. The Spring 2027 brochure rules
   (photograph size, document expiry, under-18 exception, two JW202 stages, bulk
   issuance) are covered by scripts/e2e-admissions.js against a live stack.
   Run: node --test server/tests/workflow.test.js */

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(here, '..', '..')
const PORT = 5400 + Math.floor(Math.random() * 200)
const BASE = `http://127.0.0.1:${PORT}/api`
const PASSWORD = 'SycAgent!2026'
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sycuagent-test-'))
let child = null
let token = null
let adminToken = null
let majorId = null
let intakeId = null

async function waitForServer() {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try { const response = await fetch(`${BASE}/health`); if (response.ok) return } catch { /* not ready */ }
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  throw new Error('Test server did not start')
}

async function call(pathname, { method = 'GET', body, auth = true, expect, raw = false } = {}) {
  const headers = { accept: 'application/json', 'x-sycu-csrf': 'agency' }
  if (body !== undefined) headers['content-type'] = 'application/json'
  if (auth && token) headers.authorization = `Bearer ${token}`
  const response = await fetch(`${BASE}${pathname}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  if (raw) {
    if (expect !== undefined) assert.equal(response.status, expect, `${method} ${pathname}`)
    return { status: response.status, body: Buffer.from(await response.arrayBuffer()), headers: response.headers }
  }
  const payload = await response.json().catch(() => ({}))
  if (expect !== undefined) assert.equal(response.status, expect, `${method} ${pathname}: ${JSON.stringify(payload)}`)
  else if (!response.ok) throw new Error(`${method} ${pathname} -> ${response.status} ${JSON.stringify(payload)}`)
  return payload
}

async function login(email, { admin = false } = {}) {
  token = null
  const data = await call('/auth/login', { method: 'POST', body: { email, password: PASSWORD } })
  token = data.token
  if (admin) adminToken = data.token
  return data.user
}

const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n').toString('base64')

async function createApplication({ passportNo, dob = '2004-01-01', nationality = 'Kazakhstan', passportCountry = nationality, residenceCountry = nationality }) {
  const data = await call('/applications', {
    method: 'POST',
    body: {
      majorId, intakeId,
      student: {
        passportNo, passportCountry, fullName: `Test ${passportNo}`, dob, passportExpiry: '2032-01-01',
        nationality, gender: 'Female', email: `${passportNo}@example.com`, phone: '+977 9800000000',
        residenceCountry, residenceSince: '2020-01-01',
        academic: { school: 'Test School', graduationYear: '2025', gpa: '85%' },
      },
    },
  })
  return data.application
}

async function uploadRequirements(appId) {
  const detail = await call(`/applications/${appId}`)
  for (const item of detail.application.progress.filter((row) => row.required)) {
    if (item.document) continue
    await call(`/applications/${appId}/documents`, { method: 'POST', body: { requirement: item.code, filename: `${item.code}.pdf`, mime: 'application/pdf', dataBase64: pdf } })
  }
}

before(async () => {
  child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', SYCU_VAR_DIR: tempDir, SYCU_DEMO: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout.on('data', () => {})
  child.stderr.on('data', () => {})
  await waitForServer()
  await login('admin@sycu.edu.cn', { admin: true })
  const majors = await call('/majors')
  majorId = (majors.majors.find((row) => row.code === 'cs') || majors.majors.find((row) => row.status === 'ACTIVE')).id
  const intakes = await call('/intakes')
  intakeId = (intakes.intakes.find((row) => row.code === 'INT-2026-09') || intakes.intakes.find((row) => row.status === 'OPEN') || intakes.intakes[0]).id
  await call(`/intakes/${intakeId}`, { method: 'PATCH', body: { status: 'OPEN', closesOn: '2027-06-30', reason: 'Automated test window' } })
  await call('/settings/paymentAccount', { method: 'PUT', body: { value: { configured: true, beneficiary: 'Shenyang City University', bankName: 'Test Bank', accountNumber: 'TEST-0001', paymentReference: 'Student reference' }, reason: 'Automated test account' } })
  const capacity = await call('/capacity')
  if (!capacity.quotas.some((row) => row.intakeId === intakeId && row.country === 'Kazakhstan')) {
    await call('/quotas', { method: 'POST', body: { intakeId, country: 'Kazakhstan', capacity: 5, reason: 'Automated test capacity' } })
  }
})

after(() => {
  if (child) child.kill('SIGTERM')
  fs.rmSync(tempDir, { recursive: true, force: true })
})

test('rejects bad credentials and anonymous requests', async () => {
  await call('/auth/login', { method: 'POST', body: { email: 'admissions@sycu.edu.cn', password: 'wrong-password' }, expect: 401 })
  token = null
  await call('/applications', { auth: false, expect: 401 })
  const health = await call('/health', { auth: false })
  assert.equal(health.ok, true)
})

test('denies cross-agency reads and role escalation', async () => {
  await login('priya@northline.edu')
  const own = await call('/applications')
  assert.ok(own.applications.every((app) => app.agencyName === 'Northline Education Group'))
  await login('linh@cedarco.edu.vn')
  const cedar = await call('/applications')
  const target = cedar.applications[0]
  await login('priya@northline.edu')
  if (target) await call(`/applications/${target.id}`, { expect: 404 })
  await call('/audit', { expect: 403 })
  await call('/users', { expect: 403 })
  const created = await createApplication({ passportNo: 'T7000001' })
  await call(`/applications/${created.id}/submit`, { method: 'POST' })
  await call(`/applications/${created.id}/transition`, { method: 'POST', body: { to: 'UNDER_REVIEW' }, expect: 403 })
  await call(`/applications/${created.id}/provincial-review`, { method: 'POST', body: { decision: 'APPROVED' }, expect: 403 })
})

test('runs the complete admission workflow from draft to registered', async () => {
  await login('priya@northline.edu')
  const app = await createApplication({ passportNo: 'T7100001' })
  assert.equal(app.status, 'DRAFT')
  await call(`/applications/${app.id}`, { method: 'PATCH', body: { student: { phone: '+977 9811111111' } } })
  await call(`/applications/${app.id}/submit`, { method: 'POST' })
  await uploadRequirements(app.id)

  await login('admissions@sycu.edu.cn')
  await call(`/applications/${app.id}/transition`, { method: 'POST', body: { to: 'UNDER_REVIEW', note: 'Checking the application' } })
  await call(`/applications/${app.id}/transition`, { method: 'POST', body: { to: 'DOCUMENTS_UNDER_REVIEW', note: 'Documents received' } })
  const withDocs = await call(`/applications/${app.id}`)
  const uploads = withDocs.application.documents.filter((doc) => doc.kind === 'AGENCY')
  assert.ok(uploads.length > 0)
  for (const doc of uploads) await call(`/documents/${doc.id}/review`, { method: 'PATCH', body: { decision: 'ACCEPT' } })
  await call(`/applications/${app.id}/transition`, { method: 'POST', body: { to: 'DOCUMENTS_ACCEPTED', note: 'All documents accepted' } })
  await call(`/applications/${app.id}/transition`, { method: 'POST', body: { to: 'INITIAL_ACCEPTED', note: 'Eligible' } })

  const pre = await call(`/applications/${app.id}/notices`, { method: 'POST', body: { type: 'PRE_ADMISSION', dataBase64: pdf, filename: 'pre-admission.pdf' } })
  assert.equal(pre.application.status, 'PRE_ADMISSION_ISSUED')
  assert.ok(pre.notice.expiresOn, 'pre-admission notice has a 15-day validity')
  const noticeFile = await call(`/notices/${pre.notice.id}/file`, { raw: true, expect: 200 })
  assert.equal(noticeFile.body.subarray(0, 5).toString(), '%PDF-')

  const payment = (await call(`/applications/${app.id}/payment-requests`, { method: 'POST', body: { kind: 'APPLICATION_FEE' } })).payment
  assert.equal(payment.amount, 1000)
  await call(`/payments/${payment.id}/confirm`, { method: 'POST', expect: 409 })
  await login('priya@northline.edu')
  await call(`/payments/${payment.id}/proof`, { method: 'POST', body: { filename: 'receipt.pdf', mime: 'application/pdf', dataBase64: pdf, reference: 'TXN-TEST-1', paidOn: new Date().toISOString().slice(0, 10), amount: 1000 } })
  await login('admissions@sycu.edu.cn')
  await call(`/payments/${payment.id}/reject`, { method: 'POST', body: { reason: 'Amount does not match.' } })
  assert.equal((await call(`/applications/${app.id}`)).application.status, 'PAYMENT_REQUIRED')
  await login('priya@northline.edu')
  await call(`/payments/${payment.id}/proof`, { method: 'POST', body: { filename: 'receipt.pdf', mime: 'application/pdf', dataBase64: pdf, reference: 'TXN-TEST-2', paidOn: new Date().toISOString().slice(0, 10), amount: 1000 } })
  await login('admissions@sycu.edu.cn')
  await call(`/payments/${payment.id}/confirm`, { method: 'POST', body: {} })
  assert.equal((await call(`/applications/${app.id}`)).application.status, 'PAYMENT_CONFIRMED')

  await call(`/applications/${app.id}/transition`, { method: 'POST', body: { to: 'ADMISSION_APPROVED', note: 'Formal admission approved' } })
  await call(`/applications/${app.id}/notices`, { method: 'POST', body: { type: 'ADMISSION', dataBase64: pdf, filename: 'admission.pdf' } })
  await call(`/applications/${app.id}/transition`, { method: 'POST', body: { to: 'PROVINCIAL_REVIEW', note: 'Sent to the provincial authority' } })
  await call(`/applications/${app.id}/provincial-review`, { method: 'POST', body: { decision: 'APPROVED', note: 'Approved' } })
  await call(`/applications/${app.id}/transition`, { method: 'POST', body: { to: 'JW202_ISSUED' }, expect: 409 })
  const jw = await call(`/applications/${app.id}/notices`, { method: 'POST', body: { type: 'JW202', stage: 'JW202_STAGE_1', dataBase64: pdf, filename: 'jw202.pdf' } })
  assert.equal(jw.application.status, 'JW202_ISSUED')

  await call(`/applications/${app.id}/arrival`, { method: 'POST', body: { arrivedOn: new Date().toISOString().slice(0, 10) } })
  await call(`/applications/${app.id}/registration`, { method: 'POST', body: { action: 'COMPLETE' }, expect: 409 })
  const required = (await call(`/applications/${app.id}`)).application.registration.required
  const checklist = Object.fromEntries(required.map((item) => [item.key, true]))
  await call(`/applications/${app.id}/registration`, { method: 'POST', body: { action: 'CHECKLIST', checklist } })
  const done = await call(`/applications/${app.id}/registration`, { method: 'POST', body: { action: 'COMPLETE', note: 'Registered' } })
  assert.equal(done.registrationStatus, 'REGISTERED')
  assert.equal((await call(`/applications/${app.id}`)).application.status, 'REGISTERED')

  await login('admin@sycu.edu.cn')
  const generated = await call('/exports', { method: 'POST', body: { intakeId } })
  const csv = await call(`/exports/${generated.export.id}/file`, { raw: true, expect: 200, token: adminToken })
  const text = csv.body.toString('utf8')
  assert.ok(text.includes('last_name,first_name,email,student_id'))
  assert.match(text, /SYCU-\d{4}-\d{6}/)
  const audit = await call('/audit?pageSize=200')
  assert.ok(audit.total > 0)
  assert.ok(audit.records.every((record) => record.hash && record.prevHash))
})

test('enforces age eligibility, duplicate passports and upload validation', async () => {
  await login('priya@northline.edu')
  const tooOld = await createApplication({ passportNo: 'T7200001', dob: '1990-01-01' })
  await call(`/applications/${tooOld.id}/submit`, { method: 'POST', expect: 422 })
  const banned = await createApplication({ passportNo: 'T7200002', nationality: 'India', passportCountry: 'India' })
  await call(`/applications/${banned.id}/submit`, { method: 'POST', expect: 422 })
  await call('/applications', {
    method: 'POST',
    body: { majorId, intakeId, student: { passportNo: 'T7000001', passportCountry: 'Kazakhstan', fullName: 'Duplicate Student', dob: '2005-02-02', nationality: 'Kazakhstan', passportExpiry: '2032-01-01' } },
    expect: 409,
  })
  const draft = await createApplication({ passportNo: 'T7300001' })
  const requirement = (await call(`/applications/${draft.id}`)).application.progress.find((item) => item.required)
  await call(`/applications/${draft.id}/documents`, {
    method: 'POST',
    body: { requirement: requirement.code, filename: 'bad.txt', mime: 'text/plain', dataBase64: Buffer.from('hello').toString('base64') },
    expect: 415,
  })
  const eicar = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*')]).toString('base64')
  await call(`/applications/${draft.id}/documents`, {
    method: 'POST',
    body: { requirement: requirement.code, filename: 'eicar.pdf', mime: 'application/pdf', dataBase64: eicar },
    expect: 422,
  })
})

test('binary document upload works and oversized JSON is refused cleanly', async () => {
  await login('priya@northline.edu')
  const draft = await createApplication({ passportNo: 'T7400001' })
  const requirement = (await call(`/applications/${draft.id}`)).application.progress.find((item) => item.required)
  const pdfBuffer = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n')
  const query = new URLSearchParams({ requirement: requirement.code, filename: 'binary.pdf', mime: 'application/pdf' })
  const rawResponse = await fetch(`${BASE}/applications/${draft.id}/documents/upload?${query.toString()}`, {
    method: 'POST',
    headers: { accept: 'application/json', 'x-sycu-csrf': 'agency', authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream' },
    body: pdfBuffer,
  })
  const rawPayload = await rawResponse.json().catch(() => ({}))
  assert.equal(rawResponse.status, 200, JSON.stringify(rawPayload))
  assert.equal(rawPayload.document?.version, 1)
  const downloaded = await call(`/documents/${rawPayload.document.id}/file`, { raw: true, expect: 200 })
  assert.equal(downloaded.body.length, pdfBuffer.length)

  /* JSON uploads stay limited to 16 MiB and return a JSON 413, not a reset. */
  const huge = JSON.stringify({ requirement: requirement.code, filename: 'huge.pdf', mime: 'application/pdf', dataBase64: 'A'.repeat(17 * 1024 * 1024) })
  const oversized = await fetch(`${BASE}/applications/${draft.id}/documents`, {
    method: 'POST',
    headers: { accept: 'application/json', 'x-sycu-csrf': 'agency', authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: huge,
  })
  const errorBody = await oversized.json().catch(() => ({}))
  assert.equal(oversized.status, 413)
  assert.equal(errorBody.error?.code, 'payload_too_large')
})

test('declining after initial acceptance releases the reserved seat once', async () => {
  await login('priya@northline.edu')
  const quota = async () => (await call('/capacity')).quotas.find((row) => row.intakeId === intakeId && row.country === 'Kazakhstan')
  const before = await quota()
  const app = await createApplication({ passportNo: 'T7500001' })
  await call(`/applications/${app.id}/submit`, { method: 'POST' })
  await uploadRequirements(app.id)
  await login('admissions@sycu.edu.cn')
  await call(`/applications/${app.id}/transition`, { method: 'POST', body: { to: 'UNDER_REVIEW', note: 'Regression review' } })
  await call(`/applications/${app.id}/transition`, { method: 'POST', body: { to: 'DOCUMENTS_UNDER_REVIEW', note: 'Documents received' } })
  const detail = await call(`/applications/${app.id}`)
  for (const doc of detail.application.documents.filter((row) => row.kind === 'AGENCY' && row.status !== 'ACCEPTED')) {
    await call(`/documents/${doc.id}/review`, { method: 'PATCH', body: { decision: 'ACCEPT' } })
  }
  await call(`/applications/${app.id}/transition`, { method: 'POST', body: { to: 'DOCUMENTS_ACCEPTED', note: 'All documents accepted' } })
  await call(`/applications/${app.id}/transition`, { method: 'POST', body: { to: 'INITIAL_ACCEPTED', note: 'Eligible' } })
  const during = await quota()
  assert.equal(during.reserved, before.reserved + 1, 'one seat is held after initial acceptance')

  await call(`/applications/${app.id}/transition`, { method: 'POST', body: { to: 'DECLINED', note: 'Seat release regression test' } })
  const afterDecline = await quota()
  assert.equal(afterDecline.reserved, before.reserved, 'the held seat is released on decline')

  await call(`/applications/${app.id}/transition`, { method: 'POST', body: { to: 'DECLINED', note: 'Repeat decline' }, expect: 409 })
  const afterRepeat = await quota()
  assert.equal(afterRepeat.reserved, before.reserved, 'a repeated decline does not release another seat')
})
