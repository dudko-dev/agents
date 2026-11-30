/**
 * Where a fixture page mounts what it shows: in the document (the light-DOM project), or inside
 * an open shadow root with the package's `styles.css` adopted there (the `shadow` project, which
 * sets `__AWR_SHADOW__` before the page's script runs - `e2e/shadow.ts`).
 */

const inShadow = Boolean((globalThis as { __AWR_SHADOW__?: boolean }).__AWR_SHADOW__)
const sheets: CSSStyleSheet[] = []

/** The page's stylesheet: in the document's head, or adopted by every shadow root mounted. */
export const addStyles = (css: string): void => {
  if (!inShadow) {
    const style = document.createElement('style')
    style.textContent = css
    document.head.appendChild(style)
    return
  }
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(css)
  sheets.push(sheet)
}

/**
 * A fresh element `#id` (the one before removed) at the end of the body - inside the open shadow
 * root of a `#id-host` element in the `shadow` project.
 */
export const mountPoint = (id: string): HTMLElement => {
  document.getElementById(id)?.remove()
  document.getElementById(`${id}-host`)?.remove()
  const el = document.createElement('div')
  el.id = id
  if (!inShadow) {
    document.body.appendChild(el)
    return el
  }
  const host = document.createElement('div')
  host.id = `${id}-host`
  const shadow = host.attachShadow({ mode: 'open' })
  shadow.adoptedStyleSheets = sheets
  shadow.append(el)
  document.body.appendChild(host)
  return el
}
