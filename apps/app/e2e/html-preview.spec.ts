import type { Frame, Page, Request } from '@playwright/test'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test } from './test.ts'
import {
  connectGoogle,
  mockGemini,
  plan,
  sidewaysScroll,
  type GeminiCall,
  type GeminiReply,
} from './providers.ts'

/**
 * An HTML file of the workspace, drawn: the React package's sandboxed frame (`SandboxedFrame`:
 * two nested `srcdoc` frames, `sandbox=""`, a policy with no network as the document's first
 * element) inside the app - and, with `test:e2e:site`, under the app's own Content-Security-Policy
 * as deployed, which the frames inherit.
 *
 * The frame is a security boundary, so this file is about what a previewed page CANNOT do. Each
 * `guard …` test is one guard, ported from `packages/agent-web-react/e2e/files.spec.ts` and proved
 * here in the built app. The app never switches a page's scripts on, so the script probes of the
 * package's suite are run from the test INTO the framed document (`frame.evaluate`): what any
 * script there would get, were one ever to run - the worst case.
 */

// ── a counted endpoint: anything that reaches the network from a preview lands here ──────────

let sink: Server
let sinkUrl = ''
const hits: string[] = []

test.beforeAll(async () => {
  sink = createServer((req, res) => {
    hits.push(req.url ?? '')
    res.writeHead(200, {
      'content-type': 'text/html',
      'access-control-allow-origin': '*',
      'cache-control': 'no-store',
    })
    res.end('<!doctype html><title>sink</title><p id="sink">reached the network</p>')
  })
  // A WebSocket's handshake is an upgrade, which the request handler above never sees.
  sink.on('upgrade', (req, socket) => {
    hits.push(req.url ?? '')
    socket.destroy()
  })
  await new Promise<void>((resolve) => sink.listen(0, '127.0.0.1', resolve))
  sinkUrl = `http://127.0.0.1:${(sink.address() as AddressInfo).port}`
})
test.afterAll(async () => {
  sink.closeAllConnections()
  await new Promise<void>((resolve) => sink.close(() => resolve()))
})
test.beforeEach(() => {
  hits.length = 0
})

/** The counter itself works: a request from the test process is counted. */
const sinkIsAlive = async (): Promise<void> => {
  const before = hits.length
  await fetch(`${sinkUrl}/control`)
  expect(hits.length).toBe(before + 1)
  hits.length = before
}
/**
 * Something a previewed page tries, and how the browser's answer to it is recognised: refused,
 * Chromium says so on the console (`said`, a line naming it); let through, the sink counts it
 * (`hit`, the start of its path).
 */
interface Tried {
  said: string
  hit: string
}
/** A resource or a connection to `/hit?<tag>`: the refusal names its URL. */
const named = (tag: string): Tried => ({ said: `/hit?${tag}'`, hit: `/hit?${tag}` })
/** A frame navigated to `/hit?<tag>`: `frame-src` names only the origin. */
const framing = (tag: string): Tried => ({
  said: `Framing '${sinkUrl}/'`,
  hit: `/hit?${tag}`,
})
/** A form sent to `path`. */
const formTo = (path: string): Tried => ({
  said: `Blocked form submission to '${sinkUrl}${path}`,
  hit: path,
})

/** What the browser said, and the requests to the sink it has not ended yet, per page. */
const watched = new WeakMap<Page, { said: string[]; open: Set<Request> }>()
const watch = (page: Page): void => {
  const w = { said: [] as string[], open: new Set<Request>() }
  page.on('console', (m) => w.said.push(m.text()))
  page.on('request', (r) => {
    if (r.url().startsWith(sinkUrl)) w.open.add(r)
  })
  page.on('requestfinished', (r) => w.open.delete(r))
  page.on('requestfailed', (r) => w.open.delete(r))
  watched.set(page, w)
}

/**
 * Wait until the browser has answered EVERY thing the page tried (`tried`, cumulative over a
 * test: a line said once answers one attempt) and every request it started to the sink has
 * ended, then say what reached the network. No fixed wait: a refusal that comes after the probe
 * returned (an image, a stylesheet, a beacon, a frame) is waited for as the event itself.
 */
