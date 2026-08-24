import { analyzeUtterance, localFallback, AiNotConfigured } from './ai'
import { db, entriesInRange, getSettings, lastEntryEnd, listCategories, newId } from './db'
import type { AiResult, Capture, Entry } from './types'
import { dayEnd, dayStart, MIN } from './time'

/** Outcome of trying to log one utterance. */
export interface LogOutcome {
  captureId: string
  entries: Entry[]
  /** How the categories were produced. */
  via: 'ai' | 'local'
  /** Set when the AI pass failed and we fell back. */
  warning?: string
  note?: string
}

/**
 * Turns an utterance into entries. Never throws for AI reasons: if the model
 * is unreachable or unconfigured, the time is still logged with a keyword
 * guess and the capture is queued for a later enrichment pass.
 */
export async function logUtterance(
  text: string,
  opts: { source: Entry['source']; capturedAt?: number; audio?: Blob } = { source: 'voice' },
): Promise<LogOutcome> {
  const trimmed = text.trim()
  if (!trimmed) throw new Error('Nothing to log.')

  const capturedAt = opts.capturedAt ?? Date.now()
  const settings = await getSettings()
  const categories = await listCategories()
  const prevEnd = await lastEntryEnd()

  const capture: Capture = {
    id: newId(),
    text: trimmed,
    capturedAt,
    status: 'processing',
    entryCount: 0,
    attempts: 0,
    audio: opts.audio,
    createdAt: Date.now(),
  }
  await db.captures.put(capture)

  let result: AiResult
  let via: LogOutcome['via'] = 'ai'
  let warning: string | undefined

  try {
    if (settings.aiMode === 'off') throw new AiNotConfigured()
    result = await analyzeUtterance(trimmed, { categories, settings, capturedAt, lastEntryEnd: prevEnd })
  } catch (err) {
    via = 'local'
    result = localFallback(trimmed, { capturedAt, lastEntryEnd: prevEnd })
    if (err instanceof AiNotConfigured) {
      warning = navigator.onLine
        ? 'Logged with a keyword guess — add an API key in Settings for real categorization.'
        : undefined
      capture.status = settings.aiMode === 'off' ? 'done' : 'failed'
    } else if (!navigator.onLine) {
      warning = 'Offline — logged locally and queued for categorization.'
      capture.status = 'offline'
    } else {
      warning = `Categorization failed: ${err instanceof Error ? err.message : String(err)}`
      capture.status = 'failed'
      capture.error = warning
    }
    capture.attempts = 1
  }

  const entries = materialize(result, capturedAt, capture.id, opts.source, trimmed)
  await db.entries.bulkPut(entries)

  if (via === 'ai') {
    capture.status = 'done'
    capture.audio = undefined // AI pass succeeded; the audio has done its job.
  }
  capture.entryCount = entries.length
  await db.captures.put(capture)

  return { captureId: capture.id, entries, via, warning, note: result.note }
}

/** Converts model offsets into real timestamps, keeping segments non-overlapping. */
function materialize(
  result: AiResult,
  capturedAt: number,
  captureId: string,
  source: Entry['source'],
  rawText: string,
): Entry[] {
  const now = Date.now()
  const out: Entry[] = []
  let cursor = 0 // Latest end so far, as an offset back from capturedAt.

  for (const seg of result.segments) {
    let startedAt = capturedAt - seg.startOffsetMinAgo * MIN
    let endedAt = startedAt + seg.durationMin * MIN

    // Segments arrive earliest-first; nudge any overlap forward rather than
    // dropping it, so no reported time silently disappears.
    if (out.length && startedAt < cursor) {
      const shift = cursor - startedAt
      startedAt += shift
      endedAt += shift
    }
    if (endedAt > capturedAt) endedAt = capturedAt
    if (endedAt <= startedAt) continue
    cursor = endedAt

    out.push({
      id: newId(),
      startedAt,
      endedAt,
      summary: seg.summary,
      detail: seg.detail,
      category: seg.category,
      isSideQuest: seg.isSideQuest,
      sideQuestReason: seg.sideQuestReason,
      tags: seg.tags ?? [],
      rawText,
      source,
      captureId,
      editedByUser: false,
      createdAt: now,
      updatedAt: now,
    })
  }
  return out
}

