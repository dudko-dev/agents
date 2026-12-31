import { readdirSync, readFileSync } from 'node:fs'
import { expect, test, type BrowserContext, type Page, type Request } from './test.ts'

// The support chat (src/components/SupportChat.astro + src/scripts/support-chat.ts) on the BUILT
// site under its own headers. The support Worker and Cloudflare Turnstile are routes here: nothing
// leaves the machine (any other outside host is refused and counted).

const BACKEND = 'https://support.agent.dudko.dev'
const TURNSTILE = 'https://challenges.cloudflare.com'

// Turnstile's API as the page uses it (appearance 'interaction-only'): render() passes invisibly
// and calls back with a token; with window.__tsInteractive set, Cloudflare "asks the visitor" -
// the widget shows (before-interactive) until the visitor answers (window.__tsAnswer()). reset()
// runs the check again (a new token: test-token-2, -3, …), as the real widget does.
const TURNSTILE_STUB = `(() => {
  let opts, el, runs = 0
  const run = () => {
    runs += 1
    window.__tsRuns = runs
    const token = runs === 1 ? 'test-token' : 'test-token-' + runs
    if (!window.__tsInteractive) {
      setTimeout(() => opts.callback(token), 30)
      return
    }
    const box = document.createElement('div')
    box.className = 'ts-stub'
    box.style.cssText = 'height:65px;background:#222;width:' + (opts.size === 'compact' ? 150 : 300) + 'px'
    el.append(box)
    opts['before-interactive-callback']?.()
    window.__tsAnswer = () => {
      box.remove()
      opts['after-interactive-callback']?.()
      opts.callback(token)
    }
  }
  window.turnstile = {
    render(e, o) {
      el = e
      opts = o
      window.__turnstile = { sitekey: o.sitekey, size: o.size, theme: o.theme, appearance: o.appearance }
      run()
      return 'w1'
    },
    reset() {
      el.querySelector('.ts-stub')?.remove()
      run()
    },
  }
})()`

// The support Worker's CORS, exactly (examples/swarm-shared's corsHeaders with the support
// Worker's extra header): a request header the Worker does not allow fails here as it would there.
// Playwright answers the preflight of a routed request itself (allowing every header), so the list
// is enforced on the request: a header the page set that is neither CORS-safelisted nor in the list
// gets a response without CORS headers - the browser refuses it, and `net.corsRefused` names it.
const ALLOWED_HEADERS = 'authorization, content-type, last-event-id, cf-turnstile-response'
const ALLOWED = new Set(ALLOWED_HEADERS.split(', '))
// What the browser itself sends (not the page's), and the CORS-safelisted names.
const BROWSER_OR_SAFELISTED =
  /^(sec-.*|user-agent|referer|origin|host|connection|cookie|content-length|accept-encoding|accept|accept-language|content-language|cache-control|pragma|priority)$/
const notAllowed = (headers: Record<string, string>): string[] =>
  Object.keys(headers)
    .map((h) => h.toLowerCase())
    .filter((h) => !ALLOWED.has(h) && !BROWSER_OR_SAFELISTED.test(h))

// A small stand-in for the support Worker (the swarm gateway's HTTP API): POST /sessions opens a
// session with its first message, POST /sessions/:id/messages adds one, each message a turn that
// answers "You said: <text>"; GET /sessions/:id/events sends the session's frames after
// Last-Event-ID and ends (a route cannot hold a stream open: the chat opens it again). With
// `opens`, a turn whose text it names first calls the bot's open_site_page, whose result is that
// URL - as the support Worker's agent would (examples/support-cloudflare's src/site.ts).
interface FakeSession {
  frames: { cursor: string; turn: number; event: Record<string, unknown> }[]
  turns: number
}
const gateway = (opens: Record<string, string> = {}) => {
  const sessions = new Map<string, FakeSession>()
  const turn = (s: FakeSession, text: string, id: unknown) => {
    const t = ++s.turns
    const answer = `You said: ${text}`
    const push = (attempt: number, seq: number, event: Record<string, unknown>) =>
      s.frames.push({ cursor: `${t}:${attempt}:${seq}`, turn: t, event })
    push(0, 0, { type: 'turn.started', turn: t, input: text, messageIds: [id] })
    let seq = 0
    const url = opens[text]
    if (url !== undefined) {
      const step = { id: 's1', description: 'Open the page' }
      const run = { runId: `run-${t}`, attempt: 1 }
      push(1, ++seq, { type: 'step.start', step, index: 1, total: 1, ...run, seq })
      push(1, ++seq, {
        type: 'step.tool-call',
        step,
        name: 'open_site_page',
        input: { path: '/x/' },
        ...run,
        seq,
      })
      push(1, ++seq, {
        type: 'step.tool-result',
        step,
        name: 'open_site_page',
        output: { url },
        ok: true,
        ...run,
        seq,
      })
    }
    push(1, ++seq, { type: 'final.text-delta', delta: answer, runId: `run-${t}`, attempt: 1, seq })
    push(1, ++seq, { type: 'final', text: answer, runId: `run-${t}`, attempt: 1, seq })
    push(2147483647, 0, {
      type: 'turn.ended',
      turn: t,
      runId: `run-${t}`,
      status: 'completed',
      text: answer,
    })
  }
  const after = (a: string, b: string) => {
    const x = a.split(':').map(Number)
    const y = b.split(':').map(Number)
    return (x[0]! - y[0]! || x[1]! - y[1]! || x[2]! - y[2]!) > 0
  }
  return {
    sessions,
    answer(method: string, path: string, body: Record<string, unknown>, lastEventId?: string) {
      if (method === 'POST' && path === '/sessions') {
        const id = `session-${sessions.size + 1}`
        const s: FakeSession = { frames: [], turns: 0 }
        sessions.set(id, s)
        turn(s, String(body.message), body.id)
        return { status: 201, json: { sessionId: id } }
      }
      const m = /^\/sessions\/([^/]+)\/(messages|events)$/.exec(path)
      const s = m ? sessions.get(m[1]!) : undefined
      if (!m || !s) return { status: 404, json: { error: { code: 'not_found', message: 'no' } } }
      if (method === 'POST' && m[2] === 'messages') {
        turn(s, String(body.text), body.id)
        return { status: 202, json: { accepted: true } }
      }
      const sse = s.frames
        .filter((f) => !lastEventId || after(f.cursor, lastEventId))
        .map(
          (f) =>
            `id: ${f.cursor}\ndata: ${JSON.stringify({ cursor: f.cursor, turn: f.turn, event: f.event })}\n\n`,
        )
        .join('')
      return { status: 200, sse }
    },
  }
}