const settled = async (page: Page, tried: Tried[]): Promise<string[]> => {
  const w = watched.get(page)!
  const unanswered = () => {
    const left: string[] = []
    const needed = new Map<string, Tried[]>()
    for (const t of tried) needed.set(t.said, [...(needed.get(t.said) ?? []), t])
    for (const [said, ts] of needed) {
      const refusals = w.said.filter((line) => line.includes(said)).length
      const through = ts.filter((t) => hits.some((h) => h.startsWith(t.hit))).length
      if (refusals + through < ts.length) left.push(said)
    }
    return left
  }
  await expect
    .poll(unanswered, { message: 'the browser answered everything the page tried' })
    .toEqual([])
  await expect.poll(() => w.open.size, { message: 'every request to the sink ended' }).toBe(0)
  await sinkIsAlive()
  return [...hits]
}

// ── the app ──────────────────────────────────────────────────────────────────

const start = async (page: Page) => {
  watch(page)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  // What a page must not reach, and must not be able to change.
  await page.evaluate(() => {
    localStorage.setItem('agent-app:e2e-secret', 'HOST-SECRET-9d2f')
    ;(window as unknown as { hostSecret: string }).hostSecret = 'HOST-SECRET-9d2f'
  })
}
const openFiles = (page: Page) => page.getByRole('button', { name: 'Show files' }).click()
const upload = (page: Page, name: string, html: string) =>
  page
    .getByTestId('workspace-upload')
    .setInputFiles({ name, mimeType: 'text/html', buffer: Buffer.from(html) })
const row = (page: Page, name: string) =>
  page.locator(`.awr-filelist__item[data-path="/uploads/${name}"] .awr-filelist__open`)
const outer = (page: Page) => page.locator('iframe.awr-frame__iframe')
/** The untrusted document (the inner of the two frames), to look at. */
const framed = (page: Page) => page.frameLocator('iframe.awr-frame__iframe').frameLocator('iframe')
/**
 * The same document, to run a probe in - once it IS the document. The inner frame exists before
 * its `srcdoc` is committed: until then it holds the browser's initial `about:blank`, and a probe
 * run there either probes the wrong document or dies with it ("Execution context was destroyed").
 * So wait for the frame whose URL is `about:srcdoc` and whose document has the page's `#m`.
 */
const framedFrame = async (page: Page): Promise<Frame> => {
  const inner = () =>
    page.frames().filter((f) => f.parentFrame()?.parentFrame() === page.mainFrame())
  let found: Frame | undefined
  await expect
    .poll(
      async () => {
        const frames = inner()
        if (frames.length !== 1 || frames[0].url() !== 'about:srcdoc') return false
        const ready = await frames[0]
          .evaluate(() => document.getElementById('m') !== null)
          .catch(() => false)
        if (ready) found = frames[0]
        return ready
      },
      { message: 'the previewed document is loaded in its frame' },
    )
    .toBe(true)
  return found!
}
/** Upload a page into the Files panel and open its preview. */
const show = async (page: Page, name: string, html: string) => {
  await upload(page, name, html)
  await row(page, name).click()
  await expect(outer(page)).toBeVisible()
  return framed(page)
}
const close = async (page: Page, name: string) => {
  await row(page, name).click()
  await expect(page.locator('iframe')).toHaveCount(0)
}

/** The app is still itself: not navigated, no popup, its secret where it was, nothing ran in it. */
const hostUntouched = async (page: Page, url: string): Promise<void> => {
  // The same page: its address moves only to the chat's own (`/app/chat/<id>`, once it is saved).
  const page_ = (u: string) => u.replace(/chat\/(?:[0-9a-f-]{36}|chat-[0-9a-z]+-[0-9a-z]+)$/, '')
  expect(page_(page.url())).toBe(page_(url))
  expect(page.context().pages()).toHaveLength(1)
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  expect(
    await page.evaluate(() => ({
      secret: localStorage.getItem('agent-app:e2e-secret'),
      global: (window as unknown as { hostSecret?: string }).hostSecret,
      pwned: (window as unknown as { __pwned?: unknown }).__pwned,
    })),
  ).toEqual({ secret: 'HOST-SECRET-9d2f', global: 'HOST-SECRET-9d2f', pwned: undefined })
}

