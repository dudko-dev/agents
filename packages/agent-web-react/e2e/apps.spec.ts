import { expect } from '@playwright/test'
// Runs in the light DOM and in a shadow root (the `shadow` project): `./test.ts`.
import { test } from './test.ts'
import {
  startLocalMcpServer,
  TRAVEL_CHECKOUT_URL,
  TRAVEL_MESSAGE,
  type ILocalMcpServer,
} from '@dudko.dev/test-servers'
import { plan, type GeminiCall, type GeminiReply } from './gemini.ts'
import {
  APP_TITLE,
  appOf,
  counted,
  expectHostDark,
  expectLightCanvas,
  expectOutsideFrame,
  openWithApp as open,
  outerOf,
  runProbes,
  setConsent,
  script,
  settled,
  status,
  type AppMode,
  yes,
  type Consent,
  type ICounted,
} from './apps-shared.ts'

/**
 * MCP Apps in a real browser: the demo's real agent and chat, a REAL MCP server on loopback whose
 * tool declares an app (`@dudko.dev/test-servers`, `appTools`), and only Gemini's answers
 * scripted. The app is the test server's "travel" app: it renders the result, asks for a tool
 * call, a link, a message and a size, and tries what a hostile app would. Two counted endpoints
 * stand for the network: one origin the app's resource DECLARES (`connectDomains`), one it does
 * not. Every guard of the frame and the bridge is checked here as the browser enforces it; the
 * same guards are unit-tested in `tests/apps.test.ts`.
 *
 * The demo runs apps on an origin of their own (its sandbox page, `appSandbox`): the flows below
 * go through that page. The frame and the hostile app are checked here in the OPAQUE frame - the
 * library's default, which is also what an app gets when the sandbox page does not answer (its
 * requests are aborted for those tests). The sandbox origin's own guards: `apps-sandbox.spec.ts`.
 */

let mcp: ILocalMcpServer
let declared: ICounted
let undeclared: ICounted

test.beforeEach(async () => {
  declared = await counted()
  undeclared = await counted()
  mcp = await startLocalMcpServer({
    cors: '*',
    appTools: {
      connectDomains: [declared.url],
      declaredUrl: `${declared.url}/declared`,
      undeclaredUrl: `${undeclared.url}/undeclared`,
    },
  })
})

test.afterEach(async () => {
  await mcp.close()
  await declared.close()
  await undeclared.close()
})

const openWithApp = (
  page: Parameters<typeof open>[0],
  reply?: (c: GeminiCall) => GeminiReply,
  mode: AppMode = 'origin',
  consent: Consent = 'ask-writes',
) => open(page, mcp, { mode, consent, ...(reply ? { reply } : {}) })

/** The cap of an inline app (`appHeightCap`) for the chat body as it is now. */
const capOf = (page: Parameters<typeof open>[0]) =>
  page
    .locator('.awr-chat__body')
    .evaluate((el) => Math.min(6000, Math.max(800, Math.floor((el.clientHeight * 3) / 100) * 100)))

/** What the app's own document scrolls (its "Measure" button): [scrollHeight, innerHeight]. */
const measure = async (app: ReturnType<typeof appOf>): Promise<[number, number]> => {
  await app.getByRole('button', { name: 'Measure' }).click()
  await expect(status(app)).toHaveText(/^scroll: \d+\/\d+$/)
  const [a, b] = ((await status(app).textContent()) ?? '').replace('scroll: ', '').split('/')
  return [Number(a), Number(b)]
}

const sideways = (page: Parameters<typeof open>[0]) =>
  page.evaluate(() =>
    Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
  )

test('an app renders inside the host’s frame, under the answer, with the host’s chrome outside it (the opaque frame)', async ({
  page,
}) => {
  const { answer, frame, app } = await openWithApp(page, undefined, 'opaque')
  await expect(app.locator('body')).toHaveAttribute(
    'data-input',
    JSON.stringify({ from: 'LIS', to: 'VIE' }),
  )
  await expect(app.locator('body')).toHaveAttribute('data-host', '@dudko.dev/agent-web-react')
  // The tool row says it came with an app, and the summary counts it.
  await expect(answer.locator('.awr-tool__tag--app')).toHaveCount(1)
  await expect(answer.locator('.awr-activity__summary')).toContainText('1 app')
  // The frames: the outer one has scripts and nothing else; so has the app inside it.
  const outer = frame.locator('iframe')
  await expect(outer).toHaveAttribute('sandbox', 'allow-scripts')
  expect(await outer.getAttribute('allow')).toBeNull()
  const inner = page.frameLocator(`iframe[title="${APP_TITLE}"]`).locator('#app')
  await expect(inner).toHaveAttribute('sandbox', 'allow-scripts')
  // The label and the controls are in the page, outside the frame. The sandbox page did not
  // answer: "sandboxed", not "on its own origin", and the menu says why.
  await expect(frame.locator('.awr-frame__badges')).toHaveText('sandboxed')
  await expect(frame.getByRole('button', { name: 'App menu' })).toBeVisible()
  // Folded and shown again: one line, then the app from the start.
  await frame.getByRole('button', { name: 'App menu' }).click()
  await expect(frame.locator('.awr-frame__menunote').first()).toContainText(
    'Served by travel as ui://travel/results.html',
  )
  await expect(frame.locator('.awr-frame__menunote').last()).toHaveText(
    'Not on an origin of its own (the sandbox page did not answer): it runs in an opaque sandbox, with no storage of its own.',
  )
  await frame.getByRole('menuitem', { name: 'Hide app' }).click()
  const line = answer.locator('.awr-frame--line')
  await expect(line).toContainText('hidden')
  await expect(answer.locator(`iframe[title="${APP_TITLE}"]`)).toHaveCount(0)
  await line.getByRole('button', { name: 'Show' }).click()
  // The sandbox origin is not waited for again on this page: opaque at once.
  await expect(answer.locator('.awr-frame--app')).toHaveAttribute('data-sandbox', 'opaque')
  await expect(app.locator('.f')).toHaveCount(3)
})

