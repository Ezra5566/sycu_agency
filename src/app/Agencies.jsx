import React, { useEffect, useState } from 'react'
import { api } from '../api.js'
import { usePortal } from '../portal.jsx'
import { useI18n } from '../i18n.jsx'
import { Badge, Button, Field, Input, Modal, Panel, SearchBox, Select } from '../ui.jsx'
import { PageHead, Loading, ErrorState, EmptyState, DataTable } from '../components.jsx'
import { longDate, number, isStaff } from '../data.js'

const emptyAgency = {
  name: '', legalName: '', country: '', city: '', address: '', phone: '', website: '', licence: '',
  contactName: '', contactEmail: '', contactPhone: '', contractStart: '', contractEnd: '',
  adminUser: { name: '', email: '' },
}

export default function Agencies() {
  const { t } = useI18n()
  const { user, go, showToast } = usePortal()
  const [agencies, setAgencies] = useState(null)
  const [error, setError] = useState(null)
  const [search, setSearch] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [form, setForm] = useState(emptyAgency)
  const [busy, setBusy] = useState(false)
  const [account, setAccount] = useState(null)
  const staff = isStaff(user)

  const load = () => {
    setError(null)
    api.get('/agencies').then((data) => setAgencies(data.agencies)).catch(setError)
  }
  useEffect(load, [])

  if (error) return <ErrorState error={error} onRetry={load} />
  if (!agencies) return <Loading />

  const rows = agencies.filter((agency) => {
    if (!search.trim()) return true
    const term = search.toLowerCase()
    return `${agency.name} ${agency.ref} ${agency.country} ${agency.contactName}`.toLowerCase().includes(term)
  })

  const set = (field) => (event) => setForm((current) => ({ ...current, [field]: event.target.value }))
  const setAdmin = (field) => (event) => setForm((current) => ({ ...current, adminUser: { ...current.adminUser, [field]: event.target.value } }))

  const create = async () => {
    setBusy(true)
    try {
      const data = await api.post('/agencies', form)
      setCreateOpen(false)
      setForm(emptyAgency)
      setAccount(data.account)
      showToast(t('Agency created.'))
      load()
    } catch (failure) {
      showToast(failure.message, 'warn')
    } finally {
      setBusy(false)
    }
  }

  const setStatus = async (agency, status) => {
    const reason = window.prompt(t('Reason'))
    if (!reason?.trim()) return
    try {
      await api.post(`/agencies/${agency.id}/status`, { status, reason })
      showToast(t('Agency updated.'))
      load()
    } catch (failure) {
      showToast(failure.message, 'warn')
    }
  }

  return (
    <>
      <PageHead
        eyebrow={t('Admissions office')}
        title={t('Agencies')}
        description={t('Oversight of agency contracts, accounts and student applications.')}
        actions={user.role === 'ADMIN' && <Button icon="plus" onClick={() => setCreateOpen(true)}>{t('Create agency')}</Button>}
      />

      <Panel>
        <div className="toolbar">
          <SearchBox value={search} onChange={setSearch} placeholder={t('Search agencies')} className="search--grow" />
        </div>
        {rows.length ? (
          <DataTable
            rows={rows}
            onRowClick={(row) => go('agencies', row.id)}
            columns={[
              {
                key: 'name',
                label: t('Agency'),
                render: (row) => (
                  <span className="cell-main">
                    <strong>{row.name}</strong>
                    <small className="mono">{row.ref} · {row.country}</small>
                  </span>
                ),
              },
              { key: 'contact', label: t('Contact person'), render: (row) => (
                <span className="cell-main"><strong>{row.contactName || '—'}</strong><small>{row.contactEmail}</small></span>
              ) },
              {
                key: 'contract',
                label: t('Contract'),
                render: (row) => {
                  const days = row.daysToExpiry
                  const tone = row.status !== 'ACTIVE' ? 'coral' : days !== null && days < 0 ? 'coral' : days !== null && days <= 60 ? 'amber' : 'lime'
                  return (
                    <span className="cell-main">
                      <Badge tone={tone}>{t(row.status === 'ACTIVE' ? 'Active' : row.status === 'SUSPENDED' ? 'Suspended' : 'Expired')}</Badge>
                      <small>{longDate(row.contractEnd)}</small>
                    </span>
                  )
                },
              },
              { key: 'applications', label: t('Applications'), render: (row) => <span className="num">{number(row.applications)}</span> },
              { key: 'users', label: t('Users'), render: (row) => <span className="num">{row.users}</span> },
              {
                key: 'action',
                label: '',
                render: (row) => staff && (
                  <Button
                    variant={row.status === 'SUSPENDED' ? 'soft' : 'ghost'}
                    size="sm"
                    onClick={() => setStatus(row, row.status === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED')}
                  >
                    {row.status === 'SUSPENDED' ? t('Reactivate') : t('Suspend')}
                  </Button>
                ),
              },
            ]}
          />
        ) : <EmptyState icon="building" title={t('No records yet.')} />}
      </Panel>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={t('Create agency')}
        subtitle={t('The agency account must choose a new password at first sign-in.')}
        size="lg"
        footer={(
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)} disabled={busy}>{t('Cancel')}</Button>
            <Button onClick={create} disabled={busy || !form.name || !form.country || !form.contactEmail}>{busy ? t('Loading…') : t('Save')}</Button>
          </>
        )}
      >
        <div className="form-grid">
          <Field label={t('Agency name')} required><Input value={form.name} onChange={set('name')} /></Field>
          <Field label={t('Legal name')}><Input value={form.legalName} onChange={set('legalName')} /></Field>
          <Field label={t('Country')} required><Input value={form.country} onChange={set('country')} /></Field>
          <Field label={t('City')}><Input value={form.city} onChange={set('city')} /></Field>
          <Field label={t('Address')} className="span-2"><Input value={form.address} onChange={set('address')} /></Field>
          <Field label={t('Phone')}><Input value={form.phone} onChange={set('phone')} /></Field>
          <Field label={t('Website')}><Input value={form.website} onChange={set('website')} /></Field>
          <Field label={t('Licence')}><Input value={form.licence} onChange={set('licence')} /></Field>
          <Field label={t('Contact person')}><Input value={form.contactName} onChange={set('contactName')} /></Field>
          <Field label={t('Contact email')} required><Input type="email" value={form.contactEmail} onChange={set('contactEmail')} /></Field>
          <Field label={t('Contact phone')}><Input value={form.contactPhone} onChange={set('contactPhone')} /></Field>
          <Field label={t('Contract start')}><Input type="date" value={form.contractStart} onChange={set('contractStart')} /></Field>
          <Field label={t('Contract end')}><Input type="date" value={form.contractEnd} onChange={set('contractEnd')} /></Field>
          <span className="form-section span-2">{t('Agency user')}</span>
          <Field label={t('Name')}><Input value={form.adminUser.name} onChange={setAdmin('name')} /></Field>
          <Field label={t('Email')}><Input type="email" value={form.adminUser.email} onChange={setAdmin('email')} /></Field>
        </div>
      </Modal>

      <Modal
        open={Boolean(account)}
        onClose={() => setAccount(null)}
        title={t('Temporary password')}
        subtitle={t('This password is shown once. Give it to the agency.' )}
        size="sm"
        footer={<Button onClick={() => setAccount(null)}>{t('Close')}</Button>}
      >
        <div className="credential-box">
          <span className="mini-label">{t('Email')}</span>
          <code>{account?.email}</code>
          <span className="mini-label">{t('Temporary password')}</span>
          <code>{account?.tempPassword}</code>
        </div>
      </Modal>
    </>
  )
}
