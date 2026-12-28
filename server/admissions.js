/* Admissions workflow routes: payments, notice and JW202 issuance, bulk
   issuance, provincial review, arrival and registration, templates and the
   Spring 2027 configuration. Registered by server/api.js. */

import { now, uuid, setting, setSetting, recordAudit, notify } from './store.js'
import * as sql from './sql.js'
import { readStored, storeBuffer, checksum, sniffMime } from './documents.js'
import {
  STATUS_LABELS, parseJson, transition, requiredDocuments, documentProgress, eligibility, jw202Rules,
  jw202StagesRequired, registrationChecklist, today, notifyStudent, studentApplicationOwnedBy,
} from './workflow.js'

const bad = (message, code = 'invalid_request', status = 400) => Object.assign(new Error(message), { status, code })
const notFound = (message = 'Not found.') => Object.assign(new Error(message), { status: 404, code: 'not_found' })
const forbidden = (message = 'You do not have permission for this action.') => Object.assign(new Error(message), { status: 403, code: 'forbidden' })
const STAFF = ['ADMIN', 'MANAGEMENT']
const isStaff = (user) => STAFF.includes(user.role)

async function audit(user, entry) {
  return recordAudit({
    actorId: user.id, actorName: user.name, actorRole: user.role,
    agencyId: user.role === 'AGENCY' ? user.agency_id : entry.agencyId || null, ...entry,
  })
}

async function appRow(id) {
  return sql.get('SELECT a.*, s.full_name, s.passport_no, s.dob, s.nationality, s.family, s.education, s.declarations, m.code AS major_code, m.name_en AS major_name, i.label_en AS intake_label, ag.name AS agency_name FROM applications a JOIN students s ON s.id = a.student_id JOIN majors m ON m.id = a.major_id JOIN intakes i ON i.id = a.intake_id LEFT JOIN agencies ag ON ag.id = a.agency_id WHERE a.id = ?', [id])
}

async function appFor(user, id) {
  const row = await appRow(id)
  if (!row) throw notFound('Application not found.')
  if (user.role === 'AGENCY' && row.agency_id !== user.agency_id) throw notFound('Application not found.')
  if (user.role === 'STUDENT' && !(await studentApplicationOwnedBy(row.id, user.id))) throw notFound('Application not found.')
  return row
}

