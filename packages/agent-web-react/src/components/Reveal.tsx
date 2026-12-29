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
