/* Bulk agency applications from CSV or Excel (.xlsx) files.

   The parser has no external dependency:
     - CSV: RFC 4180 style reader (commas, quotes, line breaks, semicolons).
     - XLSX: a small ZIP reader (zlib inflate) and the first worksheet XML.
   The file is turned into plain rows. Validation and creation happen in the
   API layer so the preview and the real import use the same checks. */

import zlib from 'node:zlib'

const DECODE_XML = (value) => String(value || '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&apos;/g, "'").replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
  .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
  .replace(/&amp;/g, '&')

/* ------------------------------- CSV reader ------------------------------- */

export function parseCsv(text) {
  const input = String(text || '').replace(/^\uFEFF/, '')
  const firstLine = input.split(/\r?\n/).find((line) => line.trim()) || ''
  const delimiter = !firstLine.includes(',') && firstLine.includes(';') ? ';' : !firstLine.includes(',') && firstLine.includes('\t') ? '\t' : ','
  const rows = []
  let row = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < input.length; i += 1) {
    const char = input[i]
    if (quoted) {
      if (char === '"') {
        if (input[i + 1] === '"') { cell += '"'; i += 1 } else quoted = false
      } else cell += char
      continue
    }
    if (char === '"') { quoted = true; continue }
    if (char === delimiter) { row.push(cell); cell = ''; continue }
    if (char === '\n' || char === '\r') {
      if (char === '\r' && input[i + 1] === '\n') i += 1
      row.push(cell); cell = ''
      if (row.some((value) => String(value).trim() !== '')) rows.push(row)
      row = []
      continue
    }
    cell += char
  }
  row.push(cell)
  if (row.some((value) => String(value).trim() !== '')) rows.push(row)
  return rows
}

/* ------------------------------- XLSX reader ------------------------------ */

function unzipEntries(buffer) {
  let eocd = -1
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65558); i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('The Excel file is not a valid .xlsx archive.')
  const count = buffer.readUInt16LE(eocd + 10)
  let pos = buffer.readUInt32LE(eocd + 16)
  const entries = new Map()
  for (let index = 0; index < count; index += 1) {
    if (buffer.readUInt32LE(pos) !== 0x02014b50) break
    const method = buffer.readUInt16LE(pos + 10)
    const compressedSize = buffer.readUInt32LE(pos + 20)
    const nameLength = buffer.readUInt16LE(pos + 28)
    const extraLength = buffer.readUInt16LE(pos + 30)
    const commentLength = buffer.readUInt16LE(pos + 32)
    const localOffset = buffer.readUInt32LE(pos + 42)
    const name = buffer.subarray(pos + 46, pos + 46 + nameLength).toString('utf8')
    entries.set(name, { method, compressedSize, localOffset })
    pos += 46 + nameLength + extraLength + commentLength
  }
  const read = (name) => {
    const entry = entries.get(name)
    if (!entry) return null
    if (buffer.readUInt32LE(entry.localOffset) !== 0x04034b50) return null
    const nameLength = buffer.readUInt16LE(entry.localOffset + 26)
    const extraLength = buffer.readUInt16LE(entry.localOffset + 28)
    const start = entry.localOffset + 30 + nameLength + extraLength
    const data = buffer.subarray(start, start + entry.compressedSize)
    if (entry.method === 0) return data.toString('utf8')
    if (entry.method === 8) return zlib.inflateRawSync(data).toString('utf8')
    throw new Error('The Excel file uses an unsupported compression method.')
  }
  return { names: [...entries.keys()], read }
}

function cellColumn(ref) {
  const letters = String(ref || '').match(/^[A-Z]+/i)?.[0]?.toUpperCase() || ''
  let column = 0
  for (const char of letters) column = column * 26 + (char.charCodeAt(0) - 64)
  return column - 1
}

function parseSharedStrings(xml) {
  if (!xml) return []
  const list = []
  for (const match of xml.matchAll(/<si[\s\S]*?<\/si>/g)) {
    const parts = []
    for (const text of match[0].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)) parts.push(DECODE_XML(text[1]))
    list.push(parts.join(''))
  }
  return list
}

