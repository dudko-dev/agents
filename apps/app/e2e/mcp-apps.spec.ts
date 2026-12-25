import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { mcpAppSandboxResponse } from '@dudko.dev/agent-web-react/mcp-app-sandbox'
import { APP_SANDBOX_ORIGIN } from '../src/mcp/app-sandbox.ts'
import { startLocalMcpServer, type LocalMcpServer } from './servers.ts'
import { distance, lightness, pixelsOf, rgbOf } from './png.ts'
import { connectGoogle, mockGemini, plan, sidewaysScroll, type GeminiCall } from './providers.ts'
import { expect, test } from './test.ts'

/**
 * MCP Apps, end to end: the built app, the core's connector and a REAL server on loopback
 * (`@dudko.dev/test-servers`, its "travel" app: a list of flights that asks to book one), the
 * React package's frame - and the sandbox page at its PRODUCTION address
 * (`https://agent-demo-apps.dudko.workers.dev`, `src/mcp/app-sandbox.ts`), answered here by the
 * very handler that Worker runs (the React package's `./mcp-app-sandbox`, with this page's origin
 * allowed to frame it). So the frame is the one shipped: on another origin, through the one source
 * the CSP's `frame-src` allows - which `test:e2e:site` proves under the site's headers (a
 * violation fails the test). Only the model is scripted.
 *
 * `MCP_RENDERS=<dir>` writes the renders (dark, twice the pixels) at 390, 1280 and 320 px.
 */
const RENDERS = process.env.MCP_RENDERS
test.use({ deviceScaleFactor: RENDERS ? 2 : 1, colorScheme: 'dark' })

const render = async (
  page: Page,
  name: string,
  top?: Locator,
  block: 'start' | 'end' = 'start',
) => {
  for (const width of [390, 1280, 320]) {
    await page.setViewportSize({ width, height: width === 1280 ? 900 : 844 })
    if (top) {
      // The app's frame reports its new height after a resize: scroll once it keeps still.
      if (await page.locator(`iframe[title="${APP_TITLE}"]`).count()) await settled(page)
      await top.evaluate((el, at) => el.scrollIntoView({ block: at }), block)
      await expect(top).toBeInViewport()
    }
    expect(await sidewaysScroll(page), `${name} at ${width}`).toBe(0)
    if (!RENDERS) continue
    mkdirSync(RENDERS, { recursive: true })
    await page.screenshot({ path: join(RENDERS, `${name}-${width}.png`) })
  }
  await page.setViewportSize({ width: 1280, height: 900 })
}

let server: LocalMcpServer | undefined
test.afterEach(async () => {
  await server?.close().catch(() => {})
  server = undefined
})

/** The sandbox page, as its Worker answers it; what was asked of it. */
const serveSandbox = async (page: Page, baseURL: string) => {
  const asked: string[] = []
  await page.route(`${APP_SANDBOX_ORIGIN}/**`, async (route) => {
    const req = route.request()
    asked.push(new URL(req.url()).pathname)
    const res = mcpAppSandboxResponse(new Request(req.url(), { method: req.method() }), {
      path: '/sandbox/v1',
      hosts: new URL(baseURL).origin,
    })
    await route.fulfill({
      status: res.status,
      headers: Object.fromEntries(res.headers),
      body: await res.text(),
    })
  })
  return asked
}

const APP_TITLE = 'App from the server travel'
const appOf = (page: Page) =>
  page.frameLocator(`iframe[title="${APP_TITLE}"]`).frameLocator('#proxy').frameLocator('#app')
const row = (page: Page, name: string) => page.locator(`[data-mcp="${name}"]`)

/**
 * Say yes to an app's request as a person does: in view, then a click once it takes one (an
 * app's "yes" is armed - 500 ms shown and still, `aria-disabled` until then - and Playwright
 * checks "enabled" before it scrolls).
 */
const yes = async (button: Locator) => {
  await button.scrollIntoViewIfNeeded()
  await expect(button).toBeEnabled()
  await button.click()
}

