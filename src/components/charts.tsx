import { useState } from 'react'
import type { Category, Entry } from '../lib/types'
import type { CategorySlice, DayStats } from '../lib/stats'
import { fmtClock, fmtDuration, HOUR } from '../lib/time'

/** Categorical slots are fixed and never cycled; past the eighth, neutral grey. */
export function seriesColor(colorIndex: number): string {
  return colorIndex >= 0 && colorIndex <= 7 ? `var(--series-${colorIndex + 1})` : 'var(--series-other)'
}

export function categoryColor(categories: Category[], id: string): string {
  const cat = categories.find((c) => c.id === id)
  return seriesColor(cat?.colorIndex ?? -1)
}

/* ---------------------------------------------------------------
   Stat tiles — a headline number needs no plot.
   --------------------------------------------------------------- */
export function StatTile({ label, value, foot }: { label: string; value: string; foot?: string }) {
  return (
    <div className="stat">
      <div className="stat__label">{label}</div>
      <div className="stat__value">{value}</div>
      {foot && <div className="stat__foot">{foot}</div>}
    </div>
  )
}

/* ---------------------------------------------------------------
   Where the time went — ranked horizontal bars.
   Magnitude comparison, so bars beat a donut: shared baseline, and every
   row carries a visible label, which is also the relief the light-mode
   contrast warning requires.
   --------------------------------------------------------------- */
export function CategoryBars({ slices, total }: { slices: CategorySlice[]; total: number }) {
  if (!slices.length) return <p className="empty">Nothing logged yet.</p>
  const max = Math.max(...slices.map((s) => s.ms))

  return (
    <div className="viz">
      <div className="bars">
        {slices.map((s) => (
          <div key={s.categoryId}>
            <div className="bar__head">
              <span className="legend__swatch" style={{ background: seriesColor(s.colorIndex) }} aria-hidden="true" />
              <span className="bar__label">{s.label}</span>
              <span className="bar__value">
                {fmtDuration(s.ms)} · {Math.round(s.share * 100)}%
              </span>
            </div>
            <div
              className="bar__track"
              role="img"
              aria-label={`${s.label}: ${fmtDuration(s.ms)}, ${Math.round(s.share * 100)} percent of tracked time`}
            >
              <div className="bar__fill" style={{ width: `${max ? (s.ms / max) * 100 : 0}%`, background: seriesColor(s.colorIndex) }} />
            </div>
          </div>
        ))}
      </div>

      <details className="disclosure">
        <summary>Table view</summary>
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Category</th>
              <th scope="col" className="num">Time</th>
              <th scope="col" className="num">Share</th>
            </tr>
          </thead>
          <tbody>
            {slices.map((s) => (
              <tr key={s.categoryId}>
                <th scope="row">{s.label}</th>
                <td className="num">{fmtDuration(s.ms)}</td>
                <td className="num">{Math.round(s.share * 100)}%</td>
              </tr>
            ))}
            <tr>
              <th scope="row">Total tracked</th>
              <td className="num">{fmtDuration(total)}</td>
              <td className="num">100%</td>
            </tr>
          </tbody>
        </table>
      </details>
    </div>
  )
}

/* ---------------------------------------------------------------
   The shape of the day — entries placed on a wall-clock strip.
   Answers "when", which the bars cannot: two hours of deep work reads
   very differently as one block than as eight fragments.
   --------------------------------------------------------------- */
