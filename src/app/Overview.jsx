import React, { useEffect, useState } from 'react'
import { api, download } from '../api.js'
import { usePortal } from '../portal.jsx'
import { useI18n } from '../i18n.jsx'
import { Badge, Button, Icon, Panel, Progress, Stat } from '../ui.jsx'
import { PageHead, StatusPill, Loading, ErrorState, EmptyState, DataTable } from '../components.jsx'
import { longDate, number, cny, isStaff, relative, pickZh } from '../data.js'

export default function Overview() {
  const { t, locale } = useI18n()
  const { user, go, showToast } = usePortal()
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const staff = isStaff(user)

  const load = () => {
    setError(null)
    api.get('/dashboard').then(setData).catch(setError)
  }

  useEffect(load, [user.role])

  if (error) return <ErrorState error={error} onRetry={load} />
  if (!data) return <Loading />

  const agency = !staff
  const contract = data.agency || user.agency || {}

  return (
    <>
      <PageHead
        eyebrow={agency ? user.agency?.name : t('Admissions office')}
        title={agency ? t('My students') : t('Admissions overview')}
        description={agency
          ? t('Your students and their admission progress.')
          : t('Agency contracts, accounts and student applications in one queue.')}
        actions={agency
          ? <Button icon="plus" onClick={() => go('new')}>{t('New application')}</Button>
          : <Button icon="layers" onClick={() => go('applications')}>{t('Review queue')}</Button>}
      />

      <div className="kpis">
        {agency ? (
          <>
            <Stat icon="layers" label={t('Total applications')} value={number(data.total)} note={`${data.drafts} ${t('Draft')}`} />
            <Stat icon="clock" label={t('Pending review')} value={number(data.pendingReview)} tone="sky" note={`${data.infoRequired} ${t('Information required')}`} />
            <Stat icon="upload" label={t('Documents to review')} value={number(data.documents.pending)} tone="amber" note={`${data.documents.rejected} ${t('Rejected')}`} />
            <Stat icon="stamp" label={t('Completed')} value={number(data.completed)} tone="mint" note={`${data.admissions ?? 0} ${t('Admission notice issued')}`} />
          </>
        ) : (
          <>
            <Stat icon="layers" label={t('Total applications')} value={number(data.total)} note={`${data.pendingReview} ${t('Pending review')}`} />
            <Stat icon="upload" label={t('Documents to review')} value={number(data.documents.pending)} tone="amber" note={`${data.documents.quarantined} ${t('Quarantined')}`} />
            <Stat icon="building" label={t('Agencies active')} value={`${data.agencyCounts.active}/${data.agencyCounts.total}`} tone="sky" note={`${data.agencyCounts.expiring} ${t('Contracts expiring')}`} />
            <Stat icon="download" label={t('Ready for migration')} value={number(data.readyForMigration)} tone="mint" note={`${data.awaitingAdmission} ${t('Awaiting decision')}`} />
          </>
        )}
      </div>

      <div className={`dash-grid ${agency ? '' : 'overview-grid'}`}>
        <Panel
          className={agency ? 'span-7' : 'span-8'}
          title={t('Recent applications')}
          subtitle={t('Applications updated most recently.')}
          actions={<Button variant="ghost" size="sm" iconRight="arrowRight" onClick={() => go('applications')}>{t('View')}</Button>}
        >
          {data.recent?.length ? (
            <DataTable
              rows={data.recent}
              onRowClick={(row) => go('applications', row.id)}
              columns={[
                {
                  key: 'student',
                  label: t('Student'),
                  render: (row) => (
                    <span className="cell-main">
                      <strong>{row.student.fullName}</strong>
                      <small className="mono">{row.student.passportNo} · {row.ref}</small>
                    </span>
                  ),
                },
                { key: 'major', label: t('Major'), render: (row) => `${pickZh(locale, row.majorZh, row.major)} · ${pickZh(locale, row.intakeLabelZh, row.intakeLabel)}` },
                { key: 'status', label: t('Status'), render: (row) => <StatusPill status={row.status} short /> },
                { key: 'updated', label: t('Updated'), render: (row) => <span className="nowrap muted">{relative(row.updatedAt)}</span> },
              ]}
            />
          ) : <EmptyState icon="layers" title={t('No records yet.')} />}
        </Panel>

        {agency ? (
          <Panel className="span-5" title={t('Contract')} subtitle={contract.ref}>
            <div className="stack-list">
              <InfoRow label={t('Contract start')} value={contract.contractStart ? longDate(contract.contractStart) : '—'} />
              <InfoRow label={t('Contract end')} value={longDate(contract.contractEnd)} />
              <InfoRow
                label={t('Account status')}
                value={<Badge tone={contract.status === 'ACTIVE' ? 'lime' : 'coral'}>{t(contract.status === 'ACTIVE' ? 'Active' : 'Suspended')}</Badge>}
              />
              <InfoRow label={t('Country')} value={contract.country} />
              <InfoRow label={t('Institutional contact')} value={t('Admissions office')} />
            </div>
            <div className="divider" />
            <div className="mini-head"><h3>{t('Documents')}</h3></div>
            <div className="doc-stats">
              <span><strong>{data.documents.accepted}</strong>{t('Accepted')}</span>
              <span><strong>{data.documents.pending}</strong>{t('Awaiting review')}</span>
              <span><strong>{data.documents.rejected}</strong>{t('Rejected')}</span>
            </div>
            <div className="divider" />
            <div className="stack-list">
              {[
                ['Draft', data.drafts],
                ['Awaiting decision', data.pendingReview],
                ['Pre-admission issued', data.preAdmission],
                ['Admission notice issued', data.admissions],
                ['Completed', data.completed],
              ].map(([label, value]) => (
                <InfoRow key={label} label={t(label)} value={<span className="num">{value}</span>} />
              ))}
            </div>
          </Panel>
        ) : (
          <Panel className="span-4" title={t('Agencies')} subtitle={`${data.agencyCounts.active} ${t('Active')}`}
            actions={<Button variant="ghost" size="sm" iconRight="arrowRight" onClick={() => go('agencies')}>{t('View')}</Button>}>
            <div className="stack-list">
              {data.agencies.slice(0, 6).map((item) => (
                <button key={item.id} type="button" className="list-row" onClick={() => go('agencies', item.id)}>
                  <span className="list-row__main">
                    <strong>{item.name}</strong>
                    <small>{item.country} · {item.applications} {t('student applications')}</small>
                  </span>
                  <Badge tone={item.status === 'ACTIVE' ? 'lime' : item.status === 'SUSPENDED' ? 'coral' : 'amber'}>
                    {t(item.status === 'ACTIVE' ? 'Active' : item.status === 'SUSPENDED' ? 'Suspended' : 'Expired')}
                  </Badge>
                </button>
              ))}
            </div>
          </Panel>
        )}

        {!agency && (
          <Panel className="span-12" title={t('Capacity by country')} subtitle={t('Reserved seats follow pre-admission approval. Consumed seats follow admission approval.')}
            actions={<Button variant="ghost" size="sm" iconRight="arrowRight" onClick={() => go('capacity')}>{t('Capacity')}</Button>}>
            <div className="quota-grid">
              {data.quotas.slice(0, 8).map((quota) => (
                <article key={quota.id} className="quota-tile">
                  <div className="row-between">
                    <span className="quota-tile__name">{quota.country === '*' ? t('All countries') : quota.country}</span>
                    <Badge tone={quota.available <= 0 ? 'coral' : quota.available <= 5 ? 'amber' : 'lime'}>
                      {quota.available} {t('Available')}
                    </Badge>
                  </div>
                  <span className="muted tiny">{quota.intake} · {locale === 'zh' ? (quota.intakeLabelZh || quota.intakeLabel) : (quota.intakeLabel || quota.intake)}</span>
                  <Progress value={((quota.reserved + quota.consumed) / Math.max(1, quota.capacity)) * 100}
                    tone={quota.available <= 0 ? 'coral' : quota.available <= 5 ? 'amber' : 'lime'} />
                  <span className="muted tiny">{quota.reserved + quota.consumed} / {quota.capacity}</span>
                </article>
              ))}
            </div>
          </Panel>
        )}

        {agency && (
          <Panel className="span-12" title={t('Notices')} subtitle={t('Issued documents available to download.')}>
            {data.notices?.length ? (
              <DataTable
                rows={data.notices}
                columns={[
                  { key: 'type', label: t('Document'), render: (row) => t(row.type === 'PRE_ADMISSION' ? 'Pre-admission notice' : row.type === 'ADMISSION' ? 'Admission notice' : 'Visa support document') },
                  { key: 'ref', label: t('Application reference'), render: (row) => <span className="mono">{row.ref}</span> },
                  { key: 'version', label: t('Version'), render: (row) => `v${row.version}` },
                  { key: 'issued', label: t('Issued'), render: (row) => <span className="muted">{longDate(row.issued_at)}</span> },
                  {
                    key: 'action',
                    label: '',
                    render: (row) => (
                      <Button variant="ghost" size="sm" icon="download" onClick={async () => {
                        try {
                          await download(`/notices/${row.id}/file`, row.filename)
                        } catch (failure) {
                          showToast(failure.message, 'warn')
                        }
                      }}>{t('Download')}</Button>
                    ),
                  },
                ]}
              />
            ) : <EmptyState icon="file" title={t('No notices issued yet.')} />}
          </Panel>
        )}
      </div>
    </>
  )
}

function InfoRow({ label, value }) {
  return (
    <div className="info-row">
      <span className="muted">{label}</span>
      <span>{value || '—'}</span>
    </div>
  )
}
