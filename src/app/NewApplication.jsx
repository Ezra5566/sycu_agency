import React, { useEffect, useMemo, useState } from 'react'
import { api } from '../api.js'
import { usePortal } from '../portal.jsx'
import { useI18n } from '../i18n.jsx'
import { Button, Field, Input, Panel, Select, TextArea } from '../ui.jsx'
import { PageHead, Notice } from '../components.jsx'
import { majorLabel, intakeLabel, schoolLabel } from '../data.js'

export const emptyStudent = {
  passportNo: '', passportCountry: '', fullName: '', dob: '', nationality: '', gender: '',
  passportExpiry: '', residenceCountry: '', residenceSince: '',
  email: '', phone: '', address: '',
  academic: { school: '', graduationYear: '', gpa: '', englishTest: '' },
  family: { fatherName: '', motherName: '', parentPhone: '', guardianName: '', guardianRelation: '' },
  declarations: { previousChinaStudy: false, criminalRecord: false, medicalConditions: false },
}

const text = (value) => (value === undefined || value === null ? '' : value)

export function StudentFields({ student, onChange, disabled }) {
  const { t } = useI18n()
  const set = (field) => (event) => onChange({ ...student, [field]: event.target.value })
  const setNested = (group, field) => (event) => onChange({ ...student, [group]: { ...(student[group] || {}), [field]: event.target.value } })
  const setAcademic = (field) => (event) => onChange({ ...student, academic: { ...(student.academic || {}), [field]: event.target.value } })
  const setDecl = (field) => (event) => onChange({ ...student, declarations: { ...(student.declarations || {}), [field]: event.target.value === 'yes' } })
  const decl = (student.declarations || {})
  const yesNo = (field, label) => (
    <Field label={label} key={field}>
      <Select value={decl[field] ? 'yes' : 'no'} onChange={setDecl(field)} disabled={disabled}>
        <option value="no">{t('No')}</option>
        <option value="yes">{t('Yes')}</option>
      </Select>
    </Field>
  )

  return (
    <div className="form-grid">
      <span className="form-section span-2">{t('Identity and passport')}</span>
      <Field label={t('Passport number')} required>
        <Input value={text(student.passportNo)} onChange={set('passportNo')} disabled={disabled} autoComplete="off" />
      </Field>
      <Field label={t('Passport issuing country')} required>
        <Input value={text(student.passportCountry)} onChange={set('passportCountry')} disabled={disabled} />
      </Field>
      <Field label={t('Passport expiry date')} required>
        <Input type="date" value={text(student.passportExpiry)} onChange={set('passportExpiry')} disabled={disabled} />
      </Field>
      <Field label={t('Full legal name')} required hint={t('Exactly as printed in the passport.')}>
        <Input value={text(student.fullName)} onChange={set('fullName')} disabled={disabled} />
      </Field>
      <Field label={t('Date of birth')} required>
        <Input type="date" value={text(student.dob)} onChange={set('dob')} disabled={disabled} />
      </Field>
      <Field label={t('Nationality')} required>
        <Input value={text(student.nationality)} onChange={set('nationality')} disabled={disabled} />
      </Field>
      <Field label={t('Gender')}>
        <Select value={student.gender || ''} onChange={set('gender')} disabled={disabled}>
          <option value="">—</option>
          <option value="Male">{t('Male')}</option>
          <option value="Female">{t('Female')}</option>
          <option value="Other">{t('Other')}</option>
        </Select>
      </Field>

      <span className="form-section span-2">{t('Contact and residence')}</span>
      <Field label={t('Contact email')}>
        <Input type="email" value={text(student.email)} onChange={set('email')} disabled={disabled} />
      </Field>
      <Field label={t('Phone')}>
        <Input value={text(student.phone)} onChange={set('phone')} disabled={disabled} />
      </Field>
      <Field label={t('Country of residence')} hint={t('Some nationalities are accepted only after one year of residence in China.')}>
        <Input value={text(student.residenceCountry)} onChange={set('residenceCountry')} disabled={disabled} />
      </Field>
      <Field label={t('Residence started on')}>
        <Input type="date" value={text(student.residenceSince)} onChange={set('residenceSince')} disabled={disabled} />
      </Field>
      <Field label={t('Address')} className="span-2">
        <Input value={text(student.address)} onChange={set('address')} disabled={disabled} />
      </Field>

      <span className="form-section span-2">{t('Family')}</span>
      <Field label={t("Father's name")}>
        <Input value={text(student.family?.fatherName)} onChange={setNested('family', 'fatherName')} disabled={disabled} />
      </Field>
      <Field label={t("Mother's name")}>
        <Input value={text(student.family?.motherName)} onChange={setNested('family', 'motherName')} disabled={disabled} />
      </Field>
      <Field label={t('Parent phone')}>
        <Input value={text(student.family?.parentPhone)} onChange={setNested('family', 'parentPhone')} disabled={disabled} />
      </Field>
      <Field label={t('Guardian name')} hint={t('Required only when the applicant is under 18.')}>
        <Input value={text(student.family?.guardianName)} onChange={setNested('family', 'guardianName')} disabled={disabled} />
      </Field>

      <span className="form-section span-2">{t('Education history')}</span>
      <Field label={t('School')}>
        <Input value={text(student.academic?.school)} onChange={setAcademic('school')} disabled={disabled} />
      </Field>
      <Field label={t('Graduation year')}>
        <Input value={text(student.academic?.graduationYear)} onChange={setAcademic('graduationYear')} disabled={disabled} />
      </Field>
      <Field label={t('Grade average')}>
        <Input value={text(student.academic?.gpa)} onChange={setAcademic('gpa')} disabled={disabled} />
      </Field>
      <Field label={t('English test')}>
        <Input value={text(student.academic?.englishTest)} onChange={setAcademic('englishTest')} disabled={disabled} />
      </Field>

      <span className="form-section span-2">{t('Declarations')}</span>
      {yesNo('previousChinaStudy', t('Has the applicant studied in China before?'))}
      {yesNo('criminalRecord', t('Does the applicant have a criminal record?'))}
      {yesNo('medicalConditions', t('Does the applicant have a medical condition that needs care at university?'))}
      {decl.previousChinaStudy && (
        <Field label={t('Previous China study details')} className="span-2" hint={t('An extra document is required for this answer.')}>
          <TextArea value={text(decl.previousChinaStudyDetails)} onChange={(event) => onChange({ ...student, declarations: { ...decl, previousChinaStudyDetails: event.target.value } })} disabled={disabled} rows={2} />
        </Field>
      )}
    </div>
  )
}