export function DayTimeline({
  stats,
  categories,
  onSelect,
}: {
  stats: DayStats
  categories: Category[]
  onSelect?: (entry: Entry) => void
}) {
  const [active, setActive] = useState<Entry | null>(null)
  const span = stats.to - stats.from
  const nowPct = Math.min(100, Math.max(0, ((Date.now() - stats.from) / span) * 100))

  // Six ticks across the logical day keeps labels from colliding on a phone.
  const ticks = Array.from({ length: 5 }, (_, i) => stats.from + ((i + 1) * span) / 6)

  return (
    <div className="viz">
      <div
        style={{
          position: 'relative',
          height: 52,
          borderRadius: 10,
          background: 'var(--surface-2)',
          overflow: 'hidden',
          border: '1px solid var(--border)',
        }}
      >
        {stats.entries.map((e) => {
          const left = ((e.startedAt - stats.from) / span) * 100
          const width = ((e.endedAt - e.startedAt) / span) * 100
          return (
            <button
              key={e.id}
              type="button"
              onClick={() => {
                setActive(e)
                onSelect?.(e)
              }}
              onMouseEnter={() => setActive(e)}
              onMouseLeave={() => setActive(null)}
              title={`${fmtClock(e.startedAt)}–${fmtClock(e.endedAt)} · ${e.summary}`}
              aria-label={`${e.summary}, ${fmtClock(e.startedAt)} to ${fmtClock(e.endedAt)}${e.isSideQuest ? ', side quest' : ''}`}
              style={{
                position: 'absolute',
                left: `${left}%`,
                // The 2px inset is the required surface gap between fills.
                width: `calc(${Math.max(width, 0.6)}% - 2px)`,
                top: 0,
                bottom: 0,
                padding: 0,
                border: 0,
                borderRadius: 4,
                background: categoryColor(categories, e.category),
                // Side quests get a second channel so they do not rely on colour.
                backgroundImage: e.isSideQuest
                  ? 'repeating-linear-gradient(135deg, rgb(255 255 255 / 0.45) 0 3px, transparent 3px 7px)'
                  : undefined,
              }}
            />
          )
        })}

        {nowPct > 0 && nowPct < 100 && (
          <div
            aria-hidden="true"
            style={{
              position: 'absolute',
              left: `${nowPct}%`,
              top: 0,
              bottom: 0,
              width: 2,
              background: 'var(--text-primary)',
              opacity: 0.55,
            }}
          />
        )}
      </div>

      <div className="timeline__hours">
        <span>{fmtClock(stats.from)}</span>
        {ticks.map((t) => (
          <span key={t}>{new Date(t).toLocaleTimeString([], { hour: 'numeric' })}</span>
        ))}
      </div>

      <p className="card__sub" style={{ margin: '8px 0 0', minHeight: '1.4em' }}>
        {active
          ? `${fmtClock(active.startedAt)}–${fmtClock(active.endedAt)} · ${active.summary}`
          : 'Tap a block for details. Hatched blocks are side quests.'}
      </p>
    </div>
  )
}

/* ---------------------------------------------------------------
   Week view — one stacked column per day. Change over time.
   --------------------------------------------------------------- */
export function WeekBars({
  days,
  categories,
}: {
  days: Array<{ ts: number; trackedMs: number; byCategory: Map<string, number> }>
  categories: Category[]
}) {
  const max = Math.max(HOUR, ...days.map((d) => d.trackedMs))
  const present = categories.filter((c) => days.some((d) => (d.byCategory.get(c.id) ?? 0) > 0))

  return (
    <div className="viz">
      {/* Columns must stretch to the full height, or the percentage heights
          inside them have no definite height to resolve against. */}
      <div style={{ display: 'flex', gap: 8, alignItems: 'stretch', height: 168 }}>
        {days.map((d) => {
          const stackedIds = categories
            .map((c) => ({ id: c.id, ms: d.byCategory.get(c.id) ?? 0 }))
            .filter((s) => s.ms > 0)
          return (
            <div key={d.ts} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
              <div
                style={{
                  flex: 1,
                  minHeight: 0,
                  width: '100%',
                  display: 'flex',
                  flexDirection: 'column-reverse',
                  justifyContent: 'flex-start',
                  gap: 2,
                }}
                role="img"
                aria-label={`${new Date(d.ts).toLocaleDateString([], { weekday: 'long' })}: ${fmtDuration(d.trackedMs)} tracked`}
              >
                {stackedIds.map((s) => (
                  <div
                    key={s.id}
                    title={`${categories.find((c) => c.id === s.id)?.label}: ${fmtDuration(s.ms)}`}
                    style={{
                      // flex: none, or the flex algorithm collapses these to
                      // their content height and the percentage is ignored.
                      flex: 'none',
                      height: `${(s.ms / max) * 100}%`,
                      borderRadius: 3,
                      background: categoryColor(categories, s.id),
                      minHeight: 2,
                    }}
                  />
                ))}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                {new Date(d.ts).toLocaleDateString([], { weekday: 'narrow' })}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums' }}>
                {d.trackedMs ? fmtDuration(d.trackedMs) : '—'}
              </div>
            </div>
          )
        })}
      </div>

      {present.length >= 2 && (
        <div className="legend">
          {present.map((c) => (
            <span className="legend__item" key={c.id}>
              <span className="legend__swatch" style={{ background: seriesColor(c.colorIndex) }} aria-hidden="true" />
              {c.label}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
