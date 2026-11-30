/**
 * The transcript's scroll position while content arrives - the rule, as a pure function (no DOM),
 * and the numbers it stands on. `useFollowScroll` (hooks/use-follow-scroll.ts) applies it.
 *
 * Two states. FOLLOWING: the view is at the end and stays there, whatever grows or shrinks.
 * READING: the person moved up, and the view is theirs - nothing that arrives moves what they
 * read; going back down to the end follows again.
 */

/** A scroller's measures (CSS pixels). */
export interface ScrollMeasure {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
}

/** How far from the end still counts as "back at the end" when moving down. */
export const FOLLOW_REJOIN_PX = 80
/**
 * How far above the end a move up must leave the view to count as the person's. Under it, a
 * move up is the browser's own: the bounce at the end of a touch scroll (the position comes
 * back from beyond the end), or a sub-pixel rounding. Small on purpose: a slow drag moves a
 * few pixels between two pieces of an answer, and must not be pulled back.
 */
export const FOLLOW_LEAVE_PX = 2

export const endGap = (m: ScrollMeasure): number => m.scrollHeight - m.scrollTop - m.clientHeight

/** The furthest position the view had a reason to be at: its own, or the end (a bounce is beyond it). */
const reach = (m: ScrollMeasure): number =>
  Math.min(m.scrollTop, Math.max(0, m.scrollHeight - m.clientHeight))

/**
 * Whether the view follows after a scroll event: `before` is what the scroller measured when it
 * was last looked at, `now` what it measures in the event.
 *
 * - The content or the box changed size since: the move is the layout's (the browser keeps the
 *   position inside a shorter transcript, a keyboard opens), not the person's - nothing changes.
 * - A move up that leaves the end: the person reads - stop following.
 * - A move down that ends near the end: follow again.
 */
export const followsAfterScroll = (
  following: boolean,
  before: ScrollMeasure,
  now: ScrollMeasure,
): boolean => {
  if (before.scrollHeight !== now.scrollHeight || before.clientHeight !== now.clientHeight)
    return following
  if (now.scrollTop < reach(before) - FOLLOW_LEAVE_PX) return false
  if (now.scrollTop > before.scrollTop) return endGap(now) < FOLLOW_REJOIN_PX ? true : following
  return following
}

/**
 * Whether the view still follows when the transcript changed size: a piece of the answer often
 * lands between a move of the person's and its scroll event, and must not undo the move. With
 * the box as it was and the transcript no shorter, nothing but the person moves the view up
 * (the hook turns the browser's own scroll anchoring off: `useFollowScroll`).
 */
export const followsAfterResize = (
  following: boolean,
  before: ScrollMeasure,
  now: ScrollMeasure,
): boolean =>
  following &&
  !(
    now.clientHeight === before.clientHeight &&
    now.scrollHeight >= before.scrollHeight &&
    now.scrollTop < reach(before) - FOLLOW_LEAVE_PX
  )
