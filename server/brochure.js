/* Spring 2027 intake configuration, taken from the official brochure
   《沈阳城市学院2027年春季留学生招生简章》. Everything here is editable by an
   administrator at run time. Nothing is hardcoded in the workflow. */

const now = () => new Date().toISOString()

export const INTAKE_CODE = '2027-SPRING'

export const BROCHURE_MAJORS = [
  { id: 'major-chinese-1y', code: 'CHINESE-1Y', name: 'Chinese Language (Zero-beginner Class)', zh: '汉语言（零起点班）', degree: 'Non-degree', years: 1, tuition: 16000, language: 'Chinese / English', jw202Stages: 1 },
  { id: 'major-chinese-ba', code: 'CHINESE-BA', name: 'Chinese Language + Business Administration', zh: '汉语言+工商管理', degree: 'Undergraduate', years: 4.5, tuition: 22000, language: 'Chinese / English', jw202Stages: 2 },
  { id: 'major-chinese-cs', code: 'CHINESE-CS', name: 'Chinese Language + Computer Science and Technology', zh: '汉语言+计算机科学与技术', degree: 'Undergraduate', years: 4.5, tuition: 22000, language: 'Chinese / English', jw202Stages: 2 },
  { id: 'major-chinese-ai', code: 'CHINESE-AI', name: 'Chinese Language + Artificial Intelligence', zh: '汉语言+人工智能', degree: 'Undergraduate', years: 4.5, tuition: 22000, language: 'Chinese / English', jw202Stages: 2 },
  { id: 'major-chinese-ce', code: 'CHINESE-CE', name: 'Chinese Language + Civil Engineering', zh: '汉语言+土木工程', degree: 'Undergraduate', years: 4.5, tuition: 22000, language: 'Chinese / English', jw202Stages: 2 },
]

/* Numbering follows the brochure checklist. `condition`:
   ALWAYS, PREVIOUS_CHINA_STUDY, MINOR. */
export const BROCHURE_REQUIREMENTS = [
  { code: '01_APPLICATION_FORM', en: 'International Student Application Form', zh: '国际学生入学申请表', required: 1, condition: 'ALWAYS', mimes: ['application/pdf', 'image/jpeg', 'image/png'] },
  { code: '02_PASSPORT_COPY', en: 'Complete passport copy (all pages)', zh: '护照全部页面复印件', required: 1, condition: 'ALWAYS', mimes: ['application/pdf', 'image/jpeg', 'image/png'] },
  { code: '03_PHOTO', en: 'Recent identification photograph', zh: '近期免冠证件照', required: 1, condition: 'ALWAYS', mimes: ['image/jpeg', 'image/png'], minWidth: 295, minHeight: 413, maxKb: 200, instructions: 'At least 295 × 413 pixels. 200 KB or less. JPEG or PNG.' },
  { code: '04_MEDICAL_FORM', en: 'Foreigner Physical Examination Form', zh: '外国人体格检查表', required: 1, condition: 'ALWAYS', mimes: ['application/pdf', 'image/jpeg', 'image/png'], validityMonths: 6, instructions: 'Issued within the last 6 months.' },
  { code: '05a_CERTIFICATE_ORIGINAL', en: 'Highest qualification certificate (original)', zh: '最高学历证书原件', required: 1, condition: 'ALWAYS', mimes: ['application/pdf', 'image/jpeg', 'image/png'] },
  { code: '05b_CERTIFICATE_TRANSLATION', en: 'Highest qualification certificate (Chinese or English translation)', zh: '最高学历证书中文或英文翻译件', required: 1, condition: 'ALWAYS', mimes: ['application/pdf', 'image/jpeg', 'image/png'] },
  { code: '05c_CERTIFICATE_NOTARIZATION', en: 'Highest qualification certificate (Chinese or English notarization)', zh: '最高学历证书中文或英文公证件', required: 1, condition: 'ALWAYS', mimes: ['application/pdf', 'image/jpeg', 'image/png'] },
  { code: '06a_TRANSCRIPT_ORIGINAL', en: 'Complete transcript of the highest education level', zh: '最高学历完整成绩单', required: 1, condition: 'ALWAYS', mimes: ['application/pdf', 'image/jpeg', 'image/png'] },
  { code: '06b_TRANSCRIPT_TRANSLATION', en: 'Transcript (Chinese or English translation)', zh: '成绩单中文或英文翻译件', required: 1, condition: 'ALWAYS', mimes: ['application/pdf', 'image/jpeg', 'image/png'] },
  { code: '07_NON_CRIMINAL', en: 'Non-criminal record certificate', zh: '无犯罪记录证明', required: 1, condition: 'ALWAYS', mimes: ['application/pdf', 'image/jpeg', 'image/png'], validityMonths: 6, instructions: 'Issued within the last 6 months.' },
  { code: '08_FINANCIAL_STATEMENT', en: 'Family financial statement', zh: '家庭经济状况证明', required: 1, condition: 'ALWAYS', mimes: ['application/pdf', 'image/jpeg', 'image/png'], validityMonths: 6, instructions: 'Issued within the last 6 months.' },
  { code: '09_SELF_INTRO_VIDEO', en: 'Two-minute English self-introduction video', zh: '两分钟英文自我介绍视频', required: 1, condition: 'ALWAYS', mimes: ['video/mp4'], maxKb: 102400, instructions: 'About two minutes, in English: family background, purpose of coming to China, study objectives.' },
  { code: '10_CHINA_COMPLETION_CERT', en: 'Certificate of Completion in China', zh: '在华学习结业证书', required: 0, condition: 'PREVIOUS_CHINA_STUDY', mimes: ['application/pdf', 'image/jpeg', 'image/png'], instructions: 'Only for applicants who studied in China before.' },
  { code: '11_PARENTAL_AUTHORIZATION', en: 'Parental authorization letter', zh: '家长授权书', required: 0, condition: 'MINOR', mimes: ['application/pdf', 'image/jpeg', 'image/png'], instructions: 'Only for applicants under 18.' },
  { code: '12_GUARDIAN_UNDERTAKING', en: 'Guardian\'s undertaking for international students in China', zh: '在华国际学生监护人保证书', required: 0, condition: 'MINOR', mimes: ['application/pdf', 'image/jpeg', 'image/png'], instructions: 'Only for applicants under 18.' },
]

