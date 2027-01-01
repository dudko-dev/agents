import { expect, test, type Page } from './test'

const section = 'section.voice'
const talk = '[data-voice="talk"]'
const turns = '[data-voice="turns"]'
const status = (figure: string) => `${figure} [data-status]`

/** How many animations and transitions of the section are under way. */
const moving = (page: Page) =>
  page
    .locator(section)
    .evaluate(
      (root) =>
        document
          .getAnimations()
          .filter((a) => root.contains((a.effect as KeyframeEffect).target as Node)).length,
    )

test.describe('moving', () => {
  test.use({ motion: true })

  test('the two loops start in view and stop off screen', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 860 })
    await page.goto('/')
    for (const figure of [talk, turns]) {
      await expect(page.locator(figure)).not.toHaveAttribute('data-playing', /.*/)
    }
    await page.locator(turns).scrollIntoViewIfNeeded()
    for (const figure of [talk, turns]) {
      await expect(page.locator(figure)).toHaveAttribute('data-onscreen', '')
      await expect(page.locator(figure)).toHaveAttribute('data-playing', '')
    }
    await expect(page.locator(status(talk))).toHaveText('you speak over it')
    await expect(page.locator(status(turns))).toHaveText('the agent’s turn')

    await page.evaluate(() => window.scrollTo(0, 0))
    for (const figure of [talk, turns]) {
      await expect(page.locator(figure)).not.toHaveAttribute('data-onscreen', /.*/)
    }
    // Nothing goes on: no state changes, and what moves by CSS alone is paused.
    const before = await page.locator(section).locator('[data-status]').allTextContents()
    await page.waitForTimeout(4000)
    expect(await page.locator(section).locator('[data-status]').allTextContents()).toEqual(before)
    await expect(page.locator(`${turns} .wave--work i`).first()).toHaveCSS(
      'animation-play-state',
      'paused',
    )

    await page.locator(turns).scrollIntoViewIfNeeded()
    await expect(page.locator(status(turns))).toHaveText('your turn')
  })

  test('the turns go in their order', async ({ page }) => {
    await page.goto('/')
    await page.locator(turns).evaluate((e) => e.scrollIntoView({ block: 'center' }))
    for (const title of [
      'Sending in 2 s',
      'Sending in 1 s',
      'The agent is working',
      'Reading the answer',
      'Listening',
      'Reading on',
      'Listening',
    ]) {
      await expect(page.locator(`${turns} [data-title]`)).toHaveText(title)
    }
  })

  for (const width of [320, 390, 768, 1280]) {
    test(`at ${width}px: nothing is cut, no sideways scroll, the height never changes`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 1000 })
      await page.goto('/')
      // The page takes the system's fonts: a wide one has to fit too.
      await page.addStyleTag({
        content: `${section} { --font-mono: 'DejaVu Sans Mono', monospace; font-family: 'DejaVu Sans', Verdana, sans-serif }`,
      })
      await page.locator(turns).evaluate((e) => e.scrollIntoView({ block: 'center' }))
      await expect(page.locator(turns)).toHaveAttribute('data-playing', '')
      // One whole pass of the longer loop.
      const seen = await page.locator(section).evaluate(
        (root) =>
          new Promise<{ heights: string[]; cut: string[]; wide: number }>((resolve) => {
            const heights = new Set<string>()
            const cut = new Set<string>()
            let wide = 0
            const until = performance.now() + 20_000
            const frame = () => {
              const figures = [...root.querySelectorAll<HTMLElement>('figure')]
              heights.add(figures.map((f) => f.offsetHeight).join(' '))
              for (const el of root.querySelectorAll<HTMLElement>('[data-title], [data-mark]'))
                if (el.scrollWidth > el.clientWidth) cut.add(el.textContent!.trim())
              for (const el of root.querySelectorAll<HTMLElement>('.face__text, .stage__status'))
                if (el.scrollHeight > el.clientHeight + 1) cut.add(el.textContent!.trim())
              for (const el of root.querySelectorAll('.task__name, .task__done, .slot, .said__cut'))
                if (
                  el.getBoundingClientRect().right >
                  el.closest('figure')!.getBoundingClientRect().right - 1
                )
                  cut.add(el.className)
              const [chip, name] = ['.task__chip', '.task__name'].map((part) =>
                root.querySelector(part)!.getBoundingClientRect(),
              )
              if (name!.right > chip!.right) cut.add('task name')
              wide = Math.max(wide, document.documentElement.scrollWidth - innerWidth)
              if (performance.now() < until) requestAnimationFrame(frame)
              else resolve({ heights: [...heights], cut: [...cut], wide })
            }
            frame()
          }),
      )
      expect(seen.cut).toEqual([])
      expect(seen.wide).toBeLessThanOrEqual(0)
      expect(seen.heights).toHaveLength(1)
    })
  }

  test('reduced motion: a still, complete picture', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')
    await page.locator(turns).scrollIntoViewIfNeeded()
    for (const figure of [talk, turns]) {
      await expect(page.locator(figure)).not.toHaveAttribute('data-playing', /.*/)
    }
    await expect(page.locator(status(talk))).toHaveText('listening')
    await expect(page.locator(status(turns))).toHaveText('your turn')
    // The whole exchange: every word, the overlap, the task done.
    for (const part of ['.said__cut', '.overlap', '.task__done']) {
      await expect(page.locator(`${talk} ${part}`)).toHaveCSS('opacity', '1')
    }
    for (const word of await page.locator(`${talk} .word`).all()) {
      await expect(word).toHaveCSS('opacity', '1')
    }
    await expect(page.locator(`${turns} [data-mark]`)).toHaveText('read up to here')
    await expect(page.locator(`${turns} [data-part="finish"]`)).toHaveCSS('opacity', '1')
    expect(await moving(page)).toBe(0)
  })
})
