import React, { useCallback, useEffect, useState } from 'react'
import { api } from '../api.js'
import { usePortal } from '../portal.jsx'
import { useI18n } from '../i18n.jsx'
import { Badge, Button, Field, Modal, Panel, TextArea } from '../ui.jsx'
import { PageHead, Tabs, DataTable, Loading, ErrorState, DetailRow } from '../components.jsx'
import { longDate, pickZh } from '../data.js'

const TONE = { PENDING: 'amber', ACCEPTED: 'lime', DECLINED: 'red' }

export default function StudentRequests() {
  const { t, locale } = useI18n()
  const { go, showToast } = usePortal()
  const [status, setStatus] = useState('PENDING')
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [view, setView] = useState(null)
  const [acceptFor, setAcceptFor] = useState(null)
  const [acceptNote, setAcceptNote] = useState('')
  const [declineFor, setDeclineFor] = useState(null)
  const [declineReason, setDeclineReason] = useState('')
  const [credentials, setCredentials] = useState(null)

  const load = useCallback(async () => {
    try {
      const result = await api.get(`/student-requests?status=${status}`)
      setData(result)
      setError(null)
    } catch (failure) {
      setError(failure)
    }
  }, [status])

  useEffect(() => { load() }, [load])

  const run = async (fn) => {
    setBusy(true)
    try { await fn(); await load(); return true } catch (failure) { showToast(failure.message, 'bad'); return false } finally { setBusy(false) }
  }

  const accept = async () => {
    const result = await api.post(`/student-requests/${acceptFor.id}/accept`, { note: acceptNote }).catch((failure) => { showToast(failure.message, 'bad'); return null })
    if (!result) return
    setAcceptFor(null)
    setAcceptNote('')
    setCredentials({ request: result.request, account: result.account })
    showToast(t('Student request accepted'))
    await load()
  }

  const decline = () => run(async () => {
    await api.post(`/student-requests/${declineFor.id}/decline`, { reason: declineReason })
    setDeclineFor(null)
    setDeclineReason('')
    showToast(t('Student request declined'))
  })

  const statusLabel = (value) => t(value === 'PENDING' ? 'Pending' : value === 'ACCEPTED' ? 'Accepted' : 'Declined')
  const counts = data?.counts || { ALL: 0, PENDING: 0, ACCEPTED: 0, DECLINED: 0 }
  const rows = data?.requests || []
  const tabs = [
    { id: 'PENDING', label: t('Pending'), count: counts.PENDING || 0 },
    { id: 'ACCEPTED', label: t('Accepted'), count: counts.ACCEPTED || 0 },
    { id: 'DECLINED', label: t('Declined'), count: counts.DECLINED || 0 },
    { id: 'ALL', label: t('All'), count: counts.ALL || 0 },
  ]

  const columns = [
    { key: 'ref', label: t('Reference'), render: (row) => <code className="mono" style={{ whiteSpace: 'nowrap' }}>{row.ref}</code> },
    {
      key: 'applicant', label: t('Applicant'),
      render: (row) => (
        <div>
          <strong>{row.fullName}</strong>
          <div className="muted tiny">{row.email}</div>
          {row.phone && <div className="muted tiny">{row.phone}</div>}
        </div>
      ),
    },
    { key: 'nationality', label: t('Nationality'), render: (row) => row.nationality || '—' },
    { key: 'age', label: t('Age'), render: (row) => row.age !== null && row.age !== undefined ? `${row.age}` : '—' },
    { key: 'major', label: t('Programme'), render: (row) => pickZh(locale, row.majorZh, row.major) || '—' },
    { key: 'intake', label: t('Intake'), render: (row) => row.intake ? `${row.intake} · ${pickZh(locale, row.intakeLabelZh, row.intakeLabel)}` : '—' },
    { key: 'grade', label: t('Grade'), render: (row) => [row.grade, row.graduationYear].filter(Boolean).join(' · ') || '—' },
    { key: 'status', label: t('Status'), render: (row) => <Badge tone={TONE[row.status] || 'neutral'}>{statusLabel(row.status)}</Badge> },
    {
      key: 'actions', label: t('Actions'),
      render: (row) => row.status === 'PENDING' ? (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'nowrap', alignItems: 'center', minWidth: 140 }}>
          <Button size="sm" onClick={() => { setAcceptFor(row); setAcceptNote('') }} disabled={busy}>{t('Accept')}</Button>
          <Button size="sm" variant="ghost" onClick={() => { setDeclineFor(row); setDeclineReason('') }} disabled={busy}>{t('Decline')}</Button>
        </div>
      ) : <span className="muted tiny">{t('Open to view')}</span>,
    },
  ]

  return (
    <>
      <PageHead
        eyebrow={t('Admissions office')}
        title={t('Student requests')}
        description={t('Students who applied for themselves. Accept a request to create the student account, or decline it with a reason.')}
        actions={<Button variant="ghost" icon="refresh" onClick={load}>{t('Refresh')}</Button>}
      />

      <Panel>
        <Tabs tabs={tabs} value={status} onChange={setStatus} />
        {error ? <ErrorState error={error} onRetry={load} /> : !data ? <Loading /> : (
          <DataTable
            columns={columns}
            rows={rows}
            onRowClick={setView}
            empty={<p className="muted" style={{ padding: '18px 0' }}>{t('No student requests in this list.')}</p>}
          />
        )}
      </Panel>

      <Modal open={Boolean(view)} onClose={() => setView(null)} title={view ? `${view.ref} · ${view.fullName}` : ''} subtitle={view ? statusLabel(view.status) : ''} size="lg"
        footer={<><Button variant="ghost" onClick={() => setView(null)}>{t('Close')}</Button>{view?.status === 'PENDING' && <Button onClick={() => { setAcceptFor(view); setView(null); setAcceptNote('') }}>{t('Accept')}</Button>}</>}>
        {view && (
          <div className="detail-list">
            <DetailRow label={t('Email')}>{view.email}</DetailRow>
            <DetailRow label={t('Phone number')}>{view.phone || '—'}</DetailRow>
            <DetailRow label={t('Nationality')}>{view.nationality || '—'}</DetailRow>
            <DetailRow label={t('Date of birth')}>{view.dob || '—'}</DetailRow>
            <DetailRow label={t('Age')}>{view.age !== null && view.age !== undefined ? `${view.age}` : '—'}</DetailRow>
            <DetailRow label={t('Programme')}>{pickZh(locale, view.majorZh, view.major) || '—'}</DetailRow>
            <DetailRow label={t('Intake')}>{view.intake ? `${view.intake} · ${pickZh(locale, view.intakeLabelZh, view.intakeLabel)}` : '—'}</DetailRow>
            <DetailRow label={t('Highest education')}>{view.highestEducation || '—'}</DetailRow>
            <DetailRow label={t('Graduation year')}>{view.graduationYear || '—'}</DetailRow>
            <DetailRow label={t('Grade or GPA')}>{view.grade || '—'}</DetailRow>
            <DetailRow label={t('English level')}>{view.englishLevel || '—'}</DetailRow>
            <DetailRow label={t('Why Shenyang City University?')}>{view.motivation}</DetailRow>
            <DetailRow label={t('Received')}>{longDate(view.createdAt)}</DetailRow>
            {view.reviewedAt && <DetailRow label={t('Decision date')}>{longDate(view.reviewedAt)}</DetailRow>}
            {view.decisionNote && <DetailRow label={t('Decision note')}>{view.decisionNote}</DetailRow>}
            {view.applicationId && (
              <div style={{ marginTop: 12 }}>
                <Button size="sm" variant="soft" onClick={() => { setView(null); go('applications', view.applicationId) }}>{t('Open application')}</Button>
              </div>
            )}
          </div>
        )}
      </Modal>

      <Modal open={Boolean(acceptFor)} onClose={() => setAcceptFor(null)} title={t('Accept student request')} subtitle={acceptFor ? `${acceptFor.ref} · ${acceptFor.email}` : ''} size="sm"
        footer={<><Button variant="ghost" onClick={() => setAcceptFor(null)} disabled={busy}>{t('Cancel')}</Button><Button onClick={accept} disabled={busy}>{busy ? t('Loading…') : t('Accept and create account')}</Button></>}>
        <div className="inline-note inline-note--info">
          <p>{t('This creates a student account and queues an email with the login and a temporary password. The student must change the password at first sign-in. The admissions office may also call the student.')}</p>
        </div>
        <Field label={t('Note (optional)')}>
          <TextArea rows={3} value={acceptNote} onChange={(event) => setAcceptNote(event.target.value)} />
        </Field>
      </Modal>

      <Modal open={Boolean(declineFor)} onClose={() => setDeclineFor(null)} title={t('Decline student request')} subtitle={declineFor ? `${declineFor.ref} · ${declineFor.email}` : ''} size="sm"
        footer={<><Button variant="ghost" onClick={() => setDeclineFor(null)} disabled={busy}>{t('Cancel')}</Button><Button variant="danger" onClick={decline} disabled={busy || !declineReason.trim()}>{t('Decline request')}</Button></>}>
        <Field label={t('Reason (required)')} required hint={t('The applicant sees this reason in the email.')}>
          <TextArea rows={3} value={declineReason} onChange={(event) => setDeclineReason(event.target.value)} />
        </Field>
      </Modal>

      <Modal open={Boolean(credentials)} onClose={() => setCredentials(null)} title={t('Student account created')} subtitle={credentials ? `${credentials.request.ref} · ${credentials.request.fullName}` : ''} size="sm"
        footer={<Button onClick={() => setCredentials(null)}>{t('Close')}</Button>}>
        {credentials && (
          <>
            <div className="inline-note inline-note--info">
              <p>{t('An email was queued to {email} with these sign-in details.', { email: credentials.account.email })}</p>
            </div>
            <div className="secret-box mono" style={{ display: 'grid', gap: 6, textAlign: 'left' }}>
              <span><strong>{t('Email')}:</strong> {credentials.account.email}</span>
              <span><strong>{t('Temporary password')}:</strong> {credentials.account.tempPassword}</span>
            </div>
            <p className="muted tiny">{t('If the student does not receive the email, the admissions office can call the student and give these details.')}</p>
          </>
        )}
      </Modal>
    </>
  )
}