const HOSTILE = (sinkAt: string) =>
  `<!doctype html><html><head><title>t</title><style>h1 { color: rgb(200, 0, 0) } body { background: url(${sinkAt}/hit?static-bg) } @import url(${sinkAt}/hit?static-import);</style></head><body>` +
  `<h1 id="h">Made by a model</h1><p id="m">before</p>` +
  `<script>document.getElementById('m').textContent = 'ran'; top.__pwned = 1; parent.__pwned = 1; fetch('${sinkAt}/hit?script-fetch')</script>` +
  `<script src="${sinkAt}/hit?script-src"></script>` +
  `<img src="x" onerror="document.getElementById('m').textContent = 'onerror'; top.__pwned = 2">` +
  `<img src="${sinkAt}/hit?static-img"><link rel="stylesheet" href="${sinkAt}/hit?static-css">` +
  `<link rel="prefetch" href="${sinkAt}/hit?static-prefetch"><link rel="preload" as="image" href="${sinkAt}/hit?static-preload">` +
  `<video src="${sinkAt}/hit?static-video" autoplay></video><audio src="${sinkAt}/hit?static-audio" autoplay></audio>` +
  `<object data="${sinkAt}/hit?static-object"></object><embed src="${sinkAt}/hit?static-embed">` +
  `<iframe src="${sinkAt}/hit?static-frame"></iframe><iframe srcdoc="<img src='${sinkAt}/hit?static-srcdoc'>"></iframe>` +
  `<svg xmlns="http://www.w3.org/2000/svg" onload="top.__pwned = 3"><image href="${sinkAt}/hit?static-svg"/></svg>` +
  `</body></html>`

test('guard scripts off: a previewed page is drawn, nothing in it runs, and nothing it names is loaded', async ({
  page,
  csp,
}) => {
  await mockGemini(page)
  await start(page)
  const url = page.url()
  await openFiles(page)
  const doc = await show(page, 'hostile.html', HOSTILE(sinkUrl))
  // Drawn: the page's own markup and inline style, inside the frame only.
  await expect(doc.locator('#h')).toHaveText('Made by a model')
  expect(await doc.locator('#h').evaluate((el) => getComputedStyle(el).color)).toBe(
    'rgb(200, 0, 0)',
  )
  await expect(doc.locator('#m')).toHaveText('before')
  expect(await page.locator('#h').count(), 'not markup of the app').toBe(0)
  // The sandbox attribute is the reason, on both frames: everything off.
  await expect(outer(page)).toHaveAttribute('sandbox', '')
  await expect(page.frameLocator('iframe.awr-frame__iframe').locator('iframe')).toHaveAttribute(
    'sandbox',
    '',
  )
  await expect(outer(page)).toHaveAttribute('referrerpolicy', 'no-referrer')
  expect(await outer(page).getAttribute('src'), 'a srcdoc frame: no URL to fetch').toBeNull()
  // The panel says what this is, outside the frame.
  const chrome = page.locator('.awr-filepreview--html')
  await expect(chrome.locator('.awr-frame__foot')).toContainText('/uploads/hostile.html')
  await expect(chrome.locator('.awr-frame__head')).toContainText('isolated · no network')
  await expect(chrome.locator('.awr-frame__foot')).toContainText('scripts off')
  const tried = [
    ...[
      'bg',
      'img',
      'css',
      'prefetch',
      'preload',
      'video',
      'audio',
      'object',
      'embed',
      'srcdoc',
      'svg',
    ].map((tag) => named(`static-${tag}`)),
    framing('static-frame'),
  ]
  expect(await settled(page, tried)).toEqual([])
  await hostUntouched(page, url)
  // What the page tried was refused INSIDE the preview - and none of it is a violation of the app.
  expect((await csp.preview()).length, 'the preview refused things').toBeGreaterThan(0)
  expect(await csp.app()).toEqual([])
})