interface Net {
  turnstile: string[]
  backend: Request[]
  elsewhere: string[]
  /** Requests to the Worker refused for a header its CORS does not allow: `<path> <header>`. */
  corsRefused: string[]
}

/**
 * The page's outside hosts, for one page or for every page of a context (two tabs of one visitor:
 * one Worker, one set of sessions).
 */
const fake = async (
  page: Page | BrowserContext,
  gw: ReturnType<typeof gateway> = gateway(),
  net: Net = { turnstile: [], backend: [], elsewhere: [], corsRefused: [] },
  /** How long POST /sessions takes (the real Worker checks Turnstile and classifies: seconds). */
  sessionDelayMs = 0,
): Promise<Net> => {
  const origin = new URL(test.info().project.use.baseURL!).origin
  await page.addInitScript(() => {
    ;(window as unknown as { __csp: string[] }).__csp = []
    document.addEventListener('securitypolicyviolation', (e) =>
      (window as unknown as { __csp: string[] }).__csp.push(
        `${e.violatedDirective} ${e.blockedURI}`,
      ),
    )
  })
  await page.route('**/*', async (route) => {
    const url = route.request().url()
    if (url.startsWith(origin) || url.startsWith('data:')) return route.fallback()
    if (url.startsWith(`${TURNSTILE}/`)) {
      net.turnstile.push(url)
      return route.fulfill({ contentType: 'text/javascript', body: TURNSTILE_STUB })
    }
    if (url.startsWith(`${BACKEND}/`)) {
      const req = route.request()
      const cors = {
        'access-control-allow-origin': origin,
        'access-control-allow-credentials': 'true',
        vary: 'Origin',
      }
      if (req.method() === 'OPTIONS')
        return route.fulfill({
          status: 204,
          headers: {
            ...cors,
            'access-control-allow-methods': 'GET, POST, OPTIONS',
            'access-control-allow-headers': ALLOWED_HEADERS,
            'access-control-max-age': '600',
          },
        })
      const refused = notAllowed(await req.allHeaders())
      if (refused.length > 0) {
        for (const h of refused) net.corsRefused.push(`${new URL(req.url()).pathname} ${h}`)
        return route.fulfill({ status: 204 })
      }
      net.backend.push(req)
      if (sessionDelayMs && req.method() === 'POST' && new URL(req.url()).pathname === '/sessions')
        await new Promise((r) => setTimeout(r, sessionDelayMs))
      const body = (req.postDataJSON() ?? {}) as Record<string, unknown>
      const out = gw.answer(
        req.method(),
        new URL(req.url()).pathname,
        body,
        (await req.headerValue('last-event-id')) ?? undefined,
      )
      if ('sse' in out)
        return route.fulfill({
          status: 200,
          headers: cors,
          contentType: 'text/event-stream',
          body: out.sse,
        })
      return route.fulfill({
        status: out.status,
        headers: cors,
        contentType: 'application/json',
        body: JSON.stringify(out.json),
      })
    }
    net.elsewhere.push(url)
    return route.abort()
  })
  return net
}

const cspViolations = (page: Page) =>
  page.evaluate(() => (window as unknown as { __csp: string[] }).__csp)

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    width: document.documentElement.clientWidth,
  }))

// The in-browser agent's run time - the core, the AI SDK, zod: a REMOTE chat needs none of it
// (the ui package loads the core only to build an agent in the page). Markers that only that code
// has: the core's storage channel, the AI SDK's error names, zod's.
const AGENT_RUNTIME = /@dudko\.dev\/agent-web\/storage:|AI_APICallError|ZodError/

