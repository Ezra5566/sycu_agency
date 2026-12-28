import crypto from 'node:crypto'
import { DEMO_ACCOUNTS, loginAccounts } from './demo.js'
import { now, uuid, setting, setSetting, recordAudit, notify, nextCounter, tx, queueEmail } from './store.js'
import * as sql from './sql.js'
import { describe } from './sql.js'
import { ensureNumbers } from './student-number.js'
import {
  authenticate, createSession, revokeSession, revokeUserSessions, sessionUser, SESSION_COOKIE,
  newTotpSecret, verifyTotp, loginThrottleKey, tooManyAttempts, hashToken,
} from './auth.js'
import { hashPassword, verifyPassword, passwordProblem } from './passwords.js'
import {
  STATUSES, STATUS_LABELS, AGENCY_EDITABLE, AGENCY_DOCUMENT_STATUSES, canTransition, documentProgress, allRequiredAccepted,
  requiredDocuments, eligibility, quotaState, submitApplication, transition, normalisePassport, nextStatuses,
  jw202StagesRequired, registrationChecklist, parseJson, notifyStudent, studentApplicationOwnedBy, precheckApplication,
} from './workflow.js'
import { admissionRoutes, issueNotice, paymentsFor } from './admissions.js'
import { saveUpload, readStored, storeBuffer, checksum } from './documents.js'
import { parseBulkFile, normaliseBulkRow, buildBulkTemplateCsv } from './bulk.js'

/* --------------------------------- helpers -------------------------------- */

class ApiError extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}

const bad = (message, code = 'invalid_request', status = 400) => new ApiError(status, code, message)
const notFound = (message = 'Not found.') => new ApiError(404, 'not_found', message)
const forbidden = (message = 'You do not have permission for this action.') => new ApiError(403, 'forbidden', message)

export function json(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(payload),
  })
  res.end(payload)
}

/* X-Forwarded-For is trusted only when a reverse proxy is configured, because
   any client can send the header. */
export function clientIp(req) {
  if (process.env.SYCU_TRUST_PROXY === '1') {
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()
    if (forwarded) return forwarded
  }
  return req.socket.remoteAddress || 'unknown'
}

const today = () => new Date().toISOString().slice(0, 10)
const maskPassport = (value) => {
  const text = String(value || '')
  if (text.length <= 4) return text
  return `${'•'.repeat(Math.max(2, text.length - 4))}${text.slice(-4)}`
}

export function publicUser(user, agency = null) {
  if (!user) return null
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    status: user.status,
    agencyId: user.agency_id || null,
    agency: agency ? { id: agency.id, name: agency.name, ref: agency.ref, status: agency.status, contractEnd: agency.contract_end } : null,
    mustChangePassword: Boolean(user.must_change_password),
    mfaEnabled: Boolean(user.mfa_enabled),
    lastLoginAt: user.last_login_at,
  }
}

export function agencyOut(agency) {
  if (!agency) return null
  return {
    id: agency.id,
    ref: agency.ref,
    name: agency.name,
    legalName: agency.legal_name,
    country: agency.country,
    city: agency.city,
    address: agency.address,
    phone: agency.phone,
    website: agency.website,
    licence: agency.licence,
    contactName: agency.contact_name,
    contactEmail: agency.contact_email,
    contactPhone: agency.contact_phone,
    contractStart: agency.contract_start,
    contractEnd: agency.contract_end,
    status: agency.status,
    suspendedAt: agency.suspended_at,
    suspensionReason: agency.suspension_reason,
    contractExpired: Boolean(agency.contract_end && agency.contract_end < today()),
    daysToExpiry: agency.contract_end
      ? Math.ceil((new Date(agency.contract_end).getTime() - Date.now()) / 86400000) : null,
    createdAt: agency.created_at,
    updatedAt: agency.updated_at,
  }
}

const studentOut = (student, access = 'full') => {
  if (!student) return null
  let academic = student.academic || {}
  if (typeof academic === 'string') {
    try { academic = JSON.parse(academic) } catch { academic = {} }
  }
  return {
    id: student.id,
    passportNo: access === 'masked' ? maskPassport(student.passport_no) : student.passport_no,
    passportCountry: student.passport_country,
    fullName: student.full_name,
    dob: student.dob,
    nationality: student.nationality,
    gender: student.gender,
    email: student.email,
    phone: student.phone,
    address: student.address,
    academic,
    passportExpiry: student.passport_expiry || null,
    residenceCountry: student.residence_country || null,
    residenceSince: student.residence_since || null,
    family: parseJson(student.family, {}),
    education: parseJson(student.education, {}),
    declarations: parseJson(student.declarations, {}),
  }
}

async function applicationRow(id) {
  return await sql.get(`SELECT a.*, s.passport_no, s.passport_country, s.full_name, s.dob, s.nationality, s.gender,
      s.email AS student_email, s.phone AS student_phone, s.address, s.academic,
      s.passport_expiry, s.residence_country, s.residence_since, s.family, s.education, s.declarations,
      m.name_en AS major_name, m.name_zh AS major_name_zh, m.code AS major_code, m.tuition, m.currency,
      m.school_en, m.degree, m.years, m.language,
      i.code AS intake_code, i.label_en AS intake_label, i.label_zh AS intake_label_zh, i.opens_on, i.closes_on AS intake_closes_on,
      ag.name AS agency_name, ag.ref AS agency_ref, ag.status AS agency_status, ag.contract_end
    FROM applications a
    JOIN students s ON s.id = a.student_id
    JOIN majors m ON m.id = a.major_id
    JOIN intakes i ON i.id = a.intake_id
    LEFT JOIN agencies ag ON ag.id = a.agency_id
    WHERE a.id = ?`, [id])
}

async function applicationOut(row, { detail = false } = {}) {
  if (!row) return null
  const app = {
    id: row.id,
    ref: row.ref,
    status: row.status,
    statusLabel: STATUS_LABELS[row.status] || row.status,
    agencyId: row.agency_id || null,
    agencyName: row.agency_name || null,
    agencyRef: row.agency_ref || null,
    directApplication: !row.agency_id,
    majorId: row.major_id,
    major: row.major_name,
    majorZh: row.major_name_zh,
    majorCode: row.major_code,
    school: row.school_en,
    degree: row.degree,
    years: row.years,
    teachingLanguage: row.language,
    tuition: row.tuition,
    currency: row.currency,
    intakeId: row.intake_id,
    intake: row.intake_code,
    intakeLabel: row.intake_label,
    intakeLabelZh: row.intake_label_zh,
    studentId: row.student_id,
    student: studentOut({
      id: row.student_id, passport_no: row.passport_no, passport_country: row.passport_country,
      full_name: row.full_name, dob: row.dob, nationality: row.nationality, gender: row.gender,
      email: row.student_email, phone: row.student_phone, address: row.address, academic: row.academic,
      passport_expiry: row.passport_expiry, residence_country: row.residence_country, residence_since: row.residence_since,
      family: row.family, education: row.education, declarations: row.declarations,
    }, detail ? 'full' : 'masked'),
    submittedAt: row.submitted_at,
    decidedAt: row.decided_at,
    decisionReason: row.decision_reason,
    infoRequest: row.info_request,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
    quota: await quotaState(row.intake_id, row.nationality),
    editable: AGENCY_EDITABLE.has(row.status),
    progress: await documentProgress(row),
    notices: (await sql.all('SELECT id, type, stage, version, filename, issued_at, expires_on, issue_date, status FROM notices WHERE application_id = ? ORDER BY issued_at DESC', [row.id]))
      .map((n) => ({ id: n.id, type: n.type, stage: n.stage || 'MAIN', version: n.version, filename: n.filename, issuedAt: n.issued_at, expiresOn: n.expires_on, issueDate: n.issue_date, status: n.status || 'ISSUED' })),
    provincialStatus: row.provincial_status || null,
    provincialAt: row.provincial_at || null,
    jw202Stage1IssuedAt: row.jw202_stage1_issued_at || null,
    jw202Stage2IssuedAt: row.jw202_stage2_issued_at || null,
    arrivalExpectedOn: row.arrival_expected_on || null,
    arrivedAt: row.arrived_at || null,
    arrivalNote: row.arrival_note || null,
    registeredAt: row.registered_at || null,
    registrationNote: row.registration_note || null,
    registrationChecklist: parseJson(row.registration_checklist, {}),
    eligibilityOverride: parseJson(row.eligibility_override, null),
    intakeClosesOn: row.intake_closes_on || null,
    nextStatuses: { AGENCY: nextStatuses(row.status, 'AGENCY'), STAFF: nextStatuses(row.status, 'MANAGEMENT') },
  }
  if (detail) {
    app.events = (await sql.all('SELECT * FROM application_events WHERE application_id = ? ORDER BY id DESC LIMIT 100', [row.id]))
      .map((event) => ({
        id: event.id, at: event.at, actor: event.actor_name, role: event.actor_role,
        action: event.action, from: event.from_status, to: event.to_status, note: event.note,
      }))
    app.documents = (await sql.all(`SELECT id, requirement_code, filename, mime, size, status, scan_status, version,
      uploaded_by, uploaded_at, reviewed_by, reviewed_at, review_reason, kind, replacement_requested, comment_agency, comment_internal, issued_on
      FROM documents WHERE application_id = ? ORDER BY uploaded_at DESC`, [row.id]))
      .map((document) => ({
        id: document.id, requirement: document.requirement_code, filename: document.filename,
        mime: document.mime, size: document.size, status: document.status, scan: document.scan_status,
        version: document.version, uploadedBy: document.uploaded_by, uploadedAt: document.uploaded_at,
        reviewedBy: document.reviewed_by, reviewedAt: document.reviewed_at, reason: document.review_reason,
        kind: document.kind, replacementRequested: Boolean(document.replacement_requested),
        commentAgency: document.comment_agency, commentInternal: document.comment_internal, issuedOn: document.issued_on,
      }))
    app.payments = await paymentsFor(row.id)
    app.registration = { checklist: parseJson(row.registration_checklist, {}), required: await registrationChecklist() }
    app.jw202 = { stages: await jw202StagesRequired({ code: row.major_code }), stage1: row.jw202_stage1_issued_at || null, stage2: row.jw202_stage2_issued_at || null }
    app.eligibilityProblems = await eligibility({
      student: { dob: row.dob, nationality: row.nationality, residence_country: row.residence_country, residence_since: row.residence_since },
      intake: { opens_on: row.opens_on }, application: row,
    })
    app.quota = await quotaState(row.intake_id, row.nationality)
    app.agency = agencyOut(await sql.get('SELECT * FROM agencies WHERE id = ?', [row.agency_id]))
  }
  return app
}

function scopeAgency(user, requested) {
  if (user.role === 'AGENCY') return user.agency_id
  return requested || null
}

async function applicationFor(user, id) {
  const row = await applicationRow(id)
  if (!row) throw notFound('Application not found.')
  if (user.role === 'AGENCY' && row.agency_id !== user.agency_id) throw notFound('Application not found.')
  if (user.role === 'STUDENT' && !(await studentApplicationOwnedBy(row.id, user.id))) throw notFound('Application not found.')
  return row
}

async function auditFor(user, entry) {
  return await recordAudit({
    actorId: user.id, actorName: user.name, actorRole: user.role,
    agencyId: user.role === 'AGENCY' ? user.agency_id : entry.agencyId || null,
    ...entry,
  })
}

const randomPassword = () => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
  let value = ''
  const bytes = crypto.randomBytes(14)
  for (const byte of bytes) value += alphabet[byte % alphabet.length]
  return `${value}!7`
}

const emailOk = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(value || ''))

async function notifyStaff({ type, title, body, entityType, entityId, agencyId }) {
  await notify({ audience: 'STAFF', type, title, body, entityType, entityId, agencyId })
}

/* -------------------------------- auth routes ------------------------------ */

