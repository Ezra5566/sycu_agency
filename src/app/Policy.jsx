import React, { useEffect, useMemo, useRef, useState } from 'react'
import { api, readFileBase64 } from '../api.js'
import { usePortal } from '../portal.jsx'
import { useI18n } from '../i18n.jsx'
import { Badge, Button, Empty, Field, Input, Panel, Select, TextArea } from '../ui.jsx'
import { Loading, PageHead } from '../components.jsx'
import { intakeLabel, templateTitle } from '../data.js'

const lines = (text) => String(text || '').split('\n').map((v) => v.trim()).filter(Boolean)
const day = (value) => (value ? String(value).slice(0, 10) : '')

function SaveRow({ reason, setReason, onSave, busy, label }) {
  const { t } = useI18n()
  return (
    <div className="save-row">
      <Input placeholder={t('Reason for the change (recorded in the audit log)')} value={reason} onChange={(e) => setReason(e.target.value)} />
      <Button onClick={onSave} disabled={busy || !String(reason || '').trim()}>{label || t('Save changes')}</Button>
    </div>
  )
}

const TEMPLATE_CATEGORIES = ['Application', 'Family', 'Medical', 'Financial', 'Guardian', 'Other']

export default function Policy() {
  const { user, showToast } = usePortal()
  const { t, locale } = useI18n()
  const isAdmin = user.role === 'ADMIN'
  const [config, setConfig] = useState(null)
  const [intakes, setIntakes] = useState([])
  const [agencies, setAgencies] = useState([])
  const [busy, setBusy] = useState(false)
  const [reason, setReason] = useState('')
  const [draft, setDraft] = useState({})
  const [intakeDraft, setIntakeDraft] = useState({})
  const [templates, setTemplates] = useState([])
  const [templateForm, setTemplateForm] = useState({ titleEn: '', titleZh: '', category: 'Application', file: null })
  const [bulk, setBulk] = useState({ agencyId: '', apps: [], files: {}, results: null })
  const titleRef = useRef(null)

  const load = async () => {
    try {
      const [cfg, intakeData, templateData] = await Promise.all([api.get('/admissions/config'), api.get('/intakes'), api.get('/templates')])
      setConfig(cfg)
      setIntakes(intakeData.intakes || [])
      setTemplates(templateData.templates || [])
      setDraft({
        countryPolicy: { banned: (cfg.settings.countryPolicy?.categories?.banned || []).join('\n'), chinaResidentOnly: (cfg.settings.countryPolicy?.categories?.chinaResidentOnly || []).join('\n'), suspended: (cfg.settings.countryPolicy?.categories?.suspended || []).join('\n') },
        paymentAccount: { ...(cfg.settings.paymentAccount || {}) },
        eligibility: { minAge: cfg.settings.eligibility?.minAge ?? 18, maxAge: cfg.settings.eligibility?.maxAge ?? 30 },
        fees: { applicationFee: cfg.settings.fees?.applicationFee?.amount ?? 1000, insurance: cfg.settings.fees?.insurance ?? 800, firstPaymentYears: cfg.settings.fees?.undergraduate?.firstPaymentYears ?? 1.5, tuitionJson: JSON.stringify(cfg.settings.fees?.tuition || {}, null, 1), accommodationJson: JSON.stringify(cfg.settings.fees?.accommodation || [], null, 1) },
      })
      if (isAdmin) {
        const agencyData = await api.get('/agencies')
        setAgencies(agencyData.agencies || [])
      }
    } catch (failure) { showToast(failure.message, 'bad') }
  }
  useEffect(() => { load() }, [])

  const run = async (fn, message) => {
    setBusy(true)
    try { await fn(); showToast(t(message)); setReason(''); await load() } catch (failure) { showToast(failure.message, 'bad') } finally { setBusy(false) }
  }
  const putSetting = (key, value) => run(() => api.put(`/settings/${key}`, { value, reason }), 'Saved.')

  const intake = useMemo(() => intakes.find((item) => item.id === intakeDraft.id) || null, [intakes, intakeDraft.id])
  useEffect(() => {
    if (!intakeDraft.id && intakes.length) {
      const preferred = intakes.find((item) => item.code === '2027-SPRING') || intakes[0]
      setIntakeDraft({ id: preferred.id, opensOn: day(preferred.opensOn), closesOn: day(preferred.closesOn), status: preferred.status })
    }
  }, [intakes])

  const saveIntake = () => run(() => api.patch(`/intakes/${intakeDraft.id}`, { opensOn: intakeDraft.opensOn, closesOn: intakeDraft.closesOn, status: intakeDraft.status, reason }), 'Intake window updated')

  const saveCountryPolicy = () => putSetting('countryPolicy', {
    ...(config.settings.countryPolicy || {}),
    categories: { banned: lines(draft.countryPolicy.banned), chinaResidentOnly: lines(draft.countryPolicy.chinaResidentOnly), suspended: lines(draft.countryPolicy.suspended) },
  })

  const saveFees = () => {
    let tuition
    let accommodation
    try { tuition = JSON.parse(draft.fees.tuitionJson); accommodation = JSON.parse(draft.fees.accommodationJson) } catch { showToast(t('The fee tables must be valid JSON.'), 'bad'); return }
    putSetting('fees', {
      ...(config.settings.fees || {}), currency: 'CNY',
      applicationFee: { ...(config.settings.fees?.applicationFee || {}), amount: Number(draft.fees.applicationFee) },
      insurance: Number(draft.fees.insurance),
      undergraduate: { ...(config.settings.fees?.undergraduate || {}), firstPaymentYears: Number(draft.fees.firstPaymentYears) },
      tuition, accommodation,
    })
  }

  const saveTemplate = () => run(async () => {
    if (!templateForm.file || !templateForm.titleEn.trim()) throw new Error(t('Enter a title and choose a file.'))
    const dataBase64 = await readFileBase64(templateForm.file)
    await api.post('/templates', { titleEn: templateForm.titleEn, titleZh: templateForm.titleZh, category: templateForm.category, filename: templateForm.file.name, mime: templateForm.file.type, dataBase64 })
    setTemplateForm({ titleEn: '', titleZh: '', category: 'Application', file: null })
  }, 'Template uploaded')

  const loadBulk = () => run(async () => {
    if (!bulk.agencyId) throw new Error(t('Select an agency.'))
    const data = await api.get(`/applications?agencyId=${bulk.agencyId}&status=INITIAL_ACCEPTED&pageSize=100`)
    setBulk({ ...bulk, apps: data.applications || [], files: {}, results: null })
  }, 'Eligible students loaded')

  const publishBulk = () => run(async () => {
    const items = []
    for (const app of bulk.apps) {
      const file = bulk.files[app.id]
      if (!file) continue
      items.push({ ref: app.ref, filename: file.name, dataBase64: await readFileBase64(file) })
    }
    if (!items.length) throw new Error(t('Choose a PDF notice for at least one student.'))
    const data = await api.post(`/agencies/${bulk.agencyId}/notices/bulk`, { type: 'PRE_ADMISSION', items })
    setBulk({ ...bulk, results: data.results, files: {} })
  }, 'Bulk upload finished')

  if (!config) return <Loading />
  const canEdit = config.canEdit
  const canEditSettings = canEdit && (isAdmin || user.role === 'MANAGEMENT')
  const account = draft.paymentAccount || {}

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <PageHead
        eyebrow={t('Admissions office')}
        title={t('Admissions setup')}
        description={t('Configure admissions rules and institution templates.')}
      />
      <Panel title={t('Spring 2027 admissions setup')} subtitle={t('Every rule below is stored as configuration and can be changed without code. Changes need a reason and go to the audit log.')}>
        <div className="row-gap">
          <Badge tone="blue">{t('Source: SYCU Spring 2027 admission brochure')}</Badge>
          {!isAdmin && <span className="muted" style={{ fontSize: 12 }}>{t('Finance account settings are managed by an administrator.')}</span>}
        </div>
      </Panel>

      <div className="setup-grid">
        <Panel title={t('Application window')} subtitle={t('The Spring 2027 window ends on 25 December 2026. Reopen it only with a recorded reason.')}>
          <Field label={t('Intake')}>
            <Select value={intakeDraft.id || ''} onChange={(e) => { const item = intakes.find((i) => i.id === e.target.value); setIntakeDraft({ id: item.id, opensOn: day(item.opensOn), closesOn: day(item.closesOn), status: item.status }) }}>
              {intakes.map((item) => <option key={item.id} value={item.id}>{item.code} · {intakeLabel(item, locale)}</option>)}
            </Select>
          </Field>
          <div className="form-grid">
            <Field label={t('Opens on')}><Input type="date" value={intakeDraft.opensOn || ''} disabled={!isAdmin} onChange={(e) => setIntakeDraft({ ...intakeDraft, opensOn: e.target.value })} /></Field>
            <Field label={t('Closes on')}><Input type="date" value={intakeDraft.closesOn || ''} disabled={!isAdmin} onChange={(e) => setIntakeDraft({ ...intakeDraft, closesOn: e.target.value })} /></Field>
            <Field label={t('Status')}><Select value={intakeDraft.status || 'CLOSED'} disabled={!isAdmin} onChange={(e) => setIntakeDraft({ ...intakeDraft, status: e.target.value })}><option value="OPEN">{t('Open')}</option><option value="CLOSED">{t('Closed')}</option><option value="ARCHIVED">{t('Archived')}</option></Select></Field>
          </div>
          {isAdmin && <SaveRow reason={reason} setReason={setReason} onSave={saveIntake} busy={busy} label={t('Save window')} />}
        </Panel>

        <Panel title={t('Payment account')} subtitle={t('Official institution account. The brochure does not print bank details, so nothing is shown to agencies until an administrator fills this in.')}>
          {!isAdmin ? <p className="muted">{t(account.configured ? 'Configured. Only an administrator can change these details.' : 'Not configured yet.')}</p> : (
            <>
              {[
                ['beneficiary', 'Beneficiary / account name'], ['bankName', 'Bank name'], ['branch', 'Bank branch'],
                ['accountNumber', 'Account number'], ['swift', 'SWIFT code'], ['paymentReference', 'Payment reference instructions'],
                ['financeContact', 'Finance office contact'], ['qrText', 'QR payment details'],
              ].map(([key, label]) => <Field key={key} label={t(label)}><Input value={account[key] || ''} onChange={(e) => setDraft({ ...draft, paymentAccount: { ...account, [key]: e.target.value, configured: true } })} /></Field>)}
              <Field label={t('Additional payment instructions')}><TextArea rows={2} value={account.extraInstructions || ''} onChange={(e) => setDraft({ ...draft, paymentAccount: { ...account, extraInstructions: e.target.value, configured: true } })} /></Field>
              <Field label={t('Supported currencies')}><Input value={(account.currencies || ['CNY']).join(', ')} onChange={(e) => setDraft({ ...draft, paymentAccount: { ...account, currencies: lines(e.target.value.replace(/,/g, '\n')), configured: true } })} /></Field>
              <label className="check-row"><input type="checkbox" checked={Boolean(account.configured)} onChange={(e) => setDraft({ ...draft, paymentAccount: { ...account, configured: e.target.checked } })} /><span>{t('Account details are verified and ready to show to agencies')}</span></label>
              <SaveRow reason={reason} setReason={setReason} onSave={() => putSetting('paymentAccount', account)} busy={busy} label={t('Save account')} />
            </>
          )}
        </Panel>

        <Panel title={t('Country policy')} subtitle={t("One country per line. Evaluation uses the applicant's nationality and their country of residence.")}>
          <Field label={t('Not eligible for recruitment')}><TextArea rows={6} value={draft.countryPolicy.banned} onChange={(e) => setDraft({ ...draft, countryPolicy: { ...draft.countryPolicy, banned: e.target.value } })} /></Field>
          <Field label={t('Accepted only after one year living in China')}><TextArea rows={5} value={draft.countryPolicy.chinaResidentOnly} onChange={(e) => setDraft({ ...draft, countryPolicy: { ...draft.countryPolicy, chinaResidentOnly: e.target.value } })} /></Field>
          <Field label={t('Recruitment suspended')}><TextArea rows={3} value={draft.countryPolicy.suspended} onChange={(e) => setDraft({ ...draft, countryPolicy: { ...draft.countryPolicy, suspended: e.target.value } })} /></Field>
          {config.settings.countryPolicy?.notes && <p className="muted" style={{ fontSize: 12 }}>{t(config.settings.countryPolicy.notes)}</p>}
          {canEditSettings && <SaveRow reason={reason} setReason={setReason} onSave={saveCountryPolicy} busy={busy} />}
        </Panel>

        <Panel title={t('Age rule')} subtitle={t('Applied at the intake start date. A younger or older applicant needs a recorded exception.')}>
          <div className="form-grid">
            <Field label={t('Minimum age')}><Input type="number" value={draft.eligibility.minAge} onChange={(e) => setDraft({ ...draft, eligibility: { ...draft.eligibility, minAge: e.target.value } })} /></Field>
            <Field label={t('Maximum age')}><Input type="number" value={draft.eligibility.maxAge} onChange={(e) => setDraft({ ...draft, eligibility: { ...draft.eligibility, maxAge: e.target.value } })} /></Field>
          </div>
          <p className="muted" style={{ fontSize: 12 }}>{t('Exception requires')}: {(config.settings.eligibility?.minorException?.requires || []).map((item) => t(item)).join(', ')}.</p>
          {config.settings.eligibility?.note && <p className="muted" style={{ fontSize: 12 }}>{t(config.settings.eligibility.note)}</p>}
          {canEditSettings && <SaveRow reason={reason} setReason={setReason} busy={busy} onSave={() => putSetting('eligibility', { ...(config.settings.eligibility || {}), minAge: Number(draft.eligibility.minAge), maxAge: Number(draft.eligibility.maxAge) })} />}
        </Panel>

        <Panel title={t('Fees and scholarships')} subtitle={t('Amounts are frozen into each payment request when it is sent, so later changes do not alter issued obligations.')}>
          <div className="form-grid">
            <Field label={t('Application fee (CNY)')}><Input type="number" value={draft.fees.applicationFee} onChange={(e) => setDraft({ ...draft, fees: { ...draft.fees, applicationFee: e.target.value } })} /></Field>
            <Field label={t('Insurance (CNY)')}><Input type="number" value={draft.fees.insurance} onChange={(e) => setDraft({ ...draft, fees: { ...draft.fees, insurance: e.target.value } })} /></Field>
            <Field label={t('First payment (years)')}><Input type="number" step="0.5" value={draft.fees.firstPaymentYears} onChange={(e) => setDraft({ ...draft, fees: { ...draft.fees, firstPaymentYears: e.target.value } })} /></Field>
          </div>
          <Field label={t('Tuition by major code (tuition / scholarship / payable / period)')}><TextArea rows={10} value={draft.fees.tuitionJson} onChange={(e) => setDraft({ ...draft, fees: { ...draft.fees, tuitionJson: e.target.value } })} style={{ fontFamily: 'monospace', fontSize: 12 }} /></Field>
          <Field label={t('Accommodation rates (CNY per person per year)')}><TextArea rows={8} value={draft.fees.accommodationJson} onChange={(e) => setDraft({ ...draft, fees: { ...draft.fees, accommodationJson: e.target.value } })} style={{ fontFamily: 'monospace', fontSize: 12 }} /></Field>
          {config.settings.fees?.applicationFee?.note && <p className="muted" style={{ fontSize: 12 }}>{t(config.settings.fees.applicationFee.note)}</p>}
          {config.settings.fees?.undergraduate?.note && <p className="muted" style={{ fontSize: 12 }}>{t(config.settings.fees.undergraduate.note)}</p>}
          {canEditSettings && <SaveRow reason={reason} setReason={setReason} onSave={saveFees} busy={busy} label={t('Save fees')} />}
        </Panel>

        <Panel title={t('Templates')} subtitle={t('Official institution templates. Only published templates are visible to agencies.')}>
          {!templates.length && <Empty title={t('No templates yet')} icon="inbox"><p className="muted">{t('Upload only the real institution templates. The system does not create fictitious forms.')}</p></Empty>}
          {templates.map((template) => (
            <div key={template.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '6px 0', flexWrap: 'wrap', fontSize: 13 }}>
              <strong>{templateTitle(template, locale)}</strong><span className="muted">{t(template.category)} · v{template.version}</span>
              <Badge tone={template.published ? 'lime' : 'neutral'}>{template.published ? t('Published') : t('Draft')}</Badge>
              <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                <Button size="sm" variant="ghost" onClick={() => run(() => api.patch(`/templates/${template.id}`, { published: !template.published }), template.published ? 'Template unpublished' : 'Template published')}>{template.published ? t('Unpublish') : t('Publish')}</Button>
                <Button size="sm" variant="ghost" onClick={async () => { try { const response = await fetch(`/api/templates/${template.id}/file`, { headers: { authorization: `Bearer ${localStorage.getItem('sycuagent:token')}` } }); const blob = await response.blob(); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = template.filename; a.click(); setTimeout(() => URL.revokeObjectURL(url), 5000) } catch { showToast(t('Download failed.'), 'bad') } }}>{t('Download')}</Button>
              </span>
            </div>
          ))}
          {canEdit && (
            <div style={{ marginTop: 12, display: 'grid', gap: 8 }}>
              <Field label={t('Title')}><Input value={templateForm.titleEn} onChange={(e) => setTemplateForm({ ...templateForm, titleEn: e.target.value })} /></Field>
              <div className="form-grid">
                <Field label={t('Chinese title')}><Input value={templateForm.titleZh} onChange={(e) => setTemplateForm({ ...templateForm, titleZh: e.target.value })} /></Field>
                <Field label={t('Category')}>
                  <Select value={templateForm.category} onChange={(e) => setTemplateForm({ ...templateForm, category: e.target.value })}>
                    {TEMPLATE_CATEGORIES.map((category) => <option key={category} value={category}>{t(category)}</option>)}
                  </Select>
                </Field>
              </div>
              <Field label={t('File (PDF, image, DOCX or XLSX)')}><Input type="file" accept=".pdf,.png,.jpg,.jpeg,.docx,.xlsx" onChange={(e) => setTemplateForm({ ...templateForm, file: e.target.files?.[0] || null })} /></Field>
              <div><Button onClick={saveTemplate} disabled={busy || !templateForm.file || !templateForm.titleEn.trim()}>{t('Upload template')}</Button></div>
            </div>
          )}
        </Panel>
      </div>

      {isAdmin && (
        <Panel title={t('Bulk pre-admission notices')} subtitle={t('Select an agency, then upload one PDF notice for each accepted student. Files are matched by application reference, never by student name.')}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <Field label={t('Agency')}><Select value={bulk.agencyId} onChange={(e) => setBulk({ ...bulk, agencyId: e.target.value, apps: [], files: {}, results: null })}><option value="">{t('Select an agency')}</option>{agencies.map((agency) => <option key={agency.id} value={agency.id}>{agency.name}</option>)}</Select></Field>
            <Button variant="ghost" onClick={loadBulk} disabled={busy || !bulk.agencyId}>{t('Load students ready for pre-admission')}</Button>
          </div>
          {bulk.apps.length > 0 && (
            <div style={{ marginTop: 12 }}>
              {bulk.apps.map((app) => (
                <div key={app.id} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '8px 0', borderBottom: '1px solid var(--line, rgba(127,127,127,.15))', flexWrap: 'wrap' }}>
                  <code style={{ fontSize: 12 }}>{app.ref}</code><strong style={{ fontSize: 13 }}>{app.student.fullName}</strong><span className="muted" style={{ fontSize: 12 }}>{app.major}</span>
                  <input type="file" accept=".pdf,.png,.jpg,.jpeg" style={{ marginLeft: 'auto' }} onChange={(e) => setBulk({ ...bulk, files: { ...bulk.files, [app.id]: e.target.files?.[0] || null } })} />
                  {bulk.files[app.id] && <Badge tone="lime">{t('Selected')}</Badge>}
                </div>
              ))}
              <div style={{ display: 'flex', gap: 8, marginTop: 10, alignItems: 'center' }}>
                <Button onClick={publishBulk} disabled={busy || Object.values(bulk.files).filter(Boolean).length === 0}>{t('Publish {count} notice(s)', { count: Object.values(bulk.files).filter(Boolean).length })}</Button>
                <span className="muted" style={{ fontSize: 12 }}>{t('Every uploaded notice is stored as its own record and linked to one student.')}</span>
              </div>
            </div>
          )}
          {bulk.apps.length === 0 && bulk.agencyId && <p className="muted" style={{ fontSize: 13, marginTop: 10 }}>{t('No students from this agency are in Initial acceptance.')}</p>}
          {bulk.results && (
            <div style={{ marginTop: 12 }}>
              <span className="mini-label">{t('Upload report')}</span>
              {bulk.results.map((item, index) => (
                <div key={index} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '4px 0', fontSize: 13 }}>
                  <Badge tone={item.ok ? 'lime' : 'red'}>{item.ok ? t('Published') : t('Failed')}</Badge>
                  <code>{item.ref || '—'}</code><span>{item.ok ? `${item.student || ''} · ${t('valid to {date}', { date: item.expiresOn || '—' })}` : t(item.error)}</span>
                </div>
              ))}
            </div>
          )}
        </Panel>
      )}

      <Panel title={t('Document checklist')} subtitle={t('The brochure checklist in order. Number the file names to match the list.')}>
        {(config.settings.workflow?.registrationChecklist || []).length > 0 && <p className="muted" style={{ fontSize: 12 }}>{t('Registration checklist')}: {config.settings.workflow.registrationChecklist.map((item) => t(item.label)).join(' · ')}</p>}
        <p className="muted" style={{ fontSize: 12 }}>{t('Pre-admission notice validity')}: {config.settings.workflow?.preAdmissionValidityDays || 15} {t('days')}. {t('JW202 stages by major')}: {Object.entries(config.settings.workflow?.jw202StagesByMajor || {}).map(([code, stages]) => `${code} × ${stages}`).join(' · ')}.</p>
      </Panel>
    </div>
  )
}
