// src/scripts/open-page.ts (security boundary): the page opens only a live, successful
// open_site_page result whose URL is this origin + a listed path (+ a docs page's #anchor). Each
// rule has a mutation check: take it out and a test here fails.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPageOpener, pageToOpen } from '../src/scripts/open-page.ts'

const ORIGIN = 'https://agent.dudko.dev'
const PATHS = ['/', '/app/', '/studio/', '/docs/', '/docs/element/', '/terms/']
const result = (url: unknown, over: Record<string, unknown> = {}) => ({
  tool: 'open_site_page',
  callId: '1:1:3',
  ok: true,
  live: true,
  output: { url },
  ...over,
})

test('a live, successful open_site_page of a listed page on this origin: its URL', () => {
  assert.equal(pageToOpen(result(`${ORIGIN}/studio/`), ORIGIN, PATHS), `${ORIGIN}/studio/`)
  assert.equal(pageToOpen(result(`${ORIGIN}/`), ORIGIN, PATHS), `${ORIGIN}/`)
  assert.equal(
    pageToOpen(result(`${ORIGIN}/docs/element/#events`), ORIGIN, PATHS),
    `${ORIGIN}/docs/element/#events`,
  )
  // On a dev server, its own origin.
  const dev = 'http://127.0.0.1:4195'
  assert.equal(pageToOpen(result(`${dev}/app/`), dev, PATHS), `${dev}/app/`)
})

test('guard: only live (a replay, another tab: nothing), only ok, only open_site_page', () => {
  const url = `${ORIGIN}/studio/`
  for (const over of [
    { live: false },
    { live: undefined },
    { live: 'true' },
    { ok: false },
    { ok: undefined },
    { tool: 'contact_author' },
    { tool: 'open_site_page ' },
  ]) {
    assert.equal(pageToOpen(result(url, over), ORIGIN, PATHS), undefined, JSON.stringify(over))
  }
  for (const detail of [undefined, null, 'x', 1, { output: { url } }]) {
    assert.equal(pageToOpen(detail, ORIGIN, PATHS), undefined, String(detail))
  }
  for (const output of [undefined, null, url, { href: url }, { url: 1 }]) {
    assert.equal(pageToOpen({ ...result(url), output }, ORIGIN, PATHS), undefined)
  }
})

test('guard: this origin exactly - no other host, scheme, port, user or lookalike', () => {
  for (const url of [
    'https://evil.example/studio/',
    'http://agent.dudko.dev/studio/',
    'https://agent.dudko.dev:8443/studio/',
    'https://agent.dudko.dev.evil.example/studio/',
    'https://agent.dudko.dev@evil.example/studio/',
    'https://user@agent.dudko.dev/studio/',
    'https://AGENT.dudko.dev/studio/',
    '//agent.dudko.dev/studio/',
    '/studio/',
    'javascript:alert(1)//https://agent.dudko.dev/studio/',
    'https://agent.dudko.dev',
  ]) {
    assert.equal(pageToOpen(result(url), ORIGIN, PATHS), undefined, url)
  }
})

test('guard: a listed path exactly - no other path, query, climb, encoding or second slash', () => {
  for (const url of [
    `${ORIGIN}/mcp/demo`,
    `${ORIGIN}/llms.txt`,
    `${ORIGIN}/studio`,
    `${ORIGIN}/studio/?x=1`,
    `${ORIGIN}/studio/index.html`,
    `${ORIGIN}//evil.example/`,
    `${ORIGIN}/docs/../mcp/demo`,
    `${ORIGIN}/docs/%2e%2e/`,
    `${ORIGIN}/\\evil.example/`,
    `${ORIGIN}/Studio/`,
    `${ORIGIN}/studio/\n`,
    `${ORIGIN}/nope/`,
  ]) {
    assert.equal(pageToOpen(result(url), ORIGIN, PATHS), undefined, url)
  }
  // The list given decides.
  assert.equal(pageToOpen(result(`${ORIGIN}/studio/`), ORIGIN, ['/app/']), undefined)
})

test('guard: an #anchor only on a docs page, only [a-z0-9-]', () => {
  for (const url of [
    `${ORIGIN}/studio/#x`,
    `${ORIGIN}/#x`,
    `${ORIGIN}/docs/#`,
    `${ORIGIN}/docs/#A`,
    `${ORIGIN}/docs/#a?b`,
    `${ORIGIN}/docs/#a/b`,
    `${ORIGIN}/docs/#-a`,
    `${ORIGIN}/docs/#${'a'.repeat(81)}`,
  ]) {
    assert.equal(pageToOpen(result(url), ORIGIN, PATHS), undefined, url)
  }
})

test('guard: the opener - each call id once, nothing after leaving, an anchor here does not leave', () => {
  const went: [string, boolean][] = []
  let here = '/docs/'
  const open = createPageOpener({
    origin: ORIGIN,
    paths: PATHS,
    currentPath: () => here,
    go: (url, leaves) => went.push([url, leaves]),
  })
  // An anchor of this page: goes there, does not leave.
  assert.equal(open(result(`${ORIGIN}/docs/#install`)), true)
  // The same call again (a reconnect, a repeat): nothing.
  assert.equal(open(result(`${ORIGIN}/docs/#install`)), false)
  // No id, or an empty one: nothing.
  assert.equal(open(result(`${ORIGIN}/app/`, { callId: undefined })), false)
  assert.equal(open(result(`${ORIGIN}/app/`, { callId: '' })), false)
  // A refused one is not counted, and does not stop the next.
  assert.equal(open(result('https://evil.example/', { callId: '1:1:4' })), false)
  // Another page: leaves - and nothing after that, whatever its id.
  assert.equal(open(result(`${ORIGIN}/studio/`, { callId: '1:1:5' })), true)
  assert.equal(open(result(`${ORIGIN}/app/`, { callId: '1:1:6' })), false)
  here = '/studio/'
  assert.deepEqual(went, [
    [`${ORIGIN}/docs/#install`, false],
    [`${ORIGIN}/studio/`, true],
  ])
})
