/**
 * The element's CSS: the chat's own stylesheet (`@dudko.dev/agent-web-ui/styles.css`, read as
 * text at build time) and the few rules of the element itself - so a page needs the tag and
 * nothing else.
 *
 * In a shadow root (the default): both are adopted by the element's shadow root
 * (`adoptShadowStyles`; one constructed sheet per document, shared by every element). The page's
 * CSS does not reach in (tag rules, class rules, `!important`), the chat's does not reach out;
 * only inherited properties cross, and the chat's root sets those it does not set itself. The
 * theme tokens are the HOST's (`shadowChatCss`): a page's `dd-agent-chat { --awr-accent: … }`
 * wins over them and every part of the chat inherits it.
 *
 * In the light DOM (`light-dom`, `defineAgentChat(tag, { shadow: false })`) the chat lives in the
 * page's DOM, so its CSS is the page's CSS. Every selector of it is under an `awr-` class or the
 * element's own tag: nothing here styles the page (`tests/styles.test.ts` reads every selector).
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
/** Comments out, by `indexOf` (linear) - not a lazy `[\s\S]*?` pattern on input. */
const stripComments = (text: string): string => {
  let out = ''
  let at = 0
  for (;;) {
    const open = text.indexOf('/*', at)
    if (open < 0) return out + text.slice(at)
    out += text.slice(at, open)
    const close = text.indexOf('*/', open + 2)
    if (close < 0) return out
    at = close + 2
  }
}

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
  const text = stripComments(css)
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
  // Letters, digits, `.`, `_` and `-` only, starting with a letter and with a `-` in it.
  if (!/^[a-z][a-z0-9._-]*$/.test(tag) || !tag.includes('-'))
    throw new Error(`not a custom element name: ${tag}`)
  // In a selector a `.` is escaped; nothing else the name may hold needs it (no `\\` can be in it).
  return tag.replace(/[\\.]/g, '\\$&')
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

/**
 * The selectors of the chat sheet's three token rules (the tokens, the dark scheme of the device,
 * a dark theme forced). In a shadow root their `--awr-*` declarations move to the host.
 */
const TOKEN_RULE =
  /:where\(\.awr-chat, \.awr-theme\)(:not\(\[data-awr-theme='light'\]\)|\[data-awr-theme='dark'\])?\s*\{([^{}]*)\}/g

/**
 * The chat's sheet for a shadow root: the same, but the theme tokens declared on the HOST, not on
 * `.awr-chat`. A declaration on `.awr-chat` would hide what the page sets on the element (nothing
 * inherited survives a declaration); on `:host` a page's own rule on the element wins and the
 * chat inherits it. The theme: the device's scheme (`@media`), the `theme` / `data-awr-theme`
 * attributes, and - last, so the element's `theme` property wins - the element's custom states
 * (`:state(light)` / `:state(dark)`, set from the theme it draws). Throws when the chat's sheet
 * has not the three token rules it is written for (the build would ship a chat without colours).
 */