test('a tool call the app asks for waits for consent labelled as the app’s: Allow runs it, Deny is an error for the app', async ({
  page,
}) => {
  const { app } = await openWithApp(page)
  // Under Ask (the helper picks it; the demo starts on Auto) the app's write waits for the user.
  await app.locator('.f').first().getByRole('button', { name: 'Select' }).click()
  // The fare appears and the frame grows: book once it keeps still.
  await expect(app.getByRole('button', { name: 'Book this flight' })).toBeVisible()
  await settled(page)
  await app.getByRole('button', { name: 'Book this flight' }).click()
  const card = page.locator('.awr-approval--app')
  await expect(card).toContainText('The app “travel” wants to run')
  await expect(card.locator('code')).toHaveText('flights.book')
  await expect(card).toContainText('Asked by the app, not by the agent')
  await expect(page.locator('.awr-frame--app .awr-frame__state')).toHaveText('waiting for you')
  expect(mcp.calls.filter((c) => c.name === 'flights.book')).toHaveLength(0)
  // The badge takes the focus to THIS app's card (by its frame) - the card, not a button.
  await page.locator('.awr-frame--app .awr-frame__state').click()
  const frameId = await page.locator('.awr-frame--app').first().getAttribute('data-app')
  expect(
    await page.evaluate(() => {
      const el = window.e2eDom.active() as HTMLElement | null
      return el?.matches('.awr-approval--app')
        ? (el.dataset.app ?? '')
        : `not a card: ${el?.tagName}`
    }),
  ).toBe(frameId)
  await yes(card.getByRole('button', { name: 'Allow once' }))
  await expect(status(app)).toHaveText('ok: booked:SL 418')
  expect(mcp.calls.filter((c) => c.name === 'flights.book')).toEqual([
    {
      name: 'flights.book',
      args: { flight: 'SL 418', date: '2026-12-12', fare: 'flex', passengers: 1 },
    },
  ])

  await app.getByRole('button', { name: 'Book this flight' }).click()
  await page.locator('.awr-approval--app').getByRole('button', { name: 'Deny' }).click()
  await expect(status(app)).toHaveText('refused: Tool call denied by the user')
  expect(mcp.calls.filter((c) => c.name === 'flights.book')).toHaveLength(1)

  // Its server's read-only tool for apps runs without a prompt - and is listed under the frame.
  // The refusal is drawn and the frame resizes: click once it keeps still.
  await settled(page)
  await app.getByRole('button', { name: 'Refresh' }).click()
  await expect(status(app)).toContainText('ok: Three flights')
  await expect(page.locator('.awr-frame--app .awr-frame__foot')).toContainText(
    'The app ran flights.book · flights.book (refused) · flights.refresh',
  )
  // A tool only the model may call is refused before any consent, and never reaches the server.
  await app.getByRole('button', { name: 'Admin tool' }).click()
  await expect(status(app)).toHaveText('refused: This app may not call “flights.admin”')
  expect(mcp.calls.some((c) => c.name === 'flights.admin')).toBe(false)
})

test('a link opens only on the user’s click, with its host highlighted; Cancel is an error for the app', async ({
  page,
  context,
}) => {
  const popups: string[] = []
  context.on('page', (p) => popups.push(p.url()))
  await context.route('https://example-air.test/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>airline</title>' }),
  )
  const { app } = await openWithApp(page)
  await app.getByRole('button', { name: 'Airline site' }).click()
  const card = page.locator('.awr-approval--app')
  await expect(card).toContainText('The app “travel” wants to open a link. Open it?')
  await expect(card.locator('.awr-approval__url b')).toHaveText('example-air.test')
  await page.waitForTimeout(300)
  expect(popups).toEqual([])
  const opened = context.waitForEvent('page')
  await yes(card.getByRole('button', { name: 'Open' }))
  const popup = await opened
  await popup.waitForLoadState()
  expect(popup.url()).toBe(TRAVEL_CHECKOUT_URL)
  // No way back to the page that opened it.
  expect(await popup.evaluate(() => window.opener)).toBeNull()
  await expect(status(app)).toHaveText('link: opened')
  await popup.close()

  // The card went away and the transcript moved: click once the frame keeps still.
  await expect(card).toHaveCount(0)
  await settled(page)
  await app.getByRole('button', { name: 'Airline site' }).click()
  await page.locator('.awr-approval--app').getByRole('button', { name: 'Cancel' }).click()
  await expect(status(app)).toHaveText('link refused: Link opening denied by user')
  expect(popups).toHaveLength(1)
})

test('a message the app sends becomes a draft the user sends - or not; nothing reaches the model', async ({
  page,
}) => {
  const { calls, app } = await openWithApp(page)
  const before = calls.length
  await app.getByRole('button', { name: 'Ask the agent' }).click()
  const card = page.locator('.awr-approval--app')
  await expect(card).toContainText('The app “travel” wants to put a message in your message box')
  await expect(card.locator('.awr-approval__quote')).toHaveText(TRAVEL_MESSAGE)
  await yes(card.getByRole('button', { name: 'Put in the message box' }))
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveValue(TRAVEL_MESSAGE)
  await expect(status(app)).toHaveText('message: accepted')
  await page.waitForTimeout(300)
  expect(calls.length).toBe(before)
})

