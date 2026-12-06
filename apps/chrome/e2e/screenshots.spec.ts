import { expect, test, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { launchExtension, startSite, type Extension, type Site } from './extension.ts'
import {
  allowOnce,
  callsInTurn,
  chatOf,
  guardNetwork,
  lastAnswer,
  openPanel,
  openSettings,
  PANEL_SIZE,
  scripted,
  send,
  setSiteRule,
} from './panel.ts'

/**
 * The README's screenshots, written only when `CHROME_SCREENSHOTS=<dir>` names a folder (skipped
 * otherwise): the unpacked extension at twice the pixels, a sample shop page on loopback
 * (`pages/lamp.html`), the side panel asking before it reads the page, its answer, and Settings →
 * Browser. Gemini is scripted, the key a dummy (`connectGoogle`), every other request aborted -
 * nothing leaves the machine. `scripts/screenshots.mjs` runs this, puts the page and the panel
 * side by side and quantizes the PNGs into `docs/screenshots/`.
 */

const DIR = process.env.CHROME_SCREENSHOTS
test.skip(!DIR, 'set CHROME_SCREENSHOTS=<dir> to write the screenshots')

/** The page's tab next to the panel: a laptop's window less the panel. */
const PAGE_SIZE = { width: 880, height: PANEL_SIZE.height }

/** The sample shop's name in the pictures: Chromium maps it to the loopback site. */
const SHOP = 'shop.test'

const ANSWER = [
  'Yes. At **800 lm** with five levels it is bright enough for reading at a desk, and the',
  'colour goes from warm to cool (2700-5000 K), so the evening light can be calmer.',
  '',
  'It costs **$89.00**: USB-C powered (9 W), a 48 cm arm, a 2-year warranty.',
].join('\n')

/**
 * The panel's clock, pinned (`clock.setFixedTime`: timers still run): the chat stamps each event
 * with `Date.now()` and draws durations from the stamps, so every run shows the same ones.
 */
const T0 = Date.UTC(2026, 0, 5, 10, 0, 0)

/** The tool-call row shows the tab's id, which Chrome numbers anew in every run: shown as 1042. */
const pinTabId = (panel: Page, tabId: number) =>
  panel.evaluate((id) => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode())
      if (n.nodeValue?.includes(`"tabId":${id}`))
        n.nodeValue = n.nodeValue.replaceAll(`"tabId":${id}`, '"tabId":1042')
  }, tabId)

let ext: Extension
let site: Site
let leaked: string[]

test.afterEach(async () => {
  await ext?.close()
  await site?.close()
  expect(leaked).toEqual([])
})

test('the side panel on a page: the consent card, the answer, Settings → Browser', async () => {
  const dir = DIR!
  mkdirSync(dir, { recursive: true })
  site = await startSite()
  ext = await launchExtension({
    granted: true,
    deviceScaleFactor: 2,
    args: [`--host-resolver-rules=MAP ${SHOP} 127.0.0.1`],
  })
  const shop = `http://${SHOP}:${new URL(site.origin).port}`
  leaked = []
  await guardNetwork(ext, { ...site, origin: shop }, leaked)

  const page = await ext.context.newPage()
  await page.setViewportSize(PAGE_SIZE)
  await page.goto(`${shop}/page/lamp`)
  const tabId = await ext.worker.evaluate(
    async (url) => (await chrome.tabs.query({})).find((t) => t.url === url)!.id!,
    page.url(),
  )
  await scripted(
    ext,
    callsInTurn([{ name: 'page_snapshot', args: () => ({ tabId }) }], () => ANSWER),
  )

  const panel = await openPanel(ext)
  // Everything up to the card happens "at" T0; the card waits 2 s; the person allows it at 2.6 s.
  await panel.clock.setFixedTime(T0)
  await send(panel, 'Is this lamp bright enough for reading? What does it cost?')
  // The card before the agent reads the page: the tool, the site, the tab.
  await expect(allowOnce(panel)).toBeVisible()
  await expect(chatOf(panel)).toContainText('Arc desk lamp')
  await panel.clock.setFixedTime(T0 + 2_000)
  await panel.waitForTimeout(1_500) // the composer's running time ticks once a second
  await pinTabId(panel, tabId)
  await panel.mouse.move(0, 0)
  await panel.screenshot({ path: join(dir, 'chrome-consent.png'), animations: 'disabled' })

  await panel.clock.setFixedTime(T0 + 2_600)
  await allowOnce(panel).click()
  await expect(lastAnswer(panel)).toContainText('It costs $89.00')
  await pinTabId(panel, tabId)
  await panel.mouse.move(0, 0)
  await panel.screenshot({ path: join(dir, 'panel-answer.png'), animations: 'disabled' })
  await page.screenshot({ path: join(dir, 'page.png'), animations: 'disabled' })

  // Settings → Browser with the shop's rule in the list (as "Always allow on" leaves it).
  await setSiteRule(ext, SHOP, 'allow')
  await openSettings(panel, 'Browser')
  await expect(panel.getByRole('heading', { name: 'Page access' })).toBeVisible()
  await panel.mouse.move(0, 0)
  await panel.screenshot({ path: join(dir, 'chrome-settings.png'), animations: 'disabled' })
})
