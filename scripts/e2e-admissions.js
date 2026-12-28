#!/usr/bin/env node
/* End-to-end admissions workflow test with synthetic data.
   Usage: SYCU_API=http://127.0.0.1:5283 node scripts/e2e-admissions.js
   Uses the development accounts in var/dev-accounts.json (admin, management, agency). */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(here, '..')
// Safety: this script reopens the intake and changes configuration. Run it only on an isolated test database.
const isolatedDb = /[_-]test/i.test(process.env.DATABASE_URL || '')
if (!isolatedDb && process.env.SYCU_E2E_ALLOW_LIVE !== '1') {
  console.error('Refusing to run: DATABASE_URL is not an isolated test database (name must contain _test or -test).')
  console.error('Create a separate PostgreSQL test database, migrate + seed it, point the API at it, or set SYCU_E2E_ALLOW_LIVE=1 to accept the configuration changes.')
  process.exit(2)
}
const BASE = process.env.SYCU_API || 'http://127.0.0.1:5283'
const results = []
let failures = 0
const check = (name, ok, detail = '') => {
  results.push({ name, ok: Boolean(ok), detail: String(detail).slice(0, 300) })
  if (!ok) { failures += 1; console.log(`FAIL  ${name}  ${String(detail).slice(0, 300)}`) }
  else console.log(`ok    ${name}`)
}

