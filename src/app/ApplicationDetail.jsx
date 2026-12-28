import React, { useEffect, useMemo, useRef, useState } from 'react'
import { api, download, readFileBase64, previewBlob } from '../api.js'
import { usePortal } from '../portal.jsx'
import { useI18n } from '../i18n.jsx'
import { Badge, Button, Empty, Field, Input, Modal, Panel, Select, TextArea } from '../ui.jsx'
import { Loading } from '../components.jsx'
import { dateTime, relative, isStaff, pickZh, requirementLabel, DOC_STATUS } from '../data.js'

const TONE = {
  DRAFT: 'neutral', SUBMITTED: 'blue', UNDER_REVIEW: 'blue', INFORMATION_REQUIRED: 'amber',
  DOCUMENTS_REQUIRED: 'amber', DOCUMENTS_UNDER_REVIEW: 'blue', DOCUMENTS_ACCEPTED: 'lime',
  INITIAL_ACCEPTED: 'lime', PRE_ADMISSION_ISSUED: 'lime', PAYMENT_REQUIRED: 'amber',
  PAYMENT_SUBMITTED: 'blue', PAYMENT_CONFIRMED: 'lime', ADMISSION_APPROVED: 'lime',
  ADMISSION_NOTICE_ISSUED: 'lime', PROVINCIAL_REVIEW: 'blue', JW202_PROCESSING: 'blue',
  JW202_ISSUED: 'lime', AWAITING_ARRIVAL: 'amber', ARRIVED: 'blue', REGISTRATION_PENDING: 'amber',
  REGISTERED: 'lime', DECLINED: 'red', WITHDRAWN: 'neutral',
}
const DOC_TONE = { ACCEPTED: 'lime', REJECTED: 'red', PENDING_REVIEW: 'amber', QUARANTINED: 'amber', SUPERSEDED: 'neutral' }
const PAY_LABEL = {
  REQUESTED: 'Payment required', PROOF_SUBMITTED: 'Proof awaiting verification', CONFIRMED: 'Confirmed', REJECTED: 'Rejected', CANCELLED: 'Cancelled',
}
const PAY_KIND = {
  APPLICATION_FEE: 'Application fee', TUITION_STAGE1: 'First payment (1.5 years)', TUITION_FINAL: 'Tuition', OTHER: 'Other amount',
}
const DECLARATIONS = {
  previousChinaStudy: 'Previous China study',
  criminalRecord: 'Criminal record',
  medicalConditions: 'Medical conditions',
  previousChinaStudyDetails: 'Previous China study details',
}
const STAFF_ACTIONS = {
  SUBMITTED: [['UNDER_REVIEW', 'Start initial review'], ['INFORMATION_REQUIRED', 'Request information'], ['DECLINED', 'Decline']],
  UNDER_REVIEW: [['DOCUMENTS_UNDER_REVIEW', 'Start document review'], ['DOCUMENTS_REQUIRED', 'Request documents'], ['INFORMATION_REQUIRED', 'Request information'], ['DECLINED', 'Decline']],
  DOCUMENTS_UNDER_REVIEW: [['DOCUMENTS_ACCEPTED', 'Accept documents'], ['DOCUMENTS_REQUIRED', 'Request documents'], ['DECLINED', 'Decline']],
  DOCUMENTS_REQUIRED: [['DECLINED', 'Decline']],
  DOCUMENTS_ACCEPTED: [['INITIAL_ACCEPTED', 'Approve initial acceptance'], ['DECLINED', 'Decline']],
  INITIAL_ACCEPTED: [['DECLINED', 'Decline']],
  PRE_ADMISSION_ISSUED: [['DECLINED', 'Decline']],
  PAYMENT_REQUIRED: [['DECLINED', 'Decline']],
  PAYMENT_SUBMITTED: [['DECLINED', 'Decline']],
  PAYMENT_CONFIRMED: [['ADMISSION_APPROVED', 'Approve formal admission']],
  ADMISSION_APPROVED: [],
  ADMISSION_NOTICE_ISSUED: [['PROVINCIAL_REVIEW', 'Send to provincial review']],
  JW202_ISSUED: [],
  AWAITING_ARRIVAL: [],
}
const NOTE_REQUIRED = new Set(['INFORMATION_REQUIRED', 'DOCUMENTS_REQUIRED', 'DECLINED'])

const day = (value) => (value ? String(value).slice(0, 10) : '—')
const daysLeft = (value) => (value ? Math.ceil((new Date(value).getTime() - Date.now()) / 86400000) : null)
const roleLabel = (role, t) => t(role === 'ADMIN' ? 'Administrator' : role === 'MANAGEMENT' ? 'Management' : role === 'AGENCY' ? 'Agency user' : role === 'STUDENT' ? 'Student applicant' : 'System')

function Row({ label, children }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '170px minmax(0, 1fr)', gap: 10, padding: '5px 0', fontSize: 13 }}>
      <span className="muted">{label}</span>
      <span>{children ?? '—'}</span>
    </div>
  )
}

function PreviewModal({ preview, onClose }) {
  const { t } = useI18n()
  return (
    <Modal open={Boolean(preview)} onClose={onClose} title={preview?.filename || t('Preview')} subtitle={t('Online preview. Every view is logged to the audit trail.')} size="lg" footer={<Button variant="ghost" onClick={onClose}>{t('Close')}</Button>}>
      {preview?.url && preview.type.startsWith('image/') && <img src={preview.url} alt={preview.filename} style={{ maxWidth: '100%', borderRadius: 8 }} />}
      {preview?.url && preview.type.startsWith('video/') && <video src={preview.url} controls style={{ width: '100%', borderRadius: 8 }} />}
      {preview?.url && preview.type.startsWith('application/pdf') && <iframe title={preview.filename} src={preview.url} style={{ width: '100%', height: '70vh', border: 0, borderRadius: 8 }} />}
    </Modal>
  )
}