export const shadowChatCss = (sheet: string): string => {
  const presets = presetTokens(sheet)
  const skins = skinTokens(presets?.rest ?? sheet)
  const css = skins?.rest ?? presets?.rest ?? sheet
  const tokens = { base: '', dark: '' }
  let found = 0
  const out = css.replace(TOKEN_RULE, (rule, variant: string | undefined, body: string) => {
    found += 1
    const decls = stripComments(body)
      .split(';')
      .map((d) => d.trim())
      .filter(Boolean)
    const own = decls.filter((d) => d.startsWith('--awr-'))
    const rest = decls.filter((d) => !d.startsWith('--awr-'))
    const list = own.map((d) => `  ${d};`).join('\n')
    if (!variant) tokens.base = list
    else if (variant.startsWith('[')) tokens.dark = list
    else if (!tokens.dark) tokens.dark = list
    const selector = rule.slice(0, rule.indexOf('{')).trim()
    // In the media query: the host follows the device's scheme. Elsewhere what is not a token stays.
    if (variant?.startsWith(':not')) return `:host {\n${list}\n}`
    return rest.length ? `${selector} {\n${rest.map((d) => `  ${d};`).join('\n')}\n}` : ''
  })
  if (found !== 3 || !tokens.base || !tokens.dark)
    throw new Error(`the chat's sheet has ${found} token rules, not the 3 the element expects`)
  if (!skins) throw new Error("the chat's sheet has not the skin tokens the element expects")
  if (!presets) throw new Error("the chat's sheet has not the preset tokens the element expects")
  const motion = shadowMotion(css, tokens.base)
  const withoutModes = cut(out, modeRules(out))
  const reducedSpan = reducedRule(withoutModes)
  const shadowed = reducedSpan ? cut(withoutModes, [reducedSpan]) : withoutModes
  const at = shadowed.indexOf('@media (prefers-color-scheme: dark)')
  // The base tokens first, before the device's dark scheme.
  const base = `:host {\n${tokens.base}\n}\n`
  return `${at < 0 ? base + shadowed : shadowed.slice(0, at) + base + shadowed.slice(at)}
:host([theme='light']), :host([data-awr-theme='light']) {
${tokens.base}
}
:host([theme='dark']), :host([data-awr-theme='dark']) {
${tokens.dark}
}
:host(:state(light)) {
${tokens.base}
}
:host(:state(dark)) {
${tokens.dark}
}
${motion}
${hostSkinTokens(skins.block, 'state')}
@supports not selector(:state(a)) {
${hostSkinTokens(skins.block, 'attribute')}
}
${hostPresetTokens(presets.block, 'state')}
@supports not selector(:state(a)) {
${hostPresetTokens(presets.block, 'attribute')}
}
`
}

/** The chat sheet's presets: their token rules between these markers (the "Presets" section). */
const PRESET_START = '/* awr-preset-tokens:start */'
const PRESET_END = '/* awr-preset-tokens:end */'
const PRESET_HEAD = ":where(.awr-chat, .awr-theme)[data-awr-preset='"

/** The presets' token block of the chat's sheet, and the sheet without it. */
export const presetTokens = (css: string): { block: string; rest: string } | undefined => {
  const start = css.indexOf(PRESET_START)
  const end = start < 0 ? -1 : css.indexOf(PRESET_END, start)
  if (end < 0) return undefined
  return {
    block: css.slice(start + PRESET_START.length, end),
    rest: css.slice(0, start) + css.slice(end + PRESET_END.length),
  }
}

/**
 * Presets in a shadow root: like the theme and the skins, their tokens are the HOST's - a page's
 * rule on the element (`dd-agent-chat { --awr-accent: … }`) or its inline style wins, and the chat
 * inherits them. Each rule of the block (`:where(.awr-chat, .awr-theme)[data-awr-preset='<id>']`)
 * becomes a rule on the host by the element's custom state (`preset-<id>`, set from the preset it
 * draws: the property wins) - or, without custom states, by its `preset` attribute. Of three
 * pseudo-classes' / attributes' weight, after the theme's and the skins' rules (two and three):
 * over both, as the preset's section is last in the chat's sheet. Scanned with `indexOf`.
 */
export const hostPresetTokens = (block: string, by: 'state' | 'attribute'): string => {
  let out = ''
  let at = 0
  for (;;) {
    const head = block.indexOf(PRESET_HEAD, at)
    if (head < 0) return out + block.slice(at)
    const quote = block.indexOf("'", head + PRESET_HEAD.length)
    if (quote < 0) return out + block.slice(at)
    const id = block.slice(head + PRESET_HEAD.length, quote)
    const open = skipSpace(block, quote + 2)
    if (block[quote + 1] !== ']' || block[open] !== '{' || !/^[a-z][a-z0-9-]{0,63}$/.test(id)) {
      out += block.slice(at, quote + 1)
      at = quote + 1
      continue
    }
    const selector =
      by === 'state'
        ? `:host(:state(preset-${id}):state(preset-${id}))`
        : `:host([preset='${id}'][preset])`
    out += `${block.slice(at, head)}${selector} `
    at = open
  }
}

