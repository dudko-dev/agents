import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { host } from '#app-host'
import { buildManifest, fileCapture, THEME_COLOR } from '../src/pwa/manifest.ts'
import {
  ANSWER_LOCKS,
  assetTypeOk,
  cacheNameOf,
  cacheable,
  ownCaches,
  reloadShutOut,
  WHICH_BUILD,
  staleCaches,
  strategyFor,
} from '../src/pwa/sw-core.ts'
import * as locks from '../src/switch/locks.ts'
import { WHICH_BUILD as PAGE_WHICH_BUILD } from '../src/switch/which-build.ts'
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

describe('the windows a move has shut out', () => {
  const window_ = (id: string, path = '/app/') => ({ id, url: `${ORIGIN}${path}` })

  /** What a window of a release says of itself. */
  const old = { v: 1, storageSwitch: false, mayReload: true }

  /** The worker's ask and reload; a window says what `says` has for it, else what `old` says. */
  const run = async (
    windows: readonly { id: string; url: string }[],
    { says = {} as Record<string, unknown>, held = [] as { name: string; mode: string }[][] } = {},
  ) => {
    const asked: string[] = []
    const reloaded: string[] = []
    let looks = 0
    const again = await reloadShutOut({
      windows: async () => windows,
      held: async () => held[Math.min(looks++, held.length - 1)] ?? [],
      ask: async (w) => {
        asked.push(w.id)
        return w.id in says ? says[w.id] : old
      },
      reload: async (w) => reloaded.push(w.id),
      scope: '/app/',
    })
    return { asked, reloaded, again }
  }
  const answering = [{ name: `${ANSWER_LOCKS}abc`, mode: 'exclusive' }]

  test('the names are the ones the page uses', () => {
    assert.equal(ANSWER_LOCKS, locks.ANSWER_LOCKS)
    assert.equal(WHICH_BUILD, PAGE_WHICH_BUILD)
  })

  test('a window that says it is of a release and may be loaded again is, on any route', async () => {
    const windows = [window_('old'), window_('chat', '/app/chat/1f-2?x=1#y')]
    assert.deepEqual((await run(windows)).reloaded, ['old', 'chat'])
  })

  test('nobody else is: no answer, this build, something to lose, or an answer not understood', async () => {
    const says = {
      silent: undefined,
      new: { v: 1, storageSwitch: true, mayReload: true },
      busy: { v: 1, storageSwitch: false, mayReload: false },
      nothing: {},
      yes: true,
      unversioned: { storageSwitch: false, mayReload: true },
      zero: { v: 0, storageSwitch: false, mayReload: true },
      another: { v: 2, storageSwitch: false, mayReload: true },
      half: { v: 1, mayReload: true },
      words: { v: 1, storageSwitch: 'false', mayReload: 'true' },
    }
    const windows = Object.keys(says).map((id) => window_(id))
    const out = await run(windows, { says })
    assert.equal(out.asked.length, windows.length)
    assert.deepEqual(out.reloaded, [])
  })

  test('a later answer may say more: what is known of it counts', async () => {
    const says = { later: { v: 1, storageSwitch: false, mayReload: true, more: 'x' } }
    assert.deepEqual((await run([window_('later')], { says })).reloaded, ['later'])
  })

  test('worth asking again while one waits or an answer is written; not for the silent or the new', async () => {
    const says = {
      silent: undefined,
      new: { v: 1, storageSwitch: true, mayReload: false },
      other: { v: 2, storageSwitch: false, mayReload: false },
    }
    const quiet = Object.keys(says).map((id) => window_(id))
    assert.equal((await run(quiet, { says })).again, false)
    assert.equal((await run([window_('old')])).again, false)
    assert.equal((await run([])).again, false)
    const busy = { busy: { v: 1, storageSwitch: false, mayReload: false } }
    assert.equal((await run([window_('busy')], { says: busy })).again, true)
    assert.equal((await run([window_('old')], { held: [answering] })).again, true)
    assert.equal((await run([window_('old')], { held: [[], answering] })).again, true)
  })

  test('each is loaded as it answers, not when the slowest one has', async () => {
    const reloaded: string[] = []
    let answer = (_: unknown) => {}
    const slow = new Promise<unknown>((resolve) => (answer = resolve))
    const done = reloadShutOut({
      windows: async () => [window_('slow'), window_('old')],
      held: async () => [],
      ask: async (w) => (w.id === 'slow' ? slow : old),
      reload: async (w) => reloaded.push(w.id),
      scope: '/app/',
    })
    await new Promise((resolve) => setTimeout(resolve, 5))
    assert.deepEqual(reloaded, ['old'])
    answer(undefined)
    await done
    assert.deepEqual(reloaded, ['old'])
  })

  test('while an answer is being written nobody is loaded again, begun before or meanwhile', async () => {
    assert.deepEqual(await run([window_('old')], { held: [answering] }), {
      asked: [],
      reloaded: [],
      again: true,
    })
    assert.deepEqual(await run([window_('old')], { held: [[], answering] }), {
      asked: ['old'],
      reloaded: [],
      again: true,
    })
    // A shared lock of that name, or another lock, is not an answer.
    const other = [
      { name: `${ANSWER_LOCKS}abc`, mode: 'shared' },
      { name: 'agent-app-old-data', mode: 'exclusive' },
    ]
    assert.deepEqual((await run([window_('old')], { held: [other] })).reloaded, ['old'])
  })

  test("only the app's own pages", async () => {
    const windows = [
      window_('root', '/app/index.html'),
      window_('outside', '/demo/'),
      window_('oauth', '/app/oauth/callback.html'),
      window_('file', '/app/icons/icon-192.png'),
      window_('manifest', '/app/manifest.webmanifest'),
    ]
    assert.deepEqual((await run(windows)).asked, ['root'])
  })

  test('the page asks while a window waits, stops when none does, and asks anew on coming back', async () => {
    const asked: MessagePort[] = []
    const container = Object.assign(new EventTarget(), {
      controller: {
        postMessage: (message: unknown, [port]: MessagePort[]) => {
          assert.deepEqual(message, { type: 'reload-shut-out' })
          asked.push(port!)
        },
      },
      ready: Promise.resolve(),
    })
    let timers: (() => void)[] = []
    const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' })
    const win = new EventTarget()
    locks.tellShutOut(container as unknown as ServiceWorkerContainer, {
      every: (act, ms) => {
        assert.equal(ms, locks.ASK_AGAIN_MS)
        timers.push(act)
        return act
      },
      stop: (timer) => (timers = timers.filter((t) => t !== timer)),
      doc,
      win,
    })
    const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
    const reply = async (again: boolean) => {
      for (const port of asked.splice(0)) {
        port.postMessage({ again })
        port.close()
      }
      await settle()
    }
    await settle()
    assert.deepEqual([asked.length, timers.length], [1, 1])
    await reply(true)
    timers[0]!()
    assert.deepEqual([asked.length, timers.length], [1, 1])
    await reply(false)
    assert.equal(timers.length, 0)
    // Out of sight: not asked. Come back to: asked, and on again while one waits.
    doc.visibilityState = 'hidden'
    doc.dispatchEvent(new Event('visibilitychange'))
    assert.equal(asked.length, 0)
    doc.visibilityState = 'visible'
    doc.dispatchEvent(new Event('visibilitychange'))
    assert.deepEqual([asked.length, timers.length], [1, 1])
    await reply(false)
    win.dispatchEvent(new Event('focus'))
    assert.deepEqual([asked.length, timers.length], [1, 1])
    await reply(false)
    container.dispatchEvent(new Event('controllerchange'))
    assert.deepEqual([asked.length, timers.length], [1, 1])
    // A worker that does not know the question never answers: the page goes on asking.
    timers[0]!()
    assert.deepEqual([asked.length, timers.length], [2, 1])
    for (const port of asked.splice(0)) port.close()
  })

  test('a host without the PWA asks nothing: what controls its page is not the app’s worker', async () => {
    const posted: unknown[] = []
    const listened: string[] = []
    const target = () => ({
      addEventListener: (type: string) => listened.push(type),
    })
    const container = {
      ...target(),
      controller: { postMessage: (message: unknown) => posted.push(message) },
      ready: Promise.resolve(),
    }
    const features = host.features as { pwa: boolean }
    features.pwa = false
    try {
      locks.tellShutOut(container as unknown as ServiceWorkerContainer, {
        every: () => assert.fail('no timer'),
        stop: () => {},
        doc: { ...target(), visibilityState: 'visible' } as never,
        win: target() as never,
      })
      await new Promise((resolve) => setTimeout(resolve, 20))
    } finally {
      features.pwa = true
    }
    assert.deepEqual([posted, listened], [[], []])
  })
})
