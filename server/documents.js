import fs from 'node:fs'
import path from 'node:path'
import net from 'node:net'
import crypto from 'node:crypto'
import { VAR_DIR, DOCUMENT_DIR } from './paths.js'
import { now, uuid, setting, get, run, tx } from './store.js'

const STORAGE_DIR = DOCUMENT_DIR
const KEY_FILE = path.join(VAR_DIR, 'storage.key')
fs.mkdirSync(STORAGE_DIR, { recursive: true })

function loadKey() {
  if (process.env.SYCU_STORAGE_KEY) {
    return Buffer.from(process.env.SYCU_STORAGE_KEY, 'hex')
  }
  /* Containers receive the key as a mounted secret, never inside the image. */
  if (process.env.SYCU_STORAGE_KEY_FILE) {
    return Buffer.from(fs.readFileSync(process.env.SYCU_STORAGE_KEY_FILE, 'utf8').trim(), 'hex')
  }
  if (fs.existsSync(KEY_FILE)) return Buffer.from(fs.readFileSync(KEY_FILE, 'utf8').trim(), 'hex')
  const key = crypto.randomBytes(32)
  fs.writeFileSync(KEY_FILE, key.toString('hex'), { mode: 0o600 })
  return key
}

let key = loadKey()

const MAGIC = [
  { mime: 'application/pdf', test: (buffer) => buffer.subarray(0, 5).toString('latin1') === '%PDF-' },
  { mime: 'image/jpeg', test: (buffer) => buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff },
  { mime: 'image/png', test: (buffer) => buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: 'video/mp4', test: (buffer) => buffer.subarray(4, 8).toString('latin1') === 'ftyp' },
]

/* Pixel size of a PNG or JPEG, read from the header. Returns null when the
   header is not recognised. Used for the brochure photograph rule (295 x 413). */
export function imageSize(buffer) {
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && buffer.length >= 24) {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) { offset += 1; continue }
      const marker = buffer[offset + 1]
      const length = buffer.readUInt16BE(offset + 2)
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) }
      }
      offset += 2 + length
    }
  }
  return null
}

const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'

export function sniffMime(buffer) {
  return MAGIC.find((entry) => entry.test(buffer))?.mime || null
}

export function encrypt(buffer) {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([cipher.update(buffer), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted])
}

export function decrypt(buffer) {
  const iv = buffer.subarray(0, 12)
  const tag = buffer.subarray(12, 28)
  const body = buffer.subarray(28)
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(body), decipher.final()])
}

export function storeBuffer(buffer) {
  const storageKey = `${uuid()}.bin`
  const target = path.join(STORAGE_DIR, storageKey)
  fs.writeFileSync(target, encrypt(buffer), { mode: 0o600 })
  return storageKey
}

export function readStored(storageKey) {
  const target = path.join(STORAGE_DIR, storageKey)
  if (!target.startsWith(STORAGE_DIR) || !fs.existsSync(target)) return null
  return decrypt(fs.readFileSync(target))
}

export function removeStored(storageKey) {
  const target = path.join(STORAGE_DIR, storageKey)
  if (target.startsWith(STORAGE_DIR) && fs.existsSync(target)) fs.unlinkSync(target)
}

export function checksum(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex')
}

/* Scanner interface. ClamAV is used when CLAMAV_HOST is set. If no scanner is
   configured the upload is kept in quarantine unless the institution has set
   documents.requireScan to false. Scanning failures never release a file. */
async function scanWithClamav(buffer) {
  const host = process.env.CLAMAV_HOST
  if (!host) return { status: 'UNAVAILABLE' }
  const [address, port = '3310'] = host.split(':')
  return new Promise((resolve) => {
    const socket = new net.Socket()
    const chunks = []
    const timer = setTimeout(() => {
      socket.destroy()
      resolve({ status: 'FAILED', detail: 'scanner timeout' })
    }, 10000)
    socket.connect(Number(port), address, () => {
      socket.write('zINSTREAM\0')
      const length = Buffer.alloc(4)
      length.writeUInt32BE(buffer.length)
      socket.write(length)
      socket.write(buffer)
      socket.write(Buffer.from([0, 0, 0, 0]))
    })
    socket.on('data', (chunk) => chunks.push(chunk))
    socket.on('error', (error) => {
      clearTimeout(timer)
      resolve({ status: 'FAILED', detail: error.message })
    })
    socket.on('close', () => {
      clearTimeout(timer)
      const answer = Buffer.concat(chunks).toString('utf8')
      if (/FOUND/.test(answer)) return resolve({ status: 'INFECTED', detail: answer.trim() })
      if (/OK/.test(answer)) return resolve({ status: 'CLEAN' })
      resolve({ status: 'FAILED', detail: answer.trim() || 'no answer' })
    })
  })
}

export async function scanBuffer(buffer) {
  if (buffer.includes(EICAR)) return { status: 'INFECTED', detail: 'EICAR test signature' }
  return scanWithClamav(buffer)
}

