import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { buildManifest, fileCapture, THEME_COLOR } from '../src/pwa/manifest.ts'
import {
  assetTypeOk,
  cacheNameOf,
  cacheable,
  ownCaches,
  staleCaches,
  strategyFor,
} from '../src/pwa/sw-core.ts'
import { isIosDevice, isStandalone } from '../src/pwa/install.ts'
import { onUpdateReady } from '../src/pwa/update-policy.ts'

const ORIGIN = 'https://agent.dudko.dev'
const at = (url: string, method = 'GET', mode = '') =>
  strategyFor(new URL(url, ORIGIN), method, ORIGIN, '/app/', mode)

describe('the service worker never caches what is not the app', () => {
  test('provider APIs: passed through, never touched', () => {
    for (const url of [
      'https://generativelanguage.googleapis.com/v1beta/models',
      'https://api.anthropic.com/v1/messages',
      'https://api.openai.com/v1/responses',
      'https://openrouter.ai/api/v1/chat/completions',
      'https://api.deepseek.com/chat/completions',
      'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions',
      'https://api.moonshot.ai/v1/chat/completions',
      'https://cdn.jsdelivr.net/npm/x.js',
      // Another origin whose path looks like the app's is still another origin.
      'https://example.com/app/',
      'https://example.com/app/assets/index-abc123.js',
      'http://agent.dudko.dev/app/',
    ]) {
      assert.equal(at(url), 'pass', url)
    }
  })
  test('other paths of the site: passed through (/demo/, /mcp/, /relay/, the docs, the root)', () => {
    for (const path of ['/', '/demo/', '/mcp/demo', '/relay/x', '/docs/', '/apps/', '/app'])
      assert.equal(at(path), 'pass', path)
  })
  test('anything but GET: passed through', () => {
    assert.equal(at('/app/', 'POST'), 'pass')
    assert.equal(at('/app/assets/main-1.js', 'HEAD'), 'pass')
  })
  test('hashed files cache-first; pages are navigations (never stored); the rest network-first', () => {
    assert.equal(at('/app/assets/main-abc123.js'), 'cache-first')
    assert.equal(at('/app/', 'GET', 'navigate'), 'navigate')
    // An OAuth callback is a navigation like any other page: passed through, never stored.
    assert.equal(at('/app/?code=abc&state=xyz', 'GET', 'navigate'), 'navigate')
    assert.equal(at('/app/assets/x.js', 'GET', 'navigate'), 'navigate')
    assert.equal(at('/app/manifest.webmanifest'), 'network-first')
    assert.equal(at('/app/sw.js'), 'network-first')
  })
  test('versioned caches: an old version is deleted only when no other window may use it; nothing else is', () => {
    const names = [cacheNameOf('a'), cacheNameOf('b'), 'other-cache', 'agent-web-demo']
    assert.deepEqual(staleCaches(names, 'b', 1), [cacheNameOf('a')])
    assert.deepEqual(staleCaches(names, 'b', 0), [cacheNameOf('a')])
    assert.deepEqual(staleCaches(names, 'b', 2), [])
  })
  test("answers come from the app's own caches only, this version first", () => {
    assert.deepEqual(
      ownCaches(['demo-cache', cacheNameOf('old'), cacheNameOf('new'), 'workbox-x'], 'new'),
      [cacheNameOf('new'), cacheNameOf('old')],
    )
  })
  test('a hashed file is kept only as a script, a style, WebAssembly (gzipped too), a font or an image - never a page', () => {
    for (const ok of [
      'text/javascript',
      'application/javascript; charset=utf-8',
      'text/css',
      'application/wasm',
      // The on-device WebGPU runtime's WebAssembly, served gzipped (over 25 MiB as it is).
      'application/gzip',
      'application/x-gzip',
      'font/woff2',
      'image/svg+xml',
    ])
      assert.equal(assetTypeOk(ok), true, ok)
    for (const no of ['text/html', 'text/html; charset=utf-8', 'application/json', '', null])
      assert.equal(assetTypeOk(no), false, String(no))
  })
  test('an update: reload at once when idle; offered while a run or a draft is in progress', () => {
    assert.equal(onUpdateReady({ running: false, draft: false }), 'reload')
    assert.equal(onUpdateReady({ running: true, draft: false }), 'offer')
    assert.equal(onUpdateReady({ running: false, draft: true }), 'offer')
  })
  test('only whole, successful, same-origin answers are kept', () => {
    assert.equal(cacheable({ ok: true, status: 200, type: 'basic' }), true)
    assert.equal(cacheable({ ok: true, status: 206, type: 'basic' }), false)
    assert.equal(cacheable({ ok: false, status: 404, type: 'basic' }), false)
    assert.equal(cacheable({ ok: true, status: 200, type: 'opaque' }), false)
    assert.equal(cacheable({ ok: true, status: 200, type: 'cors' }), false)
  })
})

describe('the manifest', () => {
  const m = buildManifest('/app/')
  test('installable on its own: id, scope and start at /app/, standalone, the site colours', () => {
    assert.equal(m.id, '/app/')
    assert.equal(m.scope, '/app/')
    assert.equal(m.start_url, '/app/')
    assert.equal(m.display, 'standalone')
    assert.deepEqual(m.display_override, ['window-controls-overlay', 'standalone'])
    assert.equal(m.theme_color, THEME_COLOR)
    assert.equal(m.background_color, '#04070e')
  })
  test('icons: 192 and 512, any and maskable', () => {
    const has = (size: string, purpose: string) =>
      m.icons.some((i) => i.sizes === size && i.purpose === purpose)
    for (const size of ['192x192', '512x512'])
      for (const p of ['any', 'maskable']) assert.ok(has(size, p), `${size} ${p}`)
  })
  test('a New chat shortcut inside the scope', () => {
    assert.equal(m.shortcuts[0].url, '/app/?action=new-chat')
  })
  test('receiving files is typed and ready, but NOT in the manifest until the files phase handles it', () => {
    assert.equal('share_target' in m, false)
    assert.equal('file_handlers' in m, false)
    const capture = fileCapture('/app/')
    assert.equal(capture.share_target!.method, 'POST')
    assert.ok(capture.share_target!.action.startsWith('/app/'))
    assert.ok(capture.file_handlers![0].accept['application/pdf'])
    assert.ok('share_target' in buildManifest('/app/', { capture: true }))
  })
})

describe('install', () => {
  test('iOS and iPadOS (a Mac with touch) are told apart', () => {
    assert.equal(isIosDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5), true)
    assert.equal(isIosDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5), true)
    assert.equal(isIosDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0), false)
    assert.equal(isIosDevice('Mozilla/5.0 (Linux; Android 15)', 5), false)
  })
  test('running installed', () => {
    assert.equal(
      isStandalone((q) => q === '(display-mode: standalone)', undefined),
      true,
    )
    assert.equal(
      isStandalone((q) => q === '(display-mode: window-controls-overlay)', undefined),
      true,
    )
    assert.equal(
      isStandalone(() => false, true),
      true,
    )
    assert.equal(
      isStandalone(() => false, undefined),
      false,
    )
  })
})
