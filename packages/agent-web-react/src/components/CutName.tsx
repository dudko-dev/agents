import { useEffect, useLayoutEffect, useRef } from 'react'
import { cutName } from '@dudko.dev/agent-web-ui'

// useLayoutEffect warns during SSR; nothing is measured on a server anyway.
const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

export interface NameCutter {
  /** Watch a name's element (`data-name`) for its width; returns how to stop. */
  watch: (el: HTMLElement) => () => void
}

/**
 * Cuts the names that do not fit in their middle (`data-cut`, drawn by the stylesheet), as their
 * boxes change width. One ResizeObserver for a whole list, which hands over the widths itself;
 * the text is measured on a canvas, so no row reads its layout, and a row is written only when
 * what it shows changes. While the width keeps changing (a panel dragged) only the rows in sight
 * are done; the rest once it rests, or as they come into sight. Without a ResizeObserver or a
 * canvas the stylesheet cuts at the end.
 */
export const createNameCutter = (): NameCutter => {
  const watched = new Set<HTMLElement>()
  /** Rows out of sight, and the widths those among them have not been cut for yet. */
  const away = new Set<Element>()
  const owed = new Map<HTMLElement, number>()
  const widths = new Map<string, number>()
  let observer: ResizeObserver | undefined
  let sight: IntersectionObserver | undefined
  let rest: ReturnType<typeof setTimeout> | undefined
  let context: CanvasRenderingContext2D | null | undefined
  let font = ''

  const cut = (rows: [HTMLElement, number][]) => {
    if (rows.length === 0) return
    context ??= document.createElement('canvas').getContext('2d')
    const canvas = context
    if (!canvas) return
    // One look at the style for the list: its names share one font.
    const style = getComputedStyle(rows[0]![0])
    const next = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
    const spacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing
    if (`${next} ${spacing}` !== font) {
      font = `${next} ${spacing}`
      widths.clear()
    }
    canvas.font = next
    if ('letterSpacing' in canvas) canvas.letterSpacing = spacing
    const measure = (text: string): number => {
      let width = widths.get(text)
      if (width === undefined) {
        if (widths.size > 20_000) widths.clear()
        width = canvas.measureText(text).width
        widths.set(text, width)
      }
      return width
    }
    for (const [el, width] of rows) {
      owed.delete(el)
      const name = el.dataset.name ?? ''
      // (A pixel to spare: the canvas and the page may round a line apart.)
      const shown = cutName(name, width - 1, measure)
      if (shown === name) delete el.dataset.cut
      else if (el.dataset.cut !== shown) el.dataset.cut = shown
    }
  }

  const resized = (entries: ResizeObserverEntry[]) => {
    const now: [HTMLElement, number][] = []
    for (const { target, contentRect } of entries) {
      const el = target as HTMLElement
      if (contentRect.width <= 0) continue
      if (away.has(el)) owed.set(el, contentRect.width)
      else now.push([el, contentRect.width])
    }
    cut(now)
    clearTimeout(rest)
    if (owed.size > 0) rest = setTimeout(() => cut(Array.from(owed)), 150)
  }

  const sighted = (entries: IntersectionObserverEntry[]) => {
    const come: [HTMLElement, number][] = []
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) {
        away.add(target)
        continue
      }
      away.delete(target)
      const width = owed.get(target as HTMLElement)
      if (width !== undefined) come.push([target as HTMLElement, width])
    }
    cut(come)
  }

  // A font that arrived changes every width: each row is looked at again.
  const again = () => {
    widths.clear()
    for (const el of watched) {
      observer?.unobserve(el)
      observer?.observe(el)
    }
  }

  return {
    watch: (el) => {
      if (typeof ResizeObserver === 'undefined') return () => {}
      if (!observer) {
        observer = new ResizeObserver(resized)
        if (typeof IntersectionObserver !== 'undefined') sight = new IntersectionObserver(sighted)
        document.fonts?.addEventListener('loadingdone', again)
      }
      watched.add(el)
      observer.observe(el)
      sight?.observe(el)
      return () => {
        watched.delete(el)
        away.delete(el)
        owed.delete(el)
        observer?.unobserve(el)
        sight?.unobserve(el)
        if (watched.size > 0) return
        clearTimeout(rest)
        observer?.disconnect()
        sight?.disconnect()
        observer = undefined
        sight = undefined
        document.fonts?.removeEventListener('loadingdone', again)
      }
    },
  }
}

/**
 * A file's name in a row: whole while it fits, else cut in its middle with its end and extension
 * kept. The page's text is the whole name either way.
 */
export const CutName = ({ name, cutter }: { name: string; cutter: NameCutter }) => {
  const ref = useRef<HTMLSpanElement>(null)
  useIsoLayoutEffect(() => (ref.current ? cutter.watch(ref.current) : undefined), [cutter, name])
  return (
    <span ref={ref} className="awr-filelist__path awr-filelist__name" dir="auto" data-name={name}>
      <span className="awr-filelist__full">{name}</span>
    </span>
  )
}
