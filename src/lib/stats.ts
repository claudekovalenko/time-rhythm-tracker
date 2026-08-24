import type { Category, Entry } from './types'
import { MIN, dayEnd, dayStart } from './time'

export interface CategorySlice {
  categoryId: string
  label: string
  colorIndex: number
  ms: number
  share: number
}

export interface DayStats {
  from: number
  to: number
  entries: Entry[]
  trackedMs: number
  /** Wall-clock minutes in the day that have happened but carry no entry. */
  untrackedMs: number
  sideQuestMs: number
  sideQuestShare: number
  slices: CategorySlice[]
  byBucket: Array<{ bucket: Category['bucket']; ms: number; share: number }>
  /** Longest run of back-to-back non-side-quest focus time. */
  longestFocusMs: number
  /** Number of distinct blocks — a proxy for how chopped up the day was. */
  blockCount: number
}

export function computeDayStats(
  entries: Entry[],
  categories: Category[],
  atTs: number,
  dayStartHour: number,
): DayStats {
  const from = dayStart(atTs, dayStartHour)
  const to = dayEnd(atTs, dayStartHour)
  // Only count elapsed time — an untracked figure that includes the rest of
  // the day would make every morning look like a failure.
  const elapsedTo = Math.min(to, Math.max(from, Date.now()))

  const inDay = entries
    .filter((e) => e.endedAt > from && e.startedAt < to)
    .sort((a, b) => a.startedAt - b.startedAt)

  const trackedMs = inDay.reduce((sum, e) => sum + clipTo(e, from, to), 0)
  const sideQuestMs = inDay.filter((e) => e.isSideQuest).reduce((sum, e) => sum + clipTo(e, from, to), 0)

  const byCat = new Map<string, number>()
  for (const e of inDay) byCat.set(e.category, (byCat.get(e.category) ?? 0) + clipTo(e, from, to))

  const slices: CategorySlice[] = [...byCat.entries()]
    .map(([categoryId, ms]) => {
      const cat = categories.find((c) => c.id === categoryId)
      return {
        categoryId,
        label: cat?.label ?? categoryId,
        colorIndex: cat?.colorIndex ?? 11,
        ms,
        share: trackedMs ? ms / trackedMs : 0,
      }
    })
    .sort((a, b) => b.ms - a.ms)

  const bucketMs = new Map<Category['bucket'], number>()
  for (const s of slices) {
    const bucket = categories.find((c) => c.id === s.categoryId)?.bucket ?? 'overhead'
    bucketMs.set(bucket, (bucketMs.get(bucket) ?? 0) + s.ms)
  }
  const byBucket = [...bucketMs.entries()]
    .map(([bucket, ms]) => ({ bucket, ms, share: trackedMs ? ms / trackedMs : 0 }))
    .sort((a, b) => b.ms - a.ms)

  return {
    from,
    to,
    entries: inDay,
    trackedMs,
    untrackedMs: Math.max(0, elapsedTo - from - trackedMs),
    sideQuestMs,
    sideQuestShare: trackedMs ? sideQuestMs / trackedMs : 0,
    slices,
    byBucket,
    longestFocusMs: longestFocusRun(inDay, categories),
    blockCount: inDay.length,
  }
}

function clipTo(e: Entry, from: number, to: number): number {
  return Math.max(0, Math.min(e.endedAt, to) - Math.max(e.startedAt, from))
}

/**
 * Longest stretch of contiguous focus-bucket time with no side quest and no
 * gap over 5 minutes. This is the number that moves when a day goes well.
 */
function longestFocusRun(entries: Entry[], categories: Category[]): number {
  const isFocus = (e: Entry) =>
    !e.isSideQuest && categories.find((c) => c.id === e.category)?.bucket === 'focus'

  let best = 0
  let runStart: number | null = null
  let runEnd = 0

  for (const e of entries) {
    if (!isFocus(e)) {
      runStart = null
      continue
    }
    if (runStart === null || e.startedAt - runEnd > 5 * MIN) {
      runStart = e.startedAt
    }
    runEnd = Math.max(runEnd, e.endedAt)
    best = Math.max(best, runEnd - runStart)
  }
  return best
}

export interface DayRollup {
  dayKey: string
  ts: number
  trackedMs: number
  sideQuestMs: number
  byCategory: Map<string, number>
}

/** Per-day totals across a range, for the week/month views. */
export function rollupByDay(
  entries: Entry[],
  dayStartHour: number,
  from: number,
  to: number,
): DayRollup[] {
  const days: DayRollup[] = []
  for (let ts = dayStart(from, dayStartHour); ts < to; ts = dayEnd(ts, dayStartHour)) {
    const dEnd = dayEnd(ts, dayStartHour)
    const inDay = entries.filter((e) => e.endedAt > ts && e.startedAt < dEnd)
    const byCategory = new Map<string, number>()
    let trackedMs = 0
    let sideQuestMs = 0
    for (const e of inDay) {
      const ms = clipTo(e, ts, dEnd)
      trackedMs += ms
      if (e.isSideQuest) sideQuestMs += ms
      byCategory.set(e.category, (byCategory.get(e.category) ?? 0) + ms)
    }
    const d = new Date(ts)
    const p = (n: number) => String(n).padStart(2, '0')
    days.push({
      dayKey: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`,
      ts,
      trackedMs,
      sideQuestMs,
      byCategory,
    })
  }
  return days
}

/**
 * Untracked stretches inside the day so far, longest first. The stretch before
 * the first entry is skipped on purpose — that is the part of the day you had
 * not started logging yet, not a hole in it.
 */
export function findGaps(stats: DayStats, minGapMs = 15 * MIN): Array<{ from: number; to: number }> {
  if (!stats.entries.length) return []
  const now = Math.min(stats.to, Date.now())
  const gaps: Array<{ from: number; to: number }> = []
  let cursor = stats.entries[0].endedAt

  for (const e of stats.entries.slice(1)) {
    if (e.startedAt - cursor >= minGapMs) gaps.push({ from: cursor, to: e.startedAt })
    cursor = Math.max(cursor, e.endedAt)
  }
  if (now - cursor >= minGapMs) gaps.push({ from: cursor, to: now })
  return gaps.sort((a, b) => b.to - b.from - (a.to - a.from))
}
