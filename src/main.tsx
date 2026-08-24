import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { initDb } from './lib/db'
import './styles/app.css'

async function boot() {
  const root = createRoot(document.getElementById('root')!)
  try {
    await initDb()
  } catch (err) {
    root.render(
      <div className="app">
        <main className="app__main">
          <div className="card">
            <h1 style={{ marginTop: 0, fontSize: 20 }}>Storage unavailable</h1>
            <p style={{ color: 'var(--text-secondary)' }}>
              Rhythm keeps everything in this browser's local database, and it could not be opened.
              Private browsing windows and blocked site data are the usual causes.
            </p>
            <p className="note note--error">{err instanceof Error ? err.message : String(err)}</p>
          </div>
        </main>
      </div>,
    )
    return
  }
  root.render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  )
}

void boot()
