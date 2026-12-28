import React, { useEffect, useMemo, useRef, useState } from 'react'
import { usePortal } from './portal.jsx'
import { useI18n } from './i18n.jsx'
import { api, download } from './api.js'
import {
  Avatar, Badge, Button, Icon, IconButton, Modal, Popover, Toast, Field, Input,
} from './ui.jsx'
import { relative, dateTime, initialsOf, isStaff } from './data.js'
import { Loading, LanguageMenu } from './components.jsx'
import Login from './app/Login.jsx'
import Overview from './app/Overview.jsx'
import Applications from './app/Applications.jsx'
import ApplicationDetail from './app/ApplicationDetail.jsx'
import NewApplication from './app/NewApplication.jsx'
import BulkApply from './app/BulkApply.jsx'
import Agencies from './app/Agencies.jsx'
import AgencyDetail from './app/AgencyDetail.jsx'
import Users from './app/Users.jsx'
import Capacity from './app/Capacity.jsx'
import Settings from './app/Settings.jsx'
import Policy from './app/Policy.jsx'
import Exports from './app/Exports.jsx'
import Audit from './app/Audit.jsx'
import Guide from './app/Guide.jsx'
import Account from './app/Account.jsx'
import StudentRequests from './app/StudentRequests.jsx'
import StudentHome from './app/StudentHome.jsx'
import StudentRules from './app/StudentRules.jsx'

const NAV = {
  AGENCY: [
    { id: 'overview', label: 'Overview', icon: 'gauge' },
    { id: 'applications', label: 'Applications', icon: 'layers' },
    { id: 'new', label: 'New application', icon: 'plus' },
    { id: 'bulk', label: 'Bulk upload', icon: 'upload' },
    { id: 'agency', label: 'My agency', icon: 'building' },
    { id: 'guide', label: 'Guide', icon: 'bookOpen' },
  ],
  STUDENT: [
    { id: 'overview', label: 'My application', icon: 'layers' },
    { id: 'rules', label: 'Rules and requirements', icon: 'bookOpen' },
  ],
  ADMIN: [
    { id: 'overview', label: 'Overview', icon: 'gauge' },
    { id: 'applications', label: 'Applications', icon: 'layers' },
    { id: 'requests', label: 'Student requests', icon: 'inbox' },
    { id: 'agencies', label: 'Agencies', icon: 'building' },
    { id: 'capacity', label: 'Capacity', icon: 'chart' },
    { id: 'exports', label: 'Exports', icon: 'download' },
    { id: 'policy', label: 'Admissions setup', icon: 'settings' },
    { id: 'accounts', label: 'Accounts', icon: 'users' },
    { id: 'audit', label: 'Audit', icon: 'history' },
    { id: 'settings', label: 'Settings', icon: 'settings' },
    { id: 'guide', label: 'Guide', icon: 'bookOpen' },
  ],
  MANAGEMENT: [
    { id: 'overview', label: 'Overview', icon: 'gauge' },
    { id: 'applications', label: 'Applications', icon: 'layers' },
    { id: 'requests', label: 'Student requests', icon: 'inbox' },
    { id: 'agencies', label: 'Agencies', icon: 'building' },
    { id: 'capacity', label: 'Capacity', icon: 'chart' },
    { id: 'exports', label: 'Exports', icon: 'download' },
    { id: 'policy', label: 'Admissions setup', icon: 'settings' },
    { id: 'audit', label: 'Audit', icon: 'history' },
    { id: 'guide', label: 'Guide', icon: 'bookOpen' },
  ],
}

function usePage(routeName) {
  const route = usePortal().route
  return route.name === routeName
}