/** The chat sheet's skins: their token rules between these markers (the "Skins" section). */
const SKIN_START = '/* awr-skin-tokens:start */'
const SKIN_END = '/* awr-skin-tokens:end */'
const SKIN_HEAD = ":where(.awr-chat, .awr-theme)[data-awr-skin='"
const SKIN_DARK = "[data-awr-theme='dark']"
const SKIN_NOT_LIGHT = ":not([data-awr-theme='light'])"
// The chat's own skins write the scheme weightless (`:where(…)`: a host's rule and a preset win
// over a dark palette); a skin written the plain way is read the same.
const SKIN_DARK_WEIGHTLESS = `:where(${SKIN_DARK})`
const SKIN_NOT_LIGHT_WEIGHTLESS = `:where(${SKIN_NOT_LIGHT})`

/** The skins' token block of the chat's sheet, and the sheet without it. */
export const skinTokens = (css: string): { block: string; rest: string } | undefined => {
  const start = css.indexOf(SKIN_START)
  const end = start < 0 ? -1 : css.indexOf(SKIN_END, start)
  if (end < 0) return undefined
  return {
    block: css.slice(start + SKIN_START.length, end),
    rest: css.slice(0, start) + css.slice(end + SKIN_END.length),
  }
}

/** A skin's token rule, for the host: by the element's custom states or by its attributes. */
const hostSkinSelector = (
  name: string,
  variant: 'base' | 'dark' | 'not-light',
  by: 'state' | 'attribute',
): string => {
  if (by === 'state') {
    const extra =
      variant === 'dark' ? ':state(dark)' : variant === 'not-light' ? ':not(:state(light))' : ''
    return `:host(:state(skin-${name})${extra})`
  }
  const extra =
    variant === 'dark'
      ? ":is([theme='dark'], [data-awr-theme='dark'])"
      : variant === 'not-light'
        ? ":not([theme='light'], [data-awr-theme='light'])"
        : ''
  return `:host([skin='${name}']${extra}), :host([data-awr-skin='${name}']${extra})`
}

/**
 * Skins in a shadow root: like the theme, their tokens are the HOST's - a page's rule on the
 * element (`dd-agent-chat { --awr-glass-backdrop: … }`) wins, and the chat inherits them. Each
 * token rule of the block (`:where(.awr-chat, .awr-theme)[data-awr-skin='<name>']`, optionally
 * dark) becomes a rule on the host: by the element's custom states (`skin-<name>`, `dark`,
 * `light` - set from the skin and the theme it draws, so the property wins), or - for a browser
 * without custom states, under `@supports not selector(:state(…))` - by its attributes. The
 * at-rules around them (the fallbacks' `@media` / `@supports`) stay as they are. Scanned with
 * `indexOf`, never a backtracking pattern.
 */
