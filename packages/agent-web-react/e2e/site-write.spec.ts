import { expect, test, type Page } from './test.ts'
import { startPageServer, type IPageServer } from './page-server.ts'
import type { SiteWriteMount, SiteWritePageApi } from './fixtures/site-write-page.ts'

/**
 * The card of a change to a site with access set up (`egress.siteHeaders`), in a real browser over
 * the real core (`fixtures/site-write-page.ts`): what is shown and what each button does to the
 * run, a long body and a long address on a phone, the keyboard, a DELETE, a low window.
 */

const KEY = 'sk_live_9fQ2xLmW7TbR4vNz'
const HOST = 'api.example.com'
const ISSUES = `https://${HOST}/repos/anna/notes/issues`

let site: IPageServer

test.beforeAll(async () => {
  site = await startPageServer('site-write-page.ts')
})

test.afterAll(async () => {
  await site.close()
})

const api = <T>(page: Page, call: (api: SiteWritePageApi) => T): Promise<T> =>
  page.evaluate(`(${call.toString()})(window.siteWritePage)`) as Promise<T>

const open = async (page: Page, options: SiteWriteMount) => {
  await page.goto(site.url)
  await expect(page.locator('#status')).toHaveText('ready')
  await page.evaluate(
    (o) => (window as unknown as { siteWritePage: SiteWritePageApi }).siteWritePage.mount(o),
    options,
  )
  const box = page.locator('.awr-composer2__input')
  await expect(box).toBeEnabled()
  await box.fill('File an issue: the link is broken.')
  await box.press('Enter')
}

const card = (page: Page) => page.locator('.awr-approval--write')

const button = (page: Page, name: string) => card(page).getByRole('button', { name, exact: true })

/** Nothing of the card, or of the page, sticks out sideways. */
const sideways = (page: Page) =>
  card(page).evaluate((el) => {
    const right = el.getBoundingClientRect().right
    return {
      page: document.documentElement.scrollWidth - window.innerWidth,
      card: el.scrollWidth - el.clientWidth,
      beyond: [...el.querySelectorAll<HTMLElement>('*')].filter(
        (x) => x.getBoundingClientRect().right > right + 0.5,
      ).length,
    }
  })

test('what is changed, and what Allow once / Always on the host / No each do', async ({ page }) => {
  const body = JSON.stringify({ title: 'Broken link', body: 'The link answers 404.' })
  await open(page, {
    calls: [
      { url: ISSUES, method: 'POST', body },
      { url: `${ISSUES}/1`, method: 'PATCH', body: '{"state":"closed"}' },
      { url: `${ISSUES}/2`, method: 'PATCH', body: '{"state":"closed"}' },
    ],
  })
  await expect(card(page)).toContainText('The assistant wants to send data to a site')
  await expect(card(page).locator('.awr-site__method')).toHaveText('POST')
  await expect(card(page).locator('.awr-site__host')).toHaveText(HOST)
  await expect(card(page).locator('.awr-site__url')).toHaveText(ISSUES)
  expect(await card(page).locator('.awr-site__body').textContent()).toBe(
    '{\n  "title": "Broken link",\n  "body": "The link answers 404."\n}',
  )
  await expect(card(page)).toContainText('With your key: Authorization')
  await expect(card(page)).not.toContainText('X-Api-Version')
  await expect(card(page).locator('a')).toHaveCount(0)
  await expect(card(page).getByRole('button')).toHaveText(['Allow once', `Always on ${HOST}`, 'No'])
  // The call's own row reads as its method and address.
  await expect(page.locator('.awr-tool__args').first()).toHaveText(
    `POST ${HOST}/repos/anna/notes/issues`,
  )
  expect(await api(page, (a) => a.sent())).toEqual([])
  expect(await sideways(page)).toEqual({ page: 0, card: 0, beyond: 0 })

  await button(page, 'Allow once').click()
  await expect(card(page).locator('.awr-site__method')).toHaveText('PATCH')
  await button(page, `Always on ${HOST}`).click()
  // The third change is to the same site: no question.
  await expect(card(page)).toHaveCount(0)
  await expect(page.locator('.awr-msg__bubble', { hasText: 'All done.' })).toBeVisible()
  expect(await api(page, (a) => a.sent())).toEqual([
    `POST ${ISSUES} ${body}`,
    `PATCH ${ISSUES}/1 {"state":"closed"}`,
    `PATCH ${ISSUES}/2 {"state":"closed"}`,
  ])
  const html = await page.evaluate(() => window.e2eDom.html())
  expect(html.includes(KEY)).toBe(false)
})