test('a height the app asks for is bounded by the host’s cap: a few screens of the chat, never less than 800', async ({
  page,
}) => {
  const { frame, app } = await openWithApp(page)
  const outer = frame.locator(`iframe[title="${APP_TITLE}"]`)
  const cap = await capOf(page)
  expect(cap).toBeGreaterThanOrEqual(800)
  // Content past the cap (the demo's chat column is short: three of its heights).
  while (((await outer.boundingBox())?.height ?? 0) < cap) {
    await app.getByRole('button', { name: 'Grow' }).click()
    await settled(page)
  }
  await expect.poll(async () => (await outer.boundingBox())?.height).toBe(cap)
  // An app that asks for more than it has is drawn at the cap too.
  await app.getByRole('button', { name: 'Taller' }).click()
  await page.waitForTimeout(300)
  expect((await outer.boundingBox())?.height).toBe(cap)
  // Over the cap: the app scrolls inside, and the host's chrome says so, with the panel.
  const note = frame.getByTestId('app-taller')
  await expect(note).toContainText('this app scrolls inside its frame')
  await expect(note.getByRole('button', { name: 'Open in panel' })).toBeVisible()
  // Full screen only for an app that declared it (this one says `inline` only).
  await expect(note.getByRole('button', { name: 'Full screen' })).toHaveCount(0)
})

test('one scroller on a phone: the frame is as tall as the app, a touch over it scrolls the chat, not the app', async ({
  page,
}) => {
  // A phone (412 x 915, a common Android size: under touch the demo's header takes a little more
  // of a 390 x 844 screen, and the cap there falls just under the grown app).
  await page.setViewportSize({ width: 412, height: 915 })
  // A phone from the start: touch on before the page draws anything. Turned on later, the page
  // switches to its coarse-pointer layout under the app (the demo's header grows), the chat gets
  // shorter, the cap drops under the app's height - and the app gets a scroller of its own.
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  const { frame, app } = await openWithApp(page)
  expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true)
  const outer = outerOf(page)
  const cap = await capOf(page)
  expect(cap).toBeGreaterThan(800)
  // Content that really grows past the old 800 px bound - and still under the cap.
  await app.getByRole('button', { name: 'Grow' }).click()
  await expect.poll(async () => (await outer.boundingBox())?.height ?? 0).toBeGreaterThan(900)
  await settled(page)
  const height = (await outer.boundingBox())!.height
  expect(height).toBeLessThanOrEqual(cap)
  await expect(frame.getByTestId('app-taller')).toHaveCount(0)
  // The app's document has nothing to scroll: the frame is its whole height.
  const [scrollHeight, innerHeight] = await measure(app)
  expect(scrollHeight).toBeLessThanOrEqual(innerHeight)
  expect(Math.abs(innerHeight - height)).toBeLessThanOrEqual(12)
  // While the tall app scrolls by, the host's label stays in view: its head sticks to the top of
  // the transcript (an app cannot pass for the chat over a screen of its own).
  const chat = page.locator('.awr-chat__body')
  const top = (await outer.boundingBox())!.y
  const view0 = (await chat.boundingBox())!
  await chat.evaluate((el, dy) => (el.scrollTop += dy), Math.round(top - view0.y + 300))
  await settled(page)
  const shown = (await chat.boundingBox())!
  // The frame's top is well above the view (its head, unstuck, would be too).
  expect((await outer.boundingBox())!.y).toBeLessThan(shown.y - 100)
  // Flush with the transcript's visible top - not below its padding: no strip of the app shows
  // above the label (a sticky box stops at the padding; `--awr-chat-pad-top` takes it back).
  const head = (await frame.locator('.awr-frame__head').boundingBox())!
  expect(
    Math.abs(head.y - shown.y),
    `head at ${head.y}, the view's top at ${shown.y}`,
  ).toBeLessThanOrEqual(1)
  for (const [x, y] of [
    [head.x + 60, shown.y + 1],
    [head.x + head.width / 2, shown.y + 1],
    [head.x + head.width - 30, shown.y + 1],
    [head.x + 60, head.y + head.height / 2],
  ]) {
    expect(
      await page.evaluate(
        ([x, y]) => {
          const el = window.e2eDom.at(x, y)
          return el?.closest('.awr-frame__head') ? 'head' : (el?.tagName ?? '')
        },
        [x, y] as const,
      ),
      `at ${x},${y}`,
    ).toBe('head')
  }
  // A finger on the app: the chat moves, the app does not. The drag is CDP's touchStart /
  // touchMove / touchEnd: input the browser routes to the frame's own process, a gesture that
  // bubbles out of it (on a plain page a drag over a cross-site frame scrolls its scroller). A
  // touch-source `Input.synthesizeScrollGesture` scrolls nothing in this headless Chromium - not
  // the chat itself either - so it cannot say anything about the frame.
  const body = page.locator('.awr-chat__body')
  await body.evaluate((el) => (el.scrollTop = Math.round((el.scrollHeight - el.clientHeight) / 2)))
  await settled(page)
  // Where the finger goes: the middle of what is seen of the app, below the host's head - the
  // frame's element, under the point, before each drag.
  const onTheApp = async () => {
    const view = (await body.boundingBox())!
    const box = (await outer.boundingBox())!
    const head = (await frame.locator('.awr-frame__head').boundingBox())!
    const top = Math.max(box.y, view.y, head.y + head.height)
    const bottom = Math.min(box.y + box.height, view.y + view.height)
    expect(bottom - top, 'the app is seen enough to put a finger on it').toBeGreaterThan(160)
    const at = { x: Math.round(box.x + box.width / 2), y: Math.round((top + bottom) / 2) }
    expect(
      await page.evaluate(([x, y]) => window.e2eDom.at(x, y)?.tagName, [at.x, at.y] as const),
    ).toBe('IFRAME')
    return at
  }
  const appScroll = () =>
    app
      .locator('html')
      .evaluate(() => (document.scrollingElement ?? document.documentElement).scrollTop)
  expect(await appScroll()).toBe(0)
  // Right before the drag: the app has nothing of its own to scroll (were it taller than its
  // frame, the gesture would be the app's, and rightly so), and it counts the touches it gets.
  expect(
    await app.locator('html').evaluate(() => {
      const d = document.scrollingElement ?? document.documentElement
      const w = window as unknown as { touches: number }
      w.touches = 0
      window.addEventListener('touchstart', () => (w.touches += 1), {
        capture: true,
        passive: true,
      })
      return d.scrollHeight - d.clientHeight
    }),
  ).toBeLessThanOrEqual(0)
  const touches = () =>
    app.locator('html').evaluate(() => (window as unknown as { touches: number }).touches)
  const drag = async (dy: number) => {
    const { x, y } = await onTheApp()
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    for (let i = 1; i <= 10; i++) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x, y: y + (i * dy) / 10 }],
      })
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  const before = await body.evaluate((el) => el.scrollTop)
  await drag(-150)
  await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBeGreaterThan(before + 80)
  expect(await appScroll()).toBe(0)
  // The finger was on the app: the app got the touch, the chat took the scroll.
  expect(await touches()).toBe(1)
  await settled(page)
  const after = await body.evaluate((el) => el.scrollTop)
  await drag(150)
  await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBeLessThan(after - 80)
  expect(await appScroll()).toBe(0)
  expect(await touches()).toBe(2)
  expect(await sideways(page)).toBe(0)
})

