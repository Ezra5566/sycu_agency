// Browser regression suite (Playwright, Chromium). Non-mutating checks on the running app.
// Usage: node scripts/ui-e2e.mjs   (SYCU_WEB=http://127.0.0.1:5283)
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright-core'

const WEB = process.env.SYCU_WEB || 'http://127.0.0.1:5283'
const OUT = path.resolve('docs/screenshots/redesign')
fs.mkdirSync(OUT, { recursive: true })
const accounts = JSON.parse(fs.readFileSync('var/dev-accounts.json', 'utf8')).accounts
const results = []
const errors = []

function findChromium() {
  if (process.env.PLAYWRIGHT_CHROMIUM) return process.env.PLAYWRIGHT_CHROMIUM
  const cache = path.join(os.homedir(), 'Library/Caches/ms-playwright')
  const dirs = fs.existsSync(cache) ? fs.readdirSync(cache).filter((d) => d.startsWith('chromium-')).sort().reverse() : []
  for (const dir of dirs) {
    const base = path.join(cache, dir, 'chrome-mac-arm64')
    if (!fs.existsSync(base)) continue
    for (const app of fs.readdirSync(base)) {
      const bin = path.join(base, app, 'Contents/MacOS', app.replace(/\.app$/, ''))
      if (fs.existsSync(bin)) return bin
    }
  }
  throw new Error('No Playwright Chromium found. Set PLAYWRIGHT_CHROMIUM.')
}

async function check(name, fn) {
  try {
    await fn()
    results.push({ name, ok: true })
  } catch (failure) {
    results.push({ name, ok: false, error: String(failure.message || failure).split('\n')[0].slice(0, 200) })
  }
}

function watch(page, role) {
  page.on('pageerror', (err) => errors.push(`${role} pageerror: ${err.message}`))
  page.on('console', (msg) => { if (msg.type() === 'error' && !/favicon|401|Failed to load resource/.test(msg.text())) errors.push(`${role} console: ${msg.text()}`) })
}