/** The frame keeps still (it grows as the app draws): what a click needs. */
const settled = async (page: Page) => {
  const outer = page.locator(`iframe[title="${APP_TITLE}"]`)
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

const script = (c: GeminiCall) => {
  if (c.stage === 'planner') return plan('Search flights Lisbon to Vienna')
  if (c.stage === 'executor')
    return c.functionResponses.length === 0
      ? { call: { name: 'travel__flights_search', args: { from: 'LIS', to: 'VIE' } } }
      : { text: 'Three flights found.' }
  if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
  return { text: 'I found three options. Pick one in the app.' }
}

const ask = async (page: Page) => {
  await page
    .getByRole('textbox', { name: 'Message' })
    .fill('Find me a flight from Lisbon to Vienna')
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page.locator('.awr-msg--assistant .awr-msg__bubble').last()).toContainText(
    'I found three options',
    { timeout: 45_000 },
  )
}

/** Onboard with Google, add the server as "travel" (apps on when asked), back to the chat. */
const open = async (page: Page, url: string, apps: boolean) => {
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'MCP servers' }).click()
  await page.getByRole('button', { name: 'Add a server' }).click()
  const form = page.getByTestId('mcp-form')
  await form.getByLabel('Address').fill(url)
  await form.getByLabel('Name (optional)').fill('travel')
  await form.getByRole('button', { name: 'Connect' }).click()
  await expect(row(page, 'travel').getByRole('status')).toHaveText('Connected')
  const switchRow = row(page, 'travel').locator('[data-mcp-apps]')
  await expect(switchRow).toHaveAttribute('data-mcp-apps', 'off')
  if (apps) {
    await row(page, 'travel').getByRole('switch', { name: 'Apps of the server travel' }).check()
    await expect(switchRow).toHaveAttribute('data-mcp-apps', 'on')
    await expect(row(page, 'travel').getByRole('status')).toHaveText('Connected')
    await render(page, 'mcp-apps-setting', row(page, 'travel'))
  }
  await page.getByRole('button', { name: 'Back to the chat' }).click()
}

test("a tool's app: drawn in the chat on the sandbox page's origin, under the site's policy; what it asks to run waits for the person", async ({
  page,
  baseURL,
}) => {
  const asked = await serveSandbox(page, baseURL!)
  server = await startLocalMcpServer({ cors: '*', appTools: true })
  await mockGemini(page, script)
  await open(page, server.url, true)
  // The extension declared to this server, now that its apps are on.
  expect(JSON.stringify(server.initializeCapabilities.at(-1))).toContain(
    'io.modelcontextprotocol/ui',
  )
  await ask(page)

  const frame = page.locator('.awr-msg--assistant').last().locator('.awr-frame--app')
  await expect(frame.locator('.awr-frame__title')).toHaveText('App from the server “travel”')
  // On the sandbox page's origin - not the opaque fallback, not this page's origin.
  await expect(frame).toHaveAttribute('data-sandbox', 'origin', { timeout: 15_000 })
  await expect(frame.locator('.awr-frame__badges')).toHaveText('sandboxed on its own origin')
  const proxy = page.frameLocator(`iframe[title="${APP_TITLE}"]`).locator('#proxy')
  expect((await proxy.getAttribute('src'))?.startsWith(`${APP_SANDBOX_ORIGIN}/sandbox/v1/`)).toBe(
    true,
  )
  expect(asked.length).toBeGreaterThan(0)
  expect(asked.every((p) => p.startsWith('/sandbox/v1/'))).toBe(true)
  // The app got the call's input and result, and drew them.
  const app = appOf(page)
  await expect(app.locator('body')).toHaveAttribute('data-result', 'yes', { timeout: 15_000 })
  await expect(app.locator('.f')).toHaveCount(3)
  await settled(page)
  await render(page, 'mcp-app-frame', frame)

  // Its own origin: what it keeps is its own, never this page's.
  await page.evaluate(() => localStorage.setItem('app-host-probe', 'host'))
  expect(
    await app
      .locator('body')
      .evaluate(() => [window.origin, localStorage.getItem('app-host-probe')]),
  ).toEqual([APP_SANDBOX_ORIGIN, null])

  // Booking writes on the server: the agent's gate asks first, named as the app's.
  await app.locator('.f').first().getByRole('button', { name: 'Select' }).click()
  await expect(app.getByRole('button', { name: 'Book this flight' })).toBeVisible()
  await settled(page)
  await app.getByRole('button', { name: 'Book this flight' }).click()
  const card = page.locator('.awr-approval--app')
  await expect(card).toContainText('The app “travel” wants to run')
  await expect(card).toContainText('Asked by the app, not by the assistant.')
  expect(server.calls.filter((c) => c.name === 'flights.book')).toHaveLength(0)
  await render(page, 'mcp-app-consent', card, 'end')
  await card.getByRole('button', { name: 'Deny' }).click()
  await expect(app.locator('#status')).toContainText('refused')
  expect(server.calls.filter((c) => c.name === 'flights.book')).toHaveLength(0)
  // The refusal is drawn and the frame grows: click once it keeps still.
  await settled(page)
  await app.getByRole('button', { name: 'Book this flight' }).click()
  await yes(page.locator('.awr-approval--app').getByRole('button', { name: 'Allow once' }))
  await expect(app.locator('#status')).toHaveText('ok: booked:SL 418')
  expect(server.calls.filter((c) => c.name === 'flights.book')).toHaveLength(1)
})

