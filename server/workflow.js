import { get, all, run, tx, now, setting, recordAudit, notify, queueEmail } from './store.js'
import { forUpdate } from './sql.js'
import { WORKFLOW_RULES } from './brochure.js'

/* Stages follow the Spring 2027 admission workflow:
   submitted -> under initial review -> documents -> initial acceptance ->
   pre-admission notice -> payment -> formal admission -> admission notice ->
   provincial review -> JW202 -> arrival -> registration. */
export const STATUSES = [
  'DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'INFORMATION_REQUIRED',
  'DOCUMENTS_REQUIRED', 'DOCUMENTS_UNDER_REVIEW', 'DOCUMENTS_ACCEPTED',
  'INITIAL_ACCEPTED', 'PRE_ADMISSION_ISSUED',
  'PAYMENT_REQUIRED', 'PAYMENT_SUBMITTED', 'PAYMENT_CONFIRMED',
  'ADMISSION_APPROVED', 'ADMISSION_NOTICE_ISSUED',
  'PROVINCIAL_REVIEW', 'JW202_PROCESSING', 'JW202_ISSUED',
  'AWAITING_ARRIVAL', 'ARRIVED', 'REGISTRATION_PENDING', 'REGISTERED',
  'DECLINED', 'WITHDRAWN',
]

export const STATUS_LABELS = {
  DRAFT: 'Draft',
  SUBMITTED: 'Submitted',
  UNDER_REVIEW: 'Under initial review',
  INFORMATION_REQUIRED: 'Information required',
  DOCUMENTS_REQUIRED: 'Documents incomplete',
  DOCUMENTS_UNDER_REVIEW: 'Documents under review',
  DOCUMENTS_ACCEPTED: 'Documents accepted',
  INITIAL_ACCEPTED: 'Initial acceptance',
  PRE_ADMISSION_ISSUED: 'Pre-admission notice issued',
  PAYMENT_REQUIRED: 'Payment required',
  PAYMENT_SUBMITTED: 'Payment evidence submitted',
  PAYMENT_CONFIRMED: 'Payment confirmed',
  ADMISSION_APPROVED: 'Formal admission',
  ADMISSION_NOTICE_ISSUED: 'Admission notice issued',
  PROVINCIAL_REVIEW: 'Provincial review',
  JW202_PROCESSING: 'JW202 processing',
  JW202_ISSUED: 'JW202 issued',
  AWAITING_ARRIVAL: 'Awaiting arrival',
  ARRIVED: 'Arrived',
  REGISTRATION_PENDING: 'Registration pending',
  REGISTERED: 'Registered',
  DECLINED: 'Declined',
  WITHDRAWN: 'Withdrawn',
}

const STAFF = ['ADMIN', 'MANAGEMENT']
const AGENCY = ['AGENCY']
const APPLICANT = ['AGENCY', 'STUDENT']

export const TRANSITIONS = {
  DRAFT: { SUBMITTED: APPLICANT, WITHDRAWN: APPLICANT },
  SUBMITTED: { UNDER_REVIEW: STAFF, INFORMATION_REQUIRED: STAFF, DECLINED: STAFF, WITHDRAWN: APPLICANT },
  UNDER_REVIEW: {
    DOCUMENTS_UNDER_REVIEW: STAFF, DOCUMENTS_REQUIRED: STAFF, INFORMATION_REQUIRED: STAFF, DECLINED: STAFF,
  },
  INFORMATION_REQUIRED: { SUBMITTED: APPLICANT, WITHDRAWN: APPLICANT },
  DOCUMENTS_REQUIRED: { DOCUMENTS_UNDER_REVIEW: APPLICANT, DECLINED: STAFF, WITHDRAWN: APPLICANT },
  DOCUMENTS_UNDER_REVIEW: { DOCUMENTS_ACCEPTED: STAFF, DOCUMENTS_REQUIRED: STAFF, DECLINED: STAFF },
  DOCUMENTS_ACCEPTED: { INITIAL_ACCEPTED: STAFF, DECLINED: STAFF },
  INITIAL_ACCEPTED: { PRE_ADMISSION_ISSUED: STAFF, DECLINED: STAFF },
  PRE_ADMISSION_ISSUED: { PAYMENT_REQUIRED: STAFF, DECLINED: STAFF, WITHDRAWN: APPLICANT },
  PAYMENT_REQUIRED: { PAYMENT_SUBMITTED: APPLICANT, DECLINED: STAFF, WITHDRAWN: APPLICANT },
  PAYMENT_SUBMITTED: { PAYMENT_CONFIRMED: STAFF, PAYMENT_REQUIRED: STAFF, DECLINED: STAFF },
  PAYMENT_CONFIRMED: { ADMISSION_APPROVED: STAFF },
  ADMISSION_APPROVED: { ADMISSION_NOTICE_ISSUED: STAFF },
  ADMISSION_NOTICE_ISSUED: { PROVINCIAL_REVIEW: STAFF },
  PROVINCIAL_REVIEW: { JW202_PROCESSING: STAFF, DECLINED: STAFF },
  JW202_PROCESSING: { JW202_ISSUED: STAFF },
  JW202_ISSUED: { AWAITING_ARRIVAL: STAFF },
  AWAITING_ARRIVAL: { ARRIVED: STAFF },
  ARRIVED: { REGISTRATION_PENDING: STAFF },
  REGISTRATION_PENDING: { REGISTERED: STAFF },
  REGISTERED: {},
  DECLINED: {},
  WITHDRAWN: {},
}

