import { useMemo, useState } from 'react'
import type { Category, Entry } from '../lib/types'
import { fmtClock, fmtDuration } from '../lib/time'
import { categoryColor } from './charts'

/**
 * Review step for a reconstructed day. A recap can rewrite hours of the log at
 * once, so it is shown before anything is written — with the times the model
 * had to guess called out, since those are what usually need a nudge.
 */
export default function RecapSheet({
  proposed,
  existingCount,
  categories,
  onCancel,
  onCommit,
}: {
  proposed: Entry[]
  existingCount: number
  categories: Category[]
  onCancel: () => void
  onCommit: (mode: 'replace' | 'merge') => void
}) {
  const [mode, setMode] = useState<'replace' | 'merge'>('replace')
  const [saving, setSaving] = useState(false)

  const total = useMemo(() => proposed.reduce((s, e) => s + (e.endedAt - e.startedAt), 0), [proposed])
  const uncertainNote = proposed.length > 0

  return (
    <div className="sheet-backdrop" onClick={onCancel} role="presentation">
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Review the day">
        <h2 className="sheet__title">
          {proposed.length} {proposed.length === 1 ? 'entry' : 'entries'} · {fmtDuration(total)}
        </h2>
        <p className="card__sub" style={{ marginBottom: 14 }}>
          {uncertainNote
            ? 'Check the times before saving — anything inferred rather than stated is marked. You can edit any entry afterwards.'
            : 'Review before saving.'}
        </p>

        <div style={{ marginBottom: 16 }}>
          {proposed.map((e) => (
            <div className="entry" key={e.id}>
              <span className="entry__rail" style={{ background: categoryColor(categories, e.category) }} aria-hidden="true" />
              <div className="entry__body">
                <div className="entry__top">
                  <span className="entry__summary">{e.summary}</span>
                  <span className="entry__time">
                    {fmtClock(e.startedAt)}–{fmtClock(e.endedAt)}
                  </span>
                </div>
                <div className="entry__meta">
                  <span className="chip">
                    <span className="chip__dot" style={{ background: categoryColor(categories, e.category) }} aria-hidden="true" />
                    {categories.find((c) => c.id === e.category)?.label ?? e.category}
                  </span>
                  <span className="chip">{fmtDuration(e.endedAt - e.startedAt)}</span>
                  {e.isSideQuest && <span className="chip chip--quest">↩ Side quest</span>}
                </div>
                {e.detail && <p className="entry__detail">{e.detail}</p>}
              </div>
            </div>
          ))}
        </div>

        {existingCount > 0 && (
          <fieldset style={{ border: 0, padding: 0, margin: '0 0 16px' }}>
            <legend className="field__label" style={{ padding: 0 }}>
              This day already has {existingCount} {existingCount === 1 ? 'entry' : 'entries'}
            </legend>
            <label className="row" style={{ gap: 10, marginTop: 8, alignItems: 'flex-start' }}>
              <input
                type="radio"
                name="recap-mode"
                checked={mode === 'replace'}
                onChange={() => setMode('replace')}
                style={{ width: 20, height: 20, marginTop: 2 }}
              />
              <span>
                <strong>Replace them</strong>
                <span style={{ display: 'block', fontSize: 13, color: 'var(--text-muted)' }}>
                  Existing entries in this span are removed. Ones you edited by hand are kept.
                </span>
              </span>
            </label>
            <label className="row" style={{ gap: 10, marginTop: 10, alignItems: 'flex-start' }}>
              <input
                type="radio"
                name="recap-mode"
                checked={mode === 'merge'}
                onChange={() => setMode('merge')}
                style={{ width: 20, height: 20, marginTop: 2 }}
              />
              <span>
                <strong>Keep both</strong>
                <span style={{ display: 'block', fontSize: 13, color: 'var(--text-muted)' }}>
                  Adds these alongside what is already logged, overlaps included.
                </span>
              </span>
            </label>
          </fieldset>
        )}

        <div className="row">
          <button
            className="btn btn--primary"
            disabled={saving || proposed.length === 0}
            onClick={() => {
              setSaving(true)
              onCommit(mode)
            }}
          >
            {saving ? 'Saving…' : `Save ${proposed.length}`}
          </button>
          <button className="btn btn--ghost" onClick={onCancel} disabled={saving}>
            Discard
          </button>
        </div>
      </div>
    </div>
  )
}
