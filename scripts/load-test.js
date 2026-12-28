/* Synthetic load test for the SYCU Agency API.
   Runs only against a dedicated test server (never production, never SYCUMAIN).

   Usage:
     PORT=5192 SYCU_VAR_DIR=/tmp/sycu-load node server/index.js
     SERVER_PID=<pid> USERS=100 SECONDS=45 node scripts/load-test.js

   The script prepares its own synthetic applications through the public API,
   then drives mixed read and write traffic and reports latency percentiles,
   error rates and process resource use.
*/

import { execSync } from 'node:child_process'
import { AsyncLocalStorage } from 'node:async_hooks'
import fs from 'node:fs'
import path from 'node:path'

const als = new AsyncLocalStorage()

const BASE = process.env.SYCU_API || 'http://localhost:5192'
const USERS = Number(process.env.USERS || 100)
const SECONDS = Number(process.env.SECONDS || 45)
const THINK_MS = Number(process.env.THINK_MS ?? 300)
const RAMP_MS = Number(process.env.RAMP_MS ?? 3000)
const SERVER_PID = process.env.SERVER_PID || ''
const DEMO_PASSWORD = 'SycAgent!2026'
/* The Docker stack uses the verified development accounts; the legacy SQLite
   server uses the seeded demo accounts. Pass the values with environment
   variables instead of editing this file. */
const ACCOUNTS = {
  admin: { email: process.env.SYCU_ADMIN_EMAIL || 'admin@sycu.edu.cn', password: process.env.SYCU_ADMIN_PASSWORD || DEMO_PASSWORD },
  management: { email: process.env.SYCU_MANAGEMENT_EMAIL || 'admissions@sycu.edu.cn', password: process.env.SYCU_MANAGEMENT_PASSWORD || DEMO_PASSWORD },
  agency: { email: process.env.SYCU_AGENCY_EMAIL || 'priya@northline.edu', password: process.env.SYCU_AGENCY_PASSWORD || DEMO_PASSWORD },
}
const STAMP = Date.now().toString(36).toUpperCase()

const latencies = []
const statuses = {}
const actionStats = {}
const samples = []
let requestCount = 0
let networkErrors = 0
let writeErrors = 0

const pdf = Buffer.from(`%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n2 0 obj<</Type/Page/Parent 1 0 R>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n`)
const b64 = pdf.toString('base64')

