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

/** What leaves softly when React removes it (a ghost of it plays its exit: `useExitGhosts`). */
const EXIT_GHOST_KINDS = [
  '.awr-menu',
  '.awr-frame__menu',
  '.awr-pagectx__details',
  '.awr-viewer',
  '.awr-filedialog',
  '.awr-sheet__scrim',
  '.awr-chat__appsheet',
  '.awr-approvals',
  '.awr-approval',
  '.awr-questions',
  '.awr-question',
  '.awr-elicits',
  '.awr-elicit',
  '.awr-elicit-outcome',
  '.awr-question-outcome',
  // Notices as a group: one notice often gives way to the next (the words change), never twice.
  '.awr-notices',
]
export const EXIT_GHOST_SELECTOR = EXIT_GHOST_KINDS.join(', ')

const GHOST = 'data-awr-ghost'
const ARMED = '.awr-approval--app'
const ARMED_AREA = '.awr-frame__prompts'
const ARMED_NOW = `${ARMED}, ${ARMED_AREA}, .is-arming`

/**
 * Exits for what React simply removes - a menu, a dialog, the app's sheet, a consent or question
 * card, a notice: under `root`, a part matching `EXIT_GHOST_SELECTOR` that React takes out is put
 * back as a GHOST - a copy of its last frame, `inert`, `aria-hidden`, without ids or roles,
 * classed `is-leaving` - before the next paint (a MutationObserver runs before it), plays its exit
 * animation (the stylesheet's "Motion" section: in-flow cards fold away by height) and is removed.
 * The component state is untouched: nothing of it can be clicked, read by a screen reader or found
 * by role while it leaves. No exit animation (`motion="none"`, no stylesheet): removed at once,
 * still before the paint. `kinds` names what leaves so (default: the chat's own parts).
 */
export const useExitGhosts = (
  root: RefObject<HTMLElement | null>,
  enabled = true,
  kinds: readonly string[] = EXIT_GHOST_KINDS,
): void => {
  useEffect(() => {
    const el = root.current
    if (!enabled || !el || typeof MutationObserver === 'undefined') return
    const timers = new Set<ReturnType<typeof setTimeout>>()
    const ghostOf = (node: Element): Element => {
      const ghost = node.cloneNode(true) as Element
      ghost.setAttribute(GHOST, '')
      ghost.setAttribute('aria-hidden', 'true')
      ghost.setAttribute('inert', '')
      ghost.removeAttribute('id')
      ghost.removeAttribute('role')
      for (const inner of ghost.querySelectorAll('[id], [role]')) {
        inner.removeAttribute('id')
        inner.removeAttribute('role')
      }
      // What the person typed never outlives its field: the copy only animates away, empty.
      for (const field of [ghost, ...ghost.querySelectorAll('input, textarea')]) {
        if (field instanceof HTMLInputElement) {
          field.removeAttribute('value')
          field.value = ''
        } else if (field instanceof HTMLTextAreaElement) {
          field.textContent = ''
          field.value = ''
        }
      }
      return ghost
    }
    const selector = kinds.join(', ')
    const observer = new MutationObserver((records) => {
      // What came back in the same breath did not leave: a part React moved or mounted again,
      // or one that took its place (a card where a card was) - no copy of it beside the new one.
      const kindOf = (el: Element): string => kinds.find((kind) => el.matches(kind)) ?? ''
      const added = new Set<string>()
      for (const record of records)
        record.addedNodes.forEach((node) => {
          if (!(node instanceof Element) || node.hasAttribute(GHOST)) return
          for (const el of [node, ...node.querySelectorAll(selector)])
            if (el.matches(selector)) added.add(kindOf(el))
        })
      for (const record of records) {
        const parent = record.target
        if (!(parent instanceof Element) || !parent.isConnected || parent.closest(`[${GHOST}]`))
          continue
        record.removedNodes.forEach((node) => {
          if (!(node instanceof Element) || node.hasAttribute(GHOST)) return
          if (!node.matches(selector) || added.has(kindOf(node))) return
          // An MCP App's consent arms itself (`ArmedButton`: shown, uncovered and STILL): while
          // one is on the screen nothing leaves by folding - a copy would move it and keep it
          // from arming - and none of it is ever copied.
          if (node.matches(ARMED) || node.querySelector(ARMED) || parent.closest(ARMED_AREA)) return
          if (el.querySelector(ARMED_NOW)) return
          // What has closed already takes no room: there is nothing to play.
          if (node.querySelector(':scope > .awr-reveal.is-closed')) return
          const ghost = ghostOf(node) as HTMLElement
          // A deleted file's preview folds away as it looks, without loading its page again.
          if (ghost.matches('.awr-filelist__preview'))
            for (const frame of ghost.querySelectorAll('iframe')) {
              frame.removeAttribute('src')
              frame.removeAttribute('srcdoc')
            }
          const before = record.nextSibling?.parentNode === parent ? record.nextSibling : null
          parent.insertBefore(ghost, before)
          // Its height where it stood, for a card that folds away (the animation reads it), then
          // its exit.
          ghost.style.setProperty('--awr-leave-height', `${ghost.offsetHeight}px`)
          ghost.classList.add('is-leaving')
          const ms = exitDurationMs(getComputedStyle(ghost))
          if (ms <= 0) return ghost.remove()
          const timer = setTimeout(() => {
            timers.delete(timer)
            ghost.remove()
          }, ms + 30)
          timers.add(timer)
        })
      }
    })
    observer.observe(el, { childList: true, subtree: true })
    return () => {
      observer.disconnect()
      for (const timer of timers) clearTimeout(timer)
      for (const ghost of el.querySelectorAll(`[${GHOST}]`)) ghost.remove()
    }
  }, [root, enabled])
}
