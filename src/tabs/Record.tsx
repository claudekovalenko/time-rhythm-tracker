import { useCallback, useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, entriesInRange, lastEntryEnd, listCategories } from '../lib/db'
import { commitDayRecap, logUtterance } from '../lib/logger'
import { analyzeDayRecap } from '../lib/ai'
import { VoiceCapture, audioRecordingAvailable, speechRecognitionAvailable } from '../lib/speech'
import type { Category, Entry, Settings } from '../lib/types'
import { MIN, dayEnd, dayStart, fmtAgo, fmtDuration } from '../lib/time'
import EntryRow from '../components/EntryRow'
import EditSheet from '../components/EditSheet'
import RecapSheet from '../components/RecapSheet'

type Phase = 'idle' | 'recording' | 'working'

export default function RecordTab({
  settings,
  categories,
  notify,
  onGoToDay,
  onGoToSettings,
}: {
  settings: Settings
  categories: Category[]
  notify: (m: string) => void
  onGoToDay: () => void
  onGoToSettings: () => void
}) {
  const [phase, setPhase] = useState<Phase>('idle')
  const [finalText, setFinalText] = useState('')
  const [interim, setInterim] = useState('')
  const [level, setLevel] = useState(0)
  const [elapsed, setElapsed] = useState(0)
  const [warning, setWarning] = useState<string | null>(null)
  const [typing, setTyping] = useState(false)
  const [draft, setDraft] = useState('')
  const [justLogged, setJustLogged] = useState<Entry[] | null>(null)
  const [editing, setEditing] = useState<Entry | null>(null)
  const [mode, setMode] = useState<'now' | 'day'>('now')
  const [recap, setRecap] = useState<{ proposed: Entry[]; existingCount: number } | null>(null)

  const captureRef = useRef<VoiceCapture | null>(null)
  const startedRef = useRef(0)

  const recent = useLiveQuery(() => db.entries.orderBy('endedAt').reverse().limit(6).toArray(), [], [])
  const lastEnd = useLiveQuery(() => lastEntryEnd(), [], null)

  const canRecord = speechRecognitionAvailable() || audioRecordingAvailable()

  useEffect(() => {
    if (phase !== 'recording') return
    const id = setInterval(() => setElapsed(Date.now() - startedRef.current), 250)
    return () => clearInterval(id)
  }, [phase])

  // A capture in flight must not survive the component going away.
  useEffect(() => () => captureRef.current?.cancel(), [])

  const submit = useCallback(
    async (text: string, source: Entry['source'], capturedAt: number, audio?: Blob) => {
      setPhase('working')
      try {
        const outcome = await logUtterance(text, { source, capturedAt, audio })
        setJustLogged(outcome.entries)
        setFinalText('')
        setInterim('')
        setDraft('')
        setTyping(false)
        if (outcome.note) notify(outcome.note)
        else if (outcome.warning) notify(outcome.warning)
        else {
          const n = outcome.entries.length
          notify(n === 1 ? 'Logged 1 entry.' : `Logged ${n} entries.`)
        }
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Could not log that.')
      } finally {
        setPhase('idle')
        setElapsed(0)
        setLevel(0)
      }
    },
    [notify],
  )

  /** Whole-day mode: reconstruct the day, then review before writing. */
  const runRecap = useCallback(
    async (text: string) => {
      setPhase('working')
      try {
        const cats = await listCategories()
        const anchor = Date.now()
        const existing = await entriesInRange(dayStart(anchor, settings.dayStartHour), dayEnd(anchor, settings.dayStartHour))
        const proposed = await analyzeDayRecap(text, { categories: cats, settings, dayAnchor: anchor, existing })
        setRecap({ proposed, existingCount: existing.length })
        setFinalText('')
        setInterim('')
        setDraft('')
        setTyping(false)
      } catch (err) {
        // The recap has no keyword fallback — reconstructing hours of a day
        // from vague narration is not something regexes can fake, so say so
        // rather than writing something wrong.
        notify(err instanceof Error ? err.message : 'Could not read that recap.')
      } finally {
        setPhase('idle')
        setElapsed(0)
        setLevel(0)
      }
    },
    [notify, settings],
  )

  const startRecording = useCallback(async () => {
    setWarning(null)
    setFinalText('')
    setInterim('')
    setJustLogged(null)
    startedRef.current = Date.now()

    const capture = new VoiceCapture({
      onTranscript: (final, inter) => {
        setFinalText(final)
        setInterim(inter)
      },
      onWarning: setWarning,
      onLevel: setLevel,
    })
    captureRef.current = capture
    setPhase('recording')
    await capture.start()
  }, [])

  const stopRecording = useCallback(async () => {
    const capture = captureRef.current
    captureRef.current = null
    if (!capture) return
    const capturedAt = Date.now()
    const result = await capture.stop()

    if (!result.text) {
      setPhase('idle')
      setLevel(0)
      setElapsed(0)
      // Nothing was transcribed — keep the audio and let them type rather than
      // silently discarding what they just said.
      setWarning(
        result.audio
          ? 'Nothing was transcribed. Type what you did below — the audio was captured but this browser did not turn it into text.'
          : 'Nothing was transcribed.',
      )
      setTyping(true)
      return
    }
    if (mode === 'day') await runRecap(result.text)
    else await submit(result.text, 'voice', capturedAt, result.audio)
  }, [submit, runRecap, mode])

  const toggle = useCallback(() => {
    if (phase === 'idle') void startRecording()
    else if (phase === 'recording') void stopRecording()
  }, [phase, startRecording, stopRecording])

  const undo = useCallback(async () => {
    if (!justLogged) return
    await db.entries.bulkDelete(justLogged.map((e) => e.id))
    setJustLogged(null)
    notify('Removed.')
  }, [justLogged, notify])

  const gapMs = lastEnd ? Date.now() - lastEnd : null
  const showGap = gapMs !== null && gapMs > settings.gapNudgeMinutes * MIN && phase === 'idle'

  return (
    <>
      <div className="record">
        {settings.aiMode === 'off' && (
          <button type="button" className="setup-banner" onClick={onGoToSettings}>
            <span className="setup-banner__title">AI categorization is off</span>
            <span className="setup-banner__body">
              Entries are being logged with a crude keyword guess. Add an API key to get real
              categorization, side-quest detection, and one recording split into several entries.
            </span>
            <span className="setup-banner__cta">Set it up →</span>
          </button>
        )}

        {showGap && (
          <div className="gap-banner">
            <span aria-hidden="true">◔</span>
            <span>
              <strong>{fmtDuration(gapMs!)}</strong> untracked — last entry ended {fmtAgo(gapMs!)}.
            </span>
          </div>
        )}

        {phase === 'idle' && settings.aiMode !== 'off' && (
          <div className="mode-switch" role="group" aria-label="What are you logging?">
            <button
              type="button"
              className="mode-switch__btn"
              aria-pressed={mode === 'now'}
              onClick={() => setMode('now')}
            >
              Just now
            </button>
            <button
              type="button"
              className="mode-switch__btn"
              aria-pressed={mode === 'day'}
              onClick={() => setMode('day')}
            >
              Whole day
            </button>
          </div>
        )}

        <button
          type="button"
          className="record__button"
          data-state={phase}
          onClick={toggle}
          disabled={phase === 'working' || !canRecord}
          aria-pressed={phase === 'recording'}
          aria-label={phase === 'recording' ? 'Stop recording and log' : 'Start recording'}
        >
          {phase === 'recording' && (
            <span className="record__ring" style={{ transform: `scale(${1 + level * 0.18})`, opacity: 0.35 + level * 0.5 }} />
          )}
          <span className="record__glyph" aria-hidden="true">
            {phase === 'recording' ? '■' : phase === 'working' ? '◌' : '⏺'}
          </span>
          {phase === 'recording' ? (
            <span className="record__timer">{formatElapsed(elapsed)}</span>
          ) : phase === 'working' ? (
            'Logging…'
          ) : (
            'Record'
          )}
        </button>

        <p className="card__sub" style={{ margin: 0, textAlign: 'center' }}>
          {phase === 'recording'
            ? mode === 'day'
              ? 'Take your time — walk through the whole day. Tap again when you are done.'
              : 'Tap again when you are done.'
            : mode === 'day'
              ? 'Talk through how the day has gone so far — start to now, in any order, however long it takes.'
              : 'Say what you just did — "spent the last hour debugging checkout, then got pulled into a support thread."'}
        </p>

        {(phase === 'recording' || finalText || interim) && (
          <div className={`record__transcript${finalText || interim ? '' : ' record__transcript--empty'}`} aria-live="polite">
            {finalText || interim ? (
              <>
                {finalText}
                {interim && <span className="record__interim">{finalText ? ' ' : ''}{interim}</span>}
              </>
            ) : (
              'Listening…'
            )}
          </div>
        )}

        {warning && <div className="note note--warn">{warning}</div>}

        {!canRecord && (
          <div className="note note--warn">
            This browser cannot record audio. Typing still works — everything else in the app behaves the same.
          </div>
        )}

        {phase === 'idle' && (
          <div style={{ width: '100%' }}>
            {typing ? (
              <>
                <label className="field">
                  <span className="field__label">What did you do?</span>
                  <textarea
                    className="textarea"
                    value={draft}
                    autoFocus
                    placeholder={
                      mode === 'day'
                        ? 'Started around 8 with email, standup at 9:30, then the migration until lunch. Got pulled into an incident about 2 that ate most of the afternoon…'
                        : 'Past 45 minutes: reviewed the migration PR, then got sidetracked fixing the flaky test.'
                    }
                    onChange={(e) => setDraft(e.target.value)}
                  />
                </label>
                <div className="row">
                  <button
                    className="btn btn--primary"
                    disabled={!draft.trim()}
                    onClick={() => (mode === 'day' ? void runRecap(draft) : void submit(draft, 'text', Date.now()))}
                  >
                    {mode === 'day' ? 'Read the day' : 'Log it'}
                  </button>
                  <button className="btn btn--ghost" onClick={() => { setTyping(false); setDraft('') }}>
                    Cancel
                  </button>
                </div>
              </>
            ) : (
              <button className="btn btn--ghost btn--block" onClick={() => setTyping(true)}>
                {mode === 'day' ? 'Type the day instead' : 'Type it instead'}
              </button>
            )}
          </div>
        )}

        {justLogged && justLogged.length > 0 && (
          <div className="card" style={{ width: '100%' }}>
            <div className="row row--between">
              <h2 className="card__title" style={{ marginBottom: 0 }}>
                Just logged
              </h2>
              <button className="btn btn--sm btn--ghost" onClick={() => void undo()}>
                Undo
              </button>
            </div>
            <div style={{ marginTop: 8 }}>
              {justLogged.map((e) => (
                <EntryRow key={e.id} entry={e} categories={categories} onEdit={setEditing} />
              ))}
            </div>
          </div>
        )}

        <div className="card" style={{ width: '100%' }}>
          <div className="row row--between">
            <h2 className="card__title" style={{ marginBottom: 0 }}>
              Recent
            </h2>
            <button className="btn btn--sm btn--ghost" onClick={onGoToDay}>
              See the day
            </button>
          </div>
          <div style={{ marginTop: 6 }}>
            {recent.length === 0 ? (
              <p className="empty">Nothing logged yet. Hit record and say what you have been doing.</p>
            ) : (
              recent.map((e) => <EntryRow key={e.id} entry={e} categories={categories} onEdit={setEditing} />)
            )}
          </div>
        </div>
      </div>

      {recap && (
        <RecapSheet
          proposed={recap.proposed}
          existingCount={recap.existingCount}
          categories={categories}
          onCancel={() => setRecap(null)}
          onCommit={(commitMode) => {
            void (async () => {
              const res = await commitDayRecap(recap.proposed, commitMode, Date.now(), settings.dayStartHour)
              setRecap(null)
              const kept = res.keptEdited ? `, kept ${res.keptEdited} you had edited` : ''
              notify(
                res.removed
                  ? `Saved ${res.added}, replaced ${res.removed}${kept}.`
                  : `Saved ${res.added} ${res.added === 1 ? 'entry' : 'entries'}${kept}.`,
              )
            })()
          }}
        />
      )}

      {editing && (
        <EditSheet
          entry={editing}
          categories={categories}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            notify('Updated.')
          }}
        />
      )}
    </>
  )
}

function formatElapsed(ms: number): string {
  const total = Math.floor(ms / 1000)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}
