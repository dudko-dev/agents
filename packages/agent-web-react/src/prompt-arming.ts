/**
 * Input protection for the buttons that SAY YES to an MCP App (its tool call's "Allow once" /
 * "Always allow", a link's "Open", a file's "Save", sampling's "Allow"): the way a browser's own
 * permission prompts guard theirs. A prompt an app causes appears when the APP chooses - while
 * the person types, holds a key or double-clicks something in the app - and where its layout
 * puts it, so an input aimed at something else must not land on "yes".
 *
 * A button is ARMED only once it has been on screen, in one place, for `PROMPT_ARM_MS`; it is
 * disarmed again the moment it moves, is covered, leaves the screen or the page is hidden. A
 * click counts only when it is armed now AND began while it was armed: its pointerdown (a
 * pointer's click) or its Enter / Space keydown (a key's) came after the arming. A key repeat
 * never counts, and a keydown that does not count is swallowed. A click with no key and no
 * pointer behind it (assistive technology activating the button) counts when it is armed.
 *
 * Pure: the clock and the button's place are passed in (`ArmedButton` reads them from the DOM).
 */

/** How long a button must have been shown, still, before it takes a click. */
export const PROMPT_ARM_MS = 500

export interface PromptArming {
  /** Armed now. */
  readonly armed: boolean
  /**
   * One look at the button: where it is on screen (any string that changes when it moves), or
   * `undefined` when it is not shown (off screen, covered, the page hidden). Returns `armed`.
   */
  sample: (where: string | undefined, now: number) => boolean
  /** A pointer went down on the button. */
  pointerDown: (at: number) => void
  /** A key went down on the button. False: swallow it (`preventDefault`) - it must not act. */
  keyDown: (key: { key: string; repeat: boolean }, at: number) => boolean
  /** A click reached the button (`detail` > 0 for a pointer's). True: it may act. */
  click: (detail: number, now: number) => boolean
}

const ACTIVATING_KEYS = new Set(['Enter', ' ', 'Spacebar'])

export const createPromptArming = (delayMs: number = PROMPT_ARM_MS): PromptArming => {
  const delay = Number.isFinite(delayMs) && delayMs >= 0 ? delayMs : PROMPT_ARM_MS
  let where: string | undefined
  // When it came to where it is; when it was armed (Infinity: it is not).
  let since = 0
  let armedAt = Number.POSITIVE_INFINITY
  // The press behind the next click: a pointer's, a key's.
  let downAt = Number.NEGATIVE_INFINITY
  let key: 'none' | 'counts' | 'blocked' = 'none'
  let keyAt = Number.NEGATIVE_INFINITY
  return {
    get armed() {
      return armedAt !== Number.POSITIVE_INFINITY
    },
    sample(next, now) {
      if (next === undefined || next !== where) {
        where = next
        since = now
        armedAt = Number.POSITIVE_INFINITY
        return false
      }
      if (armedAt === Number.POSITIVE_INFINITY && now - since >= delay) armedAt = now
      return armedAt !== Number.POSITIVE_INFINITY
    },
    pointerDown(at) {
      downAt = at
    },
    keyDown(k, at) {
      if (!ACTIVATING_KEYS.has(k.key)) return true
      if (k.repeat || at < armedAt) {
        key = 'blocked'
        keyAt = at
        return false
      }
      key = 'counts'
      keyAt = at
      return true
    },
    click(detail, now) {
      const armedNow = armedAt <= now
      const ok =
        detail > 0
          ? armedNow && downAt >= armedAt
          : armedNow && (key === 'none' || (key === 'counts' && keyAt >= armedAt))
      downAt = Number.NEGATIVE_INFINITY
      key = 'none'
      return ok
    },
  }
}
