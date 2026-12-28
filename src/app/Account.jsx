import React from 'react'
import { usePortal } from '../portal.jsx'
import { useI18n } from '../i18n.jsx'
import { Avatar, Badge, Button, Panel } from '../ui.jsx'
import { PageHead, DetailRow } from '../components.jsx'
import { dateTime, initialsOf, isStaff } from '../data.js'

export default function Account() {
  const { t, locale, setLocale, locales } = useI18n()
  const { user, theme, toggleTheme, logout, meta } = usePortal()
  const staff = isStaff(user)

  return (
    <>
      <PageHead
        eyebrow={t('Your account')}
        title={user.name}
        description={user.email}
        actions={<Button variant="danger" icon="logout" onClick={logout}>{t('Sign out')}</Button>}
      />

      <div className="detail-grid">
        <Panel title={t('Your account')} className="span-5">
          <div className="account-head">
            <Avatar name={user.name} initials={initialsOf(user.name)} size={56} tint={staff ? 2 : 0} />
            <div>
              <strong>{user.name}</strong>
              <p className="muted">{user.email}</p>
              <Badge tone={staff ? 'violet' : 'lime'}>
                {user.role === 'ADMIN' ? t('Administrator') : user.role === 'MANAGEMENT' ? t('Management') : user.role === 'STUDENT' ? t('Student applicant') : t('Agency user')}
              </Badge>
            </div>
          </div>
          <div className="detail-list">
            <DetailRow label={t('Account status')}><Badge tone="lime">{t('Active')}</Badge></DetailRow>
            <DetailRow label={t('MFA')}>{user.mfaEnabled ? t('Enabled') : t('Not enabled')}</DetailRow>
            <DetailRow label={t('Last sign-in')}>{user.lastLoginAt ? dateTime(user.lastLoginAt) : '—'}</DetailRow>
            <DetailRow label={t('Agency')}>{user.agency?.name || '—'}</DetailRow>
            <DetailRow label={t('Contract end')}>{user.agency?.contractEnd || '—'}</DetailRow>
          </div>
        </Panel>

        <Panel title={t('Settings')} className="span-4">
          <div className="settings-block">
            <span className="mini-label">{t('Theme')}</span>
            <Button variant="soft" icon={theme === 'dark' ? 'sun' : 'moon'} onClick={toggleTheme}>
              {theme === 'dark' ? t('Light interface') : t('Dark interface')}
            </Button>
          </div>
          <div className="settings-block">
            <span className="mini-label">{t('Language')}</span>
            <span className="mini-label">{t('Main languages')}</span>
            <div className="lang-grid">
              {locales.filter((item) => item.primary).map((item) => (
                <button
                  key={item.code}
                  type="button"
                  className={`lang-chip ${locale === item.code ? 'is-on' : ''}`}
                  aria-pressed={locale === item.code}
                  onClick={() => setLocale(item.code)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <span className="mini-label">{t('Extra languages')}</span>
            <div className="lang-grid">
              {locales.filter((item) => !item.primary).map((item) => (
                <button
                  key={item.code}
                  type="button"
                  className={`lang-chip ${locale === item.code ? 'is-on' : ''}`}
                  aria-pressed={locale === item.code}
                  onClick={() => setLocale(item.code)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <p className="muted tiny">{t('English and Chinese are fully translated. Extra languages fall back to English for missing text.')}</p>
          </div>
        </Panel>

        <Panel title={t('Institution information')} className="span-3 info-panel">
          <div className="detail-list">
            <DetailRow label={t('Admissions email')}>{meta?.institution?.admissionsEmail}</DetailRow>
            <DetailRow label={t('Admissions phone')}>{meta?.institution?.admissionsPhone}</DetailRow>
            <DetailRow label={t('Website')}>{meta?.institution?.website}</DetailRow>
          </div>
        </Panel>
      </div>
    </>
  )
}