function authRoutes(route) {
  route('POST', /^\/auth\/login$/, async ({ body, ip, req }) => {
    if (!emailOk(body.email)) throw bad('Enter a valid email address.')
    const result = await authenticate({ email: body.email, password: body.password, ip })
    if (result.error) {
      const error = new ApiError(result.error.status, result.error.code, result.error.message)
      throw error
    }
    const user = result.user
    if (user.mfa_enabled) {
      if (!body.mfaCode) return { mfaRequired: true }
      if (!verifyTotp(user.mfa_secret, body.mfaCode)) {
        throw new ApiError(401, 'invalid_mfa', 'The authentication code is not correct.')
      }
    }
    const session = await createSession(user, { ip, userAgent: req.headers['user-agent'] })
    await auditFor(user, {
      action: 'Signed in', entityType: 'user', entityId: user.id, summary: `Session started from ${ip || 'unknown address'}`,
    })
    const agency = user.agency_id ? await sql.get('SELECT * FROM agencies WHERE id = ?', [user.agency_id]) : null
    return {
      token: session.token,
      expiresAt: session.expiresAt,
      user: publicUser(user, agency),
    }
  })

  route('POST', /^\/auth\/logout$/, async ({ user, token }) => {
    await revokeSession(token)
    if (user) await auditFor(user, { action: 'Signed out', entityType: 'user', entityId: user.id, summary: 'Session ended' })
    return { ok: true }
  })

  route('GET', /^\/auth\/me$/, async ({ user }) => ({ user: publicUser(user, user.agency) }))

  route('POST', /^\/auth\/change-password$/, async ({ body, user, token }) => {
    const row = await sql.get('SELECT * FROM users WHERE id = ?', [user.id])
    if (!verifyPassword(String(body.current || ''), row.password_hash)) {
      throw bad('The current password is not correct.', 'wrong_password', 401)
    }
    const problem = passwordProblem(body.next)
    if (problem) throw bad(problem)
    await sql.run('UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?', [hashPassword(body.next), now(), user.id])
    /* Keep this session so the first sign-in can continue after the forced
       password change. Every other session is ended. */
    await sql.run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND token_hash <> ? AND revoked_at IS NULL', [now(), user.id, hashToken(token)])
    await auditFor(user, { action: 'Password changed', entityType: 'user', entityId: user.id, summary: 'Account password updated' })
    return { ok: true }
  })

  route('POST', /^\/auth\/mfa\/enroll$/, async ({ user }) => {
    if (!['ADMIN', 'MANAGEMENT'].includes(user.role)) throw forbidden('MFA enrolment is for staff accounts.')
    const secret = newTotpSecret()
    await sql.run('UPDATE users SET mfa_secret = ?, mfa_enabled = 0 WHERE id = ?', [secret, user.id])
    return {
      secret,
      otpauth: `otpauth://totp/SYCU%20Agency%20Portal:${encodeURIComponent(user.email)}?secret=${secret}&issuer=SYCU`,
    }
  })

  route('POST', /^\/auth\/mfa\/activate$/, async ({ body, user }) => {
    const row = await sql.get('SELECT mfa_secret FROM users WHERE id = ?', [user.id])
    if (!row?.mfa_secret) throw bad('Start MFA enrolment first.')
    if (!verifyTotp(row.mfa_secret, body.code)) throw bad('The authentication code is not correct.')
    await sql.run('UPDATE users SET mfa_enabled = 1 WHERE id = ?', [user.id])
    await auditFor(user, { action: 'MFA enabled', entityType: 'user', entityId: user.id, summary: 'Authenticator enrolled' })
    return { ok: true }
  })

  route('POST', /^\/auth\/mfa\/disable$/, async ({ body, user }) => {
    const row = await sql.get('SELECT * FROM users WHERE id = ?', [user.id])
    if (!verifyPassword(String(body.password || ''), row.password_hash)) throw bad('The password is not correct.', 'wrong_password', 401)
    await sql.run('UPDATE users SET mfa_enabled = 0, mfa_secret = NULL WHERE id = ?', [user.id])
    await auditFor(user, { action: 'MFA disabled', entityType: 'user', entityId: user.id, summary: 'Authenticator removed' })
    return { ok: true }
  })

  route('POST', /^\/auth\/forgot-password$/, async ({ body }) => {
    if (emailOk(body.email)) {
      const user = await sql.get('SELECT * FROM users WHERE email = ?', [String(body.email).trim()])
      if (user) {
        const token = crypto.randomBytes(32).toString('hex')
        const hash = crypto.createHash('sha256').update(token).digest('hex')
        await sql.run('INSERT INTO password_resets (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)', [hash, user.id, now(), new Date(Date.now() + 60 * 60 * 1000).toISOString()])
        await recordAudit({
          actorId: user.id, actorName: user.name, actorRole: user.role, agencyId: user.agency_id,
          action: 'Password reset requested', entityType: 'user', entityId: user.id, summary: 'Reset link generated',
        })
        const institution = await setting('institution', {})
        const base = String(process.env.SYCU_PUBLIC_URL || institution.publicUrl || '').replace(/\/+$/, '')
        const link = base ? `${base}/?resetToken=${token}` : null
        await queueEmail({
          to: user.email,
          subject: 'Reset your SYCU Agency Portal password',
          body: `Dear ${user.name || 'user'},\n\nUse this link to choose a new password for the SYCU Agency Portal:\n${link || `Reset token: ${token}`}\n\nThe link works once and expires in 1 hour. If you did not request it, ignore this email.\n\nAdmissions Office\n${institution.admissionsEmail || 'international@sycu.edu.cn'}`,
        })
        const payload = { ok: true, message: 'If the address exists, a reset link was sent.' }
        if (process.env.SYCU_DEMO !== '0') payload.resetToken = token
        return payload
      }
    }
    return { ok: true, message: 'If the address exists, a reset link was sent.' }
  })

  route('POST', /^\/auth\/reset-password$/, async ({ body }) => {
    const hash = crypto.createHash('sha256').update(String(body.token || '')).digest('hex')
    const reset = await sql.get('SELECT * FROM password_resets WHERE token_hash = ?', [hash])
    if (!reset || reset.used_at || new Date(reset.expires_at).getTime() < Date.now()) {
      throw bad('This reset link is not valid.', 'invalid_reset', 400)
    }
    const problem = passwordProblem(body.password)
    if (problem) throw bad(problem)
    const user = await sql.get('SELECT * FROM users WHERE id = ?', [reset.user_id])
    await sql.run('UPDATE users SET password_hash = ?, must_change_password = 0, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?', [hashPassword(body.password), now(), reset.user_id])
    await sql.run('UPDATE password_resets SET used_at = ? WHERE token_hash = ?', [now(), hash])
    await revokeUserSessions(reset.user_id)
    await recordAudit({
      actorId: user.id, actorName: user.name, actorRole: user.role, agencyId: user.agency_id,
      action: 'Password reset completed', entityType: 'user', entityId: user.id, summary: 'Password set from reset link',
    })
    return { ok: true }
  })
}

/* ------------------------------ application API ---------------------------- */

const resolveMajor = (majors, value) => {
  const text = String(value || '').trim().toLowerCase()
  if (!text) return null
  return majors.find((major) => major.id.toLowerCase() === text || major.code.toLowerCase() === text || major.name_en.toLowerCase() === text)
    || majors.find((major) => major.name_en.toLowerCase().includes(text))
    || null
}

const resolveIntake = (intakes, value) => {
  const text = String(value || '').trim().toLowerCase()
  if (!text) return null
  return intakes.find((intake) => intake.id.toLowerCase() === text || intake.code.toLowerCase() === text || String(intake.label_en || '').toLowerCase() === text)
    || null
}

