import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  activeElementOf,
  composedContains,
  deepActiveElement,
  deepElementFromPoint,
  eventTargetOf,
  isEventInside,
  isShadowRoot,
  listenScrollAround,
  nothingFocused,
  portalHostOf,
  rootOf,
  shadowRootsAround,
} from '../dist/index.js'

// The helpers that let the chat live in a shadow root (src/dom-root.ts). A small fake DOM: nodes
// with parents, a document, shadow roots with hosts - what the helpers read and nothing else. The
// browser half (a real shadow root, the demo inside one) is the React package's e2e
// `shadow` project.

interface FakeNode {
  nodeType: number
  parentNode: FakeNode | null
  ownerDocument: FakeDoc | null
  shadowRoot?: FakeShadow | null
  host?: FakeNode
  activeElement?: FakeNode | null
  name: string
  getRootNode: () => FakeNode
  contains: (other: FakeNode | null) => boolean
  closest: (selector: string) => FakeNode | null
  elementFromPoint?: (x: number, y: number) => FakeNode | null
  classes?: string[]
}
type FakeDoc = FakeNode & { body: FakeNode; defaultView: FakeTarget }
type FakeShadow = FakeNode & { host: FakeNode } & FakeTarget
interface FakeTarget {
  added: string[]
  addEventListener: (type: string, fn: unknown, capture?: boolean) => void
  removeEventListener: (type: string, fn: unknown, capture?: boolean) => void
}

const target = (): FakeTarget => {
  const t: FakeTarget = {
    added: [],
    addEventListener: (type, _fn, capture) => t.added.push(`+${type}:${String(capture)}`),
    removeEventListener: (type, _fn, capture) => t.added.push(`-${type}:${String(capture)}`),
  }
  return t
}

const base = (name: string, nodeType: number, parent: FakeNode | null, doc: FakeDoc | null) => {
  const n: FakeNode = {
    name,
    nodeType,
    parentNode: parent,
    ownerDocument: doc,
    getRootNode() {
      let at: FakeNode = n
      while (at.parentNode) at = at.parentNode
      return at
    },
    contains(other) {
      for (let at = other; at; at = at.parentNode) if (at === n) return true
      return false
    },
    closest(selector) {
      const wanted = selector.split(',').map((s) => s.trim().replace(/^\./, ''))
      for (let at: FakeNode | null = n; at; at = at.parentNode)
        if (at.classes?.some((c) => wanted.includes(c))) return at
      return null
    },
  }
  return n
}

const makeDoc = (): FakeDoc => {
  const doc = base('document', 9, null, null) as FakeDoc
  doc.body = base('body', 1, doc, doc)
  doc.defaultView = target()
  doc.activeElement = doc.body
  return doc
}
const el = (name: string, parent: FakeNode, doc: FakeDoc, classes?: string[]): FakeNode => {
  const n = base(name, 1, parent, doc)
  if (classes) n.classes = classes
  return n
}
const attachShadow = (host: FakeNode, doc: FakeDoc): FakeShadow => {
  const shadow = Object.assign(base(`#shadow(${host.name})`, 11, null, doc), target(), {
    host,
  }) as FakeShadow
  shadow.activeElement = null
  host.shadowRoot = shadow
  return shadow
}

/** A page with the chat in an open shadow root: document > body > host >> chat > button. */
const shadowPage = () => {
  const doc = makeDoc()
  const host = el('host', doc.body, doc)
  const shadow = attachShadow(host, doc)
  const chat = el('chat', shadow, doc, ['awr-chat'])
  const button = el('button', chat, doc)
  const outside = el('outside', doc.body, doc)
  return { doc, host, shadow, chat, button, outside }
}

/** The same page in the light DOM: document > body > chat > button. */
const lightPage = () => {
  const doc = makeDoc()
  const chat = el('chat', doc.body, doc, ['awr-chat'])
  const button = el('button', chat, doc)
  const outside = el('outside', doc.body, doc)
  return { doc, chat, button, outside }
}

const event = (target: FakeNode, path: FakeNode[] | undefined) =>
  ({
    target,
    ...(path ? { composedPath: () => path } : {}),
  }) as unknown as Event

