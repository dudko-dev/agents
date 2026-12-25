import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

// Pipeline Studio's site preview: static files of this Worker (public/), served by Cloudflare's
// static assets WITHOUT the script. The protocol and its guards (protocol.js), the loader
// (loader.js) and the service worker (sw.js) run here in Node, in contexts of their own, against
// stand-ins for the browser's frames, caches and service worker. A security boundary: every guard
// has a test here (and a mutation check), the browser half is apps/studio/e2e/live-preview.spec.ts.

const here = dirname(fileURLToPath(import.meta.url))
const project = resolve(here, '..')
const PUBLIC = resolve(project, 'public')
const V1 = resolve(PUBLIC, 'site-preview/v1')
const STUDIO = 'https://agent.dudko.dev'
const ORIGIN = 'https://agent-demo-apps.dudko.workers.dev'
const LOADER = `${ORIGIN}/site-preview/v1/`
const NONCE = 'n0nce-of-this-frame-0123456789'

const source = (name: string) => readFileSync(resolve(V1, name), 'utf8')

/** protocol.js in a context of its own: what `self.SitePreview` is. */
const protocol = (): any => {
  const ctx: any = {}
  vm.createContext(ctx)
  vm.runInContext(source('protocol.js'), ctx)
  return ctx.SitePreview
}
const P = protocol()

/** A value of another context, as plain data (its arrays and objects have other prototypes). */
const plain = (x: unknown) => JSON.parse(JSON.stringify(x))
const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer
const filesMessage = (over: Record<string, unknown> = {}) => ({
  protocol: 'dd-site-preview',
  version: 1,
  type: 'files',
  nonce: NONCE,
  entry: 'index.html',
  files: [
    { path: 'index.html', data: bytes('<h1>Hi</h1>') },
    { path: 'components/hero.js', data: bytes('1') },
  ],
  ...over,
})

// ── The static files and the config ──────────────────────────────────────────────────────

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = resolve(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [relative(PUBLIC, path)]
  })

test('the assets: the site preview and its headers, nothing else on this host', () => {
  assert.deepEqual(walk(PUBLIC).sort(), [
    '_headers',
    'site-preview/v1/index.html',
    'site-preview/v1/loader.js',
    'site-preview/v1/protocol.js',
    'site-preview/v1/sw.js',
  ])
})

/** JSON with comments, as wrangler reads it (the same reader as worker.test.ts, minimal). */
const config = JSON.parse(
  readFileSync(resolve(project, 'wrangler.jsonc'), 'utf8')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n'),
)

test('guard: static assets are answered without the script (no run_worker_first, no binding)', () => {
  // Cloudflare answers a static asset without invoking the Worker (free, no request counted). A
  // `run_worker_first` would put the script in front of them; a binding would let it read them.
  assert.deepEqual(config.assets, { directory: './public' })
  assert.equal(config.assets.run_worker_first, undefined)
  assert.equal(config.assets.binding, undefined)
  assert.equal(config.assets.not_found_handling, undefined)
})

/** The rules of public/_headers: path pattern -> header -> value. */
const headerRules = (): Map<string, Map<string, string>> => {
  const rules = new Map<string, Map<string, string>>()
  let current: Map<string, string> | undefined
  for (const line of readFileSync(resolve(PUBLIC, '_headers'), 'utf8').split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue
    if (!/^\s/.test(line)) {
      current = new Map()
      rules.set(line.trim(), current)
      continue
    }
    const at = line.indexOf(':')
    current!.set(line.slice(0, at).trim().toLowerCase(), line.slice(at + 1).trim())
  }
  return rules
}

const directives = (policy: string) =>
  new Map(
    policy
      .split(';')
      .map((d) => d.trim().split(/\s+/))
      .filter((d) => d[0])
      .map(([name, ...values]) => [name!, values]),
  )