function FileButton({ label, onFile, accept, disabled, variant = 'ghost' }) {
  const input = useRef(null)
  return (
    <>
      <input ref={input} type="file" accept={accept} style={{ display: 'none' }} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) onFile(file) }} />
      <Button variant={variant} size="sm" disabled={disabled} onClick={() => input.current?.click()}>{label}</Button>
    </>
  )
}

function DocumentItem({ item, app, staff, busy, onPreview, onDownload, onUpload, onReview }) {
  const { t, locale } = useI18n()
  const [reason, setReason] = useState('')
  const [issuedOn, setIssuedOn] = useState('')
  const [internal, setInternal] = useState('')
  const doc = item.document
  const uploadable = !staff && app.editable || (!staff && ['SUBMITTED', 'UNDER_REVIEW', 'DOCUMENTS_REQUIRED', 'DOCUMENTS_UNDER_REVIEW'].includes(app.status))
  const reviewable = staff && doc && ['PENDING_REVIEW', 'REJECTED'].includes(doc.status)
  const docStatus = doc ? (doc.replacementRequested ? t('Replacement required') : t(DOC_STATUS[doc.status]?.label || doc.status)) : null
  return (
    <div className="doc-item">
      <div className="doc-item__info">
        <div className="doc-item__title">
          <strong>{requirementLabel(item, locale)}</strong>
          <span className="muted mono">{item.code.replace(/^\d+[a-z]?_/, '').replace(/_/g, ' ')}</span>
        </div>
        <div className="doc-item__meta">
          {item.required ? <Badge tone="neutral">{t('Required')}</Badge> : <Badge tone="neutral">{t('Conditional')}</Badge>}
          {doc ? <Badge tone={DOC_TONE[doc.status] || 'neutral'}>{docStatus}</Badge> : <Badge tone="amber">{t('Not uploaded')}</Badge>}
          {doc && <span className="muted doc-item__version">v{doc.version}</span>}
        </div>
        {item.instructions && <p className="muted doc-item__note">{t(item.instructions)}</p>}
        {doc?.reason && <p className="doc-item__note doc-item__note--warn">{t('Office note')}: {doc.reason}</p>}
        {doc?.commentAgency && <p className="muted doc-item__note">{t('Comment')}: {doc.commentAgency}</p>}
        {doc?.commentInternal && staff && <p className="muted doc-item__note">{t('Internal note')}: {doc.commentInternal}</p>}
      </div>
      <div className="doc-item__actions">
        {doc && <Button size="sm" variant="ghost" onClick={() => onPreview(`/documents/${doc.id}/file?preview=1`, doc.filename)}>{t('Preview')}</Button>}
        {doc && <Button size="sm" variant="ghost" onClick={() => onDownload(`/documents/${doc.id}/file`, doc.filename)}>{t('Download')}</Button>}
        {uploadable && doc && doc.status !== 'ACCEPTED' && (
          <>
            {item.validityMonths && <Input type="date" value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} style={{ width: 150 }} aria-label={t('Issue date')} title={t('Date the document was issued')} />}
            <FileButton label={t('Upload replacement (v{version})', { version: doc.version + 1 })} disabled={busy} accept=".pdf,.jpg,.jpeg,.png,.mp4" onFile={(file) => onUpload(item, file, { supersedes: doc.id, issuedOn })} />
          </>
        )}
        {uploadable && !doc && (
          <>
            {item.validityMonths && <Input type="date" value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} style={{ width: 150 }} aria-label={t('Issue date')} title={t('Date the document was issued')} />}
            <FileButton label={t('Upload')} variant="primary" disabled={busy} accept=".pdf,.jpg,.jpeg,.png,.mp4" onFile={(file) => onUpload(item, file, { issuedOn })} />
          </>
        )}
        {uploadable && doc && doc.status === 'ACCEPTED' && <span className="muted" style={{ fontSize: 12 }}>{t('Accepted. This file is locked.')}</span>}
      </div>
      {reviewable && (
        <div className="doc-item__review">
          <Input placeholder={t('Reason shown to the agency')} value={reason} onChange={(e) => setReason(e.target.value)} style={{ minWidth: 220, flex: 1 }} />
          <Input placeholder={t('Internal note (optional)')} value={internal} onChange={(e) => setInternal(e.target.value)} style={{ minWidth: 180, flex: 1 }} />
          <Button size="sm" disabled={busy} onClick={() => onReview(item, 'ACCEPT', {})}>{t('Accept')}</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => onReview(item, 'REJECT', { reason, commentInternal: internal })}>{t('Reject')}</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => onReview(item, 'REPLACE', { reason, commentInternal: internal })}>{t('Request replacement')}</Button>
        </div>
      )}
    </div>
  )
}

