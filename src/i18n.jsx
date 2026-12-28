import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import zh from './locales/zh.js'
import fr from './locales/fr.js'
import ar from './locales/ar.js'
import ru from './locales/ru.js'
import { setFormatLocale } from './data.js'
import { setErrorTranslator } from './api.js'

/* English and Chinese are the two main languages and are fully translated.
   French, Arabic and Russian are optional extras: they translate the core
   interface and fall back to English for any missing text. */
export const LOCALES = [
  { code: 'en', label: 'English', short: 'EN', primary: true },
  { code: 'zh', label: '中文', short: '中文', primary: true },
  { code: 'fr', label: 'Français', short: 'FR', extra: true },
  { code: 'ar', label: 'العربية', short: 'AR', extra: true },
  { code: 'ru', label: 'Русский', short: 'RU', extra: true },
]

const CATALOGUES = { zh, fr, ar, ru }
const STORAGE_KEY = 'sycuagent:locale'

const stored = () => {
  try {
    const value = localStorage.getItem(STORAGE_KEY)
    return LOCALES.some((item) => item.code === value) ? value : 'en'
  } catch {
    return 'en'
  }
}

const I18nContext = createContext(null)

/* Some server messages include values. These rules translate the common
   templates in Chinese so validation errors stay readable in the main
   language. Exact catalogue entries always win. */
function patternZh(source, lookup) {
  let m
  if ((m = source.match(/^Complete these items before submission: (.+)\.$/s))) {
    return `提交前请完善以下项目：${m[1].split(', ').map((item) => lookup(item)).join('、')}。`
  }
  if ((m = source.match(/^Complete the registration checklist: (.+)\.$/s))) {
    return `请完成注册清单：${m[1].split(', ').map((item) => lookup(item)).join('、')}。`
  }
  if ((m = source.match(/^An active application already exists for this passport: (.+) \((.+)\)\.$/))) {
    return `此护照已有有效申请：${m[1]}（${m[2]}）。`
  }
  if ((m = source.match(/^This passport already has an active application \((.+)\)\.$/))) {
    return `此护照已有有效申请（${m[1]}）。`
  }
  if ((m = source.match(/^You already have a request on file \((.+)\)\. The admissions office will contact you\.$/))) {
    return `你已有申请记录（${m[1]}）。招生办公室会联系你。`
  }
  if ((m = source.match(/^This passport already has an application on record \((.+)\)\. Ask the admissions office to reopen it\.$/))) {
    return `此护照已有申请记录（${m[1]}）。请联系招生办公室重新开放。`
  }
  if ((m = source.match(/^The application window closed on (.+)\.?$/))) return `申请窗口已于 ${m[1]} 截止。`
  if ((m = source.match(/^Applicants must be at least (\d+) years old at the intake start date\. A younger applicant needs an approved institutional exception \(university approval, parental authorization, guardian undertaking and guardianship documents\)\.$/))) {
    return `申请人须在入学批次开始日年满 ${m[1]} 周岁。未满 ${m[1]} 周岁需经学校批准的例外（学校批准、家长授权书、监护人保证书及监护文件）。`
  }
  if ((m = source.match(/^Applicants must be (\d+) years old or younger at the intake start date unless an institutional exception is approved\.$/))) {
    return `申请人须在入学批次开始日不超过 ${m[1]} 周岁，除非获得学校批准的例外。`
  }
  if ((m = source.match(/^A pre-admission notice can be issued after initial acceptance, not from (.+)\.$/))) {
    return `预录取通知书只能在初步接受后签发，当前状态为 ${lookup(m[1])}。`
  }
  if ((m = source.match(/^An admission notice can be issued after formal admission, not from (.+)\.$/))) {
    return `录取通知书只能在正式录取后签发，当前状态为 ${lookup(m[1])}。`
  }
  if ((m = source.match(/^JW202 documents are uploaded during JW202 processing, not from (.+)\.$/))) {
    return `JW202 文件只能在 JW202 办理阶段上传，当前状态为 ${lookup(m[1])}。`
  }
  if ((m = source.match(/^An application fee can be requested after the pre-admission notice, not from (.+)\.$/))) {
    return `申请费只能在预录取通知书签发后发送，当前状态为 ${lookup(m[1])}。`
  }
  if ((m = source.match(/^Provincial review is recorded after the admission notice, not from (.+)\.$/))) {
    return `省审核只能在录取通知书签发后记录，当前状态为 ${lookup(m[1])}。`
  }
  if ((m = source.match(/^Accept every required document before JW202 Stage 1 is issued\. Pending: (.+)\.$/))) {
    return `签发 JW202 第一阶段前须接受所有必需材料。待处理：${m[1]}。`
  }
  if ((m = source.match(/^No application (.+) belongs to (.+)\.$/))) return `申请 ${m[1]} 不属于 ${m[2]}。`
  if ((m = source.match(/^This action is not allowed from (.+)\.$/))) return `当前状态（${lookup(m[1])}）不允许此操作。`
  if ((m = source.match(/^Use the (.+) function for this step\.$/))) {
    const part = { payment: '缴费', JW202: 'JW202', notice: '通知书', 'arrival and registration': '到校与注册' }[m[1]] || m[1]
    return `此步骤请使用对应的功能：${part}。`
  }
  if ((m = source.match(/^(.+) is required\.$/))) return `${lookup(m[1])}为必填项。`
  if ((m = source.match(/^This document accepts: (.+)\.$/))) return `此材料仅接受：${m[1]}。`
  if ((m = source.match(/^The file must be (\d+) KB or smaller\.$/))) return `文件不得超过 ${m[1]} KB。`
  if ((m = source.match(/^The photograph must be at least (\d+) × (\d+) pixels\.$/))) return `照片至少为 ${m[1]} × ${m[2]} 像素。`
  if ((m = source.match(/^Enter the date this document was issued\. It must be issued within the last (\d+) months\.$/))) {
    return `请输入此文件的签发日期。签发日期须在近 ${m[1]} 个月内。`
  }
  if ((m = source.match(/^This document must be issued within the last (\d+) months\.$/))) return `此文件须在近 ${m[1]} 个月内签发。`
  if ((m = source.match(/^(\d+) students? have no student number\. Check the numbering policy in Settings\.$/))) {
    return `有 ${m[1]} 名学生没有学号。请检查设置中的编号规则。`
  }
  if ((m = source.match(/^(\d+) student record\(s\) need correction before export\.$/))) return `有 ${m[1]} 条学生记录需要在导出前修正。`
  if ((m = source.match(/^Student number (.+) is already in use\. Check the numbering policy\.$/))) return `学号 ${m[1]} 已被使用。请检查编号规则。`
  if ((m = source.match(/^First payment before arrival: ([\d.]+) years of tuition, accommodation and insurance\.$/))) {
    return `到校前首期付款：${m[1]} 年学费、住宿费和保险费。`
  }
  if ((m = source.match(/^Pre-admission notice v(\d+) issued$/))) return `预录取通知书 v${m[1]} 已签发`
  if ((m = source.match(/^Admission notice v(\d+) issued$/))) return `录取通知书 v${m[1]} 已签发`
  if ((m = source.match(/^Payment requested: (.+)$/))) return `已发送缴费通知：${m[1]}`
  if ((m = source.match(/^Payment proof submitted: (.+)$/))) return `付款凭证已提交：${m[1]}`
  if ((m = source.match(/^Payment rejected: (.+)$/))) return `付款已拒绝：${m[1]}`
  if ((m = source.match(/^Arrival confirmed on (.+)$/))) return `已于 ${m[1]} 确认到校`
  if ((m = source.match(/^Provincial review rejected: (.+)$/))) return `省审核拒绝：${m[1]}`
  if ((m = source.match(/^Application moved to (.+)$/))) return `申请状态已更新：${lookup(m[1])}`
  if ((m = source.match(/^Status changed to (.+)$/))) return `状态变更为：${lookup(m[1])}`
  if ((m = source.match(/^Bulk (.+) notice upload$/))) return `批量上传通知书`
  return null
}