export const hostSkinTokens = (block: string, by: 'state' | 'attribute'): string => {
  let out = ''
  let at = 0
  for (;;) {
    const head = block.indexOf(SKIN_HEAD, at)
    if (head < 0) return out + block.slice(at)
    const quote = block.indexOf("'", head + SKIN_HEAD.length)
    if (quote < 0) return out + block.slice(at)
    const name = block.slice(head + SKIN_HEAD.length, quote)
    let next = quote + 2
    if (block[quote + 1] !== ']' || !/^[a-z][a-z0-9-]{0,63}$/.test(name)) {
      out += block.slice(at, quote + 1)
      at = quote + 1
      continue
    }
    let variant: 'base' | 'dark' | 'not-light' = 'base'
    if (block.startsWith(SKIN_DARK_WEIGHTLESS, next)) {
      variant = 'dark'
      next += SKIN_DARK_WEIGHTLESS.length
    } else if (block.startsWith(SKIN_NOT_LIGHT_WEIGHTLESS, next)) {
      variant = 'not-light'
      next += SKIN_NOT_LIGHT_WEIGHTLESS.length
    } else if (block.startsWith(SKIN_DARK, next)) {
      variant = 'dark'
      next += SKIN_DARK.length
    } else if (block.startsWith(SKIN_NOT_LIGHT, next)) {
      variant = 'not-light'
      next += SKIN_NOT_LIGHT.length
    }
    const open = skipSpace(block, next)
    if (block[open] !== '{') {
      out += block.slice(at, next)
      at = next
      continue
    }
    out += `${block.slice(at, head)}${hostSkinSelector(name, variant, by)} `
    at = open
  }
}

/** The chat sheet's motion modes (`data-awr-motion` on its root), and the device's reduced motion. */
const MODE_HEAD = ":where(.awr-chat, .awr-theme)[data-awr-motion='"
const REDUCED_HEAD = '@media (prefers-reduced-motion: reduce) {'
const REDUCED_SELECTOR = ":where(.awr-chat, .awr-theme):not([data-awr-motion='none'])"

interface Span {
  start: number
  end: number
  body: string
}

const isSpace = (c: string | undefined): boolean =>
  c === ' ' || c === '\n' || c === '\t' || c === '\r' || c === '\f'
const skipSpace = (css: string, at: number): number => {
  let i = at
  while (isSpace(css[i])) i++
  return i
}

/**
 * `{ body }` from `at` (after optional white space): the span up to the first `}`. Scanned with
 * `indexOf`, never a regular expression - the sheet is input, and a backtracking pattern on it
 * would be polynomial.
 */
const block = (css: string, at: number): { open: number; close: number } | undefined => {
  const open = skipSpace(css, at)
  if (css[open] !== '{') return undefined
  const close = css.indexOf('}', open + 1)
  return close < 0 ? undefined : { open, close }
}

/** Each `:where(.awr-chat, .awr-theme)[data-awr-motion='none' | 'reduced'] { … }` rule. */
const modeRules = (css: string): (Span & { mode: string })[] => {
  const found: (Span & { mode: string })[] = []
  let from = 0
  for (;;) {
    const start = css.indexOf(MODE_HEAD, from)
    if (start < 0) return found
    const quote = css.indexOf("'", start + MODE_HEAD.length)
    from = start + MODE_HEAD.length
    if (quote < 0) return found
    const mode = css.slice(start + MODE_HEAD.length, quote)
    if ((mode !== 'none' && mode !== 'reduced') || css[quote + 1] !== ']') continue
    const b = block(css, quote + 2)
    if (!b) continue
    found.push({ start, end: b.close + 1, body: css.slice(b.open + 1, b.close), mode })
    from = b.close + 1
  }
}

/** The device's reduced motion: `@media (prefers-reduced-motion: reduce) { <selector> { … } }`. */
const reducedRule = (css: string): Span | undefined => {
  let from = 0
  for (;;) {
    const start = css.indexOf(REDUCED_HEAD, from)
    if (start < 0) return undefined
    from = start + REDUCED_HEAD.length
    const sel = skipSpace(css, from)
    if (!css.startsWith(REDUCED_SELECTOR, sel)) continue
    const b = block(css, sel + REDUCED_SELECTOR.length)
    if (!b) continue
    const end = skipSpace(css, b.close + 1)
    if (css[end] !== '}') continue
    return { start, end: end + 1, body: css.slice(b.open + 1, b.close) }
  }
}

const cut = (css: string, spans: Span[]): string => {
  let out = ''
  let at = 0
  for (const s of [...spans].sort((a, b) => a.start - b.start)) {
    out += css.slice(at, s.start)
    at = s.end
  }
  return out + css.slice(at)
}