test('after a reload, a server that answers late: its app says so, then is drawn by itself', async ({
  page,
  baseURL,
}) => {
  await serveSandbox(page, baseURL!)
  server = await startLocalMcpServer({ cors: '*', appTools: true })
  await mockGemini(page, script)
  await open(page, server.url, true)
  await ask(page)
  await expect(appOf(page).locator('.f')).toHaveCount(3, { timeout: 15_000 })

  // The chat is back before the server answers.
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route(`${new URL(server.url).origin}/**`, async (route) => {
    await held
    await route.continue()
  })
  await page.reload()
  const frame = page.locator('.awr-msg--assistant').last().locator('.awr-frame--app')
  await expect(frame).toContainText('is not connected')
  release()
  // Nothing pressed, no other chat opened.
  await expect(appOf(page).locator('.f')).toHaveCount(3, { timeout: 20_000 })
  await expect(frame).not.toContainText('is not connected')
})

/** Settings → MCP servers → the server's tools, open. */
const toolsOf = async (page: Page) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'MCP servers' }).click()
  const travel = row(page, 'travel')
  if (!(await travel.locator('details.tools').evaluate((d) => (d as HTMLDetailsElement).open)))
    await travel.locator('details.tools > summary').click()
  return (name: string) => travel.locator(`[data-tool-name="${name}"]`)
}

test('per tool, for an app, under Auto: "Block" refuses its call before the server sees it; "Always ask" asks even for a read, with no "Always allow" on the card', async ({
  page,
  baseURL,
}) => {
  await serveSandbox(page, baseURL!)
  server = await startLocalMcpServer({ cors: '*', appTools: true })
  await mockGemini(page, script)
  await open(page, server.url, true)
  // Auto: nothing is asked - an app's calls included - but for the person's own rules.
  await page.locator('.awr-mode').first().click()
  await page.getByRole('menuitemradio', { name: /^Auto Never ask/ }).click()
  await expect(page.locator('.awr-mode--autopilot').first()).toBeVisible()
  // Settings → MCP servers: the app-only read asks, the booking (model and app) is blocked.
  const tool = await toolsOf(page)
  await expect(row(page, 'travel')).toContainText('now: Auto')
  await expect(tool('flights.refresh')).toHaveAttribute('data-app', 'runs')
  await expect(tool('flights.book')).toHaveAttribute('data-app', 'runs')
  await tool('flights.refresh').getByLabel('Permission for flights.refresh').selectOption('ask')
  await expect(tool('flights.refresh')).toHaveAttribute('data-app', 'asks')
  await tool('flights.book').getByLabel('Permission for flights.book').selectOption('deny')
  await expect(tool('flights.book')).toHaveAttribute('data-app', 'blocked')
  await expect(tool('flights.book')).toHaveAttribute('data-model', 'blocked')
  // The whole card: every tool (app-only, with an interface), each one's permission, Refresh.
  for (const width of [390, 320, 1280]) {
    await page.setViewportSize({ width, height: width === 1280 ? 900 : 844 })
    expect(await sidewaysScroll(page), `the card at ${width}`).toBe(0)
    if (!RENDERS) continue
    mkdirSync(RENDERS, { recursive: true })
    // The whole card, taller than the screen: the sticky header is put in the flow for it.
    await row(page, 'travel').screenshot({
      path: join(RENDERS, `mcp-card-auto-deny-${width}.png`),
      style: '.screenhead { position: static !important; }',
    })
  }
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  await ask(page)
  const app = appOf(page)
  await expect(app.locator('body')).toHaveAttribute('data-result', 'yes', { timeout: 15_000 })
  await settled(page)

  // Blocked: the app's call is refused here - no card, nothing reaches the server.
  await app.locator('.f').first().getByRole('button', { name: 'Select' }).click()
  await settled(page)
  await app.getByRole('button', { name: 'Book this flight' }).click()
  await expect(app.locator('#status')).toContainText('refused')
  await expect(page.locator('.awr-approval--app')).toHaveCount(0)
  expect(server.calls.filter((c) => c.name === 'flights.book')).toHaveLength(0)

  // "Always ask" on a read-only tool: asked under Auto, and the card offers no "Always allow" -
  // a remembered grant would undo the person's rule.
  await settled(page)
  await app.getByRole('button', { name: 'Refresh' }).click()
  const card = page.locator('.awr-approval--app')
  await expect(card).toContainText('The app “travel” wants to run')
  await expect(card.getByRole('button', { name: 'Always allow' })).toHaveCount(0)
  expect(server.calls.filter((c) => c.name === 'flights.refresh')).toHaveLength(0)
  await render(page, 'mcp-app-ask-rule', card, 'end')
  await yes(card.getByRole('button', { name: 'Allow once' }))
  await expect(app.locator('#status')).toContainText('ok:')
  expect(server.calls.filter((c) => c.name === 'flights.refresh')).toHaveLength(1)
})

