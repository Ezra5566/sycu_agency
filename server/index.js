/* ------------------------------------------------------------------
   SYCU Agency Admissions API.

   One binary, two roles:
     SYCU_ROLE=api      HTTP API (default)
     SYCU_ROLE=worker   background jobs only, no HTTP listener

   The in-process timers are kept only for the legacy single-process SQLite
   development stack (SYCU_INLINE_WORKER=1). The Docker stack runs the worker as
   its own service.
------------------------------------------------------------------- */

import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { now } from './store.js'
import { get, describe, healthy, poolStats, close } from './sql.js'
import { createApi, json, clientIp } from './api.js'
import { ROOT } from './paths.js'
import { runMaintenance, runOutbox, startWorker } from './jobs.js'

const DIST = path.join(ROOT, 'dist')
const PORT = Number(process.env.PORT) || 5190
const HOST = process.env.HOST || '127.0.0.1'
const ROLE = process.env.SYCU_ROLE === 'worker' ? 'worker' : 'api'
const MAX_BODY = Number(process.env.SYCU_MAX_BODY) || 16 * 1024 * 1024
const INLINE_WORKER = process.env.SYCU_INLINE_WORKER === '1'

const dispatch = createApi()

/* --------------------------------- logging -------------------------------- */

function log(level, message, fields = {}) {
  const line = JSON.stringify({ at: now(), level, service: ROLE, message, ...fields })
  if (level === 'error') console.error(line)
  else console.log(line)
}

/* ---------------------------------- http ---------------------------------- */

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('The upload is too large.'), { status: 413, code: 'payload_too_large' }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      if (!raw) return resolve({})
      try {
        resolve(JSON.parse(raw))
      } catch {
        reject(Object.assign(new Error('The request body is not valid JSON.'), { status: 400, code: 'invalid_json' }))
      }
    })
    req.on('error', reject)
  })
}

const buckets = new Map()

function rateLimited(ip) {
  if (process.env.SYCU_LOAD_TEST === '1') return false
  const window = Math.floor(Date.now() / 60000)
  const key = `${ip}|${window}`
  const count = (buckets.get(key) || 0) + 1
  buckets.set(key, count)
  if (buckets.size > 5000) {
    for (const entry of buckets.keys()) {
      if (!entry.endsWith(`|${window}`)) buckets.delete(entry)
    }
  }
  return count > 400
}

