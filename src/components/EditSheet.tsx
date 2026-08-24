import { useState } from 'react'
import { deleteEntry, putEntry } from '../lib/db'
import type { Category, Entry } from '../lib/types'
import { MIN } from '../lib/time'

/** Manual correction. Anything touched here is marked so a later AI retry
 *  pass will not overwrite the person's own judgement. */
export default function EditSheet({
  entry,
  categories,
  onClose,
  onSaved,
}: {
  entry: Entry
  categories: Category[]
  onClose: () => void
  onSaved: () => void
}) {
  const [summary, setSummary] = useState(entry.summary)
  const [detail, setDetail] = useState(entry.detail ?? '')
  const [category, setCategory] = useState(entry.category)
  const [isSideQuest, setIsSideQuest] = useState(entry.isSideQuest)
  const [startTime, setStartTime] = useState(toLocalInput(entry.startedAt))
  const [durationMin, setDurationMin] = useState(String(Math.round((entry.endedAt - entry.startedAt) / MIN)))
  const [error, setError] = useState<string | null>(null)

  const save = async () => {
    const startedAt = new Date(startTime).getTime()
    const mins = Number(durationMin)
    if (!Number.isFinite(startedAt)) return setError('That start time is not valid.')
    if (!Number.isFinite(mins) || mins < 1) return setError('Duration must be at least 1 minute.')

    await putEntry({
      ...entry,
      summary: summary.trim() || entry.summary,
      detail: detail.trim() || undefined,
      category,
      isSideQuest,
      sideQuestReason: isSideQuest ? entry.sideQuestReason : undefined,
      startedAt,
      endedAt: startedAt + mins * MIN,
      editedByUser: true,
      updatedAt: Date.now(),
    })
    onSaved()
  }

  const remove = async () => {
    await deleteEntry(entry.id)
    onSaved()
  }

  return (
    <div className="sheet-backdrop" onClick={onClose} role="presentation">
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Edit entry">
        <h2 className="sheet__title">Edit entry</h2>

        <label className="field">
          <span className="field__label">Summary</span>
          <input className="input" value={summary} onChange={(e) => setSummary(e.target.value)} />
        </label>

        <label className="field">
          <span className="field__label">Detail</span>
          <textarea className="textarea" value={detail} onChange={(e) => setDetail(e.target.value)} />
        </label>

        <label className="field">
          <span className="field__label">Category</span>
          <select className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
            {categories.filter((c) => !c.archived).map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </label>

        <div className="row" style={{ gap: 12 }}>
          <label className="field" style={{ flex: 1 }}>
            <span className="field__label">Started</span>
            <input className="input" type="datetime-local" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
          </label>
          <label className="field" style={{ width: 116 }}>
            <span className="field__label">Minutes</span>
            <input className="input" type="number" min={1} value={durationMin} onChange={(e) => setDurationMin(e.target.value)} />
          </label>
        </div>

        <label className="field row" style={{ gap: 10 }}>
          <input
            type="checkbox"
            checked={isSideQuest}
            onChange={(e) => setIsSideQuest(e.target.checked)}
            style={{ width: 20, height: 20 }}
          />
          <span className="field__label" style={{ marginBottom: 0 }}>
            This was a side quest
          </span>
        </label>

        {entry.rawText && (
          <p className="note" style={{ marginBottom: 14 }}>
            You said: “{entry.rawText}”
          </p>
        )}

        {error && <p className="note note--error" style={{ marginBottom: 14 }}>{error}</p>}

        <div className="row">
          <button className="btn btn--primary" onClick={() => void save()}>
            Save
          </button>
          <button className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <span className="spacer" />
          <button className="btn btn--danger btn--sm" onClick={() => void remove()}>
            Delete
          </button>
        </div>
      </div>
    </div>
  )
}

/** Date value for <input type="datetime-local">, which wants local wall time. */
function toLocalInput(ts: number): string {
  const d = new Date(ts)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}
