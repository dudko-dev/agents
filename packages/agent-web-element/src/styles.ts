/**
 * The element's CSS: the chat's own stylesheet (`@dudko.dev/agent-web-ui/styles.css`, read as
 * text at build time) and the few rules of the element itself, put into the document once - so a
 * page needs the tag and nothing else.
 *
 * The chat lives in the page's DOM (no shadow root: see the README, "Light DOM, and why"), so its
 * CSS is the page's CSS. Every selector of it is under an `awr-` class or the element's own tag:
 * nothing here styles the page (`tests/styles.test.ts` reads every selector).
 *
 * Where: a constructed stylesheet adopted by the document (`document.adoptedStyleSheets`) - it
 * comes AFTER the page's own sheets, so where a page's rule and the chat's are equally specific,
 * the chat's wins inside the chat; a page with `style-src` limits needs no `'unsafe-inline'` for it.
 * Without constructed sheets, a `<style>` element at the end of `<head>`.
 */
import chatCss from 'virtual:awr-chat-css'
import iconShapes from 'virtual:awr-icon-geometry'

/**
 * The element's own rules for `tag`, after the chat's.
 *
 * - The element is a block with a height of its own (a page sizes it with any rule: these are
 *   `:where()`, no weight), and the chat fills it.
 * - Protection from the page's own rules, inside the chat only: a page that styles every
 *   `button`, `input`, `textarea`, `p`, `ul` … by tag (`button { … }`, `* { all: revert }`, a CSS
 *   reset) would reach into the chat, which lives in the page's DOM. The chat's classes win over a
 *   tag rule by weight already; what they do not set, the tag rule would. So each of those elements
 *   inside the chat is first put back to what the browser alone draws (`all: revert`) at the weight
 *   of TWO tags (`dd-agent-chat button`: more than a page's `button`, less than any class), and the
 *   chat's own rules then apply as on a page with no CSS - but `box-sizing: border-box`, the
 *   box the chat is made for (the demo's and the app's `* { box-sizing: border-box }`). Left alone: SVG and its shapes and
 *   `iframe` (`revert` drops presentation attributes - `width`, `fill`, `d`), and the page's own
 *   nodes in a slot or a tool card (the page's rules are meant for them).
 *   `revert` drops the `hidden` attribute's `display: none` too (Chromium maps it as a
 *   presentation hint): `[hidden]` is hidden again, `!important`.
 *   The inherited properties the chat does not set itself (letter spacing, text transform, …) are
 *   set on its root, so a page's `body { letter-spacing: 2px }` stays outside.
 *   A page rule with a class or an id in it (`.page button`) is stronger and still reaches in -
 *   style the page by its own classes, or scope page-wide tag rules to the page's parts.
 * - The theme tokens' rule of the chat's sheet (`:where(.awr-chat, .awr-theme)`: colour and font)
 *   and its Markdown (`:where(.awr-md …)`) have no weight (a React host's own rules win there, by
 *   design); in the element they are given a class's weight / the tag's, so the reset above and a
 *   page's tag rules do not undo them. A page sets the tokens as on any chat: on `.awr-chat`
 *   (`dd-agent-chat .awr-chat { --awr-accent: … }`).
 */
export const elementCss = (tag: string): string => {
  const t = cssIdent(tag)
  return `
:where(${t}) {
  display: block;
  position: relative;
  height: 560px;
  min-height: 0;
  max-width: 100%;
  box-sizing: border-box;
}
${t} :is(${RESET_TAGS}):not(:where(${PAGE_CONTENT})) {
  all: revert;
  box-sizing: border-box;
}
${t} [hidden]:not(:where(${PAGE_CONTENT})) {
  display: none !important;
}
${t} > .awr-element__root {
  display: block;
  height: 100%;
  width: 100%;
  min-width: 0;
  font-style: normal;
  font-variant: normal;
  font-weight: normal;
  letter-spacing: normal;
  word-spacing: normal;
  text-transform: none;
  text-indent: 0;
  text-align: start;
  text-shadow: none;
  white-space: normal;
  cursor: auto;
  visibility: visible;
}
${t} > .awr-element__root > .awr-chat {
  height: 100%;
  max-width: 100%;
}
:where(${t}) :is(.awr-chat, .awr-theme) {
  color: var(--awr-fg);
  font-family: var(--awr-font);
}
${t} .awr-element__slot,
${t} .awr-element__node {
  display: contents;
}
${svgCss(t)}
${scopeMarkdown(chatCss, t)}
`
}