test('a DELETE is drawn as a warning; "No" sends nothing', async ({ page }) => {
  await open(page, { calls: [{ url: `${ISSUES}/7`, method: 'DELETE' }], theme: 'light' })
  await expect(card(page)).toContainText('The assistant wants to delete data on a site')
  await expect(card(page).locator('.awr-site__body')).toHaveCount(0)
  const red = await card(page).evaluate((el) => {
    const rgb = getComputedStyle(el.querySelector('.awr-approval__icon')!).color
    return rgb.match(/\d+/g)!.slice(0, 3).map(Number)
  })
  expect(red[0]!).toBeGreaterThan(red[1]! * 2)
  await button(page, 'No').click()
  await expect(card(page)).toHaveCount(0)
  await expect(page.locator('.awr-msg__bubble', { hasText: 'All done.' })).toBeVisible()
  expect(await api(page, (a) => a.sent())).toEqual([])
  await expect(page.locator('.awr-tool--site .awr-tool__args')).toHaveText(
    new RegExp(`^${HOST} · DELETE · denied`),
  )
})

test('a long host, address and body on a phone: whole, boxed, the buttons on screen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const host = `${'very-long-label-'.repeat(3)}x.example-of-a-long-host-name.example`
  const url = `https://${host}/${'segment/'.repeat(150)}?q=THE-END`
  const body = JSON.stringify({
    items: Array.from({ length: 200 }, (_, i) => `item number ${i}`),
    note: `${'unbroken'.repeat(60)}THE-LAST-WORD`,
  })
  await open(page, { host, calls: [{ url, method: 'PUT', body }] })
  await expect(card(page)).toContainText('The assistant wants to replace data on a site')
  await expect(card(page).locator('.awr-site__host')).toHaveText(host)
  await expect(card(page).locator('.awr-site__url')).toHaveText(url)
  const box = card(page).locator('.awr-site__body')
  const shown = (await box.textContent())!
  expect(shown).toContain('item number 0')
  expect(shown).toContain('THE-LAST-WORD')
  expect(shown.endsWith('}')).toBe(true)
  expect(await sideways(page)).toEqual({ page: 0, card: 0, beyond: 0 })
  // The box scrolls to the end, and says there is more.
  await expect(box).toHaveClass(/is-scrollable/)
  await expect(box).toHaveAttribute('tabindex', '0')
  await expect(box).toHaveAttribute('aria-label', 'What will be sent')
  const lines = await box.evaluate((el) => {
    const style = getComputedStyle(el)
    return (el.clientHeight - parseFloat(style.paddingTop)) / parseFloat(style.lineHeight)
  })
  expect(lines).toBeCloseTo(8.5, 1)
  const sizes = await box.evaluate((el) => ({ all: el.scrollHeight, shown: el.clientHeight }))
  expect(sizes.all).toBeGreaterThan(sizes.shown)

  // By keyboard: the address, the body, down to its end, and on to the three buttons.
  await card(page).locator('.awr-site__url').focus()
  await page.keyboard.press('Tab')
  await expect(box).toBeFocused()
  await page.keyboard.press('End')
  await expect
    .poll(() => box.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
    .toBeLessThan(2)
  const names = ['Allow once', `Always on ${host}`, 'No']
  for (const name of names) {
    await page.keyboard.press('Tab')
    await expect(button(page, name)).toBeFocused()
    await expect(button(page, name)).toBeInViewport({ ratio: 1 })
    const size = (await button(page, name).boundingBox())!
    expect(size.height, name).toBeGreaterThanOrEqual(44)
  }
  await button(page, 'Allow once').click()
  await expect(card(page)).toHaveCount(0)
  await expect.poll(() => api(page, (a) => a.sent())).toEqual([`PUT ${url} ${body}`])
})

test('a low window: the card scrolls as a whole, its buttons and the box stay', async ({
  page,
}) => {
  await page.setViewportSize({ width: 568, height: 320 })
  const body = JSON.stringify({ items: Array.from({ length: 100 }, (_, i) => i) })
  await open(page, { calls: [{ url: ISSUES, method: 'POST', body }] })
  await expect(card(page)).toBeVisible()
  await expect(page.locator('.awr-composer2__input')).toBeInViewport({ ratio: 1 })
  await expect(card(page).locator('.awr-site__body')).not.toHaveAttribute('tabindex')
  for (const name of ['Allow once', `Always on ${HOST}`, 'No']) {
    await expect(button(page, name)).toBeInViewport({ ratio: 1 })
  }
  await button(page, 'No').click()
  await expect(card(page)).toHaveCount(0)
})

test('dark and another language: the card in the chat’s tokens and words', async ({ page }) => {
  await open(page, {
    calls: [{ url: ISSUES, method: 'PATCH', body: '{"a":1}' }],
    theme: 'dark',
    locale: 'ru',
  })
  await expect(card(page)).toContainText('Ассистент хочет изменить данные на сайте')
  await expect(card(page)).toContainText('С вашим ключом: Authorization')
  await expect(card(page).getByRole('button')).toHaveText([
    'Разрешить один раз',
    `Всегда на ${HOST}`,
    'Нет',
  ])
  const colors = await card(page).evaluate((el) => ({
    card: getComputedStyle(el).backgroundColor,
    body: getComputedStyle(el.querySelector('.awr-site__body')!).color,
  }))
  const light = (rgb: string) =>
    rgb
      .match(/\d+(\.\d+)?/g)!
      .slice(0, 3)
      .reduce((n, v) => n + Number(v), 0) / 3
  expect(light(colors.body)).toBeGreaterThan(light(colors.card) + 100)
})
