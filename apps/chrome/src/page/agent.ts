import {
  canvasCoverage,
  clipText,
  describeElement,
  fieldState,
  INTERACTIVE_ROLES,
  isCanvasDominant,
  isEditable,
  isSecretTarget,
  nameOf,
  oneLine,
  roleOf,
  STRUCTURE_ROLES,
  type ElementLike,
} from './dom.ts'
import type { PageCommand, PageReply } from './commands.ts'
import { newDocTag, refProblem, refText } from './refs.ts'

/**
 * The page agent: injected into a tab by the service worker (`chrome.scripting.executeScript`
 * with `files: ['page-agent.js']`) into the EXTENSION's isolated world - the page's own scripts
 * cannot see its globals, its refs or call it. It installs one function, `globalThis.__ddAgentPage`,
 * which the worker calls with a command (`commands.ts`) and which answers with plain data.
 *
 * Refs: every element a snapshot lists gets `e<n>`, kept for the document's life (a WeakMap
 * element → ref, and a map ref → WeakRef), so the same element keeps its ref across snapshots
 * and a ref never points at another element. A ref of an element that left the page is "stale".
 *
 * What it reads is the page's: the worker returns it marked as untrusted data. A secret field's
 * value is never read (`isSecretTarget`); typing into one is refused unless the command says the
 * person allowed THAT field (`allowSecret`, set only after the consent card that named it).
 */

declare global {
  var __ddAgentPage: ((cmd: PageCommand) => Promise<PageReply>) | undefined
}

const refOf = new WeakMap<Element, string>()
const byRef = new Map<string, WeakRef<Element>>()
let nextRef = 1
// This document's tag: this world (and so this script) is new for every document the tab shows,
// so a ref of an earlier document - whose numbers start at e1 again here - is told apart and refused.
const DOC = newDocTag((b) => crypto.getRandomValues(b))

const refFor = (el: Element): string => {
  let ref = refOf.get(el)
  if (!ref) {
    ref = refText(nextRef++, DOC)
    refOf.set(el, ref)
    byRef.set(ref, new WeakRef(el))
  }
  return ref
}

const elementOf = (ref: string): Element => {
  const problem = refProblem(ref, DOC)
  if (problem) throw new Error(problem)
  const el = byRef.get(ref)?.deref()
  if (!el || !el.isConnected)
    throw new Error(`${ref} is stale or unknown: take a new page_snapshot and use its refs`)
  return el
}

const asLike = (el: Element): ElementLike => el as unknown as ElementLike
const byId = (id: string) => document.getElementById(id)
const roleOfEl = (el: Element) => roleOf(asLike(el))
const nameOfEl = (el: Element) => nameOf(asLike(el), byId)

const isVisible = (el: Element): boolean => {
  if (!(el instanceof HTMLElement) && !(el instanceof SVGElement)) return false
  const style = getComputedStyle(el)
  if (style.visibility === 'hidden' || style.display === 'none') return false
  return el.getClientRects().length > 0
}

/** The children to walk: an open shadow root's (and its host's light children), then the element's. */
const childrenOf = (el: Element): Element[] => {
  const out: Element[] = []
  if (el.shadowRoot) out.push(...Array.from(el.shadowRoot.children))
  out.push(...Array.from(el.children))
  return out
}

const SKIP = new Set(['script', 'style', 'noscript', 'template', 'head', 'meta', 'link'])

const isInteresting = (el: Element, role: string): boolean => {
  if (INTERACTIVE_ROLES.has(role) || STRUCTURE_ROLES.has(role)) return true
  if (el.tagName.toLowerCase() === 'flt-semantics' && el.getAttribute('aria-label')) return true
  if (el.getAttribute('onclick') !== null) return true
  const tabIndex = el.getAttribute('tabindex')
  return tabIndex !== null && Number(tabIndex) >= 0 && el.tagName.toLowerCase() !== 'body'
}

/** The deepest focused element, through open shadow roots. */
const deepActive = (): Element | null => {
  let el: Element | null = document.activeElement
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement
  return el && el !== document.body && el !== document.documentElement ? el : null
}

const describe = (el: Element) => {
  const role = roleOfEl(el)
  const name = nameOfEl(el)
  return {
    element: describeElement(role, name),
    role,
    name,
    secret: isSecretTarget(asLike(el)),
    editable: isEditable(asLike(el)),
  }
}

const flutterState = (): 'on' | 'off' | undefined => {
  const app = document.querySelector('flutter-view, flt-glass-pane, flt-scene-host')
  const semantics = deepQuery('flt-semantics[role], flt-semantics[aria-label]')
  if (!app && !semantics && !deepQuery('flt-semantics-placeholder')) return undefined
  return semantics ? 'on' : 'off'
}

/** querySelector through open shadow roots (Flutter keeps its tree in one). */
const deepQuery = (selector: string, root: ParentNode = document): Element | null => {
  const direct = root.querySelector(selector)
  if (direct) return direct
  for (const el of Array.from(root.querySelectorAll('*'))) {
    if (el.shadowRoot) {
      const found = deepQuery(selector, el.shadowRoot)
      if (found) return found
    }
  }
  return null
}