const buildTranslator = (locale) => (source, vars = {}) => {
  const table = CATALOGUES[locale]
  const translate = (key) => buildTranslator(locale)(key)
  const raw = table?.[source] ?? (locale === 'zh' ? patternZh(source, translate) : null) ?? source
  return String(raw).replace(/\{(\w+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match)
}

export function LocaleProvider({ children }) {
  const [locale, setLocaleState] = useState(stored)

  const t = useCallback((source, vars = {}) => buildTranslator(locale)(source, vars), [locale])

  /* These module setters run during render so formatting and API error
     translation match the selected language before any child effect runs. */
  setFormatLocale(locale)
  setErrorTranslator(t)

  useEffect(() => {
    document.documentElement.lang = locale === 'zh' ? 'zh-CN' : locale
    document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr'
    document.title = t('SYCU Agency Portal — International Admissions')
    try {
      localStorage.setItem(STORAGE_KEY, locale)
    } catch { /* storage unavailable */ }
  }, [locale, t])

  const value = useMemo(() => ({
    locale,
    setLocale: (next) => setLocaleState(LOCALES.some((item) => item.code === next) ? next : 'en'),
    t,
    locales: LOCALES,
    dir: locale === 'ar' ? 'rtl' : 'ltr',
    translated: Boolean(CATALOGUES[locale]),
    complete: locale === 'en' || locale === 'zh',
  }), [locale, t])

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n() {
  const context = useContext(I18nContext)
  if (!context) throw new Error('useI18n must be used inside LocaleProvider')
  return context
}
