/* Formatting helpers and status presentation used across the portal. */

let activeLocale = 'en'

export function setFormatLocale(locale) {
  activeLocale = locale || 'en'
}

const INTL_LOCALE = { en: 'en-GB', zh: 'zh-CN', fr: 'fr-FR', ar: 'ar', ru: 'ru-RU' }
const intlLocale = () => INTL_LOCALE[activeLocale] || activeLocale

const RELATIVE = {
  en: { now: 'just now', minutes: '{n}m ago', hours: '{n}h ago', days: '{n}d ago' },
  zh: { now: '刚刚', minutes: '{n} 分钟前', hours: '{n} 小时前', days: '{n} 天前' },
  fr: { now: "à l'instant", minutes: 'il y a {n} min', hours: 'il y a {n} h', days: 'il y a {n} j' },
  ar: { now: 'الآن', minutes: 'قبل {n} د', hours: 'قبل {n} س', days: 'قبل {n} ي' },
  ru: { now: 'только что', minutes: '{n} мин назад', hours: '{n} ч назад', days: '{n} дн назад' },
}

/* Localised display helpers. Content has English and Chinese columns in the
database. Extra languages show the English content. */
export const pickZh = (locale, zhValue, enValue) => (locale === 'zh' ? (zhValue || enValue || '') : (enValue || zhValue || ''))
export const majorLabel = (major, locale) => pickZh(locale, major?.nameZh, major?.name || major?.major_name)
export const intakeLabel = (intake, locale) => pickZh(locale, intake?.labelZh, intake?.label || intake?.intake_label)
export const schoolLabel = (major, locale) => pickZh(locale, major?.schoolZh, major?.school || major?.school_en)
export const requirementLabel = (item, locale) => pickZh(locale, item?.labelZh, item?.label)
export const templateTitle = (template, locale) => pickZh(locale, template?.titleZh, template?.titleEn)

export const longDate = (value) => {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleDateString(intlLocale(), { year: 'numeric', month: 'short', day: 'numeric' })
}

export const dateTime = (value) => {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString(intlLocale(), {
    year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  })
}

export const shortDate = (value) => {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleDateString(intlLocale(), { month: 'short', day: 'numeric' })
}

export const relative = (value) => {
  if (!value) return ''
  const diff = Date.now() - new Date(value).getTime()
  const minutes = Math.round(diff / 60000)
  const words = RELATIVE[activeLocale] || RELATIVE.en
  const fill = (text, n) => text.replace('{n}', String(n))
  if (minutes < 1) return words.now
  if (minutes < 60) return fill(words.minutes, minutes)
  const hours = Math.round(minutes / 60)
  if (hours < 24) return fill(words.hours, hours)
  const days = Math.round(hours / 24)
  if (days < 30) return fill(words.days, days)
  return longDate(value)
}

export const number = (value) => new Intl.NumberFormat(intlLocale()).format(Number(value) || 0)

export const cny = (value) => `¥${new Intl.NumberFormat('en-US').format(Number(value) || 0)}`

