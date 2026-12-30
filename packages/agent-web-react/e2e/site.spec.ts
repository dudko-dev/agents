import { expect, test, type Page } from './test.ts'
import { startPageServer, type IPageServer } from './page-server.ts'
import type { SiteMount, SitePageApi } from './fixtures/site-page.ts'

/**
 * The card of a site the assistant asks to read (`egress.ask`), in a real browser over the real
 * core (`fixtures/site-page.ts`): the host and the whole address, what each button does to the
 * run, a long address on a 320 px screen, the keyboard, and what stays where it is when the card
 * comes and goes.
 */

let site: IPageServer

test.beforeAll(async () => {
  site = await startPageServer('site-page.ts')
})

test.afterAll(async () => {
  await site.close()
})

const api = <T>(page: Page, call: (api: SitePageApi) => T): Promise<T> =>
  page.evaluate(`(${call.toString()})(window.sitePage)`) as Promise<T>

const open = async (page: Page, options: SiteMount) => {
  await page.goto(site.url)
  await expect(page.locator('#status')).toHaveText('ready')
  await page.evaluate(
    (o) => (window as unknown as { sitePage: SitePageApi }).sitePage.mount(o),
    options,
  )
  const box = page.locator('.awr-composer2__input')
  await expect(box).toBeEnabled()
  await box.fill('What do they charge?')
  await box.press('Enter')
}

const card = (page: Page) => page.locator('.awr-approval--site')

/** The card's button by its words. */
const button = (page: Page, name: string) => card(page).getByRole('button', { name, exact: true })

test('the host, the address, and what Once / Always / No each do', async ({ page }) => {
  await open(page, {
    urls: [
      'HTTPS://Example.com/one',
      'https://example.com/two',
      'https://example.com/three',
      'https://other.example/four',
    ],
  })
  await expect(card(page).locator('.awr-site__host')).toHaveText('example.com')
  // The address as it will be requested, not as the model wrote it; plain text, never a link.
  await expect(card(page).locator('.awr-site__url')).toHaveText('https://example.com/one')
  await expect(card(page)).not.toContainText('HTTPS://Example.com')
  await expect(card(page).locator('a')).toHaveCount(0)
  await expect(card(page).getByRole('button')).toHaveText(['Once', 'Always', 'No'])
  await expect(card(page)).toContainText('“Always” adds the site to the list in settings.')
  // Announced once: one live region, and the card is in it.
  await expect(page.getByRole('alert').filter({ hasText: 'example.com' })).toHaveCount(1)

  await button(page, 'Once').click()
  await expect(card(page).locator('.awr-site__url')).toHaveText('https://example.com/two')
  expect(await api(page, (a) => a.allowed())).toEqual([])

  await button(page, 'Always').click()
  // The third address is of the same host: no question; the fourth is of another one.
  await expect(card(page).locator('.awr-site__host')).toHaveText('other.example')
  expect(await api(page, (a) => a.fetched())).toEqual([
    'https://example.com/one',
    'https://example.com/two',
    'https://example.com/three',
  ])
  expect(await api(page, (a) => a.allowed())).toEqual(['example.com'])

  await button(page, 'No').click()
  await expect(card(page)).toHaveCount(0)
  await expect(page.locator('.awr-msg__bubble', { hasText: 'All read.' })).toBeVisible()
  expect(await api(page, (a) => a.fetched())).toHaveLength(3)
  await expect(page.locator('.awr-tool--site .awr-tool__args')).toHaveText([
    'example.com · allowed',
    'example.com · allowed',
    /^other\.example · denied/,
  ])
})

