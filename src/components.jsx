import React, { useState } from 'react'
import { useI18n } from './i18n.jsx'
import { STATE_META, DOC_STATUS } from './data.js'
import { Badge, Icon, Modal, Button, Popover } from './ui.jsx'

export function LanguageMenu({ className = '' }) {
  const [open, setOpen] = useState(false)
  const { locale, setLocale, locales, t } = useI18n()
  const current = locales.find((item) => item.code === locale)
  const main = locales.filter((item) => item.primary)
  const extra = locales.filter((item) => !item.primary)
  const row = (item) => (
    <button
      key={item.code}
      type="button"
      className={`menu__item ${locale === item.code ? 'is-checked' : ''}`}
      role="menuitemradio"
      aria-checked={locale === item.code}
      onClick={() => { setLocale(item.code); setOpen(false) }}
    >
      <span className="lang-row__code">{item.short}</span>
      <span>{item.label}</span>
      {locale === item.code && <Icon name="check" size={14} />}
    </button>
  )
  return (
    <div className={`top__pop lang-menu ${className}`}>
      <button
        type="button"
        className={`ibtn ibtn--glass lang-btn ${open ? 'is-active' : ''}`}
        aria-label={t('Language')}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name="globe" />
        <span className="lang-btn__code">{current?.short || 'EN'}</span>
      </button>
      <Popover open={open} onClose={() => setOpen(false)} className="pop--lang">
        <header className="pop__head">
          <div>
            <h3>{t('Language')}</h3>
            <span className="pop__sub">{t('English and Chinese are fully translated. Extra languages fall back to English for missing text.')}</span>
          </div>
        </header>
        <div className="menu__panel" role="menu">
          <span className="mini-label">{t('Main languages')}</span>
          {main.map(row)}
          <span className="mini-label">{t('Extra languages')}</span>
          {extra.map(row)}
        </div>
      </Popover>
    </div>
  )
}

export function PageHead({ eyebrow, title, description, actions, meta }) {
  return (
    <header className="page-head">
      <div className="page-head__main">
        {eyebrow && <span className="eyebrow"><span className="pulse__dot" />{eyebrow}</span>}
        <h1>{title}</h1>
        {description && <p>{description}</p>}
        {meta && <div className="page-head__meta">{meta}</div>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  )
}

export function StatusPill({ status, short = false }) {
  const { t } = useI18n()
  const meta = STATE_META[status]
  if (!meta) return <Badge>{status}</Badge>
  return <Badge tone={meta.tone} dot>{t(short ? meta.short : meta.label)}</Badge>
}

export function DocStatusPill({ status }) {
  const { t } = useI18n()
  const meta = DOC_STATUS[status]
  if (!meta) return <Badge>{status}</Badge>
  return <Badge tone={meta.tone}>{t(meta.label)}</Badge>
}

export function Loading({ label }) {
  const { t } = useI18n()
  return (
    <div className="state-card">
      <span className="spinner" aria-hidden="true" />
      <p>{label || t('Loading…')}</p>
    </div>
  )
}

export function ErrorState({ error, onRetry }) {
  const { t } = useI18n()
  return (
    <div className="state-card state-card--error">
      <Icon name="alert" size={22} />
      <strong>{t('Something went wrong.')}</strong>
      <p>{error?.message || String(error || '')}</p>
      {onRetry && <Button variant="soft" size="sm" icon="refresh" onClick={onRetry}>{t('Try again')}</Button>}
    </div>
  )
}

export function EmptyState({ icon = 'inbox', title, children, action }) {
  return (
    <div className="empty">
      <span className="empty__icon"><Icon name={icon} size={22} /></span>
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {action}
    </div>
  )
}

export function DataTable({ columns, rows, empty, rowKey = (row) => row.id, onRowClick }) {
  if (!rows?.length) return empty || null
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>{columns.map((column) => <th key={column.key} className={column.className || ''}>{column.label}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={rowKey(row)}
              className={onRowClick ? 'is-clickable' : ''}
              onClick={onRowClick ? (event) => {
                if (event.target.closest('button, a, input, select')) return
                onRowClick(row)
              } : undefined}
            >
              {columns.map((column) => (
                <td key={column.key} className={column.className || ''} data-label={column.label}>
                  {column.render ? column.render(row) : row[column.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function Pagination({ page, pageSize, total, onPage }) {
  const { t } = useI18n()
  if (total <= pageSize) return null
  const from = (page - 1) * pageSize + 1
  const to = Math.min(total, page * pageSize)
  return (
    <div className="pagination">
      <span className="muted">{t('Showing {from}–{to} of {total}', { from, to, total })}</span>
      <div className="row-gap">
        <Button variant="ghost" size="sm" icon="arrowLeft" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          {t('Previous')}
        </Button>
        <span className="pagination__page">{page}</span>
        <Button variant="ghost" size="sm" iconRight="arrowRight" disabled={to >= total} onClick={() => onPage(page + 1)}>
          {t('Next')}
        </Button>
      </div>
    </div>
  )
}

export function Tabs({ tabs, value, onChange }) {
  return (
    <div className="tabs-row" role="tablist">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={value === tab.id}
          className={`tabs-row__btn ${value === tab.id ? 'is-on' : ''}`}
          onClick={() => onChange(tab.id)}
        >
          {tab.label}
          {tab.count !== undefined && <span className="tabs-row__count">{tab.count}</span>}
        </button>
      ))}
    </div>
  )
}

export function DetailRow({ label, children, mono }) {
  return (
    <div className="detail-row">
      <span className="detail-row__label">{label}</span>
      <span className={`detail-row__value ${mono ? 'mono' : ''}`}>{children || '—'}</span>
    </div>
  )
}

export function ConfirmDialog({ open, title, description, confirmLabel, tone = 'primary', busy, onConfirm, onClose, children }) {
  const { t } = useI18n()
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      subtitle={description}
      size="sm"
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>{t('Cancel')}</Button>
          <Button variant={tone} onClick={onConfirm} disabled={busy}>{busy ? t('Loading…') : confirmLabel || t('Confirm')}</Button>
        </>
      )}
    >
      {children}
    </Modal>
  )
}

export function Notice({ tone = 'info', children }) {
  return <div className={`inline-note inline-note--${tone}`}>{children}</div>
}

export function FilePicker({ label, accept, onFile, disabled, hint }) {
  const { t } = useI18n()
  const [name, setName] = useState('')
  return (
    <label className={`filepicker ${disabled ? 'is-disabled' : ''}`}>
      <input
        type="file"
        accept={accept || '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png'}
        disabled={disabled}
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (!file) return
          setName(file.name)
          onFile?.(file)
        }}
      />
      <span className="filepicker__icon"><Icon name="upload" size={17} /></span>
      <span className="filepicker__body">
        <strong>{name || label || t('Choose file')}</strong>
        <small>{hint || t('File must be PDF, JPEG or PNG.')}</small>
      </span>
    </label>
  )
}
