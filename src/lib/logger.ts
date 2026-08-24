import { analyzeLog, localFallback, AiNotConfigured } from './ai'
import { db, entriesInRange, getSettings, lastEntryEnd, listCategories, newId } from './db'
import type { Capture, Entry } from './types'
import { dayEnd, dayStart } from './time'

/** Outcome of trying to log one utterance. */
export interface LogOutcome {
  captureId: string
  entries: Entry[]
  /** How the categories were produced. */
  via: 'ai' | 'local'
  /** Existing entries the new ones displaced. */
  replaced: Entry[]
  /** Set when the AI pass failed and we fell back. */
  warning?: string
}

/**
 * Turns whatever was said into categorized entries and files them, however
 * much ground it covered. Never throws for AI reasons: if the model is
 * unreachable or unconfigured, the time is still logged with a keyword guess
 * and the capture is queued for a later enrichment pass.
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
  const existing = await entriesInRange(
    dayStart(capturedAt, settings.dayStartHour),
    dayEnd(capturedAt, settings.dayStartHour),
  )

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

  let entries: Entry[]
  let via: LogOutcome['via'] = 'ai'
  let warning: string | undefined

  try {
    if (settings.aiMode === 'off') throw new AiNotConfigured()
    entries = await analyzeLog(trimmed, { categories, settings, capturedAt, lastEntryEnd: prevEnd, existing })
  } catch (err) {
    via = 'local'
    entries = localFallback(trimmed, { capturedAt, lastEntryEnd: prevEnd })
    if (err instanceof AiNotConfigured) {
      warning = 'Logged with a keyword guess — add an API key in Settings for real categorization.'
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

  entries = entries.map((e) => ({ ...e, captureId: capture.id, source: opts.source }))
  const replaced = await fileEntries(entries, existing)

  if (via === 'ai') {
    capture.status = 'done'
    capture.audio = undefined // AI pass succeeded; the audio has done its job.
  }
  capture.entryCount = entries.length
  await db.captures.put(capture)

  return { captureId: capture.id, entries, via, replaced, warning }
}

/**
 * Writes new entries, clearing whatever they land on top of.
 *
 * Re-describing a stretch of the day is a correction, not a second copy of it,
 * so an overlapping entry is replaced rather than stacked. Entries edited by
 * hand are the exception: those are the person's own judgement, so the new
 * ones yield around them instead.
 */
async function fileEntries(proposed: Entry[], existing: Entry[]): Promise<Entry[]> {
  if (!proposed.length) return []

  const overlaps = (a: Entry, b: Entry) => a.endedAt > b.startedAt && a.startedAt < b.endedAt
  const protectedEntries = existing.filter((e) => e.editedByUser)
  const keep = proposed.filter((p) => !protectedEntries.some((e) => overlaps(p, e)))
  const replaced = existing.filter((e) => !e.editedByUser && keep.some((p) => overlaps(p, e)))

  await db.transaction('rw', db.entries, async () => {
    if (replaced.length) await db.entries.bulkDelete(replaced.map((e) => e.id))
    await db.entries.bulkPut(keep)
  })

  return replaced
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

      const dayEntries = await entriesInRange(
        dayStart(capture.capturedAt, settings.dayStartHour),
        dayEnd(capture.capturedAt, settings.dayStartHour),
      )
      const fresh = await analyzeLog(capture.text, {
        categories,
        settings,
        capturedAt: capture.capturedAt,
        lastEntryEnd: prevEnd,
        // The entries this capture produced are about to be replaced, so they
        // are not "already logged" from the model's point of view.
        existing: dayEntries.filter((e) => e.captureId !== capture.id),
      })
      const entries = fresh.map((e) => ({ ...e, captureId: capture.id }))
      if (!entries.length) throw new Error('No entries after retry.')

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

/** Count of captures still waiting on a successful AI pass. */
export async function pendingCaptureCount(): Promise<number> {
  return db.captures.filter((c) => (c.status === 'offline' || c.status === 'failed') && c.attempts < 4).count()
}
