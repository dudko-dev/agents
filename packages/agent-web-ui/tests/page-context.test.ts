import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  addressWithoutQuery,
  capPageContext,
  createPageContextCollector,
  focusEntries,
  isEditableElement,
  isSecretField,
  PAGE_CONTEXT_ASK_ON_SEND,
  PAGE_CONTEXT_SELECTION_MAX,
  PAGE_CONTEXT_VALUE_MAX,
  pageContextOff,
  pageContextRows,
  trackPageFocus,
  roundCoordinate,
  withoutAskOnSend,
  type PageContextElement,
  type PageContextEnv,
  type PageContextOptions,
} from '../dist/index.js'

// The page context's collectors on a fake page. Every collector is a switch, all OFF by default;
// each rule that keeps something private (a secret field's value, the query of an address, the
// location before a send, a refused location) is a guard: a test each, and a mutation check.

const el = (
  tagName: string,
  attrs: Record<string, string> = {},
  more: Partial<PageContextElement> = {},
): PageContextElement => ({
  tagName: tagName.toUpperCase(),
  getAttribute: (n) => attrs[n] ?? null,
  ...more,
})

type GeoCall = { ok: (p: unknown) => void; fail: (e: { code: number }) => void }

const fakeEnv = (over: Partial<PageContextEnv> = {}) => {
  const geoCalls: GeoCall[] = []
  let now = 1_000_000
  const env: PageContextEnv = {
    location: {
      href: 'https://shop.test/cart/checkout?token=SECRET#pay',
      pathname: '/cart/checkout',
    },
    document: {
      title: '  Checkout\n — Shop ',
      referrer: 'https://mail.test/inbox?session=SECRET',
      documentElement: { lang: 'de-AT', scrollHeight: 3000 },
      activeElement: null,
      querySelectorAll: () => [],
      getElementById: () => null,
    },
    getSelection: () => ({ toString: () => '  selected words  ' }),
    innerWidth: 390,
    innerHeight: 1000,
    scrollY: 1000,
    matchMedia: (q) => ({ matches: q.includes('dark') || q.includes('coarse') }),
    geolocation: {
      getCurrentPosition: (ok, fail) => {
        geoCalls.push({ ok: ok as GeoCall['ok'], fail })
      },
    },
    now: () => now,
    timeZone: () => 'Europe/Vienna',
    screenWidth: 390,
    ...over,
  }
  return {
    env,
    geoCalls,
    tick: (ms: number) => {
      now += ms
    },
  }
}

const collectorFor = (options: PageContextOptions, env: PageContextEnv) =>
  createPageContextCollector(
    () => options,
    () => env,
  )

// ── off by default ──────────────────────────────────────────────────────────

test('off: no options, no collector on, every switch false = nothing, not even a read', async () => {
  let reads = 0
  const { env } = fakeEnv()
  const spy = new Proxy(env, {
    get: (t, k) => {
      reads += 1
      return t[k as keyof PageContextEnv]
    },
  })
  for (const o of [undefined, {}, { collect: {} }, { collect: { url: false, title: false } }]) {
    assert.equal(pageContextOff(o as PageContextOptions), true)
    const c = createPageContextCollector(
      () => o as PageContextOptions,
      () => spy,
    )
    assert.equal(await c.collect({ ask: true }), undefined)
    assert.equal(c.preview(), undefined)
  }
  assert.equal(reads, 0, 'the page was not read at all')
})

