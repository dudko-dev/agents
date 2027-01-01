import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

// useLayoutEffect warns during SSR; nothing is drawn or measured there.
export const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

export const cx = (...names: (string | false | undefined)[]): string =>
  names.filter(Boolean).join(' ')

/** A way to talk the person chooses from: the host's words (provider names, prices). */
export interface VoiceWay {
  id: string
  title: string
  price?: string
  note?: string
}

/**
 * The way to the microphone where the page itself cannot ask for it (a browser extension's side
 * panel cannot show the permission prompt): both voice modes offer it, and only when access to the
 * microphone was refused.
 */
export interface VoiceMicrophoneHelp {
  /** The button's words. */
  action: string
  /** Open the place where the browser asks. Called in the person's click. */
  onAction: () => void
  /** Said with the button, in place of the labels' `micDenied`. */
  text?: string
}

/** When a conversation ends by itself, as the dialog says it. */
export interface VoiceLimits {
  silenceMinutes?: number
  maxMinutes?: number
  /** The person can change them in the host's settings. */
  inSettings?: boolean
}

export interface VoiceStartChoice {
  /** The `id` of the way chosen, when the host offers ways. */
  way: string | undefined
  /** Turn autopilot on for this conversation: the person was warned and did not refuse it. */
  autopilot: boolean
}

/**
 * The microphone's level (0 to 1) as it changes, past React: a host that has it many times a
 * second passes this instead of putting each value in the state.
 */
export type VoiceLevels = (listener: (level: number) => void) => () => void

const clamped = (level: number): string =>
  String(Math.round(Math.min(1, Math.max(0, level || 0)) * 100) / 100)

/** Keep `--awr-voice-level` of `ref` at the level: the stylesheet moves the bars by it. */
export const useVoiceLevel = (
  ref: RefObject<HTMLElement | null>,
  level: number,
  levels: VoiceLevels | undefined,
) => {
  const first = useRef(level)
  first.current = level
  const show = (l: number) => ref.current?.style.setProperty('--awr-voice-level', clamped(l))
  useIsoLayoutEffect(() => {
    if (!levels) show(level)
  }, [ref, level, levels])
  useEffect(() => {
    if (!levels) return
    // Until the first value of `levels`, what the state said.
    show(first.current)
    return levels(show)
  }, [ref, levels])
}
