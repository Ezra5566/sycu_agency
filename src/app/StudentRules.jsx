import React, { useEffect, useState } from 'react'
import { api, download } from '../api.js'
import { usePortal } from '../portal.jsx'
import { useI18n } from '../i18n.jsx'
import { Badge, Button, Icon, Panel } from '../ui.jsx'
import { PageHead, Loading, ErrorState } from '../components.jsx'
import { cny, pickZh, requirementLabel, templateTitle } from '../data.js'

const STEPS = [
  ['Read the rules and requirements', 'Read the institution rules, eligibility, fees and the document checklist on this page.'],
  ['Complete your profile', 'Give your passport identity, contact details, programme and intake.'],
  ['Upload the required documents', 'Upload every required file in My application. The admissions office checks each file.'],
  ['Receive the pre-admission notice', 'The pre-admission notice appears in your official documents.'],
  ['Pay the application fee / deposit', 'Read the payment instructions, pay the fee and upload the proof. The office confirms every payment by hand.'],
  ['Receive the admission notice', 'After the payment is confirmed and formal admission is approved, the admission notice appears.'],
  ['Provincial review and JW202', 'The office records the provincial review and uploads the JW202 document. Pay the first tuition payment when requested.'],
  ['Arrive before the deadline', 'Check the arrival deadline in My application. Registration starts after your arrival.'],
]

