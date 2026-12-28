/* Minimal dependency-free PDF writer for official notices.
   A4 portrait, Helvetica, text only. Non-Latin characters are replaced
   because the built-in PDF fonts are Latin-1; Latin passport names are used
   for official documents. */

const PAGE_W = 595.28
const PAGE_H = 841.89
const MARGIN = 56

const clean = (value) => String(value ?? '')
  .replace(/[\u2018\u2019]/g, "'")
  .replace(/[\u201c\u201d]/g, '"')
  .replace(/[\u2013\u2014]/g, '-')
  .replace(/[^\x20-\xFF]/g, '')
  .replace(/\s+/g, ' ')
  .trim()

const escape = (value) => clean(value).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')

export function renderPdf({ title, subtitle = '', reference = '', sections = [], footer = '', issuer = '' }) {
  const pages = []
  let ops = []
  let y = PAGE_H - MARGIN

  const newPage = () => {
    if (ops.length) pages.push(ops.join('\n'))
    ops = []
    y = PAGE_H - MARGIN
  }

  const text = (value, { size = 10, bold = false, x = MARGIN, color = '0 0 0', gap = 14 }) => {
    if (y < MARGIN + 40) newPage()
    ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${color} rg 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm (${escape(value)}) Tj ET`)
    y -= gap
  }

  const rule = () => {
    ops.push(`0.85 0.85 0.85 RG 0.7 w ${MARGIN} ${(y + 4).toFixed(2)} m ${(PAGE_W - MARGIN).toFixed(2)} ${(y + 4).toFixed(2)} l S`)
    y -= 10
  }

  ops.push('0.05 0.16 0.12 rg 0 0 0 0 re f')
  text('SHENYANG CITY UNIVERSITY', { size: 9, bold: true, color: '0.35 0.4 0.36', gap: 12 })
  text('School of International Education', { size: 8, color: '0.45 0.5 0.46', gap: 26 })
  text(title, { size: 19, bold: true, color: '0.06 0.14 0.1', gap: 20 })
  if (subtitle) text(subtitle, { size: 11, color: '0.25 0.3 0.27', gap: 16 })
  if (reference) text(reference, { size: 9, color: '0.35 0.4 0.36', gap: 12 })
  rule()

  for (const section of sections) {
    if (section.heading) {
      y -= 6
      text(section.heading.toUpperCase(), { size: 9, bold: true, color: '0.3 0.36 0.31', gap: 16 })
    }
    for (const row of section.rows || []) {
      if (Array.isArray(row)) {
        const [label, value] = row
        const startY = y
        text(label, { size: 9.5, color: '0.4 0.44 0.4', x: MARGIN, gap: 0 })
        y = startY
        text(value, { size: 9.5, bold: true, x: MARGIN + 160, gap: 16 })
      } else {
        text(row, { size: 9.5, gap: 15 })
      }
    }
    if (section.note) {
      y -= 2
      text(section.note, { size: 9, color: '0.4 0.44 0.4', gap: 14 })
    }
  }

  y -= 16
  if (y < MARGIN + 60) newPage()
  rule()
  if (issuer) text(issuer, { size: 10, bold: true, gap: 14 })
  text(`Issued ${new Date().toISOString().slice(0, 10)}`, { size: 9, color: '0.4 0.44 0.4', gap: 14 })
  if (footer) text(footer, { size: 8, color: '0.5 0.54 0.5', gap: 10 })

  pages.push(ops.join('\n'))

  const objects = []
  const pageObjectStart = 5
  objects.push('<< /Type /Catalog /Pages 2 0 R >>')
  const kids = pages.map((_, index) => `${pageObjectStart + index * 2} 0 R`).join(' ')
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`)
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>')

  pages.forEach((content, index) => {
    const streamId = pageObjectStart + index * 2 + 1
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${streamId} 0 R >>`)
    objects.push(`<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`)
  })

  let output = '%PDF-1.4\n'
  const offsets = [0]
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(output))
    output += `${index + 1} 0 obj\n${object}\nendobj\n`
  })
  const xrefStart = Buffer.byteLength(output)
  output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (let index = 1; index <= objects.length; index += 1) {
    output += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`
  }
  output += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`
  return Buffer.from(output, 'latin1')
}

export function noticeSections({ type, application, student, major, intake, institution, payments, scholarship, agency }) {
  const identity = {
    heading: 'Student',
    rows: [
      ['Full name', student.full_name],
      ['Passport number', student.passport_no],
      ['Passport country', student.passport_country],
      ['Date of birth', student.dob],
      ['Nationality', student.nationality],
      ['Agency', agency?.name || ''],
    ],
  }
  const programme = {
    heading: 'Programme',
    rows: [
      ['Major', major.name_en],
      ['Degree', `${major.degree}, ${major.years} years`],
      ['Teaching language', major.language],
      ['Intake', intake.label_en],
      ['Application reference', application.ref],
    ],
  }
  const money = {
    heading: 'Fees and payment',
    rows: [
      ['Tuition', `CNY ${Number(major.tuition).toLocaleString('en-US')} per year`],
      ['Currency', payments.currency || 'CNY'],
      ['Bank', payments.bankName],
      ['Account name', payments.accountName],
      ['Account number', payments.accountNumber],
      ['SWIFT', payments.swift],
    ],
    note: payments.note,
  }

  if (type === 'PRE_ADMISSION') {
    return [
      identity,
      programme,
      { heading: 'Decision', rows: [['Status', 'Pre-admission approved'], ['Condition', 'Final admission depends on verified documents and eligibility.']] },
      { heading: 'Scholarship', rows: [['Policy', scholarship.policy], ['Deadline', scholarship.deadline]] },
      money,
      {
        heading: 'Next steps',
        rows: [
          '1. Upload every required document in the agency portal.',
          '2. Pay the fees only after the admission notice is issued.',
          '3. Keep the passport valid for at least six months after arrival.',
        ],
      },
    ]
  }

  if (type === 'ADMISSION') {
    return [
      identity,
      programme,
      { heading: 'Admission', rows: [['Decision', 'Admitted'], ['Reporting', 'Register during the arrival week stated in the admission pack.']] },
      money,
      {
        heading: 'Conditions',
        rows: [
          '1. Present the original passport and documents at registration.',
          '2. Comply with Chinese law and university regulations.',
          '3. Tuition is payable before or at registration.',
        ],
      },
    ]
  }

  return [
    identity,
    programme,
    { heading: 'Visa support', rows: [['Document', 'JW202 / visa support letter'], ['Purpose', 'Apply for an X1 student visa at the Chinese embassy or consulate.']] },
    { heading: 'Reminder', rows: ['The visa decision is made by the Chinese embassy or consulate, not by the university.'] },
  ]
}

export function noticeTitle(type) {
  return {
    PRE_ADMISSION: 'Pre-admission notice',
    ADMISSION: 'Admission notice',
    VISA_SUPPORT: 'Visa support document',
  }[type] || 'Official notice'
}

/* --------------------- official notice templates ---------------------------
   These builders follow the two institution templates:
     1. Pre-Admission Notice (single page, fee summary and account details)
     2. Admission Notice with Registration Instructions
   Only the student, programme, fees, account and date fields change. The rest
   of the wording stays as in the templates. */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const BRAND = '0.71 0.08 0.08'
const INK = '0.08 0.10 0.09'
const MUTED = '0.38 0.42 0.39'
const LINE = '0.82 0.84 0.82'

const money = (value) => Number(value || 0).toLocaleString('en-US')
const pad2 = (value) => String(value).padStart(2, '0')
export const noticeDate = (value) => {
  const text = String(value || '').slice(0, 10)
  const date = new Date(`${text}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return clean(value)
  return `${date.getUTCFullYear()}.${pad2(date.getUTCMonth() + 1)}.${pad2(date.getUTCDate())}`
}

/* Spring intakes start in March and end in January. Autumn intakes start in
   September and end in July. Registration opens 7 days before teaching starts
   and closes 13 days after it starts (Spring 2027: 22 February to 14 March). */
export function intakeSchedule(intake, issueDate) {
  const text = `${intake?.code || ''} ${intake?.label_en || ''}`
  const match = text.match(/(20\d{2})/)
  const year = match ? Number(match[1]) : new Date(issueDate || Date.now()).getUTCFullYear()
  const spring = /spring|march|(^|\D)0?3($|\D)/i.test(text)
  const startMonth = spring ? 2 : 8
  const start = new Date(Date.UTC(year, startMonth, 1))
  const end = new Date(Date.UTC(year, startMonth + 10, 1))
  const regStart = new Date(start.getTime() - 7 * 86400000)
  const regEnd = new Date(start.getTime() + 13 * 86400000)
  const day = (date) => `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`
  return {
    year,
    start,
    end,
    studyText: `${MONTHS[start.getUTCMonth()]} ${start.getUTCFullYear()} to ${MONTHS[end.getUTCMonth()]} ${end.getUTCFullYear()}`,
    registrationText: `${day(regStart)} to ${day(regEnd)}`,
  }
}

function feeSummary(major, fees) {
  const entry = fees?.tuition?.[major.code]
    || (major.degree === 'Undergraduate' ? fees?.tuition?.UNDERGRADUATE : null) || {}
  const tuition = Number(entry.tuition ?? major.tuition ?? 0)
  const scholarship = Number(entry.scholarship ?? 0)
  const payable = Number(entry.payable ?? Math.max(0, tuition - scholarship))
  const rooms = (fees?.accommodation || []).map((item) => Number(item.amount)).filter(Number.isFinite)
  const accommodationMin = rooms.length ? Math.min(...rooms) : 0
  const accommodationMax = rooms.length ? Math.max(...rooms) : accommodationMin
  return {
    tuition, scholarship, payable,
    period: entry.period || 'year',
    accommodationMin, accommodationMax,
    accommodationText: rooms.length
      ? `${money(accommodationMin)}${accommodationMax !== accommodationMin ? ` - ${money(accommodationMax)}` : ''} / per year`
      : '-',
    insurance: Number(fees?.insurance ?? 800),
    registrationFee: Number(fees?.applicationFee?.amount ?? 1000),
  }
}

function programmeLabel(major, intake) {
  const name = major?.name_en || 'Chinese Language'
  if (major?.degree === 'Non-degree') return `${major.years}-year ${name} program in the ${intake?.label_en || ''} Batch`
  return `${name} (${major?.degree || 'Undergraduate'}, ${major?.years || 4} years) program in the ${intake?.label_en || ''} Batch`
}

function packPdf(pages) {
  const objects = []
  const pageObjectStart = 5
  objects.push('<< /Type /Catalog /Pages 2 0 R >>')
  const kids = pages.map((_, index) => `${pageObjectStart + index * 2} 0 R`).join(' ')
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`)
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>')
  pages.forEach((content, index) => {
    const streamId = pageObjectStart + index * 2 + 1
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${streamId} 0 R >>`)
    objects.push(`<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`)
  })
  let output = '%PDF-1.4\n'
  const offsets = [0]
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(output))
    output += `${index + 1} 0 obj\n${object}\nendobj\n`
  })
  const xrefStart = Buffer.byteLength(output)
  output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (let index = 1; index <= objects.length; index += 1) {
    output += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`
  }
  output += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`
  return Buffer.from(output, 'latin1')
}

