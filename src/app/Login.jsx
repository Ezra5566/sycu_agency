import React, { useEffect, useState } from 'react'
import { api } from '../api.js'
import { usePortal } from '../portal.jsx'
import { useI18n } from '../i18n.jsx'
import { Button, Field, Input, Icon } from '../ui.jsx'
import { LanguageMenu } from '../components.jsx'
import StudentApply from './StudentApply.jsx'

export default function Login() {
  const { t } = useI18n()
  const { login, theme, toggleTheme } = usePortal()
  const [form, setForm] = useState({ email: '', password: '', mfaCode: '' })
  const [mfaRequired, setMfaRequired] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [demo, setDemo] = useState(null)
  const [mode, setMode] = useState('login')
  const [reset, setReset] = useState({ email: '', token: '', password: '' })
  const [message, setMessage] = useState('')

  useEffect(() => {
    api.get('/meta').then((data) => setDemo(data.demoAccounts)).catch(() => {})
    try {
      const params = new URLSearchParams(window.location.search)
      const token = params.get('resetToken')
      if (token) {
        setReset((current) => ({ ...current, token }))
        setMode('forgot')
        params.delete('resetToken')
        const rest = params.toString()
        window.history.replaceState({}, '', `${window.location.pathname}${rest ? `?${rest}` : ''}${window.location.hash}`)
      }
    } catch { /* URL unavailable */ }
  }, [])

  const update = (field) => (event) => setForm((current) => ({ ...current, [field]: event.target.value }))
  const themeLabel = theme === 'dark' ? t('Light interface') : t('Dark interface')

  const submit = async (event) => {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      const result = await login(form)
      if (result?.mfaRequired) setMfaRequired(true)
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  const requestReset = async (event) => {
    event.preventDefault()
    setBusy(true); setError(''); setMessage('')
    try {
      const data = await api.post('/auth/forgot-password', { email: reset.email })
      setMessage(data.message || t('If the address exists, a reset link was sent.'))
      if (data.resetToken) setReset((current) => ({ ...current, token: data.resetToken }))
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  const completeReset = async (event) => {
    event.preventDefault()
    setBusy(true); setError('')
    try {
      await api.post('/auth/reset-password', { token: reset.token, password: reset.password })
      setMessage(t('Password updated. Sign in with the new password.'))
      setMode('login')
      setReset({ email: '', token: '', password: '' })
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth">
      <div className="backdrop" aria-hidden="true">
        <span className="backdrop__glow backdrop__glow--one" />
        <span className="backdrop__glow backdrop__glow--two" />
        <span className="backdrop__grain" />
      </div>

      <aside className="auth__panel">
        <header className="auth__brand">
          <span className="brand__mark brand__mark--logo">
            <img src="/brand/sie.webp" alt={t('School of International Education')} width="34" height="34" />
          </span>
          <div>
            <strong>{t('Shenyang City University')}</strong>
            <span>{t('School of International Education')}</span>
          </div>
        </header>

        <div className="auth__intro">
          <span className="eyebrow auth__eyebrow"><span className="pulse__dot" />{t('Agency admissions')}</span>
          <h1>{t('SYCU Agency Portal')}</h1>
          <p>{t('This portal manages student applications from approved agencies.')}</p>
          <ul className="auth__points">
            <li><Icon name="passport" size={16} /><span>{t('Create and submit student applications')}</span></li>
            <li><Icon name="upload" size={16} /><span>{t('Upload documents and answer information requests')}</span></li>
            <li><Icon name="download" size={16} /><span>{t('Download admission and visa-support documents')}</span></li>
          </ul>
          <button type="button" className="auth__apply-link" onClick={() => { setMode('apply'); setError(''); setMessage('') }}>
            <Icon name="cap" size={17} />
            <span>{t('Student applying for yourself? Start here')}</span>
          </button>
        </div>

        <div className="auth__contact">
          <Icon name="shield" size={16} />
          <span>{t('Admissions office')}</span>
          <a href="mailto:international@sycu.edu.cn">international@sycu.edu.cn</a>
        </div>

      </aside>

      <main className={`auth__card ${mode === 'apply' ? 'auth__card--apply' : ''}`}>
        <div className="auth__topline">
          <div className="auth__mobilebrand">
            <span className="brand__mark brand__mark--logo">
              <img src="/brand/sie.webp" alt={t('School of International Education')} width="28" height="28" />
            </span>
            <div>
              <strong>{t('Shenyang City University')}</strong>
              <span>{t('School of International Education')}</span>
            </div>
          </div>
          <div className="auth__tools">
            <button type="button" className="ibtn ibtn--glass" aria-label={themeLabel} title={themeLabel} onClick={toggleTheme}>
              <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
            </button>
            <LanguageMenu />
          </div>
        </div>

        {mode === 'apply' ? (
          <StudentApply onBack={() => { setMode('login'); setError(''); setMessage('') }} />
        ) : mode === 'login' ? (
          <form className="auth__form" onSubmit={submit}>
            <div>
              <p className="auth__kicker">{t('Agency admissions')}</p>
              <h2>{t('Sign in to the agency portal')}</h2>
              <p className="muted">{t('Admissions staff, approved agencies and accepted students only.')}</p>
            </div>
            {error && <div className="form-error" role="alert">{error}</div>}
            <Field label={t('Email')} required>
              <Input type="email" autoComplete="username" required value={form.email} onChange={update('email')} />
            </Field>
            <Field label={t('Password')} required>
              <Input type="password" autoComplete="current-password" required value={form.password} onChange={update('password')} />
            </Field>
            {mfaRequired && (
              <Field label={t('Authentication code')} required hint={t('6 digits from your authenticator app')}>
                <Input inputMode="numeric" maxLength={6} value={form.mfaCode} onChange={update('mfaCode')} />
              </Field>
            )}
            <Button type="submit" size="lg" disabled={busy || !form.email || !form.password}>
              {busy ? t('Loading…') : t('Sign in')}
            </Button>
            <button type="button" className="linkbtn auth__link" onClick={() => { setMode('forgot'); setError(''); setMessage(''); setReset({ email: '', token: '', password: '' }) }}>
              {t('Forgot password?')}
            </button>

            <div className="student-apply-entry">
              <div>
                <strong>{t('Are you a student applying for yourself?')}</strong>
                <p className="muted">{t('No account yet? Send a few details first. If the admissions office accepts your request, we email your login and password.')}</p>
              </div>
              <Button variant="soft" icon="cap" onClick={() => { setMode('apply'); setError(''); setMessage('') }}>
                {t('Apply as a student')}
              </Button>
            </div>

            {demo && (
              <div className="demo-box">
                <span className="mini-label">{t('Demo accounts for presentation')}</span>
                {[
                  ['Admin', demo.admin],
                  ['Management', demo.management],
                  ['Agency user', demo.agency],
                ].map(([label, account]) => (
                  <button
                    key={label}
                    type="button"
                    className="demo-box__row"
                    onClick={() => setForm((current) => ({ ...current, email: account.email, password: account.password }))}
                  >
                    <span>{t(label)}</span>
                    <span className="demo-box__creds">
                      <code>{account.email}</code>
                      <code className="demo-box__password">{account.password}</code>
                    </span>
                    <span className="demo-box__use">{t('Use account')}</span>
                  </button>
                ))}
                <p className="muted tiny">{t('Presentation accounts. Remove them before the production release.')}</p>
              </div>
            )}
          </form>
        ) : (
          <form className="auth__form" onSubmit={reset.token ? completeReset : requestReset}>
            <div>
              <p className="auth__kicker">{t('Your account')}</p>
              <h2>{t('Reset password')}</h2>
              <p className="muted">{t('Send a reset link to the account email.')}</p>
            </div>
            {error && <div className="form-error" role="alert">{error}</div>}
            {message && <div className="form-note">{message}</div>}
            {!reset.token && (
              <Field label={t('Email')} required>
                <Input type="email" required value={reset.email} onChange={(event) => setReset((current) => ({ ...current, email: event.target.value }))} />
              </Field>
            )}
            {reset.token && (
              <>
                <Field label={t('Reset token from the email')} required>
                  <Input value={reset.token} onChange={(event) => setReset((current) => ({ ...current, token: event.target.value }))} />
                </Field>
                <Field label={t('New password')} required>
                  <Input type="password" required value={reset.password} onChange={(event) => setReset((current) => ({ ...current, password: event.target.value }))} />
                </Field>
              </>
            )}
            <Button type="submit" size="lg" disabled={busy || (!reset.token && !reset.email) || (reset.token && !reset.password)}>
              {busy ? t('Loading…') : reset.token ? t('Set a new password') : t('Send reset link')}
            </Button>
            {reset.token && (
              <button type="button" className="linkbtn auth__link" onClick={() => { setMode('forgot'); setError(''); setMessage(''); setReset({ email: '', token: '', password: '' }) }}>
                {t('Request a new link')}
              </button>
            )}
            <button type="button" className="linkbtn auth__link" onClick={() => { setMode('login'); setError(''); setMessage('') }}>
              {t('Back')}
            </button>
          </form>
        )}
      </main>
    </div>
  )
}
