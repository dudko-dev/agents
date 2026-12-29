import { useEffect, useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'

// useLayoutEffect warns during SSR; nothing opens or closes on a server anyway.
const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

/**
 * How long (ms) an element's height takes to change: its transition's, 0 when the height does not
 * transition (reduced motion, `motion="none"`, no stylesheet).
 */
export const heightTransitionMs = (el: Element): number => {
  const style = getComputedStyle(el)
  const properties = style.transitionProperty.split(',').map((p) => p.trim())
  const at = properties.findIndex((p) => p === 'height' || p === 'all')
  if (at < 0) return 0
  const durations = style.transitionDuration.split(',')
  const time = (durations[at % durations.length] ?? '').trim()
  const n = Number.parseFloat(time)
  if (!Number.isFinite(n)) return 0
  return time.endsWith('ms') ? n : n * 1000
}

export interface RevealProps {
  open: boolean
  /** Animate the opening of what is open at its first commit (default true). */
  appear?: boolean
  /** It has closed: nothing of it takes room any more. */
  onClosed?: () => void
  className?: string
  id?: string
  children: ReactNode
}

/**
 * Its content opens and closes by its height, with a fade, from wherever it is - a second click
 * half-way turns it round in place. At rest an open one has no height of its own, so what it holds
 * may change freely (a folder inside it opening).
 */
export const Reveal = ({ open, appear = true, onClosed, className, id, children }: RevealProps) => {
  const box = useRef<HTMLDivElement>(null)
  const first = useRef(true)
  const closed = useRef(onClosed)
  closed.current = onClosed
  useIsoLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const initial = first.current
    first.current = false
    if (initial && open && !appear) return
    const inner = el.firstElementChild as HTMLElement
    const ms = heightTransitionMs(el)
    const done = () => {
      el.classList.remove('is-moving')
      if (open) el.style.height = ''
      else closed.current?.()
    }
    if (ms <= 0) {
      el.style.height = open ? '' : '0px'
      // Where only the fade is left (reduced motion) the content still fades in.
      if (initial && open) {
        el.classList.add('is-closed')
        void el.getBoundingClientRect()
      }
      el.classList.toggle('is-closed', !open)
      done()
      return
    }
    const from = initial ? 0 : el.getBoundingClientRect().height
    el.classList.add('is-moving')
    el.style.height = `${from}px`
    if (initial) el.classList.add('is-closed')
    // The style as it starts must be computed, or there is nothing to move from.
    void el.getBoundingClientRect()
    el.classList.toggle('is-closed', !open)
    el.style.height = open ? `${inner.getBoundingClientRect().height}px` : '0px'
    const onEnd = (e: TransitionEvent) => {
      if (e.target === el && e.propertyName === 'height') done()
    }
    el.addEventListener('transitionend', onEnd)
    // The end may never come (a tab in the background, a height that did not change).
    const timer = setTimeout(done, ms + 60)
    return () => {
      el.removeEventListener('transitionend', onEnd)
      clearTimeout(timer)
    }
  }, [open])
  return (
    <div ref={box} id={id} className={['awr-reveal', className].filter(Boolean).join(' ')}>
      <div className="awr-reveal__inner">{children}</div>
    </div>
  )
}

/** The nearest ancestor that scrolls up and down (through shadow roots), else the page. */
const scrollerOf = (el: Element): Element => {
  let node: Node | null = el.parentNode
  while (node) {
    if (node instanceof ShadowRoot) {
      node = node.host
      continue
    }
    if (node instanceof Element) {
      const overflow = getComputedStyle(node).overflowY
      if (overflow === 'auto' || overflow === 'scroll') return node
    }
    node = node.parentNode
  }
  return document.scrollingElement ?? document.documentElement
}

/** Nothing should move here: reduced motion (the chat's or the device's), or no motion. */
export const still = (el: Element): boolean =>
  Boolean(el.closest('[data-awr-motion="reduced"], [data-awr-motion="none"]')) ||
  (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)