const ASTRO = new URL('../dist/_astro/', import.meta.url)

/** The support chat's chunk and every file it imports STATICALLY (what its first open loads). */
const supportChunkGraph = (): string[] => {
  const files = readdirSync(ASTRO)
  const entry = files.find((f) => /^support-chat\.[\w-]+\.js$/.test(f))
  expect(entry, 'the support chat chunk is built').toBeTruthy()
  const seen = new Set<string>([entry!])
  const queue = [entry!]
  while (queue.length) {
    const code = readFileSync(new URL(queue.pop()!, ASTRO), 'utf8')
    for (const [, dep] of code.matchAll(/(?:\bfrom|\bimport)\s*["']\.\/([^"']+\.js)["']/g)) {
      if (!seen.has(dep)) {
        seen.add(dep)
        queue.push(dep)
      }
    }
  }
  return [...seen]
}

const fab = (page: Page) => page.locator('.support__fab')
const panel = (page: Page) => page.locator('#support-panel')

test('the support chunk carries none of the in-browser agent (static imports of the built files)', () => {
  const graph = supportChunkGraph()
  let bytes = 0
  for (const file of graph) {
    const code = readFileSync(new URL(file, ASTRO), 'utf8')
    bytes += code.length
    expect(code, `${file} carries the agent's run time`).not.toMatch(AGENT_RUNTIME)
  }
  // The element (React and the chat inside) is ~0.9 MB before compression; the core would add
  // ~0.75 MB. A bound so growth is noticed.
  expect(bytes).toBeLessThan(950_000)
  // The core is still a lazy chunk beside it (the element's agent built in a page), never loaded
  // by this page: some built file has it.
  expect(
    readdirSync(ASTRO).some((f) => AGENT_RUNTIME.test(readFileSync(new URL(f, ASTRO), 'utf8'))),
  ).toBe(true)
})

test('closed: only the button - no element, no Turnstile, no backend', async ({ page }) => {
  const net = await fake(page)
  const scripts: string[] = []
  page.on('request', (r) => {
    if (r.resourceType() === 'script') scripts.push(r.url())
  })
  await page.goto('/')
  await page.waitForLoadState('networkidle')
  await expect(fab(page)).toBeVisible()
  await expect(fab(page)).toHaveAccessibleName(/support chat/i)
  await expect(fab(page)).toHaveAttribute('aria-expanded', 'false')
  await expect(panel(page)).toBeHidden()
  const box = (await fab(page).boundingBox())!
  expect(box.width).toBeGreaterThanOrEqual(44)
  expect(box.height).toBeGreaterThanOrEqual(44)
  const view = page.viewportSize()!
  // Bottom-right corner.
  expect(box.x + box.width).toBeGreaterThan(view.width - 40)
  expect(box.y + box.height).toBeGreaterThan(view.height - 40)
  // (a constructor does not cross evaluate(): ask for a boolean)
  expect(await page.evaluate(() => Boolean(customElements.get('dd-agent-chat')))).toBe(false)
  expect(scripts.filter((s) => /support-chat\./.test(s))).toEqual([])
  expect(net.turnstile).toEqual([])
  expect(net.backend).toEqual([])
  expect(net.elsewhere).toEqual([])
  expect(net.corsRefused).toEqual([])
})

test('opens and closes: the button, the ×, Esc; the focus comes back; loaded once', async ({
  page,
}) => {
  const net = await fake(page)
  await page.goto('/')
  await fab(page).click()
  await expect(panel(page)).toBeVisible()
  await expect(fab(page)).toHaveAttribute('aria-expanded', 'true')
  await expect(panel(page)).toBeFocused()
  // The element, loaded now, in text-only mode against the support Worker.
  const chat = page.locator('#support-panel dd-agent-chat')
  await expect(chat).toHaveCount(1)
  expect(await page.evaluate(() => Boolean(customElements.get('dd-agent-chat')))).toBe(true)
  await expect(chat).toHaveAttribute('backend', BACKEND)
  await expect(chat).toHaveAttribute('backend-credentials', 'include')
  await expect(chat).toHaveAttribute('text-only', '')
  // Turnstile runs invisibly (interaction-only): nothing of it on screen once it passed.
  await expect
    .poll(() => page.evaluate(() => (window as any).__turnstile?.sitekey))
    .toBe('0x4AAAAAAGaApN5OvxgjFhEi')
  expect(await page.evaluate(() => (window as any).__turnstile.appearance)).toBe('interaction-only')
  await expect(page.locator('.support__check')).toBeHidden()
  // The composer: a message box, no "/" commands, no "+".
  const box = chat.locator('textarea')
  await expect(box).toBeVisible()
  await expect(chat.getByRole('button', { name: 'Commands' })).toHaveCount(0)
  await expect(chat.getByRole('button', { name: /attach/i })).toHaveCount(0)

  // Esc closes and gives the focus back to the button.
  await box.focus()
  await page.keyboard.press('Escape')
  await expect(panel(page)).toBeHidden()
  await expect(fab(page)).toBeFocused()
  // Keyboard: Enter on the button opens, the × closes.
  await page.keyboard.press('Enter')
  await expect(panel(page)).toBeVisible()
  await page.locator('.support__close').click()
  await expect(panel(page)).toBeHidden()
  await expect(fab(page)).toBeFocused()
  // The button closes it too.
  await fab(page).click()
  await expect(panel(page)).toBeVisible()
  await fab(page).click()
  await expect(panel(page)).toBeHidden()
  // One element, one Turnstile script, however often it opened.
  await expect(page.locator('dd-agent-chat')).toHaveCount(1)
  expect(net.turnstile).toHaveLength(1)
  expect(net.elsewhere).toEqual([])
  expect(net.corsRefused).toEqual([])
})

