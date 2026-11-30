import { expect } from '@playwright/test'
// Runs in the light DOM and in a shadow root (the `shadow` project): `./test.ts`.
import { test } from './test.ts'
import { startPageServer, type IPageServer } from './page-server.ts'

/**
 * What the `shadow` project runs is what it says: the chat is inside an open shadow root, styled
 * there, and seen from the document it is one element - the host. The light-DOM project runs the
 * same checks the other way round. Without this, a boot that silently failed would leave the
 * `shadow` project testing the light DOM again.
 */

const chatInDocument = () => document.querySelector('.awr-chat') !== null

test('the demo: the chat is where the project says, and styled there', async ({ page, shadow }) => {
  await page.goto('/')
  const message = page.getByRole('textbox', { name: 'Message' })
  await expect(message).toBeVisible()
  expect(await page.evaluate(chatInDocument)).toBe(!shadow)
  expect(await page.evaluate(() => window.e2eDom.all('.awr-chat').length)).toBe(1)
  // The package's stylesheet applies to the chat: its layout, not a block of unstyled parts.
  expect(await page.locator('.awr-chat').evaluate((el) => getComputedStyle(el).display)).not.toBe(
    'block',
  )
  await message.focus()
  // The document's own view of the focus: the host in a shadow root, the field itself in light.
  const seen = await page.evaluate(() => ({
    document: document.activeElement?.tagName,
    deep: window.e2eDom.active()?.tagName,
  }))
  expect(seen.deep).toBe('TEXTAREA')
  expect(seen.document).toBe(shadow ? 'DIV' : 'TEXTAREA')
})

let site: IPageServer
test.beforeAll(async () => {
  site = await startPageServer('composer-page.ts')
})
test.afterAll(async () => {
  await site.close()
})

test('a fixture page mounts in a shadow root in the shadow project', async ({ page, shadow }) => {
  await page.goto(site.url)
  await expect(page.locator('#status')).toHaveText('ready')
  await page.evaluate(() =>
    (
      window as unknown as { composerPage: { show: (o: object) => Promise<void> } }
    ).composerPage.show({}),
  )
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  expect(
    await page.evaluate(() => document.querySelector('.awr-composer, textarea') !== null),
  ).toBe(!shadow)
  expect(
    await page.evaluate(() => document.querySelector('#composer-host')?.shadowRoot != null),
  ).toBe(shadow)
})