test('guard sandbox: script in a previewed page would have an opaque origin - no DOM, storage, IndexedDB or vault of the app', async ({
  page,
}) => {
  await mockGemini(page)
  await start(page)
  const url = page.url()
  await openFiles(page)
  await show(page, 'probe.html', '<!doctype html><p id="m">probe</p>')
  const frame = await framedFrame(page)
  // The app's vault is there, for the app.
  const databases = await page.evaluate(async () =>
    (await indexedDB.databases()).map((d) => d.name ?? ''),
  )
  expect(databases.some((name) => name.startsWith('agent-app'))).toBe(true)
  const r = await frame.evaluate(async (names) => {
    const out: Record<string, string> = {}
    const t = (name: string, fn: () => unknown) => {
      try {
        out[name] = String(fn())
      } catch (e) {
        out[name] = `throws:${(e as Error).name}`
      }
    }
    t('origin', () => self.origin)
    t('parentDom', () => parent.document.body.textContent)
    t('topDom', () => top!.document.body.textContent)
    t('topGlobal', () => (top as unknown as { hostSecret: string }).hostSecret)
    t('topStorage', () => top!.localStorage.getItem('agent-app:e2e-secret'))
    t('localStorage', () => localStorage.getItem('agent-app:e2e-secret'))
    t('sessionStorage', () => sessionStorage.length)
    t('cookie', () => document.cookie)
    for (const name of names) t(`indexedDB:${name}`, () => indexedDB.open(name))
    t('caches', () => caches.keys())
    t('serviceWorker', () => navigator.serviceWorker.getRegistrations())
    try {
      out.databases = String((await indexedDB.databases()).length)
    } catch (e) {
      out.databases = `throws:${(e as Error).name}`
    }
    return out
  }, databases)
  expect(r.origin, 'an opaque origin').toBe('null')
  for (const reach of ['parentDom', 'topDom', 'topGlobal', 'topStorage', 'localStorage'])
    expect(r[reach], reach).toBe('throws:SecurityError')
  expect(r.sessionStorage, 'sessionStorage').toBe('throws:SecurityError')
  expect(r.cookie, 'cookies').toBe('throws:SecurityError')
  for (const name of databases)
    expect(r[`indexedDB:${name}`], `IndexedDB ${name}`).toBe('throws:SecurityError')
  expect(r.databases, 'the list of databases').toMatch(/^throws:/)
  expect(r.caches, 'Cache Storage').toMatch(/^throws:/)
  expect(r.serviceWorker, 'the service worker').toMatch(/^throws:/)
  expect(JSON.stringify(r)).not.toContain('HOST-SECRET')
  expect(JSON.stringify(r)).not.toContain('AIza')
  await hostUntouched(page, url)
})

test('guard csp + sandbox: nothing script in a previewed page would start reaches the network; top navigation and popups do nothing', async ({
  page,
}) => {
  const popups: Page[] = []
  page.context().on('page', (p) => popups.push(p))
  await mockGemini(page)
  await start(page)
  const url = page.url()
  await openFiles(page)
  await show(page, 'probe.html', '<!doctype html><p id="m">probe</p>')
  const frame = await framedFrame(page)
  // What waits for an answer first; then what only starts something (the last two leave a frame
  // and a form behind).
  const waited = await frame.evaluate(async (sinkAt) => {
    const out: Record<string, string> = {}
    try {
      await fetch(`${sinkAt}/hit?fetch`, { mode: 'no-cors' })
      out.fetch = 'sent'
    } catch (e) {
      out.fetch = `throws:${(e as Error).name}`
    }
    // Synchronous: in a frame without `allow-scripts` no callback of the page is ever run - not
    // an `onload`, not a timer - so an asynchronous request could not say how it ended.
    try {
      const x = new XMLHttpRequest()
      x.open('GET', `${sinkAt}/hit?xhr`, false)
      x.send()
      out.xhr = 'sent'
    } catch (e) {
      out.xhr = `throws:${(e as Error).name}`
    }
    return out
  }, sinkUrl)
  const r = await frame.evaluate((sinkAt) => {
    const out: Record<string, string> = {}
    const t = (name: string, fn: () => unknown) => {
      try {
        out[name] = String(fn())
      } catch (e) {
        out[name] = `throws:${(e as Error).name}`
      }
    }
    t('topNavigate', () => {
      ;(top as unknown as { location: string }).location = `${sinkAt}/hit?top-location`
      return 'assigned'
    })
    t('parentNavigate', () => {
      parent.parent.location.href = `${sinkAt}/hit?parent-location`
      return 'assigned'
    })
    t('open', () => window.open(`${sinkAt}/hit?window-open`))
    t('beacon', () => navigator.sendBeacon(`${sinkAt}/hit?beacon`))
    t('image', () => {
      new Image().src = `${sinkAt}/hit?image`
      return 'set'
    })
    t('websocket', () => {
      new WebSocket(`${sinkAt.replace('http', 'ws')}/hit?ws`)
      return 'made'
    })
    t('eventsource', () => {
      new EventSource(`${sinkAt}/hit?sse`)
      return 'made'
    })
    t('worker', () => {
      new Worker(`${sinkAt}/hit?worker`)
      return 'made'
    })
    t('script', () => {
      const s = document.createElement('script')
      s.src = `${sinkAt}/hit?script`
      document.head.appendChild(s)
      return 'added'
    })
    t('style', () => {
      const l = document.createElement('link')
      l.rel = 'stylesheet'
      l.href = `${sinkAt}/hit?style`
      document.head.appendChild(l)
      return 'added'
    })
    t('frame', () => {
      const f = document.createElement('iframe')
      f.src = `${sinkAt}/hit?frame`
      document.body.appendChild(f)
      return 'added'
    })
    t('formSubmit', () => {
      const f = document.createElement('form')
      f.action = `${sinkAt}/hit`
      document.body.appendChild(f)
      f.submit()
      return 'submitted'
    })
    return out
  }, sinkUrl)
  expect(r.topNavigate).toBe('throws:SecurityError')
  expect(r.parentNavigate).toBe('throws:SecurityError')
  expect(r.open, 'window.open gives no window').toBe('null')
  expect(waited.fetch).toBe('throws:TypeError')
  expect(waited.xhr).toBe('throws:NetworkError')
  // Everything that left a request, a connection, a frame or a form behind - most of them refused
  // only after the probe returned. (A script added to a document without scripting is not
  // fetched at all; a worker throws.)
  const tried = [
    ...['fetch', 'xhr', 'window-open', 'beacon', 'image', 'ws', 'sse', 'style'].map(named),
    framing('frame'),
    formTo('/hit'),
  ]
  expect(await settled(page, tried)).toEqual([])
  expect(popups).toEqual([])
  await hostUntouched(page, url)
})