test("guard: the loader's own policy - its scripts only, no connection, framed by Studio only", () => {
  const rules = headerRules()
  assert.deepEqual([...rules.keys()], ['/site-preview/*'])
  const h = rules.get('/site-preview/*')!
  const p = directives(h.get('content-security-policy')!)
  assert.deepEqual(p.get('default-src'), ["'self'", 'blob:', 'data:'])
  assert.deepEqual(p.get('script-src'), ["'self'", 'blob:'])
  assert.deepEqual(p.get('connect-src'), ["'none'"])
  assert.deepEqual(p.get('form-action'), ["'none'"])
  assert.deepEqual(p.get('frame-ancestors'), [STUDIO])
  assert.deepEqual(p.get('object-src'), ["'none'"])
  for (const values of p.values()) {
    assert.ok(!values.includes("'unsafe-inline'") || values === p.get('style-src'))
    assert.ok(!values.includes("'unsafe-eval'"))
    assert.ok(!values.includes('*'))
  }
  assert.equal(h.get('x-content-type-options'), 'nosniff')
  assert.equal(h.get('cache-control'), 'no-cache')
  assert.equal(h.get('x-robots-tag'), 'noindex, nofollow')
})

test('the loader page runs only its own two scripts', () => {
  const html = source('index.html')
  // Plain string checks, no HTML regex: exactly these two tags, each empty, nothing else.
  const lower = html.toLowerCase()
  assert.equal(lower.split('<script').length - 1, 2, 'exactly two script tags')
  assert.ok(html.includes('<script src="protocol.js"></script>'), 'protocol.js')
  assert.ok(html.includes('<script src="loader.js"></script>'), 'loader.js')
  assert.ok(!lower.includes('style=') && !lower.includes('<style'), 'no inline style')
})

// ── The protocol ─────────────────────────────────────────────────────────────────────────

test('guard: Studio is the one origin that may hand the loader a site', () => {
  assert.deepEqual(plain(P.STUDIO_ORIGINS), [STUDIO])
  assert.equal(P.isStudioOrigin(STUDIO), true)
  for (const o of [
    'https://agent.dudko.dev.evil.example',
    'http://agent.dudko.dev',
    'https://agent-demo-apps.dudko.workers.dev',
    'https://x-agents.dudko.workers.dev',
    'null',
    undefined,
  ])
    assert.equal(P.isStudioOrigin(o), false, String(o))
})

test('guard: a path of the site is relative and stays inside it', () => {
  for (const ok of ['index.html', 'img/hero 1.png', 'components/hero-banner.js', '.well-known/x'])
    assert.equal(P.safePath(ok), true, ok)
  for (const bad of [
    '',
    '/index.html',
    '../x',
    'a/../../x',
    'a/./b',
    'a//b',
    'a\\b',
    'a?b',
    'a#b',
    'a%2e%2e/b',
    'a\nb',
    'x'.repeat(301),
    42,
  ])
    assert.equal(P.safePath(bad), false, String(bad))
})

const parent = {}
const event = (data: unknown, over: Record<string, unknown> = {}) => ({
  source: parent,
  origin: STUDIO,
  data,
  ...over,
})

test('guard: files are taken from the parent, on a Studio origin, with the nonce - only', () => {
  const ok = P.acceptFiles(event(filesMessage()), { parent, nonce: NONCE })
  assert.equal(ok.entry, 'index.html')
  assert.deepEqual(plain(ok.files.map((f: { path: string }) => f.path)), [
    'index.html',
    'components/hero.js',
  ])
  const ignored = (e: unknown, why: string) =>
    assert.equal(P.acceptFiles(e, { parent, nonce: NONCE }), undefined, why)
  ignored(event(filesMessage(), { origin: 'https://evil.example' }), 'another origin')
  ignored(event(filesMessage(), { origin: ORIGIN }), 'the sandbox origin itself')
  ignored(event(filesMessage(), { source: {} }), 'another window')
  ignored(event(filesMessage(), { source: null }), 'no window')
  ignored(event(filesMessage({ nonce: 'another-nonce-0123456789' })), 'another nonce')
  ignored(event(filesMessage({ protocol: 'x' })), 'another protocol')
  ignored(event(filesMessage({ version: 2 })), 'another version')
  ignored(event(filesMessage({ type: 'ready' })), 'not files')
  ignored(event(filesMessage({ entry: 'missing.html' })), 'an entry that is not a file')
  ignored(event(filesMessage({ entry: '../index.html' })), 'an entry outside')
  ignored(event(filesMessage({ files: [] })), 'no file')
  ignored(event(filesMessage({ files: [{ path: '../x', data: bytes('') }] })), 'a path outside')
  ignored(event(filesMessage({ files: [{ path: 'index.html', data: 'text' }] })), 'not bytes')
  ignored(
    event(
      filesMessage({
        files: [
          { path: 'index.html', data: bytes('a') },
          { path: 'index.html', data: bytes('b') },
        ],
      }),
    ),
    'a path twice',
  )
  ignored(
    event(
      filesMessage({
        files: Array.from({ length: P.MAX_FILES + 1 }, (_, i) => ({
          path: i ? `f${i}.txt` : 'index.html',
          data: bytes(''),
        })),
      }),
    ),
    'too many files',
  )
  ignored(
    event(
      filesMessage({
        files: [
          { path: 'index.html', data: new ArrayBuffer(P.MAX_BYTES) },
          { path: 'big.bin', data: new ArrayBuffer(1) },
        ],
      }),
    ),
    'too many bytes',
  )
  ignored(event(null), 'no data')
})