test('an app\'s "Always allow", then "Always ask" for that tool in Settings: the app is asked again', async ({
  page,
  baseURL,
}) => {
  await serveSandbox(page, baseURL!)
  server = await startLocalMcpServer({ cors: '*', appTools: true })
  await mockGemini(page, script)
  await open(page, server.url, true)
  await ask(page)
  const app = appOf(page)
  await expect(app.locator('.f')).toHaveCount(3, { timeout: 15_000 })
  await settled(page)
  const ran = () => server!.calls.filter((c) => c.name === 'flights.hold').length
  const card = page.locator('.awr-approval--app')
  // Ask (the default): a write asks, and the person allows it for good.
  await app.getByRole('button', { name: 'Hold a seat' }).click()
  await expect(card.locator('code')).toHaveText('flights.hold')
  await yes(card.getByRole('button', { name: 'Always allow' }))
  await expect(app.locator('#status')).toHaveText('ok: held:SL 418')
  await settled(page)
  await app.getByRole('button', { name: 'Hold a seat' }).click()
  await expect.poll(ran).toBe(2)
  await expect(card).toHaveCount(0)
  // Then "Always ask" for it: the grant answered the mode's question, not this one - forgotten.
  const tool = await toolsOf(page)
  await tool('flights.hold').getByLabel('Permission for flights.hold').selectOption('ask')
  await expect(tool('flights.hold')).toHaveAttribute('data-app', 'asks')
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  await expect(app.locator('.f')).toHaveCount(3, { timeout: 15_000 })
  await settled(page)
  await app.getByRole('button', { name: 'Hold a seat' }).click()
  await expect(card.locator('code')).toHaveText('flights.hold')
  await expect(card.getByRole('button', { name: 'Always allow' })).toHaveCount(0)
  expect(ran()).toBe(2)
  await yes(card.getByRole('button', { name: 'Allow once' }))
  await expect(app.locator('#status')).toHaveText('ok: held:SL 418')
  expect(ran()).toBe(3)
})

test("a dark app with a transparent body, through the production sandbox address: on the app's dark surface, not on white", async ({
  page,
  baseURL,
}) => {
  await serveSandbox(page, baseURL!)
  // A real app's look: dark by default (`color-scheme: dark`), a transparent body, `data-theme`
  // from the host. Every layer between the app's page and it declares the frame's scheme - the
  // frame element, the shell, the sandbox page (`?scheme=dark`) and its frame - so the browser
  // paints no opaque canvas: it sits on the chat's colour.
  server = await startLocalMcpServer({ cors: '*', appTools: { look: 'themed' } })
  await mockGemini(page, script)
  await open(page, server.url, true)
  await ask(page)
  const frame = page.locator('.awr-msg--assistant').last().locator('.awr-frame--app')
  await expect(frame).toHaveAttribute('data-sandbox', 'origin', { timeout: 15_000 })
  const outer = page.locator(`iframe[title="${APP_TITLE}"]`)
  await expect(outer).toHaveAttribute('data-color-scheme', 'dark')
  const app = appOf(page)
  await expect(app.locator('body')).toHaveAttribute('data-result', 'yes', { timeout: 15_000 })
  await expect(app.locator('html')).toHaveAttribute('data-theme', 'dark')
  await settled(page)
  await render(page, 'mcp-app-dark', frame)
  await page.setViewportSize({ width: 1280, height: 900 })
  await settled(page)
  // Read off a screenshot, where the frame is seen (a tall app runs under the composer).
  await outer.scrollIntoViewIfNeeded()
  const box = await outer.boundingBox()
  const view = await page.locator('.awr-chat__body').boundingBox()
  expect(box && view).toBeTruthy()
  const top = Math.max(box!.y, view!.y)
  const bottom = Math.min(box!.y + box!.height, view!.y + view!.height)
  expect(bottom - top).toBeGreaterThan(40)
  const y = top - box!.y + Math.min(40, (bottom - top) / 2)
  const surface = rgbOf(await outer.evaluate((el) => getComputedStyle(el).backgroundColor))
  expect(lightness(surface)).toBeLessThan(60)
  for (const edge of await pixelsOf(page, outer, [
    [3, y],
    [-3, y],
  ])) {
    expect(lightness(edge)).toBeLessThan(60)
    expect(distance(edge, surface)).toBeLessThanOrEqual(3)
  }
  // The sandbox page was told the scheme by its URL's query.
  const proxy = page.frameLocator(`iframe[title="${APP_TITLE}"]`).locator('#proxy')
  expect(await proxy.getAttribute('src')).toMatch(/\?scheme=dark$/)
})

