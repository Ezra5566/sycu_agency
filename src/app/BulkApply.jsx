import React, { useRef, useState } from 'react'
import { api, download, readFileBase64 } from '../api.js'
import { usePortal } from '../portal.jsx'
import { useI18n } from '../i18n.jsx'
import { Badge, Button, Panel } from '../ui.jsx'
import { PageHead, DataTable, Notice } from '../components.jsx'

export default function BulkApply() {
  const { t } = useI18n()
  const { user, go, showToast } = usePortal()
  const input = useRef(null)
  const [file, setFile] = useState(null)
  const [dataBase64, setDataBase64] = useState('')
  const [preview, setPreview] = useState(null)
  const [result, setResult] = useState(null)
  const [submit, setSubmit] = useState('submit')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const downloadSample = async () => {
    try { await download('/applications/bulk/template', 'sycu-bulk-application-template.csv') } catch (failure) { showToast(failure.message, 'bad') }
  }

  const chooseFile = async (chosen) => {
    if (!chosen) return
    setError(''); setResult(null); setPreview(null); setFile(chosen)
    setBusy(true)
    try {
      const base64 = await readFileBase64(chosen)
      setDataBase64(base64)
      const data = await api.post('/applications/bulk/preview', { dataBase64: base64, filename: chosen.name })
      setPreview(data)
    } catch (failure) {
      setError(failure.message)
      setPreview(null)
    } finally {
      setBusy(false)
    }
  }

  const importRows = async () => {
    if (!dataBase64) return
    setBusy(true); setError('')
    try {
      const data = await api.post('/applications/bulk', { dataBase64, filename: file?.name, submit: submit === 'submit' })
      setResult(data)
      setPreview(null)
      showToast(t('{count} student applications created.', { count: data.created }))
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  const reset = () => {
    setFile(null); setDataBase64(''); setPreview(null); setResult(null); setError('')
    if (input.current) input.current.value = ''
  }

  const previewColumns = [
    { key: 'line', label: t('Row'), render: (row) => <span className="num">{row.line}</span> },
    {
      key: 'student', label: t('Student'),
      render: (row) => (
        <span className="cell-main">
          <strong>{row.student.fullName || '—'}</strong>
          <small>{[row.student.passportNo, row.student.nationality, row.student.dob].filter(Boolean).join(' · ') || '—'}</small>
        </span>
      ),
    },
    { key: 'major', label: t('Major'), render: (row) => row.major ? `${row.major.code}` : (row.student.major || '—') },
    { key: 'intake', label: t('Intake'), render: (row) => row.intake ? row.intake.code : '—' },
    { key: 'slots', label: t('Available slots'), render: (row) => row.quota ? `${row.quota.available} / ${row.quota.capacity}` : '—' },
    { key: 'status', label: t('Status'), render: (row) => <Badge tone={row.ready ? 'lime' : 'coral'}>{row.ready ? t('Ready') : t('Needs a fix')}</Badge> },
    {
      key: 'issues', label: t('Issues'),
      render: (row) => row.issues.length
        ? <ul className="bulk-issues">{row.issues.map((issue) => <li key={issue}>{t(issue)}</li>)}</ul>
        : <span className="muted tiny">{t('None')}</span>,
    },
  ]

  const resultColumns = [
    { key: 'line', label: t('Row'), render: (row) => <span className="num">{row.line}</span> },
    { key: 'name', label: t('Student'), render: (row) => row.name || '—' },
    { key: 'ref', label: t('Reference'), render: (row) => row.ref ? <code className="mono">{row.ref}</code> : '—' },
    {
      key: 'status', label: t('Result'),
      render: (row) => row.ok
        ? <Badge tone={row.draft ? 'amber' : 'lime'}>{row.draft ? t('Draft saved') : t('Submitted')}</Badge>
        : <Badge tone="coral">{t('Not created')}</Badge>,
    },
    {
      key: 'issues', label: t('Notes'),
      render: (row) => row.issues?.length
        ? <ul className="bulk-issues">{row.issues.map((issue) => <li key={issue}>{t(issue)}</li>)}</ul>
        : <span className="muted tiny">{t('None')}</span>,
    },
  ]

  return (
    <>
      <PageHead
        eyebrow={user.agency?.name}
        title={t('Bulk applications')}
        description={t('Upload a CSV or Excel (.xlsx) file with several students. Check the preview, fix the issues, then create and submit the applications.')}
        actions={(
          <>
            <Button variant="ghost" icon="download" onClick={downloadSample}>{t('Download sample CSV')}</Button>
            <Button variant="ghost" icon="arrowLeft" onClick={() => go('applications')}>{t('Back')}</Button>
          </>
        )}
      />

      {error && <div className="form-error" role="alert">{error}</div>}

      <Panel
        title={t('1. Choose the student file')}
        subtitle={t('Use the sample CSV to see the columns and three example students. Column names are matched automatically.')}
      >
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            ref={input}
            type="file"
            className="input"
            accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            aria-label={t('Student file')}
            disabled={busy}
            onChange={(event) => chooseFile(event.target.files?.[0])}
            style={{ maxWidth: 340 }}
          />
          {busy && <span className="muted tiny">{t('Loading…')}</span>}
          {file && !busy && <span className="muted tiny">{file.name}</span>}
        </div>
        <p className="muted tiny" style={{ marginTop: 10 }}>
          {t('Required columns: Full name, Passport number, Passport issuing country, Nationality, Date of birth, Email, Passport expiry date, Major code, Intake code. Dates use YYYY-MM-DD.')}
        </p>
      </Panel>

      {preview && (
        <Panel
          className="section-gap"
          title={t('2. Preview and check')}
          subtitle={t('{ready} of {total} rows are ready. Blocked rows are not created until you fix them.', { ready: preview.ready, total: preview.total })}
          actions={(
            <>
              <select className="input input--select" aria-label={t('Action')} value={submit} onChange={(event) => setSubmit(event.target.value)}>
                <option value="submit">{t('Create and submit')}</option>
                <option value="draft">{t('Create drafts only')}</option>
              </select>
              <Button icon="upload" onClick={importRows} disabled={busy || preview.ready === 0}>
                {busy ? t('Loading…') : t('Create {count} applications', { count: preview.ready })}
              </Button>
              <Button variant="ghost" onClick={reset} disabled={busy}>{t('Clear')}</Button>
            </>
          )}
        >
          <div className="summary-strip">
            <span><small>{t('Total rows')}</small><strong>{preview.total}</strong></span>
            <span><small>{t('Ready')}</small><strong>{preview.ready}</strong></span>
            <span><small>{t('Needs a fix')}</small><strong>{preview.blocked}</strong></span>
            <span><small>{t('Action')}</small><strong>{submit === 'submit' ? t('Create and submit') : t('Create drafts only')}</strong></span>
          </div>
          {preview.blocked > 0 && (
            <Notice tone="warn">
              <p>{t('Some rows have issues, such as a missing field, a closed intake or no country slot. Fix the file and upload it again to include them.')}</p>
            </Notice>
          )}
          <DataTable columns={previewColumns} rows={preview.rows} empty={<p className="muted">{t('No rows found in this file.')}</p>} />
        </Panel>
      )}

      {result && (
        <Panel
          className="section-gap"
          title={t('3. Result')}
          subtitle={t('{created} of {total} student applications were created.', { created: result.created, total: result.total })}
          actions={(
            <>
              <Button onClick={() => go('applications')}>{t('Open applications')}</Button>
              <Button variant="ghost" onClick={reset}>{t('Upload another file')}</Button>
            </>
          )}
        >
          <DataTable columns={resultColumns} rows={result.results} empty={<p className="muted">{t('No rows found in this file.')}</p>} />
        </Panel>
      )}
    </>
  )
}
