import { useCallback, useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { getSettings, listCategories } from './lib/db'
import { pendingCaptureCount, retryPendingCaptures } from './lib/logger'
import RecordTab from './tabs/Record'
import TodayTab from './tabs/Today'
import InsightsTab from './tabs/Insights'
import SettingsTab from './tabs/Settings'
import Toast from './components/Toast'

export type TabId = 'record' | 'today' | 'insights' | 'settings'

const TABS: Array<{ id: TabId; label: string; icon: string }> = [
  { id: 'record', label: 'Record', icon: '⏺' },
  { id: 'today', label: 'Today', icon: '◑' },
  { id: 'insights', label: 'Insights', icon: '◴' },
  { id: 'settings', label: 'Settings', icon: '⚙' },
]

export default function App() {
  const [tab, setTab] = useState<TabId>('record')
  const [toast, setToast] = useState<string | null>(null)

  const settings = useLiveQuery(() => getSettings(), [])
  const categories = useLiveQuery(() => listCategories(), [])
  const pending = useLiveQuery(() => pendingCaptureCount(), [], 0)

  const notify = useCallback((message: string) => setToast(message), [])

  // Anything logged while offline or with a dead key gets a real AI pass as
  // soon as one is possible again.
  useEffect(() => {
    let cancelled = false
    const drain = async () => {
      const fixed = await retryPendingCaptures().catch(() => 0)
      if (fixed > 0 && !cancelled) {
        notify(`Categorized ${fixed} queued ${fixed === 1 ? 'entry' : 'entries'}.`)
      }
    }
    void drain()
    window.addEventListener('online', drain)
    return () => {
      cancelled = true
      window.removeEventListener('online', drain)
    }
  }, [notify, settings?.aiMode, settings?.anthropicKey, settings?.proxyUrl])

  if (!settings || !categories) return null

  return (
    <div className="app">
      <main className="app__main">
        {tab === 'record' && (
          <RecordTab
            settings={settings}
            categories={categories}
            notify={notify}
            onGoToDay={() => setTab('today')}
            onGoToSettings={() => setTab('settings')}
          />
        )}
        {tab === 'today' && <TodayTab settings={settings} categories={categories} notify={notify} />}
        {tab === 'insights' && <InsightsTab settings={settings} categories={categories} notify={notify} />}
        {tab === 'settings' && <SettingsTab settings={settings} categories={categories} notify={notify} />}
      </main>

      <nav className="tabbar" aria-label="Sections">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className="tabbar__btn"
            aria-current={tab === t.id ? 'page' : undefined}
            onClick={() => setTab(t.id)}
          >
            <span className="tabbar__icon" aria-hidden="true">
              {t.icon}
            </span>
            {t.label}
            {t.id === 'settings' && pending > 0 && (
              <span className="tabbar__badge" aria-label={`${pending} entries awaiting categorization`}>
                {pending}
              </span>
            )}
          </button>
        ))}
      </nav>

      {toast && <Toast message={toast} onDone={() => setToast(null)} />}
    </div>
  )
}
