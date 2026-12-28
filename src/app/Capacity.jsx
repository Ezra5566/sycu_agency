import React, { useEffect, useState } from 'react'
import { api } from '../api.js'
import { usePortal } from '../portal.jsx'
import { useI18n } from '../i18n.jsx'
import { Badge, Button, Field, Input, Modal, Panel, Progress, Select } from '../ui.jsx'
import { PageHead, Loading, ErrorState, EmptyState, DataTable } from '../components.jsx'
import { cny, number } from '../data.js'

const emptyAdd = { intakeId: '', country: '', capacity: '', reason: '' }

export default function Capacity() {
  const { t, locale } = useI18n()
  const { user, meta, showToast } = usePortal()
  const [quotas, setQuotas] = useState(null)
  const [error, setError] = useState(null)
  const [intakeId, setIntakeId] = useState('')
  const [editing, setEditing] = useState(null)
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState({ capacity: '', reason: '' })
  const [addForm, setAddForm] = useState(emptyAdd)
  const [majors, setMajors] = useState([])
  const [busy, setBusy] = useState(false)

  const load = () => {
    setError(null)
    api.get('/capacity').then((data) => setQuotas(data.quotas)).catch(setError)
    api.get('/majors').then((data) => setMajors(data.majors)).catch(() => {})
  }
  useEffect(load, [])

  if (error) return <ErrorState error={error} onRetry={load} />
  if (!quotas) return <Loading />

  const countryQuotas = quotas.filter((quota) => quota.country && quota.country !== '*')
  const rows = intakeId ? countryQuotas.filter((quota) => quota.intakeId === intakeId) : countryQuotas
  const intakeLabel = (intake) => (locale === 'zh' ? (intake.labelZh || intake.label) : intake.label) || intake.code
  const countryName = (country) => (country === '*' ? t('All countries') : country)

  const save = async () => {
    setBusy(true)
    try {
      await api.patch(`/quotas/${editing.id}`, { capacity: Number(form.capacity), reason: form.reason })
      showToast(t('Saved.'))
      setEditing(null)
      load()
    } catch (failure) {
      showToast(t(failure.message), 'warn')
    } finally {
      setBusy(false)
    }
  }

  const add = async () => {
    setBusy(true)
    try {
      await api.post('/quotas', { ...addForm, country: addForm.country.trim(), capacity: Number(addForm.capacity) })
      showToast(t('Saved.'))
      setAdding(false)
      setAddForm(emptyAdd)
      load()
    } catch (failure) {
      showToast(t(failure.message), 'warn')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHead
        eyebrow={t('Admissions office')}
        title={t('Capacity')}
        description={t('Slot control per intake and country. Capacity is counted only per country. Reserved seats follow pre-admission approval and become consumed at admission approval.')}
        actions={(
          <>
            <Select value={intakeId} onChange={(event) => setIntakeId(event.target.value)} aria-label={t('Intake')}>
              <option value="">{t('All')} · {t('Intake')}</option>
              {(meta?.intakes || []).map((intake) => <option key={intake.id} value={intake.id}>{intake.code} · {intakeLabel(intake)}</option>)}
            </Select>
            <Button icon="plus" onClick={() => { setAddForm({ ...emptyAdd, intakeId: intakeId || '' }); setAdding(true) }}>{t('Add capacity')}</Button>
          </>
        )}
      />

      <Panel title={t('Capacity by country')} subtitle={t('A quota for one country covers every major. Countries without a quota have no slots until you add capacity for them.')}>
        {rows.length ? (
          <DataTable
            rows={rows}
            columns={[
              { key: 'intake', label: t('Intake'), render: (row) => <span className="cell-main"><strong>{row.intake}</strong><small>{intakeLabel(row)}</small></span> },
              { key: 'country', label: t('Country'), render: (row) => row.country === '*' ? <Badge tone="sky">{t('All countries')}</Badge> : <strong>{row.country}</strong> },
              {
                key: 'usage',
                label: t('Capacity'),
                render: (row) => (
                  <span className="capacity-cell">
                    <Progress value={((row.reserved + row.consumed) / Math.max(1, row.capacity)) * 100}
                      tone={row.available <= 0 ? 'coral' : row.available <= 5 ? 'amber' : 'lime'} />
                    <small>{row.reserved + row.consumed} / {row.capacity} · {row.available} {t('Available')}</small>
                  </span>
                ),
              },
              { key: 'reserved', label: t('Reserved'), render: (row) => <span className="num">{row.reserved}</span> },
              { key: 'consumed', label: t('Consumed'), render: (row) => <span className="num">{row.consumed}</span> },
              {
                key: 'status',
                label: t('Status'),
                render: (row) => <Badge tone={row.available <= 0 ? 'coral' : row.available <= 5 ? 'amber' : 'lime'}>{row.available <= 0 ? t('No slot available') : `${row.available} ${t('Available')}`}</Badge>,
              },
              {
                key: 'action',
                label: '',
                render: (row) => (
                  <Button variant="soft" size="sm" icon="sliders" onClick={() => { setEditing(row); setForm({ capacity: String(row.capacity), reason: '' }) }}>
                    {t('Update capacity')}
                  </Button>
                ),
              },
            ]}
          />
        ) : <EmptyState icon="chart" title={t('No records yet.')} />}
      </Panel>

      <Panel className="section-gap" title={t('Majors and tuition')} subtitle={t('Institution-managed')}>
        <DataTable
          rows={majors}
          columns={[
            { key: 'name', label: t('Major'), render: (row) => <span className="cell-main"><strong>{locale === 'zh' ? (row.nameZh || row.name) : row.name}</strong><small className="mono">{row.code}</small></span> },
            { key: 'school', label: t('School'), render: (row) => locale === 'zh' ? (row.schoolZh || row.school) : row.school },
            { key: 'years', label: t('Degree'), render: (row) => `${row.degree} · ${row.years} ${t('years')}` },
            { key: 'tuition', label: t('Tuition'), render: (row) => `${cny(row.tuition)} ${t('per year')}` },
            { key: 'language', label: t('Teaching language'), render: (row) => row.language },
            { key: 'status', label: t('Status'), render: (row) => <Badge tone={row.status === 'ACTIVE' ? 'lime' : 'neutral'}>{t(row.status === 'ACTIVE' ? 'Active' : 'Disabled')}</Badge> },
          ]}
        />
        <p className="muted tiny">{number(majors.length)} {t('majors')} · {t('Institution-managed')}</p>
      </Panel>

      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={t('Update capacity')}
        subtitle={editing ? `${editing.intake} · ${countryName(editing.country)}` : ''}
        size="sm"
        footer={(
          <>
            <Button variant="ghost" onClick={() => setEditing(null)} disabled={busy}>{t('Cancel')}</Button>
            <Button onClick={save} disabled={busy || !form.reason.trim() || form.capacity === ''}>{busy ? t('Loading…') : t('Save')}</Button>
          </>
        )}
      >
        <Field label={t('Capacity')} required>
          <Input type="number" min="0" value={form.capacity} onChange={(event) => setForm({ ...form, capacity: event.target.value })} />
        </Field>
        <Field label={t('Reason')} required>
          <Input value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })} />
        </Field>
        {editing && <p className="muted tiny">{editing.reserved} {t('Reserved')} · {editing.consumed} {t('Consumed')}</p>}
      </Modal>

      <Modal
        open={adding}
        onClose={() => setAdding(false)}
        title={t('Add capacity')}
        size="sm"
        footer={(
          <>
            <Button variant="ghost" onClick={() => setAdding(false)} disabled={busy}>{t('Cancel')}</Button>
            <Button onClick={add} disabled={busy || !addForm.intakeId || !addForm.country.trim() || addForm.country.trim() === '*' || addForm.capacity === '' || !addForm.reason.trim()}>{busy ? t('Loading…') : t('Save')}</Button>
          </>
        )}
      >
        <Field label={t('Intake')} required>
          <Select value={addForm.intakeId} onChange={(event) => setAddForm({ ...addForm, intakeId: event.target.value })}>
            <option value="">{t('Select an intake')}</option>
            {(meta?.intakes || []).map((intake) => <option key={intake.id} value={intake.id}>{intake.code} · {intakeLabel(intake)}</option>)}
          </Select>
        </Field>
        <Field label={t('Country')} required hint={t('Enter one country name. Capacity is only counted per country.')}>
          <Input required value={addForm.country} onChange={(event) => setAddForm({ ...addForm, country: event.target.value })} placeholder={t('For example: Kazakhstan')} />
        </Field>
        <Field label={t('Capacity')} required>
          <Input type="number" min="0" value={addForm.capacity} onChange={(event) => setAddForm({ ...addForm, capacity: event.target.value })} />
        </Field>
        <Field label={t('Reason')} required>
          <Input value={addForm.reason} onChange={(event) => setAddForm({ ...addForm, reason: event.target.value })} />
        </Field>
      </Modal>

      <p className="muted tiny section-gap">{user.role === 'MANAGEMENT' ? t('Management') : t('Administrator')} · {t('Full access')}</p>
    </>
  )
}
