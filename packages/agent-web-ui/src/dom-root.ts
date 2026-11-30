/**
 * Where a component lives: in the document, or in a shadow root (a web component's). The chat
 * reads the focus, the element under a point and the target of an event; seen from the DOCUMENT,
 * everything inside a shadow root is its HOST - `document.activeElement` is the host, a click
 * inside comes from the host, `document.elementFromPoint` over a button finds the host. These
 * helpers ask the component's own root instead, and look through open shadow roots where the
 * question is about the whole page (what is on top at a point).
 *
 * In the light DOM every helper answers exactly what the `document` call it replaces did: the
 * root is the document, nothing is retargeted, no shadow root is crossed.
 *
 * No framework, no DOM UI: they read the DOM and make nothing. Structural types (`nodeType`,
 * `host`), so they run - and are tested - without a DOM.
 */

const DOCUMENT_NODE = 9
const DOCUMENT_FRAGMENT_NODE = 11
/** Nested shadow roots followed at most this deep (a cycle is impossible; a bound is cheap). */
const MAX_DEPTH = 64

/** A shadow root: a document fragment with a host. */
export const isShadowRoot = (node: unknown): node is ShadowRoot =>
  typeof node === 'object' &&
  node !== null &&
  (node as Node).nodeType === DOCUMENT_FRAGMENT_NODE &&
  'host' in node &&
  Boolean((node as ShadowRoot).host)

const isDocument = (node: unknown): node is Document =>
  typeof node === 'object' && node !== null && (node as Node).nodeType === DOCUMENT_NODE

/**
 * The root `node` lives in: its shadow root, else its document. A node that is not in a document
 * yet (or any more) answers its owner document - never the detached subtree it hangs in.
 */
export const rootOf = (node: Node): Document | ShadowRoot => {
  if (isDocument(node)) return node
  const root = typeof node.getRootNode === 'function' ? node.getRootNode() : undefined
  if (isDocument(root) || isShadowRoot(root)) return root
  return node.ownerDocument as Document
}

/**
 * What has the focus, as seen from `at`'s root (or from that root itself): in a shadow root the
 * focused element of that tree (a nested component's host when the focus is deeper), `null`
 * when the focus is outside it; in the document, `document.activeElement`.
 */
export const activeElementOf = (at: Node | Document | ShadowRoot): Element | null => {
  const root = isDocument(at) || isShadowRoot(at) ? at : rootOf(at)
  return root.activeElement ?? null
}

/**
 * The element that really has the focus: from `root`'s active element down through every open
 * shadow root it is the host of. In the light DOM, `document.activeElement`.
 */
export const deepActiveElement = (root: Document | ShadowRoot): Element | null => {
  let active = root.activeElement ?? null
  for (let i = 0; active && i < MAX_DEPTH; i++) {
    const inner = active.shadowRoot?.activeElement
    if (!inner || inner === active) break
    active = inner
  }
  return active
}

/** Nothing on the page has the focus: the document's active element is none or its body. */
export const nothingFocused = (doc: Document): boolean => {
  const active = doc.activeElement
  return !active || active === doc.body
}

/**
 * `ancestor` contains `node` across shadow boundaries: up from `node` through its parents and,
 * at a shadow root, on to its host. In one tree, `ancestor.contains(node)`.
 */
export const composedContains = (ancestor: Node, node: Node | null | undefined): boolean => {
  let at: Node | null | undefined = node
  for (let i = 0; at && i < 100_000; i++) {
    if (at === ancestor) return true
    at = at.parentNode ?? (isShadowRoot(at) ? at.host : null)
  }
  return false
}

/** An event's path through the page, when the browser gives one (only while it is dispatched). */
const pathOf = (event: Event): EventTarget[] =>
  typeof event.composedPath === 'function' ? event.composedPath() : []

/**
 * Where an event really began: the innermost target of its path (inside an open shadow root),
 * else `event.target`. A listener on the document sees the host as the target of an event from
 * inside a shadow root; this is the element itself. Only while the event is dispatched.
 */
export const eventTargetOf = (event: Event): EventTarget | null => pathOf(event)[0] ?? event.target

/**
 * The event began inside `node`. In one tree (the target not retargeted), `node.contains(target)`
 * - exactly what a listener on the document asked before. From inside a shadow root (the
 * document sees the host as the target), whether `node` is on the event's composed path.
 * Only while the event is dispatched.
 */
export const isEventInside = (event: Event, node: Node | null | undefined): boolean => {
  if (!node) return false
  const target = event.target
  const path = pathOf(event)
  if (path.length > 0 && path[0] !== target) return path.includes(node)
  return typeof (target as Node | null)?.nodeType === 'number' && node.contains(target as Node)
}

/**
 * The element on top at a point of the viewport, looked for on the whole page: the document's
 * answer, then down through each open shadow root it is the host of. In the light DOM,
 * `document.elementFromPoint(x, y)`. A closed shadow root stays its host.
 */
export const deepElementFromPoint = (doc: Document, x: number, y: number): Element | null => {
  if (typeof doc.elementFromPoint !== 'function') return null
  let hit = doc.elementFromPoint(x, y)
  for (let i = 0; hit && i < MAX_DEPTH; i++) {
    const shadow = hit.shadowRoot
    if (!shadow || typeof shadow.elementFromPoint !== 'function') break
    const inner = shadow.elementFromPoint(x, y)
    // Only an element of that tree: what lies over the host from outside is already the answer.
    if (!inner || inner === hit || !composedContains(shadow, inner)) break
    hit = inner
  }
  return hit
}

/**
 * The shadow roots `node` is inside, innermost first; none in the light DOM. Events that do not
 * leave a shadow tree (`scroll`) are heard on these as well as on the window.
 */
export const shadowRootsAround = (node: Node): ShadowRoot[] => {
  const roots: ShadowRoot[] = []
  let root = rootOf(node)
  for (let i = 0; isShadowRoot(root) && i < MAX_DEPTH; i++) {
    roots.push(root)
    root = rootOf(root.host)
  }
  return roots
}

/**
 * Listens for `scroll` anywhere around `node` (capture: any scroller), on the window and on every
 * shadow root `node` is inside - a scroll inside a shadow tree never reaches the window. In the
 * light DOM, `window.addEventListener('scroll', listener, true)`. Returns the way to stop.
 */
export const listenScrollAround = (node: Node, listener: (event: Event) => void): (() => void) => {
  const view: EventTarget = node.ownerDocument?.defaultView ?? globalThis
  const targets: EventTarget[] = [view, ...shadowRootsAround(node)]
  for (const t of targets) t.addEventListener('scroll', listener, true)
  return () => {
    for (const t of targets) t.removeEventListener('scroll', listener, true)
  }
}

/**
 * Where a dialog opened from `from` is mounted so that the chat's theme applies: the nearest
 * ancestor matching `selector` (`.awr-chat, .awr-theme`), else the shadow root `from` lives in
 * (styles adopted there apply), else the document's body - what it was before.
 */
export const portalHostOf = (from: Element, selector: string): Element | ShadowRoot => {
  const near = from.closest(selector)
  if (near) return near
  const root = rootOf(from)
  return isShadowRoot(root) ? root : (from.ownerDocument as Document).body
}
