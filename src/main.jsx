import React from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import './app.css'
import './institutional.css'
import { LocaleProvider } from './i18n.jsx'
import { PortalProvider } from './portal.jsx'
import App from './App.jsx'

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <LocaleProvider>
      <PortalProvider>
        <App />
      </PortalProvider>
    </LocaleProvider>
  </React.StrictMode>,
)
