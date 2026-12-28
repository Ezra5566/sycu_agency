const BASE = import.meta.env.VITE_API_BASE || '/api'
const TOKEN_KEY = 'sycuagent:token'

let translateMessage = (message) => message

/* The locale provider registers its translator here, so server messages and
   network errors can use Chinese or an extra language without a reload. */
export function setErrorTranslator(fn) {
  translateMessage = typeof fn === 'function' ? fn : (message) => message
}

const message = (text, fallback) => translateMessage(text || fallback)

export class ApiError extends Error {
  constructor(message, code = 'request_failed', status = 0) {
    super(message)
    this.code = code
    this.status = status
  }
}

let token = (() => {
  try {
    return localStorage.getItem(TOKEN_KEY) || null
  } catch {
    return null
  }
})()

export function setToken(next) {
  token = next || null
  try {
    if (next) localStorage.setItem(TOKEN_KEY, next)
    else localStorage.removeItem(TOKEN_KEY)
  } catch { /* storage unavailable */ }
}

export const getToken = () => token

async function request(path, { method = 'GET', body, auth = true, raw = false } = {}) {
  const headers = { accept: 'application/json', 'x-sycu-csrf': 'agency' }
  if (body !== undefined) headers['content-type'] = 'application/json'
  if (auth && token) headers.authorization = `Bearer ${token}`

  let response
  try {
    response = await fetch(`${BASE}${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiError(message('The server is not available. Try again.'), 'network_error')
  }

  if (raw) {
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}))
      if (response.status === 401) window.dispatchEvent(new CustomEvent('sycu:unauthorized'))
      throw new ApiError(message(payload?.error?.message, 'The download failed.'), payload?.error?.code, response.status)
    }
    return response
  }

  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    if (response.status === 401 && auth) {
      setToken(null)
      window.dispatchEvent(new CustomEvent('sycu:unauthorized'))
    }
    throw new ApiError(message(payload?.error?.message, 'The request could not be completed.'),
      payload?.error?.code || 'request_failed', response.status)
  }
  return payload
}

/* Upload a file as the raw request body. Used for large documents such as the
   100 MB video, where base64 JSON would be too large. */
async function uploadRaw(path, file) {
  const headers = { accept: 'application/json', 'content-type': 'application/octet-stream', 'x-sycu-csrf': 'agency' }
  if (token) headers.authorization = `Bearer ${token}`
  let response
  try {
    response = await fetch(`${BASE}${path}`, { method: 'POST', headers, credentials: 'same-origin', body: file })
  } catch {
    throw new ApiError(message('The server is not available. Try again.'), 'network_error')
  }
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    if (response.status === 401) {
      setToken(null)
      window.dispatchEvent(new CustomEvent('sycu:unauthorized'))
    }
    throw new ApiError(message(payload?.error?.message, 'The upload could not be completed.'),
      payload?.error?.code || 'request_failed', response.status)
  }
  return payload
}

export const api = {
  get: (path) => request(path),
  post: (path, body) => request(path, { method: 'POST', body }),
  patch: (path, body) => request(path, { method: 'PATCH', body }),
  put: (path, body) => request(path, { method: 'PUT', body }),
  uploadRaw,
}

export async function download(path, filename) {
  const response = await request(path, { raw: true })
  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename || 'download'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}

export function readFileBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result || '')
      resolve(result.slice(result.indexOf(',') + 1))
    }
    reader.onerror = () => reject(new ApiError(message('The file could not be read.')))
    reader.readAsDataURL(file)
  })
}

/* Fetch a protected file and return a local object URL for inline preview. */
export async function previewBlob(path) {
  const response = await request(path, { raw: true })
  return { url: URL.createObjectURL(await response.blob()), type: response.headers.get('content-type') || '' }
}
