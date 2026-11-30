/**
 * The chat inside an open shadow root, for the `shadow` Playwright project (playwright.config.ts).
 *
 * Two init scripts, run in every page of a test before the page's own scripts:
 *
 * - `domHelpers` (both projects): `window.e2eDom`, the page-side reads a spec makes about focus
 *   and what is on top, looked for through open shadow roots. In the light DOM each answers what
 *   the `document` call it stands for did (`active()` is `document.activeElement`, …), so the
 *   light-DOM project tests exactly what it tested before.
 * - `shadowBoot` (the `shadow` project only): the demo, unchanged - the same production build,
 *   the same server and origin - but mounted inside an open shadow root. The demo's `main.tsx`
 *   renders into `document.getElementById('root')`; here that call answers a `#root` INSIDE a
 *   shadow root attached to the page's `#root`, and the page's stylesheets (the demo's CSS, the
 *   package's `styles.css` in it) are adopted there - `:root` read as `:host`, which is how a host
 *   page themes a component. Nothing of the chat is in the document any more: seen from it, the
 *   whole chat is one element. The fixture pages (`e2e/fixtures/*-page.ts`) read
 *   `__AWR_SHADOW__` and mount in a shadow root the same way (`fixtures/mount.ts`).
 *
 * Test-only: never part of the demo, the site or a package. Playwright's CSS and role locators
 * pierce open shadow roots, so a spec's locators are the same in both projects.
 */

declare global {
  interface Window {
    __AWR_SHADOW__?: boolean
    e2eDom: E2eDom
  }
}

export interface E2eDom {
  /** The page runs the chat in a shadow root. */
  shadow: boolean
  /** The element that has the focus, through open shadow roots (`document.activeElement`). */
  active: () => Element | null
  /** What is on top at a point, through open shadow roots (`document.elementFromPoint`). */
  at: (x: number, y: number) => Element | null
  /** Every element matching `selector` in the document and its open shadow roots. */
  all: (selector: string) => Element[]
  /** The page's markup, its open shadow roots' with it (`document.documentElement.outerHTML`). */
  html: () => string
  /** The page's text, its open shadow roots' with it (`document.body.innerText`). */
  text: () => string
}

/** Page side. Self-contained: Playwright sends its source to the page. */
export const domHelpers = (): void => {
  const roots = (): (Document | ShadowRoot)[] => {
    const out: (Document | ShadowRoot)[] = [document]
    for (let i = 0; i < out.length; i++) {
      for (const el of out[i].querySelectorAll('*')) if (el.shadowRoot) out.push(el.shadowRoot)
    }
    return out
  }
  const helpers: E2eDom = {
    get shadow() {
      return Boolean(window.__AWR_SHADOW__)
    },
    active: () => {
      let a = document.activeElement
      while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement
      return a
    },
    at: (x, y) => {
      let hit = document.elementFromPoint(x, y)
      while (hit?.shadowRoot) {
        const inner = hit.shadowRoot.elementFromPoint(x, y)
        if (!inner || inner === hit || !hit.shadowRoot.contains(inner)) break
        hit = inner
      }
      return hit
    },
    all: (selector) => roots().flatMap((r) => [...r.querySelectorAll(selector)]),
    html: () =>
      [
        document.documentElement.outerHTML,
        ...roots()
          .slice(1)
          .map((r) => (r as ShadowRoot).innerHTML),
      ].join('\n'),
    text: () =>
      [
        document.body.innerText,
        ...roots()
          .slice(1)
          .flatMap((r) => [...r.children].map((c) => (c as HTMLElement).innerText ?? '')),
      ].join('\n'),
  }
  Object.defineProperty(window, 'e2eDom', { value: helpers, configurable: true })
}

/** Page side, the `shadow` project. Self-contained: Playwright sends its source to the page. */
export const shadowBoot = (): void => {
  // The page itself only: never a frame (an MCP App, the sandboxed preview).
  if (window.top !== window) return
  window.__AWR_SHADOW__ = true
  const sheetOf = (css: string): CSSStyleSheet | undefined => {
    try {
      const sheet = new CSSStyleSheet()
      // A host page themes a component on its host: `:root` rules reach it as `:host` ones.
      sheet.replaceSync(css.replace(/:root\b/g, ':host'))
      return sheet
    } catch {
      return undefined
    }
  }
  const textOf = (sheet: CSSStyleSheet | null): string | undefined => {
    try {
      return sheet ? [...sheet.cssRules].map((r) => r.cssText).join('\n') : undefined
    } catch {
      return undefined
    }
  }
  const adoptPageStyles = (shadow: ShadowRoot): void => {
    const add = (sheet: CSSStyleSheet | null) => {
      const css = textOf(sheet)
      const own = css === undefined ? undefined : sheetOf(css)
      if (own) shadow.adoptedStyleSheets = [...shadow.adoptedStyleSheets, own]
    }
    for (const sheet of document.styleSheets) add(sheet)
    // A stylesheet the page adds later (a lazily loaded chunk's CSS) is adopted too.
    new MutationObserver((records) => {
      for (const r of records) {
        for (const node of r.addedNodes) {
          if (node instanceof HTMLLinkElement && node.rel === 'stylesheet') {
            node.addEventListener('load', () => add(node.sheet), { once: true })
          } else if (node instanceof HTMLStyleElement) {
            queueMicrotask(() => add(node.sheet))
          }
        }
      }
    }).observe(document.head, { childList: true })
  }
  const real = Document.prototype.getElementById
  let inner: HTMLElement | null = null
  Document.prototype.getElementById = function (this: Document, id: string) {
    const found = real.call(this, id)
    if (this !== document || id !== 'root' || !found) return found
    if (!inner) {
      const shadow = found.attachShadow({ mode: 'open' })
      adoptPageStyles(shadow)
      inner = document.createElement('div')
      inner.id = 'root'
      shadow.append(inner)
    }
    return inner
  }
}
