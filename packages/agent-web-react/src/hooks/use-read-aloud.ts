import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReadAloudState, SpeakText, SpeechPlayback } from '@dudko.dev/agent-web-ui'
import { languageOfText } from '@dudko.dev/agent-web-ui'

export interface UseReadAloudReturn {
  /** The id of what is being read (a message's), or undefined. */
  current: string | undefined
  /** Where that reading is. */
  state: ReadAloudState | undefined
  /**
   * The id whose last reading failed (until another starts), with the host's words for it - none
   * when the engine itself failed (`SpeechOutputError`: say your own label).
   */
  failed: { id: string; message?: string } | undefined
  /** Read `text` as `id`: whatever else was being read stops first - one at a time. */
  /** `lang`: the language the text was written in, where known (`ChatMessage.lang`). */
  start: (id: string, text: string, lang?: string) => void
  pause: () => void
  resume: () => void
  stop: () => void
}

/** The browser's languages, in the person's order (none outside a browser). */
const browserLanguages = (): readonly string[] =>
  typeof navigator !== 'undefined' && Array.isArray(navigator.languages) ? navigator.languages : []

/**
 * One reading at a time over a list (the chat's answers): `start` stops the one before, `stop`
 * ends it, unmounting ends it. The engine is any `SpeakText` - the browser's voices
 * (`createBrowserSpeaker`) or a provider's (`createAudioSpeaker`).
 */
export const useReadAloud = (speak: SpeakText | undefined, lang?: string): UseReadAloudReturn => {
  const [current, setCurrent] = useState<string | undefined>()
  const [state, setState] = useState<ReadAloudState | undefined>()
  const [failed, setFailed] = useState<{ id: string; message?: string } | undefined>()
  const playback = useRef<{ id: string; handle: SpeechPlayback } | undefined>(undefined)
  const langRef = useRef(lang)
  langRef.current = lang

  const stop = useCallback(() => {
    const now = playback.current
    playback.current = undefined
    now?.handle.stop()
    setCurrent(undefined)
    setState(undefined)
  }, [])

  const start = useCallback(
    (id: string, text: string, written?: string) => {
      if (!speak) return
      stop()
      setFailed(undefined)
      setCurrent(id)
      setState('loading')
      const mine = { id, handle: undefined as unknown as SpeechPlayback }
      playback.current = mine
      let handle: SpeechPlayback
      try {
        handle = speak(text, {
          // The TEXT's language: a Russian answer in an English interface is read in Russian. The
          // one it was written in comes first, among those of its script.
          lang: languageOfText(text, [written, langRef.current, ...browserLanguages()]),
          onState: (s) => {
            if (playback.current === mine) setState(s)
          },
        })
      } catch (err) {
        // An engine that cannot even start (no speechSynthesis, a refused voice).
        playback.current = undefined
        setCurrent(undefined)
        setState(undefined)
        const own = err instanceof Error && err.name !== 'SpeechOutputError'
        setFailed({ id, ...(own && err.message ? { message: err.message } : {}) })
        return
      }
      mine.handle = handle
      handle.done.then(
        () => {
          if (playback.current !== mine) return
          playback.current = undefined
          setCurrent(undefined)
          setState(undefined)
        },
        (err: unknown) => {
          if (playback.current !== mine) return
          playback.current = undefined
          setCurrent(undefined)
          setState(undefined)
          const own = err instanceof Error && err.name !== 'SpeechOutputError'
          setFailed({ id, ...(own && err.message ? { message: err.message } : {}) })
        },
      )
    },
    [speak, stop],
  )

  // A new engine (another voice chosen) or leaving: what is being read stops.
  useEffect(() => stop, [speak, stop])

  return {
    current,
    state,
    failed,
    start,
    pause: () => playback.current?.handle.pause(),
    resume: () => playback.current?.handle.resume(),
    stop,
  }
}
