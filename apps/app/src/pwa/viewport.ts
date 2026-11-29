/**
 * The height left for the app above an on-screen keyboard. On a phone the keyboard does not
 * resize the page (iOS never; Chrome on Android since 108): it covers the bottom of it, and the
 * browser pans the page up to show the field - the header goes off the top and comes back with a
 * gap. So the chat is given the height that is really visible (`--app-height`, read by
 * `html` in app.css): the header stays, the composer sits on the keyboard.
 */

export interface ViewportMeasure {
  /** The layout viewport's height (`window.innerHeight`). */
  layout: number
  /** The visual viewport's height and scale (`window.visualViewport`). */
  visual: number
  scale: number
}

/** Less than this of the window covered is not a keyboard (a toolbar, rounding). */
export const KEYBOARD_MIN_PX = 120

/**
 * The height to give the app, or `undefined` to leave it to CSS: only when a keyboard covers the
 * page - the visual viewport is shorter than the layout one by a keyboard's worth, and the page
 * is not zoomed (a pinch also makes the visual viewport smaller, and is not a keyboard).
 */
export const appHeightOf = ({ layout, visual, scale }: ViewportMeasure): number | undefined =>
  Math.abs(scale - 1) < 0.01 && layout - visual > KEYBOARD_MIN_PX ? Math.round(visual) : undefined

/**
 * Follow the visual viewport while the chat is on the screen (the pages - settings, onboarding -
 * scroll as documents and are left to the browser). Returns the way to stop.
 */
export const watchViewport = (): (() => void) => {
  const viewport = typeof window === 'undefined' ? undefined : window.visualViewport
  if (!viewport) return () => {}
  const root = document.documentElement
  const apply = () => {
    const height = document.querySelector('.app')
      ? appHeightOf({ layout: window.innerHeight, visual: viewport.height, scale: viewport.scale })
      : undefined
    if (height === undefined) {
      root.style.removeProperty('--app-height')
      return
    }
    root.style.setProperty('--app-height', `${height}px`)
    // The browser has panned the page to show the field; with the app fitted, nothing is hidden.
    if (window.scrollY !== 0 || viewport.offsetTop !== 0) window.scrollTo(0, 0)
  }
  viewport.addEventListener('resize', apply)
  viewport.addEventListener('scroll', apply)
  apply()
  return () => {
    viewport.removeEventListener('resize', apply)
    viewport.removeEventListener('scroll', apply)
    root.style.removeProperty('--app-height')
  }
}
