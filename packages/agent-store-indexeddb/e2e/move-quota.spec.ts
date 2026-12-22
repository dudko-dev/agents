// A device that really fills up while the move runs, in a real Chromium: the quota of the origin is
// lowered with the DevTools protocol (`Storage.overrideQuotaForOrigin`) to a little above what the
// old data takes, while `navigator.storage.estimate()` - which does not see the override - still
// says there is room, so the check before the bump passes (an estimate is only an estimate) and a
// WRITE fails part way.
//
// Needs a persistent browser context: the default one of the fixtures keeps IndexedDB in memory,
// where the override is not enforced. And data that does not compress: the browser compresses what
// it stores, and a megabyte of one letter takes a few kilobytes of quota.
//
// What it holds: the failure is the package's `MoveNoRoom` (`ranOut`) - not an AbortError or a
// message nobody can act on - and with `discard` the space the partial new store took is given back,
// so that the app, on the old data it falls back to, can save.
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ORIGIN, serve } from '../tool/serve.ts'

const PREINSTALLED = '/opt/pw-browsers/chromium'
const executablePath =
  process.env.DUDKO_STORE_CHROME || (existsSync(PREINSTALLED) ? PREINSTALLED : undefined)

const MB = 1024 * 1024

/**
 * A persistent context of its own, in two runs of the browser on the same profile: the first writes
 * the old data (`seed`), the second runs the move. The browser keeps how much room is left for a
 * few seconds once it has asked (IndexedDB's own cache), so a limit set after the data was written
 * in the SAME run is not seen by the writes that follow; a new run asks again.
 */
const withDevice = async (
  seed: (page: Page) => Promise<void>,
  body: (d: {
    page: Page
    usage: () => Promise<number>
    limit: (bytes: number) => Promise<void>
  }) => Promise<void>,
): Promise<void> => {
  const dir = mkdtempSync(join(tmpdir(), 'move-quota-'))
  const run = async (use: (page: Page, context: BrowserContext) => Promise<void>) => {
    const context = await chromium.launchPersistentContext(dir, {
      ...(executablePath ? { executablePath } : {}),
      args: process.getuid?.() === 0 ? ['--no-sandbox'] : [],
    })
    try {
      await serve(context)
      const page = await context.newPage()
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
      await page.goto(`${ORIGIN}/move.html`)
      await page.waitForFunction(() => (globalThis as { __ready?: boolean }).__ready === true)
      await use(page, context)
      expect(errors, 'errors in the page').toEqual([])
    } finally {
      await context.close()
    }
  }
  try {
    await run((page) => seed(page))
    await run(async (page, context) => {
      const cdp = await context.newCDPSession(page)
      await body({
        page,
        // The browser counts an origin's usage once something reads its databases: read them first.
        usage: async () => {
          await page.evaluate(() => __next.readOldData())
          return (await cdp.send('Storage.getUsageAndQuota', { origin: ORIGIN })).usage
        },
        limit: async (bytes) => {
          await cdp.send('Storage.overrideQuotaForOrigin', { origin: ORIGIN, quotaSize: bytes })
        },
      })
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Wait until `read()` answers a value for which `ok` holds (the quota's accounting is not instant). */
const settle = async (read: () => Promise<number>, ok: (n: number) => boolean): Promise<number> => {
  let last = await read()
  for (let i = 0; i < 40 && !ok(last); i += 1) {
    await new Promise((r) => setTimeout(r, 250))
    last = await read()
  }
  return last
}

const seedBig = async (page: Page): Promise<void> => {
  await page.evaluate(async () => {
    await __old.seed()
    // 6 MB of workspace file the move must copy (as a blob), on top of the small seed.
    await __old.mutate.addRandomFile('/random.bin', 6)
  })
}

test.describe('the quota runs out while the data is moved', () => {
  test('MoveNoRoom (ranOut) and with discard the space comes back: the app can save on the old data', async () => {
    await withDevice(seedBig, async ({ page, usage, limit }) => {
      const before = await settle(usage, (n) => n > 6 * MB)
      // Four megabytes of room above what the old data takes: the copy needs about six.
      await limit(before + 2 * MB)

      const out = await page.evaluate(async () => {
        const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
        let discarded = 0
        const failed = await __lib.t.attempt(() =>
          // No `estimate` given: this browser's own says there is room (it does not see the limit).
          __lib.move.moveFromIdb({
            backend,
            parseSkill: __old.parseSkillMarkdown,
            discard: async () => {
              discarded += 1
              await backend.close()
              await __lib.IndexedDbStorage.deleteDatabase('agent-app-store')
            },
          }),
        )
        return { failed, discarded, databases: (await indexedDB.databases()).map((d) => d.name) }
      })
      expect(out.failed.error?.name, JSON.stringify(out.failed).slice(0, 300)).toBe('MoveNoRoom')
      expect(out.failed.error.message).toMatch(/ran out of room.*removed/)
      expect(out.discarded).toBe(1)
      expect(out.databases).not.toContain('agent-app-store')

      // The space is given back (to what the old data takes, and a little for the empty database)...
      const after = await settle(usage, (n) => n <= before + 512 * 1024)
      expect(after, `usage ${after} after, ${before} before`).toBeLessThanOrEqual(
        before + 512 * 1024,
      )
      // ...so the app, on the old data the next release falls back to, can save a 2 MB chat.
      const saved = await page.evaluate(() =>
        __lib.t.attempt(() => __next.mutate.addBigChat('after-failure', 2)),
      )
      expect(saved.error, JSON.stringify(saved)).toBeUndefined()
    })
  })

  test('without discard what was moved stays, and it is what took the room: the cost of not giving it back', async () => {
    await withDevice(seedBig, async ({ page, usage, limit }) => {
      const before = await settle(usage, (n) => n > 6 * MB)
      await limit(before + 2 * MB)
      const out = await page.evaluate(async () => {
        const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
        const failed = await __lib.t.attempt(() =>
          __lib.move.moveFromIdb({ backend, parseSkill: __old.parseSkillMarkdown }),
        )
        return { failed }
      })
      expect(out.failed.error?.name).toBe('MoveNoRoom')
      expect(out.failed.error.message).not.toMatch(/removed/)
      // What the move wrote stays: the usage is well above the old data's alone.
      const after = await settle(usage, (n) => n > before + MB)
      expect(after).toBeGreaterThan(before + MB)
      // The host that does not pass `discard` must free the space itself before the app saves; the
      // move is the one thing that wrote it, and a new database is what `discard` of the app does.
      await page.evaluate(() => __lib.IndexedDbStorage.deleteDatabase('agent-app-store'))
      const freed = await settle(usage, (n) => n <= before + 512 * 1024)
      expect(freed).toBeLessThanOrEqual(before + 512 * 1024)
    })
  })
})