/**
 * The chat's icons against a page's `svg { … }` / `path { … }` rules (`svg { fill: currentColor;
 * display: block; max-width: 100% }` is in many resets). An icon is sized and painted by its
 * presentation attributes (`width="16"`, `fill="none"`, `stroke="currentColor"`), which every
 * page rule outweighs - and which `revert` would drop. So the values the icons carry are said
 * again in CSS, matched by the attribute (`svg[width="16"]`: a class's weight, under any rule of
 * the chat's own that names a class and a tag), and a shape without a paint attribute of its own
 * inherits its icon's. The rest of the box (display, margins, max sizes) as the browser draws it.
 */
const svgCss = (t: string): string => {
  const not = `:not(:where(${PAGE_CONTENT}))`
  const rules = [
    `${t} svg${not} { display: inline; float: none; margin: 0; padding: 0; border: 0; max-width: none; max-height: none; min-width: 0; min-height: 0; vertical-align: baseline; }`,
  ]
  for (let n = 6; n <= 32; n += 1) {
    rules.push(`${t} svg[width="${n}"]${not} { width: ${n}px; }`)
    rules.push(`${t} svg[height="${n}"]${not} { height: ${n}px; }`)
  }
  for (const [attr, values] of Object.entries(SVG_PAINT)) {
    for (const value of values)
      rules.push(
        `${t} svg [${attr}="${value}"]${not}, ${t} svg[${attr}="${value}"]${not} { ${attr}: ${value}; }`,
      )
    rules.push(
      `${t} svg :is(${SVG_SHAPES}):not([${attr}], :where(${PAGE_CONTENT})) { ${attr}: inherit; }`,
    )
  }
  // Their geometry: a page's `* { all: revert }` drops it (`d`, `cx`, `width`, … are CSS
  // properties drawn from the attributes); each value the icons use, said again.
  for (const [shape, attr, value] of ICON_SHAPES) {
    const v = cssString(value)
    const css = attr === 'd' ? `path(${v})` : `${Number(value)}px`
    if (attr !== 'd' && !Number.isFinite(Number(value))) continue
    rules.push(`${t} svg ${shape}[${attr}=${v}]${not} { ${attr}: ${css}; }`)
  }
  return rules.join('\n')
}

/** The shapes of the React package's icons (read off its build: tsup.config.ts). */
export const ICON_SHAPES: readonly [string, string, string][] = iconShapes

/** A CSS string literal. */
const cssString = (value: string): string =>
  `"${value.replace(/[\\"]/g, '\\$&').replace(/\n/g, ' ')}"`

/** The paint attributes the chat's icons use, and their values. */
const SVG_PAINT: Record<string, string[]> = {
  fill: ['none', 'currentColor'],
  stroke: ['none', 'currentColor'],
  'stroke-width': ['1', '1.5', '1.75', '2', '2.5', '3'],
  'stroke-linecap': ['round', 'butt', 'square'],
  'stroke-linejoin': ['round', 'miter', 'bevel'],
}
const SVG_SHAPES = 'path, rect, circle, ellipse, line, polyline, polygon, g'

/** The page's own nodes in the chat (slots, tool cards): the reset leaves them alone. */
const PAGE_CONTENT = '.awr-element__slot *, .awr-element__node *'

/**
 * The HTML elements the chat draws that a page may style by tag. Not `svg` and its shapes, not
 * `iframe` (their presentation attributes would go).
 */
export const RESET_TAGS = [
  'a',
  'abbr',
  'article',
  'aside',
  'b',
  'blockquote',
  'button',
  'caption',
  'code',
  'dd',
  'del',
  'details',
  'dialog',
  'div',
  'dl',
  'dt',
  'em',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'i',
  'img',
  'input',
  'kbd',
  'label',
  'legend',
  'li',
  'main',
  'mark',
  'menu',
  'nav',
  'ol',
  'optgroup',
  'option',
  'output',
  'p',
  'pre',
  'progress',
  'q',
  's',
  'section',
  'select',
  'small',
  'span',
  'strong',
  'sub',
  'summary',
  'sup',
  'table',
  'tbody',
  'td',
  'textarea',
  'tfoot',
  'th',
  'thead',
  'time',
  'tr',
  'u',
  'ul',
  'audio',
  'video',
].join(', ')