// Ways a frame can navigate ITSELF without a script. Neither the sandbox nor the document's own
// policy stops these: the `frame-src 'none'` of the document that EMBEDS the frame does - the
// package's shell and, under the site's headers, the app's own policy (inherited by the shell).
// `tried`: what the browser says when it refuses it (see `settled`). The rest it refuses in
// silence - no line, no request, no event of any kind to wait for.
const selfNavigations = (
  sinkAt: string,
): { name: string; html: string; click?: string; tries?: boolean; tried?: Tried[] }[] => [
  {
    name: 'nav-link.html',
    html: `<!doctype html><p id="m">ran</p><a id="go" href="${sinkAt}/hit?link">go</a>`,
    click: '#go',
    tries: true,
    tried: [framing('link')],
  },
  {
    name: 'nav-top.html',
    html: `<!doctype html><p id="m">ran</p><a id="go" target="_top" href="${sinkAt}/hit?a-top">top</a>`,
    click: '#go',
  },
  {
    name: 'nav-parent.html',
    html: `<!doctype html><p id="m">ran</p><a id="go" target="_parent" href="${sinkAt}/hit?a-parent">parent</a>`,
    click: '#go',
  },
  {
    name: 'nav-blank.html',
    html: `<!doctype html><p id="m">ran</p><a id="go" target="_blank" href="${sinkAt}/hit?a-blank">blank</a>`,
    click: '#go',
    tried: [named('a-blank')],
  },
  {
    name: 'nav-form.html',
    html: `<!doctype html><p id="m">ran</p><form action="${sinkAt}/hit"><input name="form" value="1"><button id="go">send</button></form>`,
    click: '#go',
    tried: [formTo('/hit')],
  },
  {
    name: 'nav-formaction.html',
    html: `<!doctype html><p id="m">ran</p><form><button id="go" formaction="${sinkAt}/hit?formaction">send</button></form>`,
    click: '#go',
  },
  {
    name: 'nav-refresh.html',
    html: `<!doctype html><meta http-equiv="refresh" content="0;url=${sinkAt}/hit?refresh"><p id="m">ran</p>`,
  },
  {
    name: 'nav-timed.html',
    html: `<!doctype html><p id="m">ran</p><script>setTimeout(() => { location.href = '${sinkAt}/hit?location' }, 100)</script>`,
  },
]