async function createStudentApplication({ user, agency, major, intake, student }) {
  const passport = normalisePassport(student.passportNo)
  if (!passport) throw bad('Enter the passport number.')
  if (!student.passportCountry) throw bad('Select the passport issuing country.')
  if (!student.fullName) throw bad('Enter the full legal name.')
  if (!student.dob) throw bad('Enter the date of birth.')
  if (!student.nationality) throw bad('Enter the nationality.')

  const existing = await sql.get('SELECT * FROM students WHERE passport_normalized = ? AND passport_country = ?', [passport, student.passportCountry])
  if (existing) {
    const active = await sql.get(`SELECT a.ref FROM applications a WHERE a.student_id = ? AND a.status NOT IN ('DECLINED','WITHDRAWN')`, [existing.id])
    if (active) throw new ApiError(409, 'duplicate_identity', `This passport already has an active application (${active.ref}).`)
    const declined = await sql.get('SELECT a.ref FROM applications a WHERE a.student_id = ? ORDER BY a.created_at DESC LIMIT 1', [existing.id])
    if (declined) {
      throw new ApiError(409, 'duplicate_identity', `This passport already has an application on record (${declined.ref}). Ask the admissions office to reopen it.`)
    }
  }

  const studentId = existing?.id || uuid()
  const applicationId = uuid()
  const sequence = await nextCounter('applicationRef')
  const ref = `SYCU-A-${new Date().getFullYear()}-${String(100000 + sequence).slice(-6)}`
  const academic = student.academic || student.education || {}

  const extra = [
    student.passportExpiry || null, student.residenceCountry || null, student.residenceSince || null,
    JSON.stringify(student.family || {}), JSON.stringify(academic),
    JSON.stringify(student.declarations || {}),
  ]
  await tx(async () => {
    if (existing) {
      await sql.run(`UPDATE students SET full_name = ?, dob = ?, nationality = ?, gender = ?, email = ?, phone = ?,
        address = ?, academic = ?, passport_expiry = ?, residence_country = ?, residence_since = ?, family = ?, education = ?, declarations = ?, updated_at = ? WHERE id = ?`,
      [student.fullName, student.dob, student.nationality, student.gender || null, student.email || null,
        student.phone || null, student.address || null, JSON.stringify(academic), ...extra, now(), studentId])
    } else {
      await sql.run(`INSERT INTO students (id, passport_no, passport_normalized, passport_country, full_name, dob, nationality,
        gender, email, phone, address, academic, passport_expiry, residence_country, residence_since, family, education, declarations, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [studentId, student.passportNo.trim(), passport, student.passportCountry, student.fullName.trim(), student.dob,
          student.nationality, student.gender || null, student.email || null, student.phone || null,
          student.address || null, JSON.stringify(academic), ...extra, now(), now()])
    }
    await sql.run(`INSERT INTO applications (id, ref, agency_id, student_id, major_id, intake_id, status, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'DRAFT', ?, ?, ?)`, [applicationId, ref, user.agency_id, studentId, major.id, intake.id, user.id, now(), now()])
    await sql.run(`INSERT INTO application_events (application_id, at, actor_id, actor_name, actor_role, action, from_status, to_status, note)
      VALUES (?, ?, ?, ?, ?, 'Application created', NULL, 'DRAFT', ?)`, [applicationId, now(), user.id, user.name, user.role, `${major.name_en}, ${intake.label_en}`])
  })

  await auditFor(user, {
    action: 'Student application created', entityType: 'application', entityId: applicationId, agencyId: agency?.id || user.agency_id,
    summary: `${ref} · ${student.fullName} · ${major.name_en} · ${intake.label_en}`,
  })
  return await applicationOut(await applicationRow(applicationId), { detail: true })
}

async function evaluateBulkFile({ user, dataBase64, filename }) {
  if (user.role !== 'AGENCY') throw forbidden('Only an agency can upload bulk applications.')
  if (!dataBase64) throw bad('Choose a CSV or Excel file.', 'file_required')
  const agency = await sql.get('SELECT * FROM agencies WHERE id = ?', [user.agency_id])
  if (!agency || agency.status !== 'ACTIVE') throw bad('This agency cannot submit applications. Check the contract status.', 'agency_inactive', 403)
  const buffer = Buffer.from(String(dataBase64), 'base64')
  const parsed = parseBulkFile(buffer, filename)
  if (!parsed.rows.length) throw bad('The file has no student rows.', 'empty_file')
  const majors = await sql.all('SELECT * FROM majors', [])
  const intakes = await sql.all('SELECT * FROM intakes ORDER BY code DESC', [])
  const openIntake = intakes.find((intake) => intake.status === 'OPEN') || null
  const planned = new Map()
  const seen = new Map()
  const rows = []
  for (const raw of parsed.rows) {
    const student = normaliseBulkRow(raw.values)
    const issues = []
    const major = resolveMajor(majors, student.major)
    const intake = resolveIntake(intakes, student.intake) || (!student.intake ? openIntake : null)
    if (!student.fullName) issues.push('Full name is required.')
    if (!student.passportNo) issues.push('Passport number is required.')
    if (!student.passportCountry) issues.push('Passport issuing country is required.')
    if (!student.nationality) issues.push('Nationality is required.')
    if (!student.dob) issues.push('A valid date of birth is required (YYYY-MM-DD).')
    if (!student.email) issues.push('Email is required.')
    if (!student.passportExpiry) issues.push('A valid passport expiry date is required (YYYY-MM-DD).')
    if (!student.major) issues.push('Major code is required.')
    else if (!major) issues.push(`Unknown major: ${student.major}. Use a major code from the template.`)
    else if (major.status !== 'ACTIVE') issues.push(`Major ${major.code} is not active.`)
    if (!student.intake && !openIntake) issues.push('No open intake is available. Add an intake code.')
    if (student.intake && !intake) issues.push(`Unknown intake: ${student.intake}.`)
    const passportKey = student.passportNo && student.passportCountry ? `${normalisePassport(student.passportNo)}|${student.passportCountry.toLowerCase()}` : null
    if (passportKey) {
      if (seen.has(passportKey)) issues.push(`Same passport as row ${seen.get(passportKey)}.`)
      else seen.set(passportKey, raw.line)
    }
    let quota = null
    if (intake && student.nationality && student.dob) {
      const check = await precheckApplication({
        intakeId: intake.id, majorId: major?.id || '', nationality: student.nationality, dob: student.dob,
        residenceCountry: student.residenceCountry || student.nationality, residenceSince: student.residenceSince,
        passportNo: student.passportNo, passportCountry: student.passportCountry,
      })
      quota = check.quota
      for (const problem of check.problems) issues.push(problem)
      if (major && quota && quota.available > 0) {
        const key = `${intake.id}|${student.nationality.toLowerCase()}`
        const left = quota.available - (planned.get(key) || 0)
        if (left <= 0) issues.push(`No admission slot is left for ${student.nationality} in this intake after the earlier rows.`)
      }
    } else if (intake && student.nationality) {
      quota = await quotaState(intake.id, student.nationality)
    }
    const unique = [...new Set(issues)]
    const ready = unique.length === 0 && Boolean(major && intake)
    if (ready) {
      const key = `${intake.id}|${student.nationality.toLowerCase()}`
      planned.set(key, (planned.get(key) || 0) + 1)
    }
    rows.push({
      line: raw.line, student, major, intake, issues: unique, ready,
      quota: quota ? { available: quota.available, capacity: quota.capacity, country: quota.country } : null,
    })
  }
  return { agency, rows, openIntake }
}

function applicationRoutes(route) {
  route('GET', /^\/applications\/bulk\/template$/, async ({ user }) => {
    if (user.role !== 'AGENCY') throw forbidden('Only an agency can download the bulk template.')
    const majors = await sql.all("SELECT code FROM majors WHERE status = 'ACTIVE' ORDER BY name_en", [])
    const intakes = await sql.all('SELECT code, status FROM intakes ORDER BY code DESC', [])
    const csv = buildBulkTemplateCsv({ majors, intakes })
    return { file: { buffer: Buffer.from(csv, 'utf8'), filename: 'sycu-bulk-application-template.csv', mime: 'text/csv; charset=utf-8' } }
  })

  route('POST', /^\/applications\/bulk\/preview$/, async ({ user, body }) => {
    const { rows } = await evaluateBulkFile({ user, dataBase64: body.dataBase64, filename: body.filename })
    return {
      total: rows.length,
      ready: rows.filter((row) => row.ready).length,
      blocked: rows.filter((row) => !row.ready).length,
      rows: rows.map((row) => ({
        line: row.line, ready: row.ready, issues: row.issues, quota: row.quota,
        student: {
          fullName: row.student.fullName, passportNo: row.student.passportNo, passportCountry: row.student.passportCountry,
          nationality: row.student.nationality, dob: row.student.dob, gender: row.student.gender,
          passportExpiry: row.student.passportExpiry, email: row.student.email, phone: row.student.phone,
        },
        major: row.major ? { id: row.major.id, code: row.major.code, name: row.major.name_en } : null,
        intake: row.intake ? { id: row.intake.id, code: row.intake.code, label: row.intake.label_en } : null,
      })),
    }
  })

  route('POST', /^\/applications\/bulk$/, async ({ user, body }) => {
    const { agency, rows } = await evaluateBulkFile({ user, dataBase64: body.dataBase64, filename: body.filename })
    const submit = body.submit !== false
    const results = []
    let created = 0
    for (const row of rows) {
      if (!row.ready) {
        results.push({ line: row.line, ok: false, name: row.student.fullName, issues: row.issues })
        continue
      }
      try {
        const student = row.student
        const createdApp = await createStudentApplication({
          user, agency, major: row.major, intake: row.intake,
          student: {
            passportNo: student.passportNo, passportCountry: student.passportCountry, fullName: student.fullName,
            dob: student.dob, nationality: student.nationality, gender: student.gender,
            passportExpiry: student.passportExpiry, residenceCountry: student.residenceCountry || student.nationality,
            residenceSince: student.residenceSince, email: student.email, phone: student.phone, address: student.address,
            academic: { school: student.school, graduationYear: student.graduationYear, gpa: student.gpa, englishTest: student.englishTest },
            family: student.family, declarations: student.declarations,
          },
        })
        if (submit) {
          const record = await sql.get('SELECT * FROM applications WHERE id = ?', [createdApp.id])
          try {
            const submitted = await submitApplication({ application: record, user })
            created += 1
            results.push({ line: row.line, ok: true, ref: createdApp.ref, id: createdApp.id, name: student.fullName, status: submitted.status, issues: [] })
          } catch (failure) {
            created += 1
            results.push({ line: row.line, ok: true, draft: true, ref: createdApp.ref, id: createdApp.id, name: student.fullName, status: createdApp.status, issues: [`Draft saved, but not submitted: ${failure.message}`] })
          }
        } else {
          created += 1
          results.push({ line: row.line, ok: true, draft: true, ref: createdApp.ref, id: createdApp.id, name: student.fullName, status: createdApp.status, issues: [] })
        }
      } catch (failure) {
        results.push({ line: row.line, ok: false, name: row.student.fullName, issues: [failure.message] })
      }
    }
    await auditFor(user, {
      action: 'Bulk applications imported', entityType: 'agency', entityId: user.agency_id, agencyId: user.agency_id,
      summary: `${created} of ${rows.length} student applications created${submit ? ' and submitted' : ' as drafts'}`,
    })
    return { created, total: rows.length, submitted: submit, results }
  })

  route('POST', /^\/applications\/precheck$/, async ({ user, body }) => {
    if (user.role !== 'AGENCY') throw forbidden('Agency accounts use this check.')
    return await precheckApplication({
      intakeId: body.intakeId || '', majorId: body.majorId || '', nationality: body.nationality || '', dob: body.dob || '',
      residenceCountry: body.residenceCountry || '', residenceSince: body.residenceSince || '',
      passportNo: body.passportNo || '', passportCountry: body.passportCountry || '', excludeApplicationId: body.excludeApplicationId || null,
    })
  })
  route('GET', /^\/applications$/, async ({ user, query }) => {
    const page = Math.max(1, Number(query.page) || 1)
    const pageSize = Math.min(100, Math.max(5, Number(query.pageSize) || 20))
    const where = []
    const params = []
    if (user.role === 'AGENCY') {
      where.push('a.agency_id = ?')
      params.push(user.agency_id)
    } else if (user.role === 'STUDENT') {
      where.push('a.id IN (SELECT application_id FROM student_requests WHERE user_id = ? AND application_id IS NOT NULL)')
      params.push(user.id)
    } else if (query.agencyId) {
      where.push('a.agency_id = ?')
      params.push(query.agencyId)
    }
    if (query.status && query.status !== 'ALL') {
      const list = String(query.status).split(',').filter((value) => STATUSES.includes(value))
      if (list.length) {
        where.push(`a.status IN (${list.map(() => '?').join(',')})`)
        params.push(...list)
      }
    }
    if (query.majorId) { where.push('a.major_id = ?'); params.push(query.majorId) }
    if (query.intakeId) { where.push('a.intake_id = ?'); params.push(query.intakeId) }
    if (query.q) {
      const term = `%${String(query.q).trim().toLowerCase()}%`
      where.push(`(LOWER(a.ref) LIKE ? OR LOWER(s.full_name) LIKE ? OR LOWER(s.passport_no) LIKE ? OR LOWER(COALESCE(ag.name, '')) LIKE ?)`)
      params.push(term, term, term, term)
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : ''
    const total = (await sql.get(`SELECT COUNT(*) AS count FROM applications a
      JOIN students s ON s.id = a.student_id LEFT JOIN agencies ag ON ag.id = a.agency_id ${clause}`, [...params])).count
    const rows = await sql.all(`SELECT a.id FROM applications a
      JOIN students s ON s.id = a.student_id LEFT JOIN agencies ag ON ag.id = a.agency_id
      ${clause} ORDER BY a.updated_at DESC LIMIT ? OFFSET ?`, [...params, pageSize, (page - 1) * pageSize])
    return {
      total, page, pageSize,
      applications: await Promise.all(rows.map(async (row) => applicationOut(await applicationRow(row.id)))),
    }
  })

  route('GET', /^\/applications\/([\w-]+)$/, async ({ user, params }) => {
    const row = await applicationFor(user, params[0])
    return { application: await applicationOut(row, { detail: true }) }
  })

  route('POST', /^\/applications$/, async ({ user, body }) => {
    if (user.role !== 'AGENCY') throw forbidden('Only an agency can create a student application.')
    const { agency } = { agency: await sql.get('SELECT * FROM agencies WHERE id = ?', [user.agency_id]) }
    if (agency.status !== 'ACTIVE') throw bad('This agency cannot submit applications. Check the contract status.', 'agency_inactive', 403)
    if (agency.contract_end && agency.contract_end < today()) throw bad('This agency contract has expired.', 'contract_expired', 403)
    const major = await sql.get('SELECT * FROM majors WHERE id = ?', [body.majorId])
    const intake = await sql.get('SELECT * FROM intakes WHERE id = ?', [body.intakeId])
    if (!major) throw bad('Select a valid major.')
    if (!intake) throw bad('Select a valid intake.')
    if (intake.status !== 'OPEN') throw bad('The selected intake is closed.', 'intake_closed', 409)
    if (intake.closes_on && today() > intake.closes_on) throw bad(`The application window closed on ${intake.closes_on}.`, 'intake_closed', 409)
    const application = await createStudentApplication({ user, agency, major, intake, student: body.student || {} })
    return { application }
  })

  route('PATCH', /^\/applications\/([\w-]+)$/, async ({ user, params, body }) => {
    const row = await applicationFor(user, params[0])
    const isAgency = ['AGENCY', 'STUDENT'].includes(user.role)
    if (isAgency && !AGENCY_EDITABLE.has(row.status)) {
      throw bad('This application is no longer editable. Ask the admissions office for an amendment.', 'locked', 409)
    }
    if (user.role === 'AGENCY' && row.agency_id !== user.agency_id) throw forbidden()
    const student = body.student || {}
    const reason = String(body.reason || '').trim()
    if (!isAgency && !reason) throw bad('Add a reason for the amendment.')

    const next = {
      full_name: student.fullName ?? row.full_name,
      dob: student.dob ?? row.dob,
      nationality: student.nationality ?? row.nationality,
      gender: student.gender ?? row.gender,
      email: student.email ?? row.student_email,
      phone: student.phone ?? row.student_phone,
      address: student.address ?? row.address,
      academic: student.academic ? JSON.stringify(student.academic) : row.academic,
      passport_no: student.passportNo ?? row.passport_no,
      passport_country: student.passportCountry ?? row.passport_country,
      passport_expiry: student.passportExpiry ?? row.passport_expiry,
      residence_country: student.residenceCountry ?? row.residence_country,
      residence_since: student.residenceSince ?? row.residence_since,
      family: student.family !== undefined ? JSON.stringify(student.family || {}) : (typeof row.family === 'string' ? row.family : JSON.stringify(row.family || {})),
      education: student.education !== undefined ? JSON.stringify(student.education || {}) : (typeof row.education === 'string' ? row.education : JSON.stringify(row.education || row.academic || {})),
      declarations: student.declarations !== undefined ? JSON.stringify(student.declarations || {}) : (typeof row.declarations === 'string' ? row.declarations : JSON.stringify(row.declarations || {})),
    }
    const normalized = normalisePassport(next.passport_no)
    if (!normalized) throw bad('Passport number cannot be empty.')
    if (!next.full_name || !next.dob || !next.nationality || !next.passport_country) {
      throw bad('Passport, name, date of birth, nationality and passport country are required.')
    }
    const clash = await sql.get(`SELECT s.id FROM students s JOIN applications a ON a.student_id = s.id
      WHERE s.passport_normalized = ? AND s.passport_country = ? AND s.id <> ?
        AND a.status NOT IN ('DECLINED','WITHDRAWN')`, [normalized, next.passport_country, row.student_id])
    if (clash) throw new ApiError(409, 'duplicate_identity', 'Another active applicant already uses this passport identity.')

    const identityChanged = next.passport_no !== row.passport_no || next.passport_country !== row.passport_country
    if (identityChanged && isAgency) {
      throw bad('Passport changes need staff approval. Ask the admissions office to amend this record.', 'amendment_required', 409)
    }

    await sql.run(`UPDATE students SET passport_no = ?, passport_normalized = ?, passport_country = ?, full_name = ?, dob = ?,
      nationality = ?, gender = ?, email = ?, phone = ?, address = ?, academic = ?, passport_expiry = ?, residence_country = ?, residence_since = ?,
      family = ?, education = ?, declarations = ?, updated_at = ? WHERE id = ?`, [next.passport_no.trim(), normalized, next.passport_country, next.full_name.trim(), next.dob,
        next.nationality, next.gender || null, next.email || null, next.phone || null,
        next.address || null, next.academic, next.passport_expiry || null, next.residence_country || null, next.residence_since || null,
        next.family, next.education, next.declarations, now(), row.student_id])
    await sql.run('UPDATE applications SET updated_at = ?, decision_reason = CASE WHEN ? <> \'\' THEN ? ELSE decision_reason END WHERE id = ?', [now(), reason, reason || null, row.id])
    await sql.run(`INSERT INTO application_events (application_id, at, actor_id, actor_name, actor_role, action, from_status, to_status, note)
      VALUES (?, ?, ?, ?, ?, 'Application details amended', ?, ?, ?)`, [row.id, now(), user.id, user.name, user.role, row.status, row.status,
        identityChanged ? 'Passport identity changed' : 'Student details updated'])
    await auditFor(user, {
      action: 'Application amended', entityType: 'application', entityId: row.id, agencyId: row.agency_id,
      summary: `${row.ref}: ${identityChanged ? 'identity fields' : 'student details'} updated`, reason: reason || null,
    })
    return { application: await applicationOut(await applicationRow(row.id), { detail: true }) }
  })

  route('POST', /^\/applications\/([\w-]+)\/submit$/, async ({ user, params, body, requestId }) => {
    if (!['AGENCY', 'STUDENT'].includes(user.role)) throw forbidden()
    const row = await applicationFor(user, params[0])
    if (!['DRAFT', 'INFORMATION_REQUIRED'].includes(row.status)) {
      throw bad('Only a draft or an application with an information request can be submitted.', 'invalid_transition', 409)
    }
    const updated = await submitApplication({ application: row, user, requestId })
    return { application: await applicationOut(await applicationRow(updated.id), { detail: true }) }
  })

  route('POST', /^\/applications\/([\w-]+)\/transition$/, async ({ user, params, body, requestId }) => {
    const row = await applicationFor(user, params[0])
    const updated = await transition({
      application: row, to: body.to, user, note: body.note || '', reason: body.reason || '', requestId,
    })
    return { application: await applicationOut(await applicationRow(updated.id), { detail: true }) }
  })

  const uploadDocument = async ({ user, row, requirementCode, filename, mime, buffer, supersedes, issuedOn }) => {
    if (!['AGENCY', 'STUDENT'].includes(user.role)) throw forbidden('Applicants upload student documents.')
    if (!AGENCY_DOCUMENT_STATUSES.includes(row.status)) {
      throw bad('Documents can be uploaded while the application is a draft, under review, or when more documents are requested.', 'invalid_transition', 409)
    }
    const requirement = await sql.get('SELECT * FROM document_requirements WHERE code = ? AND active = 1', [requirementCode])
    if (!requirement) throw bad('Select a valid document requirement.')
    if (!buffer || !buffer.length) throw bad('Choose a file to upload.', 'file_required')
    const upload = await saveUpload({
      applicationId: row.id, requirementCode: requirement.code, filename,
      mime, buffer, user, supersedes: supersedes || null, issuedOn: issuedOn || null,
    })
    await sql.run(`INSERT INTO application_events (application_id, at, actor_id, actor_name, actor_role, action, from_status, to_status, note)
      VALUES (?, ?, ?, ?, ?, 'Document uploaded', ?, ?, ?)`, [row.id, now(), user.id, user.name, user.role, row.status, row.status,
        `${requirement.label_en} · version ${upload.document.version}`])
    await auditFor(user, {
      action: 'Document uploaded', entityType: 'document', entityId: upload.document.id, agencyId: row.agency_id,
      summary: `${row.ref}: ${requirement.label_en} v${upload.document.version} (${upload.document.scan_status})`,
    })
    await notifyStaff({
      type: 'DOCUMENT_UPLOADED', title: 'Student document uploaded',
      body: `${row.ref} · ${row.full_name} · ${requirement.label_en}`, entityType: 'application',
      entityId: row.id, agencyId: row.agency_id,
    })
    return {
      document: { id: upload.document.id, status: upload.document.status, scan: upload.document.scan_status, version: upload.document.version },
      application: await applicationOut(await applicationRow(row.id), { detail: true }),
    }
  }

  route('POST', /^\/applications\/([\w-]+)\/documents$/, async ({ user, params, body }) => {
    const row = await applicationFor(user, params[0])
    if (!body.dataBase64) throw bad('Choose a file to upload.', 'file_required')
    const buffer = Buffer.from(String(body.dataBase64), 'base64')
    return uploadDocument({
      user, row, requirementCode: body.requirement, filename: body.filename, mime: body.mime,
      buffer, supersedes: body.supersedes || null, issuedOn: body.issuedOn || null,
    })
  })

  /* Raw binary upload. The body is the file itself, so a 100 MB video is not
     encoded as base64 JSON. Metadata travels in the query string. */
  route('POST', /^\/applications\/([\w-]+)\/documents\/upload$/, async ({ user, params, query, req }) => {
    const row = await applicationFor(user, params[0])
    const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)
    return uploadDocument({
      user, row, requirementCode: query.requirement, filename: query.filename, mime: query.mime,
      buffer, supersedes: query.supersedes || null, issuedOn: query.issuedOn || null,
    })
  })
  route('PATCH', /^\/documents\/([\w-]+)\/review$/, async ({ user, params, body }) => {
    if (!['ADMIN', 'MANAGEMENT'].includes(user.role)) throw forbidden()
    const document = await sql.get('SELECT * FROM documents WHERE id = ?', [params[0]])
    if (!document) throw notFound('Document not found.')
    const row = await applicationFor(user, document.application_id)
    const decision = String(body.decision || '').toUpperCase()
    if (!['ACCEPT', 'REJECT', 'REPLACE'].includes(decision)) throw bad('Choose accept, reject or replace.')
    if (document.kind !== 'AGENCY') throw bad('Only student documents are reviewed here.')
    if (document.status === 'QUARANTINED') throw bad('This upload is quarantined until the malware scan completes.', 'quarantined', 409)
    if (document.status === 'SUPERSEDED') throw bad('This version was replaced.', 'superseded', 409)
    if (document.status === 'ACCEPTED' && decision === 'ACCEPT') throw bad('This document version is already accepted.', 'already_decided', 409)
    const reason = String(body.reason || '').trim()
    if (decision !== 'ACCEPT' && !reason) throw bad('Add a reason for the rejection or replacement request. The agency will see it.')
    const commentAgency = body.commentAgency !== undefined ? (String(body.commentAgency || '').trim() || null) : document.comment_agency
    const commentInternal = body.commentInternal !== undefined ? (String(body.commentInternal || '').trim() || null) : document.comment_internal

    const status = decision === 'ACCEPT' ? 'ACCEPTED' : 'REJECTED'
    const changed = await sql.run('UPDATE documents SET status = ?, reviewed_by = ?, reviewed_at = ?, review_reason = ?, replacement_requested = ?, comment_agency = ?, comment_internal = ? WHERE id = ? AND status = ?',
      [status, user.id, now(), reason || null, decision === 'REPLACE' ? 1 : 0, commentAgency, commentInternal, document.id, document.status])
    if (changed.changes !== 1) throw bad('This document was reviewed by another user. Reload the page.', 'conflict', 409)
    const action = decision === 'ACCEPT' ? 'Document accepted' : decision === 'REJECT' ? 'Document rejected' : 'Document replacement requested'
    await sql.run(`INSERT INTO application_events (application_id, at, actor_id, actor_name, actor_role, action, from_status, to_status, note)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [row.id, now(), user.id, user.name, user.role, action, row.status, row.status, `${document.requirement_code} v${document.version}: ${reason || 'accepted'}`])
    await auditFor(user, {
      action, entityType: 'document', entityId: document.id, agencyId: row.agency_id,
      summary: `${row.ref}: ${document.requirement_code} v${document.version}`, reason: reason || null,
    })
    const noteTitle = decision === 'ACCEPT' ? 'Document accepted' : decision === 'REJECT' ? 'Document rejected' : 'Replacement document requested'
    if (row.agency_id) {
      await notify({
        audience: 'AGENCY', agencyId: row.agency_id, type: decision === 'ACCEPT' ? 'DOCUMENT_ACCEPTED' : 'DOCUMENT_ACTION',
        title: noteTitle,
        body: `${row.ref}: ${document.requirement_code}. ${reason || ''}`.trim(), entityType: 'application', entityId: row.id,
      })
    }
    await notifyStudent(row, {
      type: decision === 'ACCEPT' ? 'DOCUMENT_ACCEPTED' : 'DOCUMENT_ACTION', title: noteTitle,
      body: `${row.ref}: ${document.requirement_code}. ${reason || ''}`.trim(),
    })
    return { application: await applicationOut(await applicationRow(row.id), { detail: true }) }
  })
  route('GET', /^\/documents\/([\w-]+)\/file$/, async ({ user, params, query }) => {
    const document = await sql.get('SELECT * FROM documents WHERE id = ?', [params[0]])
    if (!document) throw notFound('Document not found.')
    const row = await applicationFor(user, document.application_id)
    if (document.status === 'QUARANTINED') throw bad('This file is quarantined.', 'quarantined', 409)
    const buffer = readStored(document.storage_key)
    if (!buffer) throw notFound('The stored file is missing.')
    await auditFor(user, {
      action: query.preview === '1' ? 'Document previewed' : 'Document downloaded', entityType: 'document', entityId: document.id, agencyId: row.agency_id,
      summary: `${row.ref}: ${document.filename}`,
    })
    return { file: { buffer, filename: document.filename, mime: document.mime, inline: query.preview === '1' } }
  })
  route('POST', /^\/applications\/([\w-]+)\/notices$/, async ({ user, params, body }) => {
    if (!['ADMIN', 'MANAGEMENT'].includes(user.role)) throw forbidden()
    const row = await applicationFor(user, params[0])
    const result = await issueNotice({
      user, row, type: body.type, stage: body.stage || null, dataBase64: body.dataBase64,
      filename: body.filename, issueDate: body.issueDate, expiresOn: body.expiresOn,
    })
    return { notice: result.notice, jw202Stage: result.jw202Stage, jw202Complete: result.jw202Complete, application: await applicationOut(await applicationRow(row.id), { detail: true }) }
  })
  route('GET', /^\/notices\/([\w-]+)\/file$/, async ({ user, params, res }) => {
    const notice = await sql.get('SELECT * FROM notices WHERE id = ?', [params[0]])
    if (!notice) throw notFound('Notice not found.')
    const row = await applicationFor(user, notice.application_id)
    const buffer = readStored(notice.storage_key)
    if (!buffer) throw notFound('The stored notice is missing.')
    await auditFor(user, {
      action: 'Issued document downloaded', entityType: 'notice', entityId: notice.id, agencyId: row.agency_id,
      summary: `${row.ref}: ${notice.filename}`,
    })
    return { file: { buffer, filename: notice.filename, mime: 'application/pdf' } }
  })
}

/* -------------------------- student self-application ----------------------- */

const requestSelect = `SELECT r.*, m.name_en AS major_name, m.name_zh AS major_name_zh, m.code AS major_code,
    i.code AS intake_code, i.label_en AS intake_label, i.label_zh AS intake_label_zh
  FROM student_requests r
  LEFT JOIN majors m ON m.id = r.major_id
  LEFT JOIN intakes i ON i.id = r.intake_id`

const requestOut = (row) => ({
  id: row.id, ref: row.ref, fullName: row.full_name, email: row.email, phone: row.phone,
  nationality: row.nationality, dob: row.dob || null, age: ageFromDob(row.dob),
  majorId: row.major_id, major: row.major_name, majorZh: row.major_name_zh,
  majorCode: row.major_code, intakeId: row.intake_id, intake: row.intake_code,
  intakeLabel: row.intake_label, intakeLabelZh: row.intake_label_zh,
  highestEducation: row.highest_education, graduationYear: row.graduation_year, grade: row.grade,
  englishLevel: row.english_level, motivation: row.motivation, status: row.status,
  decisionNote: row.decision_note, reviewedBy: row.reviewed_by, reviewedAt: row.reviewed_at,
  userId: row.user_id, applicationId: row.application_id, createdAt: row.created_at, updatedAt: row.updated_at,
})

const ageFromDob = (dob) => {
  if (!dob) return null
  const birth = new Date(`${String(dob).slice(0, 10)}T00:00:00Z`).getTime()
  if (Number.isNaN(birth)) return null
  return Math.floor((Date.now() - birth) / 86400000 / 365.2425)
}

function publicRoutes(route) {
  route('POST', /^\/public\/student-requests$/, async ({ body }) => {
    const fullName = String(body.fullName || '').trim()
    const email = String(body.email || '').trim().toLowerCase()
    const phone = String(body.phone || '').trim()
    const nationality = String(body.nationality || '').trim()
    const dob = String(body.dob || '').trim()
    const majorId = String(body.majorId || '').trim()
    const intakeId = String(body.intakeId || '').trim()
    const highestEducation = String(body.highestEducation || '').trim()
    const grade = String(body.grade || '').trim()
    const graduationYear = String(body.graduationYear || '').trim()
    const englishLevel = String(body.englishLevel || '').trim()
    const motivation = String(body.motivation || '').trim()
    if (fullName.length < 2 || fullName.length > 120) throw bad('Enter your full name.')
    if (!emailOk(email)) throw bad('Enter a valid email address.')
    if (phone.length < 5 || phone.length > 40) throw bad('Enter a phone number the admissions office can call.')
    if (!nationality) throw bad('Enter your nationality.')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || Number.isNaN(new Date(`${dob}T00:00:00Z`).getTime()) || new Date(`${dob}T00:00:00Z`).getTime() > Date.now()) {
      throw bad('Enter your date of birth.')
    }
    if (!majorId) throw bad('Select the programme you want to study.')
    if (!intakeId) throw bad('Select the intake you want to join.')
    if (!highestEducation) throw bad('Select your highest education level.')
    if (!grade) throw bad('Enter your grade or GPA.')
    if (motivation.length < 10) throw bad('Tell us why you want to study at Shenyang City University.')
    const major = await sql.get('SELECT * FROM majors WHERE id = ? AND status = ?', [majorId, 'ACTIVE'])
    if (!major) throw bad('Select a valid major.')
    const intake = await sql.get('SELECT * FROM intakes WHERE id = ?', [intakeId])
    if (!intake) throw bad('Select a valid intake.')
    if (intake.status !== 'OPEN') throw bad('The selected intake is closed.', 'intake_closed', 409)
    const duplicate = await sql.get('SELECT ref FROM student_requests WHERE lower(email) = ? AND status IN (?, ?) ORDER BY created_at DESC LIMIT 1',
      [email, 'PENDING', 'ACCEPTED'])
    if (duplicate) {
      throw new ApiError(409, 'duplicate_request', `You already have a request on file (${duplicate.ref}). The admissions office will contact you.`)
    }
    const id = uuid()
    const sequence = await nextCounter('studentRequestRef')
    const ref = `SYCU-S-${new Date().getFullYear()}-${String(100000 + sequence).slice(-6)}`
    await sql.run(`INSERT INTO student_requests (id, ref, full_name, email, phone, nationality, dob, major_id, intake_id,
      highest_education, graduation_year, grade, english_level, motivation, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`,
    [id, ref, fullName, email, phone, nationality, dob, major.id, intake.id, highestEducation, graduationYear || null,
      grade, englishLevel || null, motivation, now(), now()])
    await recordAudit({
      actorId: null, actorName: fullName, actorRole: 'APPLICANT', action: 'Student request submitted',
      entityType: 'student_request', entityId: id,
      summary: `${ref} · ${fullName} · ${major.name_en} · ${intake.label_en}`,
    })
    await notify({
      audience: 'STAFF', type: 'STUDENT_REQUEST', title: 'New student application request',
      body: `${ref} · ${fullName} · ${major.name_en}`, entityType: 'student_request', entityId: id,
    })
    return { request: { ref, status: 'PENDING', fullName, email } }
  })
}