async function login(page, account) {
  await page.goto(`${WEB}/`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('input[type=email]', { timeout: 15000 })
  await page.fill('input[type=email]', account.email)
  await page.fill('input[type=password]', account.password)
  await page.click('button[type=submit]')
  await page.waitForSelector('.sidenav', { state: 'attached', timeout: 15000 })
}

const browser = await chromium.launch({ executablePath: findChromium(), headless: true })
try {
  const desk = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await desk.newPage()
  watch(page, 'desktop')

  await check('login page renders with presentation accounts', async () => {
    await page.goto(`${WEB}/`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('input[type=email]')
    await page.screenshot({ path: path.join(OUT, '01-login-desktop.png') })
    const text = await page.locator('body').innerText()
    if (!/admin\.dev@sycu\.edu\.cn/i.test(text)) throw new Error('demo account hint not shown')
  })

  await check('admin login, sidebar and overview', async () => {
    await login(page, accounts.admin)
    await page.waitForSelector('.sidenav')
    const sidetext = await page.locator('.sidenav').innerText()
    for (const item of ['Overview', 'Applications', 'Agencies', 'Admissions setup', 'Accounts', 'Audit', 'Settings']) {
      if (!sidetext.includes(item)) throw new Error(`admin nav missing ${item}`)
    }
    if (!(await page.locator('.sidenav .tab.is-active').count())) throw new Error('no active nav state')
    await page.waitForTimeout(600)
    await page.screenshot({ path: path.join(OUT, '02-admin-overview-desktop.png'), fullPage: false })
  })

  await check('admin navigation to Admissions setup', async () => {
    await page.locator('.sidenav .tab', { hasText: 'Admissions setup' }).click()
    await page.waitForSelector('text=Admissions setup')
    await page.waitForTimeout(500)
    await page.screenshot({ path: path.join(OUT, '04-admin-admissions-setup.png') })
  })

  await check('admin opens audit log', async () => {
    await page.locator('.sidenav .tab', { hasText: 'Audit' }).click()
    await page.waitForSelector('.table')
  })

  await page.locator('.account-menu, .me, .avatar').first().click().catch(() => {})
  await page.keyboard.press('Escape')
  // Sign out through the API to get a clean session for the next role.
  await page.evaluate(() => fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }).catch(() => null))
  await desk.clearCookies()
  await page.evaluate(() => { try { localStorage.clear(); sessionStorage.clear() } catch {} })
  await page.goto(`${WEB}/`, { waitUntil: 'domcontentloaded' })

  await check('management login and overview', async () => {
    await login(page, accounts.management)
    await page.waitForTimeout(600)
    const sidetext = await page.locator('.sidenav').innerText()
    if (sidetext.includes('Accounts')) throw new Error('management sees admin-only Accounts')
    if (!sidetext.includes('Admissions setup')) throw new Error('management nav missing Admissions setup')
    await page.screenshot({ path: path.join(OUT, '03-management-overview-desktop.png') })
  })

  await check('management opens a student profile', async () => {
    await page.locator('.sidenav .tab', { hasText: 'Applications' }).click()
    await page.waitForSelector('.table tbody tr')
    await page.locator('.table tbody tr').first().click()
    await page.waitForSelector('text=Student profile', { timeout: 10000 })
    await page.waitForTimeout(600)
    await page.screenshot({ path: path.join(OUT, '05-management-student-profile.png') })
    if (!(await page.locator('.crumbs').count())) throw new Error('breadcrumbs missing on profile')
  })

  await check('document preview opens in modal and closes', async () => {
    // Older seeded records have no stored file. Find a record whose preview opens (up to 25 recent rows).
    let opened = false
    for (let i = 0; i < 25 && !opened; i += 1) {
      await page.locator('.sidenav .tab', { hasText: 'Applications' }).click()
      await page.waitForSelector('.table tbody tr')
      const rows = page.locator('.table tbody tr')
      if (i >= (await rows.count())) break
      await rows.nth(i).click()
      await page.waitForSelector('text=Student profile', { timeout: 10000 })
      await page.waitForTimeout(350)
      const previewBtn = page.locator('button', { hasText: /^Preview$/ }).first()
      if (!(await previewBtn.count())) continue
      await previewBtn.click()
      await page.waitForTimeout(1200)
      if (await page.locator('.modal').count()) {
        opened = true
        await page.waitForTimeout(500)
        await page.screenshot({ path: path.join(OUT, '06-document-preview.png') })
        const media = await page.locator('.modal iframe, .modal img, .modal video').count()
        if (!media) throw new Error('preview modal has no iframe/image/video')
        await page.keyboard.press('Escape')
        break
      }
    }
    if (!opened) throw new Error('no application with a previewable stored file found in the first 25 rows')
  })

  await desk.clearCookies()
  await page.evaluate(() => { try { localStorage.clear(); sessionStorage.clear() } catch {} })
  await page.goto(`${WEB}/`, { waitUntil: 'domcontentloaded' })

  await check('agency login shows only agency navigation', async () => {
    await login(page, accounts.agency)
    const sidetext = await page.locator('.sidenav').innerText()
    for (const item of ['Overview', 'Applications', 'New application', 'My agency']) {
      if (!sidetext.includes(item)) throw new Error(`agency nav missing ${item}`)
    }
    for (const item of ['Accounts', 'Audit', 'Admissions setup', 'Settings']) {
      if (sidetext.includes(item)) throw new Error(`agency sees ${item}`)
    }
    await page.waitForTimeout(600)
    await page.screenshot({ path: path.join(OUT, '07-agency-overview-desktop.png') })
  })

  await check('agency new application: validation, conditional section, disabled submit', async () => {
    await page.locator('.sidenav .tab', { hasText: 'New application' }).click()
    await page.waitForSelector('text=Still needed')
    const submit = page.locator('button[type=submit]')
    if (!(await submit.isDisabled())) throw new Error('Save draft is enabled on empty form')
    await page.screenshot({ path: path.join(OUT, '08-agency-new-application-desktop.png') })
    const decl = page.locator('select').filter({ has: page.locator('option', { hasText: 'Has the applicant studied in China before?' }) })
    // Select by label text rather than option query (labels wrap the control).
    const studyField = page.locator('.field', { hasText: 'studied in China before' }).locator('select')
    if (!(await studyField.count())) throw new Error('previous China study field missing')
    await studyField.selectOption('yes')
    await page.waitForSelector('text=Previous China study details')
    await studyField.selectOption('no')
    if (await page.locator('text=Previous China study details').count()) throw new Error('conditional field did not hide')
  })

  await check('agency opens own student profile', async () => {
    await page.locator('.sidenav .tab', { hasText: 'Applications' }).click()
    await page.waitForSelector('.table tbody tr')
    await page.locator('.table tbody tr').first().click()
    await page.waitForSelector('text=Student profile', { timeout: 10000 })
    await page.waitForTimeout(500)
    await page.screenshot({ path: path.join(OUT, '09-agency-student-profile.png') })
  })

  // Mobile: agency on a phone.
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const mpage = await mobile.newPage()
  watch(mpage, 'mobile')
  await check('mobile: agency login, drawer navigation, no horizontal overflow', async () => {
    await login(mpage, accounts.agency)
    const overflow = await mpage.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    if (overflow > 2) throw new Error(`horizontal overflow ${overflow}px on overview`)
    await mpage.waitForTimeout(500)
    await mpage.screenshot({ path: path.join(OUT, '10-agency-overview-mobile.png') })
    const toggle = mpage.locator('.navtoggle')
    if (!(await toggle.isVisible())) throw new Error('menu button hidden on mobile')
    await toggle.click()
    await mpage.waitForSelector('.modal', { timeout: 8000 })
    await mpage.waitForTimeout(400)
    await mpage.screenshot({ path: path.join(OUT, '11-agency-drawer-mobile.png') })
  })
  await check('mobile: new application form fits and fields render', async () => {
    await mpage.locator('.drawer').locator('text=New application').first().click().catch(async () => { await mpage.goto(`${WEB}/#/new`, { waitUntil: 'domcontentloaded' }) })
    await mpage.waitForSelector('text=Still needed', { timeout: 10000 })
    const overflow = await mpage.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    if (overflow > 2) throw new Error(`horizontal overflow ${overflow}px on new application`)
    await mpage.screenshot({ path: path.join(OUT, '12-agency-new-application-mobile.png') })
  })
  await mobile.close()
  await desk.close()
} finally {
  await browser.close()
}

const failed = results.filter((r) => !r.ok)
const report = { at: new Date().toISOString(), web: WEB, passed: results.length - failed.length, total: results.length, results, errors }
fs.writeFileSync('var/ui-e2e-results.json', JSON.stringify(report, null, 2))
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : ` — ${r.error}`}`)
if (errors.length) console.log('Page errors:\n' + [...new Set(errors)].join('\n'))
console.log(`\n${report.passed}/${report.total} browser checks passed`)
process.exit(failed.length ? 1 : 0)
