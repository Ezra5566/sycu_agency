import React, { useEffect, useState } from 'react'
import { api } from '../api.js'
import { usePortal } from '../portal.jsx'
import { useI18n } from '../i18n.jsx'
import { Badge, Button, Field, Input, Panel, Select, TextArea } from '../ui.jsx'
import { PageHead, Loading, ErrorState, Notice } from '../components.jsx'

export default function Settings() {
  const { t } = useI18n()
  const { user, showToast } = usePortal()
  const { meta } = usePortal()
  const [values, setValues] = useState(null)
  const [error, setError] = useState(null)
  const [reason, setReason] = useState('')
  const [busyKey, setBusyKey] = useState('')

  const load = () => {
    setError(null)
    api.get('/settings').then((data) => setValues(data.settings)).catch(setError)
  }
  useEffect(load, [])

  if (user.role !== 'ADMIN') return <ErrorState error={{ message: t('You do not have permission for this action.') }} />
  if (error) return <ErrorState error={error} onRetry={load} />
  if (!values) return <Loading />

  const update = (key) => (patch) => setValues((current) => ({ ...current, [key]: { ...current[key], ...patch } }))
  const save = async (key) => {
    if (!reason.trim()) { showToast(t('Add a reason for the change.'), 'warn'); return }
    setBusyKey(key)
    try {
      await api.put(`/settings/${key}`, { value: values[key], reason })
      showToast(t('Configuration saved.'))
      setReason('')
      load()
    } catch (failure) {
      showToast(failure.message, 'warn')
    } finally {
      setBusyKey('')
    }
  }

  const saveButton = (key) => (
    <Button size="sm" icon="check" onClick={() => save(key)} disabled={busyKey === key}>
      {busyKey === key ? t('Loading…') : t('Save')}
    </Button>
  )

  const institution = values.institution || {}
  const eligibility = values.eligibility || {}
  const payments = values.payments || {}
  const scholarship = values.scholarship || {}
  const documents = values.documents || {}
  const mapping = values.exportMapping || {}

  return (
    <>
      <PageHead
        eyebrow={t('Administrator')}
        title={t('Settings')}
        description={t('Institution-managed fees, eligibility, document policy and export mapping. Every change is audited.')}
      />

      <Notice tone="info">
        {t('Add a reason for the change.')} <strong>{t('Required')}</strong>
      </Notice>
      <div className="settings-reason">
        <Field label={t('Reason for amendment')} required>
          <Input value={reason} onChange={(event) => setReason(event.target.value)} placeholder={t('Add a reason for the change.')} />
        </Field>
      </div>

      <div className="settings-grid">
        <Panel title={t('Institution')} actions={saveButton('institution')}>
          <div className="form-grid">
            <Field label={t('English name')}><Input value={institution.nameEn || ''} onChange={(event) => update('institution')({ nameEn: event.target.value })} /></Field>
            <Field label={t('Chinese name')}><Input value={institution.nameZh || ''} onChange={(event) => update('institution')({ nameZh: event.target.value })} /></Field>
            <Field label={t('Admissions email')}><Input value={institution.admissionsEmail || ''} onChange={(event) => update('institution')({ admissionsEmail: event.target.value })} /></Field>
            <Field label={t('Admissions phone')}><Input value={institution.admissionsPhone || ''} onChange={(event) => update('institution')({ admissionsPhone: event.target.value })} /></Field>
            <Field label={t('Website')} className="span-2"><Input value={institution.website || ''} onChange={(event) => update('institution')({ website: event.target.value })} /></Field>
          </div>
        </Panel>

        <Panel title={t('Age rule')} actions={saveButton('eligibility')}>
          <div className="form-grid">
            <Field label={t('Maximum age')}><Input type="number" min="15" max="60" value={eligibility.maxAge ?? 30} onChange={(event) => update('eligibility')({ maxAge: Number(event.target.value) })} /></Field>
            <Field label={t('Age reference')}>
              <Select value={eligibility.ageReference || 'intake_start'} onChange={(event) => update('eligibility')({ ageReference: event.target.value })}>
                <option value="intake_start">{t('At intake start')}</option>
                <option value="today">{t('Today')}</option>
              </Select>
            </Field>
            <Field label={t('Restricted countries')} hint={t('Separate with commas.')} className="span-2">
              <Input
                value={(eligibility.restrictedCountries || []).join(', ')}
                onChange={(event) => update('eligibility')({ restrictedCountries: event.target.value.split(',').map((item) => item.trim()).filter(Boolean) })}
              />
            </Field>
          </div>
        </Panel>

        <Panel title={t('Payment details')} actions={saveButton('payments')}>
          <div className="form-grid">
            <Field label={t('Bank')}><Input value={payments.bankName || ''} onChange={(event) => update('payments')({ bankName: event.target.value })} /></Field>
            <Field label={t('Account name')}><Input value={payments.accountName || ''} onChange={(event) => update('payments')({ accountName: event.target.value })} /></Field>
            <Field label={t('Account number')}><Input value={payments.accountNumber || ''} onChange={(event) => update('payments')({ accountNumber: event.target.value })} /></Field>
            <Field label="SWIFT"><Input value={payments.swift || ''} onChange={(event) => update('payments')({ swift: event.target.value })} /></Field>
            <Field label={t('Payment instructions')} className="span-2">
              <TextArea rows={3} value={payments.note || ''} onChange={(event) => update('payments')({ note: event.target.value })} />
            </Field>
          </div>
        </Panel>

        <Panel title={t('Scholarship policy')} actions={saveButton('scholarship')}>
          <Field label={t('Scholarship policy')}>
            <TextArea rows={3} value={scholarship.policy || ''} onChange={(event) => update('scholarship')({ policy: event.target.value })} />
          </Field>
          <Field label={t('Contract end')}>
            <Input value={scholarship.deadline || ''} onChange={(event) => update('scholarship')({ deadline: event.target.value })} />
          </Field>
        </Panel>

        <Panel title={t('Documents')} actions={saveButton('documents')}>
          <Field label={t('Maximum file size is 10 MB.')}>
            <Input type="number" min="1" max="20"
              value={Math.round((documents.maxBytes || 10485760) / 1024 / 1024)}
              onChange={(event) => update('documents')({ maxBytes: Number(event.target.value) * 1024 * 1024 })} />
          </Field>
          <Field label={t('Malware scan required')} hint={t('When enabled, uploads stay quarantined until a clean scan.')}>
            <Select value={documents.requireScan === false ? 'no' : 'yes'} onChange={(event) => update('documents')({ requireScan: event.target.value === 'yes' })}>
              <option value="yes">{t('Required')}</option>
              <option value="no">{t('Optional')}</option>
            </Select>
          </Field>
          <p className="muted tiny">{t('File must be PDF, JPEG or PNG.')}</p>
        </Panel>

        <Panel title={t('Export students to SYCUMAIN')} actions={saveButton('exportMapping')}>
          <div className="form-grid">
            <Field label={t('Mapping version')}><Input value={mapping.version || ''} onChange={(event) => update('exportMapping')({ version: event.target.value })} /></Field>
          </div>
          <Field label={t('Note')}>
            <TextArea rows={3} value={mapping.note || ''} onChange={(event) => update('exportMapping')({ note: event.target.value })} />
          </Field>
          <div className="column-list">
            {(mapping.columns || []).map((column) => (
              <Badge key={column.key} tone="neutral">{column.header}</Badge>
            ))}
          </div>
          <p className="muted tiny">{t('Mapping version')}: {mapping.version}</p>
        </Panel>
      </div>

      <Panel className="section-gap" title={t('Institution information')} subtitle={meta?.institution?.website}>
        <p className="muted tiny">{meta?.institution?.addressEn}</p>
      </Panel>
    </>
  )
}
