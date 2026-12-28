import React, {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
} from 'react'
import { api, setToken, getToken, ApiError } from './api.js'

const PortalContext = createContext(null)

const parseRoute = (hash) => {
  const clean = String(hash || '').replace(/^#\/?/, '')
  const [name, id] = clean.split('/')
  return { name: name || 'overview', id: id || null }
}

const THEME_KEY = 'sycuagent:theme'

export function PortalProvider({ children }) {
  const [user, setUser] = useState(null)
  const [booting, setBooting] = useState(Boolean(getToken()))
  const [meta, setMeta] = useState(null)
  const [notifications, setNotifications] = useState([])
  const [toast, setToast] = useState(null)
  const [route, setRoute] = useState(() => parseRoute(window.location.hash))
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark'
    } catch {
      return 'dark'
    }
  })
  const timer = useRef(null)

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document.documentElement.style.colorScheme = theme
    try { localStorage.setItem(THEME_KEY, theme) } catch { /* ignore */ }
  }, [theme])

  useEffect(() => {
    const onHash = () => {
      setRoute(parseRoute(window.location.hash))
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const go = useCallback((name, id = null) => {
    const next = id ? `#/${name}/${id}` : `#/${name}`
    if (window.location.hash === next) setRoute(parseRoute(next))
    else window.location.hash = next
  }, [])

  const showToast = useCallback((text, tone = 'good') => {
    setToast({ text, tone, id: Date.now() })
  }, [])

  useEffect(() => {
    if (!toast) return undefined
    const timeout = setTimeout(() => setToast(null), 4200)
    return () => clearTimeout(timeout)
  }, [toast])

  const loadNotifications = useCallback(async () => {
    try {
      const data = await api.get('/notifications')
      setNotifications(data.notifications || [])
    } catch { /* silent */ }
  }, [])

  const loadMeta = useCallback(async () => {
    const data = await api.get('/meta')
    setMeta(data)
    return data
  }, [])

  const login = useCallback(async ({ email, password, mfaCode }) => {
    const data = await api.post('/auth/login', { email, password, mfaCode })
    if (data.mfaRequired) return { mfaRequired: true }
    setToken(data.token)
    setUser(data.user)
    await loadMeta().catch(() => {})
    if (!data.user.mustChangePassword) await loadNotifications()
    return { user: data.user }
  }, [loadMeta, loadNotifications])

  const logout = useCallback(async () => {
    try { await api.post('/auth/logout') } catch { /* session may be gone */ }
    setToken(null)
    setUser(null)
    setNotifications([])
    setMeta(null)
    go('overview')
  }, [go])

  const refreshUser = useCallback(async () => {
    const data = await api.get('/auth/me')
    setUser(data.user)
    return data.user
  }, [])

  useEffect(() => {
    const onUnauthorized = () => {
      setToken(null)
      setUser(null)
      setNotifications([])
      setMeta(null)
    }
    window.addEventListener('sycu:unauthorized', onUnauthorized)
    return () => window.removeEventListener('sycu:unauthorized', onUnauthorized)
  }, [])

  useEffect(() => {
    if (!getToken()) return
    let cancelled = false
    const boot = async () => {
      try {
        const me = await api.get('/auth/me')
        if (cancelled) return
        setUser(me.user)
        await loadMeta()
        if (!me.user.mustChangePassword) await loadNotifications()
      } catch (error) {
        if (!cancelled && (error instanceof ApiError) && error.status === 401) setToken(null)
      } finally {
        if (!cancelled) setBooting(false)
      }
    }
    boot()
    return () => { cancelled = true }
  }, [loadMeta, loadNotifications])

  useEffect(() => {
    if (!user) return undefined
    timer.current = setInterval(loadNotifications, 60000)
    return () => clearInterval(timer.current)
  }, [user, loadNotifications])

  const markRead = useCallback(async (id) => {
    setNotifications((list) => list.map((note) => (note.id === id ? { ...note, read: true } : note)))
    try { await api.post(`/notifications/${id}/read`) } catch { /* silent */ }
  }, [])

  const markAllRead = useCallback(async () => {
    setNotifications((list) => list.map((note) => ({ ...note, read: true })))
    try { await api.post('/notifications/read-all') } catch { /* silent */ }
  }, [])

  const value = useMemo(() => ({
    user,
    booting,
    meta,
    notifications,
    unread: notifications.filter((note) => !note.read).length,
    toast,
    route,
    theme,
    login,
    logout,
    go,
    showToast,
    setToast,
    loadMeta,
    loadNotifications,
    markRead,
    markAllRead,
    refreshUser,
    setTheme,
    toggleTheme: () => setTheme((current) => (current === 'dark' ? 'light' : 'dark')),
  }), [user, booting, meta, notifications, toast, route, theme, login, logout, go, showToast,
    loadMeta, loadNotifications, markRead, markAllRead, refreshUser])

  return <PortalContext.Provider value={value}>{children}</PortalContext.Provider>
}

export function usePortal() {
  const context = useContext(PortalContext)
  if (!context) throw new Error('usePortal must be used inside PortalProvider')
  return context
}