export default function StudentRules() {
  const { t, locale } = useI18n()
  const { meta } = usePortal()
  const [requirements, setRequirements] = useState(null)
  const [templates, setTemplates] = useState([])
  const [error, setError] = useState(null)

  const load = async () => {
    try {
      const [req, tpl] = await Promise.all([api.get('/requirements'), api.get('/templates')])
      setRequirements(req.requirements || [])
      setTemplates(tpl.templates || [])
      setError(null)
    } catch (failure) {
      setError(failure)
    }
  }

  useEffect(() => { load() }, [])

  const institution = meta?.institution || {}
  const eligibility = meta?.eligibility || {}
  const fees = meta?.fees || {}
  const policy = meta?.countryPolicy?.categories || {}
  const tuition = fees.tuition || {}

  if (error) return <ErrorState error={error} onRetry={load} />
  if (!requirements) return <Loading />

  const saveTemplate = async (template) => {
    try { await download(`/templates/${template.id}/file`, template.filename) } catch { /* shown by api */ }
  }

  return (
    <>
      <PageHead
        eyebrow={t('Student portal')}
        title={t('Rules and requirements')}
        description={t('Read these rules before you upload your documents.')}
      />

      <div className="guide-grid">
        <Panel title={t('Admissions process')} className="span-7">
          <ol className="step-list">
            {STEPS.map(([title, text], index) => (
              <li key={title}>
                <span className="step-list__num">{index + 1}</span>
                <div>
                  <strong>{t(title)}</strong>
                  <p className="muted">{t(text)}</p>
                </div>
              </li>
            ))}
          </ol>
        </Panel>

        <div style={{ display: 'grid', gap: 18, alignContent: 'start' }} className="span-5">
          <Panel title={t('Institution information')}>
            <div className="contact-list">
              <span><Icon name="building" size={16} />{locale === 'zh' ? institution.nameZh || institution.nameEn : institution.nameEn}</span>
              <a href={`mailto:${institution.admissionsEmail}`}><Icon name="mail" size={16} />{institution.admissionsEmail}</a>
              <span><Icon name="phone" size={16} />{institution.admissionsPhone}</span>
              {institution.website && <a href={institution.website} target="_blank" rel="noreferrer"><Icon name="globe" size={16} />{institution.website}</a>}
              <span><Icon name="pin" size={16} />{locale === 'zh' ? institution.addressZh || institution.addressEn : institution.addressEn}</span>
            </div>
          </Panel>

          <Panel title={t('Eligibility')}>
            <p className="guide-value">{t('Age {min} to {max}', { min: eligibility.minAge ?? 18, max: eligibility.maxAge ?? 30 })}</p>
            <p className="muted tiny">{eligibility.ageReference === 'today' ? t('Today') : t('At intake start')}</p>
            {policy.banned?.length > 0 && (
              <div className="column-list">
                <span className="mini-label">{t('Not eligible for recruitment')}</span>
                <p className="muted tiny">{policy.banned.join(', ')}</p>
              </div>
            )}
            {policy.suspended?.length > 0 && (
              <div className="column-list">
                <span className="mini-label">{t('Recruitment suspended')}</span>
                <p className="muted tiny">{policy.suspended.join(', ')}</p>
              </div>
            )}
            {policy.chinaResidentOnly?.length > 0 && (
              <div className="column-list">
                <span className="mini-label">{t('Accepted only with one year residence in China')}</span>
                <p className="muted tiny">{policy.chinaResidentOnly.join(', ')}</p>
              </div>
            )}
          </Panel>
        </div>

        <Panel title={t('Fees and payment')} className="span-5">
          {fees.applicationFee && (
            <p><strong>{t('Application fee / deposit')}: {cny(fees.applicationFee.amount)}</strong></p>
          )}
          {fees.applicationFee?.note && <p className="muted tiny">{t(fees.applicationFee.note)}</p>}
          {fees.insurance && <p className="muted tiny">{t('Insurance {amount} per person for new students.', { amount: cny(fees.insurance) })}</p>}
          {fees.undergraduate?.note && <p className="muted tiny">{t(fees.undergraduate.note)}</p>}
          <div className="inline-note inline-note--warn" style={{ marginTop: 10 }}>
            <p>{t('The institution confirms every payment by hand. A screenshot does not count as a confirmed payment.')}</p>
          </div>
        </Panel>

        <Panel title={t('Tuition by programme')} className="span-7">
          <div className="quota-grid">
            {(meta?.majors || []).slice(0, 8).map((major) => {
              const entry = tuition[major.code] || tuition.UNDERGRADUATE || {}
              return (
                <article key={major.id} className="quota-tile">
                  <span className="quota-tile__name">{pickZh(locale, major.nameZh, major.name)}</span>
                  <strong>{cny(entry.payable ?? major.tuition)} <small className="muted">{t('per year')}</small></strong>
                  {entry.tuition !== undefined && <span className="muted tiny">{t('Tuition {tuition}, scholarship {scholarship}', { tuition: cny(entry.tuition), scholarship: cny(entry.scholarship) })}</span>}
                </article>
              )
            })}
          </div>
        </Panel>

        <Panel title={t('Required documents')} subtitle={t('Upload each file from My application. An accepted file is locked.')} className="span-7">
          {requirements.map((item) => (
            <div key={item.code} style={{ padding: '8px 0', borderBottom: '1px solid var(--line, rgba(127,127,127,.14))' }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <strong style={{ fontSize: 13 }}>{requirementLabel(item, locale)}</strong>
                {item.required ? <Badge tone="amber">{t('Required')}</Badge> : <Badge tone="neutral">{t('Conditional')}</Badge>}
              </div>
              {item.instructions && <p className="muted tiny">{t(item.instructions)}</p>}
            </div>
          ))}
        </Panel>

        <Panel title={t('Templates')} subtitle={t('Official forms you can download and complete.')} className="span-5">
          {!templates.length && <p className="muted">{t('No templates published yet.')}</p>}
          {templates.map((template) => (
            <div key={template.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '6px 0', flexWrap: 'wrap' }}>
              <span style={{ flex: 1, minWidth: 160, fontSize: 13 }}>{templateTitle(template, locale)}</span>
              <Button size="sm" variant="ghost" icon="download" onClick={() => saveTemplate(template)}>{t('Download')}</Button>
            </div>
          ))}
          <p className="muted tiny" style={{ marginTop: 10 }}>{t('Check your email and notifications for every update. The admissions office may also call you.')}</p>
        </Panel>
      </div>
    </>
  )
}