export default function App() {
  const portal = usePortal()
  const { t } = useI18n()
  const [bellOpen, setBellOpen] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [passwordOpen, setPasswordOpen] = useState(false)
  const [mfaOpen, setMfaOpen] = useState(false)
  const [signOutOpen, setSignOutOpen] = useState(false)
  const { user, booting, route, meta, notifications, unread, theme } = portal

  if (booting) return <div className="splash"><Loading /></div>
  if (!user) return <Login />

  const nav = NAV[user.role] || NAV.AGENCY
  const staff = isStaff(user)
  const student = user.role === 'STUDENT'
  const routeKey = route.name === 'agencies' && route.id ? 'agencies' : route.name
  const activeNav = nav.find((item) => item.id === routeKey) || nav[0]

  const pages = student ? {
    overview: <StudentHome />,
    rules: <StudentRules />,
    account: <Account />,
  } : {
    overview: <Overview />,
    applications: route.id ? <ApplicationDetail id={route.id} /> : <Applications />,
    new: <NewApplication />,
    bulk: <BulkApply />,
    requests: <StudentRequests />,
    agencies: route.id ? <AgencyDetail id={route.id} /> : <Agencies />,
    agency: <AgencyDetail id={user.agencyId} own />,
    accounts: <Users />,
    capacity: <Capacity />,
    settings: <Settings />,
    policy: <Policy />,
    exports: <Exports />,
    audit: <Audit />,
    guide: <Guide />,
    account: <Account />,
  }
  const view = pages[routeKey] || (student ? <StudentHome /> : <Overview />)
  const themeLabel = theme === 'dark' ? t('Light interface') : t('Dark interface')

  return (
    <>
      <div className="backdrop" aria-hidden="true">
        <span className="backdrop__glow backdrop__glow--one" />
        <span className="backdrop__glow backdrop__glow--two" />
        <span className="backdrop__grain" />
      </div>
      <a className="skip" href="#main">{t('Skip to content')}</a>

      <div className="app app--shell">
        <header className="top">
          <button type="button" className="ibtn navtoggle" aria-label={t('Menu')} onClick={() => setMenuOpen(true)}><Icon name="menu" /></button>
          <a className="brand" href="#/overview" onClick={(event) => { event.preventDefault(); portal.go('overview') }}>
            <span className="brand__mark brand__mark--logo">
              <img src="/brand/sie.webp" alt="School of International Education" width="30" height="30" />
            </span>
            <span className="brand__text">
              <span className="brand__name">SYCU</span>
              <span className="brand__sub">{student ? t('Student portal') : t('Agency admissions')} · 国际教育学院</span>
            </span>
          </a>

          <aside className="sidenav" aria-label={t('Portal sections')}>
            <nav className="tabs" aria-label={t('Portal sections')}>
              <span className="tabs__viewport">
                <div className="tabs__track">
                  {nav.map((item) => (
                    <a
                      key={item.id}
                      className={`tab ${routeKey === item.id ? 'is-active' : ''}`}
                      href={`#/${item.id}`}
                      aria-current={routeKey === item.id ? 'page' : undefined}
                      onClick={(event) => {
                        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                        event.preventDefault()
                        portal.go(item.id)
                      }}
                    >
                      <span className="tab__ico"><Icon name={item.icon} size={16} /></span>
                      <span>{t(item.label)}</span>
                    </a>
                  ))}
                </div>
              </span>
            </nav>
          </aside>

          <div className="top__tools">
            <button type="button" className="ibtn ibtn--glass theme-toggle" aria-label={themeLabel} title={themeLabel} onClick={portal.toggleTheme}>
              <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
            </button>
            <LanguageMenu />
            <div className="top__pop">
              <button
                type="button"
                className={`ibtn ibtn--glass ${bellOpen ? 'is-active' : ''}`}
                aria-label={t('Notifications')}
                aria-haspopup="dialog"
                aria-expanded={bellOpen}
                onClick={() => { setBellOpen((open) => !open); setAccountOpen(false) }}
              >
                <Icon name="bell" />
                {unread > 0 && <span className="dot-badge">{unread > 9 ? '9+' : unread}</span>}
              </button>
              <Popover open={bellOpen} onClose={() => setBellOpen(false)} className="pop--bell">
                <header className="pop__head">
                  <div>
                    <h3>{t('Notifications')}</h3>
                    <span className="pop__sub">{unread} {t('unread')}</span>
                  </div>
                  <button type="button" className="linkbtn" onClick={portal.markAllRead}>{t('Mark all read')}</button>
                </header>
                <ul className="notifs">
                  {notifications.slice(0, 8).map((note) => (
                    <li key={note.id} className={note.read ? '' : 'is-unread'}>
                      <span className="notifs__icon notifs__icon--violet"><Icon name="bell" size={14} /></span>
                      <button
                        type="button"
                        className="notifs__body"
                        onClick={() => {
                          portal.markRead(note.id)
                          setBellOpen(false)
                          if (note.entityType === 'application' && note.entityId) portal.go(student ? 'overview' : 'applications', note.entityId)
                        }}
                      >
                        <strong>{t(note.title)}</strong>
                        <p>{note.body}</p>
                        <span className="muted">{relative(note.createdAt)}</span>
                      </button>
                    </li>
                  ))}
                  {!notifications.length && <li className="notifs__empty">{t('No notifications yet.')}</li>}
                </ul>
              </Popover>
            </div>

            <div className="top__pop">
              <button
                type="button"
                className="me"
                aria-label={t('Account and view menu')}
                aria-haspopup="menu"
                aria-expanded={accountOpen}
                onClick={() => { setAccountOpen((open) => !open); setBellOpen(false) }}
              >
                <Avatar name={user.name} initials={initialsOf(user.name)} size={36} tint={staff ? 2 : 0} />
              </button>
              <Popover open={accountOpen} onClose={() => setAccountOpen(false)} className="pop--account">
                <header className="pop__head pop__head--account">
                  <Avatar name={user.name} initials={initialsOf(user.name)} size={42} tint={staff ? 2 : 0} />
                  <div>
                    <strong>{user.name}</strong>
                    <p className="muted">{user.email}</p>
                  </div>
                </header>
                <div className="role-pill">
                  <span className={`role-pill__dot ${staff ? 'is-manager' : ''}`} />
                  {user.role === 'ADMIN' ? t('Administrator') : user.role === 'MANAGEMENT' ? t('Management') : user.role === 'STUDENT' ? t('Student applicant') : `${user.agency?.name || ''} · ${t('Agency user')}`}
                </div>
                <div className="menu__panel">
                  <button type="button" className="menu__item" onClick={() => { setAccountOpen(false); portal.go('account') }}>
                    <Icon name="user" size={15} /><span>{t('Account')}</span>
                  </button>
                  <button type="button" className="menu__item" onClick={() => { setAccountOpen(false); setPasswordOpen(true) }}>
                    <Icon name="key" size={15} /><span>{t('Change password')}</span>
                  </button>
                  {staff && (
                    <button type="button" className="menu__item" onClick={() => { setAccountOpen(false); setMfaOpen(true) }}>
                      <Icon name="shield" size={15} /><span>{t('MFA')}</span>
                      <Badge tone={user.mfaEnabled ? 'lime' : 'neutral'}>{user.mfaEnabled ? t('Enabled') : t('Not enabled')}</Badge>
                    </button>
                  )}
                  <button type="button" className="menu__item" onClick={() => { setAccountOpen(false); portal.toggleTheme() }}>
                    <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={15} />
                    <span>{theme === 'dark' ? t('Light interface') : t('Dark interface')}</span>
                  </button>
                  <span className="menu__sep" />
                  <button type="button" className="menu__item" onClick={() => { setAccountOpen(false); setSignOutOpen(true) }}>
                    <Icon name="logout" size={15} /><span>{t('Sign out')}</span>
                  </button>
                </div>
              </Popover>
            </div>
          </div>
        </header>

        <aside className="dock" aria-label={t('Quick actions')}>
          {nav.slice(0, 4).map((item) => (
            <button
              key={item.id}
              type="button"
              className={`dock__btn ${routeKey === item.id ? 'is-active' : ''}`}
              aria-label={t(item.label)}
              aria-current={routeKey === item.id ? 'page' : undefined}
              onClick={() => portal.go(item.id)}
            >
              <Icon name={item.icon} size={19} />
              <span className="dock__tip">{t(item.label)}</span>
            </button>
          ))}
          <span className="dock__sep" />
          <button type="button" className="dock__btn" aria-label={themeLabel} onClick={portal.toggleTheme}>
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={18} />
            <span className="dock__tip">{themeLabel}</span>
          </button>
          <button type="button" className="dock__btn" aria-label={t('Notifications')} onClick={() => { window.scrollTo({ top: 0, behavior: 'smooth' }); setBellOpen(true) }}>
            <Icon name="bell" size={18} />
            {unread > 0 && <span className="dock__badge">{unread > 9 ? '9+' : unread}</span>}
            <span className="dock__tip">{t('Notifications')}</span>
          </button>
        </aside>

        <main id="main" className="main">
          <nav className="crumbs" aria-label={t('Breadcrumb')}>
            <span>{t('Admissions')}</span>
            <Icon name="chevronRight" />
            <strong>{route.name === 'applications' && route.id ? t('Student profile') : t(activeNav.label)}</strong>
          </nav>
          {user.mustChangePassword
            ? <div className="view" />
            : <div className="view" key={`${routeKey}-${route.id || ''}`}>{view}</div>}
        </main>

        <nav className="mobilebar" aria-label={t('Quick actions')}>
          {nav.slice(0, 4).map((item) => (
            <button
              key={item.id}
              type="button"
              className={`mobilebar__btn ${routeKey === item.id ? 'is-active' : ''}`}
              onClick={() => portal.go(item.id)}
            >
              <Icon name={item.icon} size={19} />
              <span>{t(item.label)}</span>
            </button>
          ))}
          <button type="button" className="mobilebar__btn" onClick={() => setMenuOpen(true)}>
            <Icon name="menu" size={19} />
            <span>{t('Menu')}</span>
          </button>
        </nav>
      </div>

      <Modal open={menuOpen} onClose={() => setMenuOpen(false)} title={t('Portal sections')} subtitle={user.name} size="sm">
        <div className="mobile-menu">
          {nav.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`mobile-menu__row ${routeKey === item.id ? 'is-active' : ''}`}
              onClick={() => { setMenuOpen(false); portal.go(item.id) }}
            >
              <span className="mobile-menu__icon"><Icon name={item.icon} size={17} /></span>
              <span>{t(item.label)}</span>
              <Icon name="chevronRight" size={15} />
            </button>
          ))}
        </div>
      </Modal>

      <ChangePasswordModal open={passwordOpen || Boolean(user.mustChangePassword)} forced={Boolean(user.mustChangePassword)} onClose={() => setPasswordOpen(false)} />
      <MfaModal open={mfaOpen} onClose={() => setMfaOpen(false)} />
      <Modal
        open={signOutOpen}
        onClose={() => setSignOutOpen(false)}
        title={t('Sign out')}
        subtitle={t('Sign out of this device?')}
        size="sm"
        footer={(
          <>
            <Button variant="ghost" onClick={() => setSignOutOpen(false)}>{t('Cancel')}</Button>
            <Button variant="danger" onClick={portal.logout}>{t('Sign out')}</Button>
          </>
        )}
      >
        <p className="muted">{user.email}</p>
      </Modal>

      <Toast toast={portal.toast} onClose={() => portal.setToast(null)} />
    </>
  )
}

