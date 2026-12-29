import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { nothingFocused, rootOf } from '@dudko.dev/agent-web-ui'

// useLayoutEffect warns during SSR; a list only moves in a browser.
const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

/** The parts of a list that keep their identity while it changes: `data-flip="<key>"`. */
const PARTS = '[data-flip]:not([data-awr-ghost])'
/** Those of them that are rows: what the person points at, and what is held in place. */
const ROWS = 'li[data-flip]:not([data-awr-ghost]):not(.awr-filelist__preview)'

/** How the parts move, read from the stylesheet's motion tokens. */
export interface Motion {
  /** A part slides to its new place (ms; 0: it is there at once - reduced motion). */
  move: number
  /** A new part fades in, a gone one out (ms; 0: nothing moves at all, or no stylesheet). */
  fade: number
  exit: number
  easing: string
}

const msOf = (time: string): number => {
  const n = Number.parseFloat(time)
  if (!Number.isFinite(n)) return 0
  return time.trim().endsWith('ms') ? n : n * 1000
}

export const motionOf = (el: Element): Motion => {
  const style = getComputedStyle(el)
  const token = (name: string) => style.getPropertyValue(name).trim()
  const base = msOf(token('--awr-motion-duration-base'))
  // Reduced motion (the device's, or `motion="reduced"`): the distance is 0 - a plain fade.
  const travels = Number.parseFloat(token('--awr-motion-rise')) !== 0
  return {
    move: travels ? base : 0,
    fade: base ? msOf(token('--awr-motion-duration-fast')) : 0,
    exit: msOf(token('--awr-motion-duration-exit')),
    easing: token('--awr-motion-ease-out') || 'ease-out',
  }
}

/** Where a part is drawn against where it lies: what is left of a slide under way. */
const offsetOf = (el: Element): number => {
  if (!el.getAnimations?.().length) return 0
  const transform = getComputedStyle(el).transform
  return transform && transform !== 'none' ? new DOMMatrixReadOnly(transform).m42 : 0
}

/** The nearest box around `el` that scrolls up and down. */
export const scrollerOf = (el: Element): HTMLElement | undefined => {
  for (let node = el.parentElement; node; node = node.parentElement) {
    if (/^(auto|scroll)$/.test(getComputedStyle(node).overflowY)) return node
  }
  return undefined
}

interface Place {
  node: HTMLElement
  top: number
  left: number
  width: number
  /** What is left of its slide. */
  lift: number
}

/** What was on screen before a change. */
interface Taken {
  places: Map<string, Place>
  scrollTop: number
  /** The row that stays where it is: under the pointer, with the focus, or the first in view. */
  held?: string
}

const placesOf = (root: HTMLElement): Map<string, Place> => {
  const places = new Map<string, Place>()
  for (const node of root.querySelectorAll<HTMLElement>(PARTS))
    places.set(node.dataset.flip!, {
      node,
      top: node.offsetTop,
      left: node.offsetLeft,
      width: node.offsetWidth,
      lift: offsetOf(node),
    })
  return places
}

const heldIn = (root: HTMLElement, scroller: HTMLElement): string | undefined => {
  const under =
    root.querySelector<HTMLElement>(`${ROWS}:hover`) ??
    root.querySelector<HTMLElement>(`${ROWS}:focus-within`)
  if (under) return under.dataset.flip
  if (scroller.scrollTop <= 0) return undefined
  const top = scroller.getBoundingClientRect().top
  return [...root.querySelectorAll<HTMLElement>(ROWS)].find(
    (row) => row.getBoundingClientRect().bottom > top + 1,
  )?.dataset.flip
}

/**
 * The parts of `ref` move softly when a render changes them: one that stays slides from where it
 * was drawn to where it is now (a slide under way goes on from there), a new one fades in, a gone
 * one leaves a copy that fades out. With the same `same` as the render before (the same query -
 * late results, data changed), the row the person is at stays where it is on the screen: the list
 * scrolls with what was added or removed above it. A focused part that went hands the focus to the
 * one in its place, or to `fallback`.
 *
 * Call what it returns before the change reaches the page (`<BeforeFiles>`): where things are is
 * read then, so a height still opening or closing under a row is never taken for a move of it.
 * `ref` is positioned (the parts' offsets are read from it). Only `transform` and `opacity` move.
 */
