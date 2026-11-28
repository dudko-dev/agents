import { expect, test, type Page } from '@playwright/test'
import { startPageServer, type IPageServer } from './page-server.ts'
import type { SessionPageApi } from './fixtures/session-page.ts'

/**
 * The core's session lock with the REAL Web Locks API (`navigator.locks`, `query()` included):
 * a tab that only follows a session must never look like a run of it to the tab that runs. The
 * page is a test-only fixture (`fixtures/session-page.ts`, bundled and served on loopback while
 * the test runs); two pages of one context are two tabs of one origin.
 */

let site: IPageServer

test.beforeAll(async () => {
  site = await startPageServer('session-page.ts')
})

test.afterAll(async () => {
  await site.close()
})

const open = async (page: Page) => {
  await page.goto(site.url)
  await expect(page.locator('#status')).toHaveText('ready')
}

const call = <K extends keyof SessionPageApi>(
  page: Page,
  name: K,
  ...args: Parameters<SessionPageApi[K]>
) =>
  page.evaluate(
    ([n, a]) => {
      const api = (
        window as unknown as { sessionPage: Record<string, (...x: unknown[]) => unknown> }
      ).sessionPage
      return api[n as string](...(a as unknown[]))
    },
    [name, args] as const,
  ) as Promise<Awaited<ReturnType<SessionPageApi[K]>>>

test("a tab that follows the session takes no lock: two runs in a row with 'fail' both go", async ({
  context,
}) => {
  const a = await context.newPage()
  const b = await context.newPage()
  await open(a)
  await open(b)
  await call(b, 'watch')
  // B follows and holds nothing (no lock, shared or exclusive): what A's `query()` sees.
  await b.waitForTimeout(300)
  expect(await call(a, 'held')).toEqual([])

  for (const goal of ['first', 'second']) {
    const result = await call(a, 'run', goal, 'fail')
    expect(result, `${goal}: no SessionBusyError while B only follows`).toEqual({
      final: 'the answer',
    })
  }
  const types = await call(a, 'events')
  expect(types).not.toContain('session.busy')
  expect(types.filter((t) => t === 'run.start')).toHaveLength(2)
  // Between runs nobody holds the session.
  expect(await call(a, 'held')).toEqual([])
  // B is idle again: nothing of A's runs is left running in its view.
  await expect.poll(async () => (await call(b, 'seen')).running).toBe(false)
})
