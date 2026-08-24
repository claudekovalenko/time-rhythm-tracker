import Dexie, { type Table } from 'dexie'
import type { Capture, Category, Entry, Settings } from './types'
import { DEFAULT_CATEGORIES } from './categories'

class RhythmDB extends Dexie {
  entries!: Table<Entry, string>
  captures!: Table<Capture, string>
  categories!: Table<Category, string>
  settings!: Table<Settings, string>

  constructor() {
    super('rhythm')
    this.version(1).stores({
      entries: 'id, startedAt, endedAt, category, isSideQuest, captureId',
      captures: 'id, capturedAt, status',
      categories: 'id',
      settings: 'id',
    })
  }
}

export const db = new RhythmDB()

export const DEFAULT_SETTINGS: Settings = {
  id: 'settings',
  aiMode: 'off',
  model: 'claude-sonnet-5',
  transcribeMode: 'speech-api',
  dayStartHour: 4,
  gapNudgeMinutes: 90,
  autoFillGaps: true,
}

/** Seeds categories and settings on first run. Safe to call repeatedly. */
export async function initDb(): Promise<void> {
  await db.open()
  if ((await db.categories.count()) === 0) await db.categories.bulkAdd(DEFAULT_CATEGORIES)
  if (!(await db.settings.get('settings'))) await db.settings.add(DEFAULT_SETTINGS)
}

/** Categories in palette-slot order, which is the order charts and legends use. */
export async function listCategories(): Promise<Category[]> {
  const rows = await db.categories.toArray()
  return rows.sort((a, b) => a.colorIndex - b.colorIndex)
}

export async function getSettings(): Promise<Settings> {
  return (await db.settings.get('settings')) ?? DEFAULT_SETTINGS
}

export async function saveSettings(patch: Partial<Settings>): Promise<void> {
  const cur = await getSettings()
  await db.settings.put({ ...cur, ...patch, id: 'settings' })
}

export function newId(): string {
  return crypto.randomUUID()
}

/** Entries overlapping [from, to), oldest first. */
export async function entriesInRange(from: number, to: number): Promise<Entry[]> {
  const rows = await db.entries.where('startedAt').between(from - 24 * 3600_000, to).toArray()
  return rows.filter((e) => e.endedAt > from && e.startedAt < to).sort((a, b) => a.startedAt - b.startedAt)
}

/** End of the most recent entry, used to auto-fill the untracked gap. */
export async function lastEntryEnd(): Promise<number | null> {
  const rows = await db.entries.orderBy('endedAt').reverse().limit(1).toArray()
  return rows.length ? rows[0].endedAt : null
}

export async function putEntry(e: Entry): Promise<void> {
  await db.entries.put(e)
}

export async function deleteEntry(id: string): Promise<void> {
  await db.entries.delete(id)
}

/** Everything needed to restore an install, minus audio blobs. */
export async function exportAll() {
  const [entries, categories, settings, captures] = await Promise.all([
    db.entries.toArray(),
    db.categories.toArray(),
    getSettings(),
    db.captures.toArray(),
  ])
  // Credentials never go into an export file.
  const { anthropicKey: _key, proxySecret: _secret, ...safeSettings } = settings
  return {
    format: 'rhythm-export',
    version: 1,
    exportedAt: new Date().toISOString(),
    entries,
    categories,
    settings: safeSettings,
    captures: captures.map(({ audio: _a, ...c }) => c),
  }
}

export async function importAll(payload: unknown): Promise<{ entries: number }> {
  const data = payload as Awaited<ReturnType<typeof exportAll>>
  if (!data || data.format !== 'rhythm-export' || !Array.isArray(data.entries)) {
    throw new Error('Not a Rhythm export file.')
  }
  await db.transaction('rw', db.entries, db.categories, async () => {
    if (Array.isArray(data.categories) && data.categories.length) {
      await db.categories.bulkPut(data.categories)
    }
    await db.entries.bulkPut(data.entries)
  })
  return { entries: data.entries.length }
}