test('the first message goes to the support Worker with the Turnstile token; no CSP violation', async ({
  page,
}) => {
  const net = await fake(page)
  // Every script the page loads while the chat opens and sends: none of the agent's run time.
  const scripts: Promise<string>[] = []
  page.on('response', (r) => {
    if (r.request().resourceType() === 'script' && r.url().includes('/_astro/'))
      scripts.push(r.text().then((code) => (AGENT_RUNTIME.test(code) ? r.url() : '')))
  })
  const res = await page.goto('/')
  // If the site's pages ever get a policy, it must let the two hosts in.
  const csp = res!.headers()['content-security-policy']
  if (csp) {
    expect(csp).toMatch(/connect-src[^;]*https:\/\/support\.agent\.dudko\.dev/)
    expect(csp).toMatch(/script-src[^;]*https:\/\/challenges\.cloudflare\.com/)
    expect(csp).toMatch(/frame-src[^;]*https:\/\/challenges\.cloudflare\.com/)
  }
  await fab(page).click()
  const box = page.locator('#support-panel dd-agent-chat textarea')
  await box.fill('How do I install the Node agent?')
  await box.press('Enter')
  await expect.poll(() => net.backend.length).toBeGreaterThan(0)
  const first = net.backend[0]!
  expect(first.method()).toBe('POST')
  expect(new URL(first.url()).pathname).toBe('/sessions')
  expect(await first.headerValue('cf-turnstile-response')).toBe('test-token')
  expect(scripts.length).toBeGreaterThan(0)
  expect((await Promise.all(scripts)).filter(Boolean)).toEqual([])
  expect(await cspViolations(page)).toEqual([])
  const reports = await (await page.request.get('/__csp-reports')).json()
  expect(reports).toEqual([])
  expect(net.elsewhere).toEqual([])
  expect(net.corsRefused).toEqual([])
})

test('a message carries the page the visitor is on: its path and title, nothing else', async ({
  page,
}) => {
  const net = await fake(page)
  await page.goto('/docs/browser/providers/')
  await fab(page).click()
  const box = page.locator('#support-panel dd-agent-chat textarea')
  await box.fill('Which provider here works from a page?')
  await box.press('Enter')
  await expect.poll(() => net.backend.length).toBeGreaterThan(0)
  const body = JSON.parse(net.backend[0]!.postData() ?? '{}') as {
    context?: Record<string, unknown>
  }
  expect(Object.keys(body.context ?? {}).sort()).toEqual(['path', 'title'])
  expect(body.context?.path).toBe('/docs/browser/providers/')
  expect(String(body.context?.title)).toContain('Providers')
})

test('guard: no thinking setting - no chip, no /think, no level sent even when a script sets one', async ({
  page,
}) => {
  const net = await fake(page)
  await page.goto('/')
  await fab(page).click()
  const chat = page.locator('#support-panel dd-agent-chat')
  const box = chat.locator('textarea')
  await expect(box).toBeVisible()
  // A script on the page (or a later change to the page) tries to pick a level: refused.
  await chat.evaluate((el) => {
    const c = el as HTMLElement & { thinking: string }
    c.thinking = 'high'
    el.setAttribute('thinking', 'max')
  })
  expect(await chat.evaluate((el) => (el as HTMLElement & { thinking: string }).thinking)).toBe(
    'auto',
  )
  // No chip in the composer, and "/" offers no /think.
  await expect(chat.locator('.awr-tchip--btn')).toHaveCount(0)
  await expect(chat.locator('.awr-tchip__sub')).toHaveCount(0)
  await box.fill('/')
  await expect(chat.getByText('/think')).toHaveCount(0)
  await box.fill('How do I install the Node agent?')
  await box.press('Enter')
  await expect
    .poll(() => net.backend.filter((r) => r.method() === 'POST').length)
    .toBeGreaterThan(0)
  for (const r of net.backend.filter((q) => q.method() === 'POST')) {
    const body = JSON.parse(r.postData() ?? '{}') as Record<string, unknown>
    expect(Object.keys(body)).not.toContain('thinking')
  }
})

