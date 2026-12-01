import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  canvasCoverage,
  describeElement,
  fieldState,
  isCanvasDominant,
  isSecretTarget,
  nameOf,
  roleOf,
  type ElementLike,
} from '../src/page/dom.ts'

/** A fake element: a tag, attributes, and the properties the rules read. */
const el = (
  tagName: string,
  attrs: Record<string, string> = {},
  props: Partial<ElementLike> = {},
): ElementLike => ({
  tagName: tagName.toUpperCase(),
  getAttribute: (n) => (Object.hasOwn(attrs, n) ? attrs[n] : null),
  ...(attrs.type ? { type: attrs.type } : {}),
  ...props,
})

test('roles: explicit first, then the tag', () => {
  assert.equal(roleOf(el('div', { role: 'Button Link' })), 'button')
  assert.equal(roleOf(el('a', { href: '/x' })), 'link')
  assert.equal(roleOf(el('a')), 'generic')
  assert.equal(roleOf(el('input', { type: 'checkbox' })), 'checkbox')
  assert.equal(roleOf(el('input', { type: 'submit' })), 'button')
  assert.equal(roleOf(el('input')), 'textbox')
  assert.equal(roleOf(el('select')), 'combobox')
  assert.equal(roleOf(el('h2')), 'heading')
  assert.equal(roleOf(el('div', { contenteditable: '' })), 'textbox')
  assert.equal(roleOf(el('canvas')), 'canvas')
})

test('guard: a field is never named by its content - a password never becomes a name', () => {
  const pw = el('input', { type: 'password' }, { value: 'hunter2', textContent: 'hunter2' })
  assert.equal(nameOf(pw), '')
  const area = el('textarea', {}, { textContent: 'my private note' })
  assert.equal(nameOf(area), '')
  const editable = el('div', { contenteditable: 'true' }, { textContent: 'draft text' })
  assert.equal(nameOf(editable), '')
  // Labels are names.
  const labelled = el('input', {}, { labels: [{ textContent: '  Your\nname ' }], value: 'Ada' })
  assert.equal(nameOf(labelled), 'Your name')
  assert.equal(nameOf(el('button', {}, { textContent: 'Send' })), 'Send')
  assert.equal(
    nameOf(el('div', { 'aria-labelledby': 'a b' }), (id) => ({
      textContent: id === 'a' ? 'First' : 'Second',
    })),
    'First Second',
  )
  assert.equal(nameOf(el('input', { type: 'submit', value: 'Go' })), 'Go')
  // Clipped and on one line.
  assert.equal(nameOf(el('button', { 'aria-label': `a\u2028b ${'x'.repeat(200)}` })).length, 80)
  assert.doesNotMatch(nameOf(el('button', { 'aria-label': 'a\u2028b' })), /\u2028/)
})

test('guard: secret fields - marked by the page, or named so', () => {
  const secret = [
    el('input', { type: 'password' }),
    el('input', { type: 'hidden' }),
    el('input', { autocomplete: 'cc-number' }),
    el('input', { autocomplete: 'one-time-code' }),
    el('input', { autocomplete: 'new-password' }),
    el('input', { name: 'cardnumber' }),
    el('input', { id: 'cvc' }),
    el('input', { placeholder: 'Security code' }),
    el('input', { 'aria-label': 'PIN' }),
    el('input', {}, { labels: [{ textContent: 'Verification code' }] }),
    el('div', { contenteditable: 'true', 'aria-label': 'Passphrase' }),
  ]
  for (const e of secret) assert.equal(isSecretTarget(e), true, JSON.stringify(e))
  const plain = [
    el('input', { name: 'email' }),
    el('input', { 'aria-label': 'Spinner' }),
    el('button', { 'aria-label': 'Forgot password?' }), // not a field
    el('textarea', { name: 'comment' }),
  ]
  for (const e of plain) assert.equal(isSecretTarget(e), false, JSON.stringify(e))
})

test('guard: fieldState never reads a secret field’s value, and clips the others', () => {
  const pw = el('input', { type: 'password' }, { value: 'hunter2' })
  assert.deepEqual(fieldState(pw), ['secret field: its value is never read'])
  const card = el('input', { name: 'card-number' }, { value: '4111 1111 1111 1111' })
  assert.doesNotMatch(JSON.stringify(fieldState(card)), /4111/)
  const name = el('input', {}, { value: 'Ada' })
  assert.deepEqual(fieldState(name), ['value="Ada"'])
  const long = el('input', {}, { value: 'x'.repeat(500) })
  assert.ok(fieldState(long)[0].length < 110)
  assert.deepEqual(fieldState(el('input', { type: 'checkbox' }, { checked: true })), ['checked'])
  assert.deepEqual(fieldState(el('button', {}, { disabled: true })), ['disabled'])
  assert.equal(describeElement('button', 'Say "hi"'), 'button "Say \\"hi\\""')
  assert.equal(describeElement('main', ''), 'main')
})

test('canvas pages: coverage of the largest canvas in the view, and when a page counts as one', () => {
  const view = { width: 1000, height: 800 }
  assert.equal(canvasCoverage([], view), 0)
  assert.equal(canvasCoverage([{ left: 0, top: 0, width: 1000, height: 800 }], view), 1)
  // Clipped to the view.
  assert.equal(canvasCoverage([{ left: -500, top: 0, width: 1000, height: 800 }], view), 0.5)
  assert.equal(canvasCoverage([{ left: 0, top: 900, width: 1000, height: 800 }], view), 0)
  assert.equal(isCanvasDominant(0.9, 0, 10), true)
  assert.equal(isCanvasDominant(0.9, 20, 10), false) // a page with its own controls
  assert.equal(isCanvasDominant(0.3, 0, 10), false)
  assert.equal(isCanvasDominant(0.9, 0, 5000), false) // a page with text around a chart
})

test('guard: a ref names its document - a ref of an earlier page is refused, never looked up', async () => {
  const { refProblem, refText, newDocTag, DOC_TAG, REF_PATTERN } =
    await import('../src/page/refs.ts')
  assert.equal(refText(12, 'k3f9q'), 'e12-k3f9q')
  assert.equal(refProblem('e12-k3f9q', 'k3f9q'), undefined)
  // The same number on the page shown now is another element: refused as a ref of another page.
  assert.match(
    String(refProblem('e12-aaaaa', 'k3f9q')),
    /no longer shows .* take a new page_snapshot/,
  )
  for (const bad of ['e12', 'e0-k3f9q', 'e12-K3F9Q', 'x12-k3f9q', 'e12-k3f9qq'])
    assert.match(String(refProblem(bad, 'k3f9q')), /not a ref/, bad)
  const tag = newDocTag((b) => b.set([0, 50, 100, 150, 200]))
  assert.match(tag, DOC_TAG)
  assert.ok(REF_PATTERN.test(refText(1, tag)))
})
