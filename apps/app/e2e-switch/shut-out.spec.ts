/**
 * A window of the release before that is left open over the move: its databases are raised, so it
 * is shut out. The service worker of the build with the switch loads it again. With real service
 * workers, over a server that serves first the release before and then this build.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '../e2e/test.ts'
import type { Page } from '@playwright/test'
import { connectGoogle, mockGemini, plan, type GeminiCall } from '../e2e/providers.ts'
import { serveBuilds } from './builds.ts'

test.use({ serviceWorkers: 'allow' })

const script = (c: GeminiCall) => {
  if (c.stage === 'planner') return plan('Answer')
  if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
  return { text: 'About alpha.' }
}

/** The releases a window may still run when the switch is deployed, by where their build is. */
const RELEASES = [
  ['the live release', process.env.SWITCH_OLD_DIST],
  ['an older release', process.env.SWITCH_OLDER_DIST],
] as const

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

for (const [name, dist] of RELEASES) {
  test(`a window of ${name} left open over the move is loaded again, with the data`, async ({
    context,
  }) => {
    test.skip(name === 'an older release' && !dist, 'no build of an older release given')
    if (dist && !existsSync(join(dist, 'index.html'))) throw new Error(`no build at ${dist}`)
    let serving: 'before' | 'switch' = 'before'
    const server = await serveBuilds(() => serving, dist)
    try {
      const old = await context.newPage()
      await old.addInitScript(staysOpen)
      await mockGemini(old, script)
      await old.goto(server.url)
      await old.evaluate(() => navigator.serviceWorker.ready)
      await connectGoogle(old)
      await old.getByRole('button', { name: 'Start chatting' }).click()
      await old.getByRole('textbox', { name: 'Message' }).fill('Tell me about alpha')
      await old.getByRole('button', { name: 'Send', exact: true }).click()
      await expect(old.locator('.awr-msg--assistant').last()).toContainText('About alpha.')
      await expect(old.locator('.awr-msg.is-pending')).toHaveCount(0)
      await old.waitForFunction(() => navigator.serviceWorker.controller !== null)
      await old.evaluate(() => Object.assign(window, { stale: true }))
      const stale = () =>
        old.evaluate(() => 'stale' in window).catch(() => 'the page is being loaded')

      serving = 'switch'
      const next = await context.newPage()
      await mockGemini(next, script)
      await next.goto(server.url)
      await expect(next.getByText('About alpha.').first()).toBeVisible()

      // Loaded again by the worker, into the build that reads the new store.
      await expect.poll(stale, { timeout: 30_000 }).toBe(false)
      await expect(old.getByText('About alpha.').first()).toBeVisible()
      // Once: neither window of this build is loaded again, also when another one of it starts
      // and asks. Longer than a window has to answer.
      const again = [loads(old), loads(next)]
      // A worker the browser has stopped and started again remembers no window: each is asked.
      const cdp = await context.newCDPSession(next)
      await cdp.send('ServiceWorker.enable')
      await cdp.send('ServiceWorker.stopAllWorkers')
      const third = await context.newPage()
      await mockGemini(third, script)
      await third.goto(server.url)
      await expect(third.getByText('About alpha.').first()).toBeVisible()
      await third.waitForTimeout(13_000)
      expect(again.map((c) => c.n)).toEqual([0, 0])
    } finally {
      server.close()
    }
  })
}