test('a challenge Cloudflare asks: shown instead of the chat until the visitor answers', async ({
  page,
}) => {
  const net = await fake(page)
  await page.addInitScript(() => ((window as any).__tsInteractive = true))
  await page.goto('/')
  await fab(page).click()
  await expect(page.locator('.support__check')).toBeVisible()
  await expect(page.locator('.support__check-note')).toHaveText(/quick check/)
  await expect(page.locator('.ts-stub')).toBeVisible()
  // No message box until the check has passed.
  const box = page.locator('#support-panel dd-agent-chat textarea')
  await expect(box).toBeHidden()
  await page.evaluate(() => (window as any).__tsAnswer())
  await expect(page.locator('.support__check')).toBeHidden()
  await expect(box).toBeVisible()
  await box.fill('How do I install the Node agent?')
  await box.press('Enter')
  await expect.poll(() => net.backend.length).toBeGreaterThan(0)
  expect(await net.backend[0]!.headerValue('cf-turnstile-response')).toBe('test-token')
})

test('a docs page has it too; the app does not', async ({ page }) => {
  await fake(page)
  await page.goto('/docs/')
  await expect(fab(page)).toBeVisible()
  // Clickable: nothing of Starlight's layout (the sidebars) over it.
  await fab(page).click()
  await expect(panel(page)).toBeVisible()
  await expect(page.locator('#support-panel dd-agent-chat textarea')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(panel(page)).toBeHidden()
  await page.goto('/app/')
  await expect(page.locator('[data-support-chat]')).toHaveCount(0)
})

for (const width of [320, 390]) {
  // A phone: touch, overlay scrollbars - no scrollbar's room kept (a desktop keeps it on every
  // service: tokens.css, `scrollbar-gutter`).
  test.describe(`phone ${width} px`, () => {
    test.use({ isMobile: true, hasTouch: true })
    test(`phone ${width} px: a full-screen sheet with its own ×, no sideways scroll`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 700 })
      const net = await fake(page)
      // The widget on screen (a challenge asked), to check it fits the sheet.
      await page.addInitScript(() => ((window as any).__tsInteractive = true))
      await page.goto('/')
      let s = await noSidewaysScroll(page)
      expect(s.scroll).toBeLessThanOrEqual(s.width)
      await fab(page).click()
      await expect(panel(page)).toBeVisible()
      await expect(page.locator('.ts-stub')).toBeVisible()
      // Measure the sheet at rest: while its rise (a translateY) runs, its parts sit on fractional
      // pixels and a 44 px button measures 43.999.
      await panel(page).evaluate((el) =>
        Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)),
      )
      const p = (await panel(page).boundingBox())!
      expect(p.x).toBeCloseTo(0, 0)
      expect(p.y).toBeCloseTo(0, 0)
      expect(p.width).toBeCloseTo(width, 0)
      expect(p.height).toBeCloseTo(700, 0)
      // The round button is under the sheet; the sheet's × is the way out.
      await expect(fab(page)).toBeHidden()
      const close = page.locator('.support__close')
      const c = (await close.boundingBox())!
      expect(c.width).toBeGreaterThanOrEqual(44)
      expect(c.height).toBeGreaterThanOrEqual(44)
      expect(c.x + c.width).toBeLessThanOrEqual(width)
      // Nothing of the sheet goes past its edge, Turnstile included (compact at 320).
      const over = await page.evaluate(() => {
        const panel = document.getElementById('support-panel')!
        const right = panel.getBoundingClientRect().right
        return [...panel.querySelectorAll('*')]
          .filter((el) => el.getBoundingClientRect().right > right + 0.5)
          .map((el) => el.className || el.tagName)
      })
      expect(over).toEqual([])
      if (width === 320)
        expect(await page.evaluate(() => (window as any).__turnstile.size)).toBe('compact')
      s = await noSidewaysScroll(page)
      expect(s.scroll).toBeLessThanOrEqual(s.width)
      await close.click()
      await expect(panel(page)).toBeHidden()
      await expect(fab(page)).toBeFocused()
      s = await noSidewaysScroll(page)
      expect(s.scroll).toBeLessThanOrEqual(s.width)
      expect(net.elsewhere).toEqual([])
      expect(net.corsRefused).toEqual([])
    })
  })
}

const newChat = (page: Page) => page.locator('.support__new')
const transcript = (page: Page) => page.locator('#support-panel dd-agent-chat')
const ask = async (page: Page, text: string) => {
  const box = page.locator('#support-panel dd-agent-chat textarea')
  await box.fill(text)
  await box.press('Enter')
}
const stored = (page: Page) =>
  page.evaluate(() => ({
    local: localStorage.getItem('agent-support'),
    tab: sessionStorage.getItem('agent-support'),
  }))

