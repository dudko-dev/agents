import {
  micProblemOf,
  startRecording,
  type RecordedAudio,
  type Recording,
  type RecordingDeps,
} from './record.js'

/** The slice of the Web Speech API recognizer `useSpeechToText` (and any other front end) drives. */
export interface SpeechRecognizerLike {
  lang: string
  continuous: boolean
  interimResults: boolean
  start(): void
  stop(): void
  abort?(): void
  onresult: ((ev: SpeechResultEventLike) => void) | null
  /**
   * `error` is the Web Speech API's code (`not-allowed`, `audio-capture`, `network`, ...) or a
   * recognizer's own; `message`, when given, is what to say - in the host's words.
   */
  onerror: ((ev: { error?: string; message?: string }) => void) | null
  onend: (() => void) | null
}

interface SpeechResultEventLike {
  resultIndex: number
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>
}

/** Turn a recording into text: the host's call to a speech-to-text model. */
export type TranscribeAudio = (
  audio: RecordedAudio,
  context: {
    /** The recognizer's language (BCP-47), a hint for the model. */
    lang: string
    /** Aborted when the person cancels (or the composer goes away). */
    signal: AbortSignal
  },
) => Promise<string>

export interface RecordingRecognizerOptions extends RecordingDeps {
  /** The speech-to-text call - a provider's transcription model, an on-device engine. */
  transcribe: TranscribeAudio
  /** The longest dictation (default: the recorder's five minutes). */
  maxMs?: number
}

/**
 * A recognizer for `useSpeechToText` / the composer's mic (`speech.createRecognizer`) that
 * RECORDS and then hands the audio to `transcribe`: tap to start (the microphone is asked for
 * then), tap again to stop - the words arrive once, as one final result, after the model has
 * answered (`useSpeechToText().finishing` meanwhile). The microphone is let go as soon as the
 * recording stops; the audio is given to `transcribe` and kept nowhere.
 *
 * Errors come as the Web Speech API's codes where there is one (`not-allowed`, `audio-capture`),
 * the recorder's otherwise (`busy`, `unsupported`), and `transcription` with the thrown error's
 * `message` - say it in the host's words: the composer shows the message as given.
 */
export const createRecordingRecognizer =
  (options: RecordingRecognizerOptions): (() => SpeechRecognizerLike) =>
  () => {
    let recording: Recording | undefined
    let starting: Promise<void> | undefined
    let stopAsked = false
    let aborted = false
    let ended = false
    const controller = new AbortController()
    const rec: SpeechRecognizerLike = {
      lang: '',
      continuous: true,
      interimResults: false,
      onresult: null,
      onerror: null,
      onend: null,
      start() {
        if (starting) return
        starting = (async () => {
          try {
            recording = await startRecording({
              ...options,
              maxMs: options.maxMs,
              onLimit: () => rec.stop(),
            })
          } catch (err) {
            if (!aborted) rec.onerror?.({ error: micProblemOf(err) })
            return finish()
          }
          // Stopped (or aborted) while the permission was being asked: nothing is kept.
          if (aborted) {
            recording.cancel()
            return finish()
          }
          if (stopAsked) void transcribeNow()
        })()
      },
      stop() {
        if (stopAsked || ended) return
        stopAsked = true
        if (recording) void transcribeNow()
      },
      abort() {
        if (ended) return
        aborted = true
        controller.abort()
        recording?.cancel()
        if (!starting || recording) finish()
      },
    }
    const finish = () => {
      if (ended) return
      ended = true
      rec.onend?.()
    }
    let transcribing = false
    const transcribeNow = async () => {
      if (transcribing || !recording) return
      transcribing = true
      let audio: RecordedAudio
      try {
        audio = await recording.stop()
      } catch (err) {
        if (!aborted) rec.onerror?.({ error: micProblemOf(err) })
        return finish()
      }
      if (aborted) return finish()
      if (audio.blob.size === 0) return finish()
      try {
        const text = (
          await options.transcribe(audio, { lang: rec.lang, signal: controller.signal })
        )
          .replace(/\s+/g, ' ')
          .trim()
        if (!aborted && text)
          rec.onresult?.({
            resultIndex: 0,
            results: [{ isFinal: true, 0: { transcript: text } }],
          })
      } catch (err) {
        if (!aborted)
          rec.onerror?.({
            error: 'transcription',
            message: err instanceof Error ? err.message : String(err),
          })
      }
      finish()
    }
    return rec
  }