function studentRequestRoutes(route) {
  route('GET', /^\/student-requests$/, async ({ user, query }) => {
    if (!['ADMIN', 'MANAGEMENT'].includes(user.role)) throw forbidden()
    const where = []
    const params = []
    if (query.status && query.status !== 'ALL') {
      where.push('r.status = ?')
      params.push(String(query.status).toUpperCase())
    }
    const rows = await sql.all(`${requestSelect} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY CASE WHEN r.status = 'PENDING' THEN 0 ELSE 1 END, r.created_at DESC LIMIT 300`, params)
    const statusRows = await sql.all('SELECT status, COUNT(*) AS count FROM student_requests GROUP BY status', [])
    const counts = { ALL: 0, PENDING: 0, ACCEPTED: 0, DECLINED: 0 }
    for (const row of statusRows) {
      counts[row.status] = Number(row.count)
      counts.ALL += Number(row.count)
    }
    return { requests: rows.map(requestOut), counts }
  })

  route('POST', /^\/student-requests\/([\w-]+)\/accept$/, async ({ user, params, body, requestId }) => {
    if (!['ADMIN', 'MANAGEMENT'].includes(user.role)) throw forbidden()
    const request = await sql.get('SELECT * FROM student_requests WHERE id = ?', [params[0]])
    if (!request) throw notFound('Student request not found.')
    if (request.status !== 'PENDING') throw bad('This request has already been decided.', 'already_decided', 409)
    if (await sql.get('SELECT 1 FROM users WHERE email = ?', [request.email])) {
      throw bad('An account already exists for this email.', 'email_taken', 409)
    }
    const tempPassword = randomPassword()
    const userId = uuid()
    const note = String(body.note || '').trim() || null
    await tx(async () => {
      const changed = await sql.run(`UPDATE student_requests SET status = 'ACCEPTED', decision_note = ?, reviewed_by = ?,
        reviewed_at = ?, updated_at = ? WHERE id = ? AND status = 'PENDING'`, [note, user.id, now(), now(), request.id])
      if (changed.changes !== 1) throw bad('This request has already been decided.', 'already_decided', 409)
      await sql.run(`INSERT INTO users (id, email, name, role, agency_id, phone, password_hash, must_change_password, status, created_at, updated_at)
        VALUES (?, ?, ?, 'STUDENT', NULL, ?, ?, 1, 'ACTIVE', ?, ?)`,
      [userId, request.email, request.full_name, request.phone || null, hashPassword(tempPassword), now(), now()])
      await sql.run('UPDATE student_requests SET user_id = ?, updated_at = ? WHERE id = ?', [userId, now(), request.id])
    })
    const institution = await setting('institution', {})
    await queueEmail({
      to: request.email,
      subject: `Your SYCU student application request was accepted (${request.ref})`,
      body: `Dear ${request.full_name},\n\nShenyang City University has accepted your request to apply (reference ${request.ref}).\n\nSign in to the student portal with:\nEmail: ${request.email}\nTemporary password: ${tempPassword}\n\nAt your first sign-in you must choose a new password. Then read the rules and requirements, complete your profile and upload the required documents.\n\nThe admissions office may also call you on ${request.phone || 'the number you gave'}.\n\nAdmissions Office\n${institution.admissionsEmail || 'international@sycu.edu.cn'}\n${institution.admissionsPhone || ''}`,
    })
    await auditFor(user, {
      action: 'Student request accepted', entityType: 'student_request', entityId: request.id,
      summary: `${request.ref} · ${request.full_name}`, reason: note, requestId,
    })
    return {
      request: requestOut(await sql.get(`${requestSelect} WHERE r.id = ?`, [request.id])),
      account: { email: request.email, tempPassword },
    }
  })

  route('POST', /^\/student-requests\/([\w-]+)\/decline$/, async ({ user, params, body, requestId }) => {
    if (!['ADMIN', 'MANAGEMENT'].includes(user.role)) throw forbidden()
    const request = await sql.get('SELECT * FROM student_requests WHERE id = ?', [params[0]])
    if (!request) throw notFound('Student request not found.')
    if (request.status !== 'PENDING') throw bad('This request has already been decided.', 'already_decided', 409)
    const reason = String(body.reason || '').trim()
    if (!reason) throw bad('Add a reason for declining this request.', 'reason_required')
    const changed = await sql.run(`UPDATE student_requests SET status = 'DECLINED', decision_note = ?, reviewed_by = ?,
      reviewed_at = ?, updated_at = ? WHERE id = ? AND status = 'PENDING'`,
    [reason, user.id, now(), now(), request.id])
    if (changed.changes !== 1) throw bad('This request has already been decided.', 'already_decided', 409)
    const institution = await setting('institution', {})
    await queueEmail({
      to: request.email,
      subject: `Your SYCU student application request (${request.ref})`,
      body: `Dear ${request.full_name},\n\nThank you for your interest in Shenyang City University. After review, the admissions office cannot accept your request at this time.\nReason: ${reason}\n\nAdmissions Office\n${institution.admissionsEmail || 'international@sycu.edu.cn'}`,
    })
    await auditFor(user, {
      action: 'Student request declined', entityType: 'student_request', entityId: request.id,
      summary: `${request.ref} · ${request.full_name}`, reason, requestId,
    })
    return { request: requestOut(await sql.get(`${requestSelect} WHERE r.id = ?`, [request.id])) }
  })
}