test('the nonce comes from the address, in its one shape', () => {
  assert.equal(P.nonceOf(`#n=${NONCE}`), NONCE)
  for (const bad of ['', '#', '#n=short', `#x=${NONCE}`, `#n=${NONCE}&x=1`, '#n=<script>'])
    assert.equal(P.nonceOf(bad), undefined, bad)
})

test("guard: a previewed site's policy - its own files, no connection, framed by Studio only", () => {
  const p = directives(P.sitePolicy())
  assert.deepEqual(p.get('default-src'), ["'self'", 'blob:', 'data:'])
  assert.deepEqual(p.get('script-src'), ["'self'", 'blob:'])
  assert.deepEqual(p.get('connect-src'), ["'none'"])
  assert.deepEqual(p.get('worker-src'), ["'none'"])
  assert.deepEqual(p.get('frame-src'), ["'none'"])
  assert.deepEqual(p.get('form-action'), ["'none'"])
  assert.deepEqual(p.get('object-src'), ["'none'"])
  assert.deepEqual(p.get('frame-ancestors'), [STUDIO])
  const h = P.siteHeaders('index.html')
  assert.equal(h['Content-Type'], 'text/html; charset=utf-8')
  assert.equal(h['Content-Security-Policy'], P.sitePolicy())
  assert.equal(h['X-Content-Type-Options'], 'nosniff')
  assert.equal(h['Cache-Control'], 'no-store')
  assert.equal(P.contentType('components/x.js'), 'text/javascript; charset=utf-8')
  assert.equal(P.contentType('img/a.PNG'), 'image/png')
  assert.equal(P.contentType('x.exe'), 'application/octet-stream')
})

test("guard: only a session's paths on this origin are the service worker's", () => {
  const id = 'a'.repeat(32)
  const at = (u: string) => P.sessionOf(new URL(u), ORIGIN)
  assert.deepEqual(
    { ...at(`${LOADER}s/${id}/img/a.png?x=1#y`) },
    {
      session: id,
      key: `${LOADER}s/${id}/img/a.png`,
    },
  )
  assert.equal(at(`${LOADER}s/${id}/`).key, `${LOADER}s/${id}/index.html`)
  for (const u of [
    LOADER,
    `${LOADER}sw.js`,
    `${LOADER}protocol.js`,
    `${LOADER}s/${id}`,
    `${LOADER}s/NOT-A-SESSION/index.html`,
    `${ORIGIN}/sandbox/v1/x`,
    `https://evil.example/site-preview/v1/s/${id}/index.html`,
  ])
    assert.equal(at(u), undefined, u)
})

// ── The service worker ───────────────────────────────────────────────────────────────────

/** Cache Storage, in memory. */
const fakeCaches = () => {
  const store = new Map<string, Map<string, Response>>()
  const caches = {
    store,
    keys: async () => [...store.keys()],
    has: async (n: string) => store.has(n),
    delete: async (n: string) => store.delete(n),
    open: async (n: string) => {
      if (!store.has(n)) store.set(n, new Map())
      const c = store.get(n)!
      return {
        put: async (req: Request | string, res: Response) =>
          void c.set(typeof req === 'string' ? req : req.url, res),
        match: async (key: string) => c.get(key)?.clone(),
      }
    },
  }
  return caches
}