/** The height of a sticky panel head at the top of `scroller`, over what scrolls under it. */
const stickyHead = (scroller: Element): number => {
  const head = scroller.querySelector<HTMLElement>('.awr-panel__head')
  return head && getComputedStyle(head).position === 'sticky' ? head.offsetHeight : 0
}

/**
 * Brings a row into view in its own scroller, under a sticky head - never by moving the host's
 * page.
 */
export const showRow = (row: HTMLElement): void => {
  const scroller = scrollerOf(row)
  if (scroller === document.scrollingElement || scroller === document.documentElement) return
  const box = scroller.getBoundingClientRect()
  const top = box.top + stickyHead(scroller)
  const at = row.getBoundingClientRect()
  const by =
    at.top < top ? at.top - top - 4 : at.bottom > box.bottom ? at.bottom - box.bottom + 4 : 0
  if (by) scroller.scrollBy({ top: by, behavior: still(row) ? 'auto' : 'smooth' })
}

// Close to `--awr-motion-ease-out`, so the scroll and the heights arrive together.
const easeOut = (t: number): number => 1 - (1 - t) ** 4

/**
 * What the person is looking at in `list`'s scroller, and where on screen: the open file's row
 * (`path`) when it is in view, else whatever is first in view. Undefined where the panel has no
 * scroller of its own (the host's page is never moved).
 */
export const placeInView = (
  list: HTMLElement,
  path: string | undefined,
): { el: HTMLElement; top: number } | undefined => {
  const scroller = scrollerOf(list)
  if (scroller === document.scrollingElement || scroller === document.documentElement) return
  const box = scroller.getBoundingClientRect()
  const top = box.top + stickyHead(scroller)
  const inView = (el: Element) => {
    const at = el.getBoundingClientRect()
    return at.height > 0 && at.bottom > top + 1 && at.top < box.bottom - 1
  }
  const all = list.querySelectorAll<HTMLElement>(
    '[data-path]:not([data-awr-ghost]), .awr-filelist__preview:not([data-awr-ghost])',
  )
  const rows = Array.from(all)
  const open = rows.find((el) => el.tagName === 'LI' && el.dataset.path === path)
  const el = open && inView(open) ? open : rows.find(inView)
  return el && { el, top: el.getBoundingClientRect().top }
}

/**
 * Keeps `el` at `top` on screen for `ms`, while rows above it arrive and grow: the list is
 * scrolled by as much, frame by frame. The browser's own scroll anchoring is not relied on (some
 * have none) and is off meanwhile. A list too short to scroll that far gets room under it (`room`,
 * an empty element at its end; `watchScrolling` takes it back). A wheel or a touch takes over.
 * Returns how to stop it.
 */
export const pinRow = (
  el: HTMLElement,
  top: number,
  ms: number,
  room: HTMLElement,
): (() => void) => {
  const scroller = scrollerOf(el) as HTMLElement
  const anchoring = scroller.style.overflowAnchor
  scroller.style.overflowAnchor = 'none'
  const place = () => {
    const off = el.getBoundingClientRect().top - top
    if (Math.abs(off) < 0.5) return
    const before = scroller.scrollTop
    scroller.scrollTop = before + off
    if (off - (scroller.scrollTop - before) < 0.5) return
    // Too short. Room enough for sure (the empty space under a short list is part of it), then
    // what is over is taken back.
    const give = (Number.parseFloat(room.style.height) || 0) + off + scroller.clientHeight
    room.style.height = `${give}px`
    const spare = scroller.scrollHeight - scroller.clientHeight - (before + off)
    if (spare > 0) room.style.height = `${Math.max(0, give - spare)}px`
    scroller.scrollTop = before + off
  }
  let frame = 0
  let start: number | undefined
  const stop = () => {
    cancelAnimationFrame(frame)
    scroller.style.overflowAnchor = anchoring
    for (const type of ['wheel', 'touchstart'])
      scroller.removeEventListener(type, stop, { capture: true })
  }
  place()
  if (typeof requestAnimationFrame !== 'function') {
    stop()
    return () => {}
  }
  for (const type of ['wheel', 'touchstart'])
    scroller.addEventListener(type, stop, { capture: true, passive: true })
  // Where nothing moves (0 ms) the folders still open a frame later.
  const span = Math.max(ms, 50)
  const step = (now: number) => {
    start ??= now
    if (!el.isConnected) return stop()
    place()
    // Past the end: the last heights are laid out a frame after their time is up.
    if ((now - start) / span < 1.5) frame = requestAnimationFrame(step)
    else stop()
  }
  frame = requestAnimationFrame(step)
  return stop
}