test('each collector is its own switch', async () => {
  const { env } = fakeEnv()
  assert.deepEqual(await collectorFor({ collect: { title: true } }, env).collect(), {
    title: 'Checkout — Shop',
  })
  assert.deepEqual(await collectorFor({ collect: { path: true } }, env).collect(), {
    path: '/cart/checkout',
  })
  assert.deepEqual(await collectorFor({ collect: { language: true } }, env).collect(), {
    language: 'de-AT',
  })
  assert.deepEqual(await collectorFor({ collect: { viewport: true } }, env).collect(), {
    viewport: '390x1000',
  })
  assert.deepEqual(await collectorFor({ collect: { scroll: true } }, env).collect(), {
    scroll: '50% (1000px)',
  })
  assert.deepEqual(await collectorFor({ collect: { colorScheme: true } }, env).collect(), {
    colorScheme: 'dark',
  })
  assert.deepEqual(await collectorFor({ collect: { device: true } }, env).collect(), {
    device: 'phone',
  })
  const time = await collectorFor({ collect: { time: true } }, env).collect()
  assert.equal(time?.timeZone, 'Europe/Vienna')
  assert.match(String(time?.localTime), /^\d{4}-\d\d-\d\dT\d\d:\d\d[+-]\d\d:\d\d$/)
})

// ── the address ─────────────────────────────────────────────────────────────

test('guard address: url and referrer lose their query and fragment', async () => {
  const { env } = fakeEnv()
  const got = await collectorFor({ collect: { url: true, referrer: true } }, env).collect()
  assert.deepEqual(got, {
    url: 'https://shop.test/cart/checkout',
    referrer: 'https://mail.test/inbox',
  })
  assert.ok(!JSON.stringify(got).includes('SECRET'))
  assert.equal(addressWithoutQuery('javascript:alert(1)'), undefined)
  assert.equal(addressWithoutQuery('not a url'), undefined)
})

// ── the focus ───────────────────────────────────────────────────────────────

const focusOf = (active: PageContextElement, includeValues = false) =>
  focusEntries({ document: { activeElement: active, getElementById: () => null } }, includeValues)

test('focus: role, accessible name and type; nothing for the body', () => {
  assert.deepEqual(focusOf(el('button', { 'aria-label': 'Pay now' }, { textContent: 'x' })), {
    'focus.role': 'button',
    'focus.label': 'Pay now',
    'focus.type': 'button',
  })
  assert.deepEqual(
    focusOf(
      el('input', {}, { type: 'email', value: 'a@b.test', labels: [{ textContent: 'E-mail' }] }),
    ),
    { 'focus.role': 'textbox', 'focus.label': 'E-mail', 'focus.type': 'input:email' },
  )
  assert.deepEqual(focusOf(el('body')), {})
})

test('guard focus value: only with includeValues', () => {
  const field = el('input', { placeholder: 'Search' }, { type: 'text', value: 'my query' })
  assert.equal(focusOf(field)['focus.value'], undefined)
  assert.equal(focusOf(field, true)['focus.value'], 'my query')
})

test('guard focus value: a field never names itself by its own value', () => {
  const field = el('textarea', {}, { value: 'private draft', textContent: 'private draft' })
  assert.equal(focusOf(field)['focus.label'], undefined)
  assert.ok(!JSON.stringify(focusOf(field)).includes('private'))
})

// An editable region is a FIELD: its typed text is its value, never its label.
for (const [name, field] of [
  [
    'contenteditable',
    el(
      'div',
      { contenteditable: 'true' },
      { isContentEditable: true, textContent: 'my private draft' },
    ),
  ],
  [
    'a node inside a contenteditable (inherited)',
    el('p', {}, { isContentEditable: true, textContent: 'my private draft' }),
  ],
  [
    'contenteditable="" (attribute only)',
    el('div', { contenteditable: '' }, { textContent: 'my private draft' }),
  ],
  ['role=textbox', el('div', { role: 'textbox' }, { textContent: 'my private draft' })],
  ['role=searchbox', el('div', { role: 'searchbox' }, { textContent: 'my private draft' })],
  ['role=combobox', el('div', { role: 'combobox' }, { textContent: 'my private draft' })],
  ['role=spinbutton', el('div', { role: 'spinbutton' }, { textContent: 'my private draft' })],
] as const) {
  test(`guard focus: a ${name} is a field - its text never its label, its value only with includeValues`, () => {
    assert.equal(isEditableElement(field), true)
    const off = focusOf(field)
    assert.equal(off['focus.label'], undefined)
    assert.ok(!JSON.stringify(off).includes('private'), JSON.stringify(off))
    assert.equal(focusOf(field, true)['focus.value'], 'my private draft')
  })
}

