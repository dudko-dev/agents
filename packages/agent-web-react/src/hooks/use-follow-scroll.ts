import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from 'react'
import {
  composedContains,
  deepElementFromPoint,
  endGap,
  eventTargetOf,
  followsAfterResize,
  followsAfterScroll,
  type ScrollMeasure,
} from '@dudko.dev/agent-web-ui'

// useLayoutEffect warns during server rendering; a transcript only scrolls in the browser.
const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

const measure = (el: HTMLElement): ScrollMeasure => ({
  scrollTop: el.scrollTop,
  scrollHeight: el.scrollHeight,
  clientHeight: el.clientHeight,
})

/** What the person is looking at: elements in the view, and where each of them is in it. */
interface Anchor {
  /** In order of preference: the first one still drawn is the one kept in place. */
  marks: { node: Element; offset: number }[]
  /** The scroll position they were seen at: a move of the person's since is not a shift to undo. */
  top: number
}

const anchorOf = (el: HTMLElement): Anchor | undefined => {
  const box = el.getBoundingClientRect()
  if (box.width === 0 || box.height === 0) return undefined
  const doc = el.ownerDocument
  const marks: { node: Element; offset: number; height: number }[] = []
  // A few points down the middle of the top of the view; of what is under them, the smallest
  // element first - a line of text, not the message or the list around it, whose top
  // says nothing about what happens inside it. Several, so that one which goes away (the end of
  // a run's activity, which folds when the run ends) leaves the next.
  for (const dy of [8, 24, 48, 80, 120, 180]) {
    if (dy >= box.height) break
    // On the whole page, into open shadow roots (in one the document's answer is the host).
    const node = deepElementFromPoint(doc, box.left + box.width / 2, box.top + dy)
    if (!node || node === el || !composedContains(el, node) || marks.some((m) => m.node === node))
      continue
    const r = node.getBoundingClientRect()
    marks.push({ node, offset: r.top - box.top, height: r.height })
  }
  marks.sort((a, b) => a.height - b.height)
  return marks.length ? { marks, top: el.scrollTop } : undefined
}

/** The message at the top of the view and where it is in it: a place that outlives the drawing. */
interface Place {
  id: string
  offset: number
}

const messagesOf = (el: HTMLElement): HTMLElement[] => [
  ...el.querySelectorAll<HTMLElement>('[data-awr-message]'),
]

const placeOf = (el: HTMLElement): Place | undefined => {
  const top = el.getBoundingClientRect().top
  const first = messagesOf(el).find((m) => m.getBoundingClientRect().bottom > top)
  const id = first?.getAttribute('data-awr-message')
  return first && id ? { id, offset: first.getBoundingClientRect().top - top } : undefined
}

/** How long what another chat draws at once stays without an entrance of its own (ms). */
const SWITCH_STILL_MS = 300

/** Keys that scroll a scroller (the person's own doing). */
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '])

/** How long the parts of a conversation just opened are followed, at most (ms). */
const OPENED_SETTLE_MS = 10_000

/** What `useFollowScroll` lets a view do. */
export interface FollowScroll {
  /**
   * The view is about to be taken somewhere else in the transcript (a found message): it stops
   * following the end, as if the person had moved up.
   */
  release: () => void
}

/**
 * Keeps a scrolling transcript where it should be while content arrives (`follow-scroll.ts` has
 * the rule):
 *
 * - at the end, it stays at the end - set in a layout effect and from a ResizeObserver, both
 *   before the browser paints, so no frame is drawn at the old position: for every render that
 *   changed it, for a new size of its box (the keyboard), and - while content arrives (`live`) -
 *   for every change of size of its parts (a picture that loads, a block that folds);
 * - while nothing arrives, a part that grows by itself (an app's frame the person clicks in, a
 *   summary they opened) unfolds where it is: the view stays, as if they had moved up - it does not
 *   move what is under their finger;
 * - moved up by the person, it stays on what they read: elements at the top of the view are
 *   remembered (the smallest first) and the shift of the first one still drawn undone - what a
 *   browser's scroll anchoring does where there is one (not in Safari), done here in every engine,
 *   the browser's own turned off for the element.
 *
 * The position is set at once, never animated: there is no motion to reduce.
 *
 * `chat`: the conversation drawn, while several are answered at once. Each keeps its place: back
 * to it, the view is at its end again, or on the message it was left at.
 * `turn`: a value that changes when the person sends a message - the view goes to the end.
 * `live`: whether content is arriving (a run is under way); default true - every change of size
 * is followed.
 * `opened`: a value that changes when a conversation is READ BACK onto the screen (a saved chat,
 * a session replayed; falsy: none was - a new chat's first turn is not one, and an app's frame
 * that grows after it unfolds where it is). What is opened is shown at its end, and its parts keep arriving
 * after the first drawing with no run under way - a picture read from the workspace, the chips of
 * the files it names, an app's frame: until the person touches the transcript (a press, the
 * wheel, a key, the focus into it or into a frame - the window's blur) or `OPENED_SETTLE_MS`
 * pass, those are followed too. Without it the chat opened at its end and was left above it one
 * frame later, its last message under the message box. Until then, a view found above the end
 * - when a part changed size, or in a scroll event - is not taken for a move of the person's
 * (they have not touched it): the browser held the position to a transcript laid out shorter for
 * a moment.
 */