function securityHeaders(res, secure) {
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('x-frame-options', 'DENY')
  res.setHeader('referrer-policy', 'same-origin')
  res.setHeader('permissions-policy', 'camera=(), microphone=(), geolocation=()')
  res.setHeader('content-security-policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
    "font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'")
  if (secure) res.setHeader('strict-transport-security', 'max-age=31536000; includeSubDomains')
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

function serveStatic(req, res, pathname) {
  if (!fs.existsSync(DIST)) {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
    return res.end('SYCU agency API is running. Run `npm run build` to serve the portal.\n')
  }
  const relative = decodeURIComponent(pathname === '/' ? '/index.html' : pathname)
  const target = path.join(DIST, relative)
  if (!target.startsWith(DIST)) {
    res.writeHead(403)
    return res.end('Forbidden')
  }
  const file = fs.existsSync(target) && fs.statSync(target).isFile() ? target : path.join(DIST, 'index.html')
  const ext = path.extname(file)
  res.writeHead(200, {
    'content-type': MIME[ext] || 'application/octet-stream',
    'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
  })
  if (req.method === 'HEAD') return res.end()
  fs.createReadStream(file).pipe(res)
}

const server = http.createServer(async (req, res) => {
  const requestId = String(req.headers['x-request-id'] || crypto.randomUUID())
  res.setHeader('x-request-id', requestId)
  const secure = req.headers['x-forwarded-proto'] === 'https' || process.env.SYCU_SECURE === '1'
  securityHeaders(res, secure)

  const started = Date.now()
  res.on('finish', () => {
    if (!req.url?.startsWith('/api/')) return
    const elapsed = Date.now() - started
    if (elapsed > 1000 || res.statusCode >= 500) {
      log('info', 'Slow or failed request', { requestId, method: req.method, path: req.url, status: res.statusCode, ms: elapsed })
    }
  })

  const url = new URL(req.url, `http://${req.headers.host || `${HOST}:${PORT}`}`)
  const ip = clientIp(req)

  if (!url.pathname.startsWith('/api/')) {
    if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res, url.pathname)
    res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8' })
    return res.end('Method not allowed')
  }

  if (rateLimited(ip)) {
    return json(res, 429, { error: { code: 'rate_limited', message: 'Too many requests. Slow down and try again.' } })
  }

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'access-control-allow-origin': 'same-origin',
      'access-control-allow-headers': 'content-type, authorization, x-sycu-csrf, x-request-id',
      'access-control-allow-methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
    })
    return res.end()
  }

  try {
    if (!['GET', 'HEAD'].includes(req.method)) req.body = await readBody(req)
    const handled = await dispatch(req, res, url, { requestId })
    if (!handled) json(res, 404, { error: { code: 'not_found', message: 'Unknown API route.' } })
  } catch (error) {
    const status = error.status || 500
    if (status >= 500) log('error', error.message, { requestId, path: url.pathname, stack: error.stack })
    if (!res.headersSent) {
      json(res, status, {
        error: { code: error.code || 'server_error', message: status === 500 ? 'The request could not be completed.' : error.message },
        requestId,
      })
    } else {
      res.end()
    }
  }
})

/* --------------------------------- start ---------------------------------- */

async function waitForDatabase(timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs
  let attempt = 0
  while (Date.now() < deadline) {
    attempt += 1
    if (await healthy()) return true
    log('info', 'Database not ready, retrying', { attempt })
    await new Promise((resolve) => { setTimeout(resolve, Math.min(2000, 250 * attempt)) })
  }
  return false
}

let mailTimer = null
let maintenanceTimer = null

function startInlineWorker() {
  mailTimer = setInterval(() => {
    runOutbox().catch((error) => log('error', 'Outbox pass failed', { error: error.message }))
  }, 5000)
  maintenanceTimer = setInterval(() => {
    runMaintenance().catch((error) => log('error', 'Maintenance pass failed', { error: error.message }))
  }, 60 * 60 * 1000)
  mailTimer.unref?.()
  maintenanceTimer.unref?.()
  runOutbox().catch((error) => log('error', 'Outbox pass failed', { error: error.message }))
  runMaintenance().catch((error) => log('error', 'Maintenance pass failed', { error: error.message }))
}

await (async () => {
  if (!(await waitForDatabase())) {
    log('error', 'Database is not reachable')
    process.exit(1)
  }
  if (INLINE_WORKER) startInlineWorker()
  if (ROLE === 'worker') {
    startWorker({ log })
    return
  }
  server.listen(PORT, HOST, () => {
    log('info', 'SYCU agency API listening', { host: HOST, port: PORT, database: describe() })
  })
})()

async function shutdown(signal) {
  log('info', 'Shutting down', { signal })
  clearInterval(mailTimer)
  clearInterval(maintenanceTimer)
  const done = async () => {
    try { await close() } catch { /* connection already closed */ }
    process.exit(0)
  }
  if (!server.listening) return done()
  server.close(() => { done() })
  setTimeout(() => { process.exit(0) }, 8000).unref()
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))

/* Liveness details for the container health check and the operator. */
export async function healthSnapshot() {
  return {
    ok: await healthy(),
    role: ROLE,
    database: describe(),
    pool: await poolStats(),
    majors: (await get('SELECT COUNT(*) AS count FROM majors'))?.count ?? 0,
    applications: (await get('SELECT COUNT(*) AS count FROM applications'))?.count ?? 0,
  }
}

export { server }