const serviceWorker = () => {
  const listeners = new Map<string, (e: any) => void>()
  const caches = fakeCaches()
  const ctx: any = {
    caches,
    URL,
    Request,
    Response,
    location: new URL(`${LOADER}sw.js`),
    clients: { claim: async () => {} },
    skipWaiting: () => {},
    addEventListener: (type: string, fn: (e: any) => void) => void listeners.set(type, fn),
  }
  ctx.self = ctx
  ctx.importScripts = (name: string) => {
    assert.equal(name, 'protocol.js')
    vm.runInContext(source('protocol.js'), ctx)
  }
  vm.createContext(ctx)
  vm.runInContext(source('sw.js'), ctx)
  const fetch = async (url: string, method = 'GET'): Promise<Response | undefined> => {
    let answer: Promise<Response> | undefined
    listeners.get('fetch')!({
      request: new Request(url, { method }),
      respondWith: (p: Promise<Response>) => (answer = p),
    })
    return answer
  }
  return { listeners, caches, fetch }
}

test('guard: the service worker takes no message and fetches nothing', () => {
  const sw = serviceWorker()
  assert.deepEqual([...sw.listeners.keys()].sort(), ['activate', 'fetch', 'install'])
  assert.doesNotMatch(source('sw.js'), /\bfetch\(|postMessage|XMLHttpRequest/)
})

test("guard: the service worker answers a session's files with its OWN headers", async () => {
  const sw = serviceWorker()
  const id = 'b'.repeat(32)
  const cache = await sw.caches.open(`site-preview-v1-${id}`)
  // A cache another script of this origin could write: lax headers are not passed on.
  await cache.put(
    `${LOADER}s/${id}/index.html`,
    new Response('<h1>Hi</h1>', {
      headers: { 'content-type': 'text/html', 'content-security-policy': 'default-src *' },
    }),
  )
  const page = (await sw.fetch(`${LOADER}s/${id}/`))!
  assert.equal(page.status, 200)
  assert.equal(await page.text(), '<h1>Hi</h1>')
  assert.equal(page.headers.get('content-security-policy'), P.sitePolicy())
  assert.equal(page.headers.get('content-type'), 'text/html; charset=utf-8')
  const missing = (await sw.fetch(`${LOADER}s/${id}/nope.js`))!
  assert.equal(missing.status, 404)
  assert.equal(missing.headers.get('content-security-policy'), P.sitePolicy())
  // A session that is not there is over (and no empty cache is made for it).
  const over = (await sw.fetch(`${LOADER}s/${'c'.repeat(32)}/index.html`))!
  assert.equal(over.status, 404)
  assert.equal(sw.caches.store.has(`site-preview-v1-${'c'.repeat(32)}`), false)
  assert.equal((await sw.fetch(`${LOADER}s/${id}/index.html`, 'POST'))!.status, 405)
  // The loader's own files, and anything else, are not its to answer.
  for (const u of [LOADER, `${LOADER}loader.js`, `${ORIGIN}/sandbox/v1/x`])
    assert.equal(await sw.fetch(u), undefined, u)
})

// ── The loader ───────────────────────────────────────────────────────────────────────────

/** sessionStorage of one tab. */
const tabStorage = () => {
  const items = new Map<string, string>()
  return {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
  }
}

const loader = (
  hash = `#n=${NONCE}`,
  framed = true,
  seed: string[] = [],
  { caches = fakeCaches(), sessionStorage = tabStorage() } = {},
) => {
  for (const name of seed) caches.store.set(name, new Map())
  const posted: { message: any; origin: string }[] = []
  const listeners = new Map<string, (e: any) => void>()
  const studio = { postMessage: (message: any, origin: string) => posted.push({ message, origin }) }
  const replaced: string[] = []
  const registered: unknown[] = []
  const ctx: any = {
    caches,
    sessionStorage,
    URL,
    Request,
    Response,
    Uint8Array,
    crypto: globalThis.crypto,
    location: { hash, href: `${LOADER}${hash}`, replace: (u: string) => replaced.push(u) },
    document: { getElementById: () => ({ textContent: '' }) },
    navigator: {
      serviceWorker: {
        register: async (...args: unknown[]) => void registered.push(args),
        ready: Promise.resolve({}),
      },
    },
    addEventListener: (t: string, fn: (e: any) => void) => void listeners.set(t, fn),
    removeEventListener: (t: string) => void listeners.delete(t),
  }
  ctx.self = ctx
  ctx.window = ctx
  ctx.parent = framed ? studio : ctx
  vm.createContext(ctx)
  vm.runInContext(source('protocol.js'), ctx)
  vm.runInContext(source('loader.js'), ctx)
  const settle = () => new Promise((r) => setTimeout(r, 10))
  return { ctx, caches, posted, listeners, studio, replaced, registered, settle }
}

test('the loader: earlier previews cleared, the worker started, then ready - to Studio only', async () => {
  const l = loader(`#n=${NONCE}`, true, ['site-preview-v1-old', 'someone-elses-cache'])
  await l.settle()
  assert.deepEqual(plain(l.registered), [['sw.js', { scope: '/site-preview/v1/' }]])
  assert.deepEqual([...l.caches.store.keys()], ['someone-elses-cache'])
  assert.deepEqual(plain(l.posted), [
    {
      message: { protocol: 'dd-site-preview', version: 1, type: 'ready', nonce: NONCE },
      origin: STUDIO,
    },
  ])
})

/** A loader in the given tab, handed a site: the name of the cache it made. */
const preview = async (tab: { caches: any; sessionStorage: any }) => {
  const before = [...tab.caches.store.keys()]
  const l = loader(`#n=${NONCE}`, true, [], tab)
  await l.settle()
  l.listeners.get('message')!({ source: l.studio, origin: STUDIO, data: filesMessage() })
  await l.settle()
  return [...tab.caches.store.keys()].find((n: string) => !before.includes(n)) as string
}

test("guard: a preview clears its tab's last one, never another tab's", async () => {
  const caches = fakeCaches()
  const one = { caches, sessionStorage: tabStorage() }
  const two = { caches, sessionStorage: tabStorage() }
  const first = await preview(one)
  const other = await preview(two)
  assert.deepEqual([...caches.store.keys()], [first, other], "the first tab's is still there")
  const again = await preview(one)
  assert.deepEqual([...caches.store.keys()], [other, again])
})

test('a preview a day old, or one not named by its time, is cleared by any tab', async () => {
  const name = (secondsAgo: number) =>
    `site-preview-v1-${Math.floor(Date.now() / 1000 - secondsAgo)
      .toString(16)
      .padStart(8, '0')}${'a'.repeat(24)}`
  const [young, old] = [name(23 * 3600), name(25 * 3600)]
  const before = `site-preview-v1-${'f'.repeat(32)}`
  const l = loader(`#n=${NONCE}`, true, [young, old, before, 'someone-elses-cache'])
  await l.settle()
  assert.deepEqual([...l.caches.store.keys()], [young, 'someone-elses-cache'])
})

test('guard: the loader ignores a message from a wrong origin or window, then takes the right one once', async () => {
  const l = loader()
  await l.settle()
  const onMessage = l.listeners.get('message')!
  onMessage({ source: l.studio, origin: 'https://evil.example', data: filesMessage() })
  onMessage({ source: {}, origin: STUDIO, data: filesMessage() })
  onMessage({
    source: l.studio,
    origin: STUDIO,
    data: filesMessage({ nonce: 'wrong-nonce-0123456789' }),
  })
  await l.settle()
  assert.equal(l.caches.store.size, 0, 'nothing stored')
  assert.deepEqual(l.replaced, [])
  onMessage({ source: l.studio, origin: STUDIO, data: filesMessage() })
  await l.settle()
  assert.equal(l.caches.store.size, 1)
  const [name, files] = [...l.caches.store.entries()][0]!
  const id = name.slice('site-preview-v1-'.length)
  assert.match(id, /^[a-f0-9]{32}$/)
  assert.deepEqual(
    [...files.keys()],
    [`${LOADER}s/${id}/index.html`, `${LOADER}s/${id}/components/hero.js`],
  )
  assert.deepEqual(l.replaced, [`${LOADER}s/${id}/index.html`])
  assert.equal(l.posted.at(-1)!.message.type, 'shown')
  assert.equal(l.listeners.has('message'), false, 'one site per load')
})

test('the loader does nothing without a nonce or a parent', async () => {
  for (const l of [loader(''), loader(`#n=${NONCE}`, false)]) {
    await l.settle()
    assert.deepEqual(l.registered, [])
    assert.deepEqual(l.posted, [])
    assert.equal(l.listeners.has('message'), false)
  }
})