const snapshot = (maxChars: number) => {
  const lines: string[] = []
  let interactive = 0
  let truncated = false
  const MAX_LINES = 400
  const walk = (el: Element, depth: number): void => {
    if (lines.length >= MAX_LINES) {
      truncated = true
      return
    }
    const tag = el.tagName.toLowerCase()
    if (SKIP.has(tag)) return
    if (el.getAttribute('aria-hidden') === 'true') return
    const role = roleOfEl(el)
    let childDepth = depth
    if (isInteresting(el, role) && isVisible(el)) {
      const name = nameOfEl(el)
      const state = fieldState(asLike(el))
      if (tag === 'a') {
        const href = el.getAttribute('href') ?? ''
        if (href) {
          try {
            const url = new URL(href, location.href)
            // Only an address a person could go to: never javascript:, data:, vbscript: or blob:.
            if (url.protocol === 'http:' || url.protocol === 'https:')
              state.push(`to=${JSON.stringify(clipText(url.origin + url.pathname, 120))}`)
          } catch {
            // not an address: said nothing of it
          }
        }
      }
      if (role === 'heading') {
        const level = /^h([1-6])$/.exec(tag)?.[1] ?? el.getAttribute('aria-level')
        if (level) state.unshift(`level=${level}`)
      }
      if (INTERACTIVE_ROLES.has(role) || tag === 'flt-semantics') interactive += 1
      lines.push(
        `${'  '.repeat(Math.min(depth, 12))}- ${describeElement(role, name)}${
          state.length ? ` (${state.join(', ')})` : ''
        } [ref=${refFor(el)}]`,
      )
      childDepth = depth + 1
      // A field's content is its value: its children are not read as text.
      if (isEditable(asLike(el))) return
    }
    for (const child of childrenOf(el)) walk(child, childDepth)
  }
  if (document.body) walk(document.body, 0)
  const rawText = oneLine((document.body?.innerText ?? '').replace(/\n+/g, ' \n '))
  const text = clipText(rawText, maxChars)
  const viewport = { width: innerWidth, height: innerHeight }
  const canvases = Array.from(document.querySelectorAll('canvas'))
    .concat(
      Array.from(document.querySelectorAll('*'))
        .filter((e) => e.shadowRoot)
        .flatMap((e) => Array.from(e.shadowRoot!.querySelectorAll('canvas'))),
    )
    .map((c) => c.getBoundingClientRect())
  const coverage = canvasCoverage(canvases, viewport)
  const flutter = flutterState()
  const canvasMode = isCanvasDominant(coverage, interactive, rawText.length) || flutter === 'off'
  let outline = lines.join('\n')
  if (outline.length > maxChars) {
    outline = clipText(outline, maxChars)
    truncated = true
  }
  return {
    doc: DOC,
    url: location.href,
    title: document.title,
    viewport: {
      ...viewport,
      devicePixelRatio,
      scrollX: Math.round(scrollX),
      scrollY: Math.round(scrollY),
    },
    outline,
    text,
    ...(truncated || rawText.length > maxChars ? { truncated: true } : {}),
    ...(coverage > 0 ? { canvasCoverage: Math.round(coverage * 100) / 100 } : {}),
    ...(canvasMode ? { canvasMode: true } : {}),
    ...(flutter ? { flutter: { semantics: flutter } } : {}),
  }
}

const center = (el: Element) => {
  const r = el.getBoundingClientRect()
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
}

const fire = (el: Element, type: string, init: MouseEventInit & PointerEventInit) => {
  const Ctor = type.startsWith('pointer') ? PointerEvent : MouseEvent
  el.dispatchEvent(new Ctor(type, { bubbles: true, cancelable: true, composed: true, ...init }))
}

const click = (el: Element) => {
  el.scrollIntoView({ block: 'center', inline: 'center' })
  const { x, y } = center(el)
  const init = { clientX: x, clientY: y, button: 0 }
  fire(el, 'pointerdown', { ...init, pointerType: 'mouse', isPrimary: true })
  fire(el, 'mousedown', init)
  if (el instanceof HTMLElement) el.focus({ preventScroll: true })
  fire(el, 'pointerup', { ...init, pointerType: 'mouse', isPrimary: true })
  fire(el, 'mouseup', init)
  // `click()` runs the element's default action (a link's navigation, a checkbox's toggle).
  if (el instanceof HTMLElement) el.click()
  else fire(el, 'click', init)
}

/** Set a field's value the way typing does: the prototype's setter (frameworks watch it), then input + change. */
const setValue = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  const proto =
    el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  if (setter) setter.call(el, value)
  else el.value = value
  el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, data: value }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
}

const key = (el: Element, k: string) => {
  for (const type of ['keydown', 'keypress', 'keyup'])
    el.dispatchEvent(
      new KeyboardEvent(type, { key: k, code: k, bubbles: true, cancelable: true, composed: true }),
    )
}