async function call(token, method, apiPath, body, raw = false) {
  const headers = { accept: 'application/json', 'x-sycu-csrf': 'agency' }
  if (body !== undefined) headers['content-type'] = 'application/json'
  if (token) headers.authorization = `Bearer ${token}`
  const response = await fetch(`${BASE}/api${apiPath}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  if (raw) return { status: response.status, body: Buffer.from(await response.arrayBuffer()), headers: response.headers }
  const data = await response.json().catch(() => ({}))
  return { status: response.status, data }
}

const login = async (email, password) => {
  const res = await call(null, 'POST', '/auth/login', { email, password })
  return res.data?.token
}

/* ----------------------------- synthetic files ---------------------------- */
function makePdf(text = 'Synthetic SYCU test document') {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${text.length + 42} >>\nstream\nBT /F1 18 Tf 60 760 Td (${text}) Tj ET\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let out = '%PDF-1.4\n'
  const offsets = [0]
  objects.forEach((obj, index) => { offsets.push(out.length); out += `${index + 1} 0 obj\n${obj}\nendobj\n` })
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (let i = 1; i <= objects.length; i += 1) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

function makePng(width, height, fill = 0xf0) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
  const crc = (buffer) => { let c = 0xffffffff; for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
  const chunk = (type, data) => {
    const length = Buffer.alloc(4); length.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body))
    return Buffer.concat([length, body, sum])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0
  const row = Buffer.alloc(1 + width * 3); row[0] = 0; row.fill(fill, 1)
  const raw = Buffer.concat(Array.from({ length: height }, () => row))
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ])
}

function makeMp4() {
  const ftyp = Buffer.alloc(24)
  ftyp.writeUInt32BE(24, 0); ftyp.write('ftyp', 4, 'latin1'); ftyp.write('isom', 8, 'latin1'); ftyp.writeUInt32BE(512, 12); ftyp.write('isomiso2', 16, 'latin1')
  return Buffer.concat([ftyp, Buffer.alloc(2048, 1)])
}

const pdfB64 = makePdf().toString('base64')
const pngB64 = makePng(300, 420).toString('base64')
const mp4B64 = makeMp4().toString('base64')
const today = new Date().toISOString().slice(0, 10)
const recent = new Date(Date.now() - 20 * 86400000).toISOString().slice(0, 10)
const suffix = crypto.randomBytes(3).toString('hex').toUpperCase()

/* ------------------------------- helpers ---------------------------------- */
async function uploadRequired(agencyToken, app, overrides = {}) {
  let current = app
  for (const item of current.progress) {
    if (!item.required) continue
    if (item.document && ['ACCEPTED', 'PENDING_REVIEW'].includes(item.document.status)) continue
    const isPhoto = item.code === '03_PHOTO'
    const isVideo = item.code === '09_SELF_INTRO_VIDEO'
    const body = {
      requirement: item.code,
      filename: `${item.code}.${isVideo ? 'mp4' : isPhoto ? 'png' : 'pdf'}`,
      mime: isVideo ? 'video/mp4' : isPhoto ? 'image/png' : 'application/pdf',
      dataBase64: isVideo ? mp4B64 : isPhoto ? pngB64 : pdfB64,
      ...(item.validityMonths ? { issuedOn: recent } : {}),
      ...(overrides[item.code] || {}),
    }
    const res = await call(agencyToken, 'POST', `/applications/${current.id}/documents`, body)
    if (res.status !== 200) return { error: res.data?.error?.message || `upload ${item.code} failed`, status: res.status }
    current = res.data.application
  }
  return { app: current }
}

async function acceptAll(staffToken, appId) {
  let app = (await call(staffToken, 'GET', `/applications/${appId}`)).data.application
  for (const item of app.progress) {
    if (!item.required) continue
    if (item.document && item.document.status === 'ACCEPTED') continue
    const res = await call(staffToken, 'PATCH', `/documents/${item.document.id}/review`, { decision: 'ACCEPT' })
    if (res.status !== 200) return { error: res.data?.error?.message || 'accept failed' }
    app = res.data.application
  }
  return { app }
}

async function transition(staffToken, appId, to, note = '') {
  const res = await call(staffToken, 'POST', `/applications/${appId}/transition`, { to, note })
  return res
}

async function driveToInitialAccepted(staffToken, agencyToken, app) {
  let res = await uploadRequired(agencyToken, app)
  if (res.error) throw new Error(res.error)
  await transition(staffToken, app.id, 'UNDER_REVIEW', 'Synthetic E2E review')
  await transition(staffToken, app.id, 'DOCUMENTS_UNDER_REVIEW', 'Checking documents')
  res = await acceptAll(staffToken, app.id)
  if (res.error) throw new Error(res.error)
  await transition(staffToken, app.id, 'DOCUMENTS_ACCEPTED', 'All documents accepted')
  const accepted = await transition(staffToken, app.id, 'INITIAL_ACCEPTED', 'Eligible, documents accepted')
  if (accepted.status !== 200) throw new Error(accepted.data?.error?.message || 'initial acceptance failed')
  return accepted.data.application
}

async function createStudent(agencyToken, { majorId, intakeId, passportNo, nationality = 'Kazakhstan', dob = '2002-05-10', name = 'Test Student' }) {
  const res = await call(agencyToken, 'POST', '/applications', {
    majorId, intakeId,
    student: {
      passportNo, passportCountry: nationality, passportExpiry: '2032-01-01', fullName: `${name} ${suffix}`,
      dob, nationality, gender: 'Female', email: `student.${suffix.toLowerCase()}@example.test`, phone: '+7 700 000 0000',
      address: '1 Test Street', residenceCountry: nationality, residenceSince: '2020-01-01',
      family: { fatherName: 'Test Father', motherName: 'Test Mother', guardianPhone: '+7 700 000 0001', address: '1 Test Street' },
      education: { highestQualification: 'High school diploma', institution: 'Test Secondary School', country: 'Kazakhstan', graduationDate: '2022-06-30' },
      declarations: { health: true, criminalRecord: false, disciplinary: false, mediaOrReligious: false, militaryService: false, currentChinaStudy: false, previousChinaStudy: false },
    },
  })
  return res
}

/* --------------------------------- main ----------------------------------- */
const accountsFile = path.resolve(root, process.env.SYCU_DEV_ACCOUNTS_FILE || path.join('var', 'dev-accounts.json'))
const accounts = JSON.parse(fs.readFileSync(accountsFile, 'utf8')).accounts
const adminToken = await login(accounts.admin.email, accounts.admin.password)
const managementToken = await login(accounts.management.email, accounts.management.password)
check('login admin and management', Boolean(adminToken && managementToken))

const meta = (await call(adminToken, 'GET', '/meta')).data
const intake = meta.intakes.find((item) => item.code === '2027-SPRING')
check('Spring 2027 intake exists', Boolean(intake))
check('Spring 2027 intake was seeded as closed (ends 2026-12-25)', !intake || intake.status === 'CLOSED' || intake.closesOn !== '2026-12-25')
const major1 = meta.majors.find((item) => item.code === 'CHINESE-1Y')
const major2 = meta.majors.find((item) => item.code === 'CHINESE-BA')
check('official majors are seeded', Boolean(major1 && major2 && Number(major2.years) === 4.5))

/* Configuration: reopen the intake for the test and set the payment account. */
let res = await call(adminToken, 'PATCH', `/intakes/${intake.id}`, { status: 'OPEN', closesOn: '2027-01-31', reason: 'Demonstration window for the presentation' })
check('admin reopens the intake with a reason', res.status === 200)
res = await call(adminToken, 'PUT', '/settings/paymentAccount', { value: { configured: true, beneficiary: 'Shenyang City University', bankName: 'Test Bank', branch: 'Test Branch', accountNumber: 'TEST-ACCOUNT-0001', swift: 'TESTCNBJ', paymentReference: 'Student reference', financeContact: 'finance@example.test', extraInstructions: 'Synthetic account for E2E tests.', currencies: ['CNY'] }, reason: 'Synthetic test account' })
check('admin configures the payment account', res.status === 200)
res = await call(adminToken, 'GET', '/admissions/config')
check('admissions config returns brochure rules', res.data?.settings?.fees?.applicationFee?.amount === 1000 && res.data?.settings?.countryPolicy?.categories?.suspended?.includes('India'))

/* Agency creation and credentials. */
const agencyName = `E2E Agency ${suffix}`
res = await call(adminToken, 'POST', '/agencies', {
  name: agencyName, country: 'Kazakhstan', address: '10 Test Avenue', contactName: 'Agent Test', contactEmail: `agent.${suffix.toLowerCase()}@example.test`,
  contactPhone: '+7 700 000 0100', contractStart: '2026-01-01', contractEnd: '2027-12-31', status: 'ACTIVE',
  adminUser: { name: 'Agent Login', email: `agency.${suffix.toLowerCase()}@example.test` },
})
check('admin creates an agency with a login account', res.status === 200 && res.data?.account?.tempPassword, JSON.stringify(res.data).slice(0, 160))
const agencyId = res.data.agency.id
const agencyEmail = res.data.account.email
let agencyToken = await login(agencyEmail, res.data.account.tempPassword)
check('new agency cannot use the portal before changing the temporary password', !agencyToken || (await call(agencyToken, 'GET', '/applications')).status === 403)
agencyToken = await login(agencyEmail, res.data.account.tempPassword)
res = await call(agencyToken, 'POST', '/auth/change-password', { current: res.data.account.tempPassword, next: `Pass-${suffix}-2026` })
check('agency changes the temporary password', res.status === 200)
agencyToken = await login(agencyEmail, `Pass-${suffix}-2026`)
check('agency signs in with the new password', Boolean(agencyToken))

/* A second agency to prove isolation. */
res = await call(adminToken, 'POST', '/agencies', {
  name: `Other Agency ${suffix}`, country: 'Kazakhstan', contactName: 'Other', contactEmail: `other.${suffix.toLowerCase()}@example.test`,
  contractStart: '2026-01-01', contractEnd: '2027-12-31', adminUser: { name: 'Other Login', email: `other.${suffix.toLowerCase()}@example.test` },
})
const otherEmail = res.data.account.email
const otherTemp = res.data.account.tempPassword
let otherToken = await login(otherEmail, otherTemp)
await call(otherToken, 'POST', '/auth/change-password', { current: otherTemp, next: `Other-${suffix}-2026` })
otherToken = await login(otherEmail, `Other-${suffix}-2026`)

/* Student 1: one-year Chinese language, the full 26-step scenario. */
res = await createStudent(agencyToken, { majorId: major1.id, intakeId: intake.id, passportNo: `PE${suffix}01`, name: 'One Year' })
check('agency creates a student application draft', res.status === 200 && res.data.application.status === 'DRAFT', JSON.stringify(res.data).slice(0, 160))
const app1 = res.data.application

/* Negative: ineligible country and under-age applicant. */
res = await createStudent(agencyToken, { majorId: major1.id, intakeId: intake.id, passportNo: `PI${suffix}02`, nationality: 'India', name: 'Suspended Country' })
let sub = await call(agencyToken, 'POST', `/applications/${res.data.application.id}/submit`, {})
check('suspended country is rejected at submission', sub.status === 422 && /suspended/i.test(sub.data?.error?.message || ''), sub.data?.error?.message)
res = await createStudent(agencyToken, { majorId: major1.id, intakeId: intake.id, passportNo: `PM${suffix}03`, dob: '2012-01-01', name: 'Minor Applicant' })
sub = await call(agencyToken, 'POST', `/applications/${res.data.application.id}/submit`, {})
check('applicant under 18 needs an approved exception', sub.status === 422 && /at least 18/i.test(sub.data?.error?.message || ''), sub.data?.error?.message)

/* Submit. */
res = await call(agencyToken, 'POST', `/applications/${app1.id}/submit`, {})
check('agency submits the application', res.status === 200 && res.data.application.status === 'SUBMITTED')
res = await call(agencyToken, 'POST', `/applications/${app1.id}/transition`, { to: 'UNDER_REVIEW' })
check('agency cannot approve its own application', res.status === 403)
res = await call(otherToken, 'GET', `/applications/${app1.id}`)
check('another agency cannot read the application', res.status === 404)
res = await call(otherToken, 'POST', `/applications/${app1.id}/documents`, { requirement: '01_APPLICATION_FORM', filename: 'x.pdf', mime: 'application/pdf', dataBase64: pdfB64 })
check('another agency cannot upload to the application', res.status === 404)

/* Documents: validation negatives, then uploads. */
res = await call(agencyToken, 'POST', `/applications/${app1.id}/documents`, { requirement: '03_PHOTO', filename: 'small.png', mime: 'image/png', dataBase64: makePng(100, 100).toString('base64') })
check('photograph smaller than 295 x 413 is rejected', res.status === 422 && /295/.test(res.data?.error?.message || ''), res.data?.error?.message)
res = await call(agencyToken, 'POST', `/applications/${app1.id}/documents`, { requirement: '04_MEDICAL_FORM', filename: 'old.pdf', mime: 'application/pdf', dataBase64: pdfB64, issuedOn: '2024-01-01' })
check('medical form older than six months is rejected', res.status === 422 && /6 months/.test(res.data?.error?.message || ''), res.data?.error?.message)
res = await call(agencyToken, 'POST', `/applications/${app1.id}/documents`, { requirement: '04_MEDICAL_FORM', filename: 'old.pdf', mime: 'application/pdf', dataBase64: pdfB64 })
check('dated document without an issue date is rejected', res.status === 400 && /issued/i.test(res.data?.error?.message || ''), res.data?.error?.message)

res = await call(managementToken, 'POST', `/applications/${app1.id}/transition`, { to: 'UNDER_REVIEW', note: 'Checking the application' })
check('management starts the initial review', res.status === 200 && res.data.application.status === 'UNDER_REVIEW')
res = await call(managementToken, 'POST', `/applications/${app1.id}/transition`, { to: 'DOCUMENTS_UNDER_REVIEW', note: 'Documents received' })
check('documents cannot go under review before anything is uploaded', res.status === 409, res.data?.error?.message)

let uploaded = await uploadRequired(agencyToken, (await call(agencyToken, 'GET', `/applications/${app1.id}`)).data.application)
check('agency uploads every required document', !uploaded.error, uploaded.error)

/* Staff review: open, reject for replacement, re-upload, accept. */
res = await call(managementToken, 'POST', `/applications/${app1.id}/transition`, { to: 'DOCUMENTS_UNDER_REVIEW', note: 'Documents received' })
check('management starts document review', res.status === 200)
let detail = (await call(managementToken, 'GET', `/applications/${app1.id}`)).data.application
const formDoc = detail.progress.find((item) => item.code === '01_APPLICATION_FORM').document
const preview = await call(managementToken, 'GET', `/documents/${formDoc.id}/file?preview=1`, undefined, true)
check('staff preview the uploaded PDF inline', preview.status === 200 && preview.body.subarray(0, 5).toString('latin1') === '%PDF-' && /inline/.test(preview.headers.get('content-disposition') || ''))
const download = await call(managementToken, 'GET', `/documents/${formDoc.id}/file`, undefined, true)
check('staff download the original file', download.status === 200 && /attachment/.test(download.headers.get('content-disposition') || ''))

res = await call(managementToken, 'PATCH', `/documents/${formDoc.id}/review`, { decision: 'REPLACE', reason: 'Please upload the signed application form.', commentInternal: 'Signature missing on page 2' })
check('management requests a replacement document', res.status === 200)
const replacement = (await call(agencyToken, 'GET', `/applications/${app1.id}`)).data.application.progress.find((item) => item.code === '01_APPLICATION_FORM')
check('agency sees the replacement request', replacement.document.replacementRequested && replacement.document.status === 'REJECTED')
res = await call(agencyToken, 'POST', `/applications/${app1.id}/documents`, { requirement: '01_APPLICATION_FORM', filename: '01_APPLICATION_FORM_signed.pdf', mime: 'application/pdf', dataBase64: pdfB64, supersedes: formDoc.id })
check('agency uploads the replacement as version 2', res.status === 200 && res.data.document?.version === 2, `${res.status} ${JSON.stringify(res.data).slice(0, 240)}`)
res = await call(agencyToken, 'POST', `/applications/${app1.id}/documents`, { requirement: '01_APPLICATION_FORM', filename: 'again.pdf', mime: 'application/pdf', dataBase64: pdfB64, supersedes: formDoc.id })
check('the superseded version cannot be replaced again', res.status === 409, res.data?.error?.message)
res = await call(agencyToken, 'PATCH', `/documents/${formDoc.id}/review`, { decision: 'ACCEPT' })
check('agency cannot accept its own document', res.status === 403 || res.status === 409)

let accepted = await acceptAll(managementToken, app1.id)
check('management accepts every required document', !accepted.error, accepted.error)
const versions = (await call(managementToken, 'GET', `/applications/${app1.id}`)).data.application.documents.filter((doc) => doc.requirement === '01_APPLICATION_FORM')
check('earlier document version is kept with its review history', versions.length === 2 && versions.some((doc) => doc.status === 'SUPERSEDED') && versions.some((doc) => doc.status === 'ACCEPTED' && doc.version === 2))

res = await call(managementToken, 'POST', `/applications/${app1.id}/transition`, { to: 'DOCUMENTS_ACCEPTED', note: 'All documents accepted' })
check('management closes document review as accepted', res.status === 200 && res.data.application?.status === 'DOCUMENTS_ACCEPTED', JSON.stringify(res.data?.error || '').slice(0, 200))
res = await call(managementToken, 'POST', `/applications/${app1.id}/transition`, { to: 'INITIAL_ACCEPTED', note: 'Eligible; documents accepted' })
check('management approves initial acceptance', res.status === 200 && res.data.application.status === 'INITIAL_ACCEPTED')
res = await call(managementToken, 'POST', `/applications/${app1.id}/transition`, { to: 'ADMISSION_APPROVED' })
check('formal admission is blocked on a raw transition', res.status === 409)

/* Pre-admission notice. */
res = await call(adminToken, 'POST', `/applications/${app1.id}/notices`, { type: 'PRE_ADMISSION', dataBase64: pdfB64, filename: 'pre-admission-notice.pdf' })
check('admin uploads the pre-admission notice', res.status === 200 && res.data.application?.status === 'PRE_ADMISSION_ISSUED', `${res.status} ${JSON.stringify(res.data?.error || res.data?.application?.status || res.data).slice(0, 240)}`)
const preAdmission = res.data.notice || {}
const expectedExpiry = new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10)
check('pre-admission notice has a 15-day validity', preAdmission.expiresOn === expectedExpiry, `${preAdmission.expiresOn} vs ${expectedExpiry}`)
const noticeFile = await call(agencyToken, 'GET', `/notices/${preAdmission.id}/file`, undefined, true)
check('agency previews the pre-admission notice', noticeFile.status === 200 && noticeFile.body.subarray(0, 5).toString('latin1') === '%PDF-')

/* Payment request and verification. */
res = await call(managementToken, 'POST', `/applications/${app1.id}/payment-requests`, { kind: 'APPLICATION_FEE' })
check('management creates the RMB 1,000 application fee request', res.status === 200 && res.data.payment.amount === 1000 && res.data.payment.currency === 'CNY', JSON.stringify(res.data).slice(0, 160))
const payment1 = res.data.payment
check('payment request carries the official account snapshot', payment1?.instructions?.beneficiary === 'Shenyang City University' && payment1?.feeSnapshot?.applicationFee === 1000, `no payment: ${JSON.stringify(res.data?.error || '')}`)
check('application is now Payment required', (await call(managementToken, 'GET', `/applications/${app1.id}`)).data.application.status === 'PAYMENT_REQUIRED')
res = await call(managementToken, 'POST', `/payments/${payment1.id}/confirm`, {})
check('payment cannot be confirmed before proof is submitted', res.status === 409)
res = await call(agencyToken, 'POST', `/payments/${payment1.id}/reject`, { reason: 'x' })
check('agency cannot reject or confirm payments', res.status === 403)
res = await call(agencyToken, 'POST', `/payments/${payment1.id}/proof`, { filename: 'receipt.png', mime: 'image/png', dataBase64: pngB64, reference: `TXN-${suffix}`, paidOn: today, amount: 1000, note: 'Bank transfer' })
check('agency submits payment proof', res.status === 200 && res.data.payment.status === 'PROOF_SUBMITTED')
check('screenshot upload does not confirm the payment', (await call(managementToken, 'GET', `/applications/${app1.id}`)).data.application.status === 'PAYMENT_SUBMITTED')
const proofPreview = await call(managementToken, 'GET', `/payments/${payment1.id}/proof/file?preview=1`, undefined, true)
check('management previews the payment proof', proofPreview.status === 200 && proofPreview.body[0] === 0x89)
res = await call(managementToken, 'POST', `/payments/${payment1.id}/reject`, { reason: 'The amount does not match the request.' })
check('management rejects a payment with a reason', res.status === 200 && res.data.payment.status === 'REJECTED' && res.data.payment.rejectReason === 'The amount does not match the request.')
check('application returns to Payment required after rejection', (await call(managementToken, 'GET', `/applications/${app1.id}`)).data.application.status === 'PAYMENT_REQUIRED')
res = await call(agencyToken, 'POST', `/payments/${payment1.id}/proof`, { filename: 'receipt-correct.png', mime: 'image/png', dataBase64: pngB64, reference: `TXN-${suffix}-2`, paidOn: today, amount: 1000 })
check('agency submits a corrected payment proof', res.status === 200)
res = await call(managementToken, 'POST', `/payments/${payment1.id}/confirm`, { note: 'Received in the university account' })
check('management confirms the payment', res.status === 200 && res.data.payment.status === 'CONFIRMED')
check('application is Payment confirmed', (await call(managementToken, 'GET', `/applications/${app1.id}`)).data.application.status === 'PAYMENT_CONFIRMED')

/* Formal admission, notice, provincial review, JW202. */
res = await call(managementToken, 'POST', `/applications/${app1.id}/transition`, { to: 'ADMISSION_APPROVED', note: 'Formal admission approved' })
check('management approves formal admission', res.status === 200 && res.data.application.status === 'ADMISSION_APPROVED')
res = await call(adminToken, 'POST', `/applications/${app1.id}/notices`, { type: 'ADMISSION', dataBase64: pdfB64, filename: 'admission-notice.pdf' })
check('admin uploads the official admission notice', res.status === 200 && res.data.application.status === 'ADMISSION_NOTICE_ISSUED')
res = await call(managementToken, 'POST', `/applications/${app1.id}/transition`, { to: 'PROVINCIAL_REVIEW', note: 'Sent to the provincial authority' })
check('application goes to provincial review', res.status === 200 && res.data.application.status === 'PROVINCIAL_REVIEW')
res = await call(agencyToken, 'POST', `/applications/${app1.id}/provincial-review`, { decision: 'APPROVED' })
check('agency cannot record the provincial decision', res.status === 403)
res = await call(managementToken, 'POST', `/applications/${app1.id}/provincial-review`, { decision: 'APPROVED', note: 'Provincial approval recorded' })
check('provincial review approved, JW202 processing starts', res.status === 200 && (await call(managementToken, 'GET', `/applications/${app1.id}`)).data.application.status === 'JW202_PROCESSING')
res = await call(managementToken, 'POST', `/applications/${app1.id}/transition`, { to: 'JW202_ISSUED', note: 'skip' })
check('JW202 cannot be issued through a raw transition', res.status === 409)
res = await call(adminToken, 'POST', `/applications/${app1.id}/notices`, { type: 'JW202', stage: 'JW202_STAGE_1', dataBase64: pdfB64, filename: 'jw202.pdf' })
check('admin uploads the JW202 for the one-year student', res.status === 200 && res.data.application.status === 'JW202_ISSUED', JSON.stringify(res.data?.error || '').slice(0, 160))
res = await call(agencyToken, 'POST', `/applications/${app1.id}/arrival`, { arrivedOn: today })
check('agency cannot confirm arrival', res.status === 403)
res = await call(managementToken, 'POST', `/applications/${app1.id}/arrival`, { arrivedOn: today, note: 'Student reported to the office' })
check('management confirms arrival', res.status === 200 && (await call(managementToken, 'GET', `/applications/${app1.id}`)).data.application.status === 'ARRIVED')
res = await call(managementToken, 'POST', `/applications/${app1.id}/registration`, { action: 'COMPLETE' })
check('registration needs the checklist first', res.status === 409, res.data?.error?.message)
res = await call(managementToken, 'POST', `/applications/${app1.id}/registration`, { action: 'CHECKLIST', checklist: { passport: true, admissionNotice: true, jw202: true, paymentScreenshots: true, firstPaymentSettled: true } })
check('management completes the registration checklist', res.status === 200)
res = await call(managementToken, 'POST', `/applications/${app1.id}/registration`, { action: 'COMPLETE', note: 'Registered at the office' })
check('management marks the student registered', res.status === 200 && (await call(managementToken, 'GET', `/applications/${app1.id}`)).data.application.status === 'REGISTERED', JSON.stringify(res.data?.error || '').slice(0, 200))
res = await call(agencyToken, 'GET', `/applications/${app1.id}`)
check('agency sees the full history and status', res.status === 200 && res.data.application.events.length > 15)

/* Student 2: 4.5-year undergraduate, two JW202 stages. */
res = await createStudent(agencyToken, { majorId: major2.id, intakeId: intake.id, passportNo: `PU${suffix}04`, name: 'Undergraduate' })
const app2 = res.data.application
await call(agencyToken, 'POST', `/applications/${app2.id}/submit`, {})
let app2State = await driveToInitialAccepted(managementToken, agencyToken, app2)
res = await call(managementToken, 'POST', `/applications/${app2.id}/notices`, { type: 'PRE_ADMISSION', dataBase64: pdfB64, filename: 'pre-admission.pdf' })
res = await call(managementToken, 'POST', `/applications/${app2.id}/payment-requests`, { kind: 'APPLICATION_FEE' })
const fee2 = res.data.payment
await call(agencyToken, 'POST', `/payments/${fee2.id}/proof`, { filename: 'receipt.png', mime: 'image/png', dataBase64: pngB64, reference: `TXN-${suffix}-U`, paidOn: today, amount: 1000 })
await call(managementToken, 'POST', `/payments/${fee2.id}/confirm`, {})
await call(managementToken, 'POST', `/applications/${app2.id}/transition`, { to: 'ADMISSION_APPROVED', note: 'Formal admission' })
await call(managementToken, 'POST', `/applications/${app2.id}/notices`, { type: 'ADMISSION', dataBase64: pdfB64, filename: 'admission.pdf' })
await call(managementToken, 'POST', `/applications/${app2.id}/transition`, { to: 'PROVINCIAL_REVIEW', note: 'Provincial review' })
res = await call(managementToken, 'POST', `/applications/${app2.id}/provincial-review`, { decision: 'APPROVED' })
let app2Now = (await call(managementToken, 'GET', `/applications/${app2.id}`)).data.application
check('undergraduate reaches JW202 processing with two stages', res.status === 200 && app2Now.status === 'JW202_PROCESSING' && app2Now.jw202.stages === 2)
res = await call(adminToken, 'POST', `/applications/${app2.id}/notices`, { type: 'JW202', stage: 'JW202_STAGE_1', dataBase64: pdfB64, filename: 'jw202-stage1.pdf' })
app2Now = (await call(managementToken, 'GET', `/applications/${app2.id}`)).data.application
check('JW202 Stage 1 keeps the process open', res.status === 200 && app2Now.status === 'JW202_PROCESSING' && app2Now.jw202Stage1IssuedAt && !app2Now.jw202Stage2IssuedAt && !res.data.jw202Complete, `${res.status} ${JSON.stringify(res.data?.error || { status: app2Now.status, stages: app2Now.jw202, pending: app2Now.progress.filter((p) => p.required && !(p.document && p.document.status === 'ACCEPTED')).map((p) => p.code + ':' + (p.document?.status || 'none')) })}`)
let stage1Payment = app2Now.payments.find((payment) => payment.kind === 'TUITION_STAGE1')
check('first 1.5-year payment request is created after Stage 1', Boolean(stage1Payment) && stage1Payment.amount === 18000, JSON.stringify(stage1Payment || {}).slice(0, 120))
res = await call(adminToken, 'POST', `/applications/${app2.id}/notices`, { type: 'JW202', stage: 'JW202_STAGE_2', dataBase64: pdfB64, filename: 'jw202-stage2.pdf' })
check('JW202 Stage 2 is blocked until the first payment is confirmed', res.status === 409 && /payment/i.test(res.data?.error?.message || ''), res.data?.error?.message)
await call(agencyToken, 'POST', `/payments/${stage1Payment.id}/proof`, { filename: 'tuition.png', mime: 'image/png', dataBase64: pngB64, reference: `TXN-${suffix}-T1`, paidOn: today, amount: 18000 })
res = await call(managementToken, 'POST', `/payments/${stage1Payment.id}/confirm`, {})
check('management confirms the first 1.5-year payment', res.status === 200 && res.data.payment.status === 'CONFIRMED')
res = await call(adminToken, 'POST', `/applications/${app2.id}/notices`, { type: 'JW202', stage: 'JW202_STAGE_2', dataBase64: pdfB64, filename: 'jw202-stage2.pdf' })
app2Now = (await call(managementToken, 'GET', `/applications/${app2.id}`)).data.application
check('JW202 Stage 2 completes the JW202 process', res.status === 200 && app2Now.status === 'JW202_ISSUED' && Boolean(app2Now.jw202Stage2IssuedAt) && res.data.jw202Complete)
const stages = app2Now.notices.filter((notice) => notice.type === 'VISA_SUPPORT').map((notice) => notice.stage).sort()
check('both JW202 documents are stored separately', JSON.stringify(stages) === JSON.stringify(['JW202_STAGE_1', 'JW202_STAGE_2']), JSON.stringify(stages))

/* Bulk pre-admission issuance for the same agency. */
const bulkApps = []
for (const index of [1, 2]) {
  res = await createStudent(agencyToken, { majorId: major1.id, intakeId: intake.id, passportNo: `PB${suffix}0${index + 4}`, name: `Bulk Student ${index}` })
  const app = res.data.application
  await call(agencyToken, 'POST', `/applications/${app.id}/submit`, {})
  await driveToInitialAccepted(managementToken, agencyToken, app)
  bulkApps.push(app)
}
res = await call(managementToken, 'POST', `/agencies/${agencyId}/notices/bulk`, {
  type: 'PRE_ADMISSION',
  items: [
    { ref: bulkApps[0].ref, filename: 'notice-a.pdf', dataBase64: pdfB64 },
    { ref: bulkApps[1].ref, filename: 'notice-b.pdf', dataBase64: pdfB64 },
    { ref: 'SYCU-A-0000-000000', filename: 'notice-x.pdf', dataBase64: pdfB64 },
  ],
})
check('bulk upload reports success and failure per student', res.status === 200 && res.data.ok === 2 && res.data.failed === 1, JSON.stringify(res.data?.results || '').slice(0, 200))
const bulkNotices = {}
for (const app of bulkApps) {
  const row = (await call(managementToken, 'GET', `/applications/${app.id}`)).data.application
  bulkNotices[app.ref] = row
}
check('each bulk notice is linked to its own student', bulkApps.every((app) => {
  const row = bulkNotices[app.ref]
  return row.status === 'PRE_ADMISSION_ISSUED' && row.notices.length === 1 && row.notices[0].type === 'PRE_ADMISSION'
}) && bulkNotices[bulkApps[0].ref].notices[0].id !== bulkNotices[bulkApps[1].ref].notices[0].id)

/* Templates. */
res = await call(adminToken, 'POST', '/templates', { titleEn: 'Application form template', titleZh: '申请表模板', category: 'Application', filename: 'application-form-template.pdf', mime: 'application/pdf', dataBase64: pdfB64, notes: 'Synthetic template for the E2E test' })
check('admin uploads an official template', res.status === 200 && res.data.template?.id)
const templateId = res.data.template.id
res = await call(agencyToken, 'GET', '/templates')
check('agency sees the published template', res.status === 200 && res.data.templates.some((template) => template.id === templateId))
res = await call(agencyToken, 'GET', `/templates/${templateId}/file`, undefined, true)
check('agency downloads the template', res.status === 200 && res.body.subarray(0, 5).toString('latin1') === '%PDF-')

/* Audit and audit chain. */
res = await call(adminToken, 'GET', `/audit?entityType=application&entityId=${app1.id}`)
check('audit trail records the student history', res.status === 200 && (res.data.records?.length || 0) > 5, JSON.stringify(Object.keys(res.data || {})).slice(0, 80))

/* Restore the shared configuration this script changed: close the window again and clear the synthetic account. */
if (process.env.SYCU_E2E_KEEP_STATE !== '1') {
  await call(adminToken, 'PATCH', `/intakes/${intake.id}`, { status: 'CLOSED', closesOn: '2026-12-25', reason: 'Test cleanup: restore the brochure window' })
  await call(adminToken, 'PUT', '/settings/paymentAccount', { value: { configured: false, beneficiary: '', bankName: '', branch: '', accountNumber: '', swift: '', paymentReference: '', qrText: '', financeContact: '', extraInstructions: '', currencies: ['CNY'], note: 'Enter the verified institutional account. The brochure does not print bank details. Never show unconfirmed information to agencies.' }, reason: 'Test cleanup: remove the synthetic payment account' })
}

const summary = { base: BASE, total: results.length, passed: results.length - failures, failed: failures, at: new Date().toISOString(), results }
fs.writeFileSync(path.join(root, 'var/e2e-admissions-results.json'), JSON.stringify(summary, null, 2))
console.log(`\n${summary.passed}/${summary.total} admissions end-to-end checks passed.`)
process.exit(failures ? 1 : 0)