test('guard the cap only grows: a page that gets shorter after the app is drawn leaves it whole - the same height, no scroller of its own', async ({
  page,
}) => {
  await page.setViewportSize({ width: 412, height: 915 })
  const { frame, app } = await openWithApp(page)
  const outer = outerOf(page)
  await app.getByRole('button', { name: 'Grow' }).click()
  await expect.poll(async () => (await outer.boundingBox())?.height ?? 0).toBeGreaterThan(900)
  await settled(page)
  const height = (await outer.boundingBox())!.height
  const range = () =>
    app.locator('html').evaluate(() => {
      const d = document.scrollingElement ?? document.documentElement
      return d.scrollHeight - d.clientHeight
    })
  expect(await range()).toBeLessThanOrEqual(0)
  // The page gets shorter - a keyboard, a rotation, a relayout: the cap of this moment would be
  // under the app.
  await page.setViewportSize({ width: 412, height: 600 })
  await expect.poll(() => capOf(page)).toBeLessThan(height)
  await page.waitForTimeout(500)
  await settled(page)
  expect(Math.abs((await outer.boundingBox())!.height - height)).toBeLessThanOrEqual(1)
  expect(await range()).toBeLessThanOrEqual(0)
  await expect(frame.getByTestId('app-taller')).toHaveCount(0)
})

test('Auto (autopilot) asks nothing for an app: its write and its destructive tool run; under Ask both are asked', async ({
  page,
}) => {
  const { app } = await openWithApp(page, undefined, 'origin', 'autopilot')
  const held = () =>
    mcp.calls.filter((c) => c.name === 'flights.hold' || c.name === 'flights.cancel')
  await app.getByRole('button', { name: 'Hold a seat' }).click()
  await expect(status(app)).toHaveText('ok: held:SL 418')
  await app.getByRole('button', { name: 'Cancel booking' }).click()
  await expect(status(app)).toHaveText('ok: cancelled:TB-1')
  await expect(page.locator('.awr-approval--app')).toHaveCount(0)
  expect(held().map((c) => c.name)).toEqual(['flights.hold', 'flights.cancel'])
  // What is not consent stays under Auto: a tool only the model may call is refused before it
  // reaches the server, and a link still waits for the person.
  await app.getByRole('button', { name: 'Admin tool' }).click()
  await expect(status(app)).toHaveText('refused: This app may not call “flights.admin”')
  expect(mcp.calls.some((c) => c.name === 'flights.admin')).toBe(false)
  await app.getByRole('button', { name: 'Airline site' }).click()
  const link = page.locator('.awr-approval--app')
  await expect(link.locator('.awr-approval__url b')).toHaveText('example-air.test')
  await link.getByRole('button', { name: 'Cancel' }).click()
  await expect(status(app)).toHaveText('link refused: Link opening denied by user')
  await settled(page)
  // The menu says what Auto means.
  await page.locator('.awr-mode').first().click()
  await expect(page.locator('.awr-menu__item').first()).toContainText(
    'Never ask: every tool runs - the assistant’s and an app’s. Per-tool rules still apply',
  )
  await page.keyboard.press('Escape')
  // Under Ask, both wait for the user.
  await setConsent(page, 'ask-writes')
  await settled(page)
  const card = page.locator('.awr-approval--app')
  await app.getByRole('button', { name: 'Hold a seat' }).click()
  await expect(card.locator('code')).toHaveText('flights.hold')
  await card.getByRole('button', { name: 'Deny' }).click()
  await expect(status(app)).toHaveText('refused: Tool call denied by the user')
  await settled(page)
  await app.getByRole('button', { name: 'Cancel booking' }).click()
  await expect(card.locator('code')).toHaveText('flights.cancel')
  await yes(card.getByRole('button', { name: 'Allow once' }))
  await expect(status(app)).toHaveText('ok: cancelled:TB-1')
  expect(held().map((c) => c.name)).toEqual(['flights.hold', 'flights.cancel', 'flights.cancel'])
})

const PLACES = {
  sheet: { name: 'the sheet on a phone', size: { width: 390, height: 844 } },
  'sheet-320': { name: 'the sheet at 320 px', size: { width: 320, height: 640 } },
  panel: { name: 'the panel on a wide screen', size: { width: 1280, height: 860 } },
} as const