export default function NewApplication() {
  const { t, locale } = useI18n()
  const { user, meta, go, showToast, loadNotifications } = usePortal()
  const [student, setStudent] = useState(emptyStudent)
  const [majorId, setMajorId] = useState('')
  const [intakeId, setIntakeId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [check, setCheck] = useState(null)
  const [checking, setChecking] = useState(false)

  const openIntakes = useMemo(() => (meta?.intakes || []).filter((intake) => intake.status === 'OPEN'), [meta])
  const major = (meta?.majors || []).find((item) => item.id === majorId)

  /* Live issues: country policy, age, duplicate passport and country slots.
     The same checks run on the server when the application is submitted. */
  useEffect(() => {
    if (!intakeId || !(student.nationality || student.dob || student.passportNo)) {
      setCheck(null); setChecking(false)
      return undefined
    }
    let cancelled = false
    setChecking(true)
    const timer = setTimeout(async () => {
      try {
        const result = await api.post('/applications/precheck', {
          majorId, intakeId, nationality: student.nationality, dob: student.dob,
          residenceCountry: student.residenceCountry, residenceSince: student.residenceSince,
          passportNo: student.passportNo, passportCountry: student.passportCountry,
        })
        if (!cancelled) setCheck(result)
      } catch (failure) {
        if (!cancelled) setCheck({ problems: [failure.message] })
      } finally {
        if (!cancelled) setChecking(false)
      }
    }, 450)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [majorId, intakeId, student.nationality, student.dob, student.residenceCountry, student.residenceSince, student.passportNo, student.passportCountry])

  const missing = []
  if (!student.passportNo) missing.push(t('Passport number'))
  if (!student.passportCountry) missing.push(t('Passport issuing country'))
  if (!student.passportExpiry) missing.push(t('Passport expiry date'))
  if (!student.fullName) missing.push(t('Full legal name'))
  if (!student.dob) missing.push(t('Date of birth'))
  if (!student.nationality) missing.push(t('Nationality'))
  if (!majorId) missing.push(t('Major'))
  if (!intakeId) missing.push(t('Intake'))
  const canSave = missing.length === 0
  const windowClosed = openIntakes.length === 0

  const save = async () => {
    setBusy(true); setError('')
    try {
      const payload = { ...student, education: student.academic }
      const result = await api.post('/applications', { student: payload, majorId, intakeId })
      await loadNotifications()
      showToast(t('Application created. Add documents or submit when ready.'))
      go('applications', result.application.id)
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  if (user.role !== 'AGENCY') {
    return <Notice tone="warn">{t('Only an agency can create a student application.')}</Notice>
  }

  return (
    <>
      <PageHead
        title={t('New application')}
        description={t('Fill the student record. You can save a draft and add documents later.')}
        actions={<Button variant="ghost" icon="arrowLeft" onClick={() => go('applications')}>{t('Back')}</Button>}
      />

      {error && <div className="form-error" role="alert">{error}</div>}
      {windowClosed && (
        <Notice tone="warn">{t('The application window is closed. You can save a draft, but you cannot submit until the university reopens the intake.')}</Notice>
      )}

      <form className="stack-col" onSubmit={(event) => { event.preventDefault(); if (canSave) save() }}>
        <Panel title={t('Student record')} subtitle={t('Passport number is the primary student identifier. Sections for minors and previous China study appear when needed.')}>
          <StudentFields student={student} onChange={setStudent} />
        </Panel>

        <Panel title={t('Study plans')} subtitle={t('Country capacity, age and country rules are checked while you fill the form and again when you submit.')}>
          <div className="form-grid">
            <Field label={t('Major')} required>
              <Select value={majorId} onChange={(event) => setMajorId(event.target.value)} required>
                <option value="">{t('Select a major')}</option>
                {(meta?.majors || []).map((item) => (
                  <option key={item.id} value={item.id}>{majorLabel(item, locale)} · {item.code}</option>
                ))}
              </Select>
            </Field>
            <Field label={t('Intake')} required hint={windowClosed ? t('No intake is open now.') : undefined}>
              <Select value={intakeId} onChange={(event) => setIntakeId(event.target.value)} required>
                <option value="">{t('Select an intake')}</option>
                {(meta?.intakes || []).map((intake) => (
                  <option key={intake.id} value={intake.id}>{intake.code} · {intakeLabel(intake, locale)}{intake.status === 'OPEN' ? '' : ` (${t('closed')})`}</option>
                ))}
              </Select>
            </Field>
          </div>
          {major && (
            <div className="summary-strip">
              <span><small>{t('Major')}</small><strong>{majorLabel(major, locale)}</strong></span>
              <span><small>{t('Degree')}</small><strong>{major.years} {t('years')}</strong></span>
              <span><small>{t('Tuition')}</small><strong>¥{new Intl.NumberFormat().format(major.tuition)} {t('per year')}</strong></span>
              <span><small>{t('Teaching language')}</small><strong>{major.language}</strong></span>
            </div>
          )}
          <p className="muted tiny">{t('Age')}: 18–{meta?.eligibility?.maxAge || 30} · {t('at intake start')}. {t('Under 18 needs a university-approved exception.')}</p>
        </Panel>

        {check && (
          <Panel
            title={t('Application check')}
            subtitle={checking ? t('Checking…') : t('Issues you can fix now. The admissions office runs the same checks at submission.')}
          >
            {(check.problems || []).length === 0
              ? <div className="inline-note inline-note--info"><p>{t('No issues found for this intake and country.')}</p></div>
              : (
                <div className="inline-note inline-note--warn">
                  {(check.problems || []).map((problem) => <p key={problem}>{t(problem)}</p>)}
                </div>
              )}
            {check.quota && (
              <div className="summary-strip">
                <span><small>{t('Country')}</small><strong>{check.quota.country || student.nationality || '—'}</strong></span>
                <span><small>{t('Available slots')}</small><strong>{check.quota.available}</strong></span>
                <span><small>{t('Capacity')}</small><strong>{check.quota.capacity}</strong></span>
              </div>
            )}
          </Panel>
        )}

        <div className="form-actions">
          {!canSave && <span className="muted tiny" style={{ marginRight: 'auto' }}>{t('Still needed')}: {missing.join(', ')}</span>}
          <Button variant="ghost" onClick={() => go('applications')} disabled={busy}>{t('Cancel')}</Button>
          <Button type="submit" icon="layers" disabled={busy || !canSave}>{busy ? t('Loading…') : t('Save draft')}</Button>
        </div>
      </form>
    </>
  )
}