test('a long address on a 320 px screen: whole, in its box, 44 px buttons, nothing moves', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 })
  const host = `${'very-long-label-'.repeat(3)}x.example-of-a-long-host-name.example`
  const url = `https://${host}/${'segment/'.repeat(150)}?q=THE-END`
  await open(page, { urls: [url] })
  await expect(card(page)).toBeVisible()
  // The box's foot and sides: its height goes by its own placeholder, which differs while a run
  // goes.
  const composer = page.locator('.awr-composer2__input')
  const foot = async () => {
    const at = (await composer.boundingBox())!
    return { x: at.x, width: at.width, bottom: at.y + at.height }
  }
  const where = await foot()

  await expect(card(page).locator('.awr-site__host')).toHaveText(host)
  const address = card(page).locator('.awr-site__url')
  await expect(address).toHaveText(url)
  // Nothing sticks out sideways, the page or the card.
  const sizes = await card(page).evaluate((el) => {
    const inside = [el, ...el.querySelectorAll<HTMLElement>('*')]
    const right = el.getBoundingClientRect().right
    return {
      page: document.documentElement.scrollWidth,
      card: el.scrollWidth - el.clientWidth,
      beyond: inside.filter((x) => x.getBoundingClientRect().right > right + 0.5).length,
    }
  })
  expect(sizes.page).toBeLessThanOrEqual(320)
  expect(sizes.card).toBeLessThanOrEqual(0)
  expect(sizes.beyond).toBe(0)
  // Every character can be read: the box scrolls to the end.
  await expect(address).toHaveClass(/is-scrollable/)
  // A box of the keyboard's too, named (a browser may focus a scroller by itself; not every one).
  await expect(address).toHaveAttribute('tabindex', '0')
  await expect(address).toHaveAttribute('aria-label', 'Address')
  // A half line at the foot says there is more below.
  const lines = await address.evaluate((el) => {
    const style = getComputedStyle(el)
    return (el.clientHeight - parseFloat(style.paddingTop)) / parseFloat(style.lineHeight)
  })
  expect(lines).toBeCloseTo(5.5, 1)
  const box = await address.evaluate((el) => ({ all: el.scrollHeight, shown: el.clientHeight }))
  expect(box.all).toBeGreaterThan(box.shown)
  // The host and the buttons are on the screen with it.
  await expect(card(page).locator('.awr-site__host')).toBeInViewport({ ratio: 1 })
  for (const name of ['Once', 'Always', 'No']) {
    await expect(button(page, name)).toBeInViewport({ ratio: 1 })
    const size = (await button(page, name).boundingBox())!
    expect(size.height, name).toBeGreaterThanOrEqual(44)
    expect(size.width, name).toBeGreaterThanOrEqual(44)
  }

  // By keyboard: into the address, down it, and on to the buttons.
  await address.focus()
  await expect(address).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect.poll(() => address.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
  await page.keyboard.press('Tab')
  await expect(button(page, 'Once')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(button(page, 'Always')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(button(page, 'No')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(card(page)).toHaveCount(0)
  await expect(page.locator('.awr-msg__bubble', { hasText: 'All read.' })).toBeVisible()
  expect(await foot()).toEqual(where)
  expect(await api(page, (a) => a.fetched())).toEqual([])
})

test('a low window (a phone on its side): the card scrolls, its buttons and the box stay', async ({
  page,
}) => {
  await page.setViewportSize({ width: 568, height: 320 })
  const url = `https://example.com/${'segment/'.repeat(150)}?q=THE-END`
  await open(page, { urls: [url] })
  await expect(card(page)).toBeVisible()
  await expect(page.locator('.awr-composer2__input')).toBeInViewport({ ratio: 1 })
  // The card is what scrolls here, not a box inside it.
  await expect(card(page).locator('.awr-site__url')).not.toHaveAttribute('tabindex')
  for (const name of ['Once', 'Always', 'No']) {
    await expect(button(page, name)).toBeInViewport({ ratio: 1 })
  }
  await expect(page.locator('.awr-site__url')).toHaveText(url)
  await button(page, 'No').click()
  await expect(card(page)).toHaveCount(0)
})

test('dark and another language: the card in the chat’s tokens and words', async ({ page }) => {
  await open(page, { urls: ['https://example.com/pricing'], theme: 'dark', locale: 'ru' })
  await expect(card(page)).toContainText('Ассистент хочет прочитать сайт')
  await expect(card(page).getByRole('button')).toHaveText(['Один раз', 'Всегда', 'Нет'])
  // A short address takes no focus of its own.
  await expect(card(page).locator('.awr-site__url')).not.toHaveAttribute('tabindex')
  const colors = await card(page).evaluate((el) => ({
    card: getComputedStyle(el).backgroundColor,
    host: getComputedStyle(el.querySelector('.awr-site__host')!).color,
  }))
  const light = (rgb: string) =>
    rgb
      .match(/\d+(\.\d+)?/g)!
      .slice(0, 3)
      .reduce((n, v) => n + Number(v), 0) / 3
  expect(light(colors.host)).toBeGreaterThan(light(colors.card) + 100)
  await button(page, 'Один раз').click()
  await expect(card(page)).toHaveCount(0)
  await expect.poll(() => api(page, (a) => a.fetched())).toEqual(['https://example.com/pricing'])
})