const N = (n: FakeNode) => n as unknown as Node

test('rootOf: the shadow root a node is in, else its document; detached nodes answer their document', () => {
  const s = shadowPage()
  assert.equal(rootOf(N(s.button)), s.shadow)
  assert.equal(rootOf(N(s.outside)), s.doc)
  assert.equal(rootOf(N(s.doc)), s.doc)
  const l = lightPage()
  assert.equal(rootOf(N(l.button)), l.doc)
  const loose = base('loose', 1, null, l.doc)
  const child = el('child', loose, l.doc)
  assert.equal(rootOf(N(child)), l.doc, 'never the detached subtree')
  assert.equal(isShadowRoot(s.shadow), true)
  assert.equal(isShadowRoot(s.doc), false)
  assert.equal(isShadowRoot(base('fragment', 11, null, s.doc)), false, 'a fragment with no host')
})

test('activeElementOf: the focus as the root sees it - null outside a shadow root, the document’s in light DOM', () => {
  const s = shadowPage()
  // The focus on the button inside: the document sees the host, the shadow root the button.
  s.doc.activeElement = s.host
  s.shadow.activeElement = s.button
  assert.equal(activeElementOf(N(s.chat)), s.button)
  assert.equal(activeElementOf(s.shadow as unknown as ShadowRoot), s.button)
  // The focus on a field of the page: none inside.
  s.doc.activeElement = s.outside
  s.shadow.activeElement = null
  assert.equal(activeElementOf(N(s.chat)), null)
  const l = lightPage()
  l.doc.activeElement = l.button
  assert.equal(activeElementOf(N(l.chat)), l.button, 'document.activeElement')
})

test('deepActiveElement follows the focus down through nested shadow roots', () => {
  const s = shadowPage()
  const inner = el('inner-host', s.chat, s.doc)
  const innerShadow = attachShadow(inner, s.doc)
  const field = el('field', innerShadow, s.doc)
  s.doc.activeElement = s.host
  s.shadow.activeElement = inner
  innerShadow.activeElement = field
  assert.equal(deepActiveElement(s.doc as unknown as Document), field)
  assert.equal(deepActiveElement(s.shadow as unknown as ShadowRoot), field)
  const l = lightPage()
  l.doc.activeElement = l.button
  assert.equal(deepActiveElement(l.doc as unknown as Document), l.button)
})

test('nothingFocused: no active element, or the body', () => {
  const l = lightPage()
  l.doc.activeElement = l.doc.body
  assert.equal(nothingFocused(l.doc as unknown as Document), true)
  l.doc.activeElement = null
  assert.equal(nothingFocused(l.doc as unknown as Document), true)
  l.doc.activeElement = l.outside
  assert.equal(nothingFocused(l.doc as unknown as Document), false)
})

test('composedContains crosses shadow boundaries up to the host; one tree is contains', () => {
  const s = shadowPage()
  assert.equal(composedContains(N(s.host), N(s.button)), true)
  assert.equal(composedContains(N(s.doc.body), N(s.button)), true)
  assert.equal(composedContains(N(s.chat), N(s.button)), true)
  assert.equal(composedContains(N(s.chat), N(s.outside)), false)
  assert.equal(composedContains(N(s.button), N(s.chat)), false)
  assert.equal(composedContains(N(s.button), null), false)
  const l = lightPage()
  assert.equal(composedContains(N(l.chat), N(l.button)), l.chat.contains(l.button))
  assert.equal(composedContains(N(l.chat), N(l.outside)), l.chat.contains(l.outside))
})

test('guard isEventInside: a click inside a shadow root is inside, though the document sees the host', () => {
  const s = shadowPage()
  // From the document: the target is the host, the path starts at the button.
  const inside = event(s.host, [s.button, s.chat, s.shadow, s.host, s.doc.body, s.doc])
  assert.equal(isEventInside(inside, N(s.chat)), true)
  assert.equal(eventTargetOf(inside), s.button)
  // A click on the page beside it.
  const beside = event(s.outside, [s.outside, s.doc.body, s.doc])
  assert.equal(isEventInside(beside, N(s.chat)), false)
  assert.equal(isEventInside(inside, null), false)
  // Mutation check: the old question (`chat.contains(event.target)`) puts the click outside.
  assert.equal(s.chat.contains(s.host), false, 'the old check would have closed the menu')
})

