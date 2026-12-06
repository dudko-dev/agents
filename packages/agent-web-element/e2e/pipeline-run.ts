import { expect, type Page } from '@playwright/test'

/**
 * The browser scenario of a binding's pipeline run shown in `<dd-pipeline-editor>` - the Vue,
 * Angular and Svelte packages' e2e import it from here (the element owns the editor). Their
 * TEST-ONLY pages all have the same parts: the editor `#editor` (the definition as its `value`,
 * the binding's snapshot as its `state`), buttons `#run`, `#pause`, `#resume`, a note `#note`, and
 * `#status`, `#paused`, `#held`, `#answer`; the run is scripted (`runNode`): a node answers when
 * the test calls `window.finish(id)`, and `window.requests` keeps what each node was asked.
 *
 * A run, the first node live on its card, a pause that holds the second, a resume with a note that
 * reaches it, the run done - and the page at 1280 and 320 px with no sideways scroll (saved as
 * `bindings-<framework>-<width>.png` in `BINDINGS_RENDERS` when that is set).
 */
export const pipelineRunScenario = async (page: Page, framework: string): Promise<void> => {
  const card = (name: string) => page.locator('#editor .awr-pnode', { hasText: name })
  await expect(page.locator('#editor .awr-pnode')).toHaveCount(2)
  await expect(page.locator('#status')).toHaveText('idle')
  await expect(card('Writer')).toHaveAttribute('data-status', 'idle')

  await page.locator('#run').click()
  await expect(page.locator('#status')).toHaveText('running')
  await expect(card('Writer')).toHaveAttribute('data-status', 'running')
  await expect.poll(() => page.evaluate(() => Object.keys(window.requests))).toEqual(['writer'])

  await page.locator('#pause').click()
  await expect(page.locator('#paused')).toHaveText('paused')
  await page.evaluate(() => window.finish('writer'))
  await expect(card('Writer')).toHaveAttribute('data-status', 'done')
  await expect(page.locator('#held')).toHaveText('reviewer')
  // Held at the pause: the reviewer has not started.
  expect(await page.evaluate(() => Object.keys(window.requests))).toEqual(['writer'])

  await renders(page, framework)

  await page.locator('#note').fill('Use British spelling.')
  await page.locator('#resume').click()
  await expect(page.locator('#paused')).toHaveText('')
  await expect(card('Reviewer')).toHaveAttribute('data-status', 'running')
  expect(await page.evaluate(() => window.requests.reviewer)).toMatch(/Use British spelling\.$/)
  await page.evaluate(() => window.finish('reviewer'))
  await expect(page.locator('#status')).toHaveText('done')
  await expect(page.locator('#answer')).toHaveText('reviewer done')
  await expect(card('Reviewer')).toHaveAttribute('data-status', 'done')
  await expect(page.locator('#held')).toHaveText('')
}

const renders = async (page: Page, framework: string): Promise<void> => {
  const dir = process.env.BINDINGS_RENDERS
  const before = page.viewportSize()
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expect
      .poll(
        () =>
          page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          ),
        { message: `no sideways scroll at ${width} px` },
      )
      .toBeLessThanOrEqual(0)
    if (dir)
      await page.screenshot({ path: `${dir}/bindings-${framework}-${width}.png`, fullPage: true })
  }
  if (before) await page.setViewportSize(before)
}

declare global {
  interface Window {
    finish: (id: string) => void
    requests: Record<string, string>
  }
}
