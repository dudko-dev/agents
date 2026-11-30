import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  composedContains,
  createPromptArming,
  deepElementFromPoint,
  PROMPT_ARM_MS,
} from '@dudko.dev/agent-web-ui'

export interface ArmedButtonProps {
  /** What the button does once a click counts (`createPromptArming`). */
  onActivate: () => void
  className?: string
  /** How long it must have been shown, still, before a click counts (default `PROMPT_ARM_MS`). */
  armMs?: number
  title?: string
  children: ReactNode
}

/** A finite event time on `performance.now()`'s clock, else now. */
const timeOf = (event: { timeStamp: number }): number => {
  const now = performance.now()
  const at = event.timeStamp
  return Number.isFinite(at) && at > 0 && at <= now ? at : now
}

/**
 * Where the button is on screen, or undefined when it is not shown: off the viewport, of no size,
 * covered at its middle by something else (an app's full screen, a sheet), or the page hidden.
 * What is on top is asked of the whole page and followed into open shadow roots: in a shadow root
 * the document's own answer is the HOST, which the button does not contain (`deepElementFromPoint`;
 * in the light DOM it is `document.elementFromPoint`).
 */
const placeOf = (el: HTMLElement): string | undefined => {
  if (typeof document === 'undefined' || document.visibilityState === 'hidden') return undefined
  if (!el.isConnected) return undefined
  const r = el.getBoundingClientRect()
  const width = window.innerWidth || document.documentElement.clientWidth
  const height = window.innerHeight || document.documentElement.clientHeight
  if (r.width < 1 || r.height < 1) return undefined
  const x = r.left + r.width / 2
  const y = r.top + r.height / 2
  if (x < 0 || y < 0 || x > width || y > height) return undefined
  const hit =
    typeof document.elementFromPoint === 'function' ? deepElementFromPoint(document, x, y) : el
  if (!hit || !composedContains(el, hit)) return undefined
  return `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)},${Math.round(r.height)}`
}

/**
 * A button that says yes to an MCP App - its tool call, link, file, sampling - and takes a click
 * only once it has been on screen and still for `armMs` (`createPromptArming`): until then it is
 * `aria-disabled` and a press on it does nothing. The ones that say no are plain buttons.
 */
export const ArmedButton = ({
  onActivate,
  className,
  armMs = PROMPT_ARM_MS,
  title,
  children,
}: ArmedButtonProps) => {
  const ref = useRef<HTMLButtonElement>(null)
  const arming = useMemo(() => createPromptArming(armMs), [armMs])
  const [armed, setArmed] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el || typeof window === 'undefined' || typeof requestAnimationFrame !== 'function') return
    let shown = false
    let frame = 0
    const look = () => {
      const next = arming.sample(placeOf(el), performance.now())
      if (next !== shown) {
        shown = next
        setArmed(next)
      }
      frame = requestAnimationFrame(look)
    }
    // A hidden page draws no frames: the first look when it is back must not find it "still".
    const onVisibility = () => {
      arming.sample(undefined, performance.now())
      if (shown) {
        shown = false
        setArmed(false)
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    frame = requestAnimationFrame(look)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [arming])

  return (
    <button
      ref={ref}
      type="button"
      className={[className, armed ? 'is-armed' : 'is-arming'].filter(Boolean).join(' ')}
      aria-disabled={armed ? undefined : true}
      title={title}
      onPointerDown={(e) => arming.pointerDown(timeOf(e))}
      onKeyDown={(e) => {
        if (!arming.keyDown({ key: e.key, repeat: e.repeat }, timeOf(e))) e.preventDefault()
      }}
      onClick={(e) => {
        if (!arming.click(e.detail, performance.now())) {
          e.preventDefault()
          return
        }
        onActivate()
      }}
    >
      {children}
    </button>
  )
}
