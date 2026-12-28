/* End-to-end verification with the real development accounts.
   Runs against the running development API (default http://localhost:5190).
   Refuses to run when SYCU_DEMO=0.

   Usage: node scripts/e2e-dev.js
*/

import fs from 'node:fs'
import path from 'node:path'
import { get, now, close } from '../server/store.js'
import { VAR_DIR } from '../server/paths.js'

if (process.env.SYCU_DEMO === '0') {
  console.error('Refusing to run development end-to-end checks with SYCU_DEMO=0.')
  process.exit(1)
}

const BASE = process.env.SYCU_API || `http://localhost:${process.env.PORT || 5190}`
const stamp = Date.now().toString(36).toUpperCase()
const results = []
let failed = 0

function record(step, ok, detail) {
  results.push({ step, result: ok ? 'PASS' : 'FAIL', detail })
  if (!ok) failed += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${step}${detail ? ' — ' + detail : ''}`)
}

async function call(method, pathname, { token, body, binary = false } = {}) {
  const response = await fetch(BASE + pathname, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (binary) {
    const buffer = Buffer.from(await response.arrayBuffer())
    return { status: response.status, buffer, headers: Object.fromEntries(response.headers) }
  }
  let data = null
  try { data = await response.json() } catch { data = null }
  return { status: response.status, data }
}

async function login(email, password) {
  return call('POST', '/api/auth/login', { body: { email, password } })
}

const pdf = Buffer.from(`%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n2 0 obj<</Type/Page/Parent 1 0 R>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n`)

async function main() {
  const credentials = JSON.parse(fs.readFileSync(path.join(VAR_DIR, 'dev-accounts.json'), 'utf8')).accounts
  const admin = await login(credentials.admin.email, credentials.admin.password)
  const management = await login(credentials.management.email, credentials.management.password)
  const agency = await login(credentials.agency.email, credentials.agency.password)
  record('Development accounts sign in', admin.status === 200 && management.status === 200 && agency.status === 200,
    `${admin.data?.user?.role}/${management.data?.user?.role}/${agency.data?.user?.role}`)
  const A = admin.data.token
  const M = management.data.token
  const G = agency.data.token

  /* ------------------------------- ADMIN ------------------------------- */
  const created = await call('POST', '/api/agencies', {
    token: A,
    body: {
      name: `QA Partner ${stamp}`, country: 'Nepal', city: 'Kathmandu',
      contactName: 'QA Contact', contactEmail: `qa.partner.${stamp.toLowerCase()}@example.com`,
      contractStart: '2026-01-01', contractEnd: '2027-12-31',
      adminUser: { email: `qa.agency.${stamp.toLowerCase()}@example.com`, name: 'QA Agency User' },
    },
  })
  record('Admin creates agency with account', created.status === 200 && Boolean(created.data?.account?.tempPassword), created.data?.agency?.ref)
  const newAgency = created.data?.agency
  const newAccount = created.data?.account

  const firstLogin = await login(newAccount.email, newAccount.tempPassword)
  record('New agency account must change password', firstLogin.status === 200 && firstLogin.data.user.mustChangePassword === true)
  const newPass = `QaPass!${stamp}9x`
  const changed = await call('POST', '/api/auth/change-password', {
    token: firstLogin.data.token, body: { current: newAccount.tempPassword, next: newPass },
  })
  record('New agency account completes first password change', changed.status === 200)

  const contract = await call('PATCH', `/api/agencies/${newAgency.id}`, {
    token: A, body: { contractEnd: '2028-06-30', reason: `E2E ${stamp}` },
  })
  record('Admin updates agency contract', contract.status === 200 && contract.data.agency.contractEnd === '2028-06-30')

  const suspended = await call('POST', `/api/agencies/${newAgency.id}/status`, {
    token: A, body: { status: 'SUSPENDED', reason: `E2E ${stamp}` },
  })
  const blockedLogin = await login(newAccount.email, newPass)
  record('Admin suspends agency and login is blocked', suspended.status === 200 && [401, 403].includes(blockedLogin.status), `suspended ${suspended.status}, login ${blockedLogin.status}`)

  const reactivated = await call('POST', `/api/agencies/${newAgency.id}/status`, {
    token: A, body: { status: 'ACTIVE', reason: `E2E ${stamp}` },
  })
  const allowedLogin = await login(newAccount.email, newPass)
  record('Admin reactivates agency and login works', reactivated.status === 200 && allowedLogin.status === 200)

  const adminApplications = await call('GET', '/api/applications?pageSize=100', { token: A })
  record('Admin views all student applications', adminApplications.status === 200 && adminApplications.data.applications.length > 0,
    `${adminApplications.data?.applications?.length} rows`)

  /* ----------------------------- MANAGEMENT ---------------------------- */
  const meta = await call('GET', '/api/meta', { token: M })
  const major = meta.data.majors.find((row) => row.id === 'cs')
  const intake = meta.data.intakes.find((row) => row.id === 'INT-2026-09')

  const quotaCreated = await call('POST', '/api/quotas', {
    token: M, body: { intakeId: 'INT-2027-09', country: 'Nepal', capacity: 3, reason: `E2E ${stamp}` },
  })
  const quotaRows = await call('GET', '/api/capacity', { token: M })
  const quota = quotaRows.data.quotas.find((row) => row.intakeId === 'INT-2027-09' && row.country === 'Nepal')
  record('Management creates country capacity', [200, 409].includes(quotaCreated.status) && Boolean(quota), `quota ${quota?.id}`)
  const quotaUpdated = await call('PATCH', `/api/quotas/${quota.id}`, {
    token: M, body: { capacity: quota.capacity + 1, reason: `E2E ${stamp}` },
  })
  record('Management changes capacity with a reason', quotaUpdated.status === 200)

  /* ------------------------------- AGENCY ------------------------------ */
  const passport = `QA${stamp}${Math.floor(Math.random() * 900 + 100)}`
  const application = await call('POST', '/api/applications', {
    token: G,
    body: {
      majorId: major.id, intakeId: intake.id,
      student: {
        passportNo: passport, passportCountry: 'Kazakhstan', passportExpiry: '2032-01-01', fullName: `QA Student ${stamp}`,
        dob: '2003-03-15', nationality: 'Kazakhstan', gender: 'Female',
        email: `qa.student.${stamp.toLowerCase()}@example.com`, phone: '+91 90000 00000',
        academic: { school: 'QA Higher Secondary', year: 2024, gpa: '82%' },
      },
    },
  })
  record('Agency creates a student application (draft)', application.status === 200 && application.data.application.status === 'DRAFT',
    application.data?.application?.ref)
  const appId = application.data.application.id

  const submitted = await call('POST', `/api/applications/${appId}/submit`, { token: G })
  record('Agency submits the application', submitted.status === 200 && submitted.data.application.status === 'SUBMITTED')

  const review = await call('POST', `/api/applications/${appId}/transition`, {
    token: M, body: { to: 'UNDER_REVIEW', note: `E2E ${stamp}` },
  })
  record('Management starts review', review.status === 200 && review.data.application.status === 'UNDER_REVIEW')

  const info = await call('POST', `/api/applications/${appId}/transition`, {
    token: M, body: { to: 'INFORMATION_REQUIRED', note: `Please confirm the academic transcript. ${stamp}` },
  })
  record('Management requests missing information', info.status === 200 && info.data.application.status === 'INFORMATION_REQUIRED')

  const amended = await call('PATCH', `/api/applications/${appId}`, {
    token: G, body: { student: { phone: '+91 90000 11111' }, reason: `Answered information request ${stamp}` },
  })
  record('Agency updates the application', amended.status === 200 && amended.data.application.student?.phone === '+91 90000 11111',
    amended.data?.application?.student?.phone)
  const resubmitted = await call('POST', `/api/applications/${appId}/submit`, { token: G })
  record('Agency resubmits the application', resubmitted.status === 200 && resubmitted.data.application.status === 'SUBMITTED')

  await call('POST', `/api/applications/${appId}/transition`, { token: M, body: { to: 'UNDER_REVIEW', note: stamp } })
  const approved = await call('POST', `/api/applications/${appId}/transition`, {
    token: M, body: { to: 'PRE_ADMISSION_APPROVED', note: `Eligibility confirmed ${stamp}` },
  })
  record('Management approves pre-admission', approved.status === 200 && approved.data.application.status === 'PRE_ADMISSION_APPROVED',
    approved.data?.application?.quota?.available !== undefined ? `quota available ${approved.data.application.quota.available}` : '')

  const preNotice = await call('POST', `/api/applications/${appId}/notices`, { token: M, body: { type: 'PRE_ADMISSION' } })
  record('Management issues the pre-admission notice', preNotice.status === 200 && preNotice.data.application.status === 'DOCUMENTS_PENDING',
    preNotice.data?.notice?.filename)
  const preNoticeId = preNotice.data?.notice?.id
  const preDownload = preNoticeId ? await call('GET', `/api/notices/${preNoticeId}/file`, { token: G, binary: true }) : { status: 0, buffer: Buffer.alloc(0) }
  record('Agency downloads the pre-admission notice', preDownload.status === 200 && preDownload.buffer.subarray(0, 5).toString() === '%PDF-',
    `${preDownload.buffer?.length} bytes`)

  const upload = (requirement, supersedes = null) => call('POST', `/api/applications/${appId}/documents`, {
    token: G,
    body: { requirement, filename: `${requirement}-v${Date.now()}.pdf`, mime: 'application/pdf', dataBase64: pdf.toString('base64'), supersedes },
  })

  const passportDoc = await upload('passport')
  record('Agency uploads a document', passportDoc.status === 200, passportDoc.data?.document?.status)
  const rejected = await call('PATCH', `/api/documents/${passportDoc.data.document.id}/review`, {
    token: M, body: { decision: 'REJECT', reason: `Image is blurred. Re-upload. ${stamp}` },
  })
  record('Management rejects a document with a reason', rejected.status === 200 && rejected.data?.application?.status === 'DOCUMENTS_REQUIRED',
    `${rejected.status} ${rejected.data?.application?.status || rejected.data?.error?.message || ''}`)

  const replacement = await upload('passport', passportDoc.data.document.id)
  record('Agency replaces the rejected document', replacement.status === 200 && replacement.data.document.version === 2,
    `v${replacement.data?.document?.version}`)
  const acceptedReplacement = await call('PATCH', `/api/documents/${replacement.data.document.id}/review`, {
    token: M, body: { decision: 'ACCEPT' },
  })
  record('Management accepts the replacement document', acceptedReplacement.status === 200)

  const requirements = await call('GET', '/api/requirements', { token: G })
  const requiredCodes = requirements.data.requirements.filter((row) => row.required).map((row) => row.code).filter((code) => code !== 'passport')
  let documentsOk = true
  for (const code of requiredCodes) {
    const uploaded = await upload(code)
    if (uploaded.status !== 200) documentsOk = false
  }
  record('Agency uploads the remaining required documents', documentsOk, requiredCodes.join(', '))

  const docsReview = await call('POST', `/api/applications/${appId}/transition`, { token: G, body: { to: 'DOCUMENTS_UNDER_REVIEW', note: 'All requested documents uploaded' } })
  record('Agency sends documents for review', docsReview.status === 200 && docsReview.data.application.status === 'DOCUMENTS_UNDER_REVIEW',
    `${docsReview.status} ${docsReview.data?.application?.status || docsReview.data?.error?.message || ''}`)

  const detailed = await call('GET', `/api/applications/${appId}`, { token: M })
  const pending = (detailed.data.application.documents || []).filter((document) => document.status === 'PENDING_REVIEW')
  let reviewsOk = true
  for (const document of pending) {
    const reviewed = await call('PATCH', `/api/documents/${document.id}/review`, { token: M, body: { decision: 'ACCEPT' } })
    if (reviewed.status !== 200) reviewsOk = false
  }
  record('Management accepts all submitted documents', reviewsOk, `${pending.length} reviewed`)

  const accepted = await call('POST', `/api/applications/${appId}/transition`, { token: M, body: { to: 'DOCUMENTS_ACCEPTED', note: stamp } })
  const admissionApproved = await call('POST', `/api/applications/${appId}/transition`, { token: M, body: { to: 'ADMISSION_APPROVED', note: stamp } })
  record('Management accepts documents and approves admission', accepted.status === 200 && admissionApproved.status === 200,
    `${accepted.status}/${accepted.data?.application?.status || accepted.data?.error?.message || ''} → ${admissionApproved.status}/${admissionApproved.data?.application?.status || admissionApproved.data?.error?.message || ''}`)

  const admissionNotice = await call('POST', `/api/applications/${appId}/notices`, { token: M, body: { type: 'ADMISSION' } })
  record('Management issues the admission notice', admissionNotice.status === 200 && admissionNotice.data?.application?.status === 'ADMISSION_NOTICE_ISSUED',
    admissionNotice.data?.notice?.filename || admissionNotice.data?.error?.message)

  const visaPending = await call('POST', `/api/applications/${appId}/transition`, { token: M, body: { to: 'VISA_DOCUMENT_PENDING', note: stamp } })
  const visa = await call('POST', `/api/applications/${appId}/notices`, {
    token: M,
    body: { type: 'VISA_SUPPORT', filename: `JW202-${stamp}.pdf`, dataBase64: pdf.toString('base64') },
  })
  record('Management uploads the visa-support document', visaPending.status === 200 && visa.status === 200 && visa.data?.application?.status === 'VISA_DOCUMENT_READY',
    `${visaPending.status}/${visa.status} ${visa.data?.application?.status || visa.data?.error?.message || ''}`)

  const completed = await call('POST', `/api/applications/${appId}/transition`, { token: M, body: { to: 'COMPLETED', note: stamp } })
  record('Management completes the admission', completed.status === 200 && completed.data.application.status === 'COMPLETED')

  if (!visa.data?.notice?.id) throw new Error(`Visa support notice was not created: ${JSON.stringify(visa.data)}`)
  const visaDownload = await call('GET', `/api/notices/${visa.data.notice.id}/file`, { token: G, binary: true })
  record('Agency downloads the visa-support document', visaDownload.status === 200 && visaDownload.buffer.length > 0, `${visaDownload.buffer?.length} bytes`)

  const agencyDetail = await call('GET', `/api/applications/${appId}`, { token: G })
  const acceptedDocs = (agencyDetail.data.application.documents || []).filter((document) => document.status === 'ACCEPTED').length
  record('Agency sees accepted documents and notices', acceptedDocs >= 5 && agencyDetail.data.application.notices.length === 3,
    `${acceptedDocs} accepted documents, ${agencyDetail.data.application.notices.length} notices`)

  /* ------------------------------- EXPORT ------------------------------ */
  const preview = await call('POST', '/api/exports/preview', { token: M, body: { intakeId: 'INT-2026-09' } })
  const previewHas = (preview.data?.rows || []).some((row) => row.ref === application.data.application.ref)
  record('Management previews the student export', preview.status === 200 && previewHas, `${preview.data?.total} completed students`)

  const generated = await call('POST', '/api/exports', { token: M, body: { intakeId: 'INT-2026-09', note: `E2E ${stamp}` } })
  record('Management generates the export file', [200, 409].includes(generated.status), generated.data?.export?.filename || generated.data?.error?.message)
  if (generated.status === 200) {
    const csv = await call('GET', `/api/exports/${generated.data.export.id}/file`, { token: M, binary: true })
    const text = csv.buffer.toString('utf8')
    const header = text.split('\r\n')[0].replace(/^\uFEFF/, '')
    /* The export follows the real SYCUMAIN import template: student_id,
       first_name, last_name, email. Passport data stays in this system. */
    const correctHeader = header === 'last_name,first_name,email,student_id'
    record('Management downloads the export CSV', csv.status === 200 && correctHeader && /SYCU-\d{4}-\d{6}/.test(text),
      `${csv.buffer.length} bytes, header ${header}`)
  }

  /* -------------------------------- AUDIT ------------------------------ */
  const audit = await call('GET', '/api/audit?pageSize=200', { token: A })
  const actions = new Set((audit.data?.records || []).map((row) => row.action))
  const expectedActions = ['Agency created', 'Agency contract updated', 'Agency suspended', 'Agency reactivated',
    'Admission capacity changed', 'Student application created',
    'Pre-admission notice issued', 'Document uploaded', 'Document accepted', 'Document rejected',
    'Admission notice issued', 'Student export generated']
  /* A repeat run finds the country quota already there, so only require its
     creation record when this run actually created it. */
  if (quotaCreated.status === 200) expectedActions.push('Admission capacity created')
  for (const action of expectedActions) {
    record(`Audit record: ${action}`, actions.has(action))
  }
  const auditHashes = (audit.data?.records || []).every((row) => row.hash && row.prevHash !== row.hash)
  record('Audit hash chain present', auditHashes)

  const dbRow = await get('SELECT status FROM applications WHERE id = ?', [appId])
  const dbAudit = await get('SELECT COUNT(*) AS count FROM audit_log WHERE summary LIKE ?', [`%${stamp}%`])
  const dbDocs = (await get('SELECT COUNT(*) AS count FROM documents WHERE application_id = ?', [appId])).count
  record('Database reflects the completed application', dbRow?.status === 'COMPLETED', `${dbDocs} document versions stored`)
  record('Database holds audit rows for this run', dbAudit.count > 0, `${dbAudit.count} rows`)

  const report = {
    at: now(),
    base: BASE,
    stamp,
    application: { id: appId, ref: application.data.application.ref, passport, status: dbRow?.status },
    agency: { id: newAgency.id, ref: newAgency.ref },
    failed,
    results,
  }
  fs.writeFileSync(path.join(VAR_DIR, 'e2e-dev-results.json'), JSON.stringify(report, null, 2))
  console.log(`\n${results.length - failed}/${results.length} end-to-end checks passed.`)
  await close()
  process.exit(failed ? 1 : 0)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