function studentRoutes(route) {
  route('GET', /^\/student\/overview$/, async ({ user }) => {
    if (user.role !== 'STUDENT') throw forbidden('This page is for students.')
    const request = await sql.get(`${requestSelect} WHERE r.user_id = ? LIMIT 1`, [user.id])
    if (!request) throw notFound('No student request is linked to this account.')
    let application = null
    if (request.application_id) application = await applicationOut(await applicationRow(request.application_id), { detail: true })
    return { request: requestOut(request), application }
  })

  route('POST', /^\/student\/profile$/, async ({ user, body }) => {
    if (user.role !== 'STUDENT') throw forbidden('This page is for students.')
    const request = await sql.get('SELECT * FROM student_requests WHERE user_id = ? AND status = ? LIMIT 1', [user.id, 'ACCEPTED'])
    if (!request) throw forbidden('Your student request is not accepted.')
    if (request.application_id) throw bad('Your application already exists.', 'already_created', 409)
    const majorId = String(body.majorId || request.major_id || '').trim()
    const intakeId = String(body.intakeId || request.intake_id || '').trim()
    const major = await sql.get('SELECT * FROM majors WHERE id = ?', [majorId])
    const intake = await sql.get('SELECT * FROM intakes WHERE id = ?', [intakeId])
    if (!major) throw bad('Select a valid major.')
    if (!intake) throw bad('Select a valid intake.')
    if (intake.status !== 'OPEN') throw bad('The selected intake is closed.', 'intake_closed', 409)
    if (intake.closes_on && today() > intake.closes_on) throw bad(`The application window closed on ${intake.closes_on}.`, 'intake_closed', 409)
    const passport = normalisePassport(body.passportNo)
    if (!passport) throw bad('Enter the passport number.')
    if (!String(body.passportCountry || '').trim()) throw bad('Select the passport issuing country.')
    const fullName = String(body.fullName || '').trim()
    if (!fullName) throw bad('Enter the full legal name.')
    const dob = String(body.dob || request.dob || '').trim()
    if (!dob) throw bad('Enter the date of birth.')
    if (!String(body.nationality || '').trim()) throw bad('Enter the nationality.')
    if (!body.passportExpiry) throw bad('Enter the passport expiry date.')
    const passportCountry = String(body.passportCountry).trim()
    const nationality = String(body.nationality).trim()
    const existing = await sql.get('SELECT * FROM students WHERE passport_normalized = ? AND passport_country = ?', [passport, passportCountry])
    if (existing) {
      const active = await sql.get(`SELECT a.ref FROM applications a WHERE a.student_id = ? AND a.status NOT IN ('DECLINED','WITHDRAWN')`, [existing.id])
      if (active) throw new ApiError(409, 'duplicate_identity', `This passport already has an active application (${active.ref}).`)
      const declined = await sql.get('SELECT a.ref FROM applications a WHERE a.student_id = ? ORDER BY a.created_at DESC LIMIT 1', [existing.id])
      if (declined) throw new ApiError(409, 'duplicate_identity', `This passport already has an application on record (${declined.ref}). Ask the admissions office to reopen it.`)
    }
    const studentId = existing?.id || uuid()
    const applicationId = uuid()
    const sequence = await nextCounter('applicationRef')
    const ref = `SYCU-A-${new Date().getFullYear()}-${String(100000 + sequence).slice(-6)}`
    const academic = {
      school: String(body.school || '').trim() || undefined,
      graduationYear: String(body.graduationYear || request.graduation_year || '').trim() || undefined,
      gpa: String(body.gpa || request.grade || '').trim() || undefined,
      englishTest: String(body.englishTest || request.english_level || '').trim() || undefined,
    }
    const extra = [
      body.passportExpiry || null, body.residenceCountry || nationality, body.residenceSince || null,
      JSON.stringify({}), JSON.stringify(academic), JSON.stringify(body.declarations || {}),
    ]
    await tx(async () => {
      if (existing) {
        await sql.run(`UPDATE students SET full_name = ?, dob = ?, nationality = ?, gender = ?, email = ?, phone = ?,
          address = ?, academic = ?, passport_expiry = ?, residence_country = ?, residence_since = ?, family = ?, education = ?, declarations = ?, updated_at = ? WHERE id = ?`,
        [fullName, dob, nationality, body.gender || null, request.email, body.phone || request.phone || null,
          body.address || null, JSON.stringify(academic), ...extra, now(), studentId])
      } else {
        await sql.run(`INSERT INTO students (id, passport_no, passport_normalized, passport_country, full_name, dob, nationality,
          gender, email, phone, address, academic, passport_expiry, residence_country, residence_since, family, education, declarations, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [studentId, String(body.passportNo).trim(), passport, passportCountry, fullName, dob, nationality,
          body.gender || null, request.email, body.phone || request.phone || null, body.address || null,
          JSON.stringify(academic), ...extra, now(), now()])
      }
      await sql.run(`INSERT INTO applications (id, ref, agency_id, student_id, major_id, intake_id, status, created_by, created_at, updated_at)
        VALUES (?, ?, NULL, ?, ?, ?, 'DRAFT', ?, ?, ?)`, [applicationId, ref, studentId, major.id, intake.id, user.id, now(), now()])
      await sql.run(`INSERT INTO application_events (application_id, at, actor_id, actor_name, actor_role, action, from_status, to_status, note)
        VALUES (?, ?, ?, ?, ?, 'Application created', NULL, 'DRAFT', ?)`, [applicationId, now(), user.id, user.name, user.role, `${major.name_en}, ${intake.label_en}`])
      await sql.run('UPDATE student_requests SET application_id = ?, updated_at = ? WHERE id = ?', [applicationId, now(), request.id])
      const createdRow = await sql.get('SELECT * FROM applications WHERE id = ?', [applicationId])
      await submitApplication({ application: createdRow, user })
    })
    await auditFor(user, {
      action: 'Student profile completed', entityType: 'application', entityId: applicationId,
      summary: `${ref} · ${fullName} · ${major.name_en} · ${intake.label_en}`,
    })
    return { application: await applicationOut(await applicationRow(applicationId), { detail: true }) }
  })
}

/* --------------------------------- staff ---------------------------------- */

function staffRoutes(route) {
  route('GET', /^\/dashboard$/, async ({ user }) => {
    if (user.role === 'STUDENT') throw forbidden()
    const isAgency = user.role === 'AGENCY'
    const agencyScope = isAgency ? user.agency_id : null
    const scopeSql = agencyScope ? 'WHERE a.agency_id = ?' : ''
    const scopeParams = agencyScope ? [agencyScope] : []
    const byStatus = await sql.all(`SELECT a.status, COUNT(*) AS count FROM applications a ${scopeSql} GROUP BY a.status`, [...scopeParams])
    const statusCounts = Object.fromEntries(STATUSES.map((status) => [status, 0]))
    for (const row of byStatus) statusCounts[row.status] = row.count
    const total = byStatus.reduce((sum, row) => sum + row.count, 0)
    const docs = await sql.all(`SELECT d.status, COUNT(*) AS count FROM documents d
      JOIN applications a ON a.id = d.application_id ${agencyScope ? 'WHERE a.agency_id = ?' : ''}
      GROUP BY d.status`, [...scopeParams])
    const documentCounts = Object.fromEntries(docs.map((row) => [row.status, row.count]))
    const pendingReview = statusCounts.SUBMITTED + statusCounts.UNDER_REVIEW
    const recent = await Promise.all((await sql.all(`SELECT a.id FROM applications a ${scopeSql} ORDER BY a.updated_at DESC LIMIT 6`, [...scopeParams]))
      .map(async (row) => applicationOut(await applicationRow(row.id))))

    const base = {
      total,
      statusCounts,
      pendingReview,
      documents: {
        pending: documentCounts.PENDING_REVIEW || 0,
        quarantined: documentCounts.QUARANTINED || 0,
        accepted: documentCounts.ACCEPTED || 0,
        rejected: documentCounts.REJECTED || 0,
      },
      recent,
    }

    if (isAgency) {
      const agency = await sql.get('SELECT * FROM agencies WHERE id = ?', [user.agency_id])
      return {
        ...base,
        agency: agencyOut(agency),
        drafts: statusCounts.DRAFT,
        infoRequired: statusCounts.INFORMATION_REQUIRED,
        preAdmission: statusCounts.PRE_ADMISSION_ISSUED + statusCounts.DOCUMENTS_PENDING + statusCounts.DOCUMENTS_REQUIRED,
        admissions: statusCounts.ADMISSION_NOTICE_ISSUED + statusCounts.VISA_DOCUMENT_PENDING + statusCounts.VISA_DOCUMENT_READY,
        completed: statusCounts.REGISTERED,
        notices: await sql.all(`SELECT n.id, n.type, n.version, n.filename, n.issued_at, a.ref, a.id AS application_id
          FROM notices n JOIN applications a ON a.id = n.application_id WHERE a.agency_id = ? ORDER BY n.issued_at DESC LIMIT 8`, [user.agency_id]),
      }
    }

    const agencies = (await sql.all(`SELECT ag.*, (SELECT COUNT(*) FROM applications a WHERE a.agency_id = ag.id) AS applications
      FROM agencies ag ORDER BY ag.name`, [])).map((agency) => ({ ...agencyOut(agency), applications: agency.applications }))
    const quotaRows = await sql.all(`SELECT q.*, i.code AS intake_code, i.label_en AS intake_label, i.label_zh AS intake_label_zh
      FROM quotas q JOIN intakes i ON i.id = q.intake_id
      ORDER BY i.code, q.country`, [])
    return {
      ...base,
      agencies,
      agencyCounts: {
        total: agencies.length,
        active: agencies.filter((agency) => agency.status === 'ACTIVE').length,
        suspended: agencies.filter((agency) => agency.status === 'SUSPENDED').length,
        expiring: agencies.filter((agency) => agency.daysToExpiry !== null && agency.daysToExpiry >= 0 && agency.daysToExpiry <= 60).length,
        expired: agencies.filter((agency) => agency.status === 'EXPIRED' || agency.contractExpired).length,
      },
      quotas: quotaRows.map((row) => ({
        id: row.id, intakeId: row.intake_id, intake: row.intake_code, intakeLabel: row.intake_label, intakeLabelZh: row.intake_label_zh,
        country: row.country, capacity: row.capacity, reserved: row.reserved, consumed: row.consumed,
        available: row.capacity - row.reserved - row.consumed,
      })),
      readyForMigration: statusCounts.REGISTERED,
      awaitingAdmission: statusCounts.DOCUMENTS_ACCEPTED + statusCounts.ADMISSION_APPROVED,
      notices: await sql.all(`SELECT n.id, n.type, n.version, n.filename, n.issued_at, a.ref
        FROM notices n JOIN applications a ON a.id = n.application_id ORDER BY n.issued_at DESC LIMIT 8`, []),
    }
  })

  route('GET', /^\/agencies$/, async ({ user }) => {
    if (user.role === 'STUDENT') throw forbidden()
    if (user.role === 'AGENCY') {
      const agency = await sql.get('SELECT * FROM agencies WHERE id = ?', [user.agency_id])
      return { agencies: [agencyOut(agency)] }
    }
    const rows = await sql.all(`SELECT ag.*, (SELECT COUNT(*) FROM applications a WHERE a.agency_id = ag.id) AS applications,
      (SELECT COUNT(*) FROM users u WHERE u.agency_id = ag.id AND u.status = 'ACTIVE') AS users
      FROM agencies ag ORDER BY ag.name`, [])
    return {
      agencies: rows.map((row) => ({ ...agencyOut(row), applications: row.applications, users: row.users })),
    }
  })

  route('GET', /^\/agencies\/([\w-]+)$/, async ({ user, params }) => {
    if (user.role === 'STUDENT') throw forbidden()
    if (user.role === 'AGENCY' && user.agency_id !== params[0]) throw notFound('Agency not found.')
    const agency = await sql.get('SELECT * FROM agencies WHERE id = ?', [params[0]])
    if (!agency) throw notFound('Agency not found.')
    const users = user.role === 'AGENCY'
      ? await sql.all('SELECT * FROM users WHERE agency_id = ? ORDER BY name', [agency.id])
      : await sql.all('SELECT * FROM users WHERE agency_id = ? ORDER BY role, name', [agency.id])
    return {
      agency: agencyOut(agency),
      users: users.map((row) => ({ ...publicUser(row), agency: undefined })),
      applications: await Promise.all((await sql.all('SELECT id FROM applications WHERE agency_id = ? ORDER BY updated_at DESC LIMIT 50', [agency.id]))
        .map(async (row) => applicationOut(await applicationRow(row.id)))),
      contracts: ((await sql.all('SELECT * FROM audit_log WHERE entity_type = ? AND entity_id = ? ORDER BY id DESC LIMIT 20', ['agency', agency.id]))).map((row) => ({ at: row.at, actor: row.actor_name, action: row.action, summary: row.summary })),
    }
  })

  route('POST', /^\/agencies$/, async ({ user, body, requestId }) => {
    if (user.role !== 'ADMIN') throw forbidden('Only an administrator creates agencies.')
    for (const [field, label] of [['name', 'Agency name'], ['country', 'Country'], ['contactEmail', 'Contact email']]) {
      if (!body[field]) throw bad(`${label} is required.`)
    }
    if (!emailOk(body.contactEmail)) throw bad('Enter a valid contact email.')
    const id = uuid()
    const ref = `SYCU-AG-${String((await sql.get('SELECT COUNT(*) AS count FROM agencies', [])).count + 1).padStart(3, '0')}`
    await sql.run(`INSERT INTO agencies (id, ref, name, legal_name, country, city, address, phone, website, licence,
      contact_name, contact_email, contact_phone, contract_start, contract_end, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`, [id, ref, body.name, body.legalName || null, body.country, body.city || null, body.address || null,
        body.phone || null, body.website || null, body.licence || null, body.contactName || null,
        body.contactEmail, body.contactPhone || null, body.contractStart || today(), body.contractEnd || null,
        now(), now()])
    let account = null
    if (body.adminUser?.email) {
      if (!emailOk(body.adminUser.email)) throw bad('Enter a valid agency account email.')
      if (await sql.get('SELECT 1 FROM users WHERE email = ?', [body.adminUser.email])) throw bad('That email already has an account.', 'email_taken', 409)
      const tempPassword = randomPassword()
      const userId = uuid()
      await sql.run(`INSERT INTO users (id, email, name, role, agency_id, phone, password_hash, must_change_password, status, created_at, updated_at)
        VALUES (?, ?, ?, 'AGENCY', ?, ?, ?, 1, 'ACTIVE', ?, ?)`, [userId, body.adminUser.email.trim(), body.adminUser.name || body.contactName || body.name,
          id, body.contactPhone || null, hashPassword(tempPassword), now(), now()])
      account = { email: body.adminUser.email.trim(), tempPassword }
    }
    await auditFor(user, {
      action: 'Agency created', entityType: 'agency', entityId: id, summary: `${body.name} (${ref})`, requestId,
    })
    return { agency: agencyOut(await sql.get('SELECT * FROM agencies WHERE id = ?', [id])), account }
  })

  route('PATCH', /^\/agencies\/([\w-]+)$/, async ({ user, params, body, requestId }) => {
    if (!['ADMIN', 'MANAGEMENT'].includes(user.role)) throw forbidden()
    const agency = await sql.get('SELECT * FROM agencies WHERE id = ?', [params[0]])
    if (!agency) throw notFound('Agency not found.')
    const contractChanged = (body.contractStart && body.contractStart !== agency.contract_start)
      || (body.contractEnd && body.contractEnd !== agency.contract_end)
    if (contractChanged && !String(body.reason || '').trim()) throw bad('Add a reason for the contract change.')
    const fields = {
      name: body.name ?? agency.name,
      legal_name: body.legalName ?? agency.legal_name,
      country: body.country ?? agency.country,
      city: body.city ?? agency.city,
      address: body.address ?? agency.address,
      phone: body.phone ?? agency.phone,
      website: body.website ?? agency.website,
      licence: body.licence ?? agency.licence,
      contact_name: body.contactName ?? agency.contact_name,
      contact_email: body.contactEmail ?? agency.contact_email,
      contact_phone: body.contactPhone ?? agency.contact_phone,
      contract_start: body.contractStart ?? agency.contract_start,
      contract_end: body.contractEnd ?? agency.contract_end,
    }
    await sql.run(`UPDATE agencies SET name = ?, legal_name = ?, country = ?, city = ?, address = ?, phone = ?, website = ?,
      licence = ?, contact_name = ?, contact_email = ?, contact_phone = ?, contract_start = ?, contract_end = ?, updated_at = ?
      WHERE id = ?`, [fields.name, fields.legal_name, fields.country, fields.city, fields.address, fields.phone, fields.website,
        fields.licence, fields.contact_name, fields.contact_email, fields.contact_phone, fields.contract_start,
        fields.contract_end, now(), agency.id])
    await auditFor(user, {
      action: contractChanged ? 'Agency contract updated' : 'Agency profile updated', entityType: 'agency',
      entityId: agency.id, summary: `${fields.name}: contract ${fields.contract_start} to ${fields.contract_end}`,
      reason: body.reason || null, requestId,
    })
    return { agency: agencyOut(await sql.get('SELECT * FROM agencies WHERE id = ?', [agency.id])) }
  })

  route('POST', /^\/agencies\/([\w-]+)\/status$/, async ({ user, params, body, requestId }) => {
    const agency = await sql.get('SELECT * FROM agencies WHERE id = ?', [params[0]])
    if (!agency) throw notFound('Agency not found.')
    const status = String(body.status || '').toUpperCase()
    if (!['ACTIVE', 'SUSPENDED'].includes(status)) throw bad('Choose active or suspended.')
    const isSelf = user.role === 'AGENCY' && user.agency_id === agency.id
    if (user.role === 'AGENCY' && !isSelf) throw forbidden()
    if (isSelf && status === 'ACTIVE' && agency.suspended_by && agency.suspended_by !== 'AGENCY_SELF') {
      throw bad('The institution suspended this agency. Contact the admissions office.', 'staff_suspension', 403)
    }
    if (status === 'SUSPENDED' && !String(body.reason || '').trim()) throw bad('Add a reason for the suspension.')
    if (isSelf && status === 'SUSPENDED') {
      await sql.run(`UPDATE agencies SET status = 'SUSPENDED', suspended_by = 'AGENCY_SELF', suspended_at = ?, suspension_reason = ?, updated_at = ? WHERE id = ?`, [now(), body.reason, now(), agency.id])
    } else {
      await sql.run(`UPDATE agencies SET status = ?, suspended_by = ?, suspended_at = ?, suspension_reason = ?, updated_at = ? WHERE id = ?`, [status, status === 'SUSPENDED' ? user.id : null, status === 'SUSPENDED' ? now() : null,
          status === 'SUSPENDED' ? body.reason : null, now(), agency.id])
    }
    if (status === 'SUSPENDED') {
      await sql.run(`UPDATE sessions SET revoked_at = ? WHERE user_id IN (SELECT id FROM users WHERE agency_id = ?) AND revoked_at IS NULL`, [now(), agency.id])
    }
    await auditFor(user, {
      action: status === 'SUSPENDED' ? 'Agency suspended' : 'Agency reactivated', entityType: 'agency',
      entityId: agency.id, summary: `${agency.name} ${status.toLowerCase()}`, reason: body.reason || null, requestId,
    })
    await notify({
      audience: isSelf ? 'STAFF' : 'AGENCY', agencyId: agency.id, type: 'AGENCY_STATUS',
      title: `Agency ${status.toLowerCase()}`, body: String(body.reason || ''), entityType: 'agency', entityId: agency.id,
    })
    return { agency: agencyOut(await sql.get('SELECT * FROM agencies WHERE id = ?', [agency.id])) }
  })

  route('POST', /^\/agencies\/([\w-]+)\/users$/, async ({ user, params, body, requestId }) => {
    if (user.role !== 'ADMIN') throw forbidden()
    const agency = await sql.get('SELECT * FROM agencies WHERE id = ?', [params[0]])
    if (!agency) throw notFound('Agency not found.')
    if (!emailOk(body.email)) throw bad('Enter a valid email address.')
    if (await sql.get('SELECT 1 FROM users WHERE email = ?', [body.email])) throw bad('That email already has an account.', 'email_taken', 409)
    const tempPassword = randomPassword()
    const userId = uuid()
    await sql.run(`INSERT INTO users (id, email, name, role, agency_id, phone, password_hash, must_change_password, status, created_at, updated_at)
      VALUES (?, ?, ?, 'AGENCY', ?, ?, ?, 1, 'ACTIVE', ?, ?)`, [userId, body.email.trim(), body.name || agency.contact_name || agency.name, agency.id, body.phone || null,
        hashPassword(tempPassword), now(), now()])
    await auditFor(user, {
      action: 'Agency account created', entityType: 'user', entityId: userId, agencyId: agency.id,
      summary: `${body.email} for ${agency.name}`, requestId,
    })
    return { user: publicUser(await sql.get('SELECT * FROM users WHERE id = ?', [userId])), tempPassword }
  })

  route('GET', /^\/users$/, async ({ user, query }) => {
    if (user.role !== 'ADMIN') throw forbidden()
    const rows = query.role
      ? await sql.all('SELECT * FROM users WHERE role = ? ORDER BY name', [query.role])
      : await sql.all('SELECT * FROM users ORDER BY role, name', [])
    return {
      users: await Promise.all(rows.map(async (row) => ({
        ...publicUser(row, row.agency_id ? await sql.get('SELECT * FROM agencies WHERE id = ?', [row.agency_id]) : null),
      }))),
    }
  })

  route('POST', /^\/users$/, async ({ user, body }) => {
    if (user.role !== 'ADMIN') throw forbidden()
    if (!['ADMIN', 'MANAGEMENT'].includes(body.role)) throw bad('Choose the admin or management role.')
    if (!emailOk(body.email)) throw bad('Enter a valid email address.')
    if (await sql.get('SELECT 1 FROM users WHERE email = ?', [body.email])) throw bad('That email already has an account.', 'email_taken', 409)
    const tempPassword = randomPassword()
    const id = uuid()
    await sql.run(`INSERT INTO users (id, email, name, role, agency_id, password_hash, must_change_password, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, NULL, ?, 1, 'ACTIVE', ?, ?)`, [id, body.email.trim(), String(body.name || '').trim() || body.email, body.role, hashPassword(tempPassword), now(), now()])
    await auditFor(user, {
      action: 'Staff account created', entityType: 'user', entityId: id,
      summary: `${body.email} as ${body.role}`,
    })
    return { user: publicUser(await sql.get('SELECT * FROM users WHERE id = ?', [id])), tempPassword }
  })

  route('PATCH', /^\/users\/([\w-]+)$/, async ({ user, params, body }) => {
    if (user.role !== 'ADMIN') throw forbidden()
    const target = await sql.get('SELECT * FROM users WHERE id = ?', [params[0]])
    if (!target) throw notFound('User not found.')
    if (target.id === user.id) throw bad('You cannot change your own status.')
    if (body.status && !['ACTIVE', 'SUSPENDED', 'DISABLED'].includes(body.status)) throw bad('Invalid status.')
    if (target.role === 'ADMIN' && body.status && body.status !== 'ACTIVE') {
      const admins = (await sql.get("SELECT COUNT(*) AS count FROM users WHERE role = 'ADMIN' AND status = 'ACTIVE'", [])).count
      if (admins <= 1) throw bad('Keep at least one active administrator.')
    }
    await sql.run('UPDATE users SET status = ?, name = ?, updated_at = ? WHERE id = ?', [body.status || target.status, body.name || target.name, now(), target.id])
    if (body.status && body.status !== 'ACTIVE') await revokeUserSessions(target.id)
    await auditFor(user, {
      action: 'Account status changed', entityType: 'user', entityId: target.id,
      summary: `${target.email}: ${target.status} to ${body.status || target.status}`, reason: body.reason || null,
    })
    return { user: publicUser(await sql.get('SELECT * FROM users WHERE id = ?', [target.id])) }
  })

  route('POST', /^\/users\/([\w-]+)\/reset-password$/, async ({ user, params }) => {
    if (user.role !== 'ADMIN') throw forbidden()
    const target = await sql.get('SELECT * FROM users WHERE id = ?', [params[0]])
    if (!target) throw notFound('User not found.')
    const tempPassword = randomPassword()
    await sql.run('UPDATE users SET password_hash = ?, must_change_password = 1, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?', [hashPassword(tempPassword), now(), target.id])
    await revokeUserSessions(target.id)
    await auditFor(user, {
      action: 'Password reset by administrator', entityType: 'user', entityId: target.id,
      summary: `${target.email} must choose a new password at next sign-in`,
    })
    return { tempPassword }
  })
}

/* --------------------------- capacity and settings ------------------------- */

function configRoutes(route) {
  route('GET', /^\/majors$/, async () => ({
    majors: (await sql.all('SELECT * FROM majors ORDER BY school_en, name_en', [])).map((row) => ({
      id: row.id, code: row.code, name: row.name_en, nameZh: row.name_zh, school: row.school_en,
      schoolZh: row.school_zh, degree: row.degree, years: row.years, tuition: row.tuition,
      currency: row.currency, language: row.language, status: row.status,
    })),
  }))

  route('POST', /^\/majors$/, async ({ user, body }) => {
    if (user.role !== 'ADMIN') throw forbidden()
    if (!body.name || !body.code) throw bad('A major needs a code and a name.')
    const id = body.id || uuid()
    await sql.run(`INSERT INTO majors (id, code, name_en, name_zh, school_en, school_zh, degree, years, tuition, currency, language, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`, [id, body.code, body.name, body.nameZh || body.name, body.school || 'SYCU', body.schoolZh || '',
        body.degree || 'Bachelor', Number(body.years) || 4, Number(body.tuition) || 0, 'CNY',
        body.language || 'English', now(), now()])
    await auditFor(user, { action: 'Major created', entityType: 'major', entityId: id, summary: `${body.code} ${body.name}` })
    return { ok: true, id }
  })

  route('PATCH', /^\/majors\/([\w-]+)$/, async ({ user, params, body }) => {
    if (user.role !== 'ADMIN') throw forbidden()
    const major = await sql.get('SELECT * FROM majors WHERE id = ?', [params[0]])
    if (!major) throw notFound('Major not found.')
    await sql.run(`UPDATE majors SET name_en = ?, name_zh = ?, school_en = ?, tuition = ?, years = ?, language = ?,
      status = ?, updated_at = ? WHERE id = ?`, [body.name ?? major.name_en, body.nameZh ?? major.name_zh, body.school ?? major.school_en,
        Number(body.tuition ?? major.tuition), Number(body.years ?? major.years), body.language ?? major.language,
        body.status ?? major.status, now(), major.id])
    await auditFor(user, {
      action: 'Major updated', entityType: 'major', entityId: major.id,
      summary: `${major.code}: tuition ${major.tuition} to ${body.tuition ?? major.tuition}`, reason: body.reason || null,
    })
    return { ok: true }
  })

  route('GET', /^\/intakes$/, async () => ({
    intakes: (await sql.all('SELECT * FROM intakes ORDER BY code DESC', [])).map((row) => ({
      id: row.id, code: row.code, label: row.label_en, labelZh: row.label_zh,
      opensOn: row.opens_on, closesOn: row.closes_on, status: row.status,
    })),
  }))

  route('PATCH', /^\/intakes\/([\w-]+)$/, async ({ user, params, body }) => {
    if (user.role !== 'ADMIN') throw forbidden()
    const intake = await sql.get('SELECT * FROM intakes WHERE id = ?', [params[0]])
    if (!intake) throw notFound('Intake not found.')
    const reason = String(body.reason || '').trim()
    const changes = (body.opensOn && body.opensOn !== intake.opens_on) || (body.closesOn && body.closesOn !== intake.closes_on) || (body.status && body.status !== intake.status)
    if (changes && !reason) throw bad('Add a reason for changing the intake window or status.', 'reason_required')
    await sql.run('UPDATE intakes SET opens_on = ?, closes_on = ?, status = ? WHERE id = ?', [body.opensOn ?? intake.opens_on, body.closesOn ?? intake.closes_on, body.status ?? intake.status, intake.id])
    await auditFor(user, {
      action: 'Intake updated', entityType: 'intake', entityId: intake.id,
      summary: `${intake.code}: ${intake.status} -> ${body.status ?? intake.status}, window ${body.opensOn ?? intake.opens_on} to ${body.closesOn ?? intake.closes_on}`,
      reason: reason || null,
    })
    return { ok: true, intake: await sql.get('SELECT * FROM intakes WHERE id = ?', [intake.id]) }
  })

  route('GET', /^\/capacity$/, async ({ user }) => {
    if (user.role === 'STUDENT') throw forbidden()
    const rows = await sql.all(`SELECT q.*, i.code AS intake_code, i.label_en AS intake_label, i.label_zh AS intake_label_zh
      FROM quotas q JOIN intakes i ON i.id = q.intake_id
      ORDER BY i.code DESC, q.country`, [])
    return {
      quotas: rows.map((row) => ({
        id: row.id, intakeId: row.intake_id, intake: row.intake_code,
        intakeLabel: row.intake_label, intakeLabelZh: row.intake_label_zh, country: row.country,
        capacity: row.capacity, reserved: row.reserved, consumed: row.consumed,
        available: row.capacity - row.reserved - row.consumed, updatedAt: row.updated_at,
      })),
    }
  })

  route('POST', /^\/quotas$/, async ({ user, body }) => {
    if (!['ADMIN', 'MANAGEMENT'].includes(user.role)) throw forbidden()
    if (!body.intakeId) throw bad('Select an intake.')
    const intake = await sql.get('SELECT id FROM intakes WHERE id = ?', [body.intakeId])
    if (!intake) throw bad('Select a valid intake.')
    const country = String(body.country || '').trim()
    if (!country || country === '*') throw bad('Capacity is per country. Enter one country name.', 'country_required')
    if (!Number.isInteger(Number(body.capacity)) || Number(body.capacity) < 0) throw bad('Enter a whole capacity.')
    const existing = await sql.get('SELECT * FROM quotas WHERE intake_id = ? AND country = ?', [body.intakeId, country])
    if (existing) throw bad('A quota already exists for this intake and country.', 'duplicate', 409)
    await sql.run(`INSERT INTO quotas (intake_id, country, capacity, reason, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)`, [body.intakeId, country, Number(body.capacity), body.reason || null, user.id, now()])
    await auditFor(user, {
      action: 'Admission capacity created', entityType: 'quota', entityId: `${body.intakeId}:${country}`,
      summary: `Capacity ${body.capacity}`, reason: body.reason || null,
    })
    return { ok: true }
  })

  route('PATCH', /^\/quotas\/(\d+)$/, async ({ user, params, body }) => {
    if (!['ADMIN', 'MANAGEMENT'].includes(user.role)) throw forbidden()
    const quota = await sql.get('SELECT * FROM quotas WHERE id = ?', [Number(params[0])])
    if (!quota) throw notFound('Quota not found.')
    const capacity = Number(body.capacity)
    if (!Number.isInteger(capacity) || capacity < 0) throw bad('Enter a whole capacity.')
    if (capacity < quota.reserved + quota.consumed) throw bad('Capacity cannot be below the reserved and consumed seats.')
    if (!String(body.reason || '').trim()) throw bad('Add a reason for the capacity change.')
    await sql.run('UPDATE quotas SET capacity = ?, reason = ?, updated_by = ?, updated_at = ? WHERE id = ?', [capacity, body.reason, user.id, now(), quota.id])
    await auditFor(user, {
      action: 'Admission capacity changed', entityType: 'quota', entityId: String(quota.id),
      summary: `${quota.intake_id}/${quota.country}: ${quota.capacity} to ${capacity}`,
      reason: body.reason,
    })
    return { ok: true }
  })

  route('GET', /^\/settings$/, async ({ user }) => {
    if (!['ADMIN', 'MANAGEMENT'].includes(user.role)) throw forbidden()
    const keys = user.role === 'ADMIN'
      ? null
      : ['institution', 'eligibility', 'payments', 'scholarship', 'documents', 'exportMapping', 'notifications', 'countryPolicy', 'fees', 'workflow', 'documentRules']
    const rows = await sql.all('SELECT key, value, updated_at FROM settings', [])
    const result = {}
    for (const row of rows) {
      if (keys && !keys.includes(row.key)) continue
      try { result[row.key] = typeof row.value === 'string' ? JSON.parse(row.value) : row.value } catch { /* skip unreadable setting */ }
    }
    return { settings: result }
  })

  route('PUT', /^\/settings\/([\w]+)$/, async ({ user, params, body }) => {
    const admissionKeys = ['eligibility', 'countryPolicy', 'fees', 'paymentAccount', 'workflow', 'documentRules']
    const allowedBy = (key) => user.role === 'ADMIN' || (user.role === 'MANAGEMENT' && admissionKeys.includes(key) && key !== 'paymentAccount')
    if (!allowedBy(params[0])) throw forbidden()
    if (!['institution', 'eligibility', 'payments', 'scholarship', 'documents', 'exportMapping', 'notifications', ...admissionKeys].includes(params[0])) {
      throw bad('Unknown setting.')
    }
    if (!body.value || typeof body.value !== 'object') throw bad('Send the full setting value.')
    if (!String(body.reason || '').trim()) throw bad('Add a reason for the change.')
    const before = await setting(params[0], {})
    await setSetting(params[0], body.value, null)
    await auditFor(user, {
      action: 'Configuration changed', entityType: 'setting', entityId: params[0],
      summary: `${params[0]} updated`, reason: body.reason,
    })
    return { value: await setting(params[0], {}), before }
  })

  route('GET', /^\/requirements$/, async () => ({
    requirements: (await requiredDocuments(null)).map((row) => ({
      code: row.code, label: row.label_en, labelZh: row.label_zh, required: Boolean(row.required),
      condition: row.condition || 'ALWAYS', instructions: row.instructions || null,
    })),
  }))
}

/* ------------------------------ notifications ------------------------------ */

function notificationRoutes(route) {
  route('GET', /^\/notifications$/, async ({ user }) => {
    const rows = user.role === 'AGENCY'
      ? await sql.all("SELECT * FROM notifications WHERE audience = 'AGENCY' AND agency_id = ? ORDER BY id DESC LIMIT 50", [user.agency_id])
      : user.role === 'STUDENT'
        ? await sql.all("SELECT * FROM notifications WHERE audience = 'STUDENT' AND user_id = ? ORDER BY id DESC LIMIT 50", [user.id])
        : await sql.all("SELECT * FROM notifications WHERE audience = 'STAFF' ORDER BY id DESC LIMIT 50", [])
    return {
      notifications: rows.map((row) => ({
        id: row.id, type: row.type, title: row.title, body: row.body, read: Boolean(row.read),
        entityType: row.entity_type, entityId: row.entity_id, createdAt: row.created_at,
      })),
      unread: rows.filter((row) => !row.read).length,
    }
  })

  route('POST', /^\/notifications\/(\d+)\/read$/, async ({ user, params }) => {
    if (user.role === 'AGENCY') {
      await sql.run("UPDATE notifications SET read = 1 WHERE id = ? AND audience = 'AGENCY' AND agency_id = ?", [Number(params[0]), user.agency_id])
    } else if (user.role === 'STUDENT') {
      await sql.run("UPDATE notifications SET read = 1 WHERE id = ? AND audience = 'STUDENT' AND user_id = ?", [Number(params[0]), user.id])
    } else {
      await sql.run("UPDATE notifications SET read = 1 WHERE id = ? AND audience = 'STAFF'", [Number(params[0])])
    }
    return { ok: true }
  })

  route('POST', /^\/notifications\/read-all$/, async ({ user }) => {
    if (user.role === 'AGENCY') {
      await sql.run("UPDATE notifications SET read = 1 WHERE audience = 'AGENCY' AND agency_id = ?", [user.agency_id])
    } else if (user.role === 'STUDENT') {
      await sql.run("UPDATE notifications SET read = 1 WHERE audience = 'STUDENT' AND user_id = ?", [user.id])
    } else {
      await sql.run("UPDATE notifications SET read = 1 WHERE audience = 'STAFF'", [])
    }
    return { ok: true }
  })
}

/* ---------------------------------- audit --------------------------------- */

function auditRoutes(route) {
  route('GET', /^\/audit$/, async ({ user, query }) => {
    if (!['ADMIN', 'MANAGEMENT'].includes(user.role)) throw forbidden('Audit history is for staff.')
    const page = Math.max(1, Number(query.page) || 1)
    const pageSize = Math.min(200, Math.max(10, Number(query.pageSize) || 50))
    const where = []
    const params = []
    if (query.action) { where.push('action LIKE ?'); params.push(`%${query.action}%`) }
    if (query.entity) { where.push('entity_type = ?'); params.push(query.entity) }
    if (query.agencyId) { where.push('agency_id = ?'); params.push(query.agencyId) }
    if (query.q) {
      const term = `%${query.q}%`
      where.push('(actor_name LIKE ? OR summary LIKE ? OR entity_id LIKE ?)')
      params.push(term, term, term)
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : ''
    const total = (await sql.get(`SELECT COUNT(*) AS count FROM audit_log ${clause}`, [...params])).count
    const rows = await sql.all(`SELECT * FROM audit_log ${clause} ORDER BY id DESC LIMIT ? OFFSET ?`, [...params, pageSize, (page - 1) * pageSize])
    return {
      total, page, pageSize,
      records: rows.map((row) => ({
        id: row.id, at: row.at, actorId: row.actor_id, actor: row.actor_name, role: row.actor_role,
        agencyId: row.agency_id, action: row.action, entityType: row.entity_type, entityId: row.entity_id,
        summary: row.summary, reason: row.reason, requestId: row.request_id, hash: row.hash, prevHash: row.prev_hash,
      })),
    }
  })
}

/* --------------------------------- export --------------------------------- */

function csvCell(value) {
  const text = String(value ?? '')
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

function splitName(fullName) {
  const parts = String(fullName || '').trim().split(/\s+/)
  if (parts.length === 1) return { family: parts[0], given: '' }
  return { family: parts[parts.length - 1], given: parts.slice(0, -1).join(' ') }
}

async function exportMapping() {
  return await setting('exportMapping', {
    version: 'SYCUMAIN-STUDENT-IMPORT-2026.1',
    columns: [
      { key: 'familyName', header: 'last_name' },
      { key: 'givenName', header: 'first_name' },
      { key: 'email', header: 'email' },
      { key: 'studentId', header: 'student_id' },
    ],
    note: 'Matches POST /api/v1/students/import: student_id, first_name, last_name, email. The importer does not accept passport fields.',
  })
}

export async function exportCandidates(intakeId) {
  const rows = await sql.all(`SELECT a.id, a.student_id, a.major_id, a.ref, a.status, a.intake_id, s.passport_no, s.passport_normalized,
      s.passport_country, s.full_name, s.dob, s.gender, s.nationality, s.email, s.phone, s.student_no,
      m.code AS major_code, m.name_en AS major_name, m.name_zh AS major_name_zh,
      i.code AS intake_code, i.label_zh AS intake_label_zh
    FROM applications a JOIN students s ON s.id = a.student_id
    JOIN majors m ON m.id = a.major_id JOIN intakes i ON i.id = a.intake_id
    WHERE a.intake_id = ? AND a.status = 'REGISTERED' ORDER BY s.full_name`, [intakeId])
  return rows
}

function validationFor(row) {
  const issues = []
  if (!row.passport_no) issues.push('Passport number is missing.')
  if (!row.passport_country) issues.push('Passport country is missing.')
  if (!row.full_name) issues.push('Full name is missing.')
  if (!row.dob) issues.push('Date of birth is missing.')
  if (!row.nationality) issues.push('Nationality is missing.')
  if (!row.gender) issues.push('Gender is missing.')
  if (!row.email && !row.phone) issues.push('No contact email or phone.')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.dob || '')) issues.push('Date of birth must use YYYY-MM-DD.')
  return issues
}

async function exportRows(rows) {
  const mapping = await exportMapping()
  const prepared = rows.map((row) => {
    const name = splitName(row.full_name)
    const values = {
      studentId: row.student_no || '',
      passportNumber: row.passport_no, passportCountry: row.passport_country,
      familyName: name.family, givenName: name.given,
      fullName: row.full_name, gender: row.gender, dateOfBirth: row.dob, nationality: row.nationality,
      email: row.email, phone: row.phone, majorCode: row.major_code, majorName: row.major_name,
      intake: row.intake_code, studentType: 'International', applicationRef: row.ref,
    }
    return { row, values, issues: validationFor(row) }
  })
  const headers = mapping.columns.map((column) => column.header)
  const lines = [headers.map(csvCell).join(',')]
  for (const item of prepared) {
    lines.push(mapping.columns.map((column) => csvCell(item.values[column.key])).join(','))
  }
  return { csv: `\uFEFF${lines.join('\r\n')}\r\n`, prepared, mapping }
}

function exportRoutes(route) {
  route('POST', /^\/exports\/preview$/, async ({ user, body }) => {
    if (!['ADMIN', 'MANAGEMENT'].includes(user.role)) throw forbidden()
    const intakeId = body.intakeId
    if (!await sql.get('SELECT 1 FROM intakes WHERE id = ?', [intakeId])) throw bad('Select an intake.')
    let rows = await exportCandidates(intakeId)
    if (Array.isArray(body.applicationIds) && body.applicationIds.length) {
      const wanted = new Set(body.applicationIds)
      rows = rows.filter((row) => wanted.has(row.id))
    }
    const { prepared, mapping } = await exportRows(rows)
    const problems = prepared.filter((item) => item.issues.length)
      .map((item) => ({ id: item.row.id, ref: item.row.ref, name: item.row.full_name, issues: item.issues }))
    const duplicates = []
    const seen = new Map()
    for (const item of prepared) {
      const key = `${item.row.passport_normalized}|${item.row.passport_country}`
      if (seen.has(key)) duplicates.push({ passport: item.row.passport_no, refs: [seen.get(key), item.row.ref] })
      else seen.set(key, item.row.ref)
    }
    const prior = await sql.all('SELECT id, created_at, student_ids FROM exports WHERE intake_id = ? ORDER BY created_at DESC', [intakeId])
    const priorIds = new Set(prior.flatMap((entry) => JSON.parse(entry.student_ids || '[]')))
    const repeated = prepared.filter((item) => priorIds.has(item.row.student_id)).map((item) => item.row.ref)
    return {
      mappingVersion: mapping.version,
      columns: mapping.columns.map((column) => column.header),
      total: prepared.length,
      valid: prepared.filter((item) => item.issues.length === 0).length,
      problems,
      duplicates,
      repeated,
      numbersPending: prepared.filter((item) => !item.row.student_no).length,
      exportedBefore: prior.map((entry) => ({ id: entry.id, at: entry.created_at })),
      rows: prepared.map((item) => ({
        id: item.row.id, ref: item.row.ref, name: item.row.full_name,
        passport: item.row.passport_no, major: item.row.major_name, majorZh: item.row.major_name_zh,
        intake: item.row.intake_code, intakeLabelZh: item.row.intake_label_zh,
        issues: item.issues,
      })),
      note: mapping.note,
    }
  })

  route('POST', /^\/exports$/, async ({ user, body }) => {
    if (!['ADMIN', 'MANAGEMENT'].includes(user.role)) throw forbidden()
    const intakeId = body.intakeId
    if (!await sql.get('SELECT 1 FROM intakes WHERE id = ?', [intakeId])) throw bad('Select an intake.')
    let rows = await exportCandidates(intakeId)
    if (Array.isArray(body.applicationIds) && body.applicationIds.length) {
      const wanted = new Set(body.applicationIds)
      rows = rows.filter((row) => wanted.has(row.id))
    }
    if (!rows.length) throw bad('No completed students are ready for this intake.', 'nothing_to_export', 409)
    /* The student number is the institution's identifier for SYCUMAIN. It is
       issued here, once, inside a transaction per student, and never reused. */
    const intake = await sql.get('SELECT * FROM intakes WHERE id = ?', [intakeId])
    const majorRows = await sql.all('SELECT id, code FROM majors', [])
    const numbers = await ensureNumbers(rows, { intake, majorById: new Map(majorRows.map((row) => [row.id, row])) })
    rows = rows.map((row) => ({ ...row, student_no: numbers.get(row.student_id) || row.student_no }))
    const unnumbered = rows.filter((row) => !row.student_no)
    if (unnumbered.length) {
      throw new ApiError(409, 'student_number_pending',
        `${unnumbered.length} student(s) have no student number. Check the numbering policy in Settings.`)
    }
    const { csv, prepared, mapping } = await exportRows(rows)
    const invalid = prepared.filter((item) => item.issues.length)
    if (invalid.length && body.allowInvalid !== true) {
      throw new ApiError(422, 'validation_failed', `${invalid.length} student record(s) need correction before export.`)
    }
    const buffer = Buffer.from(csv, 'utf8')
    const id = uuid()
    const filename = `SYCU-SYCUMAIN-${intakeId}-${new Date().toISOString().slice(0, 10)}-${id.slice(0, 6)}.csv`
    const storageKey = storeBuffer(buffer)
    await sql.run(`INSERT INTO exports (id, intake_id, created_by, created_by_name, created_at, filename, storage_key, sha256, mapping_version, student_ids, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [id, intakeId, user.id, user.name, now(), filename, storageKey, checksum(buffer), mapping.version,
        JSON.stringify(prepared.map((item) => item.row.student_id)), body.note || null])
    await auditFor(user, {
      action: 'Student export generated', entityType: 'export', entityId: id,
      summary: `${prepared.length} students for ${intakeId} · mapping ${mapping.version} · sha256 ${checksum(buffer).slice(0, 12)}`,
      reason: body.note || null,
    })
    await notifyStaff({
      type: 'EXPORT_CREATED', title: 'Student export generated',
      body: `${prepared.length} students · ${mapping.version}`, entityType: 'export', entityId: id,
    })
    return { export: { id, filename, sha256: checksum(buffer), mappingVersion: mapping.version, students: prepared.length } }
  })

  route('GET', /^\/exports$/, async ({ user }) => {
    if (!['ADMIN', 'MANAGEMENT'].includes(user.role)) throw forbidden()
    const rows = await sql.all(`SELECT e.*, i.code AS intake_code, i.label_zh AS intake_label_zh FROM exports e JOIN intakes i ON i.id = e.intake_id
      ORDER BY e.created_at DESC LIMIT 100`, [])
    return {
      exports: rows.map((row) => ({
        id: row.id, intake: row.intake_code, intakeLabelZh: row.intake_label_zh, createdAt: row.created_at, createdBy: row.created_by_name,
        filename: row.filename, sha256: row.sha256, mappingVersion: row.mapping_version,
        students: JSON.parse(row.student_ids || '[]').length, notes: row.notes,
      })),
    }
  })

  route('GET', /^\/exports\/([\w-]+)\/file$/, async ({ user, params }) => {
    if (!['ADMIN', 'MANAGEMENT'].includes(user.role)) throw forbidden()
    const row = await sql.get('SELECT * FROM exports WHERE id = ?', [params[0]])
    if (!row) throw notFound('Export not found.')
    const buffer = readStored(row.storage_key)
    if (!buffer) throw notFound('The export file is missing.')
    await auditFor(user, {
      action: 'Student export downloaded', entityType: 'export', entityId: row.id,
      summary: `${row.filename}`,
    })
    return { file: { buffer, filename: row.filename, mime: 'text/csv; charset=utf-8' } }
  })
}

/* -------------------------------- registry -------------------------------- */

export function createApi() {
  const routes = []
  const route = (method, pattern, handler) => routes.push({ method, pattern, handler })

  authRoutes(route)
  publicRoutes(route)
  applicationRoutes(route)
  studentRequestRoutes(route)
  studentRoutes(route)
  admissionRoutes(route)
  staffRoutes(route)
  configRoutes(route)
  notificationRoutes(route)
  auditRoutes(route)
  exportRoutes(route)

  route('GET', /^\/meta$/, async ({ user }) => {
    const institution = await setting('institution', {})
    const eligibilitySettings = await setting('eligibility', {})
    return {
      institution,
      eligibility: { minAge: eligibilitySettings.minAge ?? 18, maxAge: eligibilitySettings.maxAge ?? 30, ageReference: eligibilitySettings.ageReference, restrictedCountries: eligibilitySettings.restrictedCountries || [] },
      payments: ['AGENCY', 'STUDENT'].includes(user?.role) ? undefined : await setting('payments', {}),
      scholarship: await setting('scholarship', {}),
      statuses: STATUSES.map((status) => ({ value: status, label: STATUS_LABELS[status] })),
      majors: (await sql.all("SELECT id, code, name_en, name_zh, school_en, tuition, years, language FROM majors WHERE status = 'ACTIVE' ORDER BY name_en", []))
        .map((row) => ({ id: row.id, code: row.code, name: row.name_en, nameZh: row.name_zh, school: row.school_en, tuition: row.tuition, years: row.years, language: row.language })),
      intakes: (await sql.all('SELECT id, code, label_en, label_zh, opens_on, closes_on, status FROM intakes ORDER BY code DESC', []))
        .map((row) => ({ id: row.id, code: row.code, label: row.label_en, labelZh: row.label_zh, opensOn: row.opens_on, closesOn: row.closes_on, status: row.status })),
      countryPolicy: await setting('countryPolicy', {}),
      fees: await setting('fees', {}),
      paymentAccount: ['AGENCY', 'STUDENT'].includes(user?.role) ? undefined : await setting('paymentAccount', {}),
      workflow: await setting('workflow', {}),
      documentRules: await setting('documentRules', {}),
      /* Presentation hints are opt-in. Production returns null. */
      demoAccounts: loginAccounts() || (process.env.SYCU_DEMO === '0' ? null : DEMO_ACCOUNTS),
    }
  })

  route('GET', /^\/health$/, async () => ({
    ok: true,
    service: 'sycu-agency-api',
    time: now(),
    database: describe(),
    emailProvider: process.env.SYCU_EMAIL_PROVIDER || 'log',
    majors: (await sql.get('SELECT COUNT(*) AS count FROM majors', [])).count,
    applications: (await sql.get('SELECT COUNT(*) AS count FROM applications', [])).count,
  }))

  return async function dispatch(req, res, url, { requestId }) {
    const pathname = url.pathname.replace(/^\/api/, '')
    let match = null
    for (const entry of routes) {
      if (entry.method !== req.method) continue
      const found = pathname.match(entry.pattern)
      if (found) {
        match = { entry, params: found.slice(1) }
        break
      }
    }
    if (!match) throw notFound('Unknown API route.')

    const cookies = Object.fromEntries(String(req.headers.cookie || '').split(';').map((part) => {
      const index = part.indexOf('=')
      return index > 0 ? [part.slice(0, index).trim(), decodeURIComponent(part.slice(index + 1).trim())] : null
    }).filter(Boolean))
    const bearer = String(req.headers.authorization || '').startsWith('Bearer ')
      ? String(req.headers.authorization).slice(7) : null
    const token = bearer || cookies[SESSION_COOKIE] || null
    const current = await sessionUser(token)

    const openPaths = new Set(['/auth/login', '/auth/forgot-password', '/auth/reset-password', '/health', '/meta', '/public/student-requests'])
    if (!openPaths.has(pathname) && !current) {
      throw new ApiError(401, 'unauthenticated', 'Sign in to continue.')
    }
    if (req.method !== 'GET' && cookies[SESSION_COOKIE] && !bearer && req.headers['x-sycu-csrf'] !== 'agency') {
      throw new ApiError(403, 'csrf', 'The request was blocked by cross-site protection.')
    }
    if (current && current.role === 'AGENCY' && current.agency?.status === 'EXPIRED') {
      throw new ApiError(403, 'contract_expired', 'The agency contract has expired.')
    }
    /* A temporary password can only be used to change the password or sign out. */
    const passwordGateExempt = new Set(['/auth/change-password', '/auth/logout', '/auth/me', '/health', '/meta'])
    if (current?.must_change_password && !passwordGateExempt.has(pathname)) {
      throw new ApiError(403, 'password_change_required', 'Change your password before you continue.')
    }

    const query = Object.fromEntries(url.searchParams.entries())
    const context = {
      req, res, url, query, params: match.params, token, user: current,
      ip: clientIp(req),
      requestId,
      body: req.body || {},
    }
    const result = await match.entry.handler(context)
    if (result?.file) {
      const { buffer, filename, mime } = result.file
      res.writeHead(200, {
        'content-type': mime,
        'content-length': buffer.length,
        'content-disposition': `${result.file.inline ? 'inline' : 'attachment'}; filename="${filename.replace(/[^\w.-]/g, '_')}"`,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      })
      res.end(buffer)
      return true
    }
    json(res, result?.status || 200, result || { ok: true })
    return true
  }
}
