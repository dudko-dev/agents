import { expect, type Page } from '@playwright/test'
// Runs in the light DOM and in a shadow root (the `shadow` project): `./test.ts`.
import { test } from './test.ts'
import { startPageServer, type IPageServer } from './page-server.ts'
import type { ArmedPageApi } from './fixtures/armed-page.ts'

/**
 * guard: the armed "yes" of an MCP App's prompts (`ArmedButton`) counts a press only while nothing
 * covers it - asked of the WHOLE page: from the document, a button inside a shadow root is its host,
 * so the check goes down through open shadow roots (`deepElementFromPoint`) and asks whether the
 * button contains what is on top (`composedContains`). A cover of the page (outside the shadow
 * root) and one in the button's own root both disarm it; taken away, it arms again.
 * (`fixtures/armed-page.ts`; both projects.)
 */

let site: IPageServer
test.beforeAll(async () => {
  site = await startPageServer('armed-page.ts')
})
test.afterAll(async () => {
  await site.close()
})

const call = <K extends keyof ArmedPageApi>(page: Page, name: K, ...args: unknown[]) =>
  page.evaluate(
    ([n, a]) =>
      (
        (window as unknown as { armedPage: Record<string, (...x: unknown[]) => unknown> })
          .armedPage[n as string] as (...x: unknown[]) => unknown
      )(...(a as unknown[])),
    [name, args] as const,
  ) as Promise<ReturnType<ArmedPageApi[K]>>

test('guard armed: a cover of the page or of its own root disarms it; uncovered it arms again', async ({
  page,
}) => {
  await page.goto(site.url)
  await expect(page.locator('#status')).toHaveText('ready')
  const allow = page.getByRole('button', { name: 'Allow' })
  // Shown and still for 500 ms: armed, and a press counts.
  await expect(allow).not.toHaveAttribute('aria-disabled', 'true')
  const box = (await allow.boundingBox())!
  const at = [box.x + box.width / 2, box.y + box.height / 2] as const
  await page.mouse.click(...at)
  expect(await call(page, 'presses')).toBe(1)
  for (const which of ['page', 'root'] as const) {
    await call(page, 'cover', which)
    // Covered: disarmed (whatever lies on top, in the page or in its own root).
    await expect(allow, which).toHaveAttribute('aria-disabled', 'true')
    // A press that reaches it anyway (dispatched past the cover: its pointerdown, then its click)
    // does nothing.
    await allow.dispatchEvent('pointerdown')
    await allow.dispatchEvent('click', { detail: 1 })
    expect(await call(page, 'presses'), which).toBe(1)
    await call(page, 'cover', 'none')
    await expect(allow, `${which}, uncovered`).not.toHaveAttribute('aria-disabled', 'true')
  }
  await page.mouse.click(...at)
  expect(await call(page, 'presses')).toBe(2)
})
