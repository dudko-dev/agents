import { expect, type FrameLocator, type Locator, type Page } from '@playwright/test'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { ILocalMcpServer } from '@dudko.dev/test-servers'
import { mockGemini, plan, type GeminiCall, type GeminiReply } from './gemini.ts'
import { distance, lightness, pixelsOf, rgbOf, type Rgb } from './png.ts'

/**
 * What `apps.spec.ts` and `apps-sandbox.spec.ts` share: the counted endpoints, the scripted run,
 * and the demo opened with the travel app - in either of the two places an app runs:
 *
 * - `'origin'` (the demo's default): on an origin of its own, behind the sandbox page. In the
 *   browser tests the page is on 127.0.0.1 and the sandbox page is served by the same preview
 *   server as `localhost` (apps/demo/vite.config.ts), so the frames are
 *   `iframe[title] (the shell) → #proxy (the sandbox page) → #app`.
 * - `'opaque'`: the sandbox page unreachable (its requests aborted), so the frame falls back to
 *   the opaque one of the library's default: `iframe[title] (the shell) → #app`.
 */

export interface ICounted {
  url: string
  hits: string[]
  /** The `Origin` header of each request (`-` when there was none). */
  origins: string[]
  close: () => Promise<void>
}

/** An HTTP server that counts what reaches it (and answers any origin, as an API would). */
export const counted = async (body = 'counted', type = 'text/plain'): Promise<ICounted> => {
  const hits: string[] = []
  const origins: string[] = []
  const server: Server = createServer((req, res) => {
    hits.push(req.url ?? '')
    origins.push(String(req.headers.origin ?? '-'))
    res.writeHead(200, { 'content-type': type, 'access-control-allow-origin': '*' })
    res.end(body)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  return {
    url: `http://127.0.0.1:${port}`,
    hits,
    origins,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

/** The run: one step that calls the tool with an app, then an answer. */
export const script = (c: GeminiCall): GeminiReply => {
  if (c.stage === 'planner') return plan('Search flights Lisbon to Vienna')
  if (c.stage === 'executor') {
    return c.functionResponses.length === 0
      ? { call: { name: 'travel__flights_search', args: { from: 'LIS', to: 'VIE' } } }
      : { text: 'Three flights found.' }
  }
  if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
  return { text: 'I found three options for 12 December. Pick one in the app.' }
}

export const APP_TITLE = 'App from server travel'

export type AppMode = 'origin' | 'opaque'

/** Every request for the sandbox page (`/sandbox/v1/<policy>`, on either loopback name). */
export const SANDBOX_PAGES = /^http:\/\/(?:localhost|127\.0\.0\.1):\d+\/sandbox\/v1\//

/** The sandbox page unreachable: an app's frame falls back to the opaque sandbox. */
export const blockSandbox = (page: Page) => page.route(SANDBOX_PAGES, (route) => route.abort())

/** The outer frame (ours: the shell) of the app. */
export const outerOf = (page: Page) => page.locator(`iframe[title="${APP_TITLE}"]`)

/** The app's own document, inside the frames of its mode. */
export const appOf = (page: Page, mode: AppMode = 'origin'): FrameLocator => {
  const shell = page.frameLocator(`iframe[title="${APP_TITLE}"]`)
  return mode === 'origin'
    ? shell.frameLocator('#proxy').frameLocator('#app')
    : shell.frameLocator('#app')
}

export const status = (app: FrameLocator) => app.locator('#status')

/** The origin the demo's sandbox page has in these tests: the page's port under `localhost`. */
export const sandboxOrigin = (page: Page): string => `http://localhost:${new URL(page.url()).port}`

/** The composer's consent menu, in its order (`AgentComposer`'s `MODES`). */
const CONSENT_ORDER = ['autopilot', 'ask-writes', 'ask-all', 'read-only'] as const
export type Consent = (typeof CONSENT_ORDER)[number]

/**
 * Choose the agent's consent mode in the composer's menu. The demo starts on Auto (autopilot),
 * which now asks nothing for an app's calls either: a test of an app's consent card picks Ask.
 */
export const setConsent = async (page: Page, consent: Consent) => {
  const chip = page.locator('.awr-mode').first()
  await chip.click()
  await page
    .locator('.awr-menu__item[role="menuitemradio"]')
    .nth(CONSENT_ORDER.indexOf(consent))
    .click()
  await expect(page.locator(`.awr-mode--${consent}`).first()).toBeVisible()
}

/** Key, the MCP server connected as "travel", a question, the answer with its app. */
export const openWithApp = async (
  page: Page,
  mcp: ILocalMcpServer,
  {
    mode = 'origin',
    reply = script,
    consent = 'ask-writes',
  }: { mode?: AppMode; reply?: (c: GeminiCall) => GeminiReply; consent?: Consent } = {},
) => {
  if (mode === 'opaque') await blockSandbox(page)
  const calls = await mockGemini(page, reply)
  await page.goto('/')
  await page.getByPlaceholder('AIza…').fill('AIza-test-key')
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('tab', { name: 'MCP servers' }).click()
  await page.getByPlaceholder('https://your-server.example/mcp').fill(mcp.url)
  await page.getByLabel('Name (tool prefix)').fill('travel')
  await page.getByRole('button', { name: 'Add server' }).click()
  await expect(page.locator('.mcp__server-status')).toContainText('Connected')
  // The panel names the server's app; the app-only tool is not the agent's.
  await expect(page.locator('.mcp__app')).toHaveText([
    'ui://travel/results.html',
    'ui://travel/bad.html',
  ])
  await expect(page.locator('.mcp__tool code')).not.toContainText(['travel__flights_refresh'])
  await setConsent(page, consent)
  await page
    .getByRole('textbox', { name: 'Message' })
    .fill('Find me a flight from Lisbon to Vienna')
  await page.getByRole('button', { name: 'Send' }).click()
  const answer = page.locator('.awr-msg--assistant').last()
  await expect(answer.locator('.awr-msg__bubble')).toContainText('I found three options', {
    timeout: 45_000,
  })
  const frame = answer.locator('.awr-frame--app')
  await expect(frame.locator('.awr-frame__title')).toHaveText('App from server “travel”')
  // Where it runs: on its own origin once the sandbox page answered, or the opaque fallback.
  await expect(frame).toHaveAttribute('data-sandbox', mode, { timeout: 15_000 })
  const app = appOf(page, mode)
  // The app received the call's input and result and rendered them.
  await expect(app.locator('body')).toHaveAttribute('data-result', 'yes', { timeout: 15_000 })
  await expect(app.locator('.f')).toHaveCount(3)
  // The app reports its height once it has drawn the result, and the frame (and the transcript
  // around it) moves: a click in that moment can land on whatever moved under it.
  await settled(page)
  return { calls, answer, frame, app }
}

/**
 * Wait for the app's frame to keep still. Whenever the app's content grows it reports its height,
 * the frame grows and the transcript scrolls: a click in that moment lands where the button was.
 */
export const settled = async (page: Page) => {
  const outer = outerOf(page)
  let last = ''
  await expect
    .poll(
      async () => {
        const box = await outer.boundingBox()
        const now = box ? `${Math.round(box.y)}:${Math.round(box.height)}` : ''
        const still = now !== '' && now === last
        last = now
        return still
      },
      { intervals: [150], timeout: 10_000 },
    )
    .toBe(true)
}

/** Run the app's probes and read their verdicts. */
export const runProbes = async (app: FrameLocator) => {
  await app.getByRole('button', { name: 'Run probes' }).click()
  await expect(app.locator('body')).toHaveAttribute('data-probes', 'done', { timeout: 15_000 })
  return async (name: string) => (await app.locator(`[data-probe="${name}"]`).textContent())?.trim()
}

/**
 * The canvas around an app's content: the colours at the left and right edges of its frame (the
 * test app's body padding: nothing of the app is drawn there), read off a screenshot. With the
 * host's dark surface behind a transparent app, these are that surface; with an opaque canvas,
 * the canvas.
 */
export const canvasOf = async (page: Page): Promise<{ edges: Rgb[]; surface: Rgb }> => {
  const outer = outerOf(page)
  // Only where the frame is SEEN: a tall app runs under the chat's header and composer.
  await outer.scrollIntoViewIfNeeded()
  const box = await outer.boundingBox()
  const body = page.locator('.awr-chat__body')
  const view = (await body.count()) > 0 ? await body.first().boundingBox() : null
  if (!box) throw new Error('the frame is not drawn')
  // Below the host's head too: it sticks over the top of a tall frame as it scrolls by.
  const head = await outer.evaluate(
    (el) =>
      el.closest('.awr-frame')?.querySelector('.awr-frame__head')?.getBoundingClientRect().bottom ??
      0,
  )
  const top = Math.max(box.y, view ? view.y : box.y, head)
  const bottom = view ? Math.min(box.y + box.height, view.y + view.height) : box.y + box.height
  expect(bottom - top).toBeGreaterThan(40)
  const y = top - box.y + Math.min(40, (bottom - top) / 2)
  const edges = await pixelsOf(page, outer, [
    [3, y],
    [-3, y],
  ])
  const surface = rgbOf(await outer.evaluate((el) => getComputedStyle(el).backgroundColor))
  return { edges, surface }
}

/** The app is on the host's own dark surface (the frame element's), not on white. */
export const expectHostDark = async (page: Page) => {
  const { edges, surface } = await canvasOf(page)
  expect(lightness(surface)).toBeLessThan(60)
  for (const edge of edges) {
    expect(lightness(edge)).toBeLessThan(60)
    expect(distance(edge, surface)).toBeLessThanOrEqual(3)
  }
}

/** The app is on a light canvas (a light host, or an app that declares no scheme). */
export const expectLightCanvas = async (page: Page) => {
  const { edges } = await canvasOf(page)
  for (const edge of edges) expect(lightness(edge)).toBeGreaterThan(230)
}

/**
 * The guard of a prompt drawn where the app is: its box does not meet the frame's, it is on the
 * screen, and a pointer anywhere on it lands on the host's prompt - never on the app's frame.
 */
export const expectOutsideFrame = async (page: Page, prompt: Locator, frame: Locator) => {
  const p = (await prompt.boundingBox())!
  const f = (await frame.boundingBox())!
  expect(p.height).toBeGreaterThan(20)
  const meets =
    p.x < f.x + f.width && f.x < p.x + p.width && p.y < f.y + f.height && f.y < p.y + p.height
  expect(meets, `the prompt ${JSON.stringify(p)} meets the frame ${JSON.stringify(f)}`).toBe(false)
  const view = page.viewportSize()!
  expect(p.y).toBeGreaterThanOrEqual(0)
  expect(p.y + Math.min(p.height, 40)).toBeLessThanOrEqual(view.height)
  const points = [
    [p.x + p.width / 2, p.y + Math.min(p.height, view.height - p.y) / 2],
    [p.x + 4, p.y + 4],
    [p.x + p.width - 4, p.y + 4],
  ]
  for (const [x, y] of points) {
    const hit = await page.evaluate(
      ([x, y]) => {
        const el = document.elementFromPoint(x, y)
        return {
          prompt: Boolean(el?.closest('[data-testid="app-prompts"]')),
          frame: el instanceof HTMLIFrameElement,
        }
      },
      [x, y] as const,
    )
    expect(hit, `at ${x},${y}`).toEqual({ prompt: true, frame: false })
  }
}

/**
 * Say yes to an app's request the way a person does: the button in view first, then a click once
 * it takes one. Every "yes" to an app is armed (`ArmedButton`: 500 ms on screen and still before
 * a press counts, `aria-disabled` until then) - Playwright's click waits for an enabled button,
 * but checks that before it scrolls, so an armed button below the fold is brought into view here.
 */
export const yes = async (button: Locator) => {
  await button.scrollIntoViewIfNeeded()
  await expect(button).toBeEnabled()
  await button.click()
}