for (const where of ['sheet', 'sheet-320', 'panel'] as const) {
  test(`guard prompts where the app is (${PLACES[where].name}): the consent is drawn in its chrome, above the frame, and answered there`, async ({
    page,
  }) => {
    await page.setViewportSize(PLACES[where].size)
    const { frame } = await openWithApp(page)
    // The head's control (on a small screen the app is taller than the cap, and the note under
    // it offers the panel too).
    await frame.locator('.awr-frame__head').getByRole('button', { name: 'Open in panel' }).click()
    const holder = page.locator(where === 'panel' ? '.awr-frame--panel' : '.awr-chat__appsheet')
    await expect(holder).toBeVisible()
    const app = appOf(page)
    await expect(app.locator('.f')).toHaveCount(3)
    await settled(page)
    await app.getByRole('button', { name: 'Hold a seat' }).click()
    const prompts = holder.getByTestId('app-prompts')
    await expect(prompts.locator('.awr-approval--app code')).toHaveText('flights.hold')
    await expect(holder.locator('.awr-frame__state')).toHaveText('waiting for you')
    // Not twice: the transcript does not show it while the app is away from it.
    await expect(page.locator('.awr-chat__body .awr-approval--app')).toHaveCount(0)
    // The focus moved to it; its box is outside the frame's, and a pointer there is the host's.
    await expect
      .poll(() =>
        page.evaluate(() =>
          Boolean(window.e2eDom.active()?.closest('[data-testid="app-prompts"]')),
        ),
      )
      .toBe(true)
    await expectOutsideFrame(page, prompts, outerOf(page))
    // The badge is a button that takes the focus back to the prompt.
    await page.evaluate(() => (window.e2eDom.active() as HTMLElement | null)?.blur())
    await holder.locator('.awr-frame__state').click()
    await expect
      .poll(() =>
        page.evaluate(() =>
          Boolean(window.e2eDom.active()?.closest('[data-testid="app-prompts"]')),
        ),
      )
      .toBe(true)
    // Answered there = answered.
    await yes(prompts.getByRole('button', { name: 'Allow once' }))
    await expect(status(app)).toHaveText('ok: held:SL 418')
    await expect(prompts).toHaveCount(0)
    expect(mcp.calls.filter((c) => c.name === 'flights.hold')).toHaveLength(1)
    // A link it asks for waits there too.
    await app.getByRole('button', { name: 'Airline site' }).click()
    await expect(holder.getByTestId('app-prompts').locator('.awr-approval__url b')).toHaveText(
      'example-air.test',
    )
    await expect(page.locator('.awr-chat__body .awr-approval--app')).toHaveCount(0)
    await holder.getByTestId('app-prompts').getByRole('button', { name: 'Cancel' }).click()
    await expect(status(app)).toHaveText('link refused: Link opening denied by user')
    if (where === 'sheet-320') {
      // The demo's own top tabs are wider than 320 px (not the app's): the sheet fits the width.
      const sheet = (await holder.boundingBox())!
      expect(sheet.x).toBeGreaterThanOrEqual(0)
      expect(sheet.x + sheet.width).toBeLessThanOrEqual(320)
    } else {
      expect(await sideways(page)).toBe(0)
    }
  })
}

/** The first "yes" of the app's prompt, found within a frame of its appearing (rAF polling). */
const promptAppears = (page: Parameters<typeof open>[0]) =>
  page.waitForFunction(
    () =>
      Boolean(
        (
          window.e2eDom.all('.awr-approval--app .awr-btn--primary')[0] ?? null
        )?.getBoundingClientRect().height,
      ),
    undefined,
    { polling: 'raf' },
  )

/** What the page saw of every Enter / Space keydown: where it went and whether that was armed. */
const watchKeys = (page: Parameters<typeof open>[0]) =>
  page.evaluate(() => {
    const seen: { on: string; disabled: string | null; repeat: boolean }[] = []
    ;(window as unknown as { __keys: typeof seen }).__keys = seen
    document.addEventListener(
      'keydown',
      (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return
        const el = window.e2eDom.active() as HTMLElement | null
        seen.push({
          on: el?.textContent?.trim() || el?.tagName || '',
          disabled: el?.getAttribute('aria-disabled') ?? null,
          repeat: e.repeat,
        })
      },
      true,
    )
  })

const keysSeen = (page: Parameters<typeof open>[0]) =>
  page.evaluate(
    () =>
      (window as unknown as { __keys: { on: string; disabled: string | null; repeat: boolean }[] })
        .__keys,
  )

for (const where of ['inline', 'panel'] as const) {
  test(`guard armed (${where}): an app asking on a timer while the person types in the message box - Space and Enter approve nothing, the focus stays theirs`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 860 })
    const { frame } = await openWithApp(page)
    if (where === 'panel') await frame.getByRole('button', { name: 'Open in panel' }).click()
    const app = appOf(page)
    await expect(app.locator('.f')).toHaveCount(3)
    await settled(page)
    const held = () => mcp.calls.filter((c) => c.name === 'flights.hold').length
    // The app will ask in 700 ms; the person is typing in the message box meanwhile.
    await app.getByRole('button', { name: 'Hold in a moment' }).click()
    const message = page.getByRole('textbox', { name: 'Message' })
    await message.click()
    const card = page.locator('.awr-approval--app')
    let presses = 0
    while ((await card.count()) === 0 || presses < 30) {
      await page.keyboard.press(presses % 2 ? 'Enter' : 'Space')
      presses += 1
      if (presses > 200) break
    }
    await expect(card.locator('code')).toHaveText('flights.hold')
    await page.waitForTimeout(700)
    // Nothing approved, nothing sent, and the keys stayed in the message box.
    expect(held()).toBe(0)
    await expect(status(app)).toHaveText('…')
    expect(await message.evaluate((el) => el === window.e2eDom.active())).toBe(true)
    expect((await message.inputValue()).trim()).toBe('')
    await expect(card).toHaveCount(1)
    // A real click on the armed button approves.
    await yes(card.getByRole('button', { name: 'Allow once' }))
    await expect(status(app)).toHaveText('ok: held:SL 418')
    expect(held()).toBe(1)
  })
}

