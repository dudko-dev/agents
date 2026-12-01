import { isSecretField } from '@dudko.dev/agent-web-ui'

/**
 * What the page agent reads of an element - pure rules over a STRUCTURAL element, so the tests
 * run them on fakes (`tests/page-dom.test.ts`). The page agent (`agent.ts`) calls them on the
 * real DOM inside the tab.
 */

/** The parts of an element the rules read. */
export interface ElementLike {
  tagName: string
  getAttribute(name: string): string | null
  textContent?: string | null
  type?: string
  value?: unknown
  checked?: boolean
  disabled?: boolean
  isContentEditable?: boolean
  labels?: ArrayLike<{ textContent?: string | null }> | null
  options?: ArrayLike<{ value: string; textContent?: string | null; selected?: boolean }>
  selectedOptions?: ArrayLike<{ textContent?: string | null }>
}

/** A name is cut at this length; a field's value at `MAX_VALUE_CHARS`. */
export const MAX_NAME_CHARS = 80
export const MAX_VALUE_CHARS = 100

export const clipText = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text

/** One line: runs of white space (line and paragraph separators included) become one space. */
export const oneLine = (text: string): string =>
  text
    .replace(/[\u2028\u2029\u0085]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

const lower = (s: string | null | undefined): string => (s ?? '').toLowerCase()

/** Words that name a secret field when the page did not mark it (`autocomplete`). */
const SECRET_NAMES =
  /(pass(word|wd|code|phrase)?|pwd|card.?num|cc.?num|credit.?card|cvc|cvv|csc|security.?code|one.?time|otp|totp|2fa|mfa|verification.?code|\bpin\b)/i

/**
 * A field whose value is NEVER read, and typed into only after a consent that names it: the ui
 * package's `isSecretField` (a password, a hidden field, `autocomplete` `cc-*` / `one-time-code` /
 * `current-password` / `new-password`) and, beyond it, a text field whose name, id, label or
 * placeholder says password, card number, CVC, PIN or one-time code. A false "secret" only asks
 * one more time; a missed one would type a password unasked.
 */
export const isSecretTarget = (el: ElementLike): boolean => {
  if (isSecretField(el)) return true
  const tag = lower(el.tagName)
  if (tag !== 'input' && tag !== 'textarea' && !isEditable(el)) return false
  const words = [
    el.getAttribute('name'),
    el.getAttribute('id'),
    el.getAttribute('aria-label'),
    el.getAttribute('placeholder'),
    el.getAttribute('autocomplete'),
    el.labels && el.labels.length ? (el.labels[0]?.textContent ?? '') : '',
  ]
    .filter(Boolean)
    .join(' ')
  return SECRET_NAMES.test(words)
}

const EDITABLE_ROLES = new Set(['textbox', 'searchbox', 'combobox', 'spinbutton'])

/** Something the person types into: an input, a textarea, a select, contenteditable, an editable role. */
export const isEditable = (el: ElementLike): boolean => {
  const tag = lower(el.tagName)
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true
  if (el.isContentEditable === true) return true
  const ce = el.getAttribute('contenteditable')
  if (ce !== null && lower(ce) !== 'false') return true
  return EDITABLE_ROLES.has(lower(el.getAttribute('role')).split(/\s+/)[0] ?? '')
}

const IMPLICIT_ROLE: Record<string, string> = {
  button: 'button',
  textarea: 'textbox',
  select: 'combobox',
  h1: 'heading',
  h2: 'heading',
  h3: 'heading',
  h4: 'heading',
  h5: 'heading',
  h6: 'heading',
  summary: 'button',
  img: 'img',
  nav: 'navigation',
  main: 'main',
  form: 'form',
  dialog: 'dialog',
  option: 'option',
  li: 'listitem',
  table: 'table',
  iframe: 'iframe',
  canvas: 'canvas',
  video: 'video',
  label: 'label',
}

/** The element's role: its `role` attribute, else the one its tag implies. */
export const roleOf = (el: ElementLike): string => {
  const explicit = el.getAttribute('role')
  if (explicit && explicit.trim()) return lower(explicit.trim().split(/\s+/)[0])
  const tag = lower(el.tagName)
  if (tag === 'a') return el.getAttribute('href') !== null ? 'link' : 'generic'
  if (tag === 'input') {
    const type = lower(el.type ?? el.getAttribute('type') ?? 'text')
    if (type === 'checkbox') return 'checkbox'
    if (type === 'radio') return 'radio'
    if (type === 'button' || type === 'submit' || type === 'reset' || type === 'image')
      return 'button'
    if (type === 'range') return 'slider'
    if (type === 'search') return 'searchbox'
    if (type === 'number') return 'spinbutton'
    return 'textbox'
  }
  if (IMPLICIT_ROLE[tag]) return IMPLICIT_ROLE[tag]
  if (isEditable(el)) return 'textbox'
  return tag
}

/**
 * The element's accessible name, roughly as a screen reader says it: `aria-label`,
 * `aria-labelledby` (the text of those ids, through `byId`), a `<label>`, `alt`, `title`,
 * `placeholder`, a button input's value - and for anything that is NOT a field, its text. A
 * field's own content is its value, never its name (so a password never becomes a name).
 */
export const nameOf = (
  el: ElementLike,
  byId: (id: string) => { textContent?: string | null } | null = () => null,
): string => {
  const pick = (text: string | null | undefined): string | undefined => {
    const t = oneLine(text ?? '')
    return t ? clipText(t, MAX_NAME_CHARS) : undefined
  }
  const aria = pick(el.getAttribute('aria-label'))
  if (aria) return aria
  const by = el.getAttribute('aria-labelledby')
  if (by) {
    const text = pick(
      by
        .split(/\s+/)
        .map((id) => byId(id)?.textContent ?? '')
        .join(' '),
    )
    if (text) return text
  }
  const label = el.labels && el.labels.length ? pick(el.labels[0]?.textContent) : undefined
  if (label) return label
  const alt = pick(el.getAttribute('alt'))
  if (alt) return alt
  const tag = lower(el.tagName)
  const type = lower(el.type ?? el.getAttribute('type'))
  if (tag === 'input' && (type === 'submit' || type === 'button' || type === 'reset')) {
    const value = pick(typeof el.value === 'string' ? el.value : el.getAttribute('value'))
    if (value) return value
  }
  const title = pick(el.getAttribute('title')) ?? pick(el.getAttribute('placeholder'))
  if (title) return title
  if (isEditable(el)) return ''
  return pick(el.textContent) ?? ''
}

/** How the snapshot and the consent card name an element: `button "Send"`. */
export const describeElement = (role: string, name: string): string =>
  name ? `${role} ${JSON.stringify(name)}` : role

/**
 * What the snapshot says of a field's state: its value (clipped; NEVER for a secret field, which
 * says so instead), checked, disabled.
 */
export const fieldState = (el: ElementLike): string[] => {
  const out: string[] = []
  const tag = lower(el.tagName)
  const type = lower(el.type ?? el.getAttribute('type'))
  if (el.disabled) out.push('disabled')
  if (tag === 'input' && (type === 'checkbox' || type === 'radio'))
    out.push(el.checked ? 'checked' : 'not checked')
  else if (isEditable(el)) {
    if (isSecretTarget(el)) out.push('secret field: its value is never read')
    else if (tag === 'select') {
      const chosen = el.selectedOptions?.[0]?.textContent
      if (chosen) out.push(`selected=${JSON.stringify(clipText(oneLine(chosen), MAX_VALUE_CHARS))}`)
    } else {
      const raw =
        tag === 'input' || tag === 'textarea'
          ? typeof el.value === 'string'
            ? el.value
            : ''
          : (el.textContent ?? '')
      const value = oneLine(raw)
      if (value) out.push(`value=${JSON.stringify(clipText(value, MAX_VALUE_CHARS))}`)
    }
  }
  return out
}

/** The roles a snapshot lists with a ref: what can be clicked, typed into or picked. */
export const INTERACTIVE_ROLES = new Set([
  'button',
  'link',
  'textbox',
  'searchbox',
  'combobox',
  'checkbox',
  'radio',
  'slider',
  'spinbutton',
  'switch',
  'tab',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'option',
  'treeitem',
  'listbox',
])

/** The roles a snapshot lists for structure (no ref needed to read them, but they get one). */
export const STRUCTURE_ROLES = new Set([
  'heading',
  'img',
  'navigation',
  'main',
  'form',
  'dialog',
  'alert',
  'table',
  'iframe',
  'canvas',
  'video',
])

/**
 * How much of the viewport the largest canvas covers (0-1): the canvases' rectangles clipped to
 * the viewport. A page that is mostly one canvas draws its text and controls itself - the DOM has
 * little to read and synthetic events do not reach it.
 */
export const canvasCoverage = (
  rects: { left: number; top: number; width: number; height: number }[],
  viewport: { width: number; height: number },
): number => {
  const area = viewport.width * viewport.height
  if (area <= 0) return 0
  let best = 0
  for (const r of rects) {
    const w = Math.max(0, Math.min(r.left + r.width, viewport.width) - Math.max(r.left, 0))
    const h = Math.max(0, Math.min(r.top + r.height, viewport.height) - Math.max(r.top, 0))
    best = Math.max(best, (w * h) / area)
  }
  return Math.min(1, best)
}

/** A canvas page: the largest canvas covers at least half the view and the DOM offers little to act on. */
export const isCanvasDominant = (coverage: number, interactiveCount: number, textChars: number) =>
  coverage >= 0.5 && interactiveCount <= 3 && textChars < 400