export const useFlip = (
  ref: RefObject<HTMLElement | null>,
  same: unknown,
  fallback?: () => void,
): (() => void) => {
  const taken = useRef<Taken>(undefined)
  const sameBefore = useRef(same)
  const running = useRef(new WeakMap<Element, Animation>())
  const focused = useRef<string>(undefined)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onFocus = (e: FocusEvent) => {
      focused.current = (e.target as Element).closest<HTMLElement>('[data-flip]')?.dataset.flip
    }
    const onBlur = (e: FocusEvent) => {
      if (e.relatedTarget) focused.current = undefined
    }
    el.addEventListener('focusin', onFocus)
    el.addEventListener('focusout', onBlur)
    return () => {
      el.removeEventListener('focusin', onFocus)
      el.removeEventListener('focusout', onBlur)
    }
  })

  useIsoLayoutEffect(() => {
    const root = ref.current
    const anchored = sameBefore.current === same
    sameBefore.current = same
    const before = taken.current
    taken.current = undefined
    // The first drawing comes in as a whole (the swap's cross-fade).
    if (!root || !before) return
    const items = [...root.querySelectorAll<HTMLElement>(PARTS)]
    const now = new Map(items.map((node) => [node.dataset.flip!, node]))
    const gone = [...before.places].filter(([key]) => !now.has(key))
    if (focused.current !== undefined && !now.has(focused.current)) {
      const at = [...before.places.keys()].indexOf(focused.current)
      focused.current = undefined
      const doc = root.ownerDocument
      if (nothingFocused(doc) || rootOf(root).activeElement === null) {
        const navs = items.map((item) => item.querySelector<HTMLElement>('[data-search-nav]'))
        const next = navs.slice(at).find(Boolean) ?? navs.filter(Boolean).pop()
        if (next) next.focus({ preventScroll: true })
        else fallback?.()
      }
    }

    const scroller = scrollerOf(root)
    if (anchored && scroller && before.held !== undefined) {
      const node = now.get(before.held)
      const was = before.places.get(before.held)
      const shift = node && was ? node.offsetTop - was.top : 0
      if (shift) scroller.scrollTop += shift
    }
    // How far the list went under the person: what is held, or a list that got too short.
    const scrolled = scroller ? scroller.scrollTop - before.scrollTop : 0

    const motion = motionOf(root)
    const animate = (node: HTMLElement, frames: Keyframe[], duration: number) => {
      running.current.get(node)?.cancel()
      running.current.set(node, node.animate(frames, { duration, easing: motion.easing }))
    }
    // Rows far outside what is shown move without anyone seeing: hundreds of them cost nothing.
    const view = (scroller ?? root).getBoundingClientRect()
    const origin = root.getBoundingClientRect().top
    const seen = (top: number) => {
      const y = origin + top
      return y > view.top - view.height && y < view.bottom + view.height
    }
    for (const node of items) {
      const was = before.places.get(node.dataset.flip!)
      const top = node.offsetTop
      if (!was) {
        // A preview fades in as it opens (`Reveal`).
        if (motion.fade && seen(top) && !node.classList.contains('awr-filelist__preview'))
          animate(node, [{ opacity: 0 }, { opacity: 1 }], motion.fade)
        continue
      }
      if (!motion.move || !(seen(top) || seen(was.top))) continue
      if (was.top === top && !scrolled) continue
      // Where it was drawn: its old place and what was left of a slide, on the list as it was.
      const from = was.top + was.lift - top + scrolled
      if (Math.abs(from) < 1) continue
      animate(
        node,
        [{ transform: `translateY(${from}px)` }, { transform: 'translateY(0)' }],
        motion.move,
      )
    }
    if (!motion.fade || !motion.exit) return
    for (const [, was] of gone) {
      // What has closed already takes no room: there is nothing to fade.
      if (!seen(was.top) || was.node.querySelector(':scope > .awr-reveal.is-closed')) continue
      const ghost = was.node.cloneNode(true) as HTMLElement
      ghost.setAttribute('data-awr-ghost', '')
      ghost.setAttribute('aria-hidden', 'true')
      ghost.setAttribute('inert', '')
      ghost.removeAttribute('data-flip')
      ghost.removeAttribute('data-path')
      for (const el of [ghost, ...ghost.querySelectorAll('[id]')]) el.removeAttribute('id')
      // A page's preview fades as it looks, without loading again.
      for (const frame of ghost.querySelectorAll('iframe')) {
        frame.removeAttribute('src')
        frame.removeAttribute('srcdoc')
      }
      Object.assign(ghost.style, {
        position: 'absolute',
        top: `${was.top + was.lift + scrolled}px`,
        left: `${was.left}px`,
        width: `${was.width}px`,
        margin: '0',
        pointerEvents: 'none',
      })
      root.appendChild(ghost)
      // Quick to go: what slides into its place is read over it for a moment only.
      const fade = ghost.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: motion.exit,
        easing: motion.easing,
        fill: 'forwards',
      })
      const done = () => ghost.remove()
      fade.onfinish = done
      fade.oncancel = done
    }
  })

  return () => {
    const root = ref.current
    const scroller = root ? scrollerOf(root) : undefined
    taken.current = root
      ? {
          places: placesOf(root),
          scrollTop: scroller?.scrollTop ?? 0,
          held: scroller && heldIn(root, scroller),
        }
      : undefined
  }
}
