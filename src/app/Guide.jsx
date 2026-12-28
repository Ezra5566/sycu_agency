import React from 'react'
import { usePortal } from '../portal.jsx'
import { useI18n } from '../i18n.jsx'
import { Badge, Icon, Panel } from '../ui.jsx'
import { PageHead } from '../components.jsx'
import { cny, majorLabel, schoolLabel } from '../data.js'

export default function Guide() {
  const { t, locale } = useI18n()
  const { meta } = usePortal()
  const institution = meta?.institution || {}
  const eligibility = meta?.eligibility || {}
  const payments = meta?.payments || {}
  const scholarship = meta?.scholarship || {}

  const steps = [
    ['Step 1', 'Create the student application and upload the passport data.'],
    ['Step 2', 'Submit for institutional review. The admissions office checks eligibility and capacity.'],
    ['Step 3', 'After pre-admission, upload every required document for verification.'],
    ['Step 4', 'Download the admission notice and visa support document for the student.'],
  ]

  return (
    <>
      <PageHead
        eyebrow={t('Institution information')}
        title={(locale === 'zh' ? institution.nameZh || institution.nameEn : institution.nameEn) || t('Shenyang City University')}
        description={t('This portal manages student applications from approved agencies.')}
      />

      <div className="guide-grid">
        <Panel title={t('Admissions process')} className="span-7">
          <ol className="step-list">
            {steps.map(([step, text], index) => (
              <li key={step}>
                <span className="step-list__num">{index + 1}</span>
                <div>
                  <strong>{t(step)}</strong>
                  <p className="muted">{t(text)}</p>
                </div>
              </li>
            ))}
          </ol>
        </Panel>

        <Panel title={t('Institutional contact')} className="span-5">
          <div className="contact-list">
            <a href={`mailto:${institution.admissionsEmail}`}><Icon name="mail" size={16} />{institution.admissionsEmail}</a>
            <span><Icon name="phone" size={16} />{institution.admissionsPhone}</span>
            <a href={institution.website} target="_blank" rel="noreferrer"><Icon name="globe" size={16} />{institution.website}</a>
            <span><Icon name="pin" size={16} />{locale === 'zh' ? institution.addressZh || institution.addressEn : institution.addressEn}</span>
          </div>
        </Panel>

        <Panel title={t('Age rule')} className="span-4">
          <p className="guide-value">{t('Age')} &lt; {eligibility.maxAge || 30}</p>
          <p className="muted tiny">{eligibility.ageReference === 'today' ? t('Today') : t('At intake start')}</p>
          {eligibility.restrictedCountries?.length > 0 && (
            <div className="column-list">
              <span className="mini-label">{t('Restricted countries')}</span>
              {eligibility.restrictedCountries.map((country) => <Badge key={country} tone="coral">{country}</Badge>)}
            </div>
          )}
        </Panel>

        <Panel title={t('Payment details')} className="span-4">
          {payments.bankName ? (
            <dl className="guide-dl">
              <dt>{t('Bank')}</dt><dd>{payments.bankName}</dd>
              <dt>{t('Account name')}</dt><dd>{payments.accountName}</dd>
              <dt>{t('Account number')}</dt><dd className="mono">{payments.accountNumber}</dd>
              <dt>SWIFT</dt><dd className="mono">{payments.swift}</dd>
              <dt>{t('Fee currency')}</dt><dd>{payments.currency || 'CNY'}</dd>
            </dl>
          ) : <p className="muted">{t('Institution-managed')}</p>}
          {payments.note && <p className="muted tiny">{t(payments.note)}</p>}
        </Panel>

        <Panel title={t('Scholarship policy')} className="span-4">
          <p>{scholarship.policy || t('Institution-managed')}</p>
          {scholarship.deadline && <p className="muted tiny">{scholarship.deadline}</p>}
        </Panel>

        <Panel title={t('Fees')} className="span-12">
          <div className="quota-grid">
            {(meta?.majors || []).slice(0, 8).map((major) => (
              <article key={major.id} className="quota-tile">
                <span className="quota-tile__name">{majorLabel(major, locale)}</span>
                <span className="muted tiny">{schoolLabel(major, locale)}</span>
                <strong>{cny(major.tuition)} <small className="muted">{t('per year')}</small></strong>
              </article>
            ))}
          </div>
        </Panel>
      </div>
    </>
  )
}
