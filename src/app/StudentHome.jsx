import React, { useEffect, useState } from 'react'
import { api } from '../api.js'
import { usePortal } from '../portal.jsx'
import { useI18n } from '../i18n.jsx'
import { Badge, Button, Field, Input, Panel, Select } from '../ui.jsx'
import { PageHead, Loading, ErrorState } from '../components.jsx'
import { longDate, pickZh } from '../data.js'
import ApplicationDetail from './ApplicationDetail.jsx'

const EMPTY = {
  fullName: '', phone: '', nationality: '', passportNo: '', passportCountry: '', passportExpiry: '',
  dob: '', gender: 'Female', address: '', residenceCountry: '', residenceSince: '',
  majorId: '', intakeId: '', school: '', graduationYear: '', gpa: '', englishTest: '',
}

export default function StudentHome() {
  const { t, locale } = useI18n()
  const { go, showToast, meta } = usePortal()
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [form, setForm] = useState(EMPTY)
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState('')

  const load = async () => {
    try {
      const result = await api.get('/student/overview')
      setData(result)
      setError(null)
      if (!result.application && result.request) {
        const request = result.request
        setForm({
          ...EMPTY,
          fullName: request.fullName || '',
          phone: request.phone || '',
          nationality: request.nationality || '',
          dob: request.dob || '',
          majorId: request.majorId || '',
          intakeId: request.intakeId || '',
          graduationYear: request.graduationYear || '',
          gpa: request.grade || '',
          englishTest: request.englishLevel || '',
          residenceCountry: request.nationality || '',
        })
      }
    } catch (failure) {
      setError(failure)
    }
  }

  useEffect(() => { load() }, [])

  const update = (field) => (event) => setForm((current) => ({ ...current, [field]: event.target.value }))

  const submitProfile = async (event) => {
    event.preventDefault()
    setBusy(true)
    setFormError('')
    try {
      await api.post('/student/profile', {
        ...form,
        residenceCountry: form.residenceCountry || form.nationality,
      })
      showToast(t('Profile submitted'))
      await load()
    } catch (failure) {
      setFormError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  if (error) return <ErrorState error={error} onRetry={load} />
  if (!data) return <Loading />

  const { request, application } = data
  const majors = meta?.majors || []
  const intakes = (meta?.intakes || []).filter((item) => item.status === 'OPEN')
  const statusLabel = t(request.status === 'ACCEPTED' ? 'Accepted' : request.status === 'PENDING' ? 'Pending' : 'Declined')

  if (application) {
    return (
      <>
        <PageHead
          eyebrow={t('Student portal')}
          title={t('My application')}
          description={t('Welcome, {name}. Follow each step below. The admissions office updates your progress.', { name: request.fullName })}
          meta={<Badge tone="lime">{t('Request {ref} accepted', { ref: request.ref })}</Badge>}
        />
        <ApplicationDetail id={application.id} />
      </>
    )
  }

  return (
    <>
      <PageHead
        eyebrow={t('Student portal')}
        title={t('Welcome, {name}', { name: request.fullName })}
        description={t('Your request was accepted on {date}. Complete your profile, then upload your documents.', { date: longDate(request.reviewedAt) })}
        actions={<Button variant="soft" icon="bookOpen" onClick={() => go('rules')}>{t('Read the rules and requirements')}</Button>}
      />

      <div className="detail-grid">
        <Panel title={t('Accepted request')} className="span-4">
          <div className="detail-list student-request-summary">
            <div className="detail-row"><span className="detail-row__label">{t('Reference')}</span><span className="detail-row__value mono">{request.ref}</span></div>
            <div className="detail-row"><span className="detail-row__label">{t('Status')}</span><span className="detail-row__value"><Badge tone="lime">{statusLabel}</Badge></span></div>
            <div className="detail-row"><span className="detail-row__label">{t('Email')}</span><span className="detail-row__value">{request.email}</span></div>
            <div className="detail-row"><span className="detail-row__label">{t('Phone number')}</span><span className="detail-row__value">{request.phone || '—'}</span></div>
            <div className="detail-row"><span className="detail-row__label">{t('Programme')}</span><span className="detail-row__value">{pickZh(locale, request.majorZh, request.major) || '—'}</span></div>
            <div className="detail-row"><span className="detail-row__label">{t('Intake')}</span><span className="detail-row__value">{request.intake ? `${request.intake} · ${pickZh(locale, request.intakeLabelZh, request.intakeLabel)}` : '—'}</span></div>
          </div>
          <div className="inline-note inline-note--info" style={{ marginTop: 12 }}>
            <p>{t('Step 1: read the rules and requirements. Step 2: complete your profile. Step 3: upload the required documents. Then follow the pre-admission notice, payment, admission notice, JW202 and arrival deadline steps.')}</p>
          </div>
        </Panel>

        <Panel title={t('Complete your profile')} subtitle={t('Your passport identity is the primary record. Use the same name as your passport.')} className="span-8">
          {formError && <div className="form-error" role="alert">{formError}</div>}
          <form onSubmit={submitProfile} style={{ display: 'grid', gap: 12 }}>
            <div className="form-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
              <Field label={t('Full legal name')} required>
                <Input required value={form.fullName} onChange={update('fullName')} />
              </Field>
              <Field label={t('Date of birth')} required>
                <Input type="date" required value={form.dob} onChange={update('dob')} />
              </Field>
              <Field label={t('Gender')}>
                <Select value={form.gender} onChange={update('gender')}>
                  <option value="Female">{t('Female')}</option>
                  <option value="Male">{t('Male')}</option>
                  <option value="Other">{t('Other')}</option>
                </Select>
              </Field>
              <Field label={t('Nationality')} required>
                <Input required value={form.nationality} onChange={update('nationality')} />
              </Field>
              <Field label={t('Passport number')} required>
                <Input required value={form.passportNo} onChange={update('passportNo')} />
              </Field>
              <Field label={t('Passport issuing country')} required>
                <Input required value={form.passportCountry} onChange={update('passportCountry')} />
              </Field>
              <Field label={t('Passport expiry date')} required>
                <Input type="date" required value={form.passportExpiry} onChange={update('passportExpiry')} />
              </Field>
              <Field label={t('Phone number')} required>
                <Input required value={form.phone} onChange={update('phone')} />
              </Field>
              <Field label={t('Address')}>
                <Input value={form.address} onChange={update('address')} />
              </Field>
              <Field label={t('Programme')} required>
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
              <Field label={t('Highest education school')}>
                <Input value={form.school} onChange={update('school')} />
              </Field>
              <Field label={t('Graduation year')}>
                <Input value={form.graduationYear} onChange={update('graduationYear')} />
              </Field>
              <Field label={t('Grade or GPA')} required>
                <Input required value={form.gpa} onChange={update('gpa')} />
              </Field>
              <Field label={t('English level')}>
                <Input value={form.englishTest} onChange={update('englishTest')} />
              </Field>
            </div>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <Button type="submit" disabled={busy}>{busy ? t('Loading…') : t('Submit profile and continue')}</Button>
              <span className="muted tiny">{t('After you submit, the admissions office checks your data. You can upload documents in the next step.')}</span>
            </div>
          </form>
        </Panel>
      </div>
    </>
  )
}
