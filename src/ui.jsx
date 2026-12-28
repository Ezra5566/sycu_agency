import React, { useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import { STATE_META } from './data.js'
import { useI18n } from './i18n.jsx'

/* --------------------------------- icons --------------------------------- */

const PATHS = {
  cap: (
    <>
      <path d="M3 9.5 12 5l9 4.5-9 4.5z" />
      <path d="M7 11.7V16c0 1.4 2.2 2.6 5 2.6s5-1.2 5-2.6v-4.3M21 9.5V15" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3.2 5 6v5.6c0 4.1 2.8 7.4 7 9.2 4.2-1.8 7-5.1 7-9.2V6z" />
      <path d="m9 12 2.2 2.2L15.4 10" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M2.8 19.5a6.2 6.2 0 0 1 12.4 0M16.4 5.2a3 3 0 0 1 0 5.7M18 19.5a6 6 0 0 0-2.2-4.6" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4 4" />
    </>
  ),
  bell: (
    <>
      <path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z" />
      <path d="M10 20.5a2 2 0 0 0 4 0" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  arrowRight: <path d="M5 12h14m-6-6 6 6-6 6" />,
  arrowLeft: <path d="M19 12H5m6-6-6 6 6 6" />,
  arrowUpRight: <path d="M7 17 17 7M8.5 7H17v8.5" />,
  check: <path d="m4.5 12.5 5 5 10-11" />,
  x: <path d="m6 6 12 12M18 6 6 18" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="8.2" />
      <path d="M12 7.5V12l3.2 2" />
    </>
  ),
  file: (
    <>
      <path d="M6 3.5h7l5 5V20a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 20z" />
      <path d="M13 3.5v5h5M9 13h6M9 16.5h4" />
    </>
  ),
  upload: <path d="M12 16.5V5M7 9.5 12 4.5l5 5M5 15v3.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V15" />,
  download: <path d="M12 4v11.5m-5-4 5 5 5-5M5 15v3.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V15" />,
  send: (
    <>
      <path d="M20.5 3.5 3.5 10.6l6.6 2.8 2.8 6.6z" />
      <path d="m10.1 13.4 4.2-4.2" />
    </>
  ),
  sparkle: <path d="M12 3.5 13.7 9l5.5 1.7-5.5 1.7L12 18l-1.7-5.6L4.8 10.7 10.3 9z" />,
  alert: (
    <>
      <path d="M12 4 3 20h18z" />
      <path d="M12 9.5V14M12 17h.01" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="8.3" />
      <path d="M3.7 12h16.6M12 3.7c2.3 2.3 3.4 5.1 3.4 8.3S14.3 18 12 20.3C9.7 18 8.6 15.2 8.6 12S9.7 6 12 3.7Z" />
    </>
  ),
  calendar: (
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="3" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10.5" width="14" height="10" rx="2.6" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5M12 14.5v2.5" />
    </>
  ),
  unlock: (
    <>
      <rect x="5" y="10.5" width="14" height="10" rx="2.6" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 6.6-1.6M12 14.5v2.5" />
    </>
  ),
  eye: (
    <>
      <path d="M2.5 12S6 5.8 12 5.8 21.5 12 21.5 12 18 18.2 12 18.2 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  eyeOff: (
    <>
      <path d="M4 4l16 16M10 6.2A9.6 9.6 0 0 1 12 6c6 0 9.5 6 9.5 6a16 16 0 0 1-3.2 3.7M6.6 7.4A16.4 16.4 0 0 0 2.5 12S6 18 12 18a9 9 0 0 0 3.4-.7" />
      <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
    </>
  ),
  refresh: <path d="M20 11.5A8 8 0 1 0 12 20a8 8 0 0 0 6.8-3.8M20 4.5v6.2h-6.2" />,
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="m12 2.9 2 2.1 2.9-.4.7 2.8 2.6 1.4-1 2.8 1 2.8-2.6 1.4-.7 2.8-2.9-.4-2 2.1-2-2.1-2.9.4-.7-2.8-2.6-1.4 1-2.8-1-2.8 2.6-1.4.7-2.8 2.9.4Z" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M18.7 5.3l-1.4 1.4M6.7 17.3l-1.4 1.4" />
    </>
  ),
  moon: <path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10Z" />,
  book: <path d="M4 4.5h5.5a3.5 3.5 0 0 1 3.5 3.5v12a2.5 2.5 0 0 0-2.5-2.5H4zM20 4.5h-5.5A3.5 3.5 0 0 0 11 8v12a2.5 2.5 0 0 1 2.5-2.5H20z" />,
  passport: (
    <>
      <rect x="4.5" y="3" width="15" height="18" rx="2.4" />
      <circle cx="12" cy="11" r="3.2" />
      <path d="M8.8 17h6.4M9 3v1.8M15 3v1.8" />
    </>
  ),
  chart: <path d="M4 19.5V16M9.3 19.5V11M14.7 19.5V7.5M20 19.5V4.5" />,
  inbox: (
    <>
      <path d="M4 13.5 6.3 6a2 2 0 0 1 1.9-1.4h7.6A2 2 0 0 1 17.7 6l2.3 7.5V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" />
      <path d="M4 13.5h4.5l1.5 2.5h4l1.5-2.5H20" />
    </>
  ),
  chevronDown: <path d="m6 9 6 6 6-6" />,
  chevronRight: <path d="m9 6 6 6-6 6" />,
  dots: (
    <>
      <circle cx="5.5" cy="12" r="1.4" />
      <circle cx="12" cy="12" r="1.4" />
      <circle cx="18.5" cy="12" r="1.4" />
    </>
  ),
  mail: (
    <>
      <rect x="3" y="5.5" width="18" height="13" rx="2.6" />
      <path d="m4.5 7.5 7.5 5.4 7.5-5.4" />
    </>
  ),
  building: (
    <>
      <path d="M4 21V5.5A1.5 1.5 0 0 1 5.5 4h7A1.5 1.5 0 0 1 14 5.5V21M14 10h4.5A1.5 1.5 0 0 1 20 11.5V21M2.5 21h19" />
      <path d="M7 8h4M7 12h4M7 16h4M17 14h.01M17 17.5h.01" />
    </>
  ),
  flag: <path d="M5 21V4M5 4.5h11l-2 3.5 2 3.5H5" />,
  filter: <path d="M4 6h16l-6 7v6l-4-2v-4z" />,
  logout: <path d="M9 4.5H5.5A1.5 1.5 0 0 0 4 6v12a1.5 1.5 0 0 0 1.5 1.5H9M15 8l4 4-4 4M9 12h10" />,
  user: (
    <>
      <circle cx="12" cy="8" r="3.6" />
      <path d="M4.5 20.5a7.5 7.5 0 0 1 15 0" />
    </>
  ),
  key: (
    <>
      <circle cx="8" cy="8" r="4" />
      <path d="m11 11 8 8M15.5 15.5l2-2M18 18l2-2" />
    </>
  ),
  wallet: (
    <>
      <path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3H4z" />
      <rect x="4" y="7.5" width="16" height="12" rx="2.4" />
      <path d="M16 13h.01" />
    </>
  ),
  phone: (
    <>
      <rect x="7" y="2.5" width="10" height="19" rx="2.4" />
      <path d="M11 18.5h2" />
    </>
  ),
  pin: (
    <>
      <path d="M12 21s6.4-6.1 6.4-11a6.4 6.4 0 1 0-12.8 0C5.6 14.9 12 21 12 21Z" />
      <circle cx="12" cy="10" r="2.2" />
    </>
  ),
  star: <path d="m12 3.6 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.8 1-5.8-4.3-4.1 5.9-.9z" />,
  zap: <path d="M13.2 3 5 13.4h5.2L9.8 21 18.5 10h-5.4z" />,
  layers: (
    <>
      <path d="m12 3 9 5-9 5-9-5z" />
      <path d="m3 13 9 5 9-5M3 17.5l9 5 9-5" />
    </>
  ),
  stamp: (
    <>
      <path d="M6 20.5h12M5 17.5h14M8 17.5c0-3 1.3-4.2 1.5-6 .1-1.1-.7-1.7-.7-3a3.2 3.2 0 0 1 6.4 0c0 1.3-.8 1.9-.7 3 .2 1.8 1.5 3 1.5 6z" />
    </>
  ),
  scan: (
    <>
      <path d="M4 8.5V6a2 2 0 0 1 2-2h2.5M15.5 4H18a2 2 0 0 1 2 2v2.5M20 15.5V18a2 2 0 0 1-2 2h-2.5M8.5 20H6a2 2 0 0 1-2-2v-2.5M4 12h16" />
    </>
  ),
  message: <path d="M4 5.5h16v10H9l-5 4z" />,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  external: <path d="M14 4h6v6M20 4l-8 8M18 14v5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 19V8a1.5 1.5 0 0 1 1.5-1.5H10" />,
  history: (
    <>
      <path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1M3.5 4.5V9h4.5" />
      <path d="M12 8v4.4l3 1.8" />
    </>
  ),
  target: (
    <>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="12" cy="12" r=".9" />
    </>
  ),
  menu2: (
    <>
      <path d="M4 6h16M4 12h16M4 18h16" />
    </>
  ),
  sliders: (
    <>
      <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
      <circle cx="15" cy="7" r="2" />
      <circle cx="9" cy="17" r="2" />
    </>
  ),
  bookOpen: (
    <>
      <path d="M12 6.5C10.2 5 7.6 4.3 4 4.5v13c3.6-.2 6.2.5 8 2 1.8-1.5 4.4-2.2 8-2v-13c-3.6-.2-6.2.5-8 2Z" />
      <path d="M12 6.5v13" />
    </>
  ),
  help: (
    <>
      <circle cx="12" cy="12" r="8.3" />
      <path d="M9.6 9.4a2.5 2.5 0 1 1 3.6 2.3c-.8.4-1.2 1-1.2 1.8M12 17h.01" />
    </>
  ),
  copy: (
    <>
      <rect x="8.5" y="8.5" width="11" height="11" rx="2.2" />
      <path d="M15.5 8.5V6.2A2.2 2.2 0 0 0 13.3 4H6.2A2.2 2.2 0 0 0 4 6.2v7.1a2.2 2.2 0 0 0 2.2 2.2h2.3" />
    </>
  ),
  plug: (
    <>
      <path d="M9 3.5v5M15 3.5v5M7 8.5h10v3a5 5 0 0 1-10 0zM12 16.5v4" />
    </>
  ),
  route: (
    <>
      <circle cx="6" cy="6" r="2.4" />
      <circle cx="18" cy="18" r="2.4" />
      <path d="M8.4 6H14a3.5 3.5 0 0 1 0 7H9.5a3.5 3.5 0 0 0 0 7h6" />
    </>
  ),
  gauge: (
    <>
      <path d="M4 17a8 8 0 1 1 16 0" />
      <path d="M12 13.5 15.5 10" />
      <circle cx="12" cy="14" r="1" />
    </>
  ),
}