export function parseXlsx(buffer) {
  const zip = unzipEntries(buffer)
  const shared = parseSharedStrings(zip.read('xl/sharedStrings.xml'))
  let sheetPath = zip.names.find((name) => /^xl\/worksheets\/sheet1\.xml$/i.test(name))
  if (!sheetPath) sheetPath = zip.names.find((name) => /^xl\/worksheets\/.*\.xml$/i.test(name)) || null
  const sheet = sheetPath ? zip.read(sheetPath) : null
  if (!sheet) throw new Error('The Excel file has no worksheet.')
  const rows = []
  for (const rowMatch of sheet.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = []
    for (const cellMatch of rowMatch[1].matchAll(/<c([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cellMatch[1]
      const body = cellMatch[2] || ''
      const ref = attrs.match(/\br="([^"]+)"/)?.[1]
      const type = attrs.match(/\bt="([^"]+)"/)?.[1]
      const column = ref ? cellColumn(ref) : row.length
      let value = ''
      if (type === 's') {
        const index = Number(body.match(/<v[^>]*>([\s\S]*?)<\/v>/)?.[1])
        value = Number.isFinite(index) ? (shared[index] || '') : ''
      } else if (type === 'inlineStr') {
        value = [...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((part) => DECODE_XML(part[1])).join('')
      } else {
        value = DECODE_XML(body.match(/<v[^>]*>([\s\S]*?)<\/v>/)?.[1] || '')
      }
      while (row.length < column) row.push('')
      row[column] = value
    }
    if (row.some((value) => String(value).trim() !== '')) rows.push(row)
  }
  return rows
}

/* --------------------------- headers and values --------------------------- */

const HEADERS = {
  fullname: 'fullName', name: 'fullName', studentname: 'fullName', fulllegalname: 'fullName', legalname: 'fullName',
  passportno: 'passportNo', passportnumber: 'passportNo', passport: 'passportNo',
  passportcountry: 'passportCountry', passportissuingcountry: 'passportCountry', issuingcountry: 'passportCountry',
  nationality: 'nationality', country: 'nationality', citizenship: 'nationality',
  dob: 'dob', dateofbirth: 'dob', birthdate: 'dob', birthday: 'dob',
  gender: 'gender', sex: 'gender',
  passportexpiry: 'passportExpiry', passportexpirydate: 'passportExpiry', passportexpiryday: 'passportExpiry', expiry: 'passportExpiry',
  email: 'email', emailaddress: 'email',
  phone: 'phone', phonenumber: 'phone', mobile: 'phone',
  address: 'address',
  residencecountry: 'residenceCountry', countryofresidence: 'residenceCountry',
  residencesince: 'residenceSince', residencestartedon: 'residenceSince', residencestart: 'residenceSince',
  school: 'school', schoolname: 'school',
  graduationyear: 'graduationYear', gradyear: 'graduationYear', graduation: 'graduationYear',
  gpa: 'gpa', grade: 'gpa', gradeorgpa: 'gpa', gradeaverage: 'gpa',
  englishtest: 'englishTest', englishlevel: 'englishTest', english: 'englishTest',
  major: 'major', majorcode: 'major', programme: 'major', program: 'major', course: 'major', coursename: 'major',
  intake: 'intake', intakecode: 'intake', batch: 'intake',
  fathername: 'fatherName', mothername: 'motherName', parentphone: 'parentPhone', guardianname: 'guardianName',
  previouschinastudy: 'previousChinaStudy', criminalrecord: 'criminalRecord', medicalconditions: 'medicalConditions',
}

const keyOf = (header) => String(header || '').toLowerCase().replace(/[^a-z0-9]/g, '')

export const BULK_HEADERS = [
  'Full name', 'Passport number', 'Passport issuing country', 'Nationality', 'Date of birth', 'Gender',
  'Passport expiry date', 'Email', 'Phone', 'Address', 'Country of residence', 'Residence started on',
  'School', 'Graduation year', 'Grade or GPA', 'English test', 'Major code', 'Intake code',
  'Father name', 'Mother name', 'Parent phone', 'Guardian name',
]

export function normaliseDate(value) {
  const raw = String(value ?? '').trim()
  if (!raw) return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return validDate(raw)
  if (/^\d{4}[\/.]\d{1,2}[\/.]\d{1,2}$/.test(raw)) {
    const [year, month, day] = raw.split(/[\/.]/).map(Number)
    return validDate(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`)
  }
  if (/^\d{5}(\.\d+)?$/.test(raw)) {
    const serial = Math.floor(Number(raw))
    const date = new Date(Date.UTC(1899, 11, 30) + serial * 86400000)
    return date.toISOString().slice(0, 10)
  }
  const parts = raw.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/)
  if (parts) {
    let day = Number(parts[1])
    let month = Number(parts[2])
    const year = Number(parts[3])
    if (day > 12 && month <= 12) { /* day first */ } else if (month > 12 && day <= 12) { [day, month] = [month, day] }
    return validDate(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`)
  }
  return ''
}

function validDate(value) {
  const date = new Date(`${value}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return ''
  if (date.toISOString().slice(0, 10) !== value) return ''
  const year = date.getUTCFullYear()
  if (year < 1950 || year > 2100) return ''
  return value
}

const yesNo = (value) => {
  const text = String(value ?? '').trim().toLowerCase()
  if (['yes', 'y', 'true', '1'].includes(text)) return true
  if (['no', 'n', 'false', '0'].includes(text)) return false
  return undefined
}

export function mapRows(table) {
  if (!table.length) return { headers: [], columns: {}, rows: [] }
  const headers = table[0].map((value) => String(value ?? '').trim())
  const columns = {}
  headers.forEach((header, index) => {
    const field = HEADERS[keyOf(header)]
    if (field && columns[field] === undefined) columns[field] = index
  })
  const rows = []
  for (let index = 1; index < table.length; index += 1) {
    const cells = table[index]
    const values = {}
    for (const [field, column] of Object.entries(columns)) values[field] = String(cells[column] ?? '').trim()
    if (!Object.values(values).some(Boolean)) continue
    rows.push({ line: index + 1, values })
  }
  return { headers, columns, rows }
}

export function parseBulkFile(buffer, filename = '') {
  const name = String(filename || '').toLowerCase()
  if (name.endsWith('.xls')) {
    throw Object.assign(new Error('Old .xls files are not supported. Save the file as .xlsx or .csv and upload it again.'), { status: 400, code: 'unsupported_file' })
  }
  if (!buffer?.length) throw Object.assign(new Error('The file is empty.'), { status: 400, code: 'empty_file' })
  if (buffer.length > 4 * 1024 * 1024) throw Object.assign(new Error('The bulk file must be 4 MB or smaller.'), { status: 413, code: 'file_too_large' })
  let table
  if (name.endsWith('.xlsx') || buffer.subarray(0, 2).toString('latin1') === 'PK') {
    try { table = parseXlsx(buffer) } catch (error) {
      throw Object.assign(new Error(error.message || 'The Excel file could not be read.'), { status: 400, code: 'invalid_file' })
    }
  } else {
    table = parseCsv(buffer.toString('utf8'))
  }
  if (!table.length) throw Object.assign(new Error('The file has no rows.'), { status: 400, code: 'empty_file' })
  const { headers, columns, rows } = mapRows(table)
  if (!Object.keys(columns).length) {
    throw Object.assign(new Error('No recognised columns found. Download the sample file and use its column names.'), { status: 400, code: 'invalid_headers' })
  }
  if (rows.length > 500) throw Object.assign(new Error('Upload 500 students or fewer in one file.'), { status: 400, code: 'too_many_rows' })
  return { headers, columns: Object.keys(columns), rows }
}

export function normaliseBulkRow(values = {}) {
  const declarations = {}
  for (const [field, key] of [['previousChinaStudy', 'previousChinaStudy'], ['criminalRecord', 'criminalRecord'], ['medicalConditions', 'medicalConditions']]) {
    const parsed = yesNo(values[field])
    if (parsed !== undefined) declarations[key] = parsed
  }
  const genderRaw = String(values.gender || '').trim()
  const gender = /^f/i.test(genderRaw) ? 'Female' : /^m/i.test(genderRaw) ? 'Male' : genderRaw || ''
  return {
    fullName: String(values.fullName || '').trim(),
    passportNo: String(values.passportNo || '').trim(),
    passportCountry: String(values.passportCountry || '').trim(),
    nationality: String(values.nationality || '').trim(),
    dob: normaliseDate(values.dob),
    gender,
    passportExpiry: normaliseDate(values.passportExpiry),
    email: String(values.email || '').trim(),
    phone: String(values.phone || '').trim(),
    address: String(values.address || '').trim(),
    residenceCountry: String(values.residenceCountry || '').trim(),
    residenceSince: normaliseDate(values.residenceSince),
    school: String(values.school || '').trim(),
    graduationYear: String(values.graduationYear || '').trim(),
    gpa: String(values.gpa || '').trim(),
    englishTest: String(values.englishTest || '').trim(),
    major: String(values.major || '').trim(),
    intake: String(values.intake || '').trim(),
    family: {
      fatherName: String(values.fatherName || '').trim(),
      motherName: String(values.motherName || '').trim(),
      parentPhone: String(values.parentPhone || '').trim(),
      guardianName: String(values.guardianName || '').trim(),
    },
    declarations,
  }
}

/* ----------------------------- sample template ----------------------------- */

const csvCell = (value) => {
  const text = String(value ?? '')
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export const EXAMPLE_STUDENTS = [
  {
    fullName: 'Aigerim Sarsenova', passportNo: 'N12345678', passportCountry: 'Kazakhstan', nationality: 'Kazakhstan',
    dob: '2004-05-12', gender: 'Female', passportExpiry: '2032-06-30', email: 'aigerim.sarsenova@example.com',
    phone: '+7 701 555 0101', address: '12 Abay Avenue, Almaty', residenceCountry: 'Kazakhstan', residenceSince: '2020-09-01',
    school: 'Almaty Secondary School 45', graduationYear: '2024', gpa: '88%', englishTest: 'IELTS 6.0',
    fatherName: 'Nurlan Sarsenov', motherName: 'Gulnara Sarsenova', parentPhone: '+7 701 555 0102', guardianName: '',
  },
  {
    fullName: 'Somchai Wattana', passportNo: 'AB1234567', passportCountry: 'Thailand', nationality: 'Thailand',
    dob: '2003-11-08', gender: 'Male', passportExpiry: '2031-03-15', email: 'somchai.wattana@example.com',
    phone: '+66 81 555 0202', address: '88 Sukhumvit Road, Bangkok', residenceCountry: 'Thailand', residenceSince: '2020-09-01',
    school: 'Bangkok International High School', graduationYear: '2023', gpa: '3.5', englishTest: 'TOEFL 80',
    fatherName: 'Anan Wattana', motherName: 'Malee Wattana', parentPhone: '+66 81 555 0203', guardianName: '',
  },
  {
    fullName: 'Dilnoza Karimova', passportNo: 'AA7654321', passportCountry: 'Uzbekistan', nationality: 'Uzbekistan',
    dob: '2005-02-20', gender: 'Female', passportExpiry: '2033-01-20', email: 'dilnoza.karimova@example.com',
    phone: '+998 90 555 0303', address: '5 Amir Temur Street, Tashkent', residenceCountry: 'Uzbekistan', residenceSince: '2021-09-01',
    school: 'Tashkent State Lyceum', graduationYear: '2025', gpa: '85%', englishTest: 'IELTS 5.5',
    fatherName: 'Rustam Karimov', motherName: 'Zulfiya Karimova', parentPhone: '+998 90 555 0304', guardianName: '',
  },
]

export function buildBulkTemplateCsv({ majors = [], intakes = [] } = {}) {
  const majorCode = majors.find((major) => major.code === 'CHINESE-1Y')?.code || majors[0]?.code || 'CHINESE-1Y'
  const intakeCode = intakes.find((intake) => intake.status === 'OPEN')?.code || intakes[0]?.code || '2027-SPRING'
  const lines = [BULK_HEADERS.map(csvCell).join(',')]
  for (const example of EXAMPLE_STUDENTS) {
    const row = [
      example.fullName, example.passportNo, example.passportCountry, example.nationality, example.dob, example.gender,
      example.passportExpiry, example.email, example.phone, example.address, example.residenceCountry, example.residenceSince,
      example.school, example.graduationYear, example.gpa, example.englishTest, majorCode, intakeCode,
      example.fatherName, example.motherName, example.parentPhone, example.guardianName,
    ]
    lines.push(row.map(csvCell).join(','))
  }
  return `${lines.join('\r\n')}\r\n`
}
