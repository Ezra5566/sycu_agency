/* Development demonstration accounts.

   Two separate switches, on purpose:

   * SYCU_DEMO (default on) seeds SQLite demo data and exposes the seeded accounts.
   * SYCU_LOGIN_HINTS=1 shows the login-hint box with the accounts from
     var/dev-accounts.json. It is off unless someone asks for it, so a production
     release cannot show passwords by accident.

   Production must set SYCU_DEMO=0 and leave SYCU_LOGIN_HINTS unset. */

import fs from 'node:fs'
import path from 'node:path'
import { VAR_DIR } from './paths.js'

export const DEMO_PASSWORD = 'SycAgent!2026'

export const DEMO_ACCOUNTS = {
  admin: { email: 'admin@sycu.edu.cn', password: DEMO_PASSWORD },
  management: { email: 'admissions@sycu.edu.cn', password: DEMO_PASSWORD },
  agency: { email: 'priya@northline.edu', password: DEMO_PASSWORD },
}

/* The three accounts to show on the sign-in page for a demonstration. They come
   from the file that the provisioning script writes, so the hint always matches
   the password the database really has. */
export function loginAccounts() {
  if (process.env.SYCU_LOGIN_HINTS !== '1') return null
  const file = process.env.SYCU_LOGIN_HINTS_FILE || path.join(VAR_DIR, 'dev-accounts.json')
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8')).accounts || {}
    const pick = (key, label) => (data[key]?.email && data[key]?.password
      ? { email: data[key].email, password: data[key].password, label }
      : null)
    const hints = {
      admin: pick('admin', 'Administrator'),
      management: pick('management', 'Management'),
      agency: pick('agency', 'Agency (Northline)'),
    }
    return Object.values(hints).some(Boolean) ? hints : null
  } catch {
    return null
  }
}