export const COUNTRY_POLICY = {
  effectiveFrom: '2026-10-26',
  source: 'SYCU Spring 2027 international admission brochure',
  categories: {
    banned: ['Israel', 'Palestine', 'Iran', 'Iraq', 'Syria', 'Yemen', 'Lebanon', 'Afghanistan', 'Ukraine', 'Democratic Republic of the Congo', 'Uganda', 'Somalia', 'Venezuela'],
    chinaResidentOnly: ['South Sudan', 'Rwanda', 'Kenya', 'Tanzania', 'Ethiopia', 'Republic of the Congo', 'Burundi', 'Angola', 'Central African Republic', 'Zambia'],
    suspended: ['Cameroon', 'Nigeria', 'India'],
  },
  notes: 'The brochure also excludes countries without diplomatic relations with the PRC and countries with serious security or public-health risks. Add them to the matching list when the institution confirms them.',
}

export const ELIGIBILITY = {
  minAge: 18,
  maxAge: 30,
  ageReference: 'intake_start',
  minorException: {
    requires: ['University approval', 'Parental authorization letter', 'Guardian\'s undertaking', 'Guardianship documents'],
  },
  note: 'Applicants are 18 to 30 years old at the intake start date. A younger applicant needs an approved exception.',
}

export const FEES = {
  currency: 'CNY',
  source: 'SYCU Spring 2027 international admission brochure',
  applicationFee: { amount: 1000, nonRefundable: true, deductibleFromTuition: true, note: 'RMB 1,000 application fee / admission deposit. Non-refundable. Deducted from tuition after registration.' },
  tuition: {
    'CHINESE-1Y': { tuition: 16000, scholarship: 6000, payable: 10000, period: '1 year' },
    'CHINESE-0.5Y': { tuition: 8000, scholarship: 3000, payable: 5000, period: '0.5 year' },
    UNDERGRADUATE: { tuition: 22000, scholarship: 10000, payable: 12000, period: 'year' },
  },
  undergraduate: { firstPaymentYears: 1.5, note: 'The first payment before arrival covers 1.5 years of tuition, accommodation and insurance.' },
  accommodation: [
    { code: 'BUNK_DOUBLE', label: 'Bunk-bed Double Room', amount: 4000 },
    { code: 'FOUR_BED', label: 'Four-bed Dormitory', amount: 3500 },
    { code: 'STD_DOUBLE', label: 'Standard Double Room', amount: 5000 },
    { code: 'LARGE_DOUBLE', label: 'Large Double Room', amount: 5500 },
    { code: 'SMALL_SINGLE', label: 'Small Single Room', amount: 7000 },
    { code: 'HOTEL_DOUBLE', label: 'Hotel-style Double Room', amount: 8000 },
  ],
  accommodationRules: { oneSemester: 'half of the annual rate', halfSemester: 'one quarter of the annual rate', offCampusManagementFee: 1000, note: 'All dormitories have private bathrooms.' },
  insurance: 800,
  insuranceNote: 'RMB 800 per person for new students.',
}

export const PAYMENT_ACCOUNT = {
  configured: false,
  beneficiary: '',
  bankName: '',
  branch: '',
  accountNumber: '',
  swift: '',
  paymentReference: '',
  qrText: '',
  financeContact: '',
  extraInstructions: '',
  currencies: ['CNY'],
  note: 'Enter the verified institutional account. The brochure does not print bank details. Never show unconfirmed information to agencies.',
}