export const AGENCY_EDITABLE = new Set(['DRAFT', 'INFORMATION_REQUIRED'])
export const AGENCY_DOCUMENT_STATUSES = ['DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'INFORMATION_REQUIRED', 'DOCUMENTS_REQUIRED', 'DOCUMENTS_UNDER_REVIEW']
export const OPEN_STATUSES = STATUSES.filter((status) => !['REGISTERED', 'DECLINED', 'WITHDRAWN'].includes(status))
/* Statuses in which an application still holds an unconsumed reservation.
   ADMISSION_APPROVED converts the reservation to consumed, so a later
   withdrawal or decline must not release capacity again. */
const SEAT_HOLDING_STATUSES = STATUSES.slice(STATUSES.indexOf('INITIAL_ACCEPTED'), STATUSES.indexOf('ADMISSION_APPROVED'))

export function canTransition(from, to, role) {
  return Boolean(TRANSITIONS[from]?.[to]?.includes(role))
}

export function nextStatuses(from, role) {
  return Object.entries(TRANSITIONS[from] || {})
    .filter(([, roles]) => roles.includes(role))
    .map(([to]) => to)
}

export function normalisePassport(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
}

const parseJson = (value, fallback = {}) => {
  if (value === null || value === undefined) return fallback
  if (typeof value === 'object') return value
  try { return JSON.parse(value) } catch { return fallback }
}
export { parseJson }

export const today = () => new Date().toISOString().slice(0, 10)

/* ------------------------------ eligibility ------------------------------- */

function ageBetween(dob, reference) {
  const ref = new Date(reference || Date.now()).getTime()
  const birth = new Date(dob).getTime()
  if (Number.isNaN(ref) || Number.isNaN(birth)) return null
  return (ref - birth) / 86400000 / 365.2425
}

export async function ageAt(dob, intake) {
  const rule = await setting('eligibility', {})
  return ageBetween(dob, rule.ageReference === 'today' ? Date.now() : (intake?.opens_on || Date.now()))
}

export async function eligibility({ student, intake, application = null }) {
  const problems = []
  const rule = await setting('eligibility', { minAge: 18, maxAge: 30, ageReference: 'intake_start' })
  const policy = await setting('countryPolicy', { categories: {} })
  const override = parseJson(application?.eligibility_override, null)
  const approved = Boolean(override && override.approved && override.approvedBy)

  if (!student?.dob) problems.push('Date of birth is required.')
  else {
    const age = ageBetween(student.dob, rule.ageReference === 'today' ? Date.now() : (intake?.opens_on || Date.now()))
    if (age === null) problems.push('Date of birth is not valid.')
    else if (age < (rule.minAge ?? 18)) {
      if (!approved) problems.push(`Applicants must be at least ${rule.minAge ?? 18} years old at the intake start date. A younger applicant needs an approved institutional exception (university approval, parental authorization, guardian undertaking and guardianship documents).`)
    } else if (age > (rule.maxAge ?? 30)) {
      if (!approved) problems.push(`Applicants must be ${rule.maxAge ?? 30} years old or younger at the intake start date unless an institutional exception is approved.`)
    }
  }

  const categories = policy.categories || {}
  const same = (list, value) => (list || []).some((item) => String(item).toLowerCase() === String(value || '').trim().toLowerCase())
  const nationality = student?.nationality || ''
  if (same(categories.banned, nationality)) {
    problems.push('Applications from this country are not eligible for recruitment in this intake.')
  } else if (same(categories.suspended, nationality)) {
    problems.push('Recruitment from this country is currently suspended for this intake.')
  } else if (same(categories.chinaResidentOnly, nationality)) {
    const resident = String(student?.residence_country || '').toLowerCase() === 'china'
    const since = student?.residence_since ? new Date(student.residence_since).getTime() : NaN
    const yearAgo = Date.now() - 365 * 86400000
    if (!(resident && !Number.isNaN(since) && since <= yearAgo)) {
      problems.push('Applicants with this nationality are accepted only when they have lived in China for the previous year. Record the country of residence and the date residence started.')
    }
  }
  return problems
}

/* ------------------------- country quota and seats ------------------------ */

/* Capacity exists only per country. The legacy '*' row is not used. A country
   without its own quota has zero seats until the admissions office adds one. */
export async function quotaState(intakeId, country) {
  const name = String(country || '').trim()
  const row = name
    ? await get(`SELECT * FROM quotas WHERE intake_id = ? AND LOWER(TRIM(country)) = LOWER(TRIM(?)) LIMIT 1`, [intakeId, name])
    : null
  return {
    id: row?.id || null,
    capacity: row?.capacity ?? 0,
    reserved: row?.reserved ?? 0,
    consumed: row?.consumed ?? 0,
    available: row ? row.capacity - row.reserved - row.consumed : 0,
    countrySpecific: Boolean(row),
    country: name || null,
    global: null,
  }
}

export async function countryUsage(intakeId) {
  const quota = await get('SELECT COALESCE(SUM(capacity), 0) AS capacity FROM quotas WHERE intake_id = ?', [intakeId])
  const rows = await all(`SELECT s.nationality AS country,
      SUM(CASE WHEN a.status = 'REGISTERED' THEN 1 ELSE 0 END) AS registered,
      SUM(CASE WHEN a.status = 'ADMISSION_APPROVED' THEN 1 ELSE 0 END) AS admitted,
      SUM(CASE WHEN a.status NOT IN ('DRAFT','DECLINED','WITHDRAWN') THEN 1 ELSE 0 END) AS active
    FROM applications a JOIN students s ON s.id = a.student_id
    WHERE a.intake_id = ? GROUP BY s.nationality`, [intakeId])
  return { capacity: Number(quota?.capacity || 0), countries: rows }
}

async function lockQuota(application) {
  const student = await get('SELECT nationality FROM students WHERE id = ?', [application.student_id])
  const country = String(student?.nationality || '').trim()
  const row = await get(`SELECT * FROM quotas
    WHERE intake_id = ? AND LOWER(TRIM(country)) = LOWER(TRIM(?)) LIMIT 1${forUpdate()}`,
  [application.intake_id, country])
  return { country, row: row || null }
}

/* Live checks shown to the agency while an application is prepared. The same
   checks run again when the application is saved or submitted. */
export async function precheckApplication({
  intakeId = '', majorId = '', nationality = '', dob = '', residenceCountry = '', residenceSince = '',
  passportNo = '', passportCountry = '', excludeApplicationId = null,
} = {}) {
  const problems = []
  const name = String(nationality || '').trim()
  let intake = null
  let major = null
  let quota = null
  if (!intakeId) problems.push('Select an intake.')
  else {
    intake = await get('SELECT * FROM intakes WHERE id = ?', [intakeId])
    if (!intake) problems.push('Select a valid intake.')
    else if (intake.status !== 'OPEN') problems.push('The selected intake is closed.')
    else if (intake.closes_on && today() > intake.closes_on) problems.push(`The application window closed on ${intake.closes_on}.`)
  }
  if (majorId) {
    major = await get('SELECT * FROM majors WHERE id = ?', [majorId])
    if (!major) problems.push('Select a valid major.')
    else if (major.status !== 'ACTIVE') problems.push('This programme is not open for new applications.')
  }
  if (intake && (dob || name)) {
    const found = await eligibility({
      student: { dob, nationality: name, residence_country: residenceCountry, residence_since: residenceSince },
      intake,
    })
    problems.push(...found)
  }
  const passport = normalisePassport(passportNo)
  if (passport && passportCountry) {
    const existing = await get('SELECT * FROM students WHERE passport_normalized = ? AND passport_country = ?', [passport, passportCountry])
    if (existing) {
      const active = excludeApplicationId
        ? await get(`SELECT a.ref FROM applications a WHERE a.student_id = ? AND a.id <> ? AND a.status NOT IN ('DECLINED','WITHDRAWN')`, [existing.id, excludeApplicationId])
        : await get(`SELECT a.ref FROM applications a WHERE a.student_id = ? AND a.status NOT IN ('DECLINED','WITHDRAWN')`, [existing.id])
      if (active) problems.push(`An active application already exists for this passport: ${active.ref}.`)
      else {
        const prior = await get('SELECT a.ref FROM applications a WHERE a.student_id = ? ORDER BY a.created_at DESC LIMIT 1', [existing.id])
        if (prior) problems.push(`This passport already has an application on record (${prior.ref}). Ask the admissions office to reopen it.`)
      }
    }
  }
  if (intake && name) {
    quota = await quotaState(intake.id, name)
    if (quota.available <= 0) {
      problems.push(`No admission slot is available for ${name} in this intake. Ask the admissions office to add capacity for ${name}.`)
    }
  }
  return {
    problems,
    quota,
    major: major ? { id: major.id, code: major.code, name: major.name_en } : null,
    intake: intake ? { id: intake.id, code: intake.code, label: intake.label_en } : null,
  }
}

async function reserveSlot(application) {
  const { row } = await lockQuota(application)
  if (!row || row.reserved + row.consumed >= row.capacity) {
    throw Object.assign(new Error('No admission slot is available for this intake and country.'), { status: 409, code: 'quota_full' })
  }
  const result = await run('UPDATE quotas SET reserved = reserved + 1, updated_at = ? WHERE id = ? AND reserved + consumed < capacity',
    [now(), row.id])
  if (result.changes !== 1) throw Object.assign(new Error('No admission slot is available for this intake and country.'), { status: 409, code: 'quota_full' })
}

async function consumeSlot(application) {
  const { row } = await lockQuota(application)
  if (!row || row.reserved <= 0) throw Object.assign(new Error('The reservation for this application is missing.'), { status: 409, code: 'reservation_missing' })
  const result = await run('UPDATE quotas SET reserved = reserved - 1, consumed = consumed + 1, updated_at = ? WHERE id = ? AND reserved > 0', [now(), row.id])
  if (result.changes !== 1) throw Object.assign(new Error('The reservation for this application is missing.'), { status: 409, code: 'reservation_missing' })
}

async function releaseSlot(application) {
  const { row } = await lockQuota(application)
  if (row) await run('UPDATE quotas SET reserved = reserved - 1, updated_at = ? WHERE id = ? AND reserved > 0', [now(), row.id])
}

/* ------------------------------- documents -------------------------------- */

export function requirementApplies(requirement, { student, intake, age } = {}) {
  const condition = requirement.condition || 'ALWAYS'
  if (condition === 'ALWAYS') return true
  if (condition === 'PREVIOUS_CHINA_STUDY') return Boolean(parseJson(student?.declarations, {}).previousChinaStudy)
  if (condition === 'MINOR') {
    const rules = { minAge: 18, ageReference: 'intake_start' }
    const value = age ?? (student?.dob ? ageBetween(student.dob, rules.ageReference === 'today' ? Date.now() : (intake?.opens_on || Date.now())) : null)
    return value !== null && value < 18
  }
  return false
}

export async function requiredDocuments(application, studentOverride = null) {
  const rows = await all('SELECT * FROM document_requirements WHERE active = 1 ORDER BY COALESCE(sequence, 0), code', [])
  if (!application?.id) return rows.map((row) => ({ ...row, effectiveRequired: Boolean(row.required) }))
  const student = studentOverride || await get('SELECT * FROM students WHERE id = ?', [application.student_id])
  const intake = await get('SELECT * FROM intakes WHERE id = ?', [application.intake_id])
  let age = null
  if (student?.dob && intake) {
    const rule = await setting('eligibility', {})
    age = ageBetween(student.dob, rule.ageReference === 'today' ? Date.now() : intake.opens_on)
  }
  return rows
    .filter((row) => requirementApplies(row, { student, intake, age }))
    .map((row) => ({ ...row, allowed_mimes: parseJson(row.allowed_mimes, ['application/pdf', 'image/jpeg', 'image/png']), effectiveRequired: Boolean(row.required) }))
}

export async function documentProgress(application) {
  const requirements = await requiredDocuments(application)
  const latest = await all(`SELECT * FROM documents WHERE application_id = ? AND kind = 'AGENCY' ORDER BY uploaded_at DESC`, [application.id])
  const byRequirement = new Map()
  for (const document of latest) {
    if (document.status === 'SUPERSEDED') continue
    if (!byRequirement.has(document.requirement_code)) byRequirement.set(document.requirement_code, document)
  }
  return requirements.map((requirement) => {
    const document = byRequirement.get(requirement.code) || null
    return {
      code: requirement.code,
      label: requirement.label_en,
      labelZh: requirement.label_zh,
      required: requirement.effectiveRequired,
      condition: requirement.condition || 'ALWAYS',
      allowedMimes: requirement.allowed_mimes || ['application/pdf', 'image/jpeg', 'image/png'],
      instructions: requirement.instructions || null,
      validityMonths: requirement.validity_months || null,
      minWidth: requirement.min_width || null,
      minHeight: requirement.min_height || null,
      maxKb: requirement.max_kb || null,
      document: document ? {
        id: document.id, status: document.status, filename: document.filename, mime: document.mime,
        version: document.version, uploadedAt: document.uploaded_at, reviewReason: document.review_reason,
        replacementRequested: Boolean(document.replacement_requested), scan: document.scan_status,
        commentAgency: document.comment_agency, commentInternal: document.comment_internal,
      } : null,
    }
  })
}

export async function allRequiredAccepted(application) {
  const progress = await documentProgress(application)
  return progress.filter((item) => item.required).every((item) => item.document && item.document.status === 'ACCEPTED')
}

export async function someUploaded(application) {
  const progress = await documentProgress(application)
  return progress.some((item) => item.document)
}

export async function latestDocuments(applicationId) {
  return all('SELECT * FROM documents WHERE application_id = ? ORDER BY uploaded_at DESC', [applicationId])
}

/* --------------------------------- JW202 ---------------------------------- */

export async function jw202Rules() {
  return { ...WORKFLOW_RULES, ...(await setting('workflow', {})) }
}

export async function jw202StagesRequired(major) {
  const rules = await jw202Rules()
  return Number(rules.jw202StagesByMajor?.[major?.code] ?? rules.defaultJw202Stages ?? 1)
}

export async function jw202Complete(application) {
  const major = await get('SELECT code FROM majors WHERE id = ?', [application.major_id])
  const stages = await jw202StagesRequired(major)
  if (!application.jw202_stage1_issued_at) return false
  return stages < 2 || Boolean(application.jw202_stage2_issued_at)
}

export async function registrationChecklist() {
  const rules = await jw202Rules()
  return rules.registrationChecklist || []
}

/* ---------------------------- student portal link ------------------------- */

/* A self-applying student gets one account and one application. The link is
   stored on the accepted request row. */
export async function studentUserIdFor(application) {
  if (!application?.id) return null
  const row = await get('SELECT user_id FROM student_requests WHERE application_id = ? AND status = ? LIMIT 1', [application.id, 'ACCEPTED'])
  return row?.user_id || null
}

export async function studentApplicationOwnedBy(applicationId, userId) {
  if (!applicationId || !userId) return false
  const row = await get('SELECT 1 AS ok FROM student_requests WHERE application_id = ? AND user_id = ? AND status = ?', [applicationId, userId, 'ACCEPTED'])
  return Boolean(row)
}

export async function notifyStudent(application, { type, title, body = '', entityType = 'application', entityId = null }) {
  const userId = await studentUserIdFor(application)
  if (!userId) return
  await notify({ audience: 'STUDENT', userId, type, title, body, entityType, entityId: entityId || application.id })
}

/* ------------------------------- submission ------------------------------- */

export async function submitApplication({ application, user, requestId = null }) {
  const student = await get('SELECT * FROM students WHERE id = ?', [application.student_id])
  const intake = await get('SELECT * FROM intakes WHERE id = ?', [application.intake_id])
  const major = await get('SELECT * FROM majors WHERE id = ?', [application.major_id])
  const agency = application.agency_id ? await get('SELECT * FROM agencies WHERE id = ?', [application.agency_id]) : null

  const missing = []
  for (const [field, label] of [
    ['passport_no', 'Passport number'], ['passport_country', 'Passport issuing country'],
    ['full_name', 'Full legal name'], ['dob', 'Date of birth'], ['nationality', 'Nationality'],
    ['email', 'Contact email'], ['passport_expiry', 'Passport expiry date'],
  ]) {
    if (!student?.[field]) missing.push(label)
  }
  if (!major) missing.push('Major')
  if (!intake) missing.push('Intake')
  if (intake && intake.status !== 'OPEN') missing.push('The selected intake is not open')
  if (intake && intake.closes_on && today() > intake.closes_on) missing.push(`The application window closed on ${intake.closes_on}`)
  if (application.agency_id && (agency?.status !== 'ACTIVE' || (agency.contract_end && agency.contract_end < today()))) missing.push('The agency contract is not active')
  if (missing.length) {
    throw Object.assign(new Error(`Complete these items before submission: ${missing.join(', ')}.`), { status: 400, code: 'incomplete_application' })
  }

  const problems = await eligibility({ student, intake, application })
  if (problems.length) throw Object.assign(new Error(problems.join(' ')), { status: 422, code: 'not_eligible' })

  const duplicate = await get(`SELECT a.id, a.ref, COALESCE(ag.name, 'direct application') AS name FROM applications a
    LEFT JOIN agencies ag ON ag.id = a.agency_id
    JOIN students st ON st.id = a.student_id
    JOIN students own ON own.id = ?
    WHERE a.id <> ? AND a.status NOT IN ('DECLINED','WITHDRAWN')
      AND st.passport_normalized = own.passport_normalized AND st.passport_country = own.passport_country`,
  [application.student_id, application.id])
  if (duplicate) {
    throw Object.assign(new Error(`An active application already exists for this passport: ${duplicate.ref} (${duplicate.name}).`), { status: 409, code: 'duplicate_identity' })
  }

  const quota = await quotaState(application.intake_id, student.nationality)
  if (quota.available <= 0) throw Object.assign(new Error('No admission slot is available for this intake and country.'), { status: 409, code: 'quota_full' })

  return tx(async () => {
    const from = application.status
    const to = 'SUBMITTED'
    const changed = await run(`UPDATE applications SET status = ?, submitted_at = COALESCE(submitted_at, ?), updated_at = ?,
      info_request = NULL WHERE id = ? AND status IN ('DRAFT','INFORMATION_REQUIRED')`, [to, now(), now(), application.id])
    if (changed.changes !== 1) throw Object.assign(new Error('This application was already submitted.'), { status: 409, code: 'invalid_transition' })
    await run(`INSERT INTO application_events (application_id, at, actor_id, actor_name, actor_role, action, from_status, to_status, note)
      VALUES (?, ?, ?, ?, ?, 'Application submitted', ?, ?, 'Sent to the admissions office for review.')`,
    [application.id, now(), user.id, user.name, user.role, from, to])
    await recordAudit({
      actorId: user.id, actorName: user.name, actorRole: user.role, agencyId: application.agency_id,
      action: 'Application submitted', entityType: 'application', entityId: application.id,
      summary: `${application.ref} submitted for ${major.name_en}, ${intake.label_en}`, requestId,
    })
    await notify({
      audience: 'STAFF', type: 'APPLICATION_SUBMITTED', title: 'Application submitted',
      body: `${application.ref} · ${student.full_name} · ${major.name_en}`, entityType: 'application',
      entityId: application.id, agencyId: application.agency_id,
    })
    const institution = await setting('institution', {})
    await queueEmail({
      to: institution.admissionsEmail || 'admissions@sycu.edu.cn',
      subject: `Application submitted: ${application.ref}`,
      body: `${student.full_name} was submitted for ${major.name_en}, ${intake.label_en}.`,
    })
    return get('SELECT * FROM applications WHERE id = ?', [application.id])
  })
}

/* ------------------------------- transition ------------------------------- */

async function guardTransition({ application, to, user, note, system = false }) {
  if (to === 'DOCUMENTS_UNDER_REVIEW' && !(await someUploaded(application))) {
    throw Object.assign(new Error('Upload the required documents before sending them for review.'), { status: 409, code: 'documents_missing' })
  }
  if (to === 'DOCUMENTS_ACCEPTED' && !(await allRequiredAccepted(application))) {
    throw Object.assign(new Error('Every required document must be accepted first.'), { status: 409, code: 'documents_outstanding' })
  }
  if (to === 'INITIAL_ACCEPTED') {
    const student = await get('SELECT * FROM students WHERE id = ?', [application.student_id])
    const intake = await get('SELECT * FROM intakes WHERE id = ?', [application.intake_id])
    const problems = await eligibility({ student, intake, application })
    if (problems.length) throw Object.assign(new Error(problems.join(' ')), { status: 422, code: 'not_eligible' })
    if (!(await allRequiredAccepted(application))) throw Object.assign(new Error('Every required document must be accepted first.'), { status: 409, code: 'documents_outstanding' })
  }
  if (to === 'JW202_ISSUED') {
    const current = await get('SELECT * FROM applications WHERE id = ?', [application.id])
    if (!(await jw202Complete(current))) {
      throw Object.assign(new Error('All required JW202 stages must be issued first. For undergraduate students the second JW202 needs the first payment confirmed.'), { status: 409, code: 'jw202_incomplete' })
    }
  }
  if (to === 'REGISTERED') {
    const current = await get('SELECT * FROM applications WHERE id = ?', [application.id])
    if (!current.arrived_at) throw Object.assign(new Error('Confirm the student\'s arrival first.'), { status: 409, code: 'not_arrived' })
    const checklist = parseJson(current.registration_checklist, {})
    const required = await registrationChecklist()
    const missing = required.filter((item) => !checklist[item.key])
    if (missing.length) throw Object.assign(new Error(`Complete the registration checklist: ${missing.map((item) => item.label).join(', ')}.`), { status: 409, code: 'registration_incomplete' })
    const open = await get("SELECT id FROM payment_requests WHERE application_id = ? AND status <> 'CONFIRMED' AND status <> 'CANCELLED'", [application.id])
    if (open) throw Object.assign(new Error('All payment requests must be confirmed before registration.'), { status: 409, code: 'payment_outstanding' })
  }
  if (!system && ['PAYMENT_CONFIRMED', 'PAYMENT_REQUIRED', 'PAYMENT_SUBMITTED', 'PRE_ADMISSION_ISSUED', 'ADMISSION_NOTICE_ISSUED', 'JW202_ISSUED', 'AWAITING_ARRIVAL', 'ARRIVED', 'REGISTRATION_PENDING', 'REGISTERED'].includes(to)) {
    /* These states are reached through their own functions, which check the
       payment, notice or checklist evidence before they call transition(). */
    throw Object.assign(new Error(`Use the ${to === 'PAYMENT_REQUIRED' || to === 'PAYMENT_SUBMITTED' || to === 'PAYMENT_CONFIRMED' ? 'payment' : to.includes('JW202') ? 'JW202' : to.includes('NOTICE') || to.includes('ADMISSION_ISSUED') || to === 'PRE_ADMISSION_ISSUED' ? 'notice' : 'arrival and registration'} function for this step.`), { status: 409, code: 'use_specific_endpoint' })
  }
  if (['DECLINED', 'INFORMATION_REQUIRED', 'DOCUMENTS_REQUIRED'].includes(to) && !String(note || '').trim()) {
    throw Object.assign(new Error('Add a reason or note for this decision.'), { status: 400, code: 'note_required' })
  }
}

export async function transition({ application, to, user, note = '', reason = '', requestId = null, system = false }) {
  const from = application.status
  const text = note || reason
  if (!STATUSES.includes(to)) throw Object.assign(new Error('Unknown application status.'), { status: 400, code: 'unknown_status' })
  if (!TRANSITIONS[from]?.[to]) throw Object.assign(new Error(`This action is not allowed from ${STATUS_LABELS[from]}.`), { status: 409, code: 'invalid_transition' })
  if (!system && !canTransition(from, to, user.role)) throw Object.assign(new Error('Your role cannot perform this action.'), { status: 403, code: 'forbidden' })
  if (user.role === 'AGENCY' && application.agency_id !== user.agency_id) throw Object.assign(new Error('You cannot change this application.'), { status: 403, code: 'forbidden' })
  if (user.role === 'STUDENT' && !(await studentApplicationOwnedBy(application.id, user.id))) {
    throw Object.assign(new Error('You cannot change this application.'), { status: 403, code: 'forbidden' })
  }
  { const latest = await get('SELECT * FROM applications WHERE id = ?', [application.id]); application = { ...application, ...latest } }
  await guardTransition({ application, to, user, note: text, system })

  return tx(async () => {
    if (to === 'INITIAL_ACCEPTED') await reserveSlot(application)
    if (to === 'ADMISSION_APPROVED') await consumeSlot(application)
    if (['DECLINED', 'WITHDRAWN'].includes(to) && SEAT_HOLDING_STATUSES.includes(from)) await releaseSlot(application)

    const stamps = []
    const values = []
    if (['DECLINED', 'INITIAL_ACCEPTED'].includes(to)) { stamps.push('decided_at = ?'); values.push(now()) }
    if (['DECLINED', 'INFORMATION_REQUIRED', 'DOCUMENTS_REQUIRED'].includes(to)) { stamps.push('decision_reason = ?'); values.push(text || null) }
    if (to === 'INFORMATION_REQUIRED') { stamps.push('info_request = ?'); values.push(text || null) }
    if (to === 'REGISTERED') { stamps.push('completed_at = ?'); values.push(now()) }
    if (to === 'WITHDRAWN') { stamps.push('withdrawn_at = ?'); values.push(now()) }

    const changed = await run(`UPDATE applications SET status = ?, updated_at = ?${stamps.length ? `, ${stamps.join(', ')}` : ''}
      WHERE id = ? AND status = ?`, [to, now(), ...values, application.id, from])
    if (changed.changes !== 1) throw Object.assign(new Error('This application was changed by another user. Reload it and try again.'), { status: 409, code: 'conflict' })

    await run(`INSERT INTO application_events (application_id, at, actor_id, actor_name, actor_role, action, from_status, to_status, note)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [application.id, now(), user.id, user.name, user.role, `Status changed to ${STATUS_LABELS[to]}`, from, to, text || null])
    await recordAudit({
      actorId: user.id, actorName: user.name, actorRole: user.role, agencyId: application.agency_id,
      action: `Application moved to ${STATUS_LABELS[to]}`, entityType: 'application', entityId: application.id,
      summary: `${application.ref}: ${STATUS_LABELS[from]} to ${STATUS_LABELS[to]}`, reason: text || null, requestId,
    })

    const titles = {
      INITIAL_ACCEPTED: 'Application accepted at initial review', PRE_ADMISSION_ISSUED: 'Pre-admission notice issued',
      PAYMENT_REQUIRED: 'Payment requested', PAYMENT_CONFIRMED: 'Payment confirmed', ADMISSION_APPROVED: 'Formal admission approved',
      ADMISSION_NOTICE_ISSUED: 'Admission notice issued', PROVINCIAL_REVIEW: 'Provincial review', JW202_PROCESSING: 'JW202 processing started',
      JW202_ISSUED: 'JW202 issued', AWAITING_ARRIVAL: 'Awaiting student arrival', ARRIVED: 'Student arrival confirmed',
      REGISTRATION_PENDING: 'Registration pending', REGISTERED: 'Student registered',
    }
    if (user.role === 'STUDENT') {
      await notify({ audience: 'STAFF', type: 'APPLICATION_STATUS', title: `${application.ref}: ${STATUS_LABELS[to]}`, body: text || '', entityType: 'application', entityId: application.id, agencyId: application.agency_id })
    } else {
      if (application.agency_id) {
        await notify({
          audience: 'AGENCY', agencyId: application.agency_id, type: 'APPLICATION_STATUS',
          title: titles[to] || `Application ${application.ref}: ${STATUS_LABELS[to]}`,
          body: `${application.ref} · ${text || STATUS_LABELS[to]}`, entityType: 'application', entityId: application.id,
        })
        const agencyUser = await get("SELECT email FROM users WHERE agency_id = ? AND role = 'AGENCY' AND status = 'ACTIVE' LIMIT 1", [application.agency_id])
        if (agencyUser) {
          await queueEmail({
            to: agencyUser.email,
            subject: `Application ${application.ref}: ${STATUS_LABELS[to]}`,
            body: `Application ${application.ref} is now ${STATUS_LABELS[to]}.${text ? ` Note: ${text}` : ''}`,
          })
        }
      }
      if (user.role === 'AGENCY') {
        await notify({ audience: 'STAFF', type: 'APPLICATION_STATUS', title: `${application.ref}: ${STATUS_LABELS[to]}`, body: text || '', entityType: 'application', entityId: application.id, agencyId: application.agency_id })
      }
      await notifyStudent(application, {
        type: 'APPLICATION_STATUS', title: titles[to] || `Application ${STATUS_LABELS[to]}`,
        body: `${application.ref} · ${text || STATUS_LABELS[to]}`,
      })
    }
    return get('SELECT * FROM applications WHERE id = ?', [application.id])
  })
}