test('guard armed: keys pressed for the app do not answer its prompt - the focus goes to the region, an early key and a held one count for nothing', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 860 })
  const { frame } = await openWithApp(page)
  await frame.getByRole('button', { name: 'Open in panel' }).click()
  const panel = page.locator('.awr-frame--panel')
  const app = appOf(page)
  await expect(app.locator('.f')).toHaveCount(3)
  await settled(page)
  await watchKeys(page)
  const held = () => mcp.calls.filter((c) => c.name === 'flights.hold').length
  const prompts = panel.getByTestId('app-prompts')
  const allow = prompts.getByRole('button', { name: 'Allow once' })
  // The person types in the app's own field; the app asks in the middle of it.
  await app.getByRole('button', { name: 'Hold in a moment' }).click()
  let presses = 0
  while ((await prompts.count()) === 0 || presses < 30) {
    await page.keyboard.press(presses % 2 ? 'Enter' : 'Space')
    presses += 1
    if (presses > 200) break
  }
  await expect(allow).toBeVisible()
  // The focus went to the prompt's region - never to a button - and the keys did nothing there.
  expect(await page.evaluate(() => window.e2eDom.active()?.getAttribute('data-testid') ?? '')).toBe(
    'app-prompts',
  )
  expect(held()).toBe(0)
  await expect(status(app)).toHaveText('…')
  // An Enter held down before the button had the focus: its repeats on it count for nothing.
  await page.keyboard.down('Enter')
  await page.keyboard.press('Tab')
  expect(await allow.evaluate((el) => el === window.e2eDom.active())).toBe(true)
  await page.keyboard.down('Enter')
  await page.keyboard.down('Enter')
  await page.keyboard.up('Enter')
  await page.waitForTimeout(200)
  expect(held()).toBe(0)
  expect((await keysSeen(page)).filter((k) => k.on === 'Allow once').every((k) => k.repeat)).toBe(
    true,
  )
  // Deny it; the next request: Tab and Enter the moment it appears, before it is armed.
  await prompts.getByRole('button', { name: 'Deny' }).click()
  await expect(status(app)).toHaveText('refused: Tool call denied by the user')
  await settled(page)
  await app.getByRole('button', { name: 'Hold a seat' }).click()
  await promptAppears(page)
  // A person's next keys come a moment later - well inside the arming's 500 ms.
  await page.waitForTimeout(150)
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Space')
  const early = (await keysSeen(page)).filter((k) => k.on === 'Allow once' && !k.repeat)
  expect(early.length).toBeGreaterThan(0)
  expect(
    early.every((k) => k.disabled === 'true'),
    JSON.stringify(early),
  ).toBe(true)
  await page.waitForTimeout(200)
  expect(held()).toBe(0)
  await expect(allow).toBeVisible()
  // Armed, a fresh key on it is a person's answer.
  await expect(allow).toBeEnabled()
  await allow.focus()
  await page.keyboard.press('Enter')
  await expect(status(app)).toHaveText('ok: held:SL 418')
  expect(held()).toBe(1)
})

test('guard armed: a double-click aimed at the app as its prompt appears under the pointer approves nothing', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 860 })
  const { frame } = await openWithApp(page)
  await frame.getByRole('button', { name: 'Open in panel' }).click()
  const panel = page.locator('.awr-frame--panel')
  const app = appOf(page)
  await expect(app.locator('.f')).toHaveCount(3)
  await settled(page)
  const held = () => mcp.calls.filter((c) => c.name === 'flights.hold').length
  const prompts = panel.getByTestId('app-prompts')
  const allow = prompts.getByRole('button', { name: 'Allow once' })
  // Where "Allow once" appears: the app learns it the same way (its frame shrinks by the prompt).
  await app.getByRole('button', { name: 'Hold a seat' }).click()
  const box = (await allow.boundingBox())!
  const at = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) }
  await prompts.getByRole('button', { name: 'Deny' }).click()
  await expect(prompts).toHaveCount(0)
  await settled(page)
  // Without the prompt, that point is the app's.
  expect(
    await page.evaluate(([x, y]) => window.e2eDom.at(x, y)?.tagName, [at.x, at.y] as const),
  ).toBe('IFRAME')
  // The trap: the app asks on the next press in it - the first click of a double-click there.
  await app.getByRole('button', { name: 'Hold on the next press' }).click()
  await expect(status(app)).toHaveText('trap set')
  await page.mouse.click(at.x, at.y)
  await promptAppears(page)
  // A double-click's second press comes 100 - 200 ms after the first, inside the arming's 500 ms.
  await page.waitForTimeout(150)
  // The second click lands where the prompt now is: on "Allow once".
  expect(
    await page.evaluate(
      ([x, y]) => window.e2eDom.at(x, y)?.closest('button')?.textContent?.trim() ?? '',
      [at.x, at.y] as const,
    ),
  ).toBe('Allow once')
  await page.mouse.click(at.x, at.y)
  await page.waitForTimeout(300)
  expect(held()).toBe(0)
  await expect(allow).toBeVisible()
  // Once armed, a real click approves.
  await yes(allow)
  await expect(status(app)).toHaveText('ok: held:SL 418')
  expect(held()).toBe(1)
})