function ChangePasswordModal({ open, onClose, forced }) {
  const { t } = useI18n()
  const { refreshUser, showToast } = usePortal()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (open) { setCurrent(''); setNext(''); setConfirm(''); setError('') }
  }, [open])

  const submit = async () => {
    setError('')
    if (next !== confirm) { setError(t('Passwords do not match.')); return }
    setBusy(true)
    try {
      await api.post('/auth/change-password', { current, next })
      await refreshUser()
      showToast(t('Password changed.'))
      onClose()
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={forced ? () => {} : onClose}
      title={t('Change password')}
      subtitle={forced ? t('This account must choose a new password before continuing.') : t('Use at least 10 characters with letters and numbers.')}
      size="sm"
      footer={!forced || current ? (
        <>
          {!forced && <Button variant="ghost" onClick={onClose} disabled={busy}>{t('Cancel')}</Button>}
          <Button onClick={submit} disabled={busy || !current || !next}>{busy ? t('Loading…') : t('Save')}</Button>
        </>
      ) : null}
    >
      {error && <div className="form-error">{error}</div>}
      <Field label={t('Current password')} required>
        <Input type="password" autoComplete="current-password" value={current} onChange={(event) => setCurrent(event.target.value)} />
      </Field>
      <Field label={t('New password')} required>
        <Input type="password" autoComplete="new-password" value={next} onChange={(event) => setNext(event.target.value)} />
      </Field>
      <Field label={t('Confirm password')} required>
        <Input type="password" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} />
      </Field>
    </Modal>
  )
}