/**
 * The chat sheet's weightless Markdown block (`:where(.awr-md …)`), again under the element's tag:
 * the same declarations, the weight of two tags added (`dd-agent-chat:is(dd-agent-chat)`): equal to
 * the reset's and later, so it wins over it and over a page's tag rules - and under every rule of
 * the chat's own that names a class, as in the chat's sheet. Only rules whose selectors all start with
 * `:where(.awr-md` are taken; the chat's sheet keeps its own copy for a React host.
 */
export const scopeMarkdown = (css: string, tag: string): string => {
  const out: string[] = []
  for (const rule of topLevelRules(css)) {
    const selectors = splitSelectors(rule.prelude)
    if (!selectors.length || !selectors.every((s) => s.startsWith(':where(.awr-md'))) continue
    out.push(`${selectors.map((s) => `${tag}:is(${tag}) ${s}`).join(', ')} {${rule.body}}`)
  }
  return out.join('\n')
}

/** A selector list split at its top-level commas (never inside `:where(a, b)` or `[x="a,b"]`). */
export const splitSelectors = (list: string): string[] => {
  const out: string[] = []
  let depth = 0
  let quote = ''
  let cur = ''
  for (const c of list) {
    if (quote) {
      if (c === quote) quote = ''
    } else if (c === '"' || c === "'") quote = c
    else if (c === '(' || c === '[') depth += 1
    else if (c === ')' || c === ']') depth -= 1
    else if (c === ',' && depth === 0) {
      out.push(cur.trim())
      cur = ''
      continue
    }
    cur += c
  }
  out.push(cur.trim())
  return out.filter(Boolean)
}

/** The top-level style rules of a sheet (at-rules and their blocks skipped), comments removed. */
export const topLevelRules = (css: string): { prelude: string; body: string }[] => {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const rules: { prelude: string; body: string }[] = []
  let i = 0
  while (i < text.length) {
    const open = text.indexOf('{', i)
    if (open < 0) break
    const prelude = text.slice(i, open).trim()
    let depth = 1
    let j = open + 1
    while (j < text.length && depth > 0) {
      if (text[j] === '{') depth += 1
      else if (text[j] === '}') depth -= 1
      j += 1
    }
    if (!prelude.startsWith('@')) rules.push({ prelude, body: text.slice(open + 1, j - 1) })
    i = j
  }
  return rules
}

/** A custom element's name as a CSS type selector: only what such a name may hold. */
export const cssIdent = (tag: string): string => {
  if (!/^[a-z][a-z0-9._-]*-[a-z0-9._-]*$/.test(tag))
    throw new Error(`not a custom element name: ${tag}`)
  return tag.replace(/\./g, '\\.')
}

/** The chat's stylesheet, as shipped. */
export const CHAT_CSS: string = chatCss

const done = new WeakMap<Document, Set<string>>()

/**
 * Put the chat's stylesheet (once per document) and the element's rules for `tag` (once per tag)
 * into `doc`. Idempotent.
 */
export const adoptStyles = (doc: Document, tag: string): void => {
  let tags = done.get(doc)
  if (!tags) {
    tags = new Set()
    done.set(doc, tags)
    add(doc, CHAT_CSS, 'chat')
  }
  if (tags.has(tag)) return
  tags.add(tag)
  add(doc, elementCss(tag), tag)
}

const add = (doc: Document, css: string, name: string): void => {
  const view = doc.defaultView as (Window & typeof globalThis) | null
  if (view && 'adoptedStyleSheets' in doc && typeof view.CSSStyleSheet === 'function') {
    try {
      const sheet = new view.CSSStyleSheet()
      sheet.replaceSync(css)
      doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet]
      return
    } catch {
      // Fall through to a <style> element.
    }
  }
  const style = doc.createElement('style')
  style.setAttribute('data-awr-element', name)
  style.textContent = css
  doc.head.appendChild(style)
}