/**
 * Re-runs the AI pass over captures that were logged with a keyword guess,
 * replacing their entries. Called when the app regains connectivity or when a
 * key is first added.
 */
export async function retryPendingCaptures(): Promise<number> {
  const settings = await getSettings()
  if (settings.aiMode === 'off' || !navigator.onLine) return 0

  const stuck = await db.captures.filter((c) => c.status === 'offline' || c.status === 'failed').toArray()
  if (!stuck.length) return 0

  const categories = await listCategories()
  let fixed = 0

  for (const capture of stuck) {
    if (capture.attempts >= 4) continue
    try {
      const existing = await db.entries.where('captureId').equals(capture.id).toArray()
      // A capture the user has since corrected by hand is theirs, not ours.
      if (existing.some((e) => e.editedByUser)) {
        await db.captures.put({ ...capture, status: 'done' })
        continue
      }
      const prevEnd = existing.length
        ? Math.min(...existing.map((e) => e.startedAt))
        : await lastEntryEnd()

      const result = await analyzeUtterance(capture.text, {
        categories,
        settings,
        capturedAt: capture.capturedAt,
        lastEntryEnd: prevEnd,
      })
      const entries = materialize(result, capture.capturedAt, capture.id, 'voice', capture.text)
      if (!entries.length) throw new Error('No segments after retry.')

      await db.transaction('rw', db.entries, db.captures, async () => {
        await db.entries.bulkDelete(existing.map((e) => e.id))
        await db.entries.bulkPut(entries)
        await db.captures.put({
          ...capture,
          status: 'done',
          entryCount: entries.length,
          error: undefined,
          audio: undefined,
          attempts: capture.attempts + 1,
        })
      })
      fixed++
    } catch (err) {
      await db.captures.put({
        ...capture,
        attempts: capture.attempts + 1,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }
  return fixed
}

/**
 * Commits a reconstructed day. A recap usually covers ground that is already
 * logged, so overlaps are resolved explicitly rather than silently duplicated.
 *
 * - 'replace' drops existing entries that overlap the recap's span, except
 *   ones the person edited by hand — those are their own judgement and are
 *   kept, with the recap yielding around them.
 * - 'merge' keeps everything and lets both sets stand.
 */
export async function commitDayRecap(
  proposed: Entry[],
  mode: 'replace' | 'merge',
  dayAnchor: number,
  dayStartHour: number,
): Promise<{ added: number; removed: number; keptEdited: number }> {
  if (!proposed.length) return { added: 0, removed: 0, keptEdited: 0 }

  const from = dayStart(dayAnchor, dayStartHour)
  const to = dayEnd(dayAnchor, dayStartHour)
  const existing = await entriesInRange(from, to)

  const spanStart = Math.min(...proposed.map((e) => e.startedAt))
  const spanEnd = Math.max(...proposed.map((e) => e.endedAt))

  let toRemove: Entry[] = []
  let keptEdited = 0

  if (mode === 'replace') {
    const overlapping = existing.filter((e) => e.endedAt > spanStart && e.startedAt < spanEnd)
    keptEdited = overlapping.filter((e) => e.editedByUser).length
    toRemove = overlapping.filter((e) => !e.editedByUser)
  }

  const protectedEntries = mode === 'replace' ? existing.filter((e) => e.editedByUser) : []
  const keep = proposed.filter((p) => !protectedEntries.some((e) => e.endedAt > p.startedAt && e.startedAt < p.endedAt))

  await db.transaction('rw', db.entries, async () => {
    if (toRemove.length) await db.entries.bulkDelete(toRemove.map((e) => e.id))
    await db.entries.bulkPut(keep)
  })

  return { added: keep.length, removed: toRemove.length, keptEdited }
}

/** Count of captures still waiting on a successful AI pass. */
export async function pendingCaptureCount(): Promise<number> {
  return db.captures.filter((c) => (c.status === 'offline' || c.status === 'failed') && c.attempts < 4).count()
}
