import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { entriesInRange } from '../lib/db'
import { rollupByDay } from '../lib/stats'
import type { Category, Entry, Settings } from '../lib/types'
import { HOUR, dayEnd, dayStart, fmtDuration } from '../lib/time'
import { StatTile, WeekBars, seriesColor } from '../components/charts'

const RANGES = [
  { days: 7, label: '7 days' },
  { days: 14, label: '14 days' },
  { days: 30, label: '30 days' },
] as const

export default function InsightsTab({
  settings,
  categories,
}: {
  settings: Settings
  categories: Category[]
  notify: (m: string) => void
}) {
  const [days, setDays] = useState<number>(7)

  const to = dayEnd(Date.now(), settings.dayStartHour)
  const from = dayStart(Date.now() - (days - 1) * 24 * HOUR, settings.dayStartHour)

  const entries = useLiveQuery(() => entriesInRange(from, to), [from, to], [])
  const rollups = useMemo(
    () => rollupByDay(entries, settings.dayStartHour, from, to),
    [entries, settings.dayStartHour, from, to],
  )

  const totals = useMemo(() => summarize(entries, categories), [entries, categories])
  const daysWithData = rollups.filter((d) => d.trackedMs > 0)
  const avgTracked = daysWithData.length
    ? daysWithData.reduce((s, d) => s + d.trackedMs, 0) / daysWithData.length
    : 0

  return (
    <>
      <div className="page-head">
        <h1>Insights</h1>
        <p>Patterns across {days} days — {daysWithData.length} with anything logged.</p>
      </div>

      <div className="row row--wrap" style={{ marginBottom: 12 }}>
        {RANGES.map((r) => (
          <button
            key={r.days}
            className={`btn btn--sm${days === r.days ? ' btn--primary' : ''}`}
            onClick={() => setDays(r.days)}
            aria-pressed={days === r.days}
          >
            {r.label}
          </button>
        ))}
      </div>

      {entries.length === 0 ? (
        <div className="card">
          <p className="empty">Nothing logged in this range yet. A few days of entries and the patterns start showing up here.</p>
        </div>
      ) : (
        <>
          <div className="stat-row" style={{ marginBottom: 12 }}>
            <StatTile label="Tracked per day" value={fmtDuration(avgTracked)} foot="Average over days with entries" />
            <StatTile
              label="Side quests"
              value={`${Math.round(totals.sideQuestShare * 100)}%`}
              foot={`${fmtDuration(totals.sideQuestMs)} across ${days} days`}
            />
            <StatTile
              label="Biggest draw"
              value={totals.top?.label ?? '—'}
              foot={totals.top ? `${fmtDuration(totals.top.ms)} · ${Math.round(totals.top.share * 100)}%` : undefined}
            />
          </div>

          <section className="card">
            <h2 className="card__title">Day by day</h2>
            <p className="card__sub">Each column is one day, stacked by category.</p>
            <WeekBars days={rollups} categories={categories} />
          </section>

          <section className="card">
            <h2 className="card__title">Side quest load</h2>
            <p className="card__sub">Share of each day that went to unplanned detours.</p>
            <div className="bars">
              {rollups.map((d) => {
                const share = d.trackedMs ? d.sideQuestMs / d.trackedMs : 0
                return (
                  <div key={d.ts}>
                    <div className="bar__head">
                      <span className="bar__label">
                        {new Date(d.ts).toLocaleDateString([], { weekday: 'short', day: 'numeric' })}
                      </span>
                      <span className="bar__value">
                        {d.trackedMs ? `${Math.round(share * 100)}% · ${fmtDuration(d.sideQuestMs)}` : 'no entries'}
                      </span>
                    </div>
                    <div className="bar__track" role="img" aria-label={`${Math.round(share * 100)} percent side quests`}>
                      <div className="bar__fill" style={{ width: `${share * 100}%`, background: 'var(--series-2)' }} />
                    </div>
                  </div>
                )
              })}
            </div>
          </section>

          <section className="card">
            <h2 className="card__title">Category totals</h2>
            <p className="card__sub">Across the whole range.</p>
            <div className="bars">
              {totals.slices.map((s) => (
                <div key={s.id}>
                  <div className="bar__head">
                    <span className="legend__swatch" style={{ background: seriesColor(s.colorIndex) }} aria-hidden="true" />
                    <span className="bar__label">{s.label}</span>
                    <span className="bar__value">
                      {fmtDuration(s.ms)} · {Math.round(s.share * 100)}%
                    </span>
                  </div>
                  <div className="bar__track" role="img" aria-label={`${s.label}: ${fmtDuration(s.ms)}`}>
                    <div
                      className="bar__fill"
                      style={{ width: `${totals.max ? (s.ms / totals.max) * 100 : 0}%`, background: seriesColor(s.colorIndex) }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="card">
            <h2 className="card__title">Recurring side quests</h2>
            <p className="card__sub">What keeps pulling you off course.</p>
            {totals.questSummaries.length === 0 ? (
              <p className="empty">No side quests logged in this range.</p>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">Detour</th>
                    <th scope="col" className="num">Times</th>
                    <th scope="col" className="num">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {totals.questSummaries.map((q) => (
                    <tr key={q.label}>
                      <th scope="row" style={{ fontWeight: 500 }}>{q.label}</th>
                      <td className="num">{q.count}</td>
                      <td className="num">{fmtDuration(q.ms)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}
    </>
  )
}

function summarize(entries: Entry[], categories: Category[]) {
  const byCat = new Map<string, number>()
  let total = 0
  let sideQuestMs = 0
  // Keyed case-insensitively, but the first spelling seen is what we show —
  // lowercasing the label would mangle "PR", "CI", and the like.
  const quests = new Map<string, { label: string; count: number; ms: number }>()

  for (const e of entries) {
    const ms = Math.max(0, e.endedAt - e.startedAt)
    total += ms
    byCat.set(e.category, (byCat.get(e.category) ?? 0) + ms)
    if (e.isSideQuest) {
      sideQuestMs += ms
      const label = e.sideQuestReason || e.summary
      const key = label.toLowerCase()
      const cur = quests.get(key) ?? { label, count: 0, ms: 0 }
      quests.set(key, { label: cur.label, count: cur.count + 1, ms: cur.ms + ms })
    }
  }

  const slices = [...byCat.entries()]
    .map(([id, ms]) => {
      const cat = categories.find((c) => c.id === id)
      return { id, label: cat?.label ?? id, colorIndex: cat?.colorIndex ?? -1, ms, share: total ? ms / total : 0 }
    })
    .sort((a, b) => b.ms - a.ms)

  const questSummaries = [...quests.values()].sort((a, b) => b.ms - a.ms).slice(0, 8)

  return {
    slices,
    max: slices[0]?.ms ?? 0,
    top: slices[0],
    sideQuestMs,
    sideQuestShare: total ? sideQuestMs / total : 0,
    questSummaries,
  }
}
