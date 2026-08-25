import Anthropic from '@anthropic-ai/sdk'
import { jsonSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/json-schema'
import type { Category, Entry, Settings } from './types'
import { guessCategory, guessSideQuest } from './categories'
import { HOUR, MIN, dayStart, fmtClock } from './time'

export class AiNotConfigured extends Error {
  constructor() {
    super('No AI provider configured.')
    this.name = 'AiNotConfigured'
  }
}

function client(s: Settings): Anthropic {
  if (s.aiMode === 'anthropic') {
    if (!s.anthropicKey) throw new AiNotConfigured()
    // The key lives in this browser's IndexedDB only. See README for the
    // proxy mode, which keeps it server-side instead.
    return new Anthropic({ apiKey: s.anthropicKey, dangerouslyAllowBrowser: true })
  }
  if (s.aiMode === 'proxy') {
    if (!s.proxyUrl) throw new AiNotConfigured()
    return new Anthropic({
      // The proxy holds the real key; this placeholder just satisfies the SDK.
      apiKey: 'proxy',
      baseURL: s.proxyUrl.replace(/\/$/, ''),
      defaultHeaders: s.proxySecret ? { Authorization: `Bearer ${s.proxySecret}` } : undefined,
      dangerouslyAllowBrowser: true,
    })
  }
  throw new AiNotConfigured()
}

/**
 * `output_config.effort` is not accepted by every model — Haiku 4.5 rejects
 * the request outright — so it is only sent where it is supported.
 */
function effortFor(model: string, level: 'low' | 'medium'): { effort: typeof level } | Record<string, never> {
  const supportsEffort = /^claude-(opus-5|opus-4-[678]|sonnet-5|sonnet-4-6|fable-5|mythos-5)/.test(model)
  return supportsEffort ? { effort: level } : {}
}

/**
 * One schema for everything you say. Absolute clock times rather than offsets,
 * because they work equally well for "the past 45 minutes" and for a whole
 * morning narrated out of order.
 */
function logSchema(categoryIds: string[]) {
  return {
    type: 'object',
    properties: {
      entries: {
        type: 'array',
        description: 'Every distinct activity mentioned, earliest first.',
        items: {
          type: 'object',
          properties: {
            summary: { type: 'string', description: 'Under 8 words, past tense, specific.' },
            detail: { type: 'string', description: 'Extra substance worth keeping. Empty string if none.' },
            category: { type: 'string', enum: categoryIds },
            isSideQuest: { type: 'boolean' },
            sideQuestReason: { type: 'string', description: 'Empty string when not a side quest.' },
            tags: { type: 'array', items: { type: 'string' }, description: '0-3 lowercase topic tags.' },
            startTime: { type: 'string', description: '24-hour local clock time, HH:MM, e.g. "09:30".' },
            endTime: { type: 'string', description: '24-hour local clock time, HH:MM, e.g. "11:00".' },
          },
          required: ['summary', 'detail', 'category', 'isSideQuest', 'sideQuestReason', 'tags', 'startTime', 'endTime'],
          additionalProperties: false,
        },
      },
      note: { type: 'string', description: 'Empty string unless something could not be placed at all.' },
    },
    required: ['entries', 'note'],
    additionalProperties: false,
  } as const
}

export interface LogContext {
  categories: Category[]
  settings: Settings
  /** When this was said — the anchor for "just now" and "the past hour". */
  capturedAt: number
  /** End of the most recent entry, so a short update can fill the gap. */
  lastEntryEnd: number | null
  /** Entries already logged for this day, so it works around them. */
  existing: Entry[]
}

/**
 * Turns whatever you said into categorized entries on the clock.
 *
 * There is deliberately no mode switch: the same call handles "just finished a
 * standup" and ten minutes of narrating the whole day. How much ground the
 * utterance covers is something the model can read from the utterance itself,
 * so making the person declare it up front is a question that did not need
 * asking.
 */
export async function analyzeLog(text: string, ctx: LogContext): Promise<Entry[]> {
  const { categories, settings, capturedAt, lastEntryEnd, existing } = ctx
  const ids = categories.filter((c) => !c.archived).map((c) => c.id)
  const anthropic = client(settings)

  const from = dayStart(capturedAt, settings.dayStartHour)
  const taxonomy = categories
    .filter((c) => !c.archived)
    .map((c) => `- ${c.id}: ${c.label}${c.hint ? ` — ${c.hint}` : ''}`)
    .join('\n')

  const gapMin = lastEntryEnd ? Math.round((capturedAt - lastEntryEnd) / MIN) : null
  const gapLine =
    settings.autoFillGaps && gapMin !== null && gapMin > 0 && gapMin < 16 * 60
      ? `The last logged entry ended at ${fmtClock(lastEntryEnd!)}, leaving ${gapMin} untracked minutes before now.`
      : 'There is no recent untracked gap to anchor to.'

  const alreadyLogged = existing.length
    ? `Already logged today:\n${existing
        .map((e) => `- ${fmtClock(e.startedAt)}–${fmtClock(e.endedAt)} ${e.summary}`)
        .join('\n')}`
    : 'Nothing has been logged today yet.'

  const res = await anthropic.messages.parse({
    model: settings.model,
    // A single update is a couple of entries; a whole-day account can be
    // fifteen. Leave room rather than truncate mid-day.
    max_tokens: 8192,
    output_config: {
      ...effortFor(settings.model, 'medium'),
      format: jsonSchemaOutputFormat(logSchema(ids) as never),
    },
    system: `You turn what someone says about their time into structured entries and sort them into categories.

They talk casually and at whatever length suits them. Sometimes it is one line about the last half hour. Sometimes it is a long, out-of-order account of the whole day. Handle both the same way: pull out every distinct activity, categorize it, and place it on the clock.

## Categories
${taxonomy}

Every entry gets exactly one category, chosen from the ids above. Read the category hints — they describe how this particular person works, and they matter more than the category's name.

## Splitting
- One entry per genuinely distinct activity. "Standup then PR review for an hour" is two entries. "Fixed the login bug" is one.
- A long account usually yields many entries. Do not compress an hour-by-hour narration into three blocks.
- Capture everything mentioned, including meals, breaks, commutes, and interruptions.
- Never invent activities that were not mentioned.

## Placing entries on the clock
- Give every entry a startTime and endTime as 24-hour local clock times, "HH:MM".
- Honour stated clock times exactly. "Standup at 9:30" starts at 09:30.
- Resolve relative phrases against the rest of what was said: "after lunch" starts when lunch ended, "a couple hours on X" is a 2-hour block where the narration puts it, "the past 45 minutes" ends now.
- If the utterance covers only recent time and states no window, fill the untracked gap described below.
- Entries must not overlap each other, and nothing may be placed in the future.
- Leave real gaps as gaps. An unaccounted hour is information, not a hole to paper over.
- Do not manufacture precision. If timing is genuinely vague, pick a reasonable block and keep it round.

## Side quests
A side quest is work that was not what they set out to do — an unplanned detour, a rabbit hole, an interruption they got pulled into, something that displaced their intent.
- Set \`isSideQuest\` only when what they said signals that: "got sidetracked", "ended up", "meant to X but", "someone pulled me into", "went down a rabbit hole".
- Routine planned work, scheduled meetings, and deliberate breaks are not side quests.
- \`sideQuestReason\` is a short phrase naming the detour, or an empty string.

## Summaries
Past tense, under 8 words, specific: "Debugged Stripe webhook retries", not "Worked on stuff". Anything that does not fit goes in \`detail\`.
${settings.contextNote ? `\n## About this person's work\n${settings.contextNote}\n` : ''}
Return only the structured object.`,
    messages: [
      {
        role: 'user',
        content: `It is now ${fmtClock(capturedAt)} on ${new Date(capturedAt).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}. The day being logged starts at ${fmtClock(from)}.
${gapLine}

${alreadyLogged}

Here is what they said:
"""
${text.trim()}
"""`,
      },
    ],
  })

  const parsed = res.parsed_output as { entries?: Array<Record<string, unknown>> } | null
  if (!parsed?.entries?.length) throw new Error('Nothing in that could be turned into entries.')

  return materialize(parsed.entries, from, capturedAt, ids, text.trim())
}

/** Turns "HH:MM" strings into real timestamps inside the logical day. */
function materialize(
  raw: Array<Record<string, unknown>>,
  from: number,
  ceiling: number,
  validIds: string[],
  rawText: string,
): Entry[] {
  const createdAt = Date.now()
  const out: Entry[] = []

  for (const r of raw) {
    const startedAt = clockToTs(String(r.startTime ?? ''), from)
    let endedAt = clockToTs(String(r.endTime ?? ''), from)
    if (startedAt === null || endedAt === null) continue
    // A block ending "before" it starts crossed the day boundary.
    if (endedAt <= startedAt) endedAt += 24 * HOUR
    if (startedAt >= ceiling) continue
    if (endedAt > ceiling) endedAt = ceiling
    if (endedAt <= startedAt) continue

    out.push({
      id: crypto.randomUUID(),
      startedAt,
      endedAt,
      summary: String(r.summary ?? '').trim() || 'Untitled',
      detail: String(r.detail ?? '').trim() || undefined,
      category: validIds.includes(String(r.category)) ? String(r.category) : validIds[0],
      isSideQuest: Boolean(r.isSideQuest),
      sideQuestReason: String(r.sideQuestReason ?? '').trim() || undefined,
      tags: Array.isArray(r.tags) ? r.tags.slice(0, 3).map((t) => String(t).toLowerCase().trim()).filter(Boolean) : [],
      rawText,
      source: 'voice',
      editedByUser: false,
      createdAt,
      updatedAt: createdAt,
    })
  }

  return out.sort((a, b) => a.startedAt - b.startedAt)
}

/** "09:30" -> timestamp inside the logical day beginning at `from`. */
function clockToTs(clock: string, from: number): number | null {
  const m = clock.match(/^(\d{1,2}):(\d{2})$/)
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  if (h > 23 || min > 59) return null

  const d = new Date(from)
  d.setHours(h, min, 0, 0)
  let ts = d.getTime()
  // A day start above midnight means early-morning clock times land on the
  // following calendar day.
  if (ts < from) ts += 24 * HOUR
  return ts
}

/**
 * Used when no key is set, or when a call fails. Logs the utterance as one
 * entry over the untracked gap with a keyword-guessed category, so the time is
 * captured now and can be enriched later.
 */
export function localFallback(
  text: string,
  ctx: { capturedAt: number; lastEntryEnd: number | null },
): Entry[] {
  const trimmed = text.trim()
  const gapMin = ctx.lastEntryEnd ? Math.round((ctx.capturedAt - ctx.lastEntryEnd) / MIN) : 30
  const stated = parseStatedDuration(trimmed)
  const durationMin = stated ?? Math.round(Math.min(Math.max(gapMin, 5), 8 * 60))
  const isQuest = guessSideQuest(trimmed)
  const summary = leadSentence(trimmed)
  const createdAt = Date.now()

  return [
    {
      id: crypto.randomUUID(),
      startedAt: ctx.capturedAt - durationMin * MIN,
      endedAt: ctx.capturedAt,
      summary,
      // Always keep the full utterance. Without a model there is nothing
      // intelligent to compress it into, and losing what you said is far worse
      // than a slightly redundant detail line.
      detail: trimmed === summary ? undefined : trimmed,
      category: guessCategory(trimmed),
      isSideQuest: isQuest,
      sideQuestReason: isQuest ? 'Detour language in the log' : undefined,
      tags: [],
      rawText: trimmed,
      source: 'voice',
      editedByUser: false,
      createdAt,
      updatedAt: createdAt,
    },
  ]
}

/** Catches "for the past 45 minutes" / "last 2 hours" without a model. */
function parseStatedDuration(text: string): number | null {
  const m = text.match(/(?:past|last|for)\s+(?:the\s+)?(\d+|an?|couple(?:\s+of)?|few|half an)\s*(hour|hr|minute|min)/i)
  if (!m) return null
  const word = m[1].toLowerCase()
  const n = /^\d+$/.test(word)
    ? Number(word)
    : word.startsWith('couple')
      ? 2
      : word.startsWith('few')
        ? 3
        : word.startsWith('half')
          ? 0.5
          : 1
  const unit = m[2].toLowerCase().startsWith('h') ? 60 : 1
  return Math.max(1, Math.round(n * unit))
}

/**
 * Title for the no-model path: the first sentence, or a word-boundary trim of
 * it. Cutting at a sentence keeps a readable thought instead of a fragment.
 */
function leadSentence(text: string, max = 54): string {
  const trimmed = text.trim()
  const firstSentence = trimmed.split(/(?<=[.!?])\s+/)[0] ?? trimmed
  if (firstSentence.length <= max) return firstSentence
  const clipped = firstSentence.slice(0, max)
  const lastSpace = clipped.lastIndexOf(' ')
  return (lastSpace > max * 0.5 ? clipped.slice(0, lastSpace) : clipped).replace(/[,;:]$/, '') + '…'
}

/** A short narrative read on a finished (or in-progress) day. */
export async function summarizeDay(
  entries: Entry[],
  categories: Category[],
  settings: Settings,
): Promise<string> {
  if (!entries.length) return ''
  const anthropic = client(settings)
  const label = (id: string) => categories.find((c) => c.id === id)?.label ?? id
  const lines = entries
    .map(
      (e) =>
        `${fmtClock(e.startedAt)}–${fmtClock(e.endedAt)} (${Math.round((e.endedAt - e.startedAt) / MIN)}m) [${label(e.category)}]${e.isSideQuest ? ' [side quest]' : ''} ${e.summary}`,
    )
    .join('\n')

  const res = await anthropic.messages.create({
    model: settings.model,
    max_tokens: 1024,
    output_config: { ...effortFor(settings.model, 'low') },
    system: `You read one person's time log for a day and tell them what actually happened to their time.

Write 3-5 sentences, plain and direct, second person. Lead with the shape of the day, not a list — they can already see the list. Name the largest real pattern: where the time concentrated, what got fragmented, what the side quests cost them. If something is genuinely worth noting, note it once; do not manufacture concern about a normal day, and do not give advice unless the data clearly supports it. No headings, no bullet points, no preamble.`,
    messages: [{ role: 'user', content: `Time log:\n${lines}` }],
  })

  return res.content
    .filter((b): b is Anthropic.TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('')
    .trim()
}

/** Sends recorded audio to the proxy for transcription. Requires proxy mode. */
export async function transcribeViaProxy(audio: Blob, settings: Settings): Promise<string> {
  if (!settings.proxyUrl) throw new AiNotConfigured()
  const form = new FormData()
  form.append('audio', audio, 'capture.webm')
  const res = await fetch(`${settings.proxyUrl.replace(/\/$/, '')}/transcribe`, {
    method: 'POST',
    headers: settings.proxySecret ? { Authorization: `Bearer ${settings.proxySecret}` } : undefined,
    body: form,
  })
  if (!res.ok) throw new Error(`Transcription failed (${res.status}): ${await res.text()}`)
  const data = (await res.json()) as { text?: string }
  if (!data.text) throw new Error('Transcription returned no text.')
  return data.text
}
