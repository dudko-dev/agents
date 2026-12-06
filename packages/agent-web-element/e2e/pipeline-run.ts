import { expect, type Page } from '@playwright/test'

/**
 * The browser scenario of a binding's pipeline run driven from `<dd-pipeline-editor>`'s own run bar
 * - the Vue, Angular and Svelte packages' e2e import it from here (the element owns the editor).
 * Their TEST-ONLY pages are alike: the editor `#editor` with the definition as its `value` and the
 * binding's controller as its `controller`, and nothing else - no controls of their own. The run
 * is scripted (`runNode`): a node answers when the test calls `window.finish(id)`, and
 * `window.requests` keeps what each node was asked.
 *
 * Through the bar: a request and Run, the first node live on its card, Pause - the status badge
 * says Pausing, then Paused before the held node, which has not started - a note in "Message to
 * the run" and Resume, which delivers it, the run done with its answer in the results. The page at
 * 1280 and 320 px, light and dark, with no sideways scroll (saved as
 * `bindings-<framework>[-dark]-<width>.png` in `BINDINGS_RENDERS` when that is set).
 */
export const pipelineRunScenario = async (page: Page, framework: string): Promise<void> => {
  const editor = page.locator('#editor')
  const card = (name: string) => editor.locator('.awr-pnode', { hasText: name })
  const status = editor.locator('.awr-pipeline__status')
  const button = (name: string) => editor.getByRole('button', { name, exact: true })
  await expect(editor.locator('.awr-pnode')).toHaveCount(2)
  await expect(card('Writer')).toHaveAttribute('data-status', 'idle')
  // The run bar is the editor's: no status before a run.
  await expect(editor.getByRole('group', { name: 'Run the pipeline' })).toBeVisible()
  await expect(status).toHaveCount(0)

  await editor.getByLabel('Request', { exact: true }).fill('Go')
  await button('Run').click()
  await expect(status).toHaveAttribute('data-tone', 'running')
  await expect(card('Writer')).toHaveAttribute('data-status', 'running')
  await expect.poll(() => page.evaluate(() => Object.keys(window.requests))).toEqual(['writer'])

  await button('Pause').click()
  await expect(status).toHaveAttribute('data-tone', 'pausing')
  await expect(status).toHaveText('Pausing…')
  await page.evaluate(() => window.finish('writer'))
  await expect(card('Writer')).toHaveAttribute('data-status', 'done')
  await expect(status).toHaveAttribute('data-tone', 'paused')
  await expect(status).toHaveText('Paused before Reviewer')
  // Held at the pause: the reviewer has not started.
  expect(await page.evaluate(() => Object.keys(window.requests))).toEqual(['writer'])
  // The note field has the focus Pause had.
  const note = editor.getByLabel('Message to the run', { exact: true })
  await expect(note).toBeFocused()

  await renders(page, framework)

  await note.fill('Use British spelling.')
  await button('Resume').click()
  await expect(status).toHaveAttribute('data-tone', 'running')
  await expect(note).toHaveCount(0)
  await expect(card('Reviewer')).toHaveAttribute('data-status', 'running')
  expect(await page.evaluate(() => window.requests.reviewer)).toMatch(/Use British spelling\.$/)
  await page.evaluate(() => window.finish('reviewer'))
  await expect(status).toHaveAttribute('data-tone', 'done')
  await expect(status).toHaveText('Finished')
  await expect(editor.locator('.awr-pipeline__results')).toContainText('reviewer done')
  await expect(card('Reviewer')).toHaveAttribute('data-status', 'done')
  await expect(button('Run')).toBeVisible()
}

const renders = async (page: Page, framework: string): Promise<void> => {
  const dir = process.env.BINDINGS_RENDERS
  const before = page.viewportSize()
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 900 })
      await expect
        .poll(
          () =>
            page.evaluate(
              () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
            ),
          { message: `no sideways scroll at ${width} px (${scheme})` },
        )
        .toBeLessThanOrEqual(0)
      // Both cards inside the canvas: it fitted the graph again for this width.
      await expect
        .poll(() =>
          page.evaluate(() => {
            const root = document.getElementById('editor')!.shadowRoot!
            const c = root.querySelector('.awr-canvas')!.getBoundingClientRect()
            return [...root.querySelectorAll('.awr-canvas__node')].every((n) => {
              const r = n.getBoundingClientRect()
              return (
                r.left >= c.left && r.right <= c.right && r.top >= c.top && r.bottom <= c.bottom
              )
            })
          }),
        )
        .toBe(true)
      const name = `bindings-${framework}${scheme === 'dark' ? '-dark' : ''}-${width}.png`
      if (dir) await page.screenshot({ path: `${dir}/${name}`, fullPage: true })
    }
  }
  await page.emulateMedia({ colorScheme: 'light' })
  if (before) await page.setViewportSize(before)
}

declare global {
  interface Window {
    finish: (id: string) => void
    requests: Record<string, string>
  }
}