test('isEventInside in the light DOM is chat.contains(target), whatever the path says', () => {
  const l = lightPage()
  const onButton = event(l.button, [l.button, l.chat, l.doc.body, l.doc])
  assert.equal(isEventInside(onButton, N(l.chat)), true)
  assert.equal(isEventInside(event(l.outside, [l.outside, l.doc.body]), N(l.chat)), false)
  // A target removed during the dispatch (its path still names the chat): contains decides, as before.
  const removed = el('removed', l.chat, l.doc)
  const path = [removed, l.chat, l.doc.body, l.doc]
  removed.parentNode = null
  assert.equal(isEventInside(event(removed, path), N(l.chat)), false)
  // No composedPath at all (an old engine): contains.
  assert.equal(isEventInside(event(l.button, undefined), N(l.chat)), true)
  assert.equal(eventTargetOf(event(l.button, undefined)), l.button)
})

test('guard deepElementFromPoint: through the host to what is on top inside; a cover from outside stays', () => {
  const s = shadowPage()
  // The button is on top: the document answers the host, the shadow root the button.
  s.doc.elementFromPoint = () => s.host
  s.shadow.elementFromPoint = () => s.button
  assert.equal(deepElementFromPoint(s.doc as unknown as Document, 1, 1), s.button)
  // Something of the page covers it: the document answers that, nothing is entered.
  s.doc.elementFromPoint = () => s.outside
  assert.equal(deepElementFromPoint(s.doc as unknown as Document, 1, 1), s.outside)
  // The shadow root answers something not of its tree: the host stays the answer.
  s.doc.elementFromPoint = () => s.host
  s.shadow.elementFromPoint = () => s.outside
  assert.equal(deepElementFromPoint(s.doc as unknown as Document, 1, 1), s.host)
  // A closed shadow root (no `shadowRoot`): the host.
  s.host.shadowRoot = null
  assert.equal(deepElementFromPoint(s.doc as unknown as Document, 1, 1), s.host)
  // Mutation check: the document's own answer is the host, which the button does not contain.
  assert.equal(s.button.contains(s.host), false)
})

test('deepElementFromPoint in the light DOM is document.elementFromPoint', () => {
  const l = lightPage()
  l.doc.elementFromPoint = () => l.button
  assert.equal(deepElementFromPoint(l.doc as unknown as Document, 3, 4), l.button)
  l.doc.elementFromPoint = () => null
  assert.equal(deepElementFromPoint(l.doc as unknown as Document, 3, 4), null)
})

test('shadowRootsAround and listenScrollAround: the window, and every shadow root around', () => {
  const s = shadowPage()
  assert.deepEqual(shadowRootsAround(N(s.button)), [s.shadow])
  const stop = listenScrollAround(N(s.button), () => {})
  assert.deepEqual(s.doc.defaultView.added, ['+scroll:true'])
  assert.deepEqual(s.shadow.added, ['+scroll:true'])
  stop()
  assert.deepEqual(s.shadow.added, ['+scroll:true', '-scroll:true'])
  const l = lightPage()
  assert.deepEqual(shadowRootsAround(N(l.button)), [])
  listenScrollAround(N(l.button), () => {})()
  assert.deepEqual(l.doc.defaultView.added, ['+scroll:true', '-scroll:true'], 'the window only')
})

test('portalHostOf: the chat element, else the shadow root, else the body', () => {
  const s = shadowPage()
  assert.equal(portalHostOf(s.button as unknown as Element, '.awr-chat, .awr-theme'), s.chat)
  const bare = el('bare', s.shadow, s.doc)
  assert.equal(portalHostOf(bare as unknown as Element, '.awr-chat, .awr-theme'), s.shadow)
  const l = lightPage()
  assert.equal(portalHostOf(l.button as unknown as Element, '.awr-chat, .awr-theme'), l.chat)
  assert.equal(portalHostOf(l.outside as unknown as Element, '.awr-chat'), l.doc.body)
})