export const bytes = (value) => {
  const size = Number(value) || 0
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(0)} KB`
  return `${(size / 1024 / 1024).toFixed(1)} MB`
}

export const initialsOf = (name = '') =>
  String(name).trim().split(/\s+/).slice(0, 2).map((part) => part[0] || '').join('').toUpperCase() || '?'

export const STATE_META = {
  DRAFT: { label: 'Draft', short: 'Draft', tone: 'neutral' },
  SUBMITTED: { label: 'Submitted', short: 'Submitted', tone: 'sky' },
  UNDER_REVIEW: { label: 'Under initial review', short: 'Review', tone: 'violet' },
  INFORMATION_REQUIRED: { label: 'Information required', short: 'Info needed', tone: 'amber' },
  DOCUMENTS_REQUIRED: { label: 'Documents incomplete', short: 'Docs needed', tone: 'coral' },
  DOCUMENTS_UNDER_REVIEW: { label: 'Documents under review', short: 'Docs review', tone: 'violet' },
  DOCUMENTS_ACCEPTED: { label: 'Documents accepted', short: 'Docs accepted', tone: 'lime' },
  INITIAL_ACCEPTED: { label: 'Initial acceptance', short: 'Accepted', tone: 'lime' },
  PRE_ADMISSION_ISSUED: { label: 'Pre-admission notice issued', short: 'Pre-issued', tone: 'lime' },
  PAYMENT_REQUIRED: { label: 'Payment required', short: 'Payment due', tone: 'amber' },
  PAYMENT_SUBMITTED: { label: 'Payment evidence submitted', short: 'Payment sent', tone: 'sky' },
  PAYMENT_CONFIRMED: { label: 'Payment confirmed', short: 'Paid', tone: 'lime' },
  ADMISSION_APPROVED: { label: 'Formal admission', short: 'Admitted', tone: 'lime' },
  ADMISSION_NOTICE_ISSUED: { label: 'Admission notice issued', short: 'Notice issued', tone: 'lime' },
  PROVINCIAL_REVIEW: { label: 'Provincial review', short: 'Province', tone: 'violet' },
  JW202_PROCESSING: { label: 'JW202 processing', short: 'JW202 open', tone: 'amber' },
  JW202_ISSUED: { label: 'JW202 issued', short: 'JW202 issued', tone: 'mint' },
  AWAITING_ARRIVAL: { label: 'Awaiting arrival', short: 'Arrival due', tone: 'sky' },
  ARRIVED: { label: 'Arrived', short: 'Arrived', tone: 'sky' },
  REGISTRATION_PENDING: { label: 'Registration pending', short: 'Registering', tone: 'amber' },
  REGISTERED: { label: 'Registered', short: 'Registered', tone: 'lime' },
  DECLINED: { label: 'Declined', short: 'Declined', tone: 'coral' },
  WITHDRAWN: { label: 'Withdrawn', short: 'Withdrawn', tone: 'neutral' },
  // Older status names. They stay so old audit rows still show a label.
  PRE_ADMISSION_APPROVED: { label: 'Pre-admission approved', short: 'Pre-approved', tone: 'lime' },
  DOCUMENTS_PENDING: { label: 'Documents pending', short: 'Docs pending', tone: 'amber' },
  VISA_DOCUMENT_PENDING: { label: 'Visa document pending', short: 'Visa pending', tone: 'amber' },
  VISA_DOCUMENT_READY: { label: 'Visa document ready', short: 'Visa ready', tone: 'mint' },
  ADMISSION_ISSUED: { label: 'Admission notice issued', short: 'Notice issued', tone: 'lime' },
  COMPLETED: { label: 'Completed', short: 'Completed', tone: 'mint' },
}

export const STAGE_GROUPS = [
  { id: 'draft', label: 'Draft', statuses: ['DRAFT'] },
  { id: 'review', label: 'In review', statuses: ['SUBMITTED', 'UNDER_REVIEW', 'INFORMATION_REQUIRED'] },
  { id: 'docs', label: 'Documents', statuses: ['DOCUMENTS_REQUIRED', 'DOCUMENTS_UNDER_REVIEW', 'DOCUMENTS_ACCEPTED'] },
  { id: 'pre', label: 'Pre-admission', statuses: ['INITIAL_ACCEPTED', 'PRE_ADMISSION_ISSUED'] },
  { id: 'payment', label: 'Payment', statuses: ['PAYMENT_REQUIRED', 'PAYMENT_SUBMITTED', 'PAYMENT_CONFIRMED'] },
  { id: 'admission', label: 'Admission', statuses: ['ADMISSION_APPROVED', 'ADMISSION_NOTICE_ISSUED', 'PROVINCIAL_REVIEW', 'JW202_PROCESSING', 'JW202_ISSUED'] },
  { id: 'arrival', label: 'Arrival', statuses: ['AWAITING_ARRIVAL', 'ARRIVED', 'REGISTRATION_PENDING', 'REGISTERED'] },
  { id: 'closed', label: 'Closed', statuses: ['DECLINED', 'WITHDRAWN'] },
]

export const DOC_STATUS = {
  QUARANTINED: { label: 'Quarantined', tone: 'coral' },
  PENDING_REVIEW: { label: 'Awaiting review', tone: 'amber' },
  ACCEPTED: { label: 'Accepted', tone: 'lime' },
  REJECTED: { label: 'Rejected', tone: 'coral' },
  SUPERSEDED: { label: 'Replaced', tone: 'neutral' },
}

export const isStaff = (user) => user?.role === 'ADMIN' || user?.role === 'MANAGEMENT'
