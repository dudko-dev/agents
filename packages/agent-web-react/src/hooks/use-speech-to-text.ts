import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

/** The slice of the Web Speech API recognizer this hook drives. */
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

export interface UseSpeechToTextOptions {
  /** BCP-47 language (default: the page's `navigator.language`). */
  lang?: string
  /** Keep listening across pauses until stopped (default true). */
  continuous?: boolean
  /**
   * Build your own recognizer instead of the browser's `SpeechRecognition` - a fully local
   * Whisper / WebGPU one, or a model of your provider through `createRecordingRecognizer`
   * (records, then transcribes).
   */
  createRecognizer?: () => SpeechRecognizerLike
  /** Final text chunks, as they are recognized. */
  onFinal?: (text: string) => void
}

export interface UseSpeechToTextReturn {
  /** The browser (or your `createRecognizer`) can do speech-to-text. */
  supported: boolean
  listening: boolean
  /**
   * Stopped, and the last words are still coming: a recording recognizer is waiting for its
   * model (show "Transcribing…"); the browser's is finishing what it heard.
   */
  finishing: boolean
  /** Words heard but not final yet (for a live preview). */
  interim: string
  /** The last error's code (`not-allowed`: the microphone was refused). */
  error?: string
  /** What the recognizer said of it, when it said something (already in the host's words). */
  errorMessage?: string
  start: () => void
  stop: () => void
  toggle: () => void
}

const browserRecognizer = (): (() => SpeechRecognizerLike) | undefined => {
  const g = globalThis as unknown as {
    SpeechRecognition?: new () => SpeechRecognizerLike
    webkitSpeechRecognition?: new () => SpeechRecognizerLike
  }
  const Ctor = g.SpeechRecognition ?? g.webkitSpeechRecognition
  return Ctor ? () => new Ctor() : undefined
}

/**
 * Speech-to-text in the browser via the Web Speech API (`SpeechRecognition`,
 * prefixed in Chrome/Safari). Note that Chrome sends the audio to its own
 * recognition service; pass `createRecognizer` for an on-device engine.
 */
export const useSpeechToText = (options: UseSpeechToTextOptions = {}): UseSpeechToTextReturn => {
  const optionsRef = useRef(options)
  optionsRef.current = options
  // One factory while the host's stays the same (pass a stable `createRecognizer`: a new one
  // ends the dictation under way).
  const own = options.createRecognizer
  const factory = useMemo(() => own ?? browserRecognizer(), [own])
  const [listening, setListening] = useState(false)
  const [interim, setInterim] = useState('')
  const [error, setError] = useState<string | undefined>()
  const [errorMessage, setErrorMessage] = useState<string | undefined>()
  const [finishing, setFinishing] = useState(false)
  const recRef = useRef<SpeechRecognizerLike | undefined>(undefined)

  const stop = useCallback(() => {
    if (!recRef.current) return
    setFinishing(true)
    recRef.current.stop()
  }, [])

  const start = useCallback(() => {
    if (!factory || recRef.current) return
    const rec = factory()
    rec.lang =
      optionsRef.current.lang ??
      (typeof navigator !== 'undefined' ? navigator.language : undefined) ??
      'en-US'
    rec.continuous = optionsRef.current.continuous !== false
    rec.interimResults = true
    rec.onresult = (ev) => {
      let pending = ''
      for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
        const r = ev.results[i]
        if (r.isFinal) optionsRef.current.onFinal?.(r[0].transcript.trim())
        else pending += r[0].transcript
      }
      setInterim(pending)
    }
    rec.onerror = (ev) => {
      // "no-speech" / "aborted" are routine; anything else is worth showing.
      if (ev.error && ev.error !== 'no-speech' && ev.error !== 'aborted') {
        setError(ev.error)
        setErrorMessage(ev.message)
      }
    }
    rec.onend = () => {
      if (recRef.current !== rec) return
      recRef.current = undefined
      setListening(false)
      setFinishing(false)
      setInterim('')
    }
    recRef.current = rec
    setError(undefined)
    setErrorMessage(undefined)
    setFinishing(false)
    try {
      rec.start()
      setListening(true)
    } catch (err) {
      recRef.current = undefined
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [factory])

  // Leaving (or another engine): the recognizer is aborted - a recording one lets the
  // microphone go and drops its audio.
  useEffect(
    () => () => {
      const rec = recRef.current
      recRef.current = undefined
      rec?.abort?.()
    },
    [factory],
  )

  return {
    supported: Boolean(factory),
    listening,
    finishing,
    interim,
    error,
    errorMessage,
    start,
    stop,
    toggle: () => (recRef.current ? stop() : start()),
  }
}