function createNoticeDoc() {
  const pages = []
  let ops = []
  let y = PAGE_H - 46

  const push = (line) => ops.push(line)
  const textWidth = (value, size) => clean(value).length * size * 0.5

  const header = () => {
    push(`BT /F2 16 Tf ${BRAND} rg 1 0 0 1 ${MARGIN} ${(PAGE_H - 56).toFixed(2)} Tm (SHENYANG CITY UNIVERSITY) Tj ET`)
    push(`BT /F1 9 Tf ${MUTED} rg 1 0 0 1 ${MARGIN} ${(PAGE_H - 70).toFixed(2)} Tm (School of International Education) Tj ET`)
    const right = PAGE_W - MARGIN
    const lines = [
      'Add: 2, Wutong Street, Sujiatun District, Shenyang, Liaoning, China',
      'Postcode: 110112   Tel: (024) 89597688',
      'Website: https://www.shenyangcu.edu.cn',
    ]
    lines.forEach((line, index) => {
      push(`BT /F1 7.2 Tf ${MUTED} rg 1 0 0 1 ${(right - textWidth(line, 7.2)).toFixed(2)} ${(PAGE_H - 44 - index * 10).toFixed(2)} Tm (${escape(line)}) Tj ET`)
    })
    push(`0.71 0.08 0.08 RG 1.1 w ${MARGIN} ${(PAGE_H - 84).toFixed(2)} m ${right.toFixed(2)} ${(PAGE_H - 84).toFixed(2)} l S`)
    y = PAGE_H - 112
  }

  const newPage = () => {
    if (ops.length) pages.push(ops.join('\n'))
    ops = []
    header()
  }

  const text = (value, { size = 10, bold = false, x = MARGIN, color = INK, gap = 14, align = 'left', lineGap = 1.35 } = {}) => {
    const content = clean(value)
    if (!content) { y -= gap; return }
    if (y < MARGIN + gap) newPage()
    let px = x
    if (align === 'right') px = PAGE_W - MARGIN - textWidth(content, size)
    if (align === 'center') px = (PAGE_W - textWidth(content, size)) / 2
    push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${color} rg 1 0 0 1 ${px.toFixed(2)} ${y.toFixed(2)} Tm (${escape(content)}) Tj ET`)
    y -= gap * lineGap
  }

  const paragraph = (value, { size = 10, color = INK, bold = false, width = PAGE_W - MARGIN * 2, gap = 5, indent = 0 } = {}) => {
    const words = clean(value).split(' ').filter(Boolean)
    const maxChars = Math.max(20, Math.floor(width / (size * 0.5)))
    const lines = []
    let line = ''
    for (const word of words) {
      const next = line ? `${line} ${word}` : word
      if (next.length > maxChars && line) { lines.push(line); line = word } else line = next
    }
    if (line) lines.push(line)
    if (lines.length) {
      if (y - lines.length * size * 1.35 < MARGIN) newPage()
      for (const item of lines) text(item, { size, color, bold, x: MARGIN + indent, gap: size * 1.35, lineGap: 1 })
    }
    y -= gap
  }

  const space = (amount = 8) => { y -= amount }

  const rule = () => {
    if (y < MARGIN + 20) newPage()
    push(`${LINE} RG 0.6 w ${MARGIN} ${(y + 4).toFixed(2)} m ${(PAGE_W - MARGIN).toFixed(2)} ${(y + 4).toFixed(2)} l S`)
    y -= 10
  }

  const table = ({ columns, rows, size = 8.5, rowGap = 13 }) => {
    if (y - (rows.length + 1) * rowGap < MARGIN + 20) newPage()
    columns.forEach((column) => text(column.label, { size: size - 0.5, bold: true, x: column.x, color: INK, gap: 0 }))
    y -= rowGap - 2
    rule()
    for (const row of rows) {
      if (y - rowGap < MARGIN + 20) newPage()
      const startY = y
      columns.forEach((column, index) => {
        const value = row[index] ?? ''
        const px = column.align === 'right' ? column.x + (column.width || 0) - textWidth(value, size) : column.x
        push(`BT /F1 ${size} Tf ${INK} rg 1 0 0 1 ${px.toFixed(2)} ${startY.toFixed(2)} Tm (${escape(value)}) Tj ET`)
      })
      y -= rowGap
      push(`${LINE} RG 0.4 w ${MARGIN} ${(y + 9).toFixed(2)} m ${(PAGE_W - MARGIN).toFixed(2)} ${(y + 9).toFixed(2)} l S`)
    }
    y -= 6
  }

  const signature = (issueDate, email, phone) => {
    space(4)
    paragraph(`Email: ${email}    Tel: ${phone}`, { size: 9.5, gap: 12 })
    space(6)
    text('School of International Education', { size: 10, align: 'right', gap: 13 })
    text('Shenyang City University', { size: 10, align: 'right', gap: 13 })
    text(noticeDate(issueDate), { size: 10, align: 'right', gap: 13 })
  }

  const footer = (value) => {
    push(`BT /F1 7.2 Tf ${MUTED} rg 1 0 0 1 ${MARGIN} 30 Tm (${escape(value)}) Tj ET`)
  }

  const finish = () => {
    if (ops.length) pages.push(ops.join('\n'))
    return packPdf(pages)
  }

  header()
  return { text, paragraph, table, space, rule, signature, footer, newPage, finish, get y() { return y }, get pages() { return pages } }
}

function accountRows(account, fallbackRef) {
  const rows = [
    ['Account Name', 'Shenyang City University'],
    ['Payment Method', 'QR Code Payment (Alipay, WeChat Pay)'],
    ['Currency', 'RMB'],
  ]
  if (account?.configured) {
    if (account.beneficiary) rows.push(['Beneficiary', account.beneficiary])
    if (account.bankName) rows.push(['Bank', `${account.bankName}${account.branch ? `, ${account.branch}` : ''}`])
    if (account.accountNumber) rows.push(['Account number', account.accountNumber])
    if (account.swift) rows.push(['SWIFT', account.swift])
    if (account.paymentReference || fallbackRef) rows.push(['Payment reference', account.paymentReference || fallbackRef])
    if (account.financeContact) rows.push(['Finance contact', account.financeContact])
  }
  return rows
}

const contactOf = (institution) => ({
  email: institution?.admissionsEmail || 'gjy@shenyangcu.edu.cn',
  phone: institution?.admissionsPhone || '+86-024-89597619',
})

const signatureLines = (doc, issueDate, email, phone) => {
  doc.space(4)
  doc.paragraph(`Email: ${email}    Tel: ${phone}`, { size: 9.5, gap: 12 })
  doc.space(6)
  doc.text('School of International Education', { size: 10, align: 'right', gap: 13 })
  doc.text('Shenyang City University', { size: 10, align: 'right', gap: 13 })
  doc.text(noticeDate(issueDate), { size: 10, align: 'right', gap: 13 })
}

export function buildPreAdmissionNotice({ application, student, major, intake, fees = {}, account = {}, institution = {}, issueDate, expiresOn, validityDays = 15 }) {
  const doc = createNoticeDoc()
  const contact = contactOf(institution)
  const fee = feeSummary(major, fees)
  const name = String(student?.full_name || '').toUpperCase()
  const programme = programmeLabel(major, intake)
  const award = fee.scholarship > 0 ? 'Partial Scholarship Award' : 'Self-funded Study Award'
  const ref = application?.ref || ''

  doc.text('Pre-Admission Notice', { size: 20, bold: true, align: 'center', gap: 24 })
  doc.text(`Application reference: ${ref}`, { size: 8.5, color: MUTED, align: 'right', gap: 16 })
  doc.text(`Dear ${name}`, { size: 10.5, bold: true, gap: 18 })
  doc.text(`Nationality: ${clean(student?.nationality)}`, { size: 10, gap: 14 })
  doc.text(`Passport No: ${clean(student?.passport_no)}`, { size: 10, gap: 18 })
  doc.paragraph(`Congratulations! We are delighted to inform you that you have been provisionally admitted to Shenyang City University for the ${programme} under a ${award}.`, { size: 10.5, gap: 14 })

  const periodLabel = /year/i.test(fee.period) ? `${major?.years || 1}-Year` : fee.period
  doc.text(`Summary of Fees (${periodLabel} Program):`, { size: 10.5, bold: true, gap: 16 })
  doc.table({
    columns: [
      { label: 'Fees', x: MARGIN + 4, width: 110 },
      { label: 'Item', x: MARGIN + 120, width: 200 },
      { label: 'Amount (RMB)', x: PAGE_W - MARGIN - 112, width: 108, align: 'right' },
    ],
    rows: [
      ['Tuition Fee', 'Original Tuition Fee', `${money(fee.tuition)} / per ${fee.period}`],
      ['', 'Scholarship', `${money(fee.scholarship)} / per ${fee.period}`],
      ['', 'Tuition Fee After Scholarship', `${money(fee.payable)} / per ${fee.period}`],
      ['Other Fees', 'Accommodation Fee', fee.accommodationText],
      ['', 'Insurance Fee', `${money(fee.insurance)} / per year`],
    ],
  })

  doc.space(4)
  doc.text('Registration Fee Requirement:', { size: 10.5, bold: true, gap: 16 })
  doc.paragraph(`To confirm your admission, please pay a RMB ${money(fee.registrationFee)} registration fee. This fee shall be paid within ${validityDays} days upon receipt of this Pre-Admission Notice. Upon receipt, the official Admission Notice will be issued. The registration fee is non-refundable under any circumstances but it may be credited toward your tuition after registration.`, { size: 10, gap: 10 })
  if (expiresOn) doc.paragraph(`This Pre-Admission Notice is valid until ${noticeDate(expiresOn)}.`, { size: 9.5, color: MUTED, gap: 12 })

  doc.text('University Account details:', { size: 10.5, bold: true, gap: 16 })
  doc.table({
    columns: [
      { label: 'Field', x: MARGIN + 4, width: 140 },
      { label: 'Details', x: MARGIN + 150, width: 300 },
    ],
    rows: accountRows(account, ref),
  })

  doc.space(4)
  doc.paragraph('Welcome to Shenyang City University! We are glad to have you with us and will support your study. SYCU brings you great opportunities for learning, personal growth and future success.', { size: 10, gap: 10 })
  signatureLines(doc, issueDate, contact.email, contact.phone)
  doc.footer(`Application reference: ${ref} | Student: ${name} | Passport: ${clean(student?.passport_no)} | Generated from the official template`)
  return doc.finish()
}

export function buildAdmissionNotice({ application, student, major, intake, fees = {}, account = {}, institution = {}, issueDate }) {
  const doc = createNoticeDoc()
  const contact = contactOf(institution)
  const fee = feeSummary(major, fees)
  const schedule = intakeSchedule(intake, issueDate)
  const name = String(student?.full_name || '').toUpperCase()
  const passport = clean(student?.passport_no)
  const programme = programmeLabel(major, intake)
  const ref = application?.ref || ''

  doc.text('Admission Notice', { size: 20, bold: true, align: 'center', gap: 26 })
  doc.text(`To: ${name}`, { size: 10.5, bold: true, gap: 14 })
  doc.text(`Passport No: ${passport}`, { size: 10, bold: true, gap: 18 })
  doc.paragraph(`We are pleased to inform you that you have been admitted to Shenyang City University, in Liaoning Province, P.R. China, enroll in the ${programme} from ${schedule.studyText}. Provided that you abide by the laws and regulations of China and all rules of our university, you may apply for a student visa (X1 Visa) at the Chinese Embassy or Consulate in your home country with your admission letter, Visa Application Form for Foreign Students Coming to China (JW202 Form) and other required documents. Please note, You are required to complete registration at Shenyang City University during the period from ${schedule.registrationText}. If you fail to register within the time limit without the permission of the school, you will be regarded as giving up this admission.`, { size: 10, gap: 12 })
  doc.paragraph('Note: After entry into China, you must obtain a Residence Permit within 30 days. Any consequences resulting from failure to complete this procedure on time shall be borne by the student. All international students are required to purchase comprehensive insurance, including accident, hospitalization, and high medical coverage, during their study in China.', { size: 10, gap: 12 })
  doc.paragraph(`Email: ${contact.email}    Tel: ${contact.phone}`, { size: 9.5, gap: 12 })
  doc.space(4)
  doc.text('School of International Education', { size: 10, align: 'right', gap: 13 })
  doc.text('Shenyang City University', { size: 10, align: 'right', gap: 13 })
  doc.text(noticeDate(issueDate), { size: 10, align: 'right', gap: 13 })
  doc.footer(`Application reference: ${ref} | Student: ${name} | Passport: ${passport} | Generated from the official template`)

  doc.newPage()
  doc.text('Registration Instructions', { size: 18, bold: true, align: 'center', gap: 22 })
  doc.paragraph('Dear student, Please report to the university before the date specified in the Admission Notice. The specific requirements are as follows.', { size: 10, gap: 14 })
  doc.text('Registration time:', { size: 10, bold: true, gap: 14 })
  doc.paragraph(`${schedule.registrationText}, 09:00 - 16:00 on working days`, { size: 10, gap: 12 })
  doc.text('Registration address:', { size: 10, bold: true, gap: 14 })
  doc.paragraph('Villa A4, No.2 Wutong Street, Sujiatun District, Shenyang, Liaoning Province, China.', { size: 10, gap: 12 })
  doc.text('Charging Standards:', { size: 10, bold: true, gap: 14 })
  doc.paragraph(`1. Tuition Fee: RMB ${money(fee.payable)} per year`, { size: 10, gap: 6 })
  doc.paragraph(fee.accommodationMin ? `2. Accommodation Fee: RMB ${money(fee.accommodationMin)}${fee.accommodationMax !== fee.accommodationMin ? ` - ${money(fee.accommodationMax)}` : ''} per year` : '2. Accommodation Fee: See the fee schedule.', { size: 10, gap: 6 })
  doc.paragraph(`3. Insurance Fee: RMB ${money(fee.insurance)} per year`, { size: 10, gap: 10 })
  doc.paragraph('Note: The aforementioned fees shall be paid to the University in full on the day of registration. Students who are unable to complete the payment will not be granted student status registration. On-campus accommodation shall be allocated on a priority basis to students who have completed their payment in advance.', { size: 10, bold: true, gap: 14 })
  doc.text('Payment Method:', { size: 10, bold: true, gap: 14 })
  doc.paragraph('Accepted payment methods include cash, Alipay, and WeChat Pay. The university only accepts payment in RMB, foreign currencies such as US dollars are not accepted. Students are required to prepare sufficient funds in advance to avoid any impact on normal admission and registration.', { size: 10, gap: 14 })
  doc.text('Payment Instructions:', { size: 10, bold: true, gap: 14 })
  doc.paragraph(`A registration fee of RMB ${money(fee.registrationFee)} is non-refundable under any circumstances. This fee can be deducted from your tuition fee when you officially register and enroll at the university.`, { size: 10, gap: 8 })
  doc.paragraph('The school has not authorized any intermediaries, individuals, or agents to collect tuition, accommodation, insurance, visa, medical examination and other enrollment-related fees on its behalf. Students and parents are advised to stay vigilant, make payments through official channels only, and safeguard their assets and funds.', { size: 10, gap: 12 })
  if (account?.configured) {
    doc.text('University Account details:', { size: 10, bold: true, gap: 14 })
    doc.table({
      columns: [
        { label: 'Field', x: MARGIN + 4, width: 140 },
        { label: 'Details', x: MARGIN + 150, width: 300 },
      ],
      rows: accountRows(account, ref),
    })
  }
  signatureLines(doc, issueDate, contact.email, contact.phone)
  doc.footer(`Application reference: ${ref} | Student: ${name} | Passport: ${passport} | Generated from the official template`)
  return doc.finish()
}