const typeInto = (el: Element, text: string, clear: boolean, submit: boolean) => {
  el.scrollIntoView({ block: 'center' })
  if (el instanceof HTMLElement) el.focus()
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    setValue(el, clear ? text : el.value + text)
  } else if (isEditable(asLike(el))) {
    if (clear) el.textContent = ''
    const selection = getSelection()
    if (selection && el instanceof HTMLElement) {
      selection.selectAllChildren(el)
      selection.collapseToEnd()
    }
    if (!document.execCommand('insertText', false, text)) el.textContent += text
    el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, data: text }))
  } else {
    throw new Error('that element is not a field: it cannot be typed into')
  }
  if (submit) {
    key(el, 'Enter')
    const form = (el as HTMLInputElement).form
    if (form) form.requestSubmit()
  }
}

const selectOption = (el: Element, option: string) => {
  if (!(el instanceof HTMLSelectElement))
    throw new Error('that element is not a <select>: click it and then its option instead')
  const want = option.trim().toLowerCase()
  const found = Array.from(el.options).find(
    (o) => o.value === option || oneLine(o.textContent ?? '').toLowerCase() === want,
  )
  if (!found)
    throw new Error(
      `no option ${JSON.stringify(option)}; the options are: ${Array.from(el.options)
        .slice(0, 30)
        .map((o) => JSON.stringify(oneLine(o.textContent ?? '')))
        .join(', ')}`,
    )
  el.value = found.value
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
  return oneLine(found.textContent ?? found.value)
}

const scrollPage = (direction: string, ref?: string) => {
  if (ref) {
    elementOf(ref).scrollIntoView({ block: 'center' })
  } else {
    const step = Math.round(innerHeight * 0.8)
    const by: Record<string, [number, number]> = {
      down: [0, step],
      up: [0, -step],
      right: [Math.round(innerWidth * 0.8), 0],
      left: [-Math.round(innerWidth * 0.8), 0],
    }
    if (direction === 'top') scrollTo(0, 0)
    else if (direction === 'bottom') scrollTo(0, document.documentElement.scrollHeight)
    else scrollBy(...(by[direction] ?? [0, step]))
  }
  return { scrollX: Math.round(scrollX), scrollY: Math.round(scrollY) }
}

const waitForText = async (text: string | undefined, timeoutMs: number) => {
  const until = Date.now() + timeoutMs
  if (!text) {
    await new Promise((r) => setTimeout(r, timeoutMs))
    return { waited: timeoutMs }
  }
  const want = text.toLowerCase()
  while (Date.now() < until) {
    if ((document.body?.innerText ?? '').toLowerCase().includes(want)) return { found: true }
    await new Promise((r) => setTimeout(r, 200))
  }
  return { found: false }
}

const enableSemantics = () => {
  const placeholder = deepQuery('flt-semantics-placeholder')
  if (!placeholder) {
    return flutterState() === 'on'
      ? { enabled: true, already: true }
      : { enabled: false, error: 'no Flutter semantics switch on this page' }
  }
  // Flutter turns its semantics tree on when its placeholder ("Enable accessibility") is clicked.
  click(placeholder)
  return { enabled: true }
}

const run = async (cmd: PageCommand): Promise<PageReply> => {
  switch (cmd.cmd) {
    case 'snapshot':
      return snapshot(cmd.maxChars)
    case 'describe':
      return describe(elementOf(cmd.ref))
    case 'focused': {
      const el = deepActive()
      return el ? describe(el) : { element: null }
    }
    case 'act': {
      const el = elementOf(cmd.ref)
      const now = describe(el)
      // The card showed this element: it must still be the one (a page may change it meanwhile).
      if (now.element !== cmd.expect)
        throw new Error(
          `${cmd.ref} is now ${now.element}, not ${cmd.expect}: nothing was done. Take a new page_snapshot`,
        )
      if (cmd.action === 'click') {
        click(el)
        return { clicked: now.element }
      }
      if (cmd.action === 'select') return { selected: selectOption(el, cmd.option ?? '') }
      // type
      if (now.secret && cmd.allowSecret !== now.element)
        throw new Error(
          `${now.element} is a secret field (password, card, code): typing into it needs the person's consent for that field`,
        )
      typeInto(el, cmd.text ?? '', cmd.clear !== false, cmd.submit === true)
      return { typed: now.secret ? '(hidden)' : (cmd.text ?? '').length, into: now.element }
    }
    case 'scroll':
      return scrollPage(cmd.direction, cmd.ref)
    case 'wait':
      return waitForText(cmd.text, cmd.timeoutMs)
    case 'doc':
      return { doc: DOC }
    case 'viewport':
      return {
        doc: DOC,
        width: innerWidth,
        height: innerHeight,
        devicePixelRatio,
        scrollX: Math.round(scrollX),
        scrollY: Math.round(scrollY),
      }
    case 'semantics':
      return enableSemantics()
  }
}

globalThis.__ddAgentPage = async (cmd: PageCommand): Promise<PageReply> => {
  try {
    return await run(cmd)
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
}
