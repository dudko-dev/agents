/**
 * The chat's height: the window it is really shown in. Two things make that differ from what CSS
 * gives it (`html { height: var(--app-height, 100dvh) }`, app.css):
 *
 * - An on-screen keyboard. On a phone it does not resize the page (iOS never; Chrome on Android
 *   since 108): it covers the bottom of it, and the browser pans the page up to show the field -
 *   the header goes off the top and comes back with a gap. So the chat is given the height that
 *   is really visible: the header stays, the composer sits on the keyboard.
 * - The status bar of the installed app on an iPhone. The page starts BELOW the bar (index.html:
 *   `apple-mobile-web-app-status-bar-style` is `black`, no top inset), and - our reading of what
 *   was reported, not a measurement: no browser here runs iOS - `100dvh` there is the whole
 *   screen, taller than the window by the bar. The document then hangs below the window, the
 *   bottom of the composer is cut off, and when iOS pans the page to show it the header goes under
 *   the bar. So, drawn below the bar and taller than the window, the chat is fitted to the
 *   window. Drawn UNDER the bar (a copy added while the style was `black-translucent`: a top
 *   inset) `100dvh` is the screen and right, and is kept.
 */

export interface ViewportMeasure {
  /** The layout viewport's height (`window.innerHeight`): the window. */
  layout: number
  /** The visual viewport's height and scale (`window.visualViewport`). */
  visual: number
  scale: number
  /** What `100dvh` is, in px (the height app.css gives the document); none without `dvh`. */
  dynamic?: number
  /** `env(safe-area-inset-top)` in px: 0 when the page is drawn below the status bar. */
  insetTop?: number
}

/** Less than this of the window covered is not a keyboard (a toolbar, rounding). */
export const KEYBOARD_MIN_PX = 120

/**
 * The height to give the app, or `undefined` to leave it to CSS (`100dvh`):
 * - a keyboard covers the page (the visual viewport shorter than the layout one by a keyboard's
 *   worth, the page not zoomed - a pinch also makes the visual viewport smaller): what is visible;
 * - else, drawn below the status bar (no top inset) and `100dvh` taller than the window: the
 *   window. A pinch-zoom does not change the window, so the fit stays while zoomed.
 */
export const appHeightOf = ({
  layout,
  visual,
  scale,
  dynamic,
  insetTop = 0,
}: ViewportMeasure): number | undefined => {
  if (Math.abs(scale - 1) < 0.01 && layout - visual > KEYBOARD_MIN_PX) return Math.round(visual)
  if (dynamic !== undefined && insetTop < 0.5 && dynamic - layout >= 0.5) return Math.floor(layout)
  return undefined
}

export interface WindowMeasure {
  /** `window.scrollY`. */
  scrollY: number
  /** `visualViewport.offsetTop` and `.scale`. */
  offsetTop: number
  scale: number
}

/**
 * Whether the window has been moved off the top while the chat is on the screen - and should be
 * put back. With the chat fitted to the window there is nothing to move it by; this is the
 * backstop for what the fit does not foresee (a pan iOS leaves after a keyboard, a browser that
 * reports a height we do not fit). A pinch-zoom (the person looking closer) is left be.
 */
export const windowMovedOf = ({ scrollY, offsetTop, scale }: WindowMeasure): boolean =>
  Math.abs(scale - 1) < 0.01 && (Math.abs(scrollY) >= 0.5 || Math.abs(offsetTop) >= 0.5)

/** Fit the chat again now (the chat route calls it as it appears and as it goes). */
let refit = () => {}
export const refitViewport = (): void => refit()

/**
 * Follow the window while the chat is on the screen (the pages - settings, onboarding - scroll as
 * documents and are left to the browser: no fit, no scroll put back). Returns the way to stop.
 */
export const watchViewport = (): (() => void) => {
  const viewport = typeof window === 'undefined' ? undefined : window.visualViewport
  if (!viewport) return () => {}
  const root = document.documentElement
  // What `100dvh` and the top inset are, read from an element that has them (app.css).
  const probe = document.createElement('div')
  probe.className = 'viewport-probe'
  probe.setAttribute('aria-hidden', 'true')
  document.body.append(probe)
  const apply = () => {
    const chat = Boolean(document.querySelector('.app'))
    const probed = getComputedStyle(probe)
    const dynamic = parseFloat(probed.height)
    const height = chat
      ? appHeightOf({
          layout: window.innerHeight,
          visual: viewport.height,
          scale: viewport.scale,
          dynamic: Number.isFinite(dynamic) && dynamic > 0 ? dynamic : undefined,
          insetTop: parseFloat(probed.paddingTop) || 0,
        })
      : undefined
    if (height === undefined) root.style.removeProperty('--app-height')
    else root.style.setProperty('--app-height', `${height}px`)
    // The backstop: the browser panned the page to show a field - or left it panned when the
    // keyboard went. The chat is fitted to what is visible, so it goes back to the top.
    if (
      chat &&
      windowMovedOf({
        scrollY: window.scrollY,
        offsetTop: viewport.offsetTop,
        scale: viewport.scale,
      })
    )
      window.scrollTo(0, 0)
  }
  viewport.addEventListener('resize', apply)
  viewport.addEventListener('scroll', apply)
  window.addEventListener('resize', apply)
  window.addEventListener('scroll', apply, { passive: true })
  refit = apply
  apply()
  return () => {
    viewport.removeEventListener('resize', apply)
    viewport.removeEventListener('scroll', apply)
    window.removeEventListener('resize', apply)
    window.removeEventListener('scroll', apply)
    refit = () => {}
    probe.remove()
    root.style.removeProperty('--app-height')
  }
}
