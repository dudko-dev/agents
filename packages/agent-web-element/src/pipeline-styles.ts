/**
 * `<dd-pipeline-editor>`'s CSS: the ui package's `pipeline.css` in the element's shadow root, with
 * its THEME TOKENS moved to the host - as the chat's are (`shadowChatCss`): a declaration on
 * `.awr-pipeline` inside the root would hide what a page sets on the element (an inherited value
 * never beats a declaration), so a page's `dd-pipeline-editor { --awr-accent: … }` would do
 * nothing. The sheet's three token rules (light, the device's dark scheme, a forced dark) become
 * `:host`, `:host(:not([theme='light']))` in the media query and `:host([theme='dark'])`; what is
 * not a token stays on its selector. A sheet without exactly those three rules is refused: the
 * build would ship an editor that ignores the page's colours.
 */
import pipelineCss from 'virtual:awr-pipeline-css'

/** The ui package's `pipeline.css` as text (read at build time), before `shadowPipelineCss`. */
export const PIPELINE_CSS: string = pipelineCss

const SCOPE = ':where(.awr-pipeline, .awr-canvas:not(.awr-pipeline .awr-canvas))'
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const TOKEN_RULE = new RegExp(
  `${escape(SCOPE)}(:not\\(\\[data-awr-theme='light'\\]\\)|\\[data-awr-theme='dark'\\])?\\s*\\{([^{}]*)\\}`,
  'g',
)

const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')

/** `pipeline.css` for a shadow root: the tokens on the host (see above). Throws on another sheet. */
export const shadowPipelineCss = (sheet: string): string => {
  let found = 0
  const out = sheet.replace(TOKEN_RULE, (_rule, variant: string | undefined, body: string) => {
    found += 1
    const decls = stripComments(body)
      .split(';')
      .map((d) => d.trim())
      .filter(Boolean)
    const tokens = decls.filter((d) => d.startsWith('--awr-')).map((d) => `  ${d};`)
    const rest = decls.filter((d) => !d.startsWith('--awr-')).map((d) => `  ${d};`)
    const host = !variant
      ? ':host'
      : variant.startsWith(':not')
        ? ":host(:not([theme='light']))"
        : ":host([theme='dark'])"
    const scheme = !variant ? '  color-scheme: light;' : '  color-scheme: dark;'
    const own = `${host} {\n${tokens.join('\n')}\n${scheme}\n}`
    return rest.length ? `${own}\n${SCOPE} {\n${rest.join('\n')}\n}` : own
  })
  if (found !== 3) {
    throw new Error(`pipeline.css has ${found} token rules, not the 3 the element expects`)
  }
  return out
}

/** The host and the root the editor is drawn in. */
export const pipelineHostCss = (): string => `
:host {
  display: block;
  position: relative;
  height: 560px;
  min-height: 0;
  max-width: 100%;
  box-sizing: border-box;
}
:host([hidden]) {
  display: none;
}
:where(*, *::before, *::after) {
  box-sizing: border-box;
}
.awr-element__root {
  display: flex;
  height: 100%;
  width: 100%;
  min-width: 0;
  font-style: normal;
  font-weight: normal;
  letter-spacing: normal;
  text-transform: none;
  text-indent: 0;
  text-align: start;
  white-space: normal;
}
.awr-element__root > .awr-pipeline {
  flex: 1 1 auto;
  min-width: 0;
}
`

const sheets = new WeakMap<Document, CSSStyleSheet[] | string>()

/** Puts the editor's CSS into its shadow root: one constructed sheet per document, else a <style>. */
export const adoptPipelineStyles = (root: ShadowRoot): void => {
  const doc = root.ownerDocument
  let made = sheets.get(doc)
  if (!made) {
    const css = [shadowPipelineCss(PIPELINE_CSS), pipelineHostCss()]
    const view = doc.defaultView as (Window & typeof globalThis) | null
    made = css.join('\n')
    if (view && 'adoptedStyleSheets' in root && typeof view.CSSStyleSheet === 'function') {
      try {
        made = css.map((text) => {
          const sheet = new view.CSSStyleSheet()
          sheet.replaceSync(text)
          return sheet
        })
      } catch {
        // A <style> element below.
      }
    }
    sheets.set(doc, made)
  }
  if (typeof made === 'string') {
    if (root.querySelector('style[data-awr-element]')) return
    const style = doc.createElement('style')
    style.setAttribute('data-awr-element', 'pipeline')
    style.textContent = made
    root.prepend(style)
    return
  }
  const own = made
  if (!own.every((s) => root.adoptedStyleSheets.includes(s))) {
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, ...own]
  }
}
