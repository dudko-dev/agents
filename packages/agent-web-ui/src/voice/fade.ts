/** The voice the person spoke over dies away instead of stopping mid-syllable. */

/** How long that takes, in ms (`fadeOutMs`; 0 stops at once). */
export const VOICE_FADE_OUT_MS = 150

const STEP_MS = 15

/** Whether the volume can be written: iOS keeps an element's at 1 whatever is written. */
export const settable = (audio: { volume?: number }): boolean => {
  const from = audio.volume
  if (from === undefined) return false
  const other = from > 0 ? from / 2 : 0.5
  audio.volume = other
  const changed = audio.volume !== from
  audio.volume = from
  return changed
}

/**
 * Move `audio`'s volume to `to` over `ms`, then call `done`. Gives what stops it where it is;
 * undefined, with nothing done, where the volume cannot be set.
 */
export const rampTo = (
  audio: { volume?: number },
  to: number,
  ms: number,
  setTimer: (run: () => void, ms: number) => () => void,
  done: () => void,
): (() => void) | undefined => {
  if (!settable(audio)) return undefined
  const from = audio.volume!
  const steps = ms > 0 && Number.isFinite(ms) ? Math.max(1, Math.round(ms / STEP_MS)) : 0
  let step = 0
  let cancel: (() => void) | undefined
  const next = () => {
    if (step >= steps) {
      audio.volume = to
      return done()
    }
    cancel = setTimer(() => {
      step++
      if (step < steps) audio.volume = from + (to - from) * (step / steps)
      next()
    }, ms / steps)
  }
  next()
  return () => cancel?.()
}

/**
 * Turn `audio` down to nothing over `ms`, then call `done` and give it its volume back. Gives what
 * ends it at once; undefined, with nothing done, where there is nothing to turn down with (iOS
 * keeps an element's volume at 1 whatever is written).
 */
export const rampDown = (
  audio: { volume?: number },
  ms: number,
  setTimer: (run: () => void, ms: number) => () => void,
  done: () => void,
): (() => void) | undefined => {
  const from = audio.volume
  if (!(ms > 0) || !Number.isFinite(ms) || from === undefined || !(from > 0)) return undefined
  if (!settable(audio)) return undefined
  const steps = Math.max(1, Math.round(ms / STEP_MS))
  let step = 0
  let over = false
  let cancel: (() => void) | undefined
  const end = () => {
    if (over) return
    over = true
    cancel?.()
    done()
    audio.volume = from
  }
  const next = () => {
    cancel = setTimer(() => {
      if (++step >= steps) return end()
      audio.volume = from * (1 - step / steps)
      next()
    }, ms / steps)
  }
  next()
  return end
}
