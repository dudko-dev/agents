import { expect, test, type Locator, type Page } from '@playwright/test'
import { launchExtension, startSite, type Extension, type Site } from './extension.ts'
import { allowOnce, callsInTurn, guardNetwork, openPanel, scripted, send } from './panel.ts'

/**
 * The bar above the composer with a LONG site name, in a narrow panel (360 and 320 px): the whole
 * name is shown, on more lines, and the bar's words keep a readable width - the button goes to a
 * line of its own instead of squeezing them into a column. Chromium maps the long name to the
 * loopback site (`--host-resolver-rules`).
 */

const LONG = 'checkout.a-very-long-store-name-for-the-site-bar-test.example'

let ext: Extension
let site: Site
let leaked: string[]

test.afterEach(async () => {
  await ext?.close()
  await site?.close()
  expect(leaked).toEqual([])
})

/** Whether the last character of the element's text is on screen where it can be read. */
const endIsSeen = (el: Element) => {
  // Of a letter behind an ellipsis the browser gives the ellipsis's place: the name must fit.
  if (el.scrollWidth > el.clientWidth) return false
  const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let last: Text | undefined
  while (texts.nextNode()) last = texts.currentNode as Text
  if (!last) return false
  const range = document.createRange()
  range.setStart(last, last.length - 1)
  range.setEnd(last, last.length)
  const at = range.getBoundingClientRect()
  const hit = document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2)
  return at.width > 0 && at.right <= window.innerWidth && !!hit && (el === hit || el.contains(hit))
}

/** The bar holds its parts: nothing past its edges, the words at least `minWords` px wide. */
const expectTidy = async (panel: Page, bar: Locator, minWords: number, host = LONG) => {
  const box = (await bar.boundingBox())!
  const words = (await bar.locator('.browser-bar__site').boundingBox())!
  expect(words.width).toBeGreaterThanOrEqual(minWords)
  for (const part of await bar.locator('.browser-bar__site, button, select').all()) {
    const b = (await part.boundingBox())!
    expect(b.x).toBeGreaterThanOrEqual(box.x - 1)
    expect(b.x + b.width).toBeLessThanOrEqual(box.x + box.width + 1)
  }
  // Every site name in the bar is whole, to its last character: nothing is cut or out of sight.
  const name = host
  for (const host of await bar.locator('.browser-bar__host').all()) {
    await expect(host).toHaveAttribute('title', name)
    await expect(host).toHaveText(name)
    expect(await host.evaluate(endIsSeen)).toBe(true)
  }
  // And the panel does not scroll sideways.
  expect(
    await panel.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0)
}

/** Open a page of `host` (mapped to the loopback site), ask about it, wait for the card. */
const askOn = async (host: string, width: number) => {
  site = await startSite()
  ext = await launchExtension({
    granted: true,
    args: [`--host-resolver-rules=MAP ${host} 127.0.0.1`],
  })
  const origin = `http://${host}:${new URL(site.origin).port}`
  leaked = []
  await guardNetwork(ext, { ...site, origin }, leaked)
  const page = await ext.context.newPage()
  await page.goto(`${origin}/page/lamp`)
  const tabId = await ext.worker.evaluate(
    async (url) => (await chrome.tabs.query({})).find((t) => t.url === url)!.id!,
    page.url(),
  )
  await scripted(
    ext,
    callsInTurn([{ name: 'page_snapshot', args: () => ({ tabId }) }], () => 'Read it.'),
  )
  const panel = await openPanel(ext)
  await panel.setViewportSize({ width, height: 800 })
  await send(panel, 'What is on this page?')
  await expect(allowOnce(panel)).toBeVisible()
  return { panel, page }
}

test('a medium site name in the 400 px panel: the words are not squeezed beside the button', async () => {
  // "Always allow on northwind.example" beside the words left them ~120 px: a column of a word or
  // two a line. Now the button takes the next line.
  const host = 'northwind.example'
  const { panel } = await askOn(host, 400)
  const asking = panel.getByTestId('site-asking')
  await expect(asking).toBeVisible()
  await expectTidy(panel, asking, 250, host)
})

for (const width of [360, 320])
  test(`a long site name in a ${width} px panel: shown whole, the words keep their width`, async () => {
    const { panel, page } = await askOn(LONG, width)

    // While the card waits: why it asks, and "Always allow on <site>".
    const asking = panel.getByTestId('site-asking')
    await expect(asking).toBeVisible()
    await expect(asking.getByRole('button')).toHaveText(`Always allow on ${LONG}`)
    await expectTidy(panel, asking, 200)
    await allowOnce(panel).click()
    await expect(asking).toHaveCount(0)

    // The tab's own bar: "Agent on <site>" and its rule.
    const bar = panel.getByTestId('site-bar')
    await page.bringToFront()
    await expect(bar).toBeVisible()
    await expect(bar).toContainText(`Agent on ${LONG}`)
    await expectTidy(panel, bar, 150)
  })
