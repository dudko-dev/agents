import { expect, test, type Page } from '@playwright/test'
import {
  createScriptedGateway,
  type ScriptedGateway,
} from '../../agent-web-ui/tests/helpers/scripted-gateway.ts'
import { openPage, send } from './helpers.ts'
import { startPageServer, type IPageServer } from './page-server.ts'

/**
 * The page context of `<dd-agent-chat>` (both projects: in a shadow root and in the light DOM),
 * against the ui package's scripted gateway: off by default (no `context` in any request), the
 * `page-context` attribute's switches, the `pageContext` property winning over it, what the page
 * around the chat is focused on and selected (never the chat's own box), a field whose value is
 * never read, and the location - granted (rounded) and denied (nothing, never asked again).
 */

let site: IPageServer
let gw: ScriptedGateway
test.beforeAll(async () => {
  site = await startPageServer()
})
test.beforeEach(() => {
  gw = createScriptedGateway({ script: true })
  site.api('/agent', gw.handle)
})
test.afterAll(async () => {
  await site.close()
})

const PAGE = `<h1>Pricing</h1>
<p id="pick">Plans start at nine euros.</p>
<label>Company <input id="company" type="text"></label>
<label>Code <input id="otp" type="text" autocomplete="one-time-code"></label>`

const open = (page: Page, name: string, attrs = '', setup = '') =>
  openPage(page, site, name, {
    head: '<script>document.title = "Pricing - Shop"</script>',
    body: `${PAGE}<dd-agent-chat id="chat"${attrs ? ` ${attrs}` : ''}></dd-agent-chat>`,
    configure: [],
    setup: `const el = document.getElementById('chat')
  ${setup}
  el.backend = '/agent'`,
  })

const contexts = () =>
  gw.requests
    .filter((r) => r.method === 'POST' && (r.path === '/sessions' || r.path.endsWith('/messages')))
    .map((r) => (r.body as { context?: Record<string, unknown> }).context)

const say = async (page: Page, text: string) => {
  const chat = page.locator('#chat')
  const before = contexts().length
  await send(chat, text)
  await expect.poll(() => contexts().length).toBe(before + 1)
  return contexts().at(-1)
}

test('off by default: no context goes, no chip', async ({ page }) => {
  await open(page, 'off.html')
  expect(await say(page, 'hello')).toBeUndefined()
  await expect(page.locator('#chat').locator('.awr-pagectx__chip')).toHaveCount(0)
})

test('the page-context attribute: its switches, read at send; the chip says what goes', async ({
  page,
}) => {
  await open(page, 'attr.html', 'page-context="path title selection focus"')
  await page.locator('#company').fill('ACME')
  await page.locator('#company').focus()
  await page.locator('#pick').selectText()
  const chat = page.locator('#chat')
  await chat.getByRole('textbox').click()
  await chat.getByRole('textbox').fill('how much?')
  await expect(chat.locator('.awr-pagectx__chip')).toContainText('Sharing: path, title')
  const context = await say(page, 'how much?')
  expect(context).toMatchObject({
    path: '/attr.html',
    title: 'Pricing - Shop',
    selection: 'Plans start at nine euros.',
    'focus.label': 'Company',
    'focus.type': 'input:text',
  })
  // From the markup a field's value is never read (that is the property's includeValues).
  expect(context).not.toHaveProperty('focus.value')
  expect(JSON.stringify(context)).not.toContain('ACME')
})

test('the pageContext property wins over the attribute; a one-time-code value is never read', async ({
  page,
}) => {
  await open(
    page,
    'prop.html',
    'page-context="url"',
    `el.pageContext = { collect: { focus: { includeValues: true } }, extra: () => ({ plan: 'pro' }) }`,
  )
  await page.locator('#otp').fill('123456')
  await page.locator('#otp').focus()
  await page.locator('#chat').getByRole('textbox').click()
  const context = await say(page, 'help')
  expect(context).toMatchObject({ 'focus.role': 'textbox', plan: 'pro' })
  expect(context).not.toHaveProperty('url')
  expect(JSON.stringify(context)).not.toContain('123456')
})

test('geolocation granted: rounded, sent with the message', async ({ page, context }) => {
  await context.grantPermissions(['geolocation'], { origin: new URL(site.url('x')).origin })
  await context.setGeolocation({ latitude: 52.520008, longitude: 13.404954, accuracy: 20 })
  await open(page, 'geo.html', 'page-context="geolocation"')
  const sent = await say(page, 'near me?')
  expect(sent).toMatchObject({ 'geo.latitude': 52.52, 'geo.longitude': 13.4 })
})

test('geolocation denied: nothing sent, and not asked again', async ({ page, context }) => {
  await context.clearPermissions()
  await page.addInitScript(() => {
    const w = window as unknown as { geoAsks: number }
    w.geoAsks = 0
    const real = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation)
    navigator.geolocation.getCurrentPosition = (ok, fail, opts) => {
      w.geoAsks++
      real(ok, fail, opts)
    }
  })
  await open(page, 'nogeo.html', 'page-context="geolocation title"')
  expect(await say(page, 'near me?')).toEqual({ title: 'Pricing - Shop' })
  const asked = await page.evaluate(() => (window as unknown as { geoAsks: number }).geoAsks)
  expect(await say(page, 'still?')).toEqual({ title: 'Pricing - Shop' })
  expect(await page.evaluate(() => (window as unknown as { geoAsks: number }).geoAsks)).toBe(asked)
})
