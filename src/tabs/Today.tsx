import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { entriesInRange } from '../lib/db'
import { logUtterance } from '../lib/logger'
import { summarizeDay } from '../lib/ai'
import { computeDayStats, findGaps } from '../lib/stats'
import type { Category, Entry, Settings } from '../lib/types'
import { HOUR, dayEnd, dayStart, fmtClock, fmtDayLabel, fmtDuration } from '../lib/time'
import { CategoryBars, DayTimeline, StatTile } from '../components/charts'
import EntryRow from '../components/EntryRow'
import EditSheet from '../components/EditSheet'

export default function TodayTab({
  settings,
  categories,
  notify,
}: {
  settings: Settings
  categories: Category[]
  notify: (m: string) => void
}) {
  const [offset, setOffset] = useState(0) // Days back from today.
  const [editing, setEditing] = useState<Entry | null>(null)
  const [summary, setSummary] = useState<string | null>(null)
  const [summarizing, setSummarizing] = useState(false)
  const [fillingGap, setFillingGap] = useState<{ from: number; to: number } | null>(null)
  const [gapText, setGapText] = useState('')

  const anchor = useMemo(() => Date.now() - offset * 24 * HOUR, [offset])
  const from = dayStart(anchor, settings.dayStartHour)
  const to = dayEnd(anchor, settings.dayStartHour)

  const entries = useLiveQuery(() => entriesInRange(from, to), [from, to], [])
  const stats = useMemo(
    () => computeDayStats(entries, categories, anchor, settings.dayStartHour),
    [entries, categories, anchor, settings.dayStartHour],
  )
  const gaps = useMemo(() => findGaps(stats), [stats])

  const runSummary = async () => {
    setSummarizing(true)
    try {
      const text = await summarizeDay(stats.entries, categories, settings)
      setSummary(text || 'Not enough logged yet to say anything useful.')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not summarize the day.')
    } finally {
      setSummarizing(false)
    }
  }

  const submitGap = async () => {
    if (!fillingGap || !gapText.trim()) return
    try {
      await logUtterance(gapText, { source: 'manual', capturedAt: fillingGap.to })
      notify('Gap filled.')
      setFillingGap(null)
      setGapText('')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not log that.')
    }
  }

  return (
    <>
      <div className="page-head row row--between">
        <div>
          <h1>{fmtDayLabel(anchor, settings.dayStartHour)}</h1>
          <p>
            {new Date(from).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}
          </p>
        </div>
        <div className="row" style={{ gap: 4 }}>
          <button className="btn btn--sm btn--ghost" onClick={() => setOffset((o) => o + 1)} aria-label="Previous day">
            ‹
          </button>
          <button
            className="btn btn--sm btn--ghost"
            onClick={() => setOffset((o) => Math.max(0, o - 1))}
            disabled={offset === 0}
            aria-label="Next day"
          >
            ›
          </button>
        </div>
      </div>

      <div className="stat-row" style={{ marginBottom: 12 }}>
        <StatTile
          label="Tracked"
          value={fmtDuration(stats.trackedMs)}
          foot={stats.untrackedMs > 0 ? `${fmtDuration(stats.untrackedMs)} untracked` : 'Fully accounted for'}
        />
        <StatTile
          label="Side quests"
          value={`${Math.round(stats.sideQuestShare * 100)}%`}
          foot={stats.sideQuestMs ? fmtDuration(stats.sideQuestMs) : 'None logged'}
        />
        <StatTile
          label="Longest focus"
          value={stats.longestFocusMs ? fmtDuration(stats.longestFocusMs) : '—'}
          foot={`${stats.blockCount} ${stats.blockCount === 1 ? 'block' : 'blocks'} logged`}
        />
      </div>

      <section className="card">
        <h2 className="card__title">Shape of the day</h2>
        <p className="card__sub">When the time actually landed.</p>
        <DayTimeline stats={stats} categories={categories} onSelect={setEditing} />
      </section>

      <section className="card">
        <h2 className="card__title">Where the time went</h2>
        <p className="card__sub">Ranked by total time, out of {fmtDuration(stats.trackedMs)} tracked.</p>
        <CategoryBars slices={stats.slices} total={stats.trackedMs} />
      </section>

      {settings.aiMode !== 'off' && stats.entries.length > 0 && (
        <section className="card">
          <h2 className="card__title">Read on the day</h2>
          {summary ? (
            <p style={{ margin: 0, color: 'var(--text-secondary)' }}>{summary}</p>
          ) : (
            <p className="card__sub" style={{ marginBottom: 12 }}>
              Have the model read this day's log back to you.
            </p>
          )}
          <button className="btn btn--sm" style={{ marginTop: 12 }} onClick={() => void runSummary()} disabled={summarizing}>
            {summarizing ? 'Reading…' : summary ? 'Re-read' : 'Summarize the day'}
          </button>
        </section>
      )}

      {gaps.length > 0 && (
        <section className="card">
          <h2 className="card__title">Untracked stretches</h2>
          <p className="card__sub">Fill one in and it gets categorized like anything else.</p>
          {gaps.slice(0, 4).map((g) => (
            <div className="row row--between" key={g.from} style={{ padding: '7px 0', borderBottom: '1px solid var(--border)' }}>
              <span>
                {fmtClock(g.from)}–{fmtClock(g.to)}
              </span>
              <span className="row" style={{ gap: 8 }}>
                <span style={{ color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums' }}>{fmtDuration(g.to - g.from)}</span>
                <button className="btn btn--sm" onClick={() => { setFillingGap(g); setGapText('') }}>
                  Fill
                </button>
              </span>
            </div>
          ))}

          {fillingGap && (
            <div style={{ marginTop: 14 }}>
              <label className="field">
                <span className="field__label">
                  What happened between {fmtClock(fillingGap.from)} and {fmtClock(fillingGap.to)}?
                </span>
                <textarea className="textarea" value={gapText} autoFocus onChange={(e) => setGapText(e.target.value)} />
              </label>
              <div className="row">
                <button className="btn btn--primary btn--sm" disabled={!gapText.trim()} onClick={() => void submitGap()}>
                  Log it
                </button>
                <button className="btn btn--ghost btn--sm" onClick={() => setFillingGap(null)}>
                  Cancel
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      <section className="card">
        <h2 className="card__title">Log</h2>
        <p className="card__sub">Tap any entry to correct it.</p>
        {stats.entries.length === 0 ? (
          <p className="empty">Nothing logged for this day.</p>
        ) : (
          stats.entries.map((e) => <EntryRow key={e.id} entry={e} categories={categories} onEdit={setEditing} showRaw />)
        )}
      </section>

      {editing && (
        <EditSheet
          entry={editing}
          categories={categories}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            notify('Updated.')
          }}
        />
      )}
    </>
  )
}