export default function ApplicationDetail({ id }) {
  const { user, showToast } = usePortal()
  const { t, locale } = useI18n()
  const staff = isStaff(user)
  const [app, setApp] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState(null)
  const [note, setNote] = useState('')
  const [action, setAction] = useState(null)
  const [payKind, setPayKind] = useState('APPLICATION_FEE')
  const [payAmount, setPayAmount] = useState('')
  const [payDue, setPayDue] = useState('')
  const [noticeType, setNoticeType] = useState('PRE_ADMISSION')
  const [noticeStage, setNoticeStage] = useState('JW202_STAGE_1')
  const [noticeExpiry, setNoticeExpiry] = useState('')
  const [proofFor, setProofFor] = useState(null)
  const [proof, setProof] = useState({ reference: '', paidOn: new Date().toISOString().slice(0, 10), amount: '', note: '', file: null })
  const [rejectFor, setRejectFor] = useState(null)
  const [rejectReason, setRejectReason] = useState('')
  const [override, setOverride] = useState({ reason: '', approvalRef: '' })
  const [arrival, setArrival] = useState({ arrivedOn: new Date().toISOString().slice(0, 10), note: '' })
  const [regNote, setRegNote] = useState('')
  const [deadline, setDeadline] = useState('')

  const load = async () => {
    try {
      const data = await api.get(`/applications/${id}`)
      setApp(data.application)
      setDeadline(data.application.arrivalExpectedOn || '')
      setError('')
    } catch (failure) { setError(failure.message) }
  }
  useEffect(() => { load() }, [id])

  const run = async (fn, message) => {
    setBusy(true)
    try { await fn(); if (message) showToast(t(message)); await load(); setError('') } catch (failure) { setError(failure.message); showToast(failure.message, 'bad') } finally { setBusy(false) }
  }

  const onPreview = async (path, filename) => {
    try { const blob = await previewBlob(path); setPreview({ ...blob, filename }) } catch (failure) { showToast(failure.message, 'bad') }
  }
  const onDownload = async (path, filename) => { try { await download(path, filename) } catch (failure) { showToast(failure.message, 'bad') } }

  const uploadDoc = (item, file, { supersedes, issuedOn }) => run(async () => {
    const dataBase64 = await readFileBase64(file)
    await api.post(`/applications/${id}/documents`, { requirement: item.code, filename: file.name, mime: file.type, dataBase64, supersedes, issuedOn: issuedOn || undefined })
  }, 'Document uploaded')

  const reviewDoc = (item, decision, extra) => run(async () => {
    await api.patch(`/documents/${item.document.id}/review`, { decision, ...extra })
  }, 'Document updated')

  const doTransition = () => run(async () => {
    const target = action
    await api.post(`/applications/${id}/transition`, { to: target, note })
    setAction(null); setNote('')
  }, 'Status updated')

  const submitApp = () => run(() => api.post(`/applications/${id}/submit`, {}), 'Application submitted')
  const sendForReview = () => run(() => api.post(`/applications/${id}/transition`, { to: 'DOCUMENTS_UNDER_REVIEW', note: 'Documents ready for review' }), 'Documents sent for review')

  const uploadNotice = (file) => run(async () => {
    const dataBase64 = await readFileBase64(file)
    const body = { type: noticeType, dataBase64, filename: file.name }
    if (noticeType === 'JW202') body.stage = noticeStage
    if (noticeType === 'PRE_ADMISSION' && noticeExpiry) body.expiresOn = noticeExpiry
    await api.post(`/applications/${id}/notices`, body)
    setNoticeExpiry('')
  }, 'Notice issued and published to the agency')

  const generateNotice = () => run(async () => {
    const body = { type: noticeType, template: true }
    if (noticeType === 'PRE_ADMISSION' && noticeExpiry) body.expiresOn = noticeExpiry
    await api.post(`/applications/${id}/notices`, body)
    setNoticeExpiry('')
  }, 'Official template notice issued and published to the agency')

  const requestPayment = () => run(async () => {
    await api.post(`/applications/${id}/payment-requests`, { kind: payKind, amount: payAmount || undefined, dueOn: payDue || undefined })
    setPayAmount(''); setPayDue('')
  }, 'Payment request sent to the agency')

  const confirmPayment = (payment) => run(() => api.post(`/payments/${payment.id}/confirm`, {}), 'Payment confirmed')
  const rejectPayment = () => run(async () => {
    await api.post(`/payments/${rejectFor.id}/reject`, { reason: rejectReason })
    setRejectFor(null); setRejectReason('')
  }, 'Payment rejected')

  const submitProof = () => run(async () => {
    if (!proof.file) throw new Error(t('Choose the payment screenshot or receipt.'))
    const dataBase64 = await readFileBase64(proof.file)
    await api.post(`/payments/${proofFor.id}/proof`, { filename: proof.file.name, mime: proof.file.type, dataBase64, reference: proof.reference, paidOn: proof.paidOn, amount: proof.amount || undefined, note: proof.note })
    setProofFor(null); setProof({ reference: '', paidOn: new Date().toISOString().slice(0, 10), amount: '', note: '', file: null })
  }, 'Payment proof submitted for verification')

  const saveOverride = () => run(async () => {
    await api.post(`/applications/${id}/eligibility-override`, override)
    setOverride({ reason: '', approvalRef: '' })
  }, 'Eligibility exception recorded')

  const provincial = (decision) => run(() => api.post(`/applications/${id}/provincial-review`, { decision, note }), 'Provincial review recorded')
  const confirmArrival = () => run(() => api.post(`/applications/${id}/arrival`, arrival), 'Arrival confirmed')
  const saveDeadline = () => run(() => api.post(`/applications/${id}/arrival-deadline`, { expectedOn: deadline }), 'Arrival deadline set')
  const saveChecklist = (checklist) => run(() => api.post(`/applications/${id}/registration`, { action: 'CHECKLIST', checklist, note: regNote }), 'Checklist saved')
  const completeRegistration = () => run(() => api.post(`/applications/${id}/registration`, { action: 'COMPLETE', note: regNote }), 'Student registered')

  const notices = app?.notices || []
  const actions = useMemo(() => (staff ? STAFF_ACTIONS[app?.status] || [] : []), [app?.status, staff])

  if (!app) return error ? <div className="form-error">{error}</div> : <Loading />

  const checklist = app.registration?.checklist || {}
  const setCheck = (key, value) => saveChecklist({ ...checklist, [key]: value })
  const proofOpen = (payment) => ['REQUESTED', 'REJECTED'].includes(payment.status)
  const activePayment = app.payments?.find((p) => p.kind === 'APPLICATION_FEE')
  const noticeReady = {
    PRE_ADMISSION: app.status === 'INITIAL_ACCEPTED',
    ADMISSION: app.status === 'ADMISSION_APPROVED',
    JW202: app.status === 'JW202_PROCESSING',
  }
  const nextJwStage = app.jw202?.stages > 1 && app.jw202Stage1IssuedAt ? 'JW202_STAGE_2' : 'JW202_STAGE_1'
  const majorName = pickZh(locale, app.majorZh, app.major)
  const intakeName = pickZh(locale, app.intakeLabelZh, app.intakeLabel)
  const declarationText = Object.entries(app.student.declarations || {})
    .map(([key, value]) => `${t(DECLARATIONS[key] || key)}: ${value === true ? t('Yes') : value === false ? t('No') : value}`)
    .join(' · ')

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <Panel
        title={`${app.ref} · ${app.student.fullName}`}
        subtitle={[majorName, intakeName, ...(user.role === 'STUDENT' ? [] : [app.agencyName || t('Direct application')])].join(' · ')}
        actions={<Badge tone={TONE[app.status] || 'neutral'}>{t(app.statusLabel)}</Badge>}
      >
        {error && <div className="form-error" role="alert">{error}</div>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {!staff && app.status === 'DRAFT' && <Button onClick={submitApp} disabled={busy}>{t('Submit application')}</Button>}
          {!staff && app.editable && app.status !== 'DRAFT' && <Button onClick={submitApp} disabled={busy}>{t('Resubmit application')}</Button>}
          {!staff && app.status === 'DOCUMENTS_REQUIRED' && <Button onClick={sendForReview} disabled={busy}>{t('Send documents for review')}</Button>}
          {!staff && ['DRAFT', 'SUBMITTED', 'INFORMATION_REQUIRED', 'DOCUMENTS_REQUIRED', 'PRE_ADMISSION_ISSUED', 'PAYMENT_REQUIRED'].includes(app.status) && <Button variant="ghost" onClick={() => setAction('WITHDRAWN')} disabled={busy}>{t('Withdraw')}</Button>}
          {staff && actions.map(([to, label]) => <Button key={to} variant={to === 'DECLINED' ? 'danger' : to === 'INFORMATION_REQUIRED' || to === 'DOCUMENTS_REQUIRED' ? 'ghost' : 'primary'} onClick={() => { setAction(to); setNote('') }} disabled={busy}>{t(label)}</Button>)}
          {actions.length === 0 && staff && ['PRE_ADMISSION_ISSUED'].includes(app.status) && <span className="muted">{t('Next: request the application fee payment.')}</span>}
        </div>
        {app.intakeClosesOn && app.status === 'DRAFT' && <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>{t('Application window ends {date}.', { date: app.intakeClosesOn })}</p>}
      </Panel>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.6fr) minmax(0, 1fr)', gap: 18, alignItems: 'start' }}>
        <div style={{ display: 'grid', gap: 18 }}>
          <Panel title={t('Student profile')} subtitle={t('Passport identity is the primary record. Age is calculated from the date of birth.')}>
            <Row label={t('Full legal name')}>{app.student.fullName}</Row>
            <Row label={t('Passport')}>{app.student.passportNo} · {app.student.passportCountry} · {t('expires {date}', { date: day(app.student.passportExpiry) })}</Row>
            <Row label={t('Date of birth')}>{day(app.student.dob)}</Row>
            <Row label={t('Nationality / residence')}>
              {app.student.nationality}{app.student.residenceCountry ? ` · ${t('lives in {country}', { country: app.student.residenceCountry })}${app.student.residenceSince ? ` ${t('since {date}', { date: day(app.student.residenceSince) })}` : ''}` : ''}
            </Row>
            <Row label={t('Contact')}>{app.student.email} · {app.student.phone}</Row>
            <Row label={t('Address')}>{app.student.address}</Row>
            <Row label={t('Family')}>{Object.values(app.student.family || {}).filter(Boolean).join(' · ') || '—'}</Row>
            <Row label={t('Education')}>{Object.values(app.student.education || {}).filter(Boolean).join(' · ') || '—'}</Row>
            <Row label={t('Declarations')}>{declarationText || '—'}</Row>
            {(app.eligibilityProblems || []).length > 0 && (
              <div className="form-error" style={{ marginTop: 8 }}>
                {app.eligibilityProblems.map((problem) => <p key={problem} style={{ margin: '2px 0' }}>{t(problem)}</p>)}
              </div>
            )}
            {app.eligibilityOverride?.approved && (
              <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>
                {t('Exception approved by {name} on {date} · ref {ref} · {reason}', {
                  name: app.eligibilityOverride.approvedByName, date: day(app.eligibilityOverride.approvedAt),
                  ref: app.eligibilityOverride.approvalRef, reason: app.eligibilityOverride.reason,
                })}
              </p>
            )}
            {staff && (app.eligibilityProblems || []).length > 0 && !app.eligibilityOverride?.approved && (
              <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                <Input placeholder={t('Approval reference (university decision)')} value={override.approvalRef} onChange={(e) => setOverride({ ...override, approvalRef: e.target.value })} style={{ minWidth: 220 }} />
                <Input placeholder={t('Reason for the exception')} value={override.reason} onChange={(e) => setOverride({ ...override, reason: e.target.value })} style={{ minWidth: 220 }} />
                <Button size="sm" disabled={busy || !override.reason || !override.approvalRef} onClick={saveOverride}>{t('Record exception')}</Button>
              </div>
            )}
          </Panel>

          <Panel title={t('Documents')} subtitle={t('Numbered as in the brochure checklist. An accepted file is locked; a replacement is kept as a new version.')}>
            {(app.progress || []).map((item) => (
              <DocumentItem key={item.code} item={item} app={app} staff={staff} busy={busy} onPreview={onPreview} onDownload={onDownload} onUpload={uploadDoc} onReview={reviewDoc} />
            ))}
            {app.documents?.some((doc) => doc.status === 'SUPERSEDED') && (
              <p className="muted" style={{ fontSize: 12, marginTop: 10 }}>{t('Older versions are kept in the document history below.')}</p>
            )}
            {app.documents?.length > 0 && (
              <div style={{ marginTop: 12 }}>
                <span className="mini-label">{t('File history')}</span>
                {app.documents.map((doc) => (
                  <div key={doc.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '4px 0', fontSize: 12, flexWrap: 'wrap' }}>
                    <code>{doc.requirement}</code><span>v{doc.version}</span><span>{doc.filename}</span><Badge tone={DOC_TONE[doc.status] || 'neutral'}>{t(DOC_STATUS[doc.status]?.label || doc.status)}</Badge>
                    <span className="muted">{relative(doc.uploadedAt)}</span>
                    <Button size="sm" variant="ghost" onClick={() => onPreview(`/documents/${doc.id}/file?preview=1`, doc.filename)}>{t('Preview')}</Button>
                    <Button size="sm" variant="ghost" onClick={() => onDownload(`/documents/${doc.id}/file`, doc.filename)}>{t('Download')}</Button>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <Panel title={t('Payments')} subtitle={t('The institution confirms every payment by hand. A screenshot does not count as a confirmed payment.')}>
            {!app.payments?.length && <Empty title={t('No payment requests yet')} icon="inbox"><p className="muted">{staff ? t('Request the application fee after the pre-admission notice is issued.') : t('The admissions office will send payment instructions here.')}</p></Empty>}
            {(app.payments || []).map((payment) => (
              <div key={payment.id} style={{ padding: '12px 0', borderBottom: '1px solid var(--line, rgba(127,127,127,.18))' }}>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <strong>{t(PAY_KIND[payment.kind] || payment.kind.replace(/_/g, ' '))}</strong>
                  <Badge tone={payment.status === 'CONFIRMED' ? 'lime' : payment.status === 'REJECTED' ? 'red' : 'amber'}>{t(PAY_LABEL[payment.status] || payment.status)}</Badge>
                  <span style={{ marginLeft: 'auto', fontWeight: 700 }}>{payment.currency} {payment.amount}</span>
                </div>
                <p style={{ fontSize: 13, margin: '6px 0' }}>{t(payment.purpose)}</p>
                <p className="muted" style={{ fontSize: 12 }}>
                  {t('Due {date}', { date: day(payment.dueOn) })}
                  {payment.feeSnapshot?.payable ? ` · ${t('Tuition {tuition}, scholarship {scholarship}, payable {payable} per {period}', {
                    tuition: payment.feeSnapshot.tuition, scholarship: payment.feeSnapshot.scholarship,
                    payable: payment.feeSnapshot.payable, period: payment.feeSnapshot.period || t('year'),
                  })}` : ''}
                </p>
                {payment.instructions?.beneficiary && (
                  <div style={{ background: 'var(--well, rgba(127,127,127,.08))', borderRadius: 10, padding: 10, margin: '8px 0', fontSize: 12 }}>
                    <Row label={t('Beneficiary')}>{payment.instructions.beneficiary}</Row>
                    <Row label={t('Bank')}>{payment.instructions.bankName} {payment.instructions.branch ? `· ${payment.instructions.branch}` : ''}</Row>
                    <Row label={t('Account')}>{payment.instructions.accountNumber}{payment.instructions.swift ? ` · SWIFT ${payment.instructions.swift}` : ''}</Row>
                    <Row label={t('Reference')}>{payment.instructions.paymentReference || app.ref}</Row>
                    <Row label={t('Finance contact')}>{payment.instructions.financeContact}</Row>
                    {payment.instructions.extraInstructions && <Row label={t('Instructions')}>{payment.instructions.extraInstructions}</Row>}
                  </div>
                )}
                {payment.rejectReason && <p style={{ fontSize: 12, color: 'var(--danger, #c0392b)' }}>{t('Rejected')}: {payment.rejectReason}</p>}
                {(payment.submissions || []).map((submission) => (
                  <div key={submission.id} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', fontSize: 12, padding: '3px 0' }}>
                    <Badge tone={submission.status === 'CONFIRMED' ? 'lime' : submission.status === 'REJECTED' ? 'red' : 'blue'}>{t(PAY_LABEL[submission.status] || submission.status)}</Badge>
                    <span>{t('ref {reference} · paid {date}', { reference: submission.reference || '—', date: day(submission.paidOn) })}{submission.amount ? ` · ${submission.amount}` : ''}</span>
                    <span className="muted">{relative(submission.submittedAt)}</span>
                    <Button size="sm" variant="ghost" onClick={() => onPreview(`/payments/${payment.id}/proof/file?preview=1&submissionId=${submission.id}`, submission.filename)}>{t('Preview proof')}</Button>
                    <Button size="sm" variant="ghost" onClick={() => onDownload(`/payments/${payment.id}/proof/file?submissionId=${submission.id}`, submission.filename)}>{t('Download')}</Button>
                  </div>
                ))}
                <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                  {!staff && proofOpen(payment) && <Button size="sm" onClick={() => { setProofFor(payment); setProof({ reference: '', paidOn: new Date().toISOString().slice(0, 10), amount: String(payment.amount), note: '', file: null }) }}>{t('Upload payment proof')}</Button>}
                  {staff && payment.status === 'PROOF_SUBMITTED' && <Button size="sm" onClick={() => confirmPayment(payment)} disabled={busy}>{t('Confirm payment')}</Button>}
                  {staff && payment.status === 'PROOF_SUBMITTED' && <Button size="sm" variant="ghost" onClick={() => { setRejectFor(payment); setRejectReason('') }}>{t('Reject payment')}</Button>}
                </div>
              </div>
            ))}
            {staff && ['PRE_ADMISSION_ISSUED', 'PAYMENT_REQUIRED', 'JW202_PROCESSING', 'JW202_ISSUED', 'ADMISSION_NOTICE_ISSUED', 'PROVINCIAL_REVIEW', 'AWAITING_ARRIVAL', 'ARRIVED', 'REGISTRATION_PENDING'].includes(app.status) && (
              <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                <Field label={t('New payment request')}>
                  <Select value={payKind} onChange={(e) => setPayKind(e.target.value)}>
                    <option value="APPLICATION_FEE">{t('Application fee (RMB 1,000)')}</option>
                    <option value="TUITION_STAGE1">{t('First 1.5 years (undergraduate)')}</option>
                    <option value="TUITION_FINAL">{t('Tuition')}</option>
                    <option value="OTHER">{t('Other amount')}</option>
                  </Select>
                </Field>
                <Field label={t('Amount (optional)')}><Input type="number" min="0" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} placeholder={t('From fee schedule')} style={{ width: 150 }} /></Field>
                <Field label={t('Due date')}><Input type="date" value={payDue} onChange={(e) => setPayDue(e.target.value)} /></Field>
                <Button onClick={requestPayment} disabled={busy}>{t('Send payment request')}</Button>
              </div>
            )}
          </Panel>

          {(app.progress?.length > 0) && staff && (noticeReady.PRE_ADMISSION || noticeReady.ADMISSION || noticeReady.JW202) && (
            <Panel title={t('Issue an official document')} subtitle={t('Generate the official template with this student\'s details, or upload a signed PDF or image. Every issue creates a new version and notifies the agency.')}>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                <Field label={t('Document')}>
                  <Select value={noticeType} onChange={(e) => setNoticeType(e.target.value)}>
                    {noticeReady.PRE_ADMISSION && <option value="PRE_ADMISSION">{t('Pre-admission notice (valid 15 days)')}</option>}
                    {noticeReady.ADMISSION && <option value="ADMISSION">{t('Official admission notice')}</option>}
                    {noticeReady.JW202 && <option value="JW202">JW202</option>}
                  </Select>
                </Field>
                {noticeType === 'JW202' && (
                  <Field label={t('JW202 stage')}>
                    <Select value={nextJwStage} onChange={(e) => setNoticeStage(e.target.value)}>
                      <option value="JW202_STAGE_1">{t('Stage 1 — 0.5-year Chinese language stage')}</option>
                      {app.jw202?.stages > 1 && <option value="JW202_STAGE_2">{t('Stage 2 — four-year undergraduate stage')}</option>}
                    </Select>
                  </Field>
                )}
                {noticeType === 'PRE_ADMISSION' && <Field label={t('Expiry date (optional)')}><Input type="date" value={noticeExpiry} onChange={(e) => setNoticeExpiry(e.target.value)} /></Field>}
                {noticeType !== 'JW202' && <Button onClick={generateNotice} disabled={busy}>{busy ? t('Loading…') : t('Generate from template')}</Button>}
                <FileButton label={noticeType === 'JW202' ? t('Choose file and issue') : t('Upload signed file')} variant={noticeType === 'JW202' ? 'primary' : 'ghost'} accept=".pdf,.jpg,.jpeg,.png" disabled={busy} onFile={uploadNotice} />
              </div>
              {noticeType === 'JW202' && app.jw202?.stages > 1 && <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>{t('Stage 2 needs the first 1.5-year payment confirmed. If Stage 1 is not issued yet, Stage 1 is uploaded first and the first payment request is created automatically.')}</p>}
            </Panel>
          )}

          <Panel title={t('Official documents')} subtitle={t('Issued documents are visible to the agency and linked to this student only.')}>
            {!notices.length && <Empty title={t('No official documents yet')} icon="inbox"><p className="muted">{t('Pre-admission, admission and JW202 documents appear here once issued.')}</p></Empty>}
            {notices.map((notice) => {
              const left = daysLeft(notice.expiresOn)
              const badge = notice.type === 'PRE_ADMISSION' ? t('Pre-admission') : notice.type === 'ADMISSION' ? t('Admission notice') : notice.stage === 'JW202_STAGE_2' ? t('JW202 Stage 2') : notice.stage === 'JW202_STAGE_1' ? t('JW202 Stage 1') : 'JW202'
              return (
                <div key={notice.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '7px 0', flexWrap: 'wrap', fontSize: 13 }}>
                  <Badge tone="blue">{badge}</Badge>
                  <span>{notice.filename}</span><span className="muted">v{notice.version} · {day(notice.issueDate || notice.issuedAt)}</span>
                  {notice.expiresOn && <span className={left < 0 ? 'muted' : ''} style={{ fontSize: 12, color: left >= 0 && left <= 3 ? 'var(--amber, #b7791f)' : undefined }}>{left < 0 ? t('expired {date}', { date: day(notice.expiresOn) }) : t('valid to {date} ({days} days left)', { date: day(notice.expiresOn), days: left })}</span>}
                  <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                    <Button size="sm" variant="ghost" onClick={() => onPreview(`/notices/${notice.id}/file`, notice.filename)}>{t('Preview')}</Button>
                    <Button size="sm" variant="ghost" onClick={() => onDownload(`/notices/${notice.id}/file`, notice.filename)}>{t('Download')}</Button>
                  </span>
                </div>
              )
            })}
          </Panel>

          {staff && ['PROVINCIAL_REVIEW', 'JW202_PROCESSING', 'JW202_ISSUED', 'AWAITING_ARRIVAL', 'ARRIVED', 'REGISTRATION_PENDING', 'REGISTERED'].includes(app.status) && (
            <Panel title={t('Provincial review, arrival and registration')} subtitle={t('Physical arrival is recorded separately from full registration.')}>
              {app.status === 'PROVINCIAL_REVIEW' && (
                <div style={{ display: 'grid', gap: 8 }}>
                  <p className="muted" style={{ fontSize: 13 }}>{t('Record the decision of the provincial education authority.')}</p>
                  <TextArea placeholder={t('Note or rejection reason')} value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
                  <div style={{ display: 'flex', gap: 8 }}>
                    <Button onClick={() => provincial('APPROVED')} disabled={busy}>{t('Provincial review approved')}</Button>
                    <Button variant="danger" onClick={() => provincial('REJECTED')} disabled={busy || !note.trim()}>{t('Rejected')}</Button>
                  </div>
                </div>
              )}
              {['JW202_PROCESSING', 'JW202_ISSUED', 'AWAITING_ARRIVAL'].includes(app.status) && (
                <p style={{ fontSize: 13 }}>
                  JW202: {app.jw202Stage1IssuedAt ? t('Stage 1 issued {date}', { date: day(app.jw202Stage1IssuedAt) }) : t('Stage 1 not issued')}
                  {app.jw202?.stages > 1 ? ` · ${t('Stage 2')} ${app.jw202Stage2IssuedAt ? t('issued {date}', { date: day(app.jw202Stage2IssuedAt) }) : t('not issued')}` : ''}.
                </p>
              )}
              {app.status === 'JW202_ISSUED' && <Button variant="ghost" size="sm" disabled={busy} onClick={() => run(() => api.post(`/applications/${id}/transition`, { to: 'AWAITING_ARRIVAL', note: 'Awaiting student arrival' }), 'Marked as awaiting arrival')}>{t('Mark awaiting arrival')}</Button>}
              {['JW202_ISSUED', 'AWAITING_ARRIVAL'].includes(app.status) && (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end', marginTop: 10 }}>
                  <Field label={t('Arrival date')}><Input type="date" value={arrival.arrivedOn} onChange={(e) => setArrival({ ...arrival, arrivedOn: e.target.value })} /></Field>
                  <Field label={t('Note')}><Input value={arrival.note} onChange={(e) => setArrival({ ...arrival, note: e.target.value })} placeholder={t('Where and when the student reported')} style={{ minWidth: 220 }} /></Field>
                  <Button onClick={confirmArrival} disabled={busy}>{t('Confirm arrival')}</Button>
                </div>
              )}
              {['ARRIVED', 'REGISTRATION_PENDING', 'REGISTERED'].includes(app.status) && (
                <div style={{ marginTop: 8 }}>
                  <p className="muted" style={{ fontSize: 12 }}>
                    {t('Arrived {date}', { date: day(app.arrivedAt) })}{app.arrivalNote ? ` · ${app.arrivalNote}` : ''}{app.registeredAt ? ` · ${t('Registered {date}', { date: day(app.registeredAt) })}` : ''}
                  </p>
                  {(app.registration?.required || []).map((item) => (
                    <label key={item.key} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '4px 0', fontSize: 13 }}>
                      <input type="checkbox" checked={Boolean(checklist[item.key])} disabled={busy || app.status === 'REGISTERED'} onChange={(e) => setCheck(item.key, e.target.checked)} />
                      <span>{t(item.label)}</span>
                    </label>
                  ))}
                  <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    <Input placeholder={t('Registration remark')} value={regNote} onChange={(e) => setRegNote(e.target.value)} style={{ minWidth: 240 }} />
                    {app.status !== 'REGISTERED' && <Button onClick={completeRegistration} disabled={busy}>{t('Mark student registered')}</Button>}
                  </div>
                </div>
              )}
            </Panel>
          )}
        </div>

        <div style={{ display: 'grid', gap: 18 }}>
          <Panel title={t('Arrival deadline')} subtitle={t('Plan your travel so you arrive on or before this date.')}>
            {app.arrivalExpectedOn ? (
              <div style={{ display: 'grid', gap: 6 }}>
                <strong style={{ fontSize: 18 }}>{day(app.arrivalExpectedOn)}</strong>
                {app.arrivedAt ? (
                  <span className="muted" style={{ fontSize: 12 }}>{t('Arrived {date}', { date: day(app.arrivedAt) })}</span>
                ) : (
                  <span className="muted" style={{ fontSize: 12 }}>
                    {daysLeft(app.arrivalExpectedOn) < 0
                      ? t('Deadline passed {date}', { date: day(app.arrivalExpectedOn) })
                      : t('{days} days left', { days: daysLeft(app.arrivalExpectedOn) })}
                  </span>
                )}
              </div>
            ) : (
              <p className="muted" style={{ fontSize: 13 }}>
                {staff ? t('No arrival deadline set.') : t('The admissions office will set your arrival deadline.')}
              </p>
            )}
            {staff && !['REGISTERED', 'DECLINED', 'WITHDRAWN'].includes(app.status) && (
              <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                <Field label={t('Arrival deadline')}>
                  <Input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
                </Field>
                <Button size="sm" onClick={saveDeadline} disabled={busy || !deadline}>{t('Set deadline')}</Button>
              </div>
            )}
          </Panel>
          <Panel title={t('Progress')} subtitle={t('One timeline for every stage and decision.')}>
            {(app.events || []).slice(0, 40).map((event) => (
              <div key={event.id} style={{ padding: '7px 0', borderBottom: '1px solid var(--line, rgba(127,127,127,.14))' }}>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between', fontSize: 13 }}>
                  <strong>{t(event.action)}</strong><span className="muted" style={{ fontSize: 11 }} title={dateTime(event.at)}>{relative(event.at)}</span>
                </div>
                <p className="muted" style={{ fontSize: 12, margin: '2px 0 0' }}>{event.actor} · {roleLabel(event.role, t)}{event.note ? ` · ${t(event.note)}` : ''}</p>
              </div>
            ))}
          </Panel>
          <Panel title={t('Next steps')} subtitle={t('Only steps that match the current stage are shown.')}>
            <Row label={t('Status')}>{t(app.statusLabel)}</Row>
            <Row label={t('Documents')}>
              {t('{accepted} of {required} required accepted', {
                accepted: (app.progress || []).filter((p) => p.required && p.document?.status === 'ACCEPTED').length,
                required: (app.progress || []).filter((p) => p.required).length,
              })}
            </Row>
            {app.quota && <Row label={t('Seat availability')}>{t('{available} available ({reserved} reserved, {consumed} taken)', { available: app.quota.available, reserved: app.quota.reserved, consumed: app.quota.consumed })}</Row>}
            {staff && app.status === 'PRE_ADMISSION_ISSUED' && <p className="muted" style={{ fontSize: 12 }}>{t('Request the RMB 1,000 application fee in the Payments section.')}</p>}
            {staff && app.status === 'PAYMENT_SUBMITTED' && <p className="muted" style={{ fontSize: 12 }}>{t('Review the payment proof in the Payments section.')}</p>}
            {staff && ['INITIAL_ACCEPTED'].includes(app.status) && <p className="muted" style={{ fontSize: 12 }}>{t('Upload the pre-admission notice in the official documents section.')}</p>}
            {staff && app.status === 'ADMISSION_APPROVED' && <p className="muted" style={{ fontSize: 12 }}>{t('Upload the official admission notice.')}</p>}
            {staff && app.status === 'JW202_PROCESSING' && app.jw202?.stages > 1 && !app.jw202Stage1IssuedAt && <p className="muted" style={{ fontSize: 12 }}>{t('Upload JW202 Stage 1. The first 1.5-year payment request is created automatically.')}</p>}
            {staff && app.status === 'JW202_PROCESSING' && app.jw202Stage1IssuedAt && !app.jw202Stage2IssuedAt && <p className="muted" style={{ fontSize: 12 }}>{t('Confirm the first 1.5-year payment, then upload JW202 Stage 2.')}</p>}
            {!staff && app.status === 'DRAFT' && <p className="muted" style={{ fontSize: 12 }}>{t('Complete the student details, upload the checklist documents and submit.')}</p>}
            {!staff && proofOpen(activePayment || {}) && activePayment && <p className="muted" style={{ fontSize: 12 }}>{t('Pay {currency} {amount} and upload the proof in the Payments section.', { currency: activePayment.currency, amount: activePayment.amount })}</p>}
          </Panel>
        </div>
      </div>

      <Modal open={Boolean(action)} onClose={() => setAction(null)} title={action === 'WITHDRAWN' ? t('Withdraw application') : t('Update status')} subtitle={app.ref} size="sm"
        footer={<><Button variant="ghost" onClick={() => setAction(null)}>{t('Cancel')}</Button><Button onClick={doTransition} disabled={busy || (NOTE_REQUIRED.has(action) && !note.trim())}>{t('Confirm')}</Button></>}>
        {NOTE_REQUIRED.has(action) ? <Field label={t('Reason or note (required)')} required><TextArea rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          : <Field label={t('Note (optional)')}><TextArea rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></Field>}
      </Modal>

      <Modal open={Boolean(proofFor)} onClose={() => setProofFor(null)} title={t('Submit payment proof')} subtitle={proofFor ? `${t(PAY_KIND[proofFor.kind] || proofFor.kind.replace(/_/g, ' '))} · ${proofFor.currency} ${proofFor.amount}` : ''} size="sm"
        footer={<><Button variant="ghost" onClick={() => setProofFor(null)}>{t('Cancel')}</Button><Button onClick={submitProof} disabled={busy || !proof.file || !proof.reference.trim()}>{t('Submit for verification')}</Button></>}>
        <Field label={t('Payment reference')} required><Input value={proof.reference} onChange={(e) => setProof({ ...proof, reference: e.target.value })} /></Field>
        <Field label={t('Payment date')} required><Input type="date" value={proof.paidOn} onChange={(e) => setProof({ ...proof, paidOn: e.target.value })} /></Field>
        <Field label={t('Amount paid')}><Input type="number" value={proof.amount} onChange={(e) => setProof({ ...proof, amount: e.target.value })} /></Field>
        <Field label={t('Note')}><Input value={proof.note} onChange={(e) => setProof({ ...proof, note: e.target.value })} /></Field>
        <Field label={t('Screenshot or receipt (PDF, JPG, PNG)')} required><Input type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setProof({ ...proof, file: e.target.files?.[0] || null })} /></Field>
      </Modal>

      <Modal open={Boolean(rejectFor)} onClose={() => setRejectFor(null)} title={t('Reject payment')} subtitle={t('The agency sees this reason.')} size="sm"
        footer={<><Button variant="ghost" onClick={() => setRejectFor(null)}>{t('Cancel')}</Button><Button variant="danger" onClick={rejectPayment} disabled={busy || !rejectReason.trim()}>{t('Reject payment')}</Button></>}>
        <Field label={t('Reason (required)')} required><TextArea rows={3} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} /></Field>
      </Modal>

      <PreviewModal preview={preview} onClose={() => { if (preview?.url) URL.revokeObjectURL(preview.url); setPreview(null) }} />
    </div>
  )
}
