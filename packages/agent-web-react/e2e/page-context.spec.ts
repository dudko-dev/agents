import { expect, test, type Page } from '@playwright/test'
import { startPageServer, type IPageServer } from './page-server.ts'
import type { PageContextPageApi } from './fixtures/page-context-page.ts'

/**
 * The page context in a real browser (`fixtures/page-context-page.ts`: `<AgentChat pageContext>`
 * over the real `useAgent` and core): off by default, what each collector reads OUTSIDE the chat
 * at send time, the chip and its "Don't share with this message", the fields whose value is never
 * read, and the location with the browser's own permission - granted and denied.
 */

let site: IPageServer
test.beforeAll(async () => {
  site = await startPageServer('page-context-page.ts')
})
test.afterAll(async () => {
  await site.close()
})

type Api = PageContextPageApi
const api = <K extends keyof Api>(page: Page, name: K, ...args: Parameters<Api[K]>) =>
  page.evaluate(
    ([n, a]) =>
      (
        (window as unknown as { pageContextPage: Record<string, (...x: unknown[]) => unknown> })
          .pageContextPage[n as string] as (...x: unknown[]) => unknown
      )(...(a as unknown[])),
    [name, args] as const,
  ) as Promise<ReturnType<Api[K]>>

const open = async (page: Page, options: Parameters<Api['mount']>[0], show = true) => {
  await page.goto(site.url)
  await expect(page.locator('#status')).toHaveText('ready')
  await api(page, 'mount', options, show)
  await expect.poll(() => api(page, 'ready')).toBe(true)
}
const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const send = async (page: Page, text: string) => {
  const before = (await api(page, 'prompts')).length
  await box(page).fill(text)
  await box(page).press('Enter')
  await expect.poll(async () => (await api(page, 'prompts')).length).toBe(before + 1)
  return (await api(page, 'prompts')).at(-1) as string
}
const chip = (page: Page) => page.locator('.awr-pagectx__chip')

test('off by default: no chip, nothing in the prompt, no event', async ({ page }) => {
  await open(page, null)
  await page.locator('#holder').fill('Ada')
  const prompt = await send(page, 'hello')
  expect(prompt).not.toContain('PAGE CONTEXT')
  await expect(chip(page)).toHaveCount(0)
  expect(await api(page, 'events')).toEqual([])
})

test('the address, the title, the focus and the selection - outside the chat, at send', async ({
  page,
}) => {
  await open(page, {
    collect: { path: true, title: true, focus: { includeValues: true }, selection: true },
  })
  await page.locator('#holder').fill('Ada Lovelace')
  await page.locator('#holder').focus()
  // Select the paragraph's words, then go to the composer: what was looked at is what is sent.
  await page.locator('#pick').selectText()
  await box(page).click()
  await box(page).fill('what does this say?')
  await expect(chip(page)).toContainText('Sharing: path, title, focus.role')
  await chip(page).click()
  const details = page.locator('.awr-pagectx__details')
  await expect(details).toContainText('Checkout - Test Shop')
  await expect(details).toContainText('Card holder')
  await expect(details).toContainText('Ada Lovelace')
  await expect(details).toContainText('The quick brown fox')
  const prompt = await send(page, 'what does this say?')
  expect(prompt).toContain('PAGE CONTEXT')
  expect(prompt).toContain('| path: /')
  expect(prompt).toContain('| title: Checkout - Test Shop')
  expect(prompt).toContain('| focus.label: Card holder')
  expect(prompt).toContain('| focus.value: Ada Lovelace')
  expect(prompt).toContain('| selection: The quick brown fox jumps over the lazy dog.')
  // The chat's own box is never what is "focused".
  expect(prompt).not.toContain('focus.label: Message')
  expect((await api(page, 'events'))[0]).toEqual(
    expect.arrayContaining(['path', 'title', 'focus.value', 'selection']),
  )
})

for (const [name, id, value] of [
  ['password', '#secret', 'hunter2-secret'],
  ['card number (autocomplete cc-number)', '#card', '4111111111111111'],
] as const) {
  test(`guard: a ${name} field's value is never read, even with includeValues`, async ({
    page,
  }) => {
    await open(page, { collect: { focus: { includeValues: true } } })
    await page.locator(id).fill(value)
    await page.locator(id).focus()
    await box(page).click()
    await box(page).fill('help')
    await chip(page).click()
    await expect(page.locator('.awr-pagectx__details')).not.toContainText(value)
    const prompt = await send(page, 'help')
    expect(prompt).toContain('| focus.role: textbox')
    expect(prompt).not.toContain(value)
    expect(prompt).not.toContain('focus.value')
  })
}

test("Don't share with this message: nothing goes with it; the next one shares again", async ({
  page,
}) => {
  await open(page, { collect: { title: true } })
  await box(page).fill('first')
  await chip(page).click()
  await page.getByLabel('Don’t share with this message').check()
  await expect(chip(page)).toHaveText('Not shared with this message')
  const first = await send(page, 'first')
  expect(first).not.toContain('PAGE CONTEXT')
  await expect(chip(page)).toContainText('Sharing: title')
  const second = await send(page, 'second')
  expect(second).toContain('| title: Checkout - Test Shop')
})

test('showPageContext={false}: no chip, the context still goes', async ({ page }) => {
  await open(page, { collect: { title: true } }, false)
  await box(page).fill('x')
  await expect(chip(page)).toHaveCount(0)
  expect(await send(page, 'x')).toContain('| title: Checkout - Test Shop')
})

test('geolocation granted: asked at send (never for the chip), rounded to the precision', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['geolocation'], { origin: site.origin })
  await context.setGeolocation({ latitude: 48.208176, longitude: 16.373819, accuracy: 15 })
  await open(page, { collect: { geolocation: { precision: 2 } } })
  await box(page).fill('where am I?')
  await chip(page).click()
  await expect(page.locator('.awr-pagectx__details')).toContainText('asked when you send')
  expect(await api(page, 'geoAsks')).toBe(0)
  const prompt = await send(page, 'where am I?')
  expect(await api(page, 'geoAsks')).toBe(1)
  expect(prompt).toContain('| geo.latitude: 48.21')
  expect(prompt).toContain('| geo.longitude: 16.37')
  expect(prompt).not.toContain('48.2081')
  // Within its max age: reused, not asked again.
  await send(page, 'and now?')
  expect(await api(page, 'geoAsks')).toBe(1)
})

test('geolocation denied: nothing sent, and never asked again', async ({ page, context }) => {
  await context.clearPermissions()
  await open(page, { collect: { geolocation: true, title: true } })
  const first = await send(page, 'where am I?')
  expect(first).not.toContain('geo.')
  expect(first).toContain('| title:')
  const asked = await api(page, 'geoAsks')
  expect(asked).toBeLessThanOrEqual(1)
  const second = await send(page, 'and now?')
  expect(second).not.toContain('geo.')
  expect(await api(page, 'geoAsks')).toBe(asked)
})
