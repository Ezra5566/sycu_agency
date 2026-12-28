import React, { useEffect, useState } from 'react'
import { api } from '../api.js'
import { useI18n } from '../i18n.jsx'
import { Badge, Button, Panel, SearchBox } from '../ui.jsx'
import { PageHead, Loading, ErrorState, EmptyState, DataTable, Pagination } from '../components.jsx'
import { dateTime, number } from '../data.js'

const PAGE_SIZE = 50

export default function Audit() {
  const { t, locale } = useI18n()
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [query, setQuery] = useState('')
  const [entity, setEntity] = useState('')
  const [page, setPage] = useState(1)
  const [busy, setBusy] = useState(false)

  const load = () => {
    setBusy(true); setError(null)
    const params = new URLSearchParams({ page, pageSize: PAGE_SIZE })
    if (query.trim()) params.set('q', query.trim())
    if (entity) params.set('entity', entity)
    api.get(`/audit?${params.toString()}`)
      .then(setData)
      .catch(setError)
      .finally(() => setBusy(false))
  }

  useEffect(() => {
    const timer = setTimeout(load, 250)
    return () => clearTimeout(timer)
  }, [query, entity, page])

  if (error) return <ErrorState error={error} onRetry={load} />
  if (!data && busy) return <Loading />

  return (
    <>
      <PageHead
        eyebrow={t('Append-only records.')}
        title={t('Audit history')}
        description={t('Every consequential action records the actor, role, agency, record and change summary.')}
      />

      <Panel>
        <div className="toolbar">
          <SearchBox value={query} onChange={(value) => { setQuery(value); setPage(1) }} placeholder={t('Filter by actor, summary or record')} className="search--grow" />
          <div className="toolbar__filters">
            {['', 'application', 'agency', 'document', 'user', 'quota', 'export', 'setting', 'notice'].map((value) => (
              <Button
                key={value || 'all'}
                variant={entity === value ? 'soft' : 'ghost'}
                size="sm"
                onClick={() => { setEntity(value); setPage(1) }}
              >
                {value ? t(value) : t('All')}
              </Button>
            ))}
          </div>
        </div>

        <div className="result-meta">
          <span className="muted">{number(data?.total || 0)} {t('Audit history').toLowerCase()}</span>
          {busy && <span className="tiny muted">{t('Loading…')}</span>}
        </div>

        {data?.records?.length ? (
          <DataTable
            rows={data.records}
            rowKey={(row) => row.id}
            columns={[
              { key: 'at', label: t('Issued'), render: (row) => <span className="nowrap muted">{dateTime(row.at)}</span> },
              {
                key: 'actor',
                label: t('Actor'),
                render: (row) => (
                  <span className="cell-main">
                    <strong>{row.actor}</strong>
                    <small>{t(row.role === 'ADMIN' ? 'Administrator' : row.role === 'MANAGEMENT' ? 'Management' : row.role === 'AGENCY' ? 'Agency user' : 'System')}</small>
                  </span>
                ),
              },
              {
                key: 'action',
                label: t('Action'),
                render: (row) => (
                  <span className="cell-main">
                    <strong>{t(row.action)}</strong>
                    <small className="mono">{row.entityType}{row.entityId ? ` · ${String(row.entityId).slice(0, 12)}` : ''}</small>
                  </span>
                ),
              },
              {
                key: 'summary',
                label: t('Summary'),
                render: (row) => (
                  <span className="cell-main">
                    <span>{row.summary || '—'}</span>
                    {row.reason && <small>{t('Reason')}: {row.reason}</small>}
                  </span>
                ),
              },
              { key: 'hash', label: t('Hash'), render: (row) => <span className="mono muted">{row.hash.slice(0, 10)}…</span> },
            ]}
          />
        ) : <EmptyState icon="history" title={t('No records yet.')} />}

        {data && <Pagination page={page} pageSize={PAGE_SIZE} total={data.total} onPage={setPage} />}
      </Panel>

      <p className="muted tiny section-gap">
        <Badge tone="lime">{t('Append-only records.')}</Badge> {t('SHA-256 hash chain links each record to the previous one.')}
      </p>
    </>
  )
}
