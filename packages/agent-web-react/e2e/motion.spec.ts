import { expect, test, type Locator, type Page } from './test.ts'

// What moves is what this spec tests: the page animates here (every other spec runs still).
test.use({ motion: true })

// Motion is built into the chat (the ui package's styles.css, "Motion"): a side panel slides in
// and out, softly, by default; `data-awr-motion="none"` (`<AgentChat motion="none">`) turns it
// off; the device's reduced-motion setting keeps a fade and drops the movement. Nothing on the
// screen at the first paint animates.

const openWithKey = async (page: Page) => {
  await page.goto('/')
  await page.getByPlaceholder('AIza…').fill('AIza-test-key')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible()
}

const chat = (page: Page) => page.locator('.awr-chat').first()

/** The element's running animation: its name, duration (ms) and the token values it reads. */
const motionOf = (el: Locator) =>
  el.evaluate((node) => {
    const style = getComputedStyle(node)
    const seconds = (t: string) => (t.endsWith('ms') ? parseFloat(t) : parseFloat(t) * 1000)
    return {
      name: style.animationName,
      duration: seconds(style.animationDuration),
      sheet: style.getPropertyValue('--awr-motion-sheet').trim(),
      transitions: node.getAnimations().length,
    }
  })

/** Opens the chats panel from the page and reads its left edge on each of the next frames. */
const slideOf = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number[]>((resolve) => {
        const button = document.querySelector<HTMLButtonElement>('button[aria-label="Show chats"]')
        if (!button) throw new Error('no Show chats button')
        button.click()
        const out: number[] = []
        const look = () => {
          const panel = document.querySelector('.awr-chat > .awr-chat__sidebar')
          if (panel) out.push(Math.round(panel.getBoundingClientRect().x))
          if (out.length < 10) requestAnimationFrame(look)
          else resolve(out)
        }
        requestAnimationFrame(look)
      }),
  )

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('a side panel slides in and out by default, and is gone once out', async ({ page }) => {
    await openWithKey(page)
    const sidebar = chat(page).locator('> .awr-chat__sidebar')
    const scrim = chat(page).locator('> .awr-chat__scrim')
    // First paint: no panel, nothing animating.
    await expect(sidebar).toHaveCount(0)

    await page.getByRole('button', { name: 'Show chats' }).click()
    await expect(sidebar).toHaveClass(/is-entering/)
    const enter = await motionOf(sidebar)
    expect(enter.name).toBe('awr-sheet-in-start')
    expect(enter.duration).toBeGreaterThan(0)
    expect(enter.sheet).toBe('100%')
    expect((await motionOf(scrim)).name).toBe('awr-fade-in')

    await page.keyboard.press('Escape')
    // Closing: still drawn for its exit, out of reach, then removed.
    await expect(sidebar).toHaveClass(/is-closing/)
    expect(await sidebar.evaluate((n) => n.hasAttribute('inert'))).toBe(true)
    const exit = await motionOf(sidebar)
    expect(exit.name).toBe('awr-sheet-out-start')
    expect(exit.duration).toBeGreaterThan(0)
    expect(exit.duration).toBeLessThan(enter.duration)
    await expect(sidebar).toHaveCount(0)
    await expect(scrim).toHaveCount(0)
  })

  test('by default it travels: sampled frame by frame, the panel moves in', async ({ page }) => {
    await openWithKey(page)
    const xs = await slideOf(page)
    expect(xs[0]).toBeLessThan(0)
    expect(xs.at(-1)).toBeGreaterThan(xs[0]!)
  })

  test("data-awr-motion='none': durations 0, the panel goes at once", async ({ page }) => {
    await openWithKey(page)
    await chat(page).evaluate((n) => n.setAttribute('data-awr-motion', 'none'))
    const sidebar = chat(page).locator('> .awr-chat__sidebar')
    await page.getByRole('button', { name: 'Show chats' }).click()
    await expect(sidebar).toBeVisible()
    expect((await motionOf(sidebar)).duration).toBe(0)
    const base = await chat(page).evaluate((n) =>
      getComputedStyle(n).getPropertyValue('--awr-motion-duration-base').trim(),
    )
    expect(parseFloat(base)).toBe(0)
    await page.keyboard.press('Escape')
    // No exit to wait for: removed in the same frame.
    expect(await sidebar.count()).toBe(0)
  })

  test.describe('reduced motion', () => {
    test.use({ reducedMotion: 'reduce' })

    test('the device asks for reduced motion: a fade, no movement', async ({ page }) => {
      await openWithKey(page)
      const sidebar = chat(page).locator('> .awr-chat__sidebar')
      const xs = await slideOf(page)
      // A fade, sampled while it runs: the panel never leaves its place.
      expect(new Set(xs).size).toBe(1)
      const enter = await motionOf(sidebar)
      expect(enter.duration).toBeGreaterThan(0)
      expect(enter.sheet).toBe('0%')
    })
  })

  test('a menu leaves softly: a ghost of it plays the exit, out of reach, then goes', async ({
    page,
  }) => {
    await openWithKey(page)
    const chip = chat(page)
      .locator('button[aria-haspopup="menu"]')
      .filter({ visible: true })
      .first()
    await chip.click()
    const menu = chat(page).locator('.awr-menu')
    await expect(menu).toHaveCount(1)
    await page.keyboard.press('Escape')
    // Read in the same task as the close: the ghost is there before the next paint.
    const ghost = chat(page).locator('.awr-menu.is-leaving')
    await expect(ghost).toHaveCount(1)
    const look = await ghost.evaluate((n) => ({
      inert: n.hasAttribute('inert'),
      hidden: n.getAttribute('aria-hidden'),
      role: n.getAttribute('role'),
      name: getComputedStyle(n).animationName,
    }))
    expect(look).toEqual({ inert: true, hidden: 'true', role: null, name: 'awr-pop-out' })
    // Not found by role while it leaves, and gone after its exit.
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect(menu).toHaveCount(0)
  })

  test("a menu with data-awr-motion='none' goes at once (no ghost)", async ({ page }) => {
    await openWithKey(page)
    await chat(page).evaluate((n) => n.setAttribute('data-awr-motion', 'none'))
    const chip = chat(page)
      .locator('button[aria-haspopup="menu"]')
      .filter({ visible: true })
      .first()
    await chip.click()
    await expect(chat(page).locator('.awr-menu')).toHaveCount(1)
    await page.keyboard.press('Escape')
    expect(await chat(page).locator('.awr-menu').count()).toBe(0)
  })
})