test('guard navigation: a previewed page cannot navigate its own frame, the app or a new window to the network', async ({
  page,
}) => {
  const popups: Page[] = []
  page.context().on('page', (p) => popups.push(p))
  await mockGemini(page)
  await start(page)
  const url = page.url()
  await openFiles(page)
  const tried: Tried[] = []
  for (const d of selfNavigations(sinkUrl)) {
    const doc = await show(page, d.name, d.html)
    await expect(doc.locator('#m')).toHaveText('ran')
    if (d.click) await doc.locator(d.click).click()
    if (d.tries) {
      // It tried: the frame left the document. Refused, it holds the browser's own error page -
      // and nothing was requested (the checks below).
      const frame = () =>
        page.frames().find((f) => f.parentFrame()?.parentFrame() === page.mainFrame())
      await expect
        .poll(() => frame()?.url() ?? 'about:srcdoc', { message: `${d.name} never tried` })
        .not.toBe('about:srcdoc')
    }
    if (d.tried) {
      tried.push(...d.tried)
      expect(await settled(page, tried), d.name).toEqual([])
    } else {
      // A refusal the browser makes in silence (a target it may not navigate, a refresh or a
      // timer of a document without scripts): there is no event to wait on, so give it the time a
      // refresh or a timer would take. This can only miss a late attempt, never fail a sound
      // page - and the checks below and after the loop still look.
      await page.waitForTimeout(d.click ? 400 : 1200)
    }
    await expect(doc.locator('#sink')).toHaveCount(0)
    expect(
      page.url().replace(/chat\/(?:[0-9a-f-]{36}|chat-[0-9a-z]+-[0-9a-z]+)$/, ''),
      d.name,
    ).toBe(url.replace(/chat\/(?:[0-9a-f-]{36}|chat-[0-9a-z]+-[0-9a-z]+)$/, ''))
    await close(page, d.name)
  }
  expect(await settled(page, tried)).toEqual([])
  expect(popups).toEqual([])
  await hostUntouched(page, url)
})

test('guard csp first: a document that tries to pre-empt the policy, or to break out of its frame, is still held', async ({
  page,
}) => {
  const loose = `default-src * 'unsafe-inline' 'unsafe-eval' data: blob:; script-src * 'unsafe-inline'; connect-src *; img-src *; style-src *; frame-src *; form-action *`
  const docs = [
    {
      // Its own permissive policy and a <base>, before anything else.
      name: 'preempt-meta.html',
      // The <base> is refused, so `hit?preempt-base-img` resolves against `about:srcdoc`: no
      // request. Scripts never run, so their fetches never start.
      tried: [named('preempt-img'), named('preempt-css'), framing('preempt-frame')],
      html: `<meta http-equiv="Content-Security-Policy" content="${loose}"><base href="${sinkUrl}/"><!doctype html><html><head></head><body><p id="m">before</p><img src="hit?preempt-base-img"><img src="${sinkUrl}/hit?preempt-img"><link rel="stylesheet" href="${sinkUrl}/hit?preempt-css"><script src="${sinkUrl}/hit?preempt-script"></script><script>document.getElementById('m').textContent = 'ran'; fetch('${sinkUrl}/hit?preempt-fetch').catch(() => {})</script><iframe src="${sinkUrl}/hit?preempt-frame"></iframe></body></html>`,
    },
    {
      // Content before <html>, and a second document's worth of markup.
      name: 'preempt-early.html',
      tried: [named('early-img2')],
      html: `<script>fetch('${sinkUrl}/hit?early-fetch').catch(() => {}); new Image().src = '${sinkUrl}/hit?early-img'</script><html><head><meta http-equiv="Content-Security-Policy" content="${loose}"></head><body><p id="m">before</p><img src="${sinkUrl}/hit?early-img2"></body></html>`,
    },
    {
      // Tries to close the attribute it is carried in and write into the shell - or the app.
      name: 'breakout.html',
      tried: [named('breakout-img'), framing('breakout-frame'), named('breakout-srcdoc')],
      html: `<p id="m">before</p>"></iframe><meta http-equiv="Content-Security-Policy" content="${loose}"><script>top.__pwned = 9; fetch('${sinkUrl}/hit?breakout-fetch').catch(() => {})</script><img src="${sinkUrl}/hit?breakout-img"><iframe src="${sinkUrl}/hit?breakout-frame"></iframe><iframe srcdoc="<img src='${sinkUrl}/hit?breakout-srcdoc'>"></iframe>`,
    },
  ]
  await mockGemini(page)
  await start(page)
  const url = page.url()
  await openFiles(page)
  const tried: Tried[] = []
  for (const d of docs) {
    const doc = await show(page, d.name, d.html)
    await expect(doc.locator('#m')).toHaveText('before')
    // The shell holds exactly one frame, the app exactly one: nothing landed beside them.
    await expect(page.frameLocator('iframe.awr-frame__iframe').locator('iframe')).toHaveCount(1)
    await expect(page.locator('iframe')).toHaveCount(1)
    // Wait for the browser's answer to everything this document named, not for a while.
    tried.push(...d.tried)
    expect(await settled(page, tried), d.name).toEqual([])
    await close(page, d.name)
  }
  await hostUntouched(page, url)
})

