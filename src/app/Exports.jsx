import React, { useEffect, useState } from 'react'
import { api, download } from '../api.js'
import { usePortal } from '../portal.jsx'
import { useI18n } from '../i18n.jsx'
import { Badge, Button, Panel, Select } from '../ui.jsx'
import { PageHead, Loading, ErrorState, EmptyState, DataTable, Notice } from '../components.jsx'
import { dateTime, number, pickZh } from '../data.js'

export default function Exports() {
  const { t, locale } = useI18n()
  const { meta, showToast, user } = usePortal()
  const [intakeId, setIntakeId] = useState('')
  const [preview, setPreview] = useState(null)
  const [exports, setExports] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  const loadHistory = () => {
    api.get('/exports').then((data) => setExports(data.exports)).catch(setError)
  }
  useEffect(() => {
    loadHistory()
    const current = (meta?.intakes || []).find((intake) => intake.status === 'OPEN')
    if (current) setIntakeId(current.id)
  }, [meta])

  const runPreview = async () => {
    if (!intakeId) return
    setBusy(true)
    try {
      const data = await api.post('/exports/preview', { intakeId })
      setPreview(data)
    } catch (failure) {
      showToast(failure.message, 'warn')
    } finally {
      setBusy(false)
    }
  }

  const generate = async () => {
    if (!intakeId) return
    setBusy(true)
    try {
      const data = await api.post('/exports', { intakeId })
      showToast(t('Export generated.'))
      await download(`/exports/${data.export.id}/file`, data.export.filename)
      setPreview(null)
      loadHistory()
    } catch (failure) {
      showToast(failure.message, 'warn')
    } finally {
      setBusy(false)
    }
  }

  if (error) return <ErrorState error={error} onRetry={loadHistory} />
  if (!exports) return <Loading />

  return (
    <>
      <PageHead
        eyebrow={t('Admissions office')}
        title={t('Export students to SYCUMAIN')}
        description={t('Only completed applications are eligible. Passport number is the matching identifier.')}
      />

      <Panel>
        <div className="toolbar">
          <Select value={intakeId} onChange={(event) => { setIntakeId(event.target.value); setPreview(null) }} aria-label={t('Intake')} className="toolbar__select">
            <option value="">{t('Select an intake')}</option>
            {(meta?.intakes || []).map((intake) => <option key={intake.id} value={intake.id}>{intake.code} · {pickZh(locale, intake.labelZh, intake.label)}</option>)}
          </Select>
          <Button variant="soft" icon="eye" onClick={runPreview} disabled={busy || !intakeId}>{t('Export preview')}</Button>
          {preview && preview.total > 0 && preview.problems.length === 0 && (
            <Button icon="download" onClick={generate} disabled={busy}>{t('Generate export')}</Button>
          )}
        </div>

        {preview && (
          <>
            <div className="kpis kpis--compact">
              <StatMini label={t('Students ready')} value={preview.total} tone="lime" />
              <StatMini label={t('Validation problems')} value={preview.problems.length} tone={preview.problems.length ? 'amber' : 'lime'} />
              <StatMini label={t('Duplicate passports')} value={preview.duplicates.length} tone={preview.duplicates.length ? 'coral' : 'lime'} />
              <StatMini label={t('Previously exported')} value={preview.repeated.length} tone={preview.repeated.length ? 'amber' : 'lime'} />
            </div>
            <p className="muted tiny">
              {t('Mapping version')}: {preview.mappingVersion} · {preview.columns.length} {t('columns')} · {t(preview.note)}
            </p>
            {preview.total === 0 && <Notice tone="info">{t('No completed students for this intake.')}</Notice>}
            {preview.problems.length > 0 && (
              <Notice tone="warn">
                <strong>{t('Validation problems')}</strong>
                <ul className="bullet-list">
                  {preview.problems.map((problem) => (
                    <li key={problem.id}>{problem.name} ({problem.ref}): {problem.issues.join(' ')}</li>
                  ))}
                </ul>
              </Notice>
            )}
            {preview.duplicates.length > 0 && (
              <Notice tone="warn">
                <strong>{t('Duplicate passports')}</strong>
                <ul className="bullet-list">
                  {preview.duplicates.map((item) => <li key={item.passport}>{item.passport}: {item.refs.join(', ')}</li>)}
                </ul>
              </Notice>
            )}
            {preview.rows.length > 0 && (
              <DataTable
                rows={preview.rows}
                columns={[
                  { key: 'name', label: t('Student'), render: (row) => <span className="cell-main"><strong>{row.name}</strong><small className="mono">{row.ref}</small></span> },
                  { key: 'passport', label: t('Passport number'), render: (row) => <span className="mono">{row.passport}</span> },
                  { key: 'major', label: t('Major'), render: (row) => pickZh(locale, row.majorZh, row.major) },
                  { key: 'intake', label: t('Intake'), render: (row) => pickZh(locale, row.intakeLabelZh, row.intake) },
                  {
                    key: 'issues',
                    label: t('Validation problems'),
                    render: (row) => row.issues.length ? <Badge tone="amber">{row.issues.join(' ')}</Badge> : <Badge tone="lime">{t('Eligible')}</Badge>,
                  },
                ]}
              />
            )}
          </>
        )}
      </Panel>

      <Panel className="section-gap" title={t('Export history')} subtitle={t('Each export records the actor, intake, records, mapping version and checksum.')}>
        {exports.length ? (
          <DataTable
            rows={exports}
            columns={[
              { key: 'file', label: t('Document'), render: (row) => <span className="cell-main"><strong className="mono">{row.filename}</strong><small>{dateTime(row.createdAt)}</small></span> },
              { key: 'intake', label: t('Intake'), render: (row) => pickZh(locale, row.intakeLabelZh, row.intake) },
              { key: 'students', label: t('Students'), render: (row) => <span className="num">{number(row.students)}</span> },
              { key: 'actor', label: t('Actor'), render: (row) => row.createdBy },
              { key: 'mapping', label: t('Mapping version'), render: (row) => <Badge tone="neutral">{row.mappingVersion}</Badge> },
              { key: 'sha', label: t('Checksum'), render: (row) => <span className="mono muted">{row.sha256.slice(0, 12)}…</span> },
              {
                key: 'action',
                label: '',
                render: (row) => (
                  <Button variant="soft" size="sm" icon="download" onClick={() => download(`/exports/${row.id}/file`, row.filename).catch((failure) => showToast(failure.message, 'warn'))}>
                    {t('Download')}
                  </Button>
                ),
              },
            ]}
          />
        ) : <EmptyState icon="download" title={t('No records yet.')} />}
      </Panel>

      <p className="muted tiny section-gap">
        {t('Export audit trail')} · {user.name}
      </p>
    </>
  )
}

function StatMini({ label, value, tone }) {
  return (
    <article className={`stat stat--mini stat--${tone}`}>
      <div className="stat__value">{value}</div>
      <div className="stat__label">{label}</div>
    </article>
  )
}
