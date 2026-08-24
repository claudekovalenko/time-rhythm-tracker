import { useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, exportAll, importAll, saveSettings } from '../lib/db'
import { pendingCaptureCount, retryPendingCaptures } from '../lib/logger'
import type { Category, Settings } from '../lib/types'
import { BUCKET_LABELS } from '../lib/categories'
import { seriesColor } from '../components/charts'

const MODELS = [
  { id: 'claude-opus-5', label: 'Opus 5 — most capable' },
  { id: 'claude-sonnet-5', label: 'Sonnet 5 — faster, cheaper' },
  { id: 'claude-haiku-4-5', label: 'Haiku 4.5 — fastest, cheapest' },
]

export default function SettingsTab({
  settings,
  categories,
  notify,
}: {
  settings: Settings
  categories: Category[]
  notify: (m: string) => void
}) {
  const [keyDraft, setKeyDraft] = useState(settings.anthropicKey ?? '')
  const [showKey, setShowKey] = useState(false)
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const pending = useLiveQuery(() => pendingCaptureCount(), [], 0)

  const patch = async (p: Partial<Settings>) => {
    await saveSettings(p)
  }

  const doExport = async () => {
    const data = await exportAll()
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `rhythm-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  const doImport = async (file: File) => {
    try {
      const { entries } = await importAll(JSON.parse(await file.text()))
      notify(`Imported ${entries} entries.`)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Import failed.')
    }
  }

  const retryNow = async () => {
    setBusy(true)
    try {
      const fixed = await retryPendingCaptures()
      notify(fixed ? `Categorized ${fixed} queued ${fixed === 1 ? 'entry' : 'entries'}.` : 'Nothing to retry.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="page-head">
        <h1>Settings</h1>
        <p>Everything is stored in this browser. Nothing leaves it except the text you send for categorization.</p>
      </div>

      <section className="card">
        <h2 className="card__title">AI categorization</h2>
        <p className="card__sub">Without this, entries are logged with a keyword guess you can correct by hand.</p>

        <label className="field">
          <span className="field__label">Mode</span>
          <select className="select" value={settings.aiMode} onChange={(e) => void patch({ aiMode: e.target.value as Settings['aiMode'] })}>
            <option value="off">Off — keyword guessing only</option>
            <option value="anthropic">Anthropic API — key stored in this browser</option>
            <option value="proxy">Proxy — key stays on your server</option>
          </select>
        </label>

        {settings.aiMode === 'anthropic' && (
          <>
            <label className="field">
              <span className="field__label">Anthropic API key</span>
              <input
                className="input"
                type={showKey ? 'text' : 'password'}
                value={keyDraft}
                placeholder="sk-ant-…"
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => setKeyDraft(e.target.value)}
                onBlur={() => void patch({ anthropicKey: keyDraft.trim() || undefined })}
              />
              <p className="field__hint">
                Stored in this browser's local database and sent directly to Anthropic. Anyone with access to this
                device can read it — use the proxy mode below if that matters.
              </p>
            </label>
            <button className="btn btn--sm btn--ghost" onClick={() => setShowKey((v) => !v)}>
              {showKey ? 'Hide key' : 'Show key'}
            </button>
          </>
        )}

        {settings.aiMode === 'proxy' && (
          <label className="field">
            <span className="field__label">Proxy base URL</span>
            <input
              className="input"
              value={settings.proxyUrl ?? ''}
              placeholder="https://rhythm-proxy.yourname.workers.dev"
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => void patch({ proxyUrl: e.target.value.trim() || undefined })}
            />
            <p className="field__hint">See <code>worker/</code> in the repo for a deployable Cloudflare Worker.</p>
          </label>
        )}

        {settings.aiMode === 'proxy' && (
          <label className="field">
            <span className="field__label">Proxy shared secret</span>
            <input
              className="input"
              type="password"
              value={settings.proxySecret ?? ''}
              placeholder="Only if the proxy sets SHARED_SECRET"
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => void patch({ proxySecret: e.target.value.trim() || undefined })}
            />
          </label>
        )}

        {settings.aiMode !== 'off' && (
          <label className="field">
            <span className="field__label">Model</span>
            <select className="select" value={settings.model} onChange={(e) => void patch({ model: e.target.value })}>
              {MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
        )}

        <label className="field">
          <span className="field__label">About your work</span>
          <textarea
            className="textarea"
            value={settings.contextNote ?? ''}
            placeholder="I'm a backend engineer at a fintech. Standup at 9:30. 'Ops rotation' means on-call support work."
            onChange={(e) => void patch({ contextNote: e.target.value || undefined })}
          />
          <p className="field__hint">Given to the model so it categorizes the way you actually work. Optional.</p>
        </label>

        {pending > 0 && (
          <div className="note note--warn">
            <div className="row row--between">
              <span>{pending} {pending === 1 ? 'entry is' : 'entries are'} waiting on categorization.</span>
              <button className="btn btn--sm" onClick={() => void retryNow()} disabled={busy}>
                {busy ? 'Retrying…' : 'Retry now'}
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="card">
        <h2 className="card__title">Logging</h2>

        <label className="field">
          <span className="field__label">Day starts at</span>
          <select
            className="select"
            value={settings.dayStartHour}
            onChange={(e) => void patch({ dayStartHour: Number(e.target.value) })}
          >
            {Array.from({ length: 12 }, (_, h) => (
              <option key={h} value={h}>
                {h === 0 ? 'Midnight' : `${h}:00 am`}
              </option>
            ))}
          </select>
          <p className="field__hint">Work past midnight and it still counts toward the day before.</p>
        </label>

        <label className="field">
          <span className="field__label">Nudge after untracked</span>
          <select
            className="select"
            value={settings.gapNudgeMinutes}
            onChange={(e) => void patch({ gapNudgeMinutes: Number(e.target.value) })}
          >
            {[30, 60, 90, 120, 180, 240].map((m) => (
              <option key={m} value={m}>
                {m < 60 ? `${m} minutes` : `${m / 60} hour${m > 60 ? 's' : ''}`}
              </option>
            ))}
          </select>
        </label>

        <label className="field row" style={{ gap: 10 }}>
          <input
            type="checkbox"
            checked={settings.autoFillGaps}
            onChange={(e) => void patch({ autoFillGaps: e.target.checked })}
            style={{ width: 20, height: 20 }}
          />
          <span className="field__label" style={{ marginBottom: 0 }}>
            Fill the untracked gap when I do not state a time
          </span>
        </label>
      </section>

      <section className="card">
        <h2 className="card__title">Categories</h2>
        <p className="card__sub">
          Rename these to match your work — the labels and hints are what the model classifies against. The first
          eight carry the chart colours; anything beyond is drawn in grey.
        </p>
        {categories.map((c) => (
          <CategoryEditor key={c.id} category={c} />
        ))}
      </section>

      <section className="card">
        <h2 className="card__title">Your data</h2>
        <p className="card__sub">Entries live only in this browser. Export before clearing site data or switching devices.</p>
        <div className="row row--wrap">
          <button className="btn btn--sm" onClick={() => void doExport()}>
            Export JSON
          </button>
          <button className="btn btn--sm" onClick={() => fileRef.current?.click()}>
            Import
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void doImport(f)
              e.target.value = ''
            }}
          />
        </div>
      </section>
    </>
  )
}

function CategoryEditor({ category }: { category: Category }) {
  const [label, setLabel] = useState(category.label)
  const [hint, setHint] = useState(category.hint ?? '')
  const [open, setOpen] = useState(false)

  const commit = async (patch: Partial<Category>) => {
    await db.categories.put({ ...category, ...patch })
  }

  return (
    <div style={{ padding: '10px 0', borderBottom: '1px solid var(--border)' }}>
      <div className="row" style={{ gap: 10 }}>
        <span className="legend__swatch" style={{ background: seriesColor(category.colorIndex), width: 12, height: 12 }} aria-hidden="true" />
        <input
          className="input"
          style={{ minHeight: 38, flex: 1 }}
          value={label}
          aria-label={`Name for ${category.label}`}
          onChange={(e) => setLabel(e.target.value)}
          onBlur={() => label.trim() && label !== category.label && void commit({ label: label.trim() })}
        />
        <button className="btn btn--sm btn--ghost" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          {open ? 'Done' : 'Hint'}
        </button>
      </div>
      <div style={{ marginTop: 4, fontSize: 12, color: 'var(--text-muted)' }}>{BUCKET_LABELS[category.bucket]}</div>
      {open && (
        <textarea
          className="textarea"
          style={{ marginTop: 8, minHeight: 64 }}
          value={hint}
          aria-label={`Classification hint for ${category.label}`}
          placeholder="What belongs in this category?"
          onChange={(e) => setHint(e.target.value)}
          onBlur={() => void commit({ hint: hint.trim() || undefined })}
        />
      )}
    </div>
  )
}