export async function saveUpload({ applicationId, requirementCode, filename, mime, buffer, user, supersedes = null, kind = 'AGENCY', issuedOn = null }) {
  const config = await setting('documents', {})
  const requirement = await get('SELECT * FROM document_requirements WHERE code = ?', [requirementCode])
  let ruleMimes = null
  try { ruleMimes = requirement?.allowed_mimes ? JSON.parse(requirement.allowed_mimes) : null } catch { ruleMimes = null }
  const allowed = (ruleMimes || config.allowedMime || ['application/pdf', 'image/jpeg', 'image/png']).filter((value) => value !== 'video/mp4' || ruleMimes)
  const videoMax = Number(await setting('documentRules', {}).then((rules) => rules.videoMaxBytes)) || 100 * 1024 * 1024
  const maxBytes = requirement?.max_kb ? requirement.max_kb * 1024 : (config.maxBytes || 16 * 1024 * 1024)

  if (!buffer?.length) throw Object.assign(new Error('The file is empty.'), { status: 400, code: 'empty_file' })
  const sniffed = sniffMime(buffer)
  const declared = String(mime || '').toLowerCase()
  const limit = sniffed === 'video/mp4' ? Math.min(maxBytes, videoMax) : maxBytes
  if (sniffed === 'video/mp4' && !allowed.includes('video/mp4')) {
    throw Object.assign(new Error('This document must be a PDF or an image.'), { status: 415, code: 'unsupported_file' })
  }
  if (!sniffed || !allowed.includes(sniffed) || (declared && declared !== sniffed)) {
    const names = allowed.map((value) => value.split('/')[1].toUpperCase()).join(', ')
    throw Object.assign(new Error(`This document accepts: ${names}.`), { status: 415, code: 'unsupported_file' })
  }
  if (buffer.length > limit) {
    throw Object.assign(new Error(`The file must be ${Math.round(limit / 1024)} KB or smaller.`), { status: 413, code: 'file_too_large' })
  }

  const validation = {}
  if (requirement?.min_width || requirement?.min_height) {
    const size = imageSize(buffer)
    validation.width = size?.width || null
    validation.height = size?.height || null
    if (!size || size.width < requirement.min_width || size.height < requirement.min_height) {
      throw Object.assign(new Error(`The photograph must be at least ${requirement.min_width} × ${requirement.min_height} pixels.`), { status: 422, code: 'image_too_small' })
    }
  }
  if (requirement?.validity_months) {
    if (!issuedOn || !/^\d{4}-\d{2}-\d{2}$/.test(String(issuedOn))) {
      throw Object.assign(new Error(`Enter the date this document was issued. It must be issued within the last ${requirement.validity_months} months.`), { status: 400, code: 'issued_date_required' })
    }
    const issued = new Date(issuedOn).getTime()
    if (Number.isNaN(issued) || issued > Date.now() + 86400000) throw Object.assign(new Error('The issue date is not valid.'), { status: 400, code: 'invalid_issue_date' })
    const monthsAgo = new Date()
    monthsAgo.setMonth(monthsAgo.getMonth() - requirement.validity_months)
    if (issued < monthsAgo.getTime()) {
      throw Object.assign(new Error(`This document must be issued within the last ${requirement.validity_months} months.`), { status: 422, code: 'document_expired' })
    }
    validation.issuedOn = issuedOn
  }

  const scan = await scanBuffer(buffer)
  const configRequiresScan = config.requireScan !== false && ruleMimes === null
  let status = 'PENDING_REVIEW'
  if (scan.status === 'INFECTED') throw Object.assign(new Error('The file did not pass the malware check.'), { status: 422, code: 'malware_detected' })
  if (scan.status === 'FAILED' || (configRequiresScan && scan.status !== 'CLEAN')) status = 'QUARANTINED'

  const previous = supersedes ? await get('SELECT * FROM documents WHERE id = ?', [supersedes]) : null
  if (supersedes && (!previous || previous.application_id !== applicationId)) {
    throw Object.assign(new Error('The document to replace was not found on this application.'), { status: 404, code: 'not_found' })
  }
  if (previous && previous.status === 'SUPERSEDED') throw Object.assign(new Error('That version was already replaced.'), { status: 409, code: 'superseded' })
  const id = uuid()
  let storageKey = null
  try {
    return await tx(async () => {
      const version = previous ? previous.version + 1 : ((await get('SELECT MAX(version) AS version FROM documents WHERE application_id = ? AND requirement_code = ?', [applicationId, requirementCode]))?.version || 0) + 1
      storageKey = storeBuffer(buffer)
      await run(`INSERT INTO documents
        (id, application_id, requirement_code, kind, filename, mime, size, sha256, storage_key, status, scan_status, version, uploaded_by, uploaded_at, supersedes, issued_on, validation)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, applicationId, requirementCode, kind, path.basename(String(filename || 'upload')).slice(0, 180), sniffed, buffer.length,
        checksum(buffer), storageKey, status, scan.status, version, user.id, now(), supersedes, issuedOn || null, JSON.stringify(validation)])

      if (previous) {
        const replaced = await run("UPDATE documents SET status = 'SUPERSEDED', replacement_requested = 0 WHERE id = ? AND status <> 'SUPERSEDED'", [previous.id])
        if (replaced.changes !== 1) throw Object.assign(new Error('That version was already replaced.'), { status: 409, code: 'superseded' })
      }
      return { document: await get('SELECT * FROM documents WHERE id = ?', [id]), scan }
    })
  } catch (error) {
    if (storageKey) removeStored(storageKey)
    throw error
  }
}