test('apps off (the default): nothing declared to the server, no frame in the chat, the sandbox page never asked', async ({
  page,
  baseURL,
}) => {
  const asked = await serveSandbox(page, baseURL!)
  server = await startLocalMcpServer({ cors: '*', appTools: true })
  await mockGemini(page, script)
  await open(page, server.url, false)
  expect(JSON.stringify(server.initializeCapabilities)).not.toContain('io.modelcontextprotocol/ui')
  await ask(page)
  await expect(page.locator('.awr-frame--app')).toHaveCount(0)
  expect(asked).toEqual([])
})

test('an app\'s writes under each mode: Ask asks for both (and "Always allow" outlives the agent the app rebuilds), Auto asks for neither', async ({
  page,
  baseURL,
}) => {
  await serveSandbox(page, baseURL!)
  server = await startLocalMcpServer({ cors: '*', appTools: true })
  await mockGemini(page, script)
  await open(page, server.url, true)
  await ask(page)
  const app = appOf(page)
  await expect(app.locator('.f')).toHaveCount(3, { timeout: 15_000 })
  await settled(page)
  const ran = (name: string) => server!.calls.filter((c) => c.name === name).length
  const card = page.locator('.awr-approval--app')
  // Ask (the app's default): the write that is not destructive and the destructive one both ask.
  await app.getByRole('button', { name: 'Hold a seat' }).click()
  await expect(card.locator('code')).toHaveText('flights.hold')
  await yes(card.getByRole('button', { name: 'Always allow' }))
  await expect(app.locator('#status')).toHaveText('ok: held:SL 418')
  await settled(page)
  await app.getByRole('button', { name: 'Cancel booking' }).click()
  await expect(card.locator('code')).toHaveText('flights.cancel')
  await card.getByRole('button', { name: 'Deny' }).click()
  await expect(app.locator('#status')).toContainText('refused')
  expect([ran('flights.hold'), ran('flights.cancel')]).toEqual([1, 0])
  // To Settings and back: the chat (and its agent) is built again - "Always allow" is the page's.
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  await expect(app.locator('.f')).toHaveCount(3, { timeout: 15_000 })
  await settled(page)
  await app.getByRole('button', { name: 'Hold a seat' }).click()
  await expect(app.locator('#status')).toHaveText('ok: held:SL 418')
  await expect(card).toHaveCount(0)
  expect(ran('flights.hold')).toBe(2)

  // Auto: the menu says nothing is asked - and nothing is, the destructive tool included.
  await page.locator('.awr-mode').first().click()
  const auto = page.locator('.awr-menu__item[role="menuitemradio"]').first()
  await expect(auto).toContainText('Never ask: every tool runs, the assistant’s and an app’s')
  await render(page, 'mcp-app-auto-menu', page.locator('.awr-menu--pop'))
  await auto.click()
  await expect(page.locator('.awr-mode--autopilot').first()).toBeVisible()
  await settled(page)
  await app.getByRole('button', { name: 'Cancel booking' }).click()
  await expect(app.locator('#status')).toHaveText('ok: cancelled:TB-1')
  await expect(card).toHaveCount(0)
  expect(ran('flights.cancel')).toBe(1)
})
