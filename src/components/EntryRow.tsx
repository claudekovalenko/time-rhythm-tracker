import type { Category, Entry } from '../lib/types'
import { fmtClock, fmtDuration } from '../lib/time'
import { categoryColor } from './charts'

export default function EntryRow({
  entry,
  categories,
  onEdit,
  showRaw = false,
}: {
  entry: Entry
  categories: Category[]
  onEdit?: (e: Entry) => void
  showRaw?: boolean
}) {
  const label = categories.find((c) => c.id === entry.category)?.label ?? entry.category
  const color = categoryColor(categories, entry.category)

  return (
    <div className="entry">
      <span className="entry__rail" style={{ background: color }} aria-hidden="true" />
      <div className="entry__body">
        <div className="entry__top">
          <button
            type="button"
            className="entry__summary"
            onClick={() => onEdit?.(entry)}
            style={{ background: 'none', border: 0, padding: 0, textAlign: 'left', font: 'inherit', fontWeight: 650 }}
          >
            {entry.summary}
          </button>
          <span className="entry__time">
            {fmtClock(entry.startedAt)}–{fmtClock(entry.endedAt)}
          </span>
        </div>

        <div className="entry__meta">
          <span className="chip">
            <span className="chip__dot" style={{ background: color }} aria-hidden="true" />
            {label}
          </span>
          <span className="chip">{fmtDuration(entry.endedAt - entry.startedAt)}</span>
          {entry.isSideQuest && (
            <span className="chip chip--quest" title={entry.sideQuestReason}>
              ↩ Side quest
            </span>
          )}
          {entry.tags.map((t) => (
            <span className="chip" key={t}>
              #{t}
            </span>
          ))}
        </div>

        {entry.detail && <p className="entry__detail">{entry.detail}</p>}
        {entry.sideQuestReason && <p className="entry__detail">Detour: {entry.sideQuestReason}</p>}
        {showRaw && entry.rawText && entry.rawText !== entry.summary && <p className="entry__raw">“{entry.rawText}”</p>}
      </div>
    </div>
  )
}
