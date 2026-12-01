// The Studio's half of the live preview's protocol (src/site-preview.ts): where it runs, when a
// frame may get scripts, and which messages are believed. The loader's half is tested in
// apps/app-sandbox/tests/site-preview.test.ts; both together in e2e/live-preview.spec.ts.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  filesMessage,
  LIVE_PREVIEW_SANDBOX,
  liveFrameAllowed,
  loaderUrl,
  newNonce,
  readLoaderMessage,
  SITE_PREVIEW_ORIGIN,
  sitePath,
  sitePreviewOriginFor,
} from '../src/site-preview.ts'
import { PREVIEW_SANDBOX } from '../src/preview.ts'

test('the preview runs on the sandbox Worker on the site, on the other loopback name locally', () => {
  assert.equal(SITE_PREVIEW_ORIGIN, 'https://agent-demo-apps.dudko.workers.dev')
  const at = (protocol: string, hostname: string, port = '') =>
    sitePreviewOriginFor({ protocol, hostname, port })
  assert.equal(at('https:', 'agent.dudko.dev'), SITE_PREVIEW_ORIGIN)
  assert.equal(at('https:', 'abc-agents.dudko.workers.dev'), SITE_PREVIEW_ORIGIN)
  assert.equal(at('http:', '127.0.0.1', '4176'), 'http://localhost:4176')
  assert.equal(at('http:', 'localhost', '5175'), 'http://127.0.0.1:5175')
  assert.equal(
    loaderUrl('http://localhost:4176', 'abc'),
    'http://localhost:4176/site-preview/v1/#n=abc',
  )
})

test('guard: scripts and an own origin only for a frame on ANOTHER origin', () => {
  assert.equal(LIVE_PREVIEW_SANDBOX, 'allow-scripts allow-same-origin')
  // The fallback keeps running nothing.
  assert.equal(PREVIEW_SANDBOX, '')
  assert.equal(liveFrameAllowed(SITE_PREVIEW_ORIGIN, 'https://agent.dudko.dev'), true)
  assert.equal(liveFrameAllowed('http://localhost:4176', 'http://127.0.0.1:4176'), true)
  for (const [preview, own] of [
    ['https://agent.dudko.dev', 'https://agent.dudko.dev'],
    ['http://127.0.0.1:4176', 'http://127.0.0.1:4176'],
    ['https://agent.dudko.dev/path', 'https://agent.dudko.dev'],
    ['not a url', 'https://agent.dudko.dev'],
    [SITE_PREVIEW_ORIGIN, 'null'],
  ])
    assert.equal(liveFrameAllowed(preview!, own!), false, `${preview} in ${own}`)
})

test('a nonce is fresh, 32 hex characters (the loader takes 16-64 of [A-Za-z0-9_-])', () => {
  const a = newNonce()
  assert.match(a, /^[a-f0-9]{32}$/)
  assert.notEqual(a, newNonce())
})

const frame = {}
const NONCE = 'f'.repeat(32)
const ORIGIN = 'http://localhost:4176'
const msg = (data: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
  source: frame,
  origin: ORIGIN,
  data: { protocol: 'dd-site-preview', version: 1, nonce: NONCE, ...data },
  ...over,
})

test("guard: only the frame's own loader, on its origin, with its nonce, is listened to", () => {
  const expected = { frame, origin: ORIGIN, nonce: NONCE }
  assert.deepEqual(readLoaderMessage(msg({ type: 'ready' }), expected), { type: 'ready' })
  assert.deepEqual(readLoaderMessage(msg({ type: 'shown' }), expected), { type: 'shown' })
  assert.deepEqual(readLoaderMessage(msg({ type: 'error', reason: 'x' }), expected), {
    type: 'error',
    reason: 'x',
  })
  for (const [why, e] of [
    ['another origin', msg({ type: 'ready' }, { origin: 'https://evil.example' })],
    ["the Studio's own origin", msg({ type: 'ready' }, { origin: 'http://127.0.0.1:4176' })],
    ['another window', msg({ type: 'ready' }, { source: {} })],
    ['another nonce', msg({ type: 'ready', nonce: 'e'.repeat(32) })],
    ['another protocol', msg({ type: 'ready', protocol: 'x' })],
    ['another version', msg({ type: 'ready', version: 2 })],
    ['an unknown type', msg({ type: 'files' })],
  ] as const)
    assert.equal(readLoaderMessage(e, expected), undefined, why)
  // No frame yet: nothing is believed.
  assert.equal(
    readLoaderMessage(msg({ type: 'ready' }), { ...expected, frame: undefined }),
    undefined,
  )
})

test('the files message: relative paths, the buffers transferred', () => {
  const data = new Uint8Array([1, 2]).buffer
  const { message, transfer } = filesMessage(NONCE, 'index.html', [{ path: 'index.html', data }])
  assert.deepEqual(message, {
    protocol: 'dd-site-preview',
    version: 1,
    type: 'files',
    nonce: NONCE,
    entry: 'index.html',
    files: [{ path: 'index.html', data }],
  })
  assert.equal(transfer[0], data)
})

test("a site's paths are relative to its folder and stay in it", () => {
  assert.equal(sitePath('/site/', '/site/index.html'), 'index.html')
  assert.equal(sitePath('/site/', '/site/img/hero 1.png'), 'img/hero 1.png')
  for (const bad of ['/other/index.html', '/site/', '/site/a//b', '/site/a%20b', '/site/a?b'])
    assert.equal(sitePath('/site/', bad), undefined, bad)
})