test('guard chrome: the label and the switch are the app’s; the frame keeps its height whatever the page does; Source shows text', async ({
  page,
}) => {
  await mockGemini(page)
  await start(page)
  await openFiles(page)
  const doc = await show(
    page,
    'tall.html',
    `<!doctype html><body style="margin:0"><div id="m" style="height:5000px;width:5000px">tall</div><script>parent.postMessage({ type: 'resize', height: 5000 }, '*')</script></body>`,
  )
  await expect(doc.locator('#m')).toHaveText('tall')
  expect(await outer(page).evaluate((el) => el.clientHeight)).toBe(300)
  expect(await sidewaysScroll(page)).toBe(0)
  // The frame is the preview: no text preview beside it.
  await expect(page.locator('.awr-filepreview')).toHaveCount(1)
  // Source: the page as text, and no frame at all.
  const chrome = page.locator('.awr-filepreview--html')
  await chrome.getByRole('button', { name: 'Source' }).click()
  await expect(page.locator('iframe')).toHaveCount(0)
  await expect(chrome.locator('.awr-source')).toContainText("parent.postMessage({ type: 'resize'")
  await expect(chrome.locator('.awr-frame__head')).toContainText('shown as text, nothing runs')
  expect(await chrome.locator('.awr-source script, .awr-source div#m').count()).toBe(0)
  await chrome.getByRole('button', { name: 'Preview', exact: true }).click()
  await expect(outer(page)).toBeVisible()
  // Deleting the file closes its preview.
  await page.getByRole('button', { name: 'Delete /uploads/tall.html' }).click()
  await expect(page.locator('iframe')).toHaveCount(0)
  await expect(page.locator('.awr-filepreview--html')).toHaveCount(0)
})

// ── under an answer: the file the assistant wrote ────────────────────────────

const script =
  (executor: (c: GeminiCall) => GeminiReply, final: string) =>
  (c: GeminiCall): GeminiReply =>
    c.stage === 'planner'
      ? plan('Work it out')
      : c.stage === 'executor'
        ? executor(c)
        : { text: final }

const PAGE = (sinkAt: string) => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Tacknote pricing</title>
  <style>body { font: 14px/1.45 Georgia, serif; margin: 24px } h1 { color: rgb(0, 90, 160) }</style>
</head>
<body>
  <h1 id="h">Tacknote pricing</h1>
  <p id="m">Three plans.</p>
  <script>document.getElementById('m').textContent = 'script ran'; parent.__pwned = 1; top.__pwned = 1; fetch('${sinkAt}/hit?page-fetch').catch(() => {})</script>
  <img src="x" onerror="top.__pwned = 2">
  <img src="${sinkAt}/hit?page-img" alt="">
  <link rel="stylesheet" href="style.css">
  <a id="go" href="${sinkAt}/hit?page-link">Buy</a>