const declarations = (body: string): string[] =>
  stripComments(body)
    .split(';')
    .map((d) => d.trim())
    .filter((d) => d.startsWith('--awr-'))

/**
 * Motion in a shadow root: like the theme, its tokens are the HOST's - the modes (`none`,
 * `reduced`) as rules on the host's `motion` / `data-awr-motion` attributes and, last, on the
 * element's custom states (`:state(motion-none)` …, from the `motion` it draws: the property wins),
 * each state declaring every motion token, and the device's reduced motion after them for a host
 * whose motion is not `none`. Throws when the chat's sheet lacks the rules it is written for.
 */
const shadowMotion = (css: string, baseTokens: string): string => {
  const modes: Record<string, string[]> = {}
  for (const { mode, body } of modeRules(css)) modes[mode] = declarations(body)
  const reduced = reducedRule(css)?.body
  if (!modes.none?.length || !modes.reduced?.length || !reduced)
    throw new Error("the chat's sheet has not the motion rules the element expects")
  const base = baseTokens
    .split('\n')
    .map((d) => d.trim().replace(/;$/, ''))
    .filter((d) => d.startsWith('--awr-motion-'))
  const merged = (over: string[]): string => {
    const names = new Set(over.map((d) => d.slice(0, d.indexOf(':')).trim()))
    return [...base.filter((d) => !names.has(d.slice(0, d.indexOf(':')).trim())), ...over]
      .map((d) => `  ${d};`)
      .join('\n')
  }
  const list = (decls: string[]): string => decls.map((d) => `  ${d};`).join('\n')
  return `:host([motion='reduced']), :host([data-awr-motion='reduced']) {
${list(modes.reduced)}
}
:host([motion='none']), :host([data-awr-motion='none']) {
${list(modes.none)}
}
:host(:state(motion-auto)) {
${merged([])}
}
:host(:state(motion-reduced)) {
${merged(modes.reduced)}
}
:host(:state(motion-none)) {
${merged(modes.none)}
}
@media (prefers-reduced-motion: reduce) {
  :host(:not([motion='none'], [data-awr-motion='none'], :state(motion-none))) {
${list(declarations(reduced))}
  }
}
`
}

/**
 * The element's own rules in its shadow root: the host a block with a height of its own (a page's
 * rule on the element wins over `:host`), the chat filling it, the inherited text properties the
 * chat does not set put back on its root (they cross the shadow boundary), the box the chat is made
 * for (`border-box`) on its own parts - never the page's nodes moved in (`emptyState`, a tool card),
 * and the slots shown where they are.
 */
export const shadowCss = (): string => `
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
:where(*, *::before, *::after):not(:where(.awr-element__node *)) {
  box-sizing: border-box;
}
.awr-element__root {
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
.awr-element__root > .awr-chat {
  height: 100%;
  max-width: 100%;
}
.awr-element__slot,
.awr-element__node {
  display: contents;
}
`

const shadowSheets = new WeakMap<Document, CSSStyleSheet[] | string>()

/**
 * Put the chat's stylesheet and the element's rules into a shadow root: constructed sheets made
 * once per document and shared by every element (a `<style>` in the root without them).
 * Idempotent.
 */
export const adoptShadowStyles = (root: ShadowRoot): void => {
  const doc = root.ownerDocument
  let made = shadowSheets.get(doc)
  if (!made) {
    const css = [shadowChatCss(CHAT_CSS), shadowCss()]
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
    shadowSheets.set(doc, made)
  }
  if (typeof made === 'string') {
    if (root.querySelector('style[data-awr-element]')) return
    const style = doc.createElement('style')
    style.setAttribute('data-awr-element', 'shadow')
    style.textContent = made
    root.prepend(style)
    return
  }
  const sheets = made
  if (sheets.every((s) => root.adoptedStyleSheets.includes(s))) return
  root.adoptedStyleSheets = [...root.adoptedStyleSheets, ...sheets]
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
