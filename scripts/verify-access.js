/* Independent access verification for the development accounts.
   Checks authentication, the first-login password gate, role boundaries
   and cross-agency isolation against the running API.

   Usage: node scripts/verify-access.js   (API must listen on PORT, default 5190)
*/

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { run, now, close } from '../server/store.js'
import { VAR_DIR } from '../server/paths.js'
import { hashPassword } from '../server/passwords.js'

const BASE = process.env.SYCU_API || `http://127.0.0.1:${process.env.PORT || 5190}`
const results = []
let failures = 0

const pass = (name, detail) => { results.push({ check: name, result: 'PASS', detail }); console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`) }
const fail = (name, detail) => { failures += 1; results.push({ check: name, result: 'FAIL', detail }); console.log(`FAIL  ${name}${detail ? ' — ' + detail : ''}`) }

async function request(method, pathname, { token, body } = {}) {
  const response = await fetch(BASE + pathname, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  let data = null
  try { data = await response.json() } catch { data = null }
  return { status: response.status, data }
}

async function login(email, password) {
  const response = await request('POST', '/api/auth/login', { body: { email, password } })
  return response
}

async function main() {
  const file = path.join(VAR_DIR, 'dev-accounts.json')
  if (!fs.existsSync(file)) {
    console.error('Run node scripts/dev-accounts.js first.')
    process.exit(1)
  }
  const credentials = JSON.parse(fs.readFileSync(file, 'utf8')).accounts

  const health = await request('GET', '/api/health')
  health.status === 200 ? pass('Health endpoint', `${health.data.database}, ${health.data.applications} applications`) : fail('Health endpoint', `status ${health.status}`)

  /* ---- first-login password gate, with a throwaway account ---- */
  const tempEmail = `qa.forcechange.${Date.now()}@sycu.dev`
  const tempInitial = `Temp-${crypto.randomBytes(6).toString('hex')}1!`
  const tempFinal = `Final-${crypto.randomBytes(6).toString('hex')}2!`
  const tempId = `USR-QA-${Date.now()}`
  await run(`INSERT INTO users (id, email, name, role, agency_id, password_hash, must_change_password, status, created_at, updated_at)
    VALUES (?, ?, 'QA Password Gate', 'MANAGEMENT', NULL, ?, 1, 'ACTIVE', ?, ?)`,
  [tempId, tempEmail, hashPassword(tempInitial), now(), now()])

  const gateLogin = await login(tempEmail, tempInitial)
  gateLogin.status === 200 && gateLogin.data.user?.mustChangePassword === true
    ? pass('Login with temporary password', 'mustChangePassword = true')
    : fail('Login with temporary password', `status ${gateLogin.status}`)

  const blocked = await request('GET', '/api/dashboard', { token: gateLogin.data?.token })
  blocked.status === 403 && blocked.data?.error?.code === 'password_change_required'
    ? pass('Protected endpoint blocked before password change', '403 password_change_required')
    : fail('Protected endpoint blocked before password change', `status ${blocked.status}`)

  const changed = await request('POST', '/api/auth/change-password', {
    token: gateLogin.data?.token,
    body: { current: tempInitial, next: tempFinal },
  })
  changed.status === 200 ? pass('Password change', 'new password accepted') : fail('Password change', `status ${changed.status} ${JSON.stringify(changed.data)}`)

  const afterChange = await login(tempEmail, tempFinal)
  const unlocked = await request('GET', '/api/dashboard', { token: afterChange.data?.token })
  afterChange.status === 200 && unlocked.status === 200
    ? pass('Access after password change', 'dashboard 200')
    : fail('Access after password change', `login ${afterChange.status}, dashboard ${unlocked.status}`)

  await run('DELETE FROM sessions WHERE user_id = ?', [tempId])
  await run('DELETE FROM users WHERE id = ?', [tempId])

  /* ---- the three delivered roles ---- */
  const tokens = {}
  const users = {}
  for (const [key, account] of Object.entries(credentials)) {
    const response = await login(account.email, account.password)
    const ok = response.status === 200 && response.data?.user?.role === account.role
    ok ? pass(`${key} login`, `${response.data.user.role} ${response.data.user.email}`) : fail(`${key} login`, `status ${response.status}`)
    tokens[key] = response.data?.token
    users[key] = response.data?.user
  }

  for (const key of ['admin', 'management', 'agency']) {
    const response = await request('GET', '/api/dashboard', { token: tokens[key] })
    const shaped = response.status === 200 && response.data && typeof response.data === 'object'
    shaped ? pass(`${key} dashboard`, `${Object.keys(response.data).length} sections`) : fail(`${key} dashboard`, `status ${response.status}`)
  }

  /* ---- role boundaries ---- */
  const adminAgencies = await request('GET', '/api/agencies', { token: tokens.admin })
  adminAgencies.status === 200 ? pass('Admin reads agencies', `${(adminAgencies.data.agencies || adminAgencies.data || []).length} rows`) : fail('Admin reads agencies', `status ${adminAgencies.status}`)

  const agencyAgencies = await request('GET', '/api/agencies', { token: tokens.agency })
  const ownAgencyList = agencyAgencies.data?.agencies || []
  agencyAgencies.status === 200 && ownAgencyList.length === 1 && ownAgencyList[0].id === users.agency?.agencyId
    ? pass('Agency sees only its own organisation', ownAgencyList[0]?.ref || 'single row')
    : fail('Agency sees only its own organisation', `status ${agencyAgencies.status}, ${ownAgencyList.length} rows`)

  const agencyContract = await request('PATCH', `/api/agencies/${credentials.agency.agencyId}`, {
    token: tokens.agency, body: { contractEnd: '2030-12-31', reason: 'qa' },
  })
  agencyContract.status === 403 ? pass('Agency cannot edit its contract', '403') : fail('Agency cannot edit its contract', `status ${agencyContract.status}`)

  const agencyConfig = await request('PUT', '/api/settings/eligibility', {
    token: tokens.agency, body: { value: { maxAge: 31 }, reason: 'qa' },
  })
  agencyConfig.status === 403 ? pass('Agency cannot change settings', '403') : fail('Agency cannot change settings', `status ${agencyConfig.status}`)

  const managementAgencies = await request('POST', '/api/agencies', { token: tokens.management, body: { name: 'Blocked Test Agency', country: 'India' } })
  managementAgencies.status === 403 ? pass('Management cannot create agencies', '403') : fail('Management cannot create agencies', `status ${managementAgencies.status}`)

  const managementUsers = await request('GET', '/api/users', { token: tokens.management })
  managementUsers.status === 403 ? pass('Management cannot list accounts', '403') : fail('Management cannot list accounts', `status ${managementUsers.status}`)

  /* ---- cross-agency isolation ---- */
  const northline = credentials.agency.agencyId
  /* Pick another agency first, then ask for one of its applications. Listing
     every application and filtering would only see the newest page. */
  const agencyList = await request('GET', '/api/agencies', { token: tokens.admin })
  const otherAgency = (agencyList.data?.agencies || []).find((row) => row.id !== northline)
  const foreignList = otherAgency
    ? await request('GET', `/api/applications?pageSize=5&agencyId=${otherAgency.id}`, { token: tokens.admin })
    : { data: { applications: [] } }
  const rows = foreignList.data?.applications || []
  const foreign = rows.find((row) => (row.agencyId || row.agency_id || row.agency?.id) !== northline)

  const own = await request('GET', '/api/applications?pageSize=100', { token: tokens.agency })
  const ownRows = own.data?.applications || own.data?.items || []
  const scoped = ownRows.every((row) => (row.agencyId || row.agency_id || row.agency?.id) === northline)
  scoped && ownRows.length > 0
    ? pass('Agency list is scoped', `${ownRows.length} own applications, none foreign`)
    : fail('Agency list is scoped', `${ownRows.length} rows, scoped=${scoped}`)

  if (foreign) {
    const foreignId = foreign.id
    const direct = await request('GET', `/api/applications/${foreignId}`, { token: tokens.agency })
    direct.status === 404 ? pass('Foreign application detail denied', '404') : fail('Foreign application detail denied', `status ${direct.status}`)
    const download = await request('GET', `/api/applications/${foreignId}/documents`, { token: tokens.agency })
    download.status === 404 || download.status === 403
      ? pass('Foreign application documents denied', String(download.status))
      : fail('Foreign application documents denied', `status ${download.status}`)
  } else {
    fail('Cross-agency test data', 'no foreign application found')
  }

  const report = { at: now(), base: BASE, failures, results }
  fs.writeFileSync(path.join(VAR_DIR, 'access-verification.json'), JSON.stringify(report, null, 2))
  console.log(`\n${results.length - failures}/${results.length} checks passed.`)
  await close()
  process.exit(failures ? 1 : 0)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
