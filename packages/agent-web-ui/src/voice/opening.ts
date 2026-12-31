/**
 * The beginning of the assistant's sound. The browser's echo canceller needs a moment to learn the
 * loudspeaker, so the first words come back through the microphone and would be taken for the
 * person speaking over them. And a phone's network brings the pieces of a streamed voice unevenly:
 * the first ones, and those after the sound ran out, are given out a little later.
 */

/** How much of the first sound the assistant makes in a conversation cannot be spoken over. */
export const OPENING_GUARD_MS = 2500

export interface OpeningGuard {
  /**
   * `ms` of the microphone's sound were heard, while the assistant was (`sounding`) heard too.
   * True: they are not to be taken for the person.
   */
  covers(ms: number, sounding: boolean): boolean
  /** How much of it is left. */
  readonly left: number
}

export const createOpeningGuard = (ms = OPENING_GUARD_MS): OpeningGuard => {
  let left = ms
  return {
    covers(piece, sounding) {
      if (!sounding || left <= 0) return false
      left -= piece
      return true
    },
    get left() {
      return Math.max(0, left)
    },
  }
}

/** Sound starts this much after it is given, so that the next piece arrives in time. */
export const LEAD_S = 0.2
/** And at most this much, while the sound keeps running out. */
export const MAX_LEAD_S = 0.4
/** A piece that comes this long after the sound ran out begins something new. */
const DRY_S = 2

/**
 * When a piece of a streamed sound starts, in seconds of the output's clock: right after the one
 * before it (`next`), or, with nothing left to play, a moment after `now`.
 */
export const createLead = () => {
  let lead = LEAD_S
  return (next: number, now: number): number => {
    if (next >= now) return next
    // Ran out in the middle of an answer: it is given more time.
    lead = next && now - next < DRY_S ? Math.min(MAX_LEAD_S, lead + 0.1) : LEAD_S
    return now + lead
  }
}
