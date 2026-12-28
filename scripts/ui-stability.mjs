// UI stability audit: visits every route for every role, desktop and mobile.
// Checks page errors, console errors, empty views, "NaN"/"undefined" text, overflow.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright-core'

const WEB = process.env.SYCU_WEB || 'http://127.0.0.1:5283'
const accounts = JSON.parse(fs.readFileSync('var/dev-accounts.json', 'utf8')).accounts
const ROUTES = {
  AGENCY: ['overview', 'applications', 'new', 'agency', 'guide', 'account'],
  ADMIN: ['overview', 'applications', 'agencies', 'capacity', 'exports', 'policy', 'accounts', 'audit', 'settings', 'guide', 'account'],
  MANAGEMENT: ['overview', 'applications', 'agencies', 'capacity', 'exports', 'policy', 'audit', 'guide', 'account'],
}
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

const rows = []
const browser = await chromium.launch({ executablePath: findChromium(), headless: true })
async function login(page, account) {
  await page.goto(`${WEB}/`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('input[type=email]', { timeout: 15000 })
  await page.fill('input[type=email]', account.email)
  await page.fill('input[type=password]', account.password)
  await page.click('button[type=submit]')
  await page.waitForSelector('.sidenav', { state: 'attached', timeout: 15000 })
}

async function audit(context, role, viewport, routes) {
  const page = await context.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(`pageerror: ${e.message}`))
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon/.test(m.text())) errs.push(`console: ${m.text().slice(0, 160)}`) })
  page.on('response', (r) => { if (r.status() >= 500) errs.push(`HTTP ${r.status()} ${r.url().replace(WEB, '')}`) })
  await login(page, accounts[role.toLowerCase()])
  for (const route of routes) {
    errs.length = 0
    const t0 = Date.now()
    if (route === 'applications/__first__') {
      await page.goto(`${WEB}/#/applications`, { waitUntil: 'domcontentloaded' })
      await page.waitForSelector('.table tbody tr', { timeout: 10000 })
      await page.locator('.table tbody tr').first().click()
      await page.waitForSelector('text=Student profile', { timeout: 10000 })
    } else {
      await page.goto(`${WEB}/#/${route}`, { waitUntil: 'domcontentloaded' })
      await page.waitForSelector('.view', { timeout: 10000 })
    }
    await page.waitForFunction(() => !document.querySelector('.skeleton, .spinner, [aria-busy="true"]'), { timeout: 8000 }).catch(() => {})
    await page.waitForTimeout(700)
    const info = await page.evaluate(() => {
      const v = document.querySelector('.view')
      const text = (v?.innerText || '').trim()
      return {
        len: text.length,
        nan: /\bNaN\b/.test(text),
        undef: /\bundefined\b/.test(text),
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        stuck: /Loading…|Loading\.\.\./.test(text) && text.length < 40,
        head: (v?.querySelector('h1, h2')?.innerText || '').slice(0, 60),
      }
    })
    rows.push({ role, viewport, route, ms: Date.now() - t0, ...info, errors: [...new Set(errs)] })
  }
  await page.close()
}

try {
  for (const role of ['AGENCY', 'MANAGEMENT', 'ADMIN']) {
    const desk = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    await audit(desk, role, 'desktop', [...ROUTES[role], 'applications/__first__'])
    await desk.close()
  }
  const mob = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  await audit(mob, 'AGENCY', 'mobile', ROUTES.AGENCY)
  await mob.close()
} finally {
  await browser.close()
}

let failures = 0
for (const r of rows) {
  const problems = []
  if (r.errors.length) problems.push(r.errors.join(' | '))
  if (r.len < 30) problems.push(`empty view (${r.len} chars)`)
  if (r.stuck) problems.push('still loading')
  if (r.nan) problems.push('shows NaN')
  if (r.undef) problems.push('shows undefined')
  if (r.overflow > 2) problems.push(`overflow ${r.overflow}px`)
  if (r.route === 'applications/__first__' && r.len < 200) problems.push('profile did not load')
  r.ok = problems.length === 0
  r.problems = problems
  if (!r.ok) failures += 1
  console.log(`${r.ok ? 'PASS' : 'FAIL'} [${r.role} ${r.viewport}] /#/${r.route} ${r.ms}ms${r.ok ? '' : ' — ' + problems.join('; ')}`)
}
fs.writeFileSync('var/ui-stability-results.json', JSON.stringify({ at: new Date().toISOString(), web: WEB, total: rows.length, failures, rows }, null, 2))
console.log(`\n${rows.length - failures}/${rows.length} route checks passed`)
process.exit(failures ? 1 : 0)
