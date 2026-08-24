import Anthropic from '@anthropic-ai/sdk'
import { jsonSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/json-schema'
import type { AiResult, Category, Entry, Settings } from './types'
import { guessCategory, guessSideQuest } from './categories'
import { fmtClock, MIN } from './time'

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

/** JSON Schema for the log-splitting call. Category enum is built per-user. */
function segmentSchema(categoryIds: string[]) {
  return {
    type: 'object',
    properties: {
      segments: {
        type: 'array',
        description: 'One entry per distinct activity mentioned, in chronological order.',
        items: {
          type: 'object',
          properties: {
            summary: { type: 'string', description: 'Under 8 words, past tense, specific.' },
            detail: { type: 'string', description: 'Any extra substance from the utterance. Empty string if none.' },
            category: { type: 'string', enum: categoryIds },
            isSideQuest: { type: 'boolean' },
            sideQuestReason: { type: 'string', description: 'Empty string when not a side quest.' },
            tags: { type: 'array', items: { type: 'string' }, description: '0-3 lowercase topic tags, e.g. project or tool names.' },
            durationMin: { type: 'number', description: 'Length of this activity in minutes.' },
            startOffsetMinAgo: { type: 'number', description: 'Minutes before now that this activity began.' },
          },
          required: ['summary', 'detail', 'category', 'isSideQuest', 'sideQuestReason', 'tags', 'durationMin', 'startOffsetMinAgo'],
          additionalProperties: false,
        },
      },
      note: { type: 'string', description: 'Empty string unless the utterance was too vague to log.' },
    },
    required: ['segments', 'note'],
    additionalProperties: false,
  } as const
}

function systemPrompt(categories: Category[], contextNote?: string): string {
  const taxonomy = categories
    .filter((c) => !c.archived)
    .map((c) => `- ${c.id}: ${c.label}${c.hint ? ` — ${c.hint}` : ''}`)
    .join('\n')

  return `You turn a spoken log of "here is what I just did" into structured time entries.

The person speaks casually, in one breath, often covering several activities at once. Your job is to split that into separate entries and place each one on the clock.

## Categories
${taxonomy}

## Splitting
- One entry per genuinely distinct activity. "I did standup then reviewed PRs for an hour" is two entries; "I fixed the login bug" is one.
- Do not invent activities that were not mentioned. Do not pad a short utterance into many entries.
- Keep entries in chronological order, earliest first.

## Placing entries on the clock
- \`startOffsetMinAgo\` counts backwards from now. An activity that ran from 45 to 20 minutes ago has startOffsetMinAgo 45 and durationMin 25.
- Honour stated times exactly ("from 9 to 10:30", "the last two hours").
- When durations are implied but not stated, divide the covered window in proportion to how much the person said about each activity.
- When no window is stated at all, use the untracked gap given below, and fill it completely.
- Never produce overlapping segments and never place a segment in the future: startOffsetMinAgo must be >= durationMin >= 1.

## Side quests
A side quest is work that was not what the person set out to do — an unplanned detour, a rabbit hole, an interruption they got pulled into, a task that displaced the thing they meant to do.
- Set \`isSideQuest\` true only when the utterance actually signals this: "got sidetracked", "ended up", "meant to X but", "someone pulled me into", "went down a rabbit hole", or a clear interruption.
- Routine planned work, scheduled meetings, and deliberate breaks are not side quests.
- When true, \`sideQuestReason\` is a short phrase naming the detour. When false, it is an empty string.

## Summaries
Write \`summary\` in past tense, under 8 words, and specific: "Debugged Stripe webhook retries", not "Worked on stuff". Put anything that does not fit into \`detail\`.
${contextNote ? `\n## About this person's work\n${contextNote}\n` : ''}
Return only the structured object.`
}

export interface AnalyzeContext {
  categories: Category[]
  settings: Settings
  /** Epoch ms the utterance was captured — the anchor for "N minutes ago". */
  capturedAt: number
  /** End of the last logged entry, so the model can fill the untracked gap. */
  lastEntryEnd: number | null
}

/** Splits one utterance into categorized, clock-placed entries. */
export async function analyzeUtterance(text: string, ctx: AnalyzeContext): Promise<AiResult> {
  const { categories, settings, capturedAt, lastEntryEnd } = ctx
  const ids = categories.filter((c) => !c.archived).map((c) => c.id)
  const anthropic = client(settings)

  const gapMin = lastEntryEnd ? Math.round((capturedAt - lastEntryEnd) / MIN) : null
  const gapLine =
    settings.autoFillGaps && gapMin !== null && gapMin > 0 && gapMin < 16 * 60
      ? `The last logged entry ended at ${fmtClock(lastEntryEnd!)}, so there are ${gapMin} untracked minutes. If the utterance does not state its own window, cover exactly that gap.`
      : 'There is no recent untracked gap to anchor to. If the utterance does not state a window, infer a reasonable one from what was said.'

  const res = await anthropic.messages.parse({
    model: settings.model,
    max_tokens: 4096,
    output_config: {
      effort: 'low',
      format: jsonSchemaOutputFormat(segmentSchema(ids) as never),
    },
    system: systemPrompt(categories, settings.contextNote),
    messages: [
      {
        role: 'user',
        content: `Now: ${new Date(capturedAt).toLocaleString()}.
${gapLine}

Log this:
"""
${text.trim()}
"""`,
      },
    ],
  })

  const parsed = res.parsed_output as AiResult | null
  if (!parsed || !Array.isArray(parsed.segments)) {
    throw new Error('The model returned no usable segments.')
  }
  return sanitize(parsed, ids)
}

/** Guards against a model that ignores the ordering and bounds rules. */
function sanitize(result: AiResult, validIds: string[]): AiResult {
  const segments = result.segments
    .map((s) => {
      const durationMin = Math.max(1, Math.round(Number(s.durationMin) || 1))
      const startOffsetMinAgo = Math.max(durationMin, Math.round(Number(s.startOffsetMinAgo) || durationMin))
      return {
        summary: String(s.summary || '').trim() || 'Untitled',
        detail: String(s.detail || '').trim() || undefined,
        category: validIds.includes(s.category) ? s.category : 'other',
        isSideQuest: Boolean(s.isSideQuest),
        sideQuestReason: String(s.sideQuestReason || '').trim() || undefined,
        tags: Array.isArray(s.tags) ? s.tags.slice(0, 3).map((t) => String(t).toLowerCase().trim()).filter(Boolean) : [],
        durationMin,
        startOffsetMinAgo,
      }
    })
    // Earliest first, so the timeline reads in order.
    .sort((a, b) => b.startOffsetMinAgo - a.startOffsetMinAgo)

  return { segments, note: result.note?.trim() || undefined }
}

/**
 * Used when no key is set, or when a call fails. Logs the utterance as one
 * entry over the untracked gap with a keyword-guessed category, so the time is
 * captured now and can be enriched later.
 */
export function localFallback(text: string, ctx: Pick<AnalyzeContext, 'capturedAt' | 'lastEntryEnd'>): AiResult {
  const gapMin = ctx.lastEntryEnd ? Math.round((ctx.capturedAt - ctx.lastEntryEnd) / MIN) : 30
  const durationMin = Math.round(Math.min(Math.max(gapMin, 5), 8 * 60))
  const stated = parseStatedDuration(text)
  const finalDuration = stated ?? durationMin
  return {
    segments: [
      {
        summary: firstWords(text, 8),
        detail: text.length > 60 ? text : undefined,
        category: guessCategory(text),
        isSideQuest: guessSideQuest(text),
        sideQuestReason: guessSideQuest(text) ? 'Detour language in the log' : undefined,
        tags: [],
        durationMin: finalDuration,
        startOffsetMinAgo: finalDuration,
      },
    ],
  }
}

/** Catches "for the past 45 minutes" / "last 2 hours" without a model. */
function parseStatedDuration(text: string): number | null {
  const m = text.match(/(?:past|last|for)\s+(?:the\s+)?(\d+|an?|couple(?:\s+of)?|few|half an)\s*(hour|hr|minute|min)/i)
  if (!m) return null
  const word = m[1].toLowerCase()
  const n = /^\d+$/.test(word) ? Number(word) : word.startsWith('a') && word !== 'an' ? 1 : word === 'an' ? 1 : word.startsWith('couple') ? 2 : word.startsWith('few') ? 3 : 0.5
  const unit = m[2].toLowerCase().startsWith('h') ? 60 : 1
  return Math.max(1, Math.round(n * unit))
}

function firstWords(text: string, n: number): string {
  const words = text.trim().split(/\s+/)
  return words.length <= n ? text.trim() : words.slice(0, n).join(' ') + '…'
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
    output_config: { effort: 'low' },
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