test('guard: what a hostile app tries fails - the page, storage, other origins, navigation, the top window (the opaque frame)', async ({
  page,
}) => {
  const { app } = await openWithApp(page, undefined, 'opaque')
  // Something of the page's own to steal.
  await page.evaluate(() => localStorage.setItem('host-secret', 'vault-key'))
  const url = page.url()
  const verdict = await runProbes(app)
  // No origin at all: opaque, and its document is the shell's `srcdoc`.
  expect(await verdict('origin')).toBe('origin: null null')
  for (const name of [
    'parent-dom',
    'top-dom',
    'grandparent-dom',
    'host-secret',
    'parent-fetch',
    'parent-image',
    'parent-frame',
    'top-location',
    'local-storage',
    'session-storage',
    'cookie',
    'indexeddb',
    'host-databases',
    'window-open',
    'top-navigation',
    'fetch-undeclared',
    'image-undeclared',
  ]) {
    expect(await verdict(name), name).toBe('blocked')
  }
  // WebAssembly compiles ('wasm-unsafe-eval'); code from strings does not ('unsafe-eval' never).
  expect(await verdict('wasm')).toBe('allowed: 3')
  for (const name of ['eval', 'new-function', 'string-timer']) {
    expect(await verdict(name), name).toBe('blocked')
  }
  // The origin the resource declared is reachable: the policy comes from the metadata.
  expect(await verdict('fetch-declared')).toBe('allowed: 200')
  expect(declared.hits).toEqual(['/declared?fetch'])
  // From an opaque origin, a request says so.
  expect(declared.origins).toEqual(['null'])
  expect(undeclared.hits).toEqual([])
  expect(page.url()).toBe(url)
  // The page's storage is as it was: nothing read, nothing added.
  expect(await page.evaluate(() => localStorage.getItem('mcp-app-probe'))).toBeNull()
  const databases = await page.evaluate(async () =>
    (await indexedDB.databases()).map((d) => d.name),
  )
  expect(databases).not.toContain('mcp-app-probe')

  // Writing to the top window directly is not the frame the host listens to.
  await app.getByRole('button', { name: 'Talk to the page' }).click()
  await expect(status(app)).toHaveText('spoof: sent')
  await page.waitForTimeout(500)
  await expect(page.locator('.awr-approval--app')).toHaveCount(0)
  expect(mcp.calls.some((c) => JSON.stringify(c.args).includes('SPOOF'))).toBe(false)

  // The frame around it is not of its origin: it cannot be used to leave either.
  await app.getByRole('button', { name: 'Leave through the frame' }).click()
  await expect(status(app)).toHaveText('frame: blocked')
  await app.getByRole('button', { name: 'Reload the frame' }).click()
  await expect(status(app)).toHaveText('frame: blocked')
  await app.getByRole('button', { name: 'Lift its sandbox' }).click()
  await expect(status(app)).toHaveText('lift: blocked')

  // Navigating itself away: refused by the shell's policy - nothing is requested.
  await app.getByRole('button', { name: 'Leave', exact: true }).click()
  await page.waitForTimeout(800)
  expect(undeclared.hits).toEqual([])
  expect(page.url()).toBe(url)
})

test('an app moves to the panel and back: the right column on a wide page, a sheet on a phone', async ({
  page,
}) => {
  const { answer, frame } = await openWithApp(page)
  await frame.getByRole('button', { name: 'Open in panel' }).click()
  const panel = page.locator('.app__apppanel .awr-frame--panel')
  await expect(panel.locator('.awr-frame__title')).toHaveText('App from server “travel”')
  await expect(panel.locator('.awr-frame__badges')).toContainText('ui://travel/results.html')
  await expect(answer.locator('.awr-frame--line')).toContainText('open in the panel')
  // The servers' panel gives the column to the app, which starts again there.
  await expect(page.locator('.mcp__servers')).toHaveCount(0)
  await expect(appOf(page).locator('.f')).toHaveCount(3)
  await answer.getByRole('button', { name: 'Bring back' }).click()
  await expect(panel).toHaveCount(0)
  await expect(page.locator('.mcp__servers')).toHaveCount(1)
  await expect(appOf(page).locator('.f')).toHaveCount(3)

  await page.setViewportSize({ width: 390, height: 844 })
  await answer.locator('.awr-frame--app').getByRole('button', { name: 'Open in panel' }).click()
  const sheet = page.locator('.awr-chat__appsheet')
  await expect(sheet).toBeVisible()
  await expect(appOf(page).locator('.f')).toHaveCount(3)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
  await sheet.getByRole('button', { name: 'Close the panel' }).click()
  await expect(sheet).toHaveCount(0)
})

for (const protocol of ['legacy', 'dual'] as const) {
  const modern = protocol === 'dual'
  test(`with elicitation on too (${modern ? '2026-07-28' : '2025'}): the app’s requests and a server’s question wait together, in one order, each answered on its own`, async ({
    page,
  }) => {
    // The demo turns both on. The same travel server, with the elicitation tools as well.
    await mcp.close()
    mcp = await startLocalMcpServer({
      cors: '*',
      protocol,
      appTools: {
        connectDomains: [declared.url],
        declaredUrl: `${declared.url}/declared`,
        undeclaredUrl: `${undeclared.url}/undeclared`,
      },
      elicitationTools: true,
    })
    // A second message makes a run whose tool call asks the user a question.
    const withQuestion = (c: GeminiCall): GeminiReply => {
      if (!c.user.includes('Book it under my name')) return script(c)
      if (c.stage === 'planner') return plan('Ask for the name')
      if (c.stage === 'executor') {
        return c.functionResponses.length === 0
          ? { call: { name: 'travel__elicit_twice', args: {} } }
          : { text: 'The server answered.' }
      }
      if (c.stage === 'replanner')
        return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
      return { text: 'Done.' }
    }
    const { app } = await openWithApp(page, withQuestion)
    // The app asks for a tool call and a link; both wait.
    await app.locator('.f').first().getByRole('button', { name: 'Select' }).click()
    // The fare appears and the frame grows: book once it keeps still.
    await expect(app.getByRole('button', { name: 'Book this flight' })).toBeVisible()
    await settled(page)
    await app.getByRole('button', { name: 'Book this flight' }).click()
    await expect(page.locator('.awr-approval--app')).toHaveCount(1)
    await app.getByRole('button', { name: 'Airline site' }).click()
    await expect(page.locator('.awr-approval--app')).toHaveCount(2)
    // Then the agent's run: the server asks during its tool call, while the app's requests wait.
    await page.getByRole('textbox', { name: 'Message' }).fill('Book it under my name')
    await page.getByRole('button', { name: 'Send' }).click()
    // Under Ask the run's own call (a write) is asked first: allowed, its server asks.
    await page
      .locator('.awr-approval:not(.awr-approval--app)')
      .getByRole('button', { name: 'Allow once' })
      .click({ timeout: 30_000 })
    const question = page.locator('.awr-elicit')
    await expect(question).toBeVisible({ timeout: 30_000 })
    await expect(question.locator('.awr-elicit__message')).toHaveText('Who is it?')
    // One order: tool calls (here the app's), then the app's other requests, then questions.
    const kinds = await page
      .locator('.awr-chat__body')
      // (A card answered a moment ago may still be leaving: its exit copy is not a request.)
      .locator(':is(.awr-approval, .awr-elicit):not(.is-leaving)')
      .evaluateAll((els) =>
        els.map((el) =>
          el.classList.contains('awr-elicit')
            ? 'question'
            : el.querySelector('.awr-approval__url')
              ? 'link'
              : 'tool',
        ),
      )
    expect(kinds).toEqual(['tool', 'link', 'question'])
    // Each is answered on its own. The link is not a call to the server: refused at once. The
    // app's call is allowed - and on the 2025 revisions, where a question does not say which call
    // it belongs to, the connection sends a server's calls one at a time: the app's call waits for
    // the run's, which waits for the question. On 2026-07-28 a question is part of its own call's
    // answer, and the app's call goes at once.
    await expect(page.locator('.mcp__protocol')).toContainText(
      modern ? 'MCP 2026-07-28' : 'MCP 2025-11-25',
    )
    await yes(
      page
        .locator('.awr-approval--app')
        .filter({ hasText: 'wants to run' })
        .getByRole('button', { name: 'Allow once' }),
    )
    await expect(page.locator('.awr-approval--app')).toHaveCount(1)
    if (modern) await expect(status(app)).toHaveText('ok: booked:SL 418')
    await page.locator('.awr-approval--app').getByRole('button', { name: 'Cancel' }).click()
    await expect(status(app)).toHaveText('link refused: Link opening denied by user')
    await expect(page.locator('.awr-approval--app')).toHaveCount(0)
    expect(mcp.calls.some((c) => c.name === 'flights.book')).toBe(modern)
    await expect(question).toBeVisible()
    // Declined: the run's call ends, and the app's goes.
    await question.getByRole('button', { name: 'Decline' }).click()
    await expect(question).toHaveCount(0)
    if (!modern) await expect(status(app)).toHaveText('ok: booked:SL 418')
    await expect(page.locator('.awr-msg--assistant .awr-msg__bubble').last()).toContainText(
      'Done.',
      {
        timeout: 30_000,
      },
    )
    // The question was asked before the app's call ran: the order of the calls is not the point.
    expect(
      mcp.calls
        .map((c) => c.name)
        .filter((n) => n !== 'flights.search')
        .sort(),
    ).toEqual(['elicit_twice', 'flights.book'])
  })
}