test('two tabs share the conversation; New chat in one starts over in both, after the check again', async ({
  context,
}) => {
  // One visitor (one Worker cookie in the real site), two tabs.
  const net = await fake(context)
  const a = await context.newPage()
  const b = await context.newPage()
  for (const p of [a, b]) {
    await p.goto('/')
    await fab(p).click()
    await expect(p.locator('#support-panel dd-agent-chat textarea')).toBeVisible()
  }

  // A's first message opens the session (with the Turnstile token); B shows it too, no reload.
  await ask(a, 'How do I install it?')
  await expect(transcript(a).getByText('You said: How do I install it?')).toBeVisible()
  expect(await stored(a)).toEqual({ local: 'session-1', tab: null })
  await expect(transcript(b).getByText('You said: How do I install it?')).toBeVisible()
  // B goes on in the same session: no second session, no token needed.
  await ask(b, 'And the React package?')
  await expect(transcript(b).getByText('You said: And the React package?')).toBeVisible()
  const opened = net.backend.filter(
    (r) => r.method() === 'POST' && new URL(r.url()).pathname === '/sessions',
  )
  expect(opened).toHaveLength(1)
  expect(await opened[0]!.headerValue('cf-turnstile-response')).toBe('test-token')
  const added = net.backend.find(
    (r) => new URL(r.url()).pathname === '/sessions/session-1/messages',
  )!
  expect(await added.headerValue('cf-turnstile-response')).toBeNull()

  // New chat in A: a 44 px target named "New chat" beside the ×.
  await expect(newChat(a)).toHaveAccessibleName('New chat')
  const n = (await newChat(a).boundingBox())!
  const c = (await a.locator('.support__close').boundingBox())!
  expect(n.width).toBeGreaterThanOrEqual(44)
  expect(n.height).toBeGreaterThanOrEqual(44)
  expect(Math.abs(n.y - c.y)).toBeLessThan(1)
  expect(n.x + n.width).toBeLessThanOrEqual(c.x)
  // Cloudflare asks this time: the check stands in the message box's place in both tabs.
  for (const p of [a, b]) await p.evaluate(() => ((window as any).__tsInteractive = true))
  await newChat(a).click()
  await expect(newChat(a)).toBeFocused()
  expect(await stored(a)).toEqual({ local: null, tab: null })
  for (const p of [a, b]) {
    await expect(transcript(p).getByText('You said: How do I install it?')).toHaveCount(0)
    await expect(transcript(p).getByText('You said: And the React package?')).toHaveCount(0)
    await expect(p.locator('.support__check')).toBeVisible()
    await expect(p.locator('.ts-stub')).toBeVisible()
    await expect(p.locator('#support-panel dd-agent-chat textarea')).toBeHidden()
  }
  // B answers the check; its next message opens a new session with a new token, and A follows it
  // (the check A was shown gives way: a session is open).
  await b.evaluate(() => (window as any).__tsAnswer())
  await expect(b.locator('.support__check')).toBeHidden()
  await ask(b, 'A new question')
  await expect(transcript(b).getByText('You said: A new question')).toBeVisible()
  const second = net.backend.filter(
    (r) => r.method() === 'POST' && new URL(r.url()).pathname === '/sessions',
  )
  expect(second).toHaveLength(2)
  expect(await second[1]!.headerValue('cf-turnstile-response')).toMatch(/^test-token-\d+$/)
  expect(await stored(b)).toEqual({ local: 'session-2', tab: null })
  await expect(transcript(a).getByText('You said: A new question')).toBeVisible()
  await expect(a.locator('.support__check')).toBeHidden()
  await expect(a.locator('#support-panel dd-agent-chat textarea')).toBeVisible()
  await expect(transcript(a).getByText('You said: How do I install it?')).toHaveCount(0)

  // A reload keeps it.
  await a.reload()
  await fab(a).click()
  await expect(transcript(a).getByText('You said: A new question')).toBeVisible()
  await expect(a.locator('.support__check')).toBeHidden()
  await expect(transcript(a)).toHaveAttribute('session-persist', 'browser')
  for (const p of [a, b]) expect(await cspViolations(p)).toEqual([])
  expect(net.elsewhere).toEqual([])
  expect(net.corsRefused).toEqual([])
})

// The bot's open_site_page (src/scripts/open-page.ts): the stream's result of a call the visitor's
// own message made here takes this tab to the page, with the panel open again; nothing else does.
const origin = () => new URL(test.info().project.use.baseURL!).origin
const panelOpen = (page: Page) => page.locator('#support-panel:not([hidden])')