export const useFollowScroll = (
  ref: RefObject<HTMLElement | null>,
  turn?: unknown,
  live = true,
  opened?: unknown,
  chat?: string,
): FollowScroll => {
  const following = useRef(true)
  const settling = useRef(false)
  const settleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const last = useRef<ScrollMeasure | undefined>(undefined)
  const anchor = useRef<Anchor | undefined>(undefined)
  const settle = useRef<() => void>(() => {})
  const arriving = useRef(live)
  arriving.current = live
  /** The chat drawn, and where each chat read above its end was left. */
  const drawn = useRef<string | undefined>(undefined)
  const places = useRef(new Map<string, Place>())
  const remember = useCallback((el: HTMLElement) => {
    const of = drawn.current
    if (of === undefined) return
    const place = following.current ? undefined : placeOf(el)
    if (place) places.current.set(of, place)
    else places.current.delete(of)
  }, [])

  useIsoLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    last.current = measure(el)
    // One keeper of the place: the browser's scroll anchoring (not in every engine, and it moves
    // the view by itself) is off for this element, and `keep` does it everywhere the same.
    const anchoring = el.style.getPropertyValue('overflow-anchor')
    el.style.setProperty('overflow-anchor', 'none')

    const toEnd = () => {
      // Only ever forward: a position beyond the end is a touch scroll's bounce, on its way back.
      const top = el.scrollHeight - el.clientHeight
      if (top - el.scrollTop > 0.5) el.scrollTop = top
    }
    /** `render`: a render of the transcript, not only a part that changed its size. */
    const keep = (render: boolean) => {
      const now = measure(el)
      const before = last.current
      // A move of the person's whose scroll event has not come yet is theirs all the same - but
      // not while what was opened settles: they have not touched the transcript, so a view above
      // the end is the browser's. A part laid out shorter between two frames (a picture's chip
      // gone, the picture not decoded yet - laid out because something read the layout) held the
      // position to the shorter transcript; the picture drawn, that looked like a move up, and the
      // chat was left above its end for good.
      if (before && !settling.current)
        following.current = followsAfterResize(following.current, before, now)
      if (following.current) {
        if (
          render ||
          arriving.current ||
          settling.current ||
          !before ||
          now.clientHeight !== before.clientHeight
        )
          toEnd()
        // Nothing arrives, and a part grew by itself: the person's own doing - it unfolds where
        // it is, and the view is theirs, as if they had moved up.
        else if (endGap(now) > 0.5) following.current = false
      } else if (anchor.current) {
        // What they read is put back where it was (a part above it grew or folded): the first
        // of its marks still drawn - where it is in the content now, against where it was (the
        // scrolling done since, theirs, is not part of it).
        const seenAt = anchor.current.top
        const mark = anchor.current.marks.find(
          (m) => m.node.isConnected && m.node.getClientRects().length > 0,
        )
        if (mark) {
          const shift =
            mark.node.getBoundingClientRect().top -
            el.getBoundingClientRect().top -
            mark.offset +
            (el.scrollTop - seenAt)
          if (Math.abs(shift) > 0.5) el.scrollTop += shift
        }
      }
      last.current = measure(el)
      if (!following.current) anchor.current = anchorOf(el)
      remember(el)
    }
    settle.current = () => keep(true)

    const onScroll = () => {
      const now = measure(el)
      const was = following.current
      // While what was opened settles the person has not touched the transcript (any touch
      // ends the settling): a move up is the browser's - the position held to a transcript laid
      // out shorter for a moment, whose scroll event comes after it grew back (to the same
      // height, no part reports a new size) - and the view goes back to the end.
      if (!settling.current) following.current = followsAfterScroll(was, last.current ?? now, now)
      else if (following.current) toEnd()
      last.current = measure(el)
      anchor.current = following.current ? undefined : anchorOf(el)
      remember(el)
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    // The person's own doing ends the settling of what was opened: from then on a part that
    // grows by itself unfolds where it is. A press inside a frame is not an event of this page:
    // the focus going into it is (`focusin` on the frame's element, the window's `blur`).
    const touched = () => {
      settling.current = false
    }
    const TOUCHES = ['pointerdown', 'wheel', 'touchstart', 'keydown', 'focusin'] as const
    for (const type of TOUCHES) el.addEventListener(type, touched, { capture: true, passive: true })
    const view = el.ownerDocument.defaultView
    view?.addEventListener('blur', touched)
    // A key that scrolls the transcript while the focus is on no field of the page (the page's
    // body has it: the transcript's own `keydown` is not called).
    const scrollKey = (event: KeyboardEvent) => {
      // The element the key went to, inside a shadow root too (the window sees the host).
      const target = eventTargetOf(event) as HTMLElement | null
      if (target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName ?? ''))
        return
      if (SCROLL_KEYS.has(event.key)) touched()
    }
    view?.addEventListener('keydown', scrollKey, { capture: true, passive: true })

    const restore = () => {
      el.removeEventListener('scroll', onScroll)
      for (const type of TOUCHES) el.removeEventListener(type, touched, { capture: true })
      view?.removeEventListener('blur', touched)
      view?.removeEventListener('keydown', scrollKey, { capture: true })
      if (anchoring) el.style.setProperty('overflow-anchor', anchoring)
      else el.style.removeProperty('overflow-anchor')
    }
    if (typeof ResizeObserver === 'undefined') return restore
    // The transcript's height is the sum of its parts (they are in normal flow): watch the box
    // and each part. A part that resizes is reported before the frame is painted.
    const sizes = new ResizeObserver(() => keep(false))
    const watch = () => {
      sizes.disconnect()
      sizes.observe(el)
      for (const child of el.children) sizes.observe(child)
    }
    watch()
    const parts =
      typeof MutationObserver === 'undefined'
        ? undefined
        : new MutationObserver((records) => {
            if (records.some((r) => r.type === 'childList')) watch()
          })
    parts?.observe(el, { childList: true })
    return () => {
      restore()
      sizes.disconnect()
      parts?.disconnect()
    }
  }, [ref, remember])

  // A new turn of the person's own (`turn` changed) is followed, wherever they were reading.
  useIsoLayoutEffect(() => {
    following.current = true
    anchor.current = undefined
  }, [turn])
  // Another conversation is drawn: shown at its end, and followed while its parts arrive.
  useIsoLayoutEffect(() => {
    if (!opened) return
    following.current = true
    anchor.current = undefined
    settling.current = true
    if (settleTimer.current !== undefined) clearTimeout(settleTimer.current)
    settleTimer.current = setTimeout(() => {
      settling.current = false
    }, OPENED_SETTLE_MS)
    return () => {
      if (settleTimer.current !== undefined) clearTimeout(settleTimer.current)
      settleTimer.current = undefined
    }
  }, [opened])
  // Another chat is drawn in the place of the one shown (after the two above: its turns and its
  // opening are not the reader's doing here).
  const still = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useIsoLayoutEffect(() => {
    const el = ref.current
    const was = drawn.current
    drawn.current = chat
    if (!el || chat === undefined || was === undefined || was === chat) return
    // What is there already is shown as it is: no entrance for each part of it.
    el.setAttribute('data-awr-switched', '')
    clearTimeout(still.current)
    still.current = setTimeout(() => el.removeAttribute('data-awr-switched'), SWITCH_STILL_MS)
    const place = places.current.get(chat)
    const mark = place && messagesOf(el).find((m) => m.dataset.awrMessage === place.id)
    following.current = !mark
    anchor.current = undefined
    if (mark) {
      settling.current = false
      el.scrollTop +=
        mark.getBoundingClientRect().top - el.getBoundingClientRect().top - place.offset
      anchor.current = anchorOf(el)
    } else el.scrollTop = el.scrollHeight - el.clientHeight
    last.current = measure(el)
  }, [chat, ref])
  useEffect(() => () => clearTimeout(still.current), [])
  // Every render that changed the transcript, before it is painted.
  useIsoLayoutEffect(() => settle.current())

  const release = useCallback(() => {
    following.current = false
    settling.current = false
    anchor.current = undefined
    if (ref.current) last.current = measure(ref.current)
  }, [ref])
  return useMemo(() => ({ release }), [release])
}
