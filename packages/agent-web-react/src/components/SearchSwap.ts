import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { usePresence } from './presence.js'
import { scrollerOf } from './flip.js'

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

/** `value` while `live`; after that the last one seen live: what a closing part goes on showing. */
export const useKept = <T>(value: T, live: boolean): T => {
  const kept = useRef(value)
  // Once on the screen: a render React drops keeps nothing.
  useIsoLayoutEffect(() => {
    if (live) kept.current = value
  })
  return live ? value : kept.current
}

/** How the list and the results of a search take each other's place. */
export interface SearchSwap {
  listRef: RefObject<HTMLDivElement | null>
  resultsRef: RefObject<HTMLDivElement | null>
  /** The classes and `hidden` of the list's box: it stays drawn, only unseen. */
  list: { className: string; hidden: boolean }
  /** `undefined`: no results to draw. */
  results: { className: string } | undefined
}

/** A row of the list and where it was in its scroller. */
export interface SearchAnchor {
  el: HTMLElement
  top: number
}

/**
 * The list and the results of a search cross-fade in one place (the stylesheet's
 * `.awr-find__swap`). The panel's scroll position is the list's again when the search is cleared:
 * by the row `anchor` names where there is one, so what was written meanwhile moves nothing.
 */
export const useSearchSwap = (
  searching: boolean,
  fieldRef: RefObject<HTMLElement | null>,
  anchor?: () => SearchAnchor | undefined,
): SearchSwap => {
  const listRef = useRef<HTMLDivElement>(null)
  const resultsRef = useRef<HTMLDivElement>(null)
  const list = usePresence(!searching, listRef)
  const results = usePresence(searching, resultsRef)
  const was = useRef(searching)
  const place = useRef<{ top: number; row?: SearchAnchor }>(undefined)
  const anchorNow = useRef(anchor)
  anchorNow.current = anchor

  /** Where the list is now: its scroll position, and a row by it. */
  const note = (): { top: number; row?: SearchAnchor } | undefined => {
    const scroller = listRef.current && scrollerOf(listRef.current)
    if (!scroller) return undefined
    const row = anchorNow.current?.()
    return {
      top: scroller.scrollTop,
      row: row && { el: row.el, top: row.top - scroller.getBoundingClientRect().top },
    }
  }

  // Noted before the first letter goes in: a browser scrolls a field typed into back into sight,
  // well before there is a result to show.
  useEffect(() => {
    const field = fieldRef.current
    if (!field) return
    const typing = () => {
      if (!(field as HTMLInputElement).value) place.current = note()
    }
    field.addEventListener('beforeinput', typing)
    return () => field.removeEventListener('beforeinput', typing)
  })

  useIsoLayoutEffect(() => {
    if (was.current === searching) return
    was.current = searching
    const box = listRef.current?.parentElement
    const scroller = box && scrollerOf(box)
    if (!box || !scroller) return
    if (!searching) {
      const at = place.current
      place.current = undefined
      if (!at) return
      scroller.scrollTop = at.top
      // (At the top it stays at the top; a row that is not drawn has nothing to say.)
      if (at.top > 0 && at.row?.el.isConnected && at.row.el.getClientRects().length) {
        const now = at.row.el.getBoundingClientRect().top - scroller.getBoundingClientRect().top
        scroller.scrollTop += now - at.row.top
      }
      return
    }
    place.current ??= note()
    // The field in sight: the person typed into it scrolled away from it.
    const field = fieldRef.current?.parentElement ?? box
    const above = field.getBoundingClientRect().top - scroller.getBoundingClientRect().top
    const head = Number.parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0
    if (above < head) scroller.scrollTop += above - head
    // Room for where the panel is scrolled to: results shorter than the list would pull it back,
    // and everything on the screen with it.
    const found = resultsRef.current
    if (!found) return
    const at = scroller.scrollTop
    const under = found.getBoundingClientRect().top - scroller.getBoundingClientRect().top + at
    found.style.minHeight = at > 0 ? `${at + scroller.clientHeight - under}px` : ''
  }, [searching])

  return {
    listRef,
    resultsRef,
    list: {
      className: `awr-find__list-view${list.className ? ` ${list.className}` : ''}`,
      hidden: !list.shown,
    },
    results: results.shown
      ? {
          className: `awr-find__results${results.className ? ` ${results.className}` : ''}`,
        }
      : undefined,
  }
}
