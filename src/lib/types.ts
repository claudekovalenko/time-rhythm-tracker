/** A single logged block of time. */
export interface Entry {
  id: string
  /** Epoch ms when this block of time started. */
  startedAt: number
  /** Epoch ms when it ended. */
  endedAt: number
  /** Short title, e.g. "Reviewed PRs for billing service". */
  summary: string
  /** Longer detail, when the utterance had more in it than the title holds. */
  detail?: string
  /** Category id from the active taxonomy. */
  category: string
  /** A detour from what you meant to be doing. */
  isSideQuest: boolean
  /** Why the AI (or you) called it a side quest. */
  sideQuestReason?: string
  tags: string[]
  /** The raw thing you said or typed, kept verbatim so nothing is lost. */
  rawText: string
  /** Which capture produced this entry. */
  source: 'voice' | 'text' | 'manual'
  /** Id of the capture batch — one utterance can split into several entries. */
  captureId?: string
  /** Set when a human edited the AI's guess, so we stop overwriting it. */
  editedByUser: boolean
  createdAt: number
  updatedAt: number
}

/** An utterance awaiting (or having finished) its AI pass. */
export interface Capture {
  id: string
  text: string
  /** Epoch ms the recording finished — the anchor for "45 minutes ago". */
  capturedAt: number
  status: 'pending' | 'processing' | 'done' | 'failed' | 'offline'
  error?: string
  /** How many entries this capture produced. */
  entryCount: number
  /** Audio kept only until the AI pass succeeds, then dropped. */
  audio?: Blob
  attempts: number
  createdAt: number
}

export interface Category {
  id: string
  label: string
  /** Index into the chart palette. */
  colorIndex: number
  /** Broad bucket used for the "where did the day go" rollup. */
  bucket: 'focus' | 'collaborate' | 'overhead' | 'restore' | 'personal'
  /** Hints given to the AI so it classifies the way you actually work. */
  hint?: string
  archived?: boolean
}

export interface Settings {
  id: 'settings'
  /** 'proxy' keeps the key server-side; 'anthropic' calls the API directly with your key. */
  aiMode: 'off' | 'anthropic' | 'proxy'
  anthropicKey?: string
  proxyUrl?: string
  /** Optional shared secret the proxy requires, sent as a bearer token. */
  proxySecret?: string
  model: string
  /** Transcription route for recorded audio when live speech recognition is unavailable. */
  transcribeMode: 'speech-api' | 'proxy' | 'off'
  /** Hour the day rolls over, for night owls. 0-23. */
  dayStartHour: number
  /** Minutes of untracked time before the home screen nudges you. */
  gapNudgeMinutes: number
  /** Free-text context about your work, fed to the AI for better categories. */
  contextNote?: string
  /** Auto-fill from the end of the last entry when you do not state a start. */
  autoFillGaps: boolean
}

/** What the AI returns for one segment of an utterance. */
export interface AiSegment {
  summary: string
  detail?: string
  category: string
  isSideQuest: boolean
  sideQuestReason?: string
  tags: string[]
  durationMin: number
  /** Minutes before the capture time that this segment started. */
  startOffsetMinAgo: number
}

export interface AiResult {
  segments: AiSegment[]
  /** Set when the model could not make sense of the utterance. */
  note?: string
}