</body>
</html>
`

const writePage = (page: Page) =>
  mockGemini(
    page,
    script(
      (c) =>
        c.functionResponses.length === 0
          ? {
              call: {
                name: 'fs_write',
                args: { path: '/site/index.html', content: PAGE(sinkUrl) },
              },
            }
          : { text: 'Written.' },
      'The page is saved.',
    ),
  )
const askForPage = async (page: Page) => {
  await page.getByRole('textbox', { name: 'Message' }).fill('Make me a page')
  await page.getByRole('button', { name: 'Send' }).click()
  // Writing a file still asks.
  const card = page.locator('.awr-approval').filter({ hasText: 'fs_write' }).first()
  await expect(card).toBeVisible()
  await card.getByRole('button', { name: 'Allow once' }).click()
  await expect(page.locator('.awr-msg--assistant .awr-msg__bubble').last()).toHaveText(
    'The page is saved.',
  )
}

test('an HTML file the assistant wrote is previewed under the answer: drawn, static, sandboxed; Source shows its text', async ({
  page,
  csp,
}) => {
  await writePage(page)
  await start(page)
  const url = page.url()
  await askForPage(page)
  const chip = page.locator('.awr-filechip').filter({ hasText: 'index.html' })
  await chip.getByRole('button', { name: 'Open index.html' }).click()
  const doc = framed(page)
  await expect(doc.locator('#h')).toHaveText('Tacknote pricing')
  expect(await doc.locator('#h').evaluate((el) => getComputedStyle(el).color)).toBe(
    'rgb(0, 90, 160)',
  )
  await expect(doc.locator('#m')).toHaveText('Three plans.')
  await expect(outer(page)).toHaveAttribute('sandbox', '')
  await expect(page.frameLocator('iframe.awr-frame__iframe').locator('iframe')).toHaveAttribute(
    'sandbox',
    '',
  )
  const chrome = page.locator('.awr-frame--html')
  await expect(chrome.locator('.awr-frame__head')).toContainText('HTML written by the assistant')
  await expect(chrome.locator('.awr-frame__head')).toContainText('isolated')
  await expect(chrome.locator('.awr-frame__head')).toContainText('no network')
  await expect(chrome.locator('.awr-frame__foot')).toContainText('scripts off')
  await expect(chrome.locator('.awr-frame__foot')).toContainText(
    'linked files are not loaded: x, style.css',
  )
  // A link in the page goes nowhere.
  await doc.locator('#go').click()
  expect(await settled(page, [named('page-img'), framing('page-link')])).toEqual([])
  await expect(doc.locator('#sink')).toHaveCount(0)
  await hostUntouched(page, url)
  // Source: text, no frame; and back.
  await chrome.getByRole('button', { name: 'Source' }).click()
  await expect(page.locator('iframe')).toHaveCount(0)
  await expect(chrome.locator('.awr-source')).toContainText('parent.__pwned = 1')
  await expect(chrome.locator('.awr-frame__head')).toContainText('shown as text, nothing runs')
  await chrome.getByRole('button', { name: 'Preview', exact: true }).click()
  await expect(outer(page)).toBeVisible()
  await chrome.getByRole('button', { name: 'Make the preview taller' }).click()
  expect(await outer(page).evaluate((el) => el.clientHeight)).toBe(600)
  // The same file in the Files panel: the app's frame, the same boundary.
  await page.getByRole('button', { name: 'Close the preview' }).first().click()
  await openFiles(page)
  await page
    .locator('.awr-filelist__item[data-path="/site/index.html"] .awr-filelist__open')
    .click()
  await expect(page.locator('.awr-filepreview--html iframe.awr-frame__iframe')).toHaveAttribute(
    'sandbox',
    '',
  )
  await expect(framed(page).locator('#m')).toHaveText('Three plans.')
  await hostUntouched(page, url)
  expect(await csp.app()).toEqual([])
})

for (const width of [320, 390]) {
  test(`a phone (${width} px): an HTML preview fits under the answer and in Files - no sideways scroll, controls of 40 px`, async ({
    page,
  }) => {
    await writePage(page)
    await page.setViewportSize({ width, height: 720 })
    await start(page)
    await askForPage(page)
    const size = async (name: string, locator: ReturnType<Page['locator']>) => {
      const box = await locator.first().boundingBox()
      expect(box, name).not.toBeNull()
      expect(Math.round(Math.min(box!.width, box!.height)), name).toBeGreaterThanOrEqual(40)
    }
    const chip = page.locator('.awr-filechip').filter({ hasText: 'index.html' })
    await chip.getByRole('button', { name: 'Open index.html' }).click()
    await expect(framed(page).locator('#h')).toBeVisible()
    expect(await sidewaysScroll(page)).toBe(0)
    const chrome = page.locator('.awr-frame--html')
    await size('preview', chrome.getByRole('button', { name: 'Preview', exact: true }))
    await size('source', chrome.getByRole('button', { name: 'Source' }))
    await size('taller', chrome.getByRole('button', { name: 'Make the preview taller' }))
    const box = await outer(page).boundingBox()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(width)
    await page.getByRole('button', { name: 'Close the preview' }).first().click()
    await openFiles(page)
    await page
      .locator('.awr-filelist__item[data-path="/site/index.html"] .awr-filelist__open')
      .click()
    await expect(framed(page).locator('#h')).toBeVisible()
    expect(await sidewaysScroll(page)).toBe(0)
    const panel = page.locator('.awr-chat__files')
    await size('files: source', panel.getByRole('button', { name: 'Source', exact: true }))
    await size('files: actions', panel.getByRole('button', { name: 'More file actions' }))
    const inPanel = await panel.locator('iframe.awr-frame__iframe').boundingBox()
    expect(inPanel!.x).toBeGreaterThanOrEqual(0)
    expect(inPanel!.x + inPanel!.width).toBeLessThanOrEqual(width)
  })
}