export function Icon({ name = 'sparkle', size = 18, className = '', strokeWidth = 1.7 }) {
  return (
    <svg
      className={`ico ${className}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {PATHS[name] || PATHS.sparkle}
    </svg>
  )
}

/* -------------------------------- primitives ------------------------------ */

export function Avatar({ name = '', initials, size = 36, tint = 0, icon }) {
  const text = initials || name.split(/\s+/).slice(0, 2).map((part) => part[0] || '').join('').toUpperCase()
  return (
    <span className={`avatar avatar--${tint % 4}`} style={{ width: size, height: size, fontSize: size * 0.34 }} aria-hidden="true">
      {icon ? <Icon name={icon} size={size * 0.44} /> : text}
    </span>
  )
}

export function Badge({ tone = 'neutral', children, dot = false }) {
  return (
    <span className={`badge badge--${tone}`}>
      {dot && <span className="badge__dot" />}
      {children}
    </span>
  )
}

export function Button({ variant = 'primary', size = 'md', icon, iconRight, children, className = '', ...props }) {
  return (
    <button type="button" className={`btn btn--${variant} btn--${size} ${className}`} {...props}>
      {icon && <Icon name={icon} size={size === 'sm' ? 14 : 16} />}
      {children}
      {iconRight && <Icon name={iconRight} size={size === 'sm' ? 14 : 16} />}
    </button>
  )
}

export function IconButton({ icon, label, className = 'ibtn--glass', size = 18, ...props }) {
  return (
    <button type="button" className={`ibtn ${className}`} aria-label={label} title={label} {...props}>
      <Icon name={icon} size={size} />
    </button>
  )
}

export function Panel({ title, subtitle, actions, children, className = '', bodyClass = '', footer }) {
  return (
    <section className={`panel ${className}`}>
      {(title || actions) && (
        <header className="panel__head">
          <div className="panel__titles">
            {title && <h2 className="panel__title">{title}</h2>}
            {subtitle && <p className="panel__sub">{subtitle}</p>}
          </div>
          {actions && <div className="panel__actions">{actions}</div>}
        </header>
      )}
      <div className={`panel__body ${bodyClass}`}>{children}</div>
      {footer && <div className="panel__footer">{footer}</div>}
    </section>
  )
}

export function Stat({ icon, label, value, note, tone = 'lime', action, spark }) {
  return (
    <article className="stat">
      <div className="stat__top">
        <span className={`stat__icon stat__icon--${tone}`}><Icon name={icon} size={18} /></span>
        {action}
      </div>
      <div className="stat__value">{value}</div>
      <div className="stat__label">{label}</div>
      {note && <div className="stat__note">{note}</div>}
      {spark && (
        <div className="stat__spark" aria-hidden="true">
          {spark.map((value, index) => (
            <span key={index} style={{ height: `${Math.max(14, value)}%` }} />
          ))}
        </div>
      )}
    </article>
  )
}

export function Progress({ value = 0, tone = 'accent', height }) {
  return (
    <span className={`progress progress--${tone}`} style={height ? { height } : undefined}>
      <span style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />
    </span>
  )
}

export function StateBadge({ state, short = false }) {
  const meta = STATE_META[state]
  if (!meta) return null
  return <Badge tone={meta.tone}>{short ? meta.short : meta.label}</Badge>
}

export function Seg({ options, value, onChange, label }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={`seg__btn ${value === option.value ? 'is-on' : ''}`}
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

export function Empty({ icon = 'inbox', title, children, action }) {
  return (
    <div className="empty">
      <span className="empty__icon"><Icon name={icon} size={22} /></span>
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {action}
    </div>
  )
}

export function SearchBox({ value, onChange, placeholder, onSubmit, className = '' }) {
  const { t } = useI18n()
  const label = placeholder || t('Search…')
  return (
    <label className={`search ${className}`}>
      <Icon name="search" size={16} />
      <input
        type="search"
        value={value}
        placeholder={label}
        aria-label={label}

        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && onSubmit) onSubmit(event.target.value)
        }}
      />
      {value && (
        <button type="button" aria-label={t('Clear search')} onClick={() => onChange('')}>
          <Icon name="x" size={14} />
        </button>
      )}
    </label>
  )
}

export function Field({ label, hint, required, children, className = '' }) {
  return (
    <label className={`field ${className}`}>
      <span className="field__label">
        {label}
        {required && <span className="field__req" aria-hidden="true"> *</span>}
      </span>
      {children}
      {hint && <span className="field__hint">{hint}</span>}
    </label>
  )
}

export function Input({ invalid, ...props }) {
  return <input className={`input ${invalid ? 'is-invalid' : ''}`} {...props} />
}

export function Select({ invalid, children, ...props }) {
  return <select className={`input input--select ${invalid ? 'is-invalid' : ''}`} {...props}>{children}</select>
}

export function TextArea({ invalid, ...props }) {
  return <textarea className={`input input--area ${invalid ? 'is-invalid' : ''}`} {...props} />
}

export function SourceChip({ doc }) {
  if (!doc) return null
  return (
    <span className="source-chip" title={`${doc.owner} · updated ${doc.updated}`}>
      <Icon name="bookOpen" size={12} />
      {doc.title}
    </span>
  )
}

/* --------------------------------- overlay -------------------------------- */

/* Overlays mount under #root instead of inside the route view: the view's
   entrance animation leaves a transform that would become their containing
   block and stretch them over the whole document. #root also keeps them
   inside the DOM translation layer. */
function Overlay({ onClose, className = '', children }) {
  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape') onClose?.()
    }
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = overflow
    }
  }, [onClose])

  return createPortal(
    <div
      className={`overlay ${className}`}
      role="presentation"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.() }}
    >
      {children}
    </div>,
    document.getElementById('root'),
  )
}

function useDismiss(open, onClose) {
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const onKey = (event) => {
      if (event.key === 'Escape') onClose?.()
    }
    const onDown = (event) => {
      if (ref.current && !ref.current.contains(event.target)) onClose?.()
    }
    window.addEventListener('keydown', onKey)
    const timer = setTimeout(() => document.addEventListener('click', onDown), 0)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('click', onDown)
    }
  }, [open, onClose])
  return ref
}

export function Popover({ open, onClose, children, className = '' }) {
  const ref = useDismiss(open, onClose)
  if (!open) return null
  return (
    <div ref={ref} className={`pop ${className}`} role="dialog">
      {children}
    </div>
  )
}

export function Modal({ open, onClose, title, subtitle, children, footer, size = 'md', eyebrow }) {
  const titleId = useId()
  const { t } = useI18n()
  if (!open) return null
  return (
    <Overlay onClose={onClose}>
      <div className={`modal modal--${size}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className="modal__head">
          <div>
            {eyebrow && <span className="eyebrow">{eyebrow}</span>}
            <h2 id={titleId}>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <IconButton icon="x" label={t('Close')} className="ibtn--plain" onClick={onClose} />
        </header>
        <div className="modal__body">{children}</div>
        {footer && <footer className="modal__foot">{footer}</footer>}
      </div>
    </Overlay>
  )
}

export function Drawer({ open, onClose, title, subtitle, eyebrow, children, footer }) {
  const { t } = useI18n()
  if (!open) return null
  return (
    <Overlay onClose={onClose} className="overlay--drawer">
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={title}>
        <header className="drawer__head">
          <div>
            {eyebrow && <span className="eyebrow">{eyebrow}</span>}
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <IconButton icon="x" label={t('Close')} className="ibtn--plain" onClick={onClose} />
        </header>
        <div className="drawer__body">{children}</div>
        {footer && <footer className="drawer__foot">{footer}</footer>}
      </aside>
    </Overlay>
  )
}

export function Toast({ toast, onClose }) {
  const { t } = useI18n()
  if (!toast) return null
  return (
    <div className={`toast toast--${toast.tone}`} role="status">
      <span className="toast__icon">
        <Icon name={toast.tone === 'warn' ? 'alert' : toast.tone === 'good' ? 'check' : 'sparkle'} size={16} />
      </span>
      <span>{toast.text}</span>
      <button type="button" className="toast__close" aria-label={t('Dismiss')} onClick={onClose}>
        <Icon name="x" size={14} />
      </button>
    </div>
  )
}