/**
 * Watches `list`'s scroller for the person's own scrolling (a wheel, a finger, its scrollbar),
 * until they are back at the top. Also gives back the room `pinRow` added, as they scroll up.
 */
export const watchScrolling = (
  list: HTMLElement,
  room: () => HTMLElement | null,
  scrolled: (away: boolean) => void,
): (() => void) => {
  const scroller = scrollerOf(list)
  if (scroller === document.scrollingElement || scroller === document.documentElement)
    return () => {}
  const took = () => scrolled(true)
  const pressed = (e: Event) => {
    if (e.target === scroller) took()
  }
  const moved = () => {
    if (scroller.scrollTop <= 0) scrolled(false)
    const under = room()
    const height = under ? Number.parseFloat(under.style.height) || 0 : 0
    if (!under || height <= 0) return
    const spare = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop
    if (spare >= 1) under.style.height = `${Math.max(0, height - spare)}px`
  }
  const events = [
    ['wheel', took],
    ['touchstart', took],
    ['pointerdown', pressed],
    ['scroll', moved],
  ] as const
  for (const [type, on] of events) scroller.addEventListener(type, on, { passive: true })
  return () => {
    for (const [type, on] of events) scroller.removeEventListener(type, on)
  }
}

/**
 * Keeps `row` where the person sees it while the content around it changes height, and - when what
 * opens under it (`below`) would end past the bottom - scrolls it up, smoothly, as far as brings
 * that into view (never past the top, under a sticky header). `from` is the row's top before the
 * change. A wheel or a touch takes over. Returns how to stop it.
 */
export const holdRow = (
  row: HTMLElement,
  from: number,
  below: HTMLElement | null,
  ms: number,
): (() => void) => {
  const scroller = scrollerOf(row)
  const page = scroller === document.scrollingElement
  const box = scroller.getBoundingClientRect()
  const top = page ? 0 : box.top
  const bottom = page ? window.innerHeight : box.bottom
  const under = stickyHead(scroller)
  const rowHeight = row.getBoundingClientRect().height
  const belowHeight = below?.getBoundingClientRect().height ?? 0
  const to = Math.max(top + under, Math.min(from, bottom - rowHeight - belowHeight - 8))
  const place = (at: number) => {
    const off = row.getBoundingClientRect().top - at
    if (Math.abs(off) >= 0.5) scroller.scrollTop += off
  }
  if (ms <= 0 || typeof requestAnimationFrame !== 'function') {
    place(to)
    return () => {}
  }
  let frame = 0
  let start: number | undefined
  const stop = () => {
    cancelAnimationFrame(frame)
    for (const type of ['wheel', 'touchstart', 'keydown'])
      window.removeEventListener(type, stop, true)
  }
  for (const type of ['wheel', 'touchstart', 'keydown'])
    window.addEventListener(type, stop, { capture: true, passive: true })
  const step = (now: number) => {
    start ??= now
    // A little past the end: the last heights are laid out a frame after their time is up.
    const t = (now - start) / ms
    if (!row.isConnected) return stop()
    place(from + (to - from) * easeOut(Math.min(1, t)))
    if (t < 1.3) frame = requestAnimationFrame(step)
    else stop()
  }
  place(from)
  frame = requestAnimationFrame(step)
  return stop
}
