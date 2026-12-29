import { useEffect, useRef } from 'react'
import type { KeyboardEvent, PointerEvent, RefObject } from 'react'
import {
  CHAT_COLUMN_MIN_WIDTH,
  CHAT_PANEL_LIMITS,
  clampPanelWidth,
  panelWidthValue,
  softPanelWidth,
  type ChatPanelSide,
} from '@dudko.dev/agent-web-ui'
import { still } from './Reveal.js'

export interface ResizeHandleProps {
  side: ChatPanelSide
  /** The side panel it sizes (a child of the chat's root, as the handle is). */
  panel: RefObject<HTMLElement | null>
  /** The panel's id (`aria-controls`). */
  controls: string
  label: string
  /** A width was chosen (null: back to the default). */
  onWidth: (width: number | null) => void
}

const px = (value: string, fallback: number): number => {
  const n = Number.parseFloat(value)
  return Number.isFinite(n) ? n : fallback
}

/** The panel's width as CSS has it now. */
const widthOf = (panel: HTMLElement): number => px(getComputedStyle(panel).width, panel.offsetWidth)

/** +1 where moving right widens the panel. */
const directionOf = (panel: HTMLElement, side: ChatPanelSide): 1 | -1 =>
  (side === 'history') === (getComputedStyle(panel).direction !== 'rtl') ? 1 : -1

/** The narrowest and the widest it may be now: its own bounds, and the chat's column kept. */
const boundsOf = (panel: HTMLElement, side: ChatPanelSide): { min: number; max: number } => {
  const limits = CHAT_PANEL_LIMITS[side]
  const style = getComputedStyle(panel)
  const root = panel.parentElement
  let room =
    (root?.clientWidth ?? Infinity) -
    px(style.getPropertyValue('--awr-chat-min-width'), CHAT_COLUMN_MIN_WIDTH) -
    // Its line beside the chat.
    (panel.offsetWidth - widthOf(panel))
  for (const other of Array.from(root?.children ?? []))
    if (other !== panel && other.matches('.awr-chat__sidebar, .awr-chat__files'))
      room -= other.getBoundingClientRect().width
  const max = Math.floor(
    Math.max(0, Math.min(px(style.getPropertyValue(limits.maxVar), limits.max), room)),
  )
  const min = Math.min(Math.round(px(style.getPropertyValue(limits.minVar), limits.min)), max)
  return { min, max }
}

interface Drag {
  pointer: number
  x: number
  from: number
  at: number
  sign: 1 | -1
  min: number
  max: number
  gives: boolean
  /** The width set on the panel itself before the drag. */
  inline: string
  frame?: number
}

/**
 * The handle on a side panel's inner edge (a wide chat). Dragged, the edge is where the pointer
 * is, frame for frame - the width is set on the panel itself, nothing is re-rendered - and past a
 * bound it gives a little and stops. Arrow keys step it (Shift: further), Home / End go to the
 * bounds, Enter or a double click put the default back; those move there softly.
 */
