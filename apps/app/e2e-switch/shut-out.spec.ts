/**
 * A window of the release before that is left open over the move: its databases are raised, so it
 * is shut out. The service worker of the build with the switch loads it again once the window says
 * that it may be (`switch/which-build.ts`), and never where it says nothing. With real service
 * workers, over a server that serves first the release before and then this build.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '../e2e/test.ts'
import type { BrowserContext, Page } from '@playwright/test'
import { connectGoogle, mockGemini, plan, type GeminiCall } from '../e2e/providers.ts'
import { serveBuilds } from './builds.ts'

test.use({ serviceWorkers: 'allow' })

const script = (c: GeminiCall) => {
  if (c.stage === 'planner') return plan('Answer')
  if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
  return { text: 'About alpha.' }
}

/** A release from before pages could say which build they are (#682), where its build is. */
const SILENT = process.env.SWITCH_SILENT_DIST

/** A window that does not load itself again when its databases are raised: it only lets them go. */
const staysOpen = () => {
  Object.defineProperty(IDBDatabase.prototype, 'onversionchange', {
    configurable: true,
    get: () => null,
    set(this: IDBDatabase) {
      this.addEventListener('versionchange', () => this.close())
    },
  })
}

/** How often the page has been loaded from now on (a route of the app taken is not a load). */
const loads = (page: Page) => {
  const count = { n: 0 }
  page.on('load', () => count.n++)
  return count
}

const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })

const send = async (page: Page, text: string) => {
  await box(page).fill(text)
  await page.getByRole('button', { name: 'Send', exact: true }).click()
}

/** A window of the release at `dist` with one chat, left open. */
const leftOpen = async (context: BrowserContext, dist: string | undefined) => {
  if (dist && !existsSync(join(dist, 'index.html'))) throw new Error(`no build at ${dist}`)
  const served = { build: 'before' as 'before' | 'switch' }
  const server = await serveBuilds(() => served.build, dist)
  const old = await context.newPage()
  await old.addInitScript(staysOpen)
  await mockGemini(old, script)
  await old.goto(server.url)
  await old.evaluate(() => navigator.serviceWorker.ready)
  await connectGoogle(old)
  await old.getByRole('button', { name: 'Start chatting' }).click()
  await send(old, 'Tell me about alpha')
  await expect(old.locator('.awr-msg--assistant').last()).toContainText('About alpha.')
  await expect(old.locator('.awr-msg.is-pending')).toHaveCount(0)
  await old.waitForFunction(() => navigator.serviceWorker.controller !== null)
  await old.evaluate(() => Object.assign(window, { stale: true }))
  /** Whether the window is still the page it was. */
  const stale = () => old.evaluate(() => 'stale' in window).catch(() => 'the page is being loaded')
  /** The build with the switch is deployed, and a tab of it moves the data. */
  const deploy = async () => {
    served.build = 'switch'
    const next = await context.newPage()
    await mockGemini(next, script)
    await next.goto(server.url)
    await expect(next.getByText('About alpha.').first()).toBeVisible()
    return next
  }
  return { old, server, served, stale, deploy }
}

/** A page of the build with the switch asks the worker about the other windows now. */
const askAbout = (page: Page) =>
  page.evaluate(() => navigator.serviceWorker.controller?.postMessage({ type: 'reload-shut-out' }))

/** Longer than a window has to answer the worker. */
const PAST_ASKING = 13_000

test('a window of the live release is loaded again, with the data, once nothing of it would be lost', async ({
  context,
}) => {
  const { old, server, stale, deploy } = await leftOpen(context, undefined)
  try {
    // Unsent text: neither the release itself nor the worker loads it again.
    await box(old).fill('half a thought')
    const next = await deploy()
    await old.waitForTimeout(PAST_ASKING)
    expect(await stale()).toBe(true)
    await expect(box(old)).toHaveValue('half a thought')

    await box(old).fill('')
    // Asked again by the page's own clock: nobody tells the worker here.
    await expect.poll(stale, { timeout: 60_000 }).toBe(false)
    await expect(old.getByText('About alpha.').first()).toBeVisible()
    // Once: neither window of this build is loaded again, also when another one of it starts
    // and asks.
    const again = [loads(old), loads(next)]
    const cdp = await context.newCDPSession(next)
    await cdp.send('ServiceWorker.enable')
    await cdp.send('ServiceWorker.stopAllWorkers')
    const third = await context.newPage()
    await mockGemini(third, script)
    await third.goto(server.url)
    await expect(third.getByText('About alpha.').first()).toBeVisible()
    await third.waitForTimeout(PAST_ASKING)
    expect(again.map((c) => c.n)).toEqual([0, 0])
  } finally {
    server.close()
  }
})

test('a window that cannot say is never loaded again: it says it could not save, and at its next load that it is out of date', async ({
  context,
}) => {
  test.skip(!SILENT, 'no build of a release without the answer given')
  const { old, server, served, stale, deploy } = await leftOpen(context, SILENT)
  try {
    // Unsent text: the release itself does not take the update, which would load it again.
    await box(old).fill('and about bravo')
    const next = await deploy()
    await askAbout(next)
    await old.waitForTimeout(PAST_ASKING)
    expect(await stale()).toBe(true)

    await old.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(old.locator('.awr-unsaved')).toHaveAttribute('data-reason', 'outdated')
    expect(await stale()).toBe(true)

    // Loaded by the person while this release is still what the server gives.
    served.build = 'before'
    old.on('dialog', (dialog) => void dialog.accept())
    await old.reload()
    await expect(old.getByTestId('outdated')).toBeVisible()

    served.build = 'switch'
    await old.reload()
    await expect(old.getByText('About alpha.').first()).toBeVisible()
  } finally {
    server.close()
  }
})