export const DOCUMENT_RULES = {
  requireScan: false,
  maxBytes: 16 * 1024 * 1024,
  allowedMime: ['application/pdf', 'image/jpeg', 'image/png', 'video/mp4'],
  note: 'Video uploads use the larger limit below.',
  videoMaxBytes: 104857600,
  allowedMimeNote: 'Office files are not accepted as agency uploads. Issued notices and templates may be PDF, image or DOCX.',
}

export const WORKFLOW_RULES = {
  preAdmissionValidityDays: 15,
  jw202StagesByMajor: Object.fromEntries(BROCHURE_MAJORS.map((major) => [major.code, major.jw202Stages])),
  defaultJw202Stages: 1,
  registrationChecklist: [
    { key: 'passport', label: 'Original passport presented' },
    { key: 'admissionNotice', label: 'Admission notice presented' },
    { key: 'jw202', label: 'JW202 presented' },
    { key: 'paymentScreenshots', label: 'Payment screenshots presented' },
    { key: 'firstPaymentSettled', label: 'Remaining tuition, accommodation and insurance settled' },
  ],
  note: 'Pre-admission notices are valid for 15 days. Undergraduate students receive two JW202 documents.',
}

export const jw202StagesFor = async (major, rulesOverride) => {
  const rules = rulesOverride || WORKFLOW_RULES
  return Number(rules.jw202StagesByMajor?.[major?.code] ?? rules.defaultJw202Stages ?? 1)
}

/* Idempotent: inserts only what is missing. It never overwrites values that an
   administrator has changed. `api` is the async SQL layer (get/all/run). */
export async function seedBrochure(api) {
  const created = { majors: [], settings: [], requirements: [], intake: false, quotas: 0 }
  const putSetting = async (key, value) => {
    const existing = await api.get('SELECT key FROM settings WHERE key = ?', [key])
    if (existing) return
    await api.run('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)', [key, JSON.stringify(value), now()])
    created.settings.push(key)
  }

  let intake = await api.get('SELECT * FROM intakes WHERE code = ?', [INTAKE_CODE])
  if (!intake) {
    const id = 'intake-2027-spring'
    await api.run(`INSERT INTO intakes (id, code, label_en, label_zh, opens_on, closes_on, status)
      VALUES (?, ?, ?, ?, ?, ?, 'CLOSED')`, [id, INTAKE_CODE, 'Spring 2027', '2027年春季', '2026-10-26', '2026-12-25'])
    intake = await api.get('SELECT * FROM intakes WHERE id = ?', [id])
    created.intake = true
  }

  for (const major of BROCHURE_MAJORS) {
    const existing = await api.get('SELECT id FROM majors WHERE code = ?', [major.code])
    if (existing) continue
    await api.run(`INSERT INTO majors (id, code, name_en, name_zh, school_en, school_zh, degree, years, tuition, currency, language, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'CNY', ?, 'ACTIVE', ?, ?)`,
    [major.id, major.code, major.name, major.zh, 'School of International Education', '国际教育学院', major.degree, major.years, major.tuition, major.language, now(), now()])
    created.majors.push(major.code)
  }

  /* Capacity is set per country by the admissions office. No all-country
     default is created: a country without its own quota has no slots. */

  for (const [index, item] of BROCHURE_REQUIREMENTS.entries()) {
    const existing = await api.get('SELECT id FROM document_requirements WHERE code = ?', [item.code])
    if (existing) continue
    await api.run(`INSERT INTO document_requirements
      (id, code, label_en, label_zh, stage, required, applies_major, applies_country, active, sequence, validity_months, min_width, min_height, max_kb, condition, instructions, allowed_mimes)
      VALUES (?, ?, ?, ?, 'STAGE2', ?, NULL, NULL, 1, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [`req-${item.code.toLowerCase()}`, item.code, item.en, item.zh, item.required, index + 1, item.validityMonths || null,
      item.minWidth || null, item.minHeight || null, item.maxKb || null, item.condition, item.instructions || null, JSON.stringify(item.mimes)])
    created.requirements.push(item.code)
  }

  /* Only the brochure checklist stays active. Earlier seed rows are retired,
     not deleted, so old application documents keep their requirement code. */
  const codes = BROCHURE_REQUIREMENTS.map((item) => item.code)
  await api.run(`UPDATE document_requirements SET active = 0 WHERE active = 1 AND code NOT IN (${codes.map(() => '?').join(',')})`, codes)

  await putSetting('countryPolicy', COUNTRY_POLICY)
  await putSetting('eligibility', ELIGIBILITY)
  await putSetting('fees', FEES)
  await putSetting('paymentAccount', PAYMENT_ACCOUNT)
  await putSetting('workflow', WORKFLOW_RULES)
  await putSetting('documentRules', DOCUMENT_RULES)
  return created
}