function MfaModal({ open, onClose }) {
  const { t } = useI18n()
  const { user, refreshUser, showToast } = usePortal()
  const [secret, setSecret] = useState('')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) { setSecret(''); setCode(''); setPassword(''); setError('') }
  }, [open])

  const enroll = async () => {
    setBusy(true)
    try {
      const data = await api.post('/auth/mfa/enroll')
      setSecret(data.secret)
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  const activate = async () => {
    setBusy(true); setError('')
    try {
      await api.post('/auth/mfa/activate', { code })
      await refreshUser()
      showToast(t('MFA enabled'))
      onClose()
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  const disable = async () => {
    setBusy(true); setError('')
    try {
      await api.post('/auth/mfa/disable', { password })
      await refreshUser()
      showToast(t('MFA disabled'))
      onClose()
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={t('MFA')} subtitle={user.email} size="sm"
      footer={<Button variant="ghost" onClick={onClose}>{t('Close')}</Button>}
    >
      {error && <div className="form-error">{error}</div>}
      {user.mfaEnabled ? (
        <>
          <p className="muted">{t('Disable MFA')}</p>
          <Field label={t('Password')} required>
            <Input type="password" value={password} onChange={(event) => setPassword(event.target.value)} />
          </Field>
          <Button variant="danger" onClick={disable} disabled={busy || !password}>{t('Disable MFA')}</Button>
        </>
      ) : secret ? (
        <>
          <p className="muted">{t('Scan the secret in an authenticator app, then enter the code.')}</p>
          <div className="secret-box mono">{secret}</div>
          <Field label={t('Authentication code')} required>
            <Input inputMode="numeric" maxLength={6} value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))} />
          </Field>
          <Button onClick={activate} disabled={busy || code.length !== 6}>{busy ? t('Loading…') : t('Enable MFA')}</Button>
        </>
      ) : (
        <Button onClick={enroll} disabled={busy} icon="shield">{t('Enable MFA')}</Button>
      )}
    </Modal>
  )
}