test('guard focus: an editable region is named by its accessible name, never its content', () => {
  const field = el(
    'div',
    { contenteditable: 'true', 'aria-label': 'Reply' },
    { isContentEditable: true, textContent: 'my private draft' },
  )
  assert.deepEqual(focusOf(field), {
    'focus.role': 'textbox',
    'focus.label': 'Reply',
    'focus.type': 'div',
  })
  // contenteditable="false" and a plain button are not fields: a button names itself by its text.
  assert.equal(isEditableElement(el('div', { contenteditable: 'false' })), false)
  assert.equal(focusOf(el('button', {}, { textContent: 'Pay now' }))['focus.label'], 'Pay now')
})

test('guard focus: a secret editable region never gives its value', () => {
  const field = el(
    'div',
    { role: 'textbox', autocomplete: 'one-time-code' },
    { textContent: '123456' },
  )
  assert.ok(!JSON.stringify(focusOf(field, true)).includes('123456'))
})

for (const [name, field] of [
  ['password', el('input', {}, { type: 'password', value: 'hunter2' })],
  ['PASSWORD (case)', el('input', {}, { type: 'PASSWORD', value: 'hunter2' })],
  ['hidden', el('input', {}, { type: 'hidden', value: 'hunter2' })],
  ['cc-number', el('input', { autocomplete: 'cc-number' }, { type: 'text', value: 'hunter2' })],
  [
    'cc-csc in a list',
    el('input', { autocomplete: 'billing cc-csc' }, { type: 'text', value: 'hunter2' }),
  ],
  [
    'one-time-code',
    el('input', { autocomplete: 'one-time-code' }, { type: 'text', value: 'hunter2' }),
  ],
  [
    'current-password',
    el('input', { autocomplete: 'current-password' }, { type: 'text', value: 'hunter2' }),
  ],
] as const) {
  test(`guard focus value: never for a ${name} field, even with includeValues`, () => {
    assert.equal(isSecretField(field), true)
    const got = focusOf(field, true)
    assert.equal(got['focus.value'], undefined)
    assert.ok(!JSON.stringify(got).includes('hunter2'))
  })
}

test('focus value: capped', () => {
  const field = el('input', {}, { type: 'text', value: 'v'.repeat(PAGE_CONTEXT_VALUE_MAX * 2) })
  assert.equal(String(focusOf(field, true)['focus.value']).length, PAGE_CONTEXT_VALUE_MAX)
})

// ── the selection ───────────────────────────────────────────────────────────

test('guard selection: trimmed and capped (default and maxChars)', async () => {
  const long = fakeEnv({ getSelection: () => ({ toString: () => 's'.repeat(5000) }) }).env
  const got = await collectorFor({ collect: { selection: true } }, long).collect()
  assert.equal(String(got?.selection).length, PAGE_CONTEXT_SELECTION_MAX)
  const small = await collectorFor({ collect: { selection: { maxChars: 10 } } }, long).collect()
  assert.equal(String(small?.selection).length, 10)
  const { env } = fakeEnv()
  assert.deepEqual(await collectorFor({ collect: { selection: true } }, env).collect(), {
    selection: 'selected words',
  })
})

// ── the headings ────────────────────────────────────────────────────────────

test('headings: only those in view', async () => {
  const h = (text: string, top: number) =>
    el('h2', {}, { textContent: text, getBoundingClientRect: () => ({ top, bottom: top + 20 }) })
  const { env } = fakeEnv({
    document: {
      querySelectorAll: () => [
        h('Above', -100),
        h('Providers', 10),
        h('Keys', 500),
        h('Below', 2000),
      ],
    },
  })
  assert.deepEqual(await collectorFor({ collect: { headings: true } }, env).collect(), {
    headings: 'Providers / Keys',
  })
})

// ── the location ────────────────────────────────────────────────────────────

