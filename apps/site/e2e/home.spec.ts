import { expect, test } from './test'

const graph = '[data-graph]'

for (const width of [320, 390, 1280]) {
  test(`the graph block at ${width}px: every label inside its box, the height never changes`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 860 })
    await page.goto('/')
    // The page takes the system's fonts: a wide one has to fit too.
    await page.addStyleTag({ content: `${graph} { --font-mono: 'DejaVu Sans Mono', monospace }` })
    await page.addStyleTag({
      content: `${graph} { font-family: 'DejaVu Sans', Verdana, sans-serif }`,
    })
    await page.locator(graph).evaluate((e) => e.scrollIntoView({ block: 'center' }))
    await expect(page.locator(`${graph} [data-status]`)).toHaveText('shortlist')
    const seen = await page.locator(graph).evaluate(
      (root) =>
        new Promise<{ heights: number[]; cut: string[] }>((resolve) => {
          const heights = new Set<number>()
          const cut = new Set<string>()
          const box = root.getBoundingClientRect()
          const until = performance.now() + 9000
          const frame = () => {
            heights.add((root as HTMLElement).offsetHeight)
            for (const p of root.querySelectorAll('.node__name, .node__does'))
              if (p.scrollWidth > p.clientWidth) cut.add(p.textContent!.trim())
            const back = root.querySelector('[data-back] span')!.getBoundingClientRect()
            if (back.right > box.right) cut.add('revise')
            if (performance.now() < until) requestAnimationFrame(frame)
            else resolve({ heights: [...heights], cut: [...cut] })
          }
          frame()
        }),
    )
    expect(seen.cut).toEqual([])
    expect(seen.heights).toHaveLength(1)
  })
}

test('reduced motion: the finished graph is simply shown', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await page.locator(graph).scrollIntoViewIfNeeded()
  await expect(page.locator(`${graph} [data-status]`)).toHaveText('done')
  await expect(page.locator(graph)).not.toHaveAttribute('data-playing', /.*/)
  await expect(page.locator(`${graph} [data-part="answer"]`)).toBeVisible()
})

test('the quick starts cover every language, and a phone shows all of them', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 860 })
  await page.goto('/')
  const list = page.locator('[data-tabs] [role="tablist"]')
  expect(await list.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0)
  for (const [name, text] of [
    ['Flutter', 'package:dudko_agent_flutter'],
    ['Dart', 'package:dudko_agent/'],
    ['Rust', 'use dudko_agent'],
  ] as const) {
    await page.getByRole('tab', { name, exact: true }).click()
    await expect(page.getByRole('tabpanel', { name, exact: true })).toContainText(text)
  }
})
