import React, { useEffect, useState } from 'react'
import { api } from '../api.js'
import { usePortal } from '../portal.jsx'
import { useI18n } from '../i18n.jsx'
import { Badge, Button, Field, Input, Modal, Panel, Select } from '../ui.jsx'
import { PageHead, Loading, ErrorState, EmptyState, DataTable } from '../components.jsx'
import { dateTime, isStaff } from '../data.js'

export default function Users() {
  const { t } = useI18n()
  const { user, meta, showToast } = usePortal()
  const [users, setUsers] = useState(null)
  const [error, setError] = useState(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [form, setForm] = useState({ name: '', email: '', role: 'MANAGEMENT' })
  const [busy, setBusy] = useState(false)
  const [temp, setTemp] = useState(null)

  const load = () => {
    setError(null)
    api.get('/users').then((data) => setUsers(data.users)).catch(setError)
  }
  useEffect(load, [])

  if (user.role !== 'ADMIN') return <ErrorState error={{ message: t('You do not have permission for this action.') }} />
  if (error) return <ErrorState error={error} onRetry={load} />
  if (!users) return <Loading />

  const create = async () => {
    setBusy(true)
    try {
      const data = await api.post('/users', form)
      setTemp({ email: form.email, password: data.tempPassword })
      setCreateOpen(false)
      setForm({ name: '', email: '', role: 'MANAGEMENT' })
      load()
    } catch (failure) {
      showToast(failure.message, 'warn')
    } finally {
      setBusy(false)
    }
  }

  const resetPassword = async (person) => {
    if (!window.confirm(t('Reset password') + `: ${person.email}?`)) return
    try {
      const data = await api.post(`/users/${person.id}/reset-password`)
      setTemp({ email: person.email, password: data.tempPassword })
      load()
    } catch (failure) {
      showToast(failure.message, 'warn')
    }
  }

  const setStatus = async (person, status) => {
    try {
      await api.patch(`/users/${person.id}`, { status })
      showToast(t('Saved.'))
      load()
    } catch (failure) {
      showToast(failure.message, 'warn')
    }
  }

  const staff = users.filter((person) => person.role !== 'AGENCY')
  const agencyUsers = users.filter((person) => person.role === 'AGENCY')

  return (
    <>
      <PageHead
        eyebrow={t('Administrator')}
        title={t('Accounts')}
        description={t('Institutional and agency accounts. Agency accounts stay scoped to their own organisation.')}
        actions={<Button icon="plus" onClick={() => setCreateOpen(true)}>{t('Create staff account')}</Button>}
      />

      <Panel title={t('Staff')} subtitle={t('Admin and management accounts')}>
        <DataTable
          rows={staff}
          columns={[
            {
              key: 'name',
              label: t('Name'),
              render: (row) => <span className="cell-main"><strong>{row.name}</strong><small>{row.email}</small></span>,
            },
            { key: 'role', label: t('Role'), render: (row) => <Badge tone={row.role === 'ADMIN' ? 'violet' : 'sky'}>{t(row.role === 'ADMIN' ? 'Administrator' : 'Management')}</Badge> },
            {
              key: 'mfa',
              label: t('MFA'),
              render: (row) => <Badge tone={row.mfaEnabled ? 'lime' : 'neutral'}>{row.mfaEnabled ? t('Enabled') : t('Not enabled')}</Badge>,
            },
            { key: 'last', label: t('Last sign-in'), render: (row) => <span className="muted">{row.lastLoginAt ? dateTime(row.lastLoginAt) : '—'}</span> },
            {
              key: 'status',
              label: t('Status'),
              render: (row) => <Badge tone={row.status === 'ACTIVE' ? 'lime' : 'coral'}>{t(row.status === 'ACTIVE' ? 'Active' : 'Disabled')}</Badge>,
            },
            {
              key: 'action',
              label: '',
              render: (row) => (
                <span className="row-gap">
                  <Button variant="ghost" size="sm" icon="key" onClick={() => resetPassword(row)}>{t('Reset password')}</Button>
                  {row.id !== user.id && (
                    <Button variant="ghost" size="sm" icon={row.status === 'ACTIVE' ? 'lock' : 'unlock'}
                      onClick={() => setStatus(row, row.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE')}>
                      {row.status === 'ACTIVE' ? t('Disabled') : t('Reactivate')}
                    </Button>
                  )}
                </span>
              ),
            },
          ]}
        />
      </Panel>

      <Panel className="section-gap" title={t('Agency users')} subtitle={t('Agency users can only see the records of their own agency.')}>
        {agencyUsers.length ? (
          <DataTable
            rows={agencyUsers}
            columns={[
              { key: 'name', label: t('Name'), render: (row) => <span className="cell-main"><strong>{row.name}</strong><small>{row.email}</small></span> },
              { key: 'agency', label: t('Agency'), render: (row) => row.agency?.name || '—' },
              {
                key: 'status',
                label: t('Status'),
                render: (row) => <Badge tone={row.status === 'ACTIVE' ? 'lime' : 'coral'}>{t(row.status === 'ACTIVE' ? 'Active' : 'Disabled')}</Badge>,
              },
              { key: 'last', label: t('Last sign-in'), render: (row) => <span className="muted">{row.lastLoginAt ? dateTime(row.lastLoginAt) : '—'}</span> },
              {
                key: 'action',
                label: '',
                render: (row) => (
                  <Button variant="ghost" size="sm" icon="key" onClick={() => resetPassword(row)}>{t('Reset password')}</Button>
                ),
              },
            ]}
          />
        ) : <EmptyState icon="users" title={t('No records yet.')} />}
      </Panel>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={t('Create staff account')}
        subtitle={t('The account must choose a new password at first sign-in.')}
        size="sm"
        footer={(
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)} disabled={busy}>{t('Cancel')}</Button>
            <Button onClick={create} disabled={busy || !form.email}>{busy ? t('Loading…') : t('Save')}</Button>
          </>
        )}
      >
        <Field label={t('Name')}><Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></Field>
        <Field label={t('Email')} required><Input type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} /></Field>
        <Field label={t('Role')} required>
          <Select value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value })}>
            <option value="MANAGEMENT">{t('Management')}</option>
            <option value="ADMIN">{t('Administrator')}</option>
          </Select>
        </Field>
      </Modal>

      <Modal open={Boolean(temp)} onClose={() => setTemp(null)} title={t('Temporary password')} size="sm"
        footer={<Button onClick={() => setTemp(null)}>{t('Close')}</Button>}>
        <div className="credential-box">
          <span className="mini-label">{t('Email')}</span>
          <code>{temp?.email}</code>
          <span className="mini-label">{t('Temporary password')}</span>
          <code>{temp?.password}</code>
        </div>
      </Modal>
    </>
  )
}
