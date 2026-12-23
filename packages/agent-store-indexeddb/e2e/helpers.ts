import { test as base, expect, type BrowserContext, type Page } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ORIGIN, serve } from '../tool/serve.ts'

export { expect, ORIGIN }

const open = async (context: BrowserContext, errors: string[], path = '/'): Promise<Page> => {
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`)
  })
  await page.goto(`${ORIGIN}${path}`)
  await page.waitForFunction(() => (globalThis as { __ready?: boolean }).__ready === true)
  return page
}

interface Fixtures {
  /** A page of a fresh browser context (a fresh IndexedDB) running the package's code. */
  app: Page
  /** Another page of the same context: another tab of the same origin. */
  tab: () => Promise<Page>
  /** Errors the pages raised that nothing handled: a test ends with none. */
  pageErrors: string[]
  /**
   * A page that also runs the PREVIOUS release's storage code (`__old`) and the NEXT release's
   * (`__next`) beside the package's own (`web/legacy/entry.ts`): the move's tests.
   */
  lab: Page
  /** Another page of the lab's context. */
  labTab: () => Promise<Page>
  /**
   * A page that runs the app's stores on the ports (`apps/app/src/storage`) beside the core's own
   * stores they stand for (`web/adapters/entry.ts`, `__ad`): the differential tests.
   */
  adapters: Page
  /** Another page (tab) of the adapters' context. */
  adaptersTab: () => Promise<Page>
}

export const test = base.extend<Fixtures>({
  // WebKit keeps no Blob in the IndexedDB of an ephemeral context (the voice clips are Blobs): a
  // profile on disk there.
  context: async ({ browserName, context, playwright }, use) => {
    if (browserName !== 'webkit') return use(context)
    const profile = mkdtempSync(join(tmpdir(), 'webkit-'))
    const kept = await playwright.webkit.launchPersistentContext(profile)
    try {
      await use(kept)
    } finally {
      await kept.close()
      rmSync(profile, { recursive: true, force: true })
    }
  },
  pageErrors: [
    async ({}, use) => {
      const errors: string[] = []
      await use(errors)
      // An unhandled rejection or a console error in a page is a bug of the code under test.
      expect(errors, 'errors in the page').toEqual([])
    },
    { auto: true },
  ],
  app: async ({ context, pageErrors }, use) => {
    await serve(context)
    await use(await open(context, pageErrors))
  },
  tab: async ({ context, pageErrors, app }, use) => {
    void app
    await use(() => open(context, pageErrors))
  },
  lab: async ({ context, pageErrors }, use) => {
    await serve(context)
    await use(await open(context, pageErrors, '/move.html'))
  },
  labTab: async ({ context, pageErrors, lab }, use) => {
    void lab
    await use(() => open(context, pageErrors, '/move.html'))
  },
  adapters: async ({ context, pageErrors }, use) => {
    await serve(context)
    await use(await open(context, pageErrors, '/adapters.html'))
  },
  adaptersTab: async ({ context, pageErrors, adapters }, use) => {
    void adapters
    await use(() => open(context, pageErrors, '/adapters.html'))
  },
})
