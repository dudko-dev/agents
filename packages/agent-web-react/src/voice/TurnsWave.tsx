import { useEffect, useRef } from 'react'
import { cx, type VoiceLevels } from './shared.js'

/**
 * Whose turn the wave shows: `'person'` - level bars of the microphone; `'answer'` - flowing lines
 * while an answer is read; `'work'` - running dots while the agent works.
 */
export type TurnsWaveKind = 'person' | 'answer' | 'work'

export interface TurnsWaveProps {
  kind: TurnsWaveKind
  /** The microphone's level, frame by frame (the bars). */
  levels?: VoiceLevels
  className?: string
}

/** The bars' pitch, and how often one is added. */
const PITCH = 7
const BAR_MS = 100
/** Half the height of a bar in silence. */
const QUIET = 2.5

const LINES = [
  { k: 0.052, v: 5.2, a: 1, width: 2.6, alpha: 1 },
  { k: 0.083, v: 6.6, a: 0.66, width: 1.8, alpha: 0.6 },
  { k: 0.031, v: 3.9, a: 0.82, width: 1.6, alpha: 0.35 },
]

/** A request to stop moving, of the device or of the chat (`motion`). */
const stillness = (el: HTMLElement): boolean =>
  Boolean(el.closest('[data-awr-motion="none"], [data-awr-motion="reduced"]')) ||
  (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)

/** The wave of voice turn by turn: a picture only, the state is said in words beside it. */
export const TurnsWave = ({ kind, levels, className }: TurnsWaveProps) => {
  const ref = useRef<HTMLCanvasElement>(null)
  // What was heard, newest last; it outlives a change of kind, so the bars do not start empty.
  const heard = useRef<number[]>([])
  const loud = useRef(0)

  useEffect(
    () =>
      levels?.((level) => {
        loud.current = Math.max(loud.current, level)
      }),
    [levels],
  )

  useEffect(() => {
    const canvas = ref.current
    const c = canvas?.getContext?.('2d')
    if (!canvas || !c) return
    const still = stillness(canvas)
    let frame = 0
    let since = performance.now()
    let now = 0
    const draw = (time: number) => {
      const dpr = window.devicePixelRatio || 1
      const w = canvas.clientWidth
      const h = canvas.clientHeight
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr)
        canvas.height = Math.round(h * dpr)
      }
      c.setTransform(dpr, 0, 0, dpr, 0, 0)
      c.clearRect(0, 0, w, h)
      const color = getComputedStyle(canvas).color
      c.fillStyle = color
      c.strokeStyle = color
      c.lineCap = 'round'
      const mid = h / 2
      const dot = (x: number, r: number, alpha: number) => {
        c.globalAlpha = alpha
        c.beginPath()
        c.arc(x, mid, r, 0, Math.PI * 2)
        c.fill()
      }
      const t = time / 1000
      if (still) {
        // An even dotted line: nothing runs.
        for (let x = 4; x < w; x += 9) dot(x, 1.8, kind === 'work' ? 0.45 : 0.85)
      } else if (kind === 'person') {
        if (time - since >= BAR_MS) {
          heard.current.push(now)
          heard.current.splice(0, heard.current.length - Math.ceil(w / PITCH) - 1)
          since = time
          now = 0
        }
        now = Math.max(now, loud.current)
        loud.current *= 0.8
        const shift = Math.min(1, (time - since) / BAR_MS) * PITCH
        c.lineWidth = 3
        for (let i = 0, x = w - 3; x > 0; i++, x = w - 3 - (i - 1) * PITCH - shift) {
          const level = i === 0 ? now : (heard.current[heard.current.length - i] ?? 0)
          // A silent bar stays a short bar, never a dot: dots are the agent at work.
          const half = Math.max(QUIET, level * (mid - 3))
          // The oldest fade out to the left.
          c.globalAlpha = 0.3 + 0.7 * Math.min(1, x / (w * 0.55))
          c.beginPath()
          c.moveTo(x, mid - half)
          c.lineTo(x, mid + half)
          c.stroke()
        }
      } else if (kind === 'work') {
        const centre = ((t * 0.55) % 1) * (w + 120) - 60
        for (let x = 4; x < w; x += 9) {
          const near = Math.max(0, 1 - Math.abs(x - centre) / 55)
          dot(x, 1.6 + near * 2.2, 0.3 + near * 0.7)
        }
      } else {
        // The voice that reads gives no level: the line's swell is made up.
        const swell = 0.55 + 0.45 * Math.abs(Math.sin(t * 2.3) * 0.7 + Math.sin(t * 5.3) * 0.3)
        for (const line of LINES) {
          c.globalAlpha = line.alpha
          c.lineWidth = line.width
          c.beginPath()
          for (let x = 2; x <= w - 2; x += 2) {
            const envelope = Math.sin((Math.PI * x) / w)
            const y =
              mid + Math.sin(x * line.k - t * line.v) * envelope * swell * line.a * (mid - 3)
            if (x === 2) c.moveTo(x, y)
            else c.lineTo(x, y)
          }
          c.stroke()
        }
      }
      // A still picture is drawn again only when the box changes (below).
      if (!still) frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    const watch =
      still && typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => (frame = requestAnimationFrame(draw)))
        : undefined
    watch?.observe(canvas)
    return () => {
      cancelAnimationFrame(frame)
      watch?.disconnect()
    }
  }, [kind])

  return (
    <canvas
      ref={ref}
      className={cx('awr-turnswave', className)}
      data-wave={kind}
      aria-hidden="true"
    />
  )
}
