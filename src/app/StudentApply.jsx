import React, { useEffect, useState } from 'react'
import { api } from '../api.js'
import { useI18n } from '../i18n.jsx'
import { Button, Field, Icon, Input, Select, TextArea } from '../ui.jsx'
import { pickZh } from '../data.js'

const EMPTY = {
  fullName: '', email: '', phone: '', nationality: '', dob: '', majorId: '', intakeId: '',
  highestEducation: 'High school', graduationYear: '', grade: '', englishLevel: '', motivation: '',
}

const ageOf = (dob) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob || '')) return null
  const birth = new Date(`${dob}T00:00:00Z`).getTime()
  if (Number.isNaN(birth)) return null
  return Math.floor((Date.now() - birth) / 86400000 / 365.2425)
}

export default function StudentApply({ onBack }) {
  const { t, locale } = useI18n()
  const [meta, setMeta] = useState(null)
  const [form, setForm] = useState(EMPTY)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(null)

  useEffect(() => {
    api.get('/meta').then((data) => {
      setMeta(data)
      const openIntakes = (data.intakes || []).filter((item) => item.status === 'OPEN')
      setForm((current) => ({ ...current, intakeId: current.intakeId || openIntakes[0]?.id || '' }))
    }).catch(() => {})
  }, [])

  const update = (field) => (event) => setForm((current) => ({ ...current, [field]: event.target.value }))
  const majors = meta?.majors || []
  const intakes = (meta?.intakes || []).filter((item) => item.status === 'OPEN')
  const age = ageOf(form.dob)
  const knownAge = meta?.eligibility

  const submit = async (event) => {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      const data = await api.post('/public/student-requests', form)
      setDone({ ...data.request, phone: form.phone })
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  if (done) {
    return (
      <div className="auth__form auth__form--wide apply-success" role="status">
        <span className="apply-success__icon"><Icon name="check" size={24} /></span>
        <h2>{t('Request received')}</h2>
        <p className="muted">{t('The admissions office will review your request.')}</p>
        <div className="apply-ref">
          <span className="mini-label">{t('Reference')}</span>
          <code className="mono">{done.ref}</code>
        </div>
        <div className="inline-note inline-note--info">
          <p>{t('If the admissions office accepts your request, we send your login and password to {email}.', { email: done.email })}</p>
          <p>{t('The admissions office may also call you on {phone}. Keep this number available.', { phone: done.phone })}</p>
        </div>
        <p className="muted small">{t('Students get an account only after the admissions office accepts the request. Then you can read the rules and requirements and upload your documents step by step.')}</p>
        <Button variant="soft" icon="arrowLeft" onClick={onBack}>{t('Back to sign in')}</Button>
      </div>
    )
  }

  return (
    <form className="auth__form auth__form--wide" onSubmit={submit}>
      <button type="button" className="linkbtn auth__link" onClick={onBack}>
        <Icon name="arrowLeft" size={14} /> {t('Back to sign in')}
      </button>
      <div>
        <span className="eyebrow"><span className="pulse__dot" />{t('Student self-application')}</span>
        <h2>{t('Apply for yourself')}</h2>
        <p className="muted">{t('Give us a few details. Do not send passport or bank data on this form.')}</p>
      </div>
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="apply-grid">
        <Field label={t('Full name')} required>
          <Input required value={form.fullName} onChange={update('fullName')} autoComplete="name" />
        </Field>
        <Field label={t('Email')} required>
          <Input type="email" required value={form.email} onChange={update('email')} autoComplete="email" />
        </Field>
        <Field label={t('Phone number')} required hint={t('Include the country code. The admissions office may call this number.')}>
          <Input required value={form.phone} onChange={update('phone')} autoComplete="tel" placeholder="+86 138 0000 0000" />
        </Field>
        <Field label={t('Nationality')} required>
          <Input required value={form.nationality} onChange={update('nationality')} />
        </Field>
        <Field label={t('Date of birth')} required hint={age !== null ? t('Age: {age}', { age }) : t('Used to check the age for the intake.')}>
          <Input type="date" required value={form.dob} onChange={update('dob')} max={new Date().toISOString().slice(0, 10)} autoComplete="bday" />
        </Field>
        <Field label={t('Programme you want to study')} required>
          <Select required value={form.majorId} onChange={update('majorId')}>
            <option value="">{t('Select a programme')}</option>
            {majors.map((major) => (
              <option key={major.id} value={major.id}>{pickZh(locale, major.nameZh, major.name)}</option>
            ))}
          </Select>
        </Field>
        <Field label={t('Intake')} required>
          <Select required value={form.intakeId} onChange={update('intakeId')}>
            <option value="">{t('Select an intake')}</option>
            {intakes.map((intake) => (
              <option key={intake.id} value={intake.id}>{intake.code} · {pickZh(locale, intake.labelZh, intake.label)}</option>
            ))}
          </Select>
        </Field>
        <Field label={t('Highest education')} required>
          <Select required value={form.highestEducation} onChange={update('highestEducation')}>
            <option value="High school">{t('High school')}</option>
            <option value="Bachelor">{t("Bachelor's degree")}</option>
            <option value="Master">{t("Master's degree")}</option>
            <option value="Other">{t('Other')}</option>
          </Select>
        </Field>
        <Field label={t('Graduation year')}>
          <Input inputMode="numeric" value={form.graduationYear} onChange={update('graduationYear')} placeholder="2026" />
        </Field>
        <Field label={t('Grade or GPA')} required hint={t('For example: 88% or GPA 3.5')}>
          <Input required value={form.grade} onChange={update('grade')} />
        </Field>
        <Field label={t('English level')}>
          <Input value={form.englishLevel} onChange={update('englishLevel')} placeholder={t('For example: IELTS 6.0')} />
        </Field>
        <Field label={t('Why Shenyang City University?')} required className="span-2">
          <TextArea required rows={3} value={form.motivation} onChange={update('motivation')} placeholder={t('Tell us about your study plan and why you chose this university.')} />
        </Field>
      </div>
      {age !== null && knownAge && (age < (knownAge.minAge ?? 18) || age > (knownAge.maxAge ?? 30)) && (
        <div className="inline-note inline-note--warn">
          <p>{t('Applicants are usually {min} to {max} years old. The admissions office checks each exception.', { min: knownAge.minAge ?? 18, max: knownAge.maxAge ?? 30 })}</p>
        </div>
      )}
      <p className="muted tiny">{t('After review, accepted students get an email with a login and a temporary password. The admissions office may also call you.')}</p>
      <Button type="submit" size="lg" disabled={busy || !form.fullName || !form.email || !form.phone || !form.nationality || !form.dob || !form.majorId || !form.intakeId || !form.grade || !form.motivation}>
        {busy ? t('Loading…') : t('Send my request')}
      </Button>
    </form>
  )
}
