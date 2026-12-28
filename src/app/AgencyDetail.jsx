import React, { useEffect, useState } from 'react'
import { api } from '../api.js'
import { usePortal } from '../portal.jsx'
import { useI18n } from '../i18n.jsx'
import { Badge, Button, Field, Input, Modal, Panel } from '../ui.jsx'
import { PageHead, Loading, ErrorState, EmptyState, DataTable, StatusPill, DetailRow } from '../components.jsx'
import { longDate, number, isStaff, pickZh } from '../data.js'

const emptyUser = { name: '', email: '', phone: '' }

export default function AgencyDetail({ id, own = false }) {
  const { t, locale } = useI18n()
  const { user, go, showToast, meta } = usePortal()
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [editOpen, setEditOpen] = useState(false)
  const [form, setForm] = useState(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [userOpen, setUserOpen] = useState(false)
  const [newUser, setNewUser] = useState(emptyUser)
  const [credential, setCredential] = useState(null)
  const staff = isStaff(user)

  const load = () => {
    setError(null)
    api.get(`/agencies/${id}`)
      .then((result) => { setData(result); setForm(result.agency) })
      .catch(setError)
  }
  useEffect(load, [id])

  if (error) return <ErrorState error={error} onRetry={load} />
  if (!data) return <Loading />

  const agency = data.agency
  const set = (field) => (event) => setForm((current) => ({ ...current, [field]: event.target.value }))

  const save = async () => {
    setBusy(true)
    try {
      await api.patch(`/agencies/${agency.id}`, {
        name: form.name, legalName: form.legalName, country: form.country, city: form.city, address: form.address,
        phone: form.phone, website: form.website, licence: form.licence, contactName: form.contactName,
        contactEmail: form.contactEmail, contactPhone: form.contactPhone,
        contractStart: form.contractStart, contractEnd: form.contractEnd, reason,
      })
      showToast(t('Saved.'))
      setEditOpen(false)
      setReason('')
      load()
    } catch (failure) {
      showToast(failure.message, 'warn')
    } finally {
      setBusy(false)
    }
  }

  const setStatus = async (status) => {
    const text = window.prompt(t('Reason'))
    if (!text?.trim()) return
    try {
      await api.post(`/agencies/${agency.id}/status`, { status, reason: text })
      showToast(t('Agency updated.'))
      load()
    } catch (failure) {
      showToast(failure.message, 'warn')
    }
  }

  const createUser = async () => {
    setBusy(true)
    try {
      const result = await api.post(`/agencies/${agency.id}/users`, newUser)
      setCredential({ email: newUser.email, tempPassword: result.tempPassword })
      setNewUser(emptyUser)
      setUserOpen(false)
      load()
    } catch (failure) {
      showToast(failure.message, 'warn')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHead
        eyebrow={agency.ref}
        title={agency.name}
        description={`${agency.country}${agency.city ? ` · ${agency.city}` : ''} · ${agency.contactEmail || ''}`}
        actions={(
          <>
            {!own && <Button variant="ghost" icon="arrowLeft" onClick={() => go(staff ? 'agencies' : 'overview')}>{t('Back')}</Button>}
            {staff && <Button variant="soft" icon="edit" onClick={() => setEditOpen(true)}>{t('Edit')}</Button>}
            {staff && (
              <Button
                variant={agency.status === 'SUSPENDED' ? 'soft' : 'danger'}
                icon={agency.status === 'SUSPENDED' ? 'unlock' : 'lock'}
                onClick={() => setStatus(agency.status === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED')}
              >
                {agency.status === 'SUSPENDED' ? t('Reactivate') : t('Suspend agency')}
              </Button>
            )}
          </>
        )}
        meta={(
          <>
            <Badge tone={agency.status === 'ACTIVE' ? 'lime' : agency.status === 'SUSPENDED' ? 'coral' : 'amber'}>
              {t(agency.status === 'ACTIVE' ? 'Active' : agency.status === 'SUSPENDED' ? 'Suspended' : 'Expired')}
            </Badge>
            {agency.daysToExpiry !== null && agency.daysToExpiry <= 60 && agency.daysToExpiry >= 0 && (
              <Badge tone="amber">{t('Expiring soon')} · {agency.daysToExpiry} {t('days')}</Badge>
            )}
            {agency.suspensionReason && <Badge tone="coral">{agency.suspensionReason}</Badge>}
          </>
        )}
      />

      <div className="detail-grid">
        <Panel title={t('Contract details')} className="span-5">
          <div className="detail-list">
            <DetailRow label={t('Agency ID')} mono>{agency.ref}</DetailRow>
            <DetailRow label={t('Legal name')}>{agency.legalName}</DetailRow>
            <DetailRow label={t('Country')}>{agency.country}</DetailRow>
            <DetailRow label={t('City')}>{agency.city}</DetailRow>
            <DetailRow label={t('Address')}>{agency.address}</DetailRow>
            <DetailRow label={t('Phone')}>{agency.phone}</DetailRow>
            <DetailRow label={t('Website')}>{agency.website}</DetailRow>
            <DetailRow label={t('Licence')}>{agency.licence}</DetailRow>
            <DetailRow label={t('Contract start')}>{longDate(agency.contractStart)}</DetailRow>
            <DetailRow label={t('Contract end')}>{longDate(agency.contractEnd)}</DetailRow>
            <DetailRow label={t('Days to expiry')}>{agency.daysToExpiry ?? '—'}</DetailRow>
          </div>
        </Panel>

        <Panel title={t('Contact person')} className="span-3">
          <div className="detail-list">
            <DetailRow label={t('Name')}>{agency.contactName}</DetailRow>
            <DetailRow label={t('Contact email')}>{agency.contactEmail}</DetailRow>
            <DetailRow label={t('Contact phone')}>{agency.contactPhone}</DetailRow>
          </div>
          {staff && (
            <>
              <div className="divider" />
              <Button variant="soft" size="sm" icon="plus" onClick={() => setUserOpen(true)} disabled={user.role !== 'ADMIN'}>
                {t('Add user')}
              </Button>
            </>
          )}
        </Panel>

        <Panel title={t('Institution information')} className="span-4">
          <div className="detail-list">
            <DetailRow label={t('Institution')}>{meta?.institution?.nameEn}</DetailRow>
            <DetailRow label={t('Admissions email')}>{meta?.institution?.admissionsEmail}</DetailRow>
            <DetailRow label={t('Admissions phone')}>{meta?.institution?.admissionsPhone}</DetailRow>
            <DetailRow label={t('Website')}>{meta?.institution?.website}</DetailRow>
          </div>
        </Panel>

        <Panel title={t('Users')} className="span-5">
          {data.users.length ? (
            <div className="stack-list">
              {data.users.map((person) => (
                <div key={person.id} className="list-row">
                  <span className="list-row__main">
                    <strong>{person.name}</strong>
                    <small>{person.email}</small>
                  </span>
                  <Badge tone={person.status === 'ACTIVE' ? 'lime' : 'coral'}>{t(person.status === 'ACTIVE' ? 'Active' : 'Disabled')}</Badge>
                  {person.mustChangePassword && <Badge tone="amber">{t('Provisional')}</Badge>}
                </div>
              ))}
            </div>
          ) : <EmptyState icon="users" title={t('No records yet.')} />}
        </Panel>

        <Panel title={t('Applications')} className="span-7" subtitle={`${number(data.applications.length)}`}>
          {data.applications.length ? (
            <DataTable
              rows={data.applications}
              onRowClick={(row) => go('applications', row.id)}
              columns={[
                {
                  key: 'student',
                  label: t('Student'),
                  render: (row) => (
                    <span className="cell-main"><strong>{row.student.fullName}</strong><small className="mono">{row.ref}</small></span>
                  ),
                },
                { key: 'major', label: t('Major'), render: (row) => `${pickZh(locale, row.majorZh, row.major)} · ${pickZh(locale, row.intakeLabelZh, row.intakeLabel)}` },
                { key: 'status', label: t('Status'), render: (row) => <StatusPill status={row.status} short /> },
                { key: 'updated', label: t('Updated'), render: (row) => <span className="muted">{longDate(row.updatedAt)}</span> },
              ]}
            />
          ) : <EmptyState icon="layers" title={t('No records yet.')} />}
        </Panel>
      </div>

      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title={t('Edit')}
        subtitle={agency.name}
        size="lg"
        footer={(
          <>
            <Button variant="ghost" onClick={() => setEditOpen(false)} disabled={busy}>{t('Cancel')}</Button>
            <Button onClick={save} disabled={busy || !reason.trim()}>{busy ? t('Loading…') : t('Save')}</Button>
          </>
        )}
      >
        {form && (
          <div className="form-grid">
            <Field label={t('Agency name')}><Input value={form.name} onChange={set('name')} /></Field>
            <Field label={t('Legal name')}><Input value={form.legalName || ''} onChange={set('legalName')} /></Field>
            <Field label={t('Contact person')}><Input value={form.contactName || ''} onChange={set('contactName')} /></Field>
            <Field label={t('Contact email')}><Input type="email" value={form.contactEmail || ''} onChange={set('contactEmail')} /></Field>
            <Field label={t('Contract start')}><Input type="date" value={form.contractStart || ''} onChange={set('contractStart')} /></Field>
            <Field label={t('Contract end')}><Input type="date" value={form.contractEnd || ''} onChange={set('contractEnd')} /></Field>
            <Field label={t('Reason for amendment')} required className="span-2">
              <Input value={reason} onChange={(event) => setReason(event.target.value)} />
            </Field>
          </div>
        )}
      </Modal>

      <Modal
        open={userOpen}
        onClose={() => setUserOpen(false)}
        title={t('Add user')}
        size="sm"
        footer={(
          <>
            <Button variant="ghost" onClick={() => setUserOpen(false)} disabled={busy}>{t('Cancel')}</Button>
            <Button onClick={createUser} disabled={busy || !newUser.email}>{busy ? t('Loading…') : t('Save')}</Button>
          </>
        )}
      >
        <Field label={t('Name')}><Input value={newUser.name} onChange={(event) => setNewUser({ ...newUser, name: event.target.value })} /></Field>
        <Field label={t('Email')} required><Input type="email" value={newUser.email} onChange={(event) => setNewUser({ ...newUser, email: event.target.value })} /></Field>
        <Field label={t('Phone')}><Input value={newUser.phone} onChange={(event) => setNewUser({ ...newUser, phone: event.target.value })} /></Field>
      </Modal>

      <Modal open={Boolean(credential)} onClose={() => setCredential(null)} title={t('Temporary password')} size="sm"
        footer={<Button onClick={() => setCredential(null)}>{t('Close')}</Button>}>
        <div className="credential-box">
          <span className="mini-label">{t('Email')}</span>
          <code>{credential?.email}</code>
          <span className="mini-label">{t('Temporary password')}</span>
          <code>{credential?.tempPassword}</code>
        </div>
      </Modal>
    </>
  )
}