const fileKind = (buffer) => {
  const sniffed = sniffMime(buffer)
  if (sniffed) return sniffed
  if (buffer.subarray(0, 2).toString('latin1') === 'PK') {
    const name = buffer.subarray(0, 2000).toString('latin1')
    if (name.includes('word/')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    if (name.includes('xl/')) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  }
  return null
}

const paymentOut = (row) => ({
  id: row.id, applicationId: row.application_id, kind: row.kind, stage: row.stage || null,
  amount: row.amount, currency: row.currency, purpose: row.purpose, dueOn: row.due_on,
  status: row.status, reference: row.reference || null, requestedBy: row.requested_by, requestedAt: row.requested_at,
  confirmedBy: row.confirmed_by || null, confirmedAt: row.confirmed_at || null, rejectReason: row.reject_reason || null,
  feeSnapshot: parseJson(row.fee_snapshot, null),
  instructions: parseJson(row.instructions_snapshot, null),
  submissions: [],
})

async function paymentWithProofs(row) {
  const out = paymentOut(row)
  out.submissions = (await sql.all('SELECT id, filename, mime, size, reference, paid_on, amount, note, submitted_by, submitted_at, status, reviewed_by, reviewed_at, review_reason FROM payment_submissions WHERE payment_request_id = ? ORDER BY submitted_at DESC', [row.id]))
    .map((s) => ({
      id: s.id, filename: s.filename, mime: s.mime, size: s.size, reference: s.reference, paidOn: s.paid_on,
      amount: s.amount, note: s.note, submittedBy: s.submitted_by, submittedAt: s.submitted_at,
      status: s.status, reviewedBy: s.reviewed_by, reviewedAt: s.reviewed_at, reviewReason: s.review_reason,
    }))
  return out
}

export async function paymentsFor(applicationId) {
  const rows = await sql.all('SELECT * FROM payment_requests WHERE application_id = ? ORDER BY requested_at DESC', [applicationId])
  return Promise.all(rows.map(paymentWithProofs))
}

async function paymentAccount() {
  return setting('paymentAccount', { configured: false })
}

async function noticeView(row) {
  const app = await appRow(row.application_id)
  return {
    id: row.id, applicationId: row.application_id, type: row.type, stage: row.stage || 'MAIN', version: row.version,
    filename: row.filename, issuedBy: row.issued_by, issuedAt: row.issued_at, issueDate: row.issue_date || null,
    expiresOn: row.expires_on || null, status: row.status || 'ISSUED', snapshot: parseJson(row.snapshot, null),
    ref: app?.ref, studentName: app?.full_name,
  }
}

async function nextVersion(applicationId, type) {
  return ((await sql.get('SELECT MAX(version) AS version FROM notices WHERE application_id = ? AND type = ?', [applicationId, type])).version || 0) + 1
}

async function insertNotice({ user, row, type, stage, buffer, filename, issueDate, expiresOn, snapshot }) {
  const version = await nextVersion(row.id, type)
  const storageKey = storeBuffer(buffer)
  const noticeId = uuid()
  await sql.run(`INSERT INTO notices (id, application_id, type, version, filename, storage_key, sha256, issued_by, issued_at, snapshot, stage, issue_date, expires_on, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ISSUED')`,
  [noticeId, row.id, type, version, filename, storageKey, checksum(buffer), user.id, now(), JSON.stringify(snapshot || {}), stage, issueDate, expiresOn || null])
  return { id: noticeId, version }
}

/* Issue one official notice. Automatic generation from a template is disabled
   until the approved official templates are installed and verified. Staff
   upload the signed PDF or image. JW202 uses type VISA_SUPPORT with a stage. */
export async function issueNotice(args) {
  return sql.tx(() => issueNoticeCore(args))
}

async function issueNoticeCore({ user, row, type, stage = null, dataBase64, filename, issueDate, expiresOn, checkStatus = true }) {
  if (!isStaff(user)) throw forbidden()
  type = String(type || '').toUpperCase()
  const rules = await jw202Rules()
  const day = today()
  const issue = /^\d{4}-\d{2}-\d{2}$/.test(String(issueDate || '')) ? issueDate : day
  const major = await sql.get('SELECT * FROM majors WHERE id = ?', [row.major_id])
  const student = await sql.get('SELECT * FROM students WHERE id = ?', [row.student_id])
  const templateType = type === 'PRE_ADMISSION' || type === 'ADMISSION'
  let buffer
  let mime = 'application/pdf'
  if (dataBase64) {
    buffer = Buffer.from(String(dataBase64), 'base64')
    if (!buffer.length) throw bad('The file is empty.', 'empty_file')
    mime = sniffMime(buffer)
    if (!['application/pdf', 'image/jpeg', 'image/png'].includes(mime)) throw bad('Notices must be PDF, JPEG or PNG files.', 'unsupported_file', 415)
    if (buffer.length > 20 * 1024 * 1024) throw bad('Notice files must be 20 MB or smaller.', 'file_too_large', 413)
  } else if (templateType) {
    throw bad('Automatic notice generation is disabled until the approved official templates are installed and verified. Upload the official signed notice file (PDF or image).', 'official_template_required', 409)
  } else {
    throw bad('Upload the official notice file (PDF or image).', 'file_required')
  }
  const defaultName = templateType ? `${type.toLowerCase().replace('_', '-')}-${row.ref}.pdf` : `notice-${type.toLowerCase()}.pdf`
  const name = String(filename || defaultName).replace(/[^\w.-]/g, '_').slice(0, 160)
  const snapshot = { ref: row.ref, student: student?.full_name, major: major?.name_en, intake: row.intake_label, issuedOn: issue, template: 'UPLOADED' }

  if (type === 'PRE_ADMISSION') {
    if (checkStatus && row.status !== 'INITIAL_ACCEPTED') throw bad(`A pre-admission notice can be issued after initial acceptance, not from ${STATUS_LABELS[row.status]}.`, 'invalid_transition', 409)
    if (expiresOn && !/^\d{4}-\d{2}-\d{2}$/.test(expiresOn)) throw bad('The expiry date is not valid.')
    const expiry = expiresOn || new Date(new Date(issue + 'T00:00:00Z').getTime() + (Number(rules.preAdmissionValidityDays) || 15) * 86400000).toISOString().slice(0, 10)
    const notice = await insertNotice({ user, row, type: 'PRE_ADMISSION', stage: 'MAIN', buffer, filename: name, issueDate: issue, expiresOn: expiry, snapshot })
    await sql.run('UPDATE applications SET pre_admission_notice_id = ?, updated_at = ? WHERE id = ?', [notice.id, now(), row.id])
    await audit(user, { action: 'Pre-admission notice issued', entityType: 'application', entityId: row.id, agencyId: row.agency_id, summary: `${row.ref} · version ${notice.version} · valid to ${expiry}` })
    if (checkStatus) {
      await transition({ application: row, to: 'PRE_ADMISSION_ISSUED', user, note: `Pre-admission notice v${notice.version} issued`, system: true })
      await notify({ audience: 'AGENCY', agencyId: row.agency_id, type: 'PRE_ADMISSION_ISSUED', title: 'Pre-admission notice available', body: `${row.ref} · ${student?.full_name} · valid to ${expiry}`, entityType: 'application', entityId: row.id })
    }
    return { notice: await noticeView(await sql.get('SELECT * FROM notices WHERE id = ?', [notice.id])) }
  }

  if (type === 'ADMISSION') {
    if (checkStatus && row.status !== 'ADMISSION_APPROVED') throw bad(`An admission notice can be issued after formal admission, not from ${STATUS_LABELS[row.status]}.`, 'invalid_transition', 409)
    const notice = await insertNotice({ user, row, type: 'ADMISSION', stage: 'MAIN', buffer, filename: name, issueDate: issue, expiresOn: null, snapshot })
    await sql.run('UPDATE applications SET admission_notice_id = ?, updated_at = ? WHERE id = ?', [notice.id, now(), row.id])
    await audit(user, { action: 'Admission notice issued', entityType: 'application', entityId: row.id, agencyId: row.agency_id, summary: `${row.ref} · version ${notice.version}` })
    if (checkStatus) {
      await transition({ application: row, to: 'ADMISSION_NOTICE_ISSUED', user, note: `Admission notice v${notice.version} issued`, system: true })
      await notify({ audience: 'AGENCY', agencyId: row.agency_id, type: 'ADMISSION_NOTICE_ISSUED', title: 'Admission notice available', body: `${row.ref} · ${student?.full_name}`, entityType: 'application', entityId: row.id })
    }
    return { notice: await noticeView(await sql.get('SELECT * FROM notices WHERE id = ?', [notice.id])) }
  }

  if (type === 'JW202' || type === 'VISA_SUPPORT') {
    if (checkStatus && row.status !== 'JW202_PROCESSING') throw bad(`JW202 documents are uploaded during JW202 processing, not from ${STATUS_LABELS[row.status]}.`, 'invalid_transition', 409)
    const stages = await jw202StagesRequired(major)
    const current = await appRow(row.id)
    let target = String(stage || '').toUpperCase()
    if (!['JW202_STAGE_1', 'JW202_STAGE_2'].includes(target)) target = stages > 1 && current.jw202_stage1_issued_at ? 'JW202_STAGE_2' : 'JW202_STAGE_1'
    if (target === 'JW202_STAGE_2' && stages < 2) throw bad('This major needs only one JW202.', 'invalid_stage')
    if (target === 'JW202_STAGE_1' && current.jw202_stage1_issued_at) throw bad('JW202 Stage 1 is already on file. Upload Stage 2.', 'duplicate_stage', 409)
    if (target === 'JW202_STAGE_1' && stages > 1) {
      const student = await sql.get('SELECT * FROM students WHERE id = ?', [row.student_id])
      const progress = await documentProgress(row)
      const pending = progress.filter((item) => item.required && !(item.document && item.document.status === 'ACCEPTED'))
      if (checkStatus && pending.length) throw bad(`Accept every required document before JW202 Stage 1 is issued. Pending: ${pending.map((item) => item.code).join(', ')}.`, 'documents_outstanding', 409)
    }
    if (target === 'JW202_STAGE_2') {
      if (!current.jw202_stage1_issued_at) throw bad('Issue JW202 Stage 1 first.', 'stage_order', 409)
      const paid = await sql.get("SELECT id FROM payment_requests WHERE application_id = ? AND kind = 'TUITION_STAGE1' AND status = 'CONFIRMED'", [row.id])
      if (!paid) throw bad('The first tuition payment (1.5 years) must be confirmed before JW202 Stage 2 is issued.', 'payment_required', 409)
    }
    const notice = await insertNotice({ user, row, type: 'VISA_SUPPORT', stage: target, buffer, filename: name, issueDate: issue, expiresOn: null, snapshot: { ...snapshot, stage: target } })
    if (target === 'JW202_STAGE_1' && stages > 1) {
      await sql.run('UPDATE applications SET jw202_stage1_issued_at = ?, updated_at = ? WHERE id = ?', [now(), now(), row.id])
      await audit(user, { action: 'JW202 Stage 1 issued', entityType: 'application', entityId: row.id, agencyId: row.agency_id, summary: `${row.ref} · 0.5-year Chinese language stage · version ${notice.version}` })
      await sql.run(`INSERT INTO application_events (application_id, at, actor_id, actor_name, actor_role, action, from_status, to_status, note)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [row.id, now(), user.id, user.name, user.role, 'JW202 Stage 1 issued', row.status, row.status, '0.5-year Chinese language stage'])
      await notify({ audience: 'AGENCY', agencyId: row.agency_id, type: 'JW202_ISSUED', title: 'JW202 Stage 1 available', body: `${row.ref} · ${student?.full_name}`, entityType: 'application', entityId: row.id })
      if (!(await sql.get("SELECT id FROM payment_requests WHERE application_id = ? AND kind = 'TUITION_STAGE1'", [row.id]))) {
        const payment = await createPaymentRequest({ user, row, kind: 'TUITION_STAGE1', purpose: 'First 1.5 years: tuition, accommodation and insurance' })
        await notifyStudent(row, {
          type: 'PAYMENT_REQUESTED', title: 'Payment requested',
          body: `${row.ref} · ${payment.amount} ${payment.currency} · due ${payment.dueOn}`,
        })
      }
      return { notice: await noticeView(await sql.get('SELECT * FROM notices WHERE id = ?', [notice.id])), jw202Stage: 1, jw202Complete: false }
    }
    await sql.run('UPDATE applications SET jw202_stage1_issued_at = COALESCE(jw202_stage1_issued_at, ?), jw202_stage2_issued_at = CASE WHEN ? = \'JW202_STAGE_2\' THEN ? ELSE jw202_stage2_issued_at END, updated_at = ? WHERE id = ?',
      [now(), target, now(), now(), row.id])
    await audit(user, { action: `JW202 ${target === 'JW202_STAGE_2' ? 'Stage 2' : ''} issued`.trim(), entityType: 'application', entityId: row.id, agencyId: row.agency_id, summary: `${row.ref} · version ${notice.version}` })
    await transition({ application: await appRow(row.id), to: 'JW202_ISSUED', user, note: target === 'JW202_STAGE_2' ? 'JW202 Stage 2 (four-year undergraduate stage) issued' : 'JW202 issued', system: true })
    await notify({ audience: 'AGENCY', agencyId: row.agency_id, type: 'JW202_ISSUED', title: target === 'JW202_STAGE_2' ? 'JW202 Stage 2 available' : 'JW202 available', body: `${row.ref} · ${student?.full_name}`, entityType: 'application', entityId: row.id })
    return { notice: await noticeView(await sql.get('SELECT * FROM notices WHERE id = ?', [notice.id])), jw202Stage: target === 'JW202_STAGE_2' ? 2 : 1, jw202Complete: true }
  }
  throw bad('Choose a notice type: PRE_ADMISSION, ADMISSION or JW202.')
}

async function computeAmount({ kind, major, fees, explicit }) {
  if (explicit !== undefined && explicit !== null && explicit !== '') {
    const amount = Number(explicit)
    if (!Number.isFinite(amount) || amount <= 0) throw bad('Enter a valid payment amount.')
    return Math.round(amount)
  }
  if (kind === 'APPLICATION_FEE') return Number(fees.applicationFee?.amount ?? 1000)
  const entry = fees.tuition?.[major.code] || (major.degree === 'Undergraduate' ? fees.tuition?.UNDERGRADUATE : null)
  if (!entry) throw bad('Configure the fee for this major first.', 'fee_missing', 409)
  if (kind === 'TUITION_STAGE1') {
    const years = Number(fees.undergraduate?.firstPaymentYears || 1.5)
    return Math.round(entry.payable * years)
  }
  if (kind === 'TUITION_FINAL') return Math.round(entry.payable)
  throw bad('Enter the amount and purpose for another payment.')
}

export async function createPaymentRequest({ user, row, kind, amount, dueOn, purpose, stage = null }) {
  kind = String(kind || 'APPLICATION_FEE').toUpperCase()
  if (!['APPLICATION_FEE', 'TUITION_STAGE1', 'TUITION_FINAL', 'OTHER'].includes(kind)) throw bad('Choose a payment kind.')
  const fees = await setting('fees', {})
  const account = await paymentAccount()
  if (!account.configured) throw bad('Set the official payment account in Admissions setup before you request a payment.', 'payment_account_missing', 409)
  const major = await sql.get('SELECT * FROM majors WHERE id = ?', [row.major_id])
  const final = await computeAmount({ kind, major, fees, explicit: amount })
  const entry = fees.tuition?.[major.code] || fees.tuition?.UNDERGRADUATE || {}
  const purposeText = String(purpose || '').trim() || {
    APPLICATION_FEE: 'Application fee / admission deposit (RMB 1,000). Non-refundable. Deducted from tuition after registration.',
    TUITION_STAGE1: `First payment before arrival: ${fees.undergraduate?.firstPaymentYears || 1.5} years of tuition, accommodation and insurance.`,
    TUITION_FINAL: 'Tuition and insurance for the study period.',
  }[kind] || 'Payment requested by the institution.'
  const due = /^\d{4}-\d{2}-\d{2}$/.test(String(dueOn || '')) ? dueOn : new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10)
  const id = uuid()
  await sql.run(`INSERT INTO payment_requests (id, application_id, kind, stage, amount, currency, purpose, due_on, fee_snapshot, instructions_snapshot, status, requested_by, requested_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'REQUESTED', ?, ?, ?)`,
  [id, row.id, kind, stage, final, fees.currency || 'CNY', purposeText, due,
    JSON.stringify({ majorCode: major.code, tuition: entry.tuition ?? null, scholarship: entry.scholarship ?? null, payable: entry.payable ?? null, period: entry.period || null, insurance: fees.insurance ?? null, applicationFee: fees.applicationFee?.amount ?? null, firstPaymentYears: kind === 'TUITION_STAGE1' ? (fees.undergraduate?.firstPaymentYears || 1.5) : null }),
    JSON.stringify(account), user.id, now(), now()])
  await audit(user, { action: 'Payment requested', entityType: 'payment', entityId: id, agencyId: row.agency_id, summary: `${row.ref} · ${kind} · ${final} ${fees.currency || 'CNY'}` })
  return paymentWithProofs(await sql.get('SELECT * FROM payment_requests WHERE id = ?', [id]))
}

export async function recordPaymentRequestRoute({ user, row, body }) {
  if (!isStaff(user)) throw forbidden()
  return sql.tx(async () => {
    if (row.status !== 'PRE_ADMISSION_ISSUED' && body.kind !== 'TUITION_STAGE1' && body.kind !== 'TUITION_FINAL' && body.kind !== 'OTHER') {
      throw bad(`An application fee can be requested after the pre-admission notice, not from ${STATUS_LABELS[row.status]}.`, 'invalid_transition', 409)
    }
    const existing = await sql.get("SELECT id FROM payment_requests WHERE application_id = ? AND kind = ? AND status <> 'CANCELLED'", [row.id, String(body.kind || 'APPLICATION_FEE').toUpperCase()])
    if (existing && body.kind !== 'OTHER') throw bad('That payment request already exists for this student.', 'duplicate_payment', 409)
    const request = await createPaymentRequest({ user, row, kind: body.kind, amount: body.amount, dueOn: body.dueOn, purpose: body.purpose })
    if (row.status === 'PRE_ADMISSION_ISSUED') {
      await transition({ application: row, to: 'PAYMENT_REQUIRED', user, note: `Payment requested: ${request.purpose}`, system: true })
    } else {
      await notifyStudent(row, {
        type: 'PAYMENT_REQUESTED', title: 'Payment requested',
        body: `${row.ref} · ${request.amount} ${request.currency} · due ${request.dueOn}`,
      })
    }
    if (row.agency_id) {
      await notify({ audience: 'AGENCY', agencyId: row.agency_id, type: 'PAYMENT_REQUESTED', title: 'Payment requested', body: `${row.ref} · ${request.amount} ${request.currency} · due ${request.dueOn}`, entityType: 'application', entityId: row.id })
    }
    return { payment: request }
  })
}

export function admissionRoutes(route) {
  /* ----------------------------- configuration ---------------------------- */
  route('GET', /^\/admissions\/config$/, async ({ user }) => {
    const keys = ['countryPolicy', 'eligibility', 'fees', 'paymentAccount', 'workflow', 'documentRules']
    const settings = {}
    for (const key of keys) {
      if (key === 'paymentAccount' && !isStaff(user)) continue
      settings[key] = await setting(key, {})
    }
    const templates = !isStaff(user)
      ? await sql.all('SELECT * FROM templates WHERE published = 1 ORDER BY category, title_en', [])
      : await sql.all('SELECT * FROM templates ORDER BY category, title_en', [])
    return {
      settings,
      canEdit: isStaff(user),
      templates: templates.map((row) => ({
        id: row.id, titleEn: row.title_en, titleZh: row.title_zh, category: row.category, filename: row.filename,
        mime: row.mime, size: row.size, version: row.version, published: Boolean(row.published), uploadedAt: row.uploaded_at, notes: row.notes,
      })),
    }
  })

  /* ------------------------------- templates ------------------------------ */
  route('GET', /^\/templates$/, async ({ user }) => {
    const rows = !isStaff(user)
      ? await sql.all('SELECT * FROM templates WHERE published = 1 ORDER BY category, title_en', [])
      : await sql.all('SELECT * FROM templates ORDER BY category, title_en', [])
    return {
      templates: rows.map((row) => ({
        id: row.id, titleEn: row.title_en, titleZh: row.title_zh, category: row.category, filename: row.filename,
        mime: row.mime, size: row.size, version: row.version, published: Boolean(row.published), uploadedAt: row.uploaded_at, notes: row.notes,
      })),
    }
  })

  route('POST', /^\/templates$/, async ({ user, body }) => {
    if (!isStaff(user)) throw forbidden()
    if (!String(body.titleEn || '').trim()) throw bad('Give the template a title.')
    if (!body.dataBase64) throw bad('Choose a file to upload.')
    const buffer = Buffer.from(String(body.dataBase64), 'base64')
    const mime = fileKind(buffer)
    const allowed = ['application/pdf', 'image/jpeg', 'image/png', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']
    if (!mime || !allowed.includes(mime)) throw bad('Templates may be PDF, image, DOCX or XLSX.', 'unsupported_file', 415)
    if (buffer.length > 20 * 1024 * 1024) throw bad('Templates must be 20 MB or smaller.', 'file_too_large', 413)
    const id = uuid()
    await sql.run(`INSERT INTO templates (id, title_en, title_zh, category, filename, mime, size, sha256, storage_key, version, published, uploaded_by, uploaded_at, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
    [id, body.titleEn.trim(), body.titleZh || null, body.category || 'Application', String(body.filename || 'template.pdf').replace(/[^\w.-]/g, '_').slice(0, 160), mime, buffer.length, checksum(buffer), storeBuffer(buffer), body.published === false ? 0 : 1, user.id, now(), body.notes || null])
    await audit(user, { action: 'Template uploaded', entityType: 'template', entityId: id, summary: body.titleEn })
    return { template: await sql.get('SELECT * FROM templates WHERE id = ?', [id]) }
  })

  route('PATCH', /^\/templates\/([\w-]+)$/, async ({ user, params, body }) => {
    if (!isStaff(user)) throw forbidden()
    const row = await sql.get('SELECT * FROM templates WHERE id = ?', [params[0]])
    if (!row) throw notFound('Template not found.')
    await sql.run('UPDATE templates SET title_en = ?, title_zh = ?, category = ?, published = ?, notes = ? WHERE id = ?',
      [body.titleEn ?? row.title_en, body.titleZh ?? row.title_zh, body.category ?? row.category, body.published === undefined ? row.published : (body.published ? 1 : 0), body.notes ?? row.notes, row.id])
    await audit(user, { action: 'Template updated', entityType: 'template', entityId: row.id, summary: `${row.title_en}` })
    return { template: await sql.get('SELECT * FROM templates WHERE id = ?', [row.id]) }
  })

  route('POST', /^\/templates\/([\w-]+)\/version$/, async ({ user, params, body }) => {
    if (!isStaff(user)) throw forbidden()
    const row = await sql.get('SELECT * FROM templates WHERE id = ?', [params[0]])
    if (!row) throw notFound('Template not found.')
    if (!body.dataBase64) throw bad('Choose a file to upload.')
    const buffer = Buffer.from(String(body.dataBase64), 'base64')
    const mime = fileKind(buffer)
    if (!mime) throw bad('Unsupported template file.', 'unsupported_file', 415)
    await sql.run('UPDATE templates SET filename = ?, mime = ?, size = ?, sha256 = ?, storage_key = ?, version = version + 1, uploaded_by = ?, uploaded_at = ? WHERE id = ?',
      [String(body.filename || row.filename).replace(/[^\w.-]/g, '_').slice(0, 160), mime, buffer.length, checksum(buffer), storeBuffer(buffer), user.id, now(), row.id])
    await audit(user, { action: 'Template replaced', entityType: 'template', entityId: row.id, summary: `${row.title_en} · version ${row.version + 1}` })
    return { template: await sql.get('SELECT * FROM templates WHERE id = ?', [row.id]) }
  })

  route('GET', /^\/templates\/([\w-]+)\/file$/, async ({ user, params }) => {
    const row = await sql.get('SELECT * FROM templates WHERE id = ?', [params[0]])
    if (!row) throw notFound('Template not found.')
    if (!isStaff(user) && !row.published) throw notFound('Template not found.')
    const buffer = readStored(row.storage_key)
    if (!buffer) throw notFound('The stored file is missing.')
    return { file: { buffer, filename: row.filename, mime: row.mime } }
  })

  /* -------------------------------- payments ------------------------------ */
  route('GET', /^\/payments$/, async ({ user, query }) => {
    const where = []
    const params = []
    if (user.role === 'AGENCY') { where.push('a.agency_id = ?'); params.push(user.agency_id) }
    else if (user.role === 'STUDENT') {
      where.push('a.id IN (SELECT application_id FROM student_requests WHERE user_id = ? AND application_id IS NOT NULL)')
      params.push(user.id)
    } else if (query.agencyId) { where.push('a.agency_id = ?'); params.push(query.agencyId) }
    if (query.status && query.status !== 'ALL') { where.push('p.status = ?'); params.push(query.status) }
    const rows = await sql.all(`SELECT p.*, a.ref, a.status AS app_status, a.agency_id, s.full_name, m.name_en AS major_name, ag.name AS agency_name
      FROM payment_requests p JOIN applications a ON a.id = p.application_id JOIN students s ON s.id = a.student_id
      JOIN majors m ON m.id = a.major_id LEFT JOIN agencies ag ON ag.id = a.agency_id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY p.requested_at DESC LIMIT 200`, [...params])
    return {
      payments: await Promise.all(rows.map(async (row) => ({
        ...(await paymentWithProofs(row)), ref: row.ref, appStatus: row.app_status, studentName: row.full_name,
        major: row.major_name, agencyName: row.agency_name || null, agencyId: row.agency_id || null,
      }))),
    }
  })

  route('POST', /^\/applications\/([\w-]+)\/payment-requests$/, async ({ user, params, body }) => {
    const row = await appFor(user, params[0])
    return recordPaymentRequestRoute({ user, row, body })
  })

  route('POST', /^\/payments\/([\w-]+)\/proof$/, async ({ user, params, body }) => {
    if (!['AGENCY', 'STUDENT'].includes(user.role)) throw forbidden('Applicants submit payment proof.')
    return sql.tx(async () => {
      const request = await sql.get(`SELECT * FROM payment_requests WHERE id = ?${sql.forUpdate()}`, [params[0]])
      if (!request) throw notFound('Payment request not found.')
      const row = await appFor(user, request.application_id)
      if (!['REQUESTED', 'REJECTED'].includes(request.status)) throw bad('This payment request is not open for a new proof.', 'invalid_payment_state', 409)
      if (!body.dataBase64) throw bad('Choose the payment screenshot or receipt.')
      const buffer = Buffer.from(String(body.dataBase64), 'base64')
      const mime = sniffMime(buffer)
      if (!['application/pdf', 'image/jpeg', 'image/png'].includes(mime)) throw bad('Payment proof must be a PDF, JPEG or PNG file.', 'unsupported_file', 415)
      if (buffer.length > 10 * 1024 * 1024) throw bad('Payment proof must be 10 MB or smaller.', 'file_too_large', 413)
      if (!String(body.reference || '').trim()) throw bad('Enter the payment reference.')
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(body.paidOn || ''))) throw bad('Enter the payment date.')
      const changed = await sql.run("UPDATE payment_requests SET status = 'PROOF_SUBMITTED', reference = ?, updated_at = ? WHERE id = ? AND status IN ('REQUESTED', 'REJECTED')", [String(body.reference).trim(), now(), request.id])
      if (changed.changes !== 1) throw bad('This payment request is not open for a new proof.', 'invalid_payment_state', 409)
      const submissionId = uuid()
      await sql.run(`INSERT INTO payment_submissions (id, payment_request_id, application_id, filename, mime, size, sha256, storage_key, reference, paid_on, amount, note, submitted_by, submitted_at, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SUBMITTED')`,
      [submissionId, request.id, row.id, String(body.filename || 'payment-proof').replace(/[^\w.-]/g, '_').slice(0, 160), mime, buffer.length, checksum(buffer), storeBuffer(buffer),
        String(body.reference).trim(), body.paidOn, Number.isFinite(Number(body.amount)) && body.amount !== '' && body.amount !== null ? Math.round(Number(body.amount)) : null, String(body.note || '').trim() || null, user.id, now()])
      await sql.run(`INSERT INTO application_events (application_id, at, actor_id, actor_name, actor_role, action, from_status, to_status, note)
        VALUES (?, ?, ?, ?, ?, 'Payment proof submitted', ?, ?, ?)`, [row.id, now(), user.id, user.name, user.role, row.status, row.status, `${request.kind}: ${body.reference}`])
      await audit(user, { action: 'Payment proof submitted', entityType: 'payment', entityId: request.id, agencyId: row.agency_id, summary: `${row.ref} · ${request.kind} · ref ${body.reference}` })
      await notify({ audience: 'STAFF', type: 'PAYMENT_PROOF', title: 'Payment proof submitted', body: `${row.ref} · ${row.full_name} · ${request.amount} ${request.currency}`, entityType: 'application', entityId: row.id, agencyId: row.agency_id })
      if (row.status === 'PAYMENT_REQUIRED' && request.kind === 'APPLICATION_FEE') {
        await transition({ application: row, to: 'PAYMENT_SUBMITTED', user, note: `Payment proof submitted: ${body.reference}`, system: true })
      }
      return { payment: await paymentWithProofs(await sql.get('SELECT * FROM payment_requests WHERE id = ?', [request.id])) }
    })
  })

  route('GET', /^\/payments\/([\w-]+)\/proof\/file$/, async ({ user, params, query }) => {
    const request = await sql.get('SELECT * FROM payment_requests WHERE id = ?', [params[0]])
    if (!request) throw notFound('Payment request not found.')
    const row = await appFor(user, request.application_id)
    const submission = query.submissionId
      ? await sql.get('SELECT * FROM payment_submissions WHERE id = ? AND payment_request_id = ?', [query.submissionId, request.id])
      : await sql.get('SELECT * FROM payment_submissions WHERE payment_request_id = ? ORDER BY submitted_at DESC LIMIT 1', [request.id])
    if (!submission) throw notFound('No payment proof was submitted.')
    const buffer = readStored(submission.storage_key)
    if (!buffer) throw notFound('The stored file is missing.')
    await audit(user, { action: 'Payment proof viewed', entityType: 'payment', entityId: request.id, agencyId: row.agency_id, summary: `${row.ref}: ${submission.filename}` })
    return { file: { buffer, filename: submission.filename, mime: submission.mime, inline: query.preview === '1' } }
  })

  route('POST', /^\/payments\/([\w-]+)\/confirm$/, async ({ user, params, body }) => {
    if (!isStaff(user)) throw forbidden('Only Admin or Management can confirm a payment.')
    return sql.tx(async () => {
      const request = await sql.get(`SELECT * FROM payment_requests WHERE id = ?${sql.forUpdate()}`, [params[0]])
      if (!request) throw notFound('Payment request not found.')
      const row = await appFor(user, request.application_id)
      if (request.status !== 'PROOF_SUBMITTED') throw bad('There is no submitted payment proof to confirm.', 'invalid_payment_state', 409)
      const submission = await sql.get('SELECT * FROM payment_submissions WHERE payment_request_id = ? ORDER BY submitted_at DESC LIMIT 1', [request.id])
      if (!submission) throw bad('There is no submitted payment proof to confirm.', 'invalid_payment_state', 409)
      const changed = await sql.run("UPDATE payment_requests SET status = 'CONFIRMED', confirmed_by = ?, confirmed_at = ?, reject_reason = NULL, updated_at = ? WHERE id = ? AND status = 'PROOF_SUBMITTED'", [user.id, now(), now(), request.id])
      if (changed.changes !== 1) throw bad('There is no submitted payment proof to confirm.', 'invalid_payment_state', 409)
      await sql.run("UPDATE payment_submissions SET status = 'CONFIRMED', reviewed_by = ?, reviewed_at = ?, review_reason = ? WHERE id = ?", [user.id, now(), body.note || null, submission.id])
      await sql.run(`INSERT INTO application_events (application_id, at, actor_id, actor_name, actor_role, action, from_status, to_status, note)
        VALUES (?, ?, ?, ?, ?, 'Payment confirmed', ?, ?, ?)`, [row.id, now(), user.id, user.name, user.role, row.status, row.status, `${request.kind}: ${request.amount} ${request.currency}`])
      await audit(user, { action: 'Payment confirmed', entityType: 'payment', entityId: request.id, agencyId: row.agency_id, summary: `${row.ref} · ${request.kind} · ${request.amount} ${request.currency}`, reason: body.note || null })
      if (row.agency_id) {
        await notify({ audience: 'AGENCY', agencyId: row.agency_id, type: 'PAYMENT_CONFIRMED', title: 'Payment confirmed', body: `${row.ref} · ${request.kind} · ${request.amount} ${request.currency}`, entityType: 'application', entityId: row.id })
      }
      if (row.status === 'PAYMENT_SUBMITTED' && request.kind === 'APPLICATION_FEE') {
        await transition({ application: row, to: 'PAYMENT_CONFIRMED', user, note: 'Application fee payment confirmed', system: true })
      } else {
        await notifyStudent(row, {
          type: 'PAYMENT_CONFIRMED', title: 'Payment confirmed',
          body: `${row.ref} · ${request.kind} · ${request.amount} ${request.currency}`,
        })
      }
      return { payment: await paymentWithProofs(await sql.get('SELECT * FROM payment_requests WHERE id = ?', [request.id])) }
    })
  })

  route('POST', /^\/payments\/([\w-]+)\/reject$/, async ({ user, params, body }) => {
    if (!isStaff(user)) throw forbidden('Only Admin or Management can reject a payment.')
    const reason = String(body.reason || '').trim()
    if (!reason) throw bad('Add a reason for the rejection. The agency will see it.', 'reason_required')
    return sql.tx(async () => {
      const request = await sql.get(`SELECT * FROM payment_requests WHERE id = ?${sql.forUpdate()}`, [params[0]])
      if (!request) throw notFound('Payment request not found.')
      const row = await appFor(user, request.application_id)
      if (request.status !== 'PROOF_SUBMITTED') throw bad('There is no submitted payment proof to reject.', 'invalid_payment_state', 409)
      const submission = await sql.get('SELECT * FROM payment_submissions WHERE payment_request_id = ? ORDER BY submitted_at DESC LIMIT 1', [request.id])
      if (!submission) throw bad('There is no submitted payment proof to reject.', 'invalid_payment_state', 409)
      const changed = await sql.run("UPDATE payment_requests SET status = 'REJECTED', reject_reason = ?, updated_at = ? WHERE id = ? AND status = 'PROOF_SUBMITTED'", [reason, now(), request.id])
      if (changed.changes !== 1) throw bad('There is no submitted payment proof to reject.', 'invalid_payment_state', 409)
      await sql.run("UPDATE payment_submissions SET status = 'REJECTED', reviewed_by = ?, reviewed_at = ?, review_reason = ? WHERE id = ?", [user.id, now(), reason, submission.id])
      await sql.run(`INSERT INTO application_events (application_id, at, actor_id, actor_name, actor_role, action, from_status, to_status, note)
        VALUES (?, ?, ?, ?, ?, 'Payment rejected', ?, ?, ?)`, [row.id, now(), user.id, user.name, user.role, row.status, row.status, `${request.kind}: ${reason}`])
      await audit(user, { action: 'Payment rejected', entityType: 'payment', entityId: request.id, agencyId: row.agency_id, summary: `${row.ref} · ${request.kind}`, reason })
      if (row.agency_id) {
        await notify({ audience: 'AGENCY', agencyId: row.agency_id, type: 'PAYMENT_REJECTED', title: 'Payment rejected', body: `${row.ref} · ${reason}`, entityType: 'application', entityId: row.id })
      }
      if (row.status === 'PAYMENT_SUBMITTED') {
        await transition({ application: row, to: 'PAYMENT_REQUIRED', user, note: `Payment rejected: ${reason}`, system: true })
      }
      await notifyStudent(row, {
        type: 'PAYMENT_REJECTED', title: 'Payment rejected',
        body: `${row.ref} · ${reason}`,
      })
      return { payment: await paymentWithProofs(await sql.get('SELECT * FROM payment_requests WHERE id = ?', [request.id])) }
    })
  })

  /* --------------------------- staff workflow steps ----------------------- */
  route('POST', /^\/applications\/([\w-]+)\/eligibility-override$/, async ({ user, params, body }) => {
    if (!isStaff(user)) throw forbidden()
    const row = await appFor(user, params[0])
    const reason = String(body.reason || '').trim()
    const approvalRef = String(body.approvalRef || '').trim()
    if (!reason || !approvalRef) throw bad('Record the approval reference and the reason for the exception.', 'reason_required')
    const override = { approved: true, approvedBy: user.id, approvedByName: user.name, approvedAt: now(), reason, approvalRef }
    await sql.run('UPDATE applications SET eligibility_override = ?, updated_at = ? WHERE id = ?', [JSON.stringify(override), now(), row.id])
    await audit(user, { action: 'Eligibility exception approved', entityType: 'application', entityId: row.id, agencyId: row.agency_id, summary: `${row.ref}: ${reason}`, reason: `${approvalRef} · ${reason}` })
    return { eligibilityOverride: override }
  })

  route('POST', /^\/applications\/([\w-]+)\/provincial-review$/, async ({ user, params, body }) => {
    if (!isStaff(user)) throw forbidden()
    return sql.tx(async () => {
      const row = await appFor(user, params[0])
      await sql.get(`SELECT id FROM applications WHERE id = ?${sql.forUpdate()}`, [row.id])
      const decision = String(body.decision || '').toUpperCase()
      if (!['APPROVED', 'REJECTED'].includes(decision)) throw bad('Choose approved or rejected.')
      if (row.status !== 'PROVINCIAL_REVIEW') throw bad(`Provincial review is recorded after the admission notice, not from ${STATUS_LABELS[row.status]}.`, 'invalid_transition', 409)
      const note = String(body.note || '').trim()
      if (decision === 'REJECTED' && !note) throw bad('Add the reason the provincial review rejected the application.', 'reason_required')
      if (decision === 'APPROVED') {
        const applied = await sql.run("UPDATE applications SET provincial_status = 'APPROVED', provincial_at = ?, updated_at = ? WHERE id = ? AND status = 'PROVINCIAL_REVIEW'", [now(), now(), row.id])
        if (applied.changes !== 1) throw bad('This application is no longer waiting for provincial review.', 'invalid_transition', 409)
        await audit(user, { action: 'Provincial review approved', entityType: 'application', entityId: row.id, agencyId: row.agency_id, summary: row.ref, reason: note || null })
        await transition({ application: await appRow(row.id), to: 'JW202_PROCESSING', user, note: 'Provincial review approved. JW202 processing started.', system: true })
      } else {
        const applied = await sql.run("UPDATE applications SET provincial_status = 'REJECTED', provincial_at = ?, updated_at = ? WHERE id = ? AND status = 'PROVINCIAL_REVIEW'", [now(), now(), row.id])
        if (applied.changes !== 1) throw bad('This application is no longer waiting for provincial review.', 'invalid_transition', 409)
        await transition({ application: row, to: 'DECLINED', user, note: `Provincial review rejected: ${note}`, system: true })
      }
      return { provincialStatus: decision }
    })
  })

  route('POST', /^\/applications\/([\w-]+)\/arrival-deadline$/, async ({ user, params, body }) => {
    if (!isStaff(user)) throw forbidden()
    const row = await appFor(user, params[0])
    if (['REGISTERED', 'DECLINED', 'WITHDRAWN'].includes(row.status)) throw bad('This application is closed.', 'invalid_transition', 409)
    const expectedOn = String(body.expectedOn || '')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expectedOn)) throw bad('Enter a valid arrival deadline.')
    await sql.run('UPDATE applications SET arrival_expected_on = ?, updated_at = ? WHERE id = ?', [expectedOn, now(), row.id])
    await audit(user, { action: 'Arrival deadline set', entityType: 'application', entityId: row.id, agencyId: row.agency_id, summary: `${row.ref} · deadline ${expectedOn}` })
    if (row.agency_id) {
      await notify({ audience: 'AGENCY', agencyId: row.agency_id, type: 'ARRIVAL_DEADLINE', title: 'Arrival deadline set', body: `${row.ref} · ${expectedOn}`, entityType: 'application', entityId: row.id })
    }
    await notifyStudent(row, { type: 'ARRIVAL_DEADLINE', title: 'Arrival deadline set', body: `${row.ref} · arrive by ${expectedOn}` })
    return { arrivalExpectedOn: expectedOn }
  })

  route('POST', /^\/applications\/([\w-]+)\/arrival$/, async ({ user, params, body }) => {
    if (!isStaff(user)) throw forbidden('Only Admin or Management can confirm arrival.')
    return sql.tx(async () => {
      const row = await appFor(user, params[0])
      await sql.get(`SELECT id FROM applications WHERE id = ?${sql.forUpdate()}`, [row.id])
      if (row.status === 'REGISTERED' || row.status === 'DECLINED' || row.status === 'WITHDRAWN') throw bad('This application is closed.', 'invalid_transition', 409)
      if (!['JW202_ISSUED', 'AWAITING_ARRIVAL'].includes(row.status)) throw bad('Arrival can be confirmed after the JW202 is issued.', 'invalid_transition', 409)
      const arrivedOn = /^\d{4}-\d{2}-\d{2}$/.test(String(body.arrivedOn || '')) ? body.arrivedOn : today()
      if (arrivedOn > today()) throw bad('The arrival date cannot be in the future.')
      if (row.status === 'JW202_ISSUED') {
        await transition({ application: row, to: 'AWAITING_ARRIVAL', user, note: 'Student is expected to arrive', system: true })
      }
      await sql.run('UPDATE applications SET arrived_at = ?, arrival_confirmed_by = ?, arrival_note = ?, updated_at = ? WHERE id = ?', [arrivedOn, user.id, String(body.note || '').trim() || null, now(), row.id])
      await transition({ application: await appRow(row.id), to: 'ARRIVED', user, note: `Arrival confirmed on ${arrivedOn}`, system: true })
      if (row.agency_id) {
        await notify({ audience: 'AGENCY', agencyId: row.agency_id, type: 'ARRIVED', title: 'Student arrival confirmed', body: `${row.ref} · ${arrivedOn}`, entityType: 'application', entityId: row.id })
      }
      return { arrivedAt: arrivedOn }
    })
  })

  route('POST', /^\/applications\/([\w-]+)\/registration$/, async ({ user, params, body }) => {
    if (!isStaff(user)) throw forbidden()
    return sql.tx(async () => {
      const row = await appFor(user, params[0])
      await sql.get(`SELECT id FROM applications WHERE id = ?${sql.forUpdate()}`, [row.id])
      const action = String(body.action || '').toUpperCase()
      if (action === 'START') {
        if (row.status !== 'ARRIVED') throw bad('Registration starts after confirmed arrival.', 'invalid_transition', 409)
        await sql.run('UPDATE applications SET registration_checklist = COALESCE(registration_checklist, ?), registration_note = ?, updated_at = ? WHERE id = ?', [JSON.stringify({}), String(body.note || '').trim() || null, now(), row.id])
        await transition({ application: await appRow(row.id), to: 'REGISTRATION_PENDING', user, note: 'Registration checklist opened', system: true })
        return { registrationStatus: 'REGISTRATION_PENDING' }
      }
      if (action === 'CHECKLIST') {
        if (!['ARRIVED', 'REGISTRATION_PENDING'].includes(row.status)) throw bad('The registration checklist is available after arrival.', 'invalid_transition', 409)
        const allowed = await registrationChecklist()
        const current = parseJson(body.checklist, {})
        const next = {}
        for (const item of allowed) next[item.key] = Boolean(current[item.key])
        await sql.run('UPDATE applications SET registration_checklist = ?, registration_note = ?, updated_at = ? WHERE id = ?', [JSON.stringify(next), String(body.note || '').trim() || null, now(), row.id])
        await audit(user, { action: 'Registration checklist updated', entityType: 'application', entityId: row.id, agencyId: row.agency_id, summary: `${row.ref}: ${Object.entries(next).filter(([, value]) => value).map(([key]) => key).join(', ') || 'nothing checked'}` })
        return { checklist: next }
      }
      if (action === 'COMPLETE') {
        if (row.status === 'REGISTERED') throw bad('The student is already registered.', 'invalid_transition', 409)
        if (!['ARRIVED', 'REGISTRATION_PENDING'].includes(row.status)) throw bad('Registration is completed after arrival.', 'invalid_transition', 409)
        if (row.status === 'ARRIVED') {
          await sql.run('UPDATE applications SET registration_checklist = COALESCE(registration_checklist, ?), updated_at = ? WHERE id = ?', [JSON.stringify({}), now(), row.id])
          await transition({ application: await appRow(row.id), to: 'REGISTRATION_PENDING', user, note: 'Registration checklist opened', system: true })
        }
        await sql.run('UPDATE applications SET registered_at = ?, registration_completed_by = ?, registration_note = COALESCE(?, registration_note), updated_at = ? WHERE id = ?', [now(), user.id, String(body.note || '').trim() || null, now(), row.id])
        await transition({ application: await appRow(row.id), to: 'REGISTERED', user, note: 'Registration completed', system: true })
        if (row.agency_id) {
          await notify({ audience: 'AGENCY', agencyId: row.agency_id, type: 'REGISTERED', title: 'Student registered', body: `${row.ref}`, entityType: 'application', entityId: row.id })
        }
        return { registrationStatus: 'REGISTERED' }
      }
      throw bad('Choose START, CHECKLIST or COMPLETE.')
    })
  })

  /* ---------------------------- bulk pre-admission ------------------------ */
  route('POST', /^\/agencies\/([\w-]+)\/notices\/bulk$/, async ({ user, params, body }) => {
    if (!isStaff(user)) throw forbidden()
    const agency = await sql.get('SELECT * FROM agencies WHERE id = ?', [params[0]])
    if (!agency) throw notFound('Agency not found.')
    const type = String(body.type || 'PRE_ADMISSION').toUpperCase()
    const items = Array.isArray(body.items) ? body.items : []
    if (!items.length) throw bad('Add at least one notice to publish.')
    const results = []
    for (const item of items) {
      const ref = String(item.ref || '').trim()
      try {
        if (!ref) throw bad('Each item needs the application reference.')
        const row = await sql.get('SELECT a.* FROM applications a WHERE a.ref = ? AND a.agency_id = ?', [ref.toUpperCase(), agency.id])
        if (!row) throw bad(`No application ${ref} belongs to ${agency.name}.`, 'not_found', 404)
        const full = await appRow(row.id)
        const result = await issueNotice({ user, row: full, type, stage: item.stage || null, dataBase64: item.dataBase64, filename: item.filename, issueDate: item.issueDate, expiresOn: item.expiresOn })
        results.push({ ref, ok: true, noticeId: result.notice.id, version: result.notice.version, student: result.notice.studentName, expiresOn: result.notice.expiresOn })
      } catch (error) {
        results.push({ ref: ref || null, ok: false, error: error.message || 'Failed.' })
      }
    }
    const okCount = results.filter((item) => item.ok).length
    await audit(user, { action: `Bulk ${type.toLowerCase()} notice upload`, entityType: 'agency', entityId: agency.id, agencyId: agency.id, summary: `${okCount} of ${results.length} notices published` })
    return { results, ok: okCount, failed: results.length - okCount }
  })
}
