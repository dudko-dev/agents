import { useEffect, useLayoutEffect, useReducer, useRef, type RefObject } from 'react'
import { exitDurationMs } from '@dudko.dev/agent-web-ui'

// useLayoutEffect warns during SSR; nothing opens or closes on a server anyway.
const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

/** What `usePresence` answers. */
export interface Presence {
  /** Draw the part: open, or still closing. */
  shown: boolean
  /** It is closing: drawn for its exit animation, `inert`, then removed. */
  closing: boolean
  /** The class for its state: `is-entering` (opened after the first paint), `is-closing`. */
  className: string | undefined
}

/**
 * A part that comes and goes softly (the stylesheet's "Motion" section): kept on the page while
 * its closing animation runs (`is-closing`, made `inert`), then removed - at once when it has
 * none (`motion="none"`, a host without the stylesheet: `exitDurationMs` reads its style). It
 * gets `is-entering` only when it opens while `appear` is true: never when it is there at the
 * first paint. The class stays while it is open, so a later render never restarts it.
 */
export const usePresence = (
  open: boolean,
  ref: RefObject<HTMLElement | null>,
  appear = true,
): Presence => {
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  // Drawn although closed (its exit runs), and whether this opening animates.
  const lingering = useRef(false)
  const wasOpen = useRef<boolean | undefined>(undefined)
  const entering = useRef(false)
  if (wasOpen.current !== open) {
    if (open) entering.current = wasOpen.current !== undefined && appear
    else if (wasOpen.current) lingering.current = true
    wasOpen.current = open
  }
  if (open) lingering.current = false
  const closing = !open && lingering.current
  useIsoLayoutEffect(() => {
    const el = ref.current
    if (el) el.toggleAttribute('inert', closing)
    if (!closing) return
    const done = () => {
      if (!lingering.current) return
      lingering.current = false
      rerender()
    }
    const ms = el ? exitDurationMs(getComputedStyle(el)) : 0
    if (ms <= 0) return done()
    const onEnd = (e: AnimationEvent) => {
      if (e.target === el) done()
    }
    el?.addEventListener('animationend', onEnd)
    // The end may never come (a tab in the background): never longer than the animation.
    const timer = setTimeout(done, ms + 50)
    return () => {
      clearTimeout(timer)
      el?.removeEventListener('animationend', onEnd)
    }
  }, [closing])
  return {
    shown: open || closing,
    closing,
    className: closing ? 'is-closing' : open && entering.current ? 'is-entering' : undefined,
  }
}
