/* ------------------------------------------------------------------
   Institutional student number.

   The passport number stays the business identity of a student record. The
   student number is the institution's own identifier, needed by the SYCUMAIN
   student importer. It is issued once, never reused and never changed.

   Format is configuration, not code. The default is SYCU-<year>-<sequence>:
     pattern tokens:  {year}  intake year
                      {intake} intake code
                      {major}  major code
                      {seq}    sequence number, zero padded to {seq:6}
   The sequence scope is the intake by default, so numbers reset per intake.
   A uniqueness constraint in the database backs the rule.
------------------------------------------------------------------- */

import { get, run, nextCounter, setting, now, tx } from './store.js'

export const DEFAULT_STUDENT_NUMBER = {
  enabled: true,
  pattern: 'SYCU-{year}-{seq:6}',
  scope: 'intake',
  note: 'Proposal: assign at export time, once per student, never reused. Confirm the format with the registrar before the first production import.',
}

export async function studentNumberPolicy() {
  return setting('studentNumber', DEFAULT_STUDENT_NUMBER)
}

function render(pattern, { year, intakeCode, majorCode, sequence }) {
  return String(pattern)
    .replace(/\{year\}/g, String(year))
    .replace(/\{intake\}/g, String(intakeCode || ''))
    .replace(/\{major\}/g, String(majorCode || '').toUpperCase())
    .replace(/\{seq:(\d+)\}/g, (_, width) => String(sequence).padStart(Number(width), '0'))
    .replace(/\{seq\}/g, String(sequence))
}

export function previewStudentNumber(policy, sample = {}) {
  const values = {
    year: sample.year || new Date().getFullYear() + 1,
    intakeCode: sample.intakeCode || '2027-09',
    majorCode: sample.majorCode || 'cs',
    sequence: sample.sequence || 1,
  }
  return render(policy?.pattern || DEFAULT_STUDENT_NUMBER.pattern, values)
}

/* Must run inside a transaction so the counter and the update commit together. */
export async function assignStudentNumber({ studentId, intake, major }) {
  const policy = await studentNumberPolicy()
  if (policy.enabled === false) return null
  const existing = await get('SELECT student_no FROM students WHERE id = ?', [studentId])
  if (!existing) throw Object.assign(new Error('Student not found.'), { status: 404, code: 'not_found' })
  if (existing.student_no) return existing.student_no

  const scope = policy.scope === 'global' ? 'global' : `intake:${intake.id}`
  const sequence = await nextCounter(`studentNumber:${scope}`)
  const year = String(intake.code || '').slice(0, 4) || String(new Date().getFullYear())
  const candidate = render(policy.pattern || DEFAULT_STUDENT_NUMBER.pattern, {
    year, intakeCode: intake.code, majorCode: major?.code, sequence,
  })

  const clash = await get('SELECT id FROM students WHERE student_no = ?', [candidate])
  if (clash && clash.id !== studentId) {
    throw Object.assign(new Error(`Student number ${candidate} is already in use. Check the numbering policy.`),
      { status: 409, code: 'student_number_conflict' })
  }
  const changed = await run('UPDATE students SET student_no = ?, student_no_issued_at = ?, updated_at = ? WHERE id = ? AND student_no IS NULL',
    [candidate, now(), now(), studentId])
  if (changed.changes !== 1) {
    const current = await get('SELECT student_no FROM students WHERE id = ?', [studentId])
    return current?.student_no || null
  }
  return candidate
}

/* Export helper: assigns a number to every candidate that has none. */
export async function ensureNumbers(rows, { intake, majorById }) {
  const numbers = new Map()
  for (const row of rows) {
    const assigned = await tx(() => assignStudentNumber({
      studentId: row.student_id,
      intake,
      major: majorById?.get(row.major_id) || { code: row.major_code },
    }))
    numbers.set(row.student_id, assigned)
  }
  return numbers
}
