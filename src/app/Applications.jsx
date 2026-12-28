import React, { useEffect, useMemo, useState } from 'react'
import { api } from '../api.js'
import { usePortal } from '../portal.jsx'
import { useI18n } from '../i18n.jsx'
import { Badge, Button, Panel, Progress, SearchBox } from '../ui.jsx'
import { PageHead, StatusPill, Loading, ErrorState, EmptyState, DataTable, Pagination } from '../components.jsx'
import { longDate, number, relative, isStaff, pickZh } from '../data.js'

const PAGE_SIZE = 20

export default function Applications() {
  const { t, locale } = useI18n()
  const { user, go, meta } = usePortal()
  const staff = isStaff(user)
  const [filters, setFilters] = useState({ status: 'ALL', majorId: '', intakeId: '', agencyId: '', q: '' })
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState(null)
  const [agencies, setAgencies] = useState([])
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(true)

  useEffect(() => {
    const timer = setTimeout(() => {
      setFilters((current) => (current.q === search ? current : { ...current, q: search }))
      setPage(1)
    }, 300)
    return () => clearTimeout(timer)
  }, [search])

  useEffect(() => {
    if (staff) api.get('/agencies').then((result) => setAgencies(result.agencies)).catch(() => {})
  }, [staff])

  useEffect(() => {
    let cancelled = false
    setBusy(true)
    const params = new URLSearchParams({ page, pageSize: PAGE_SIZE })
    for (const [key, value] of Object.entries(filters)) {
      if (value && value !== 'ALL') params.set(key, value)
    }
    api.get(`/applications?${params.toString()}`)
      .then((result) => { if (!cancelled) { setData(result); setError(null) } })
      .catch((failure) => { if (!cancelled) setError(failure) })
      .finally(() => { if (!cancelled) setBusy(false) })
    return () => { cancelled = true }
  }, [filters, page, staff])

  const setFilter = (key) => (event) => {
    setFilters((current) => ({ ...current, [key]: event.target.value }))
    setPage(1)
  }

  const rows = data?.applications || []
  const activeFilters = useMemo(
    () => Object.values(filters).filter((value) => value && value !== 'ALL').length,
    [filters],
  )

  return (
    <>
      <PageHead
        eyebrow={staff ? t('Admissions office') : user.agency?.name}
        title={t('Applications')}
        description={staff ? t('Every agency application in one queue.') : t('Your students and their admission progress.')}
        actions={!staff && (
          <>
            <Button variant="ghost" icon="upload" onClick={() => go('bulk')}>{t('Bulk upload')}</Button>
            <Button icon="plus" onClick={() => go('new')}>{t('New application')}</Button>
          </>
        )}
      />

      <Panel>
        <div className="toolbar">
          <SearchBox value={search} onChange={setSearch} placeholder={t('Search students')} className="search--grow" />
          <div className="toolbar__filters">
            <select className="input input--select" value={filters.status} onChange={setFilter('status')} aria-label={t('Status')}>
              <option value="ALL">{t('All')} · {t('Status')}</option>
              {(meta?.statuses || []).map((status) => (
                <option key={status.value} value={status.value}>{t(status.label)}</option>
              ))}
            </select>
            <select className="input input--select" value={filters.intakeId} onChange={setFilter('intakeId')} aria-label={t('Intake')}>
              <option value="">{t('All')} · {t('Intake')}</option>
              {(meta?.intakes || []).map((intake) => (
                <option key={intake.id} value={intake.id}>{intake.code} · {pickZh(locale, intake.labelZh, intake.label)}</option>
              ))}
            </select>
            <select className="input input--select" value={filters.majorId} onChange={setFilter('majorId')} aria-label={t('Major')}>
              <option value="">{t('All')} · {t('Major')}</option>
              {(meta?.majors || []).map((major) => (
                <option key={major.id} value={major.id}>{pickZh(locale, major.nameZh, major.name)}</option>
              ))}
            </select>
            {staff && (
              <select className="input input--select" value={filters.agencyId} onChange={setFilter('agencyId')} aria-label={t('Agency')}>
                <option value="">{t('All agencies')}</option>
                {agencies.map((agency) => (
                  <option key={agency.id} value={agency.id}>{agency.name}</option>
                ))}
              </select>
            )}
            {activeFilters > 0 && (
              <Button variant="ghost" size="sm" icon="x" onClick={() => {
                setSearch('')
                setFilters({ status: 'ALL', majorId: '', intakeId: '', agencyId: '', q: '' })
              }}>{t('Clear')}</Button>
            )}
          </div>
        </div>

        <div className="result-meta">
          <span className="muted">{number(data?.total || 0)} {t('Applications').toLowerCase()}</span>
          {busy && <span className="tiny muted">{t('Loading…')}</span>}
        </div>

        {error ? <ErrorState error={error} /> : !data && busy ? <Loading /> : rows.length === 0 ? (
          <EmptyState
            icon="inbox"
            title={t('No applications match these filters.')}
            action={!staff ? <Button size="sm" icon="plus" onClick={() => go('new')}>{t('New application')}</Button> : null}
          />
        ) : (
          <DataTable
            rows={rows}
            onRowClick={(row) => go('applications', row.id)}
            columns={[
              {
                key: 'student',
                label: t('Student'),
                render: (row) => (
                  <span className="cell-main">
                    <strong>{row.student.fullName}</strong>
                    <small className="mono">{row.student.passportNo} · {row.student.nationality}</small>
                  </span>
                ),
              },
              {
                key: 'ref',
                label: t('Application reference'),
                className: 'col-ref',
                render: (row) => <span className="mono">{row.ref}</span>,
              },
              ...(staff ? [{
                key: 'agency',
                label: t('Agency'),
                render: (row) => <span className="cell-sub">{row.agencyName}</span>,
              }] : []),
              {
                key: 'major',
                label: t('Major'),
                render: (row) => (
                  <span className="cell-main">
                    <strong>{pickZh(locale, row.majorZh, row.major)}</strong>
                    <small>{pickZh(locale, row.intakeLabelZh, row.intakeLabel)}</small>
                  </span>
                ),
              },
              {
                key: 'docs',
                label: t('Documents'),
                render: (row) => {
                  const required = row.progress?.filter((item) => item.required) || []
                  const accepted = required.filter((item) => item.document?.status === 'ACCEPTED').length
                  if (!required.length) return <span className="muted">—</span>
                  return (
                    <span className="doc-progress">
                      <Progress value={(accepted / required.length) * 100} tone={accepted === required.length ? 'lime' : 'amber'} />
                      <small className={accepted === required.length ? 'tone-lime' : 'muted'}>{accepted}/{required.length}</small>
                    </span>
                  )
                },
              },
              { key: 'status', label: t('Status'), render: (row) => <StatusPill status={row.status} short /> },
              { key: 'updated', label: t('Updated'), render: (row) => <span className="muted nowrap">{relative(row.updatedAt)}</span> },
              {
                key: 'action',
                label: '',
                render: (row) => (
                  <Button variant="soft" size="sm" iconRight="chevronRight" onClick={() => go('applications', row.id)}>{t('View')}</Button>
                ),
              },
            ]}
          />
        )}

        {data && <Pagination page={page} pageSize={PAGE_SIZE} total={data.total} onPage={setPage} />}
      </Panel>
    </>
  )
}
