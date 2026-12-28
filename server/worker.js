/* Standalone worker process. Runs the durable outbox and scheduled maintenance
   without listening on a port. */

import { startWorker } from './jobs.js'
import { healthy, close } from './sql.js'
import { now } from './store.js'

const log = (level, message, fields = {}) => {
  const line = JSON.stringify({ at: now(), level, service: 'worker', message, ...fields })
  if (level === 'error') console.error(line)
  else console.log(line)
}

async function waitForDatabase(timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await healthy()) return true
    await new Promise((resolve) => { setTimeout(resolve, 1000) })
  }
  return false
}

if (!(await waitForDatabase())) {
  log('error', 'Database is not reachable')
  process.exit(1)
}

startWorker({ log, keepAlive: true })

const shutdown = async (signal) => {
  log('info', 'Worker shutting down', { signal })
  try { await close() } catch { /* already closed */ }
  process.exit(0)
}
process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