test('the bot opens a page: this tab goes there, the panel open again on it; its replay opens nothing', async ({
  page,
}) => {
  const docs = `${origin()}/docs/element/`
  const gw = gateway({ 'Show me the element docs': docs })
  const net = await fake(page, gw)
  // The list the build put on the chat: the site's pages, its docs and the builds it mounts - the
  // same list the support Worker's knowledge is generated with (not committed: this target's
  // dependsOn runs support-cloudflare:knowledge first).
  await page.goto('/')
  const paths = (await page.locator('[data-support-chat]').getAttribute('data-site-paths'))!
  const knowledge = JSON.parse(
    readFileSync(
      new URL('../../../examples/support-cloudflare/src/knowledge.generated.json', import.meta.url),
      'utf8',
    ),
  ) as { site: { pages: { path: string }[] } }
  expect(paths.split(' ').sort()).toEqual(knowledge.site.pages.map((p) => p.path).sort())
  expect(paths).not.toMatch(/mcp|\.txt|\.xml/)

  await fab(page).click()
  await ask(page, 'Show me the element docs')
  await page.waitForURL(docs)
  // There: the panel is open (sessionStorage carried it), the conversation replayed in it.
  await expect(panelOpen(page)).toBeVisible()
  await expect(transcript(page).getByText('You said: Show me the element docs')).toBeVisible()
  await expect(fab(page)).toHaveAttribute('aria-expanded', 'true')
  // The replay carries the same call: it opens nothing (a quiet second after the replay showed,
  // the stream opened again meanwhile).
  const streams = () =>
    net.backend.filter((r) => r.method() === 'GET' && /\/events$/.test(new URL(r.url()).pathname))
      .length
  const before = streams()
  await expect.poll(streams, { timeout: 10_000 }).toBeGreaterThan(before)
  expect(page.url()).toBe(docs)
  // The visitor goes on talking there.
  await ask(page, 'Thanks')
  await expect(transcript(page).getByText('You said: Thanks')).toBeVisible()
  expect(page.url()).toBe(docs)
  if (process.env.RENDERS_DIR) {
    await page.screenshot({ path: `${process.env.RENDERS_DIR}/opened-desktop.png` })
  }
  // A reload: the panel closed again (the mark was used once), the page where it was.
  await page.reload()
  await expect(panelOpen(page)).toBeHidden()
  expect(page.url()).toBe(docs)
  expect(await cspViolations(page)).toEqual([])
  expect(net.elsewhere).toEqual([])
})

test('the bot opens Pipeline Studio: the tab goes there (a build without the chat)', async ({
  page,
}) => {
  const studio = `${origin()}/studio/`
  await fake(page, gateway({ 'Open Pipeline Studio': studio }))
  await page.goto('/terms/')
  await fab(page).click()
  await ask(page, 'Open Pipeline Studio')
  await page.waitForURL(studio)
  await expect(page).toHaveTitle(/Pipeline Studio/)
})

test('guard: another origin, a path not in the list, or a replayed call - the page stays', async ({
  page,
}) => {
  const o = origin()
  const bad = {
    'Open another site': 'https://evil.example/studio/',
    'Open a lookalike': `${o}.evil.example/studio/`,
    'Open the MCP server': `${o}/mcp/demo`,
    'Open with a query': `${o}/studio/?x=1`,
    'Open the old editor address': `${o}/pipeline/`,
    'Open a climb': `${o}/docs/../mcp/demo`,
    'Open an anchor of the app': `${o}/app/#settings`,
  }
  const gw = gateway({ ...bad, 'Open the terms': `${o}/terms/` })
  const net = await fake(page, gw)
  await page.goto('/support/')
  await fab(page).click()
  for (const text of Object.keys(bad)) {
    await ask(page, text)
    await expect(transcript(page).getByText(`You said: ${text}`)).toBeVisible()
  }
  // A quiet moment after the last answer showed: still here, nothing asked of another host.
  await page.waitForTimeout(500)
  expect(new URL(page.url()).pathname).toBe('/support/')
  expect(net.elsewhere).toEqual([])

  // A reload with a good call in the session's log: the replay opens nothing.
  await ask(page, 'Open the terms')
  await page.waitForURL(`${o}/terms/`)
  await page.goto('/support/')
  await fab(page).click()
  await expect(transcript(page).getByText('You said: Open the terms')).toBeVisible()
  await page.waitForTimeout(500)
  expect(new URL(page.url()).pathname).toBe('/support/')
})

test('phone 390 px: after the bot opened a page, the panel is open there, no sideways scroll', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const docs = `${origin()}/docs/react/chat/`
  await fake(page, gateway({ 'Where are the chat components?': docs }))
  await page.goto('/')
  await fab(page).click()
  await ask(page, 'Where are the chat components?')
  await page.waitForURL(docs)
  await expect(panelOpen(page)).toBeVisible()
  await expect(transcript(page).getByText('You said: Where are the chat components?')).toBeVisible()
  const { scroll, width } = await noSidewaysScroll(page)
  expect(scroll).toBeLessThanOrEqual(width)
  if (process.env.RENDERS_DIR) {
    await page.screenshot({ path: `${process.env.RENDERS_DIR}/opened-phone.png` })
  }
})