const GEO = { coords: { latitude: 48.208176, longitude: 16.373819, accuracy: 12 } }

test('guard geolocation: off unless switched on - the browser is never asked', async () => {
  const { env, geoCalls } = fakeEnv()
  await collectorFor({ collect: { title: true } }, env).collect({ ask: true })
  assert.equal(geoCalls.length, 0)
})

test('guard geolocation: a preview never asks; it says the location is asked on send', () => {
  const { env, geoCalls } = fakeEnv()
  const c = collectorFor({ collect: { geolocation: true } }, env)
  const preview = c.preview()
  assert.equal(geoCalls.length, 0, 'no prompt from a preview')
  assert.equal(preview?.['geo.latitude'] as unknown, PAGE_CONTEXT_ASK_ON_SEND)
  assert.equal(withoutAskOnSend(preview), undefined)
  assert.deepEqual(pageContextRows(preview, 'asked when you send'), [
    { key: 'geo', value: 'asked when you send' },
  ])
})

test('guard geolocation: a collect without ask (a send mid-run) never asks', async () => {
  const { env, geoCalls } = fakeEnv()
  const c = collectorFor({ collect: { geolocation: true, title: true } }, env)
  assert.deepEqual(await c.collect(), { title: 'Checkout — Shop' })
  assert.equal(geoCalls.length, 0)
})

test('guard geolocation: asked at send, rounded to the precision (default 2)', async () => {
  const { env, geoCalls } = fakeEnv()
  const c = collectorFor({ collect: { geolocation: true } }, env)
  const pending = c.collect({ ask: true })
  assert.equal(geoCalls.length, 1)
  geoCalls[0].ok(GEO)
  assert.deepEqual(await pending, {
    'geo.latitude': 48.21,
    'geo.longitude': 16.37,
    'geo.accuracy': 1110,
  })
  const precise = collectorFor({ collect: { geolocation: { precision: 4 } } }, fakeEnv().env)
  assert.equal(roundCoordinate(48.208176, 4), 48.2082)
  assert.equal(roundCoordinate(48.208176, 0), 48)
  assert.equal(roundCoordinate(48.208176, 99), 48.208176)
  void precise
})

test('guard geolocation: cached for maxAgeMs, then asked again', async () => {
  const { env, geoCalls, tick } = fakeEnv()
  const c = collectorFor({ collect: { geolocation: { maxAgeMs: 60_000 } } }, env)
  const first = c.collect({ ask: true })
  geoCalls[0].ok(GEO)
  await first
  assert.ok(c.preview()?.['geo.latitude'] === 48.21, 'the preview shows the known position')
  await c.collect({ ask: true })
  assert.equal(geoCalls.length, 1, 'reused within the max age')
  tick(60_001)
  void c.collect({ ask: true })
  assert.equal(geoCalls.length, 2, 'asked again after it')
})

test('guard geolocation: after a refusal never asked again, silently or not', async () => {
  const { env, geoCalls } = fakeEnv()
  const c = collectorFor({ collect: { geolocation: true, title: true } }, env)
  const first = c.collect({ ask: true })
  geoCalls[0].fail({ code: 1 })
  assert.deepEqual(await first, { title: 'Checkout — Shop' })
  assert.equal(c.geolocationDenied, true)
  assert.deepEqual(await c.collect({ ask: true }), { title: 'Checkout — Shop' })
  assert.equal(geoCalls.length, 1, 'not asked again')
  assert.equal(c.preview()?.['geo.latitude'], undefined, 'nor promised in the preview')
})

test('geolocation: another failure (timeout, unavailable) is asked again next time', async () => {
  const { env, geoCalls } = fakeEnv()
  const c = collectorFor({ collect: { geolocation: true } }, env)
  const first = c.collect({ ask: true })
  geoCalls[0].fail({ code: 3 })
  assert.equal(await first, undefined)
  void c.collect({ ask: true })
  assert.equal(geoCalls.length, 2)
})

// ── extra, include / exclude, the cap ───────────────────────────────────────

