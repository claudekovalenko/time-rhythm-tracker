/**
 * Voice capture. Two things run at once while you hold the button:
 *
 *  1. Web Speech API — live, on-device, free, gives text as you talk.
 *  2. MediaRecorder — keeps the audio, so a speech-API failure never means
 *     losing what you said. Discarded once the entry is safely logged.
 */

type SpeechRecognitionLike = {
  lang: string
  continuous: boolean
  interimResults: boolean
  maxAlternatives: number
  start(): void
  stop(): void
  abort(): void
  onresult: ((ev: any) => void) | null
  onerror: ((ev: any) => void) | null
  onend: (() => void) | null
}

function RecognitionCtor(): (new () => SpeechRecognitionLike) | null {
  const w = window as any
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

export function speechRecognitionAvailable(): boolean {
  return RecognitionCtor() !== null
}

export function audioRecordingAvailable(): boolean {
  return typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
}

export interface CaptureHandlers {
  /** Fires as words land, with everything heard so far plus the in-flight phrase. */
  onTranscript(finalText: string, interimText: string): void
  /** Non-fatal problems worth showing, e.g. the mic was blocked. */
  onWarning(message: string): void
  /** 0-1 input level, for the waveform on the record button. */
  onLevel(level: number): void
}

export interface CaptureResult {
  text: string
  audio?: Blob
  /** True when text came from live recognition rather than nothing at all. */
  hadRecognition: boolean
}

export class VoiceCapture {
  private recognition: SpeechRecognitionLike | null = null
  private recorder: MediaRecorder | null = null
  private stream: MediaStream | null = null
  private audioCtx: AudioContext | null = null
  private rafId: number | null = null
  private chunks: Blob[] = []
  private finalText = ''
  private hadRecognition = false
  private stopped = false

  constructor(private handlers: CaptureHandlers) {}

  async start(): Promise<void> {
    this.stopped = false
    this.finalText = ''
    this.chunks = []
    this.hadRecognition = false

    // Audio first: it is the safety net, so it must not depend on recognition.
    if (audioRecordingAvailable()) {
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        this.startRecorder(this.stream)
        this.startLevelMeter(this.stream)
      } catch (err) {
        this.handlers.onWarning(
          err instanceof DOMException && err.name === 'NotAllowedError'
            ? 'Microphone access was blocked. You can still type your log.'
            : 'Could not open the microphone.',
        )
      }
    }

    const Ctor = RecognitionCtor()
    if (!Ctor) {
      this.handlers.onWarning('Live transcription is not supported in this browser — audio is still being recorded.')
      return
    }

    const rec = new Ctor()
    rec.lang = navigator.language || 'en-US'
    rec.continuous = true
    rec.interimResults = true
    rec.maxAlternatives = 1

    rec.onresult = (ev: any) => {
      let interim = ''
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const result = ev.results[i]
        const transcript = result[0].transcript
        if (result.isFinal) {
          this.finalText += (this.finalText ? ' ' : '') + transcript.trim()
          this.hadRecognition = true
        } else {
          interim += transcript
        }
      }
      this.handlers.onTranscript(this.finalText, interim.trim())
    }

    rec.onerror = (ev: any) => {
      // 'no-speech' and 'aborted' are normal ends to a recording, not failures.
      if (ev.error === 'no-speech' || ev.error === 'aborted') return
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        this.handlers.onWarning('Microphone access was blocked for transcription.')
        return
      }
      this.handlers.onWarning(`Transcription hiccup (${ev.error}) — the audio is still being recorded.`)
    }

    // Chrome ends recognition on its own after a pause; restart until we stop.
    rec.onend = () => {
      if (!this.stopped) {
        try {
          rec.start()
        } catch {
          /* already restarting */
        }
      }
    }

    this.recognition = rec
    try {
      rec.start()
    } catch {
      this.handlers.onWarning('Could not start live transcription.')
    }
  }

  private startRecorder(stream: MediaStream) {
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(
      (t) => MediaRecorder.isTypeSupported?.(t),
    )
    const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined)
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) this.chunks.push(e.data)
    }
    recorder.start(1000)
    this.recorder = recorder
  }

  private startLevelMeter(stream: MediaStream) {
    try {
      const ctx = new AudioContext()
      const source = ctx.createMediaStreamSource(stream)
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 512
      source.connect(analyser)
      const buf = new Uint8Array(analyser.frequencyBinCount)
      const tick = () => {
        analyser.getByteTimeDomainData(buf)
        let peak = 0
        for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i] - 128))
        this.handlers.onLevel(Math.min(1, peak / 64))
        this.rafId = requestAnimationFrame(tick)
      }
      this.audioCtx = ctx
      this.rafId = requestAnimationFrame(tick)
    } catch {
      /* level meter is decoration; never block capture on it */
    }
  }

  async stop(): Promise<CaptureResult> {
    this.stopped = true

    if (this.rafId !== null) cancelAnimationFrame(this.rafId)
    this.rafId = null
    await this.audioCtx?.close().catch(() => undefined)
    this.audioCtx = null

    this.recognition?.stop()
    this.recognition = null

    const audio = await this.finishRecorder()
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null

    return { text: this.finalText.trim(), audio, hadRecognition: this.hadRecognition }
  }

  private finishRecorder(): Promise<Blob | undefined> {
    const recorder = this.recorder
    this.recorder = null
    if (!recorder || recorder.state === 'inactive') {
      return Promise.resolve(this.chunks.length ? new Blob(this.chunks) : undefined)
    }
    return new Promise((resolve) => {
      recorder.onstop = () => {
        resolve(this.chunks.length ? new Blob(this.chunks, { type: recorder.mimeType }) : undefined)
      }
      recorder.stop()
    })
  }

  /** Throws away the capture without producing a result. */
  cancel(): void {
    this.stopped = true
    if (this.rafId !== null) cancelAnimationFrame(this.rafId)
    this.rafId = null
    void this.audioCtx?.close().catch(() => undefined)
    this.recognition?.abort()
    if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop()
    this.stream?.getTracks().forEach((t) => t.stop())
    this.recognition = null
    this.recorder = null
    this.stream = null
    this.chunks = []
  }
}