export const ResizeHandle = ({ side, panel, controls, label, onWidth }: ResizeHandleProps) => {
  const handle = useRef<HTMLDivElement>(null)
  const badge = useRef<HTMLSpanElement>(null)
  const drag = useRef<Drag | undefined>(undefined)
  const settled = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const limits = CHAT_PANEL_LIMITS[side]

  const announce = () => {
    const p = panel.current
    const h = handle.current
    if (!p || !h || drag.current) return
    const { min, max } = boundsOf(p, side)
    h.setAttribute('aria-valuenow', String(Math.round(widthOf(p))))
    h.setAttribute('aria-valuemin', String(min))
    h.setAttribute('aria-valuemax', String(max))
  }

  useEffect(() => {
    announce()
    const p = panel.current
    if (!p || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(announce)
    observer.observe(p)
    if (p.parentElement) observer.observe(p.parentElement)
    return () => observer.disconnect()
  }, [side])

  useEffect(
    () => () => {
      clearTimeout(settled.current)
      if (drag.current?.frame !== undefined) cancelAnimationFrame(drag.current.frame)
      panel.current?.parentElement?.removeAttribute('data-awr-resizing')
    },
    [],
  )

  /** The next change of width moves there softly. */
  const settle = () => {
    const p = panel.current
    if (!p) return
    p.setAttribute('data-awr-settling', '')
    clearTimeout(settled.current)
    settled.current = setTimeout(() => p.removeAttribute('data-awr-settling'), 400)
  }

  const paint = () => {
    const d = drag.current
    const p = panel.current
    if (!d || !p) return
    d.frame = undefined
    p.style.setProperty(limits.width, `${d.at}px`)
    const shown = Math.round(clampPanelWidth(d.at, d.min, d.max))
    if (badge.current) badge.current.textContent = `${shown} px`
    handle.current?.setAttribute('aria-valuenow', String(shown))
  }

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    const p = panel.current
    if (e.button !== 0 || !p || drag.current) return
    e.preventDefault()
    e.currentTarget.focus({ preventScroll: true })
    e.currentTarget.setPointerCapture?.(e.pointerId)
    clearTimeout(settled.current)
    p.removeAttribute('data-awr-settling')
    const from = widthOf(p)
    drag.current = {
      pointer: e.pointerId,
      x: e.clientX,
      from,
      at: from,
      sign: directionOf(p, side),
      ...boundsOf(p, side),
      gives: !still(p),
      inline: p.style.getPropertyValue(limits.width),
    }
    p.parentElement?.setAttribute('data-awr-resizing', side)
    e.currentTarget.setAttribute('data-awr-dragging', '')
  }

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || e.pointerId !== d.pointer) return
    d.at = softPanelWidth(d.from + d.sign * (e.clientX - d.x), d.min, d.max, d.gives)
    d.frame ??= requestAnimationFrame(paint)
  }

  const onPointerEnd = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    const p = panel.current
    if (!d || e.pointerId !== d.pointer) return
    if (d.frame !== undefined) cancelAnimationFrame(d.frame)
    drag.current = undefined
    p?.parentElement?.removeAttribute('data-awr-resizing')
    e.currentTarget.removeAttribute('data-awr-dragging')
    if (!p) return
    // A drag that ends where it began chooses nothing, and leaves nothing of itself behind.
    if (d.at === d.from) {
      if (d.inline) p.style.setProperty(limits.width, d.inline)
      else p.style.removeProperty(limits.width)
      return announce()
    }
    const chosen = Math.round(clampPanelWidth(d.at, d.min, d.max))
    // Pulled past a bound, it goes back to it softly.
    if (Math.abs(chosen - d.at) >= 1) settle()
    p.style.setProperty(limits.width, panelWidthValue(side, chosen))
    onWidth(chosen)
    announce()
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const p = panel.current
    if (!p) return
    const { min, max } = boundsOf(p, side)
    const step = (e.shiftKey ? 64 : 16) * directionOf(p, side)
    let next: number | null
    if (e.key === 'ArrowRight') next = widthOf(p) + step
    else if (e.key === 'ArrowLeft') next = widthOf(p) - step
    else if (e.key === 'Home') next = min
    else if (e.key === 'End') next = max
    else if (e.key === 'Enter') next = null
    else return
    e.preventDefault()
    settle()
    onWidth(next === null ? null : Math.round(clampPanelWidth(next, min, max)))
  }

  return (
    <div
      ref={handle}
      className={`awr-chat__resize awr-chat__resize--${side}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-controls={controls}
      tabIndex={0}
      onFocus={announce}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onLostPointerCapture={onPointerEnd}
      onKeyDown={onKeyDown}
      onDoubleClick={() => {
        settle()
        onWidth(null)
      }}
    >
      <span ref={badge} className="awr-chat__resize-badge" aria-hidden="true" />
    </div>
  )
}