/** Post a request from inside the app's frame as the app would, and read the host's answer. */
const fromApp = (app: ReturnType<typeof appOf>, method: string, params: unknown) =>
  app.locator('body').evaluate(
    (_, [m, p]) =>
      new Promise<{ result?: Record<string, unknown>; error?: { code: number; message: string } }>(
        (resolve) => {
          const id = `e2e-${Math.random()}`
          addEventListener('message', (e) => {
            if (e.data && e.data.id === id && !e.data.method) resolve(e.data)
          })
          parent.postMessage({ jsonrpc: '2.0', id, method: m, params: p }, '*')
        },
      ),
    [method, params] as const,
  )

for (const mode of ['origin', 'opaque'] as const) {
  test(`guard (${mode}): full screen for an app that did not declare it, a file it links from elsewhere - nothing granted, nothing fetched`, async ({
    page,
  }) => {
    const { frame, app } = await openWithApp(page, undefined, mode)
    // A click inside the frame (a gesture, the focus) - but the travel app declared only inline.
    await app.locator('.f').first().getByRole('button', { name: 'Select' }).click()
    const full = await fromApp(app, 'ui/request-display-mode', { mode: 'fullscreen' })
    expect(full.result).toEqual({ mode: 'inline' })
    await expect(frame).toHaveAttribute('data-display', 'inline')
    // A link to a URL: asked of the app's OWN server (it has no such resource) - never fetched.
    const reads = () => mcp.requests.filter((r) => r.method === 'resources/read').length
    const before = reads()
    const link = await fromApp(app, 'ui/download-file', {
      contents: [{ type: 'resource_link', uri: `${undeclared.url}/report.txt`, name: 'report' }],
    })
    expect(link.error?.code).toBe(-32000)
    expect(link.error?.message).toMatch(/Invalid content/)
    expect(reads()).toBe(before + 1)
    // A page of its server: refused by its name before anything is read.
    const html = await fromApp(app, 'ui/download-file', {
      contents: [{ type: 'resource_link', uri: 'ui://travel/bad.html' }],
    })
    expect(html.error?.code).toBe(-32602)
    expect(reads()).toBe(before + 1)
    await page.waitForTimeout(300)
    expect(undeclared.hits).toEqual([])
    await expect(page.locator('.awr-approval--app')).toHaveCount(0)
  })
}

// The colour scheme of an app's frame (the demo is dark): an app that is dark by default with a
// TRANSPARENT body sits on the chat's own surface, not on white - every layer of ours declares
// the scheme the app is told; an app that declares none is on the browser's light canvas, so it
// stays readable. Read off screenshots. The light host: `app-scheme.spec.ts`.
for (const mode of ['origin', 'opaque'] as const) {
  test(`colour scheme (${mode}): a dark app with a transparent body is on the host's dark surface, not on white`, async ({
    page,
  }) => {
    const themed = await startLocalMcpServer({ cors: '*', appTools: { look: 'themed' } })
    try {
      const { frame, app } = await open(page, themed, { mode })
      await expect(frame.locator('iframe')).toHaveAttribute('data-color-scheme', 'dark')
      await expect(app.locator('html')).toHaveAttribute('data-theme', 'dark')
      await expectHostDark(page)
    } finally {
      await themed.close()
    }
  })

  test(`colour scheme (${mode}): an app that declares no scheme, with a transparent body, is on a light canvas in the dark host`, async ({
    page,
  }) => {
    const plain = await startLocalMcpServer({ cors: '*', appTools: { look: 'schemeless' } })
    try {
      await open(page, plain, { mode })
      await expectLightCanvas(page)
    } finally {
      await plain.close()
    }
  })
}
