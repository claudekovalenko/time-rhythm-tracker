export const MIN = 60_000
export const HOUR = 60 * MIN

/** Start of the logical day containing `ts`, honouring a custom rollover hour. */
export function dayStart(ts: number, dayStartHour: number): number {
  const d = new Date(ts)
  const shifted = new Date(d)
  if (d.getHours() < dayStartHour) shifted.setDate(shifted.getDate() - 1)
  shifted.setHours(dayStartHour, 0, 0, 0)
  return shifted.getTime()
}

export function dayEnd(ts: number, dayStartHour: number): number {
  return dayStart(ts, dayStartHour) + 24 * HOUR
}

/** Stable key like 2026-08-24 for the logical day containing `ts`. */
export function dayKey(ts: number, dayStartHour: number): string {
  const d = new Date(dayStart(ts, dayStartHour))
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export function fmtClock(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

export function fmtDuration(ms: number): string {
  const totalMin = Math.round(ms / MIN)
  if (totalMin < 60) return `${totalMin}m`
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  return m === 0 ? `${h}h` : `${h}h ${m}m`
}

export function fmtDayLabel(ts: number, dayStartHour: number): string {
  const now = Date.now()
  const k = dayKey(ts, dayStartHour)
  if (k === dayKey(now, dayStartHour)) return 'Today'
  if (k === dayKey(now - 24 * HOUR, dayStartHour)) return 'Yesterday'
  return new Date(ts).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
}

/** "3m ago", "2h ago" — for the untracked-gap nudge. */
export function fmtAgo(ms: number): string {
  const min = Math.round(ms / MIN)
  if (min < 1) return 'just now'
  if (min < 60) return `${min}m ago`
  return `${fmtDuration(ms)} ago`
}

export function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n))
}