test('extra merges on top; include / exclude; non-flat extra values dropped', async () => {
  const { env } = fakeEnv()
  const c = collectorFor(
    {
      collect: { title: true, path: true },
      extra: () => ({ title: 'Host title', plan: 'pro', n: 3, skip: undefined, obj: {} as never }),
      exclude: ['path'],
    },
    env,
  )
  assert.deepEqual(await c.collect(), { title: 'Host title', plan: 'pro', n: 3 })
  const only = collectorFor({ collect: { title: true, path: true }, include: ['path'] }, env)
  assert.deepEqual(await only.collect(), { path: '/cart/checkout' })
  const throwing = collectorFor(
    {
      collect: { path: true },
      extra: () => {
        throw new Error('host bug')
      },
    },
    env,
  )
  assert.deepEqual(await throwing.collect(), { path: '/cart/checkout' })
})

test('guard cap: keys and values together within maxChars', async () => {
  const capped = capPageContext({ a: 'x'.repeat(100), b: 'y'.repeat(100) }, 50)
  const total = Object.entries(capped).reduce((n, [k, v]) => n + k.length + 2 + String(v).length, 0)
  assert.ok(total <= 50, String(total))
  assert.deepEqual(Object.keys(capped), ['a'])
  const { env } = fakeEnv()
  const c = collectorFor({ collect: { url: true, title: true }, maxChars: 20 }, env)
  const got = await c.collect()
  const t2 = Object.entries(got ?? {}).reduce((n, [k, v]) => n + k.length + 2 + String(v).length, 0)
  assert.ok(t2 <= 20)
})

// ── the tracker: what is focused / selected OUTSIDE the chat ────────────────

const trackedDoc = () => {
  const listeners = new Map<string, ((e: unknown) => void)[]>()
  const doc = {
    activeElement: null as unknown,
    selection: { text: '', anchorNode: null as unknown },
    addEventListener: (t: string, fn: (e: unknown) => void) =>
      listeners.set(t, [...(listeners.get(t) ?? []), fn]),
    removeEventListener: (t: string, fn: (e: unknown) => void) =>
      listeners.set(
        t,
        (listeners.get(t) ?? []).filter((f) => f !== fn),
      ),
    getSelection: () => ({
      toString: () => doc.selection.text,
      anchorNode: doc.selection.anchorNode,
    }),
    fire: (t: string, target?: unknown) =>
      (listeners.get(t) ?? []).forEach((f) => f({ target, composedPath: () => [target] })),
    count: () => [...listeners.values()].reduce((n, l) => n + l.length, 0),
  }
  return doc
}

test("tracker: the focus and the selection outside the chat are what is read; the chat's own are not", async () => {
  const doc = trackedDoc()
  const chat = new Set<unknown>()
  const composer = el('textarea', {}, { value: 'my draft' })
  chat.add(composer)
  const field = el('input', { 'aria-label': 'Card holder' }, { type: 'text' })
  const t = trackPageFocus(doc as never, (n) => chat.has(n))
  doc.activeElement = field
  doc.fire('focusin', field)
  doc.selection = { text: 'chosen words', anchorNode: field }
  doc.fire('selectionchange')
  // The person clicks into the composer: the focus and the selection move into the chat.
  doc.activeElement = composer
  doc.fire('focusin', composer)
  doc.selection = { text: '', anchorNode: composer }
  doc.fire('selectionchange')
  assert.equal(t.element(), field)
  assert.equal(t.selection(), 'chosen words')
  const { env } = fakeEnv()
  const c = collectorFor({ collect: { focus: { includeValues: true }, selection: true } }, env)
  c.setTracker(t)
  assert.deepEqual(await c.collect(), {
    'focus.role': 'textbox',
    'focus.label': 'Card holder',
    'focus.type': 'input:text',
    selection: 'chosen words',
  })
  t.stop()
  assert.equal(doc.count(), 0, 'stop lets go of every listener')
  assert.equal(t.element(), undefined)
})