async function call(method, pathname, { token, body } = {}) {
  const started = process.hrtime.bigint()
  const client = als.getStore()?.ip
  let response
  try {
    response = await fetch(BASE + pathname, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(client ? { 'x-forwarded-for': client } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch (error) {
    networkErrors += 1
    statuses.NETWORK = (statuses.NETWORK || 0) + 1
    latencies.push(Number(process.hrtime.bigint() - started) / 1e6)
    return { status: 0, data: null, error }
  }
  const ms = Number(process.hrtime.bigint() - started) / 1e6
  latencies.push(ms)
  requestCount += 1
  statuses[response.status] = (statuses[response.status] || 0) + 1
  let data = null
  try { data = await response.json() } catch { data = null }
  return { status: response.status, data }
}

async function login(email, password) {
  const response = await call('POST', '/api/auth/login', { body: { email, password } })
  return response.data?.token
}

function percentile(values, p) {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]
}

function pick(list) {
  return list[Math.floor(Math.random() * list.length)]
}

const weights = [
  ['dashboard', 22, 'read'],
  ['applications', 24, 'read'],
  ['detail', 14, 'read'],
  ['notifications', 7, 'read'],
  ['capacity', 5, 'read'],
  ['audit', 6, 'read'],
  ['agencies', 4, 'read'],
  ['create', 3, 'write'],
  ['upload', 5, 'write'],
  ['review', 3, 'write'],
  ['transition', 4, 'write'],
  ['notice', 2, 'write'],
  ['export', 0.5, 'write'],
  ['login', 0.5, 'read'],
]
const totalWeight = weights.reduce((sum, [, weight]) => sum + weight, 0)
function chooseAction() {
  let ticket = Math.random() * totalWeight
  for (const [name, weight] of weights) {
    ticket -= weight
    if (ticket <= 0) return name
  }
  return 'applications'
}

function note(action, status) {
  actionStats[action] ||= {}
  actionStats[action][status] = (actionStats[action][status] || 0) + 1
}

async function prepare(adminToken, managementToken, agencyToken) {
  const meta = await call('GET', '/api/meta', { token: managementToken })
  const intake = meta.data.intakes.find((row) => row.code === '2026-09')
  /* Capacity is per intake and country, so every active major uses the same quota. */
  const majors = meta.data.majors.slice(0, 4)
  if (!majors.length) majors.push(...meta.data.majors.slice(0, 3))
  const prepared = { submitted: [], stage2: [], approved: [], pendingDocs: [], managementToken, agencyToken, adminToken, intake }

  /* Keep the synthetic load from exhausting the seeded capacity rules. */
  const capacity = await call('GET', '/api/capacity', { token: managementToken })
  for (const quota of capacity.data?.quotas || []) {
    if (quota.intakeId !== intake.id || quota.capacity >= 1000) continue
    await call('PATCH', `/api/quotas/${quota.id}`, {
      token: managementToken, body: { capacity: 1000, reason: 'Synthetic load test capacity' },
    })
  }

  const createOne = async (index) => {
    const created = await call('POST', '/api/applications', {
      token: agencyToken,
      body: {
        majorId: pick(majors).id, intakeId: intake.id,
        student: {
          passportNo: `LD${STAMP}${String(index).padStart(4, '0')}`, passportCountry: 'India',
          fullName: `Load Student ${STAMP} ${index}`, dob: '2002-05-10', nationality: 'India',
          gender: index % 2 ? 'Female' : 'Male', email: `load${STAMP}${index}@example.com`, phone: '+91 90000 00000',
          academic: { school: 'Load School', year: 2024, gpa: '80%' },
        },
      },
    })
    if (created.status !== 200) {
      console.log('Prepare create failed:', created.status, JSON.stringify(created.data).slice(0, 200))
      return null
    }
    const id = created.data.application.id
    const submitted = await call('POST', `/api/applications/${id}/submit`, { token: agencyToken })
    if (submitted.status !== 200) {
      console.log('Prepare submit failed:', submitted.status, JSON.stringify(submitted.data).slice(0, 200))
      return null
    }
    return id
  }

  for (let batch = 0; batch < 30; batch += 6) {
    const ids = await Promise.all(Array.from({ length: 6 }, (_, offset) => createOne(batch + offset)))
    prepared.submitted.push(...ids.filter(Boolean))
  }

  for (const id of prepared.submitted.slice(0, 8)) {
    await call('POST', `/api/applications/${id}/transition`, { token: managementToken, body: { to: 'UNDER_REVIEW', note: 'load' } })
    const approved = await call('POST', `/api/applications/${id}/transition`, { token: managementToken, body: { to: 'PRE_ADMISSION_APPROVED', note: 'load' } })
    if (approved.status !== 200) continue
    const notice = await call('POST', `/api/applications/${id}/notices`, { token: managementToken, body: { type: 'PRE_ADMISSION' } })
    if (notice.status === 200) prepared.stage2.push(id)
  }

  for (const id of prepared.stage2.slice(0, 6)) {
    const uploaded = await call('POST', `/api/applications/${id}/documents`, {
      token: agencyToken, body: { requirement: 'passport', filename: `passport-${id}.pdf`, mime: 'application/pdf', dataBase64: b64 },
    })
    if (uploaded.status === 200) prepared.pendingDocs.push(uploaded.data.document.id)
  }

  return prepared
}

async function main() {
  const adminToken = await login(ACCOUNTS.admin.email, ACCOUNTS.admin.password)
  const managementToken = await login(ACCOUNTS.management.email, ACCOUNTS.management.password)
  const agencyToken = await login(ACCOUNTS.agency.email, ACCOUNTS.agency.password)
  if (!adminToken || !managementToken || !agencyToken) {
    console.error('Cannot sign in to the test server. Check that it is running with demo data on', BASE)
    process.exit(1)
  }

  console.log(`Preparing synthetic applications on ${BASE} ...`)
  const ctx = await prepare(adminToken, managementToken, agencyToken)
  console.log(`Prepared: ${ctx.submitted.length} submitted, ${ctx.stage2.length} stage-2, ${ctx.pendingDocs.length} pending documents`)

  let running = true
  const cpuSamples = []
  const timer = setInterval(() => {
    if (!SERVER_PID) return
    try {
      const output = execSync(`ps -o %cpu=,rss= -p ${SERVER_PID}`, { encoding: 'utf8' }).trim()
      const [cpu, rss] = output.split(/\s+/).map(Number)
      cpuSamples.push({ cpu, rss })
    } catch { /* process gone */ }
  }, 2000)
  timer.unref?.()

  const end = Date.now() + SECONDS * 1000
  const start = Date.now()

  async function virtualUser(index) {
    return als.run({ ip: `10.${Math.floor(index / 250)}.${index % 250}.7` }, async () => {
    if (RAMP_MS) await new Promise((resolve) => setTimeout(resolve, (index * RAMP_MS) / Math.max(1, USERS)))
    while (running && Date.now() < end) {
      const action = chooseAction()
      let response
      try {
        if (action === 'dashboard') response = await call('GET', '/api/dashboard', { token: index % 2 ? ctx.managementToken : ctx.adminToken })
        else if (action === 'applications') response = await call('GET', `/api/applications?pageSize=20&q=${index % 5 === 0 ? 'a' : ''}&page=${1 + (index % 3)}`, { token: ctx.managementToken })
        else if (action === 'detail') {
          const id = pick(ctx.submitted.length ? ctx.submitted : ctx.stage2)
          response = await call('GET', `/api/applications/${id}`, { token: ctx.managementToken })
        } else if (action === 'notifications') response = await call('GET', '/api/notifications', { token: ctx.agencyToken })
        else if (action === 'capacity') response = await call('GET', '/api/capacity', { token: ctx.managementToken })
        else if (action === 'audit') response = await call('GET', '/api/audit?pageSize=50', { token: ctx.adminToken })
        else if (action === 'agencies') response = await call('GET', '/api/agencies', { token: ctx.managementToken })
        else if (action === 'create') {
          const meta = await call('GET', '/api/meta', { token: ctx.agencyToken })
          const major = pick(meta.data.majors)
          response = await call('POST', '/api/applications', {
            token: ctx.agencyToken,
            body: {
              majorId: major.id, intakeId: ctx.intake.id,
              student: {
                passportNo: `LW${STAMP}${Math.floor(Math.random() * 1e8)}`, passportCountry: 'India',
                fullName: `Load Write ${STAMP}`, dob: '2001-01-01', nationality: 'India', gender: 'Male',
                email: `lw${STAMP}${Math.random().toString(36).slice(2)}@example.com`,
              },
            },
          })
          if (response.status === 200) ctx.submitted.push(response.data.application.id)
        } else if (action === 'upload') {
          const id = pick(ctx.stage2.length ? ctx.stage2 : ctx.submitted)
          response = await call('POST', `/api/applications/${id}/documents`, {
            token: ctx.agencyToken,
            body: { requirement: 'photo', filename: `photo-${Date.now()}.pdf`, mime: 'application/pdf', dataBase64: b64 },
          })
          if (response.status === 200) ctx.pendingDocs.push(response.data.document.id)
        } else if (action === 'review') {
          if (!ctx.pendingDocs.length) response = await call('GET', '/api/notifications', { token: ctx.agencyToken })
          else {
            const id = ctx.pendingDocs.pop()
            response = await call('PATCH', `/api/documents/${id}/review`, { token: ctx.managementToken, body: { decision: 'ACCEPT' } })
          }
        } else if (action === 'transition') {
          const id = pick(ctx.submitted)
          response = await call('POST', `/api/applications/${id}/transition`, { token: ctx.managementToken, body: { to: 'UNDER_REVIEW', note: 'load' } })
          if (response.status === 200) ctx.approved.push(id)
        } else if (action === 'notice') {
          if (!ctx.approved.length) response = await call('GET', '/api/dashboard', { token: ctx.managementToken })
          else {
            const id = ctx.approved.pop()
            response = await call('POST', `/api/applications/${id}/transition`, { token: ctx.managementToken, body: { to: 'PRE_ADMISSION_APPROVED', note: 'load' } })
            if (response.status === 200) {
              const notice = await call('POST', `/api/applications/${id}/notices`, { token: ctx.managementToken, body: { type: 'PRE_ADMISSION' } })
              if (notice.status === 200) ctx.stage2.push(id)
              response = notice
            }
          }
        } else if (action === 'export') response = await call('POST', '/api/exports', { token: ctx.managementToken, body: { intakeId: ctx.intake.id, note: 'load test' } })
        else if (action === 'login') response = await call('POST', '/api/auth/login', { body: { email: ACCOUNTS.management.email, password: ACCOUNTS.management.password } })

        if (action === 'login' && response?.data?.user) note('login', 200)
        else note(action, response?.status ?? 0)
        if (response && response.status >= 500) writeErrors += 1
      } catch (error) {
        networkErrors += 1
        note(action, 'EXCEPTION')
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      if (THINK_MS) await new Promise((resolve) => setTimeout(resolve, THINK_MS * (0.6 + Math.random() * 0.8)))
    }
    })
  }

  await Promise.all(Array.from({ length: USERS }, (_, index) => virtualUser(index)))
  running = false
  clearInterval(timer)

  const elapsed = (Date.now() - start) / 1000
  const nonNetwork = latencies.length
  const serverErrors = Object.entries(statuses)
    .filter(([code]) => Number(code) >= 500)
    .reduce((sum, [, count]) => sum + count, 0)
  const clientErrors = Object.entries(statuses)
    .filter(([code]) => Number(code) >= 400 && Number(code) < 500)
    .reduce((sum, [, count]) => sum + count, 0)

  const summary = {
    at: new Date().toISOString(),
    base: BASE,
    users: USERS,
    thinkTimeMs: THINK_MS,
    seconds: elapsed,
    requests: requestCount,
    requestsPerSecond: Number((requestCount / elapsed).toFixed(1)),
    latencyMs: {
      p50: Number(percentile(latencies, 50).toFixed(1)),
      p95: Number(percentile(latencies, 95).toFixed(1)),
      p99: Number(percentile(latencies, 99).toFixed(1)),
      max: Number(Math.max(...latencies).toFixed(1)),
    },
    statuses,
    clientErrors,
    serverErrors,
    networkErrors,
    errorRate: Number((((serverErrors + networkErrors) / Math.max(1, nonNetwork)) * 100).toFixed(2)),
    actions: actionStats,
    process: SERVER_PID ? {
      samples: cpuSamples.length,
      cpuAvg: Number((cpuSamples.reduce((sum, row) => sum + row.cpu, 0) / Math.max(1, cpuSamples.length)).toFixed(1)),
      cpuMax: Number(Math.max(0, ...cpuSamples.map((row) => row.cpu)).toFixed(1)),
      rssPeakMb: Number((Math.max(0, ...cpuSamples.map((row) => row.rss)) / 1024).toFixed(1)),
    } : null,
  }

  const file = path.join('var', `load-${USERS}-users-${THINK_MS}ms.json`)
  fs.mkdirSync('var', { recursive: true })
  fs.writeFileSync(file, JSON.stringify(summary, null, 2))
  console.log(JSON.stringify(summary, null, 2))
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