// The visitor's message never leaves the transcript, and is never drawn again, from the moment it
// shows until its answer is in - a new chat's first message (the session starts with it, the
// kept id written, `dd-agent-session` and the message box set again), after a conversation and
// "New chat", and the next message. Recorded at every DOM change of the chat's shadow root and
// every frame: on agent.dudko.dev the message vanished and came back seconds after the send (the
// turn's start replaced it with a copy under new ids).
test('the visitor`s message is never taken out or drawn again: a first message, after New chat, the next one', async ({
  page,
}) => {
  await fake(page)
  await page.goto('/')
  await fab(page).click()
  await expect(page.locator('#support-panel dd-agent-chat textarea')).toBeVisible()
  const watch = (needle: string) =>
    page.evaluate((needle) => {
      const el = document.querySelector('#support-panel dd-agent-chat')!
      const root: ParentNode = el.shadowRoot ?? el
      const rec = ((window as unknown as { shown: unknown }).shown = {
        counts: [] as number[],
        gone: 0,
        nodes: new Set<Element>(),
      })
      const look = () => {
        const found = [...root.querySelectorAll('.awr-msg--user')].filter((m) =>
          (m.textContent ?? '').includes(needle),
        )
        for (const m of found) rec.nodes.add(m)
        if (rec.counts.at(-1) !== found.length) rec.counts.push(found.length)
        if (rec.nodes.size > 0 && found.length === 0) rec.gone += 1
      }
      new MutationObserver(look).observe(el.shadowRoot ?? el, {
        subtree: true,
        childList: true,
        characterData: true,
      })
      const frame = () => {
        look()
        requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
    }, needle)
  const expectNeverRedrawn = async () => {
    const shown = await page.evaluate(() => {
      const r = (
        window as unknown as { shown: { counts: number[]; gone: number; nodes: Set<Element> } }
      ).shown
      return { counts: r.counts, gone: r.gone, nodes: r.nodes.size }
    })
    expect(shown.gone, `the message left the transcript: ${JSON.stringify(shown.counts)}`).toBe(0)
    expect(shown.nodes, 'the message was drawn again (another node)').toBe(1)
  }
  const turn = async (text: string) => {
    await watch(text)
    await ask(page, text)
    await expect(transcript(page).getByText(`You said: ${text}`)).toBeVisible()
    // The stream's frames after the answer (the turn's end, a reconnect) included.
    await page.waitForTimeout(1500)
    await expectNeverRedrawn()
  }
  await turn('привет')
  await turn('And the React package?')
  await newChat(page).click()
  await expect(page.locator('#support-panel dd-agent-chat textarea')).toBeVisible()
  await turn('A new question')
  expect(await stored(page)).toEqual({ local: 'session-2', tab: null })
})

// As a visitor meets it on agent.dudko.dev: a page opened on the conversation kept from before
// (`session-persist="browser"`), "New chat" (the check again, the message box swapped out and in),
// a message - whose session the Worker opens seconds later (Turnstile, the classifier). Recorded
// from the New chat click at every DOM change of the chat's shadow root and every frame: once the
// message shows it stays, in one node, and the empty state never comes back. The chat made a new
// controller for "no session" when the session the message started reached it before the element
// handed it back (the empty state), then one for that session (its replay: the message back).
test('opened on a kept session, New chat, a message: never the empty state, never drawn again', async ({
  page,
}) => {
  await fake(page, gateway(), undefined, 2000)
  await page.goto('/')
  await fab(page).click()
  await ask(page, 'An earlier question')
  await expect(transcript(page).getByText('You said: An earlier question')).toBeVisible()
  // Another page of the site: the panel opened again on the kept session.
  await page.goto('/support/')
  await fab(page).click()
  await expect(transcript(page).getByText('You said: An earlier question')).toBeVisible()
  expect(await stored(page)).toEqual({ local: 'session-1', tab: null })

  const needle = 'A new question'
  await page.evaluate((needle) => {
    const el = document.querySelector('#support-panel dd-agent-chat')!
    const root: ParentNode = el.shadowRoot ?? el
    const rec = ((window as unknown as { shown: unknown }).shown = {
      counts: [] as number[],
      gone: 0,
      empty: 0,
      nodes: new Set<Element>(),
    })
    const look = () => {
      const found = [...root.querySelectorAll('.awr-msg--user')].filter((m) =>
        (m.textContent ?? '').includes(needle),
      )
      for (const m of found) rec.nodes.add(m)
      if (rec.counts.at(-1) !== found.length) rec.counts.push(found.length)
      if (rec.nodes.size > 0 && found.length === 0) rec.gone += 1
      if (rec.nodes.size > 0 && root.querySelector('.awr-messages__empty')) rec.empty += 1
    }
    new MutationObserver(look).observe(el.shadowRoot ?? el, {
      subtree: true,
      childList: true,
      characterData: true,
    })
    const frame = () => {
      look()
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  }, needle)
  await newChat(page).click()
  await expect(transcript(page).getByText('You said: An earlier question')).toHaveCount(0)
  await expect(page.locator('#support-panel dd-agent-chat textarea')).toBeVisible()
  await ask(page, needle)
  await expect(transcript(page).getByText(`You said: ${needle}`)).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(1500)
  const shown = await page.evaluate(() => {
    const r = (
      window as unknown as {
        shown: { counts: number[]; gone: number; empty: number; nodes: Set<Element> }
      }
    ).shown
    return { counts: r.counts, gone: r.gone, empty: r.empty, nodes: r.nodes.size }
  })
  expect(shown.gone, `the message left the transcript: ${JSON.stringify(shown.counts)}`).toBe(0)
  expect(shown.empty, 'the empty state came back after the message showed').toBe(0)
  expect(shown.nodes, 'the message was drawn again (another node)').toBe(1)
  expect(await stored(page)).toEqual({ local: 'session-2', tab: null })
})
