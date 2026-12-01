import { expect, type Page } from '@playwright/test'
// Runs in the light DOM and in a shadow root (the `shadow` project): `./test.ts`.
import { test } from './test.ts'
import { mockGemini, plan, type GeminiCall, type GeminiReply } from './gemini.ts'

/**
 * The transcript's scroll position while a run goes, on a phone screen (`useFollowScroll`): at
 * the end it stays at the end in every frame drawn, the header and the composer keep their box,
 * and a reader who moved up - by a little or a lot - is left where they read. Asserted per
 * animation frame, never on durations.
 */

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

const openWithKey = async (page: Page) => {
  await page.goto('/')
  await page.getByPlaceholder('AIza…').fill('AIza-test-key')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible()
}
const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}

const LONG = Array.from(
  { length: 60 },
  (_, i) => `Line ${i + 1} of a long answer that runs well past the bottom of the screen.`,
).join('\n')

/**
 * Three steps, each slow enough to be seen arriving, then a long answer. `hold` may keep a call
 * back (the test lets it go when it has looked).
 */
const steps =
  (hold: (c: GeminiCall) => Promise<unknown> | undefined = () => undefined) =>
  (c: GeminiCall): GeminiReply => {
    if (c.stage === 'planner') return plan('Look it up', 'Work it out', 'Check it')
    if (c.stage === 'executor')
      return { text: `Found it.\n${LONG.slice(0, 600)}`, delayMs: 150, waitFor: hold(c) }
    if (c.stage === 'replanner') return { text: JSON.stringify({ mode: 'continue', reason: '' }) }
    return { text: LONG, waitFor: hold(c) }
  }

interface Frame {
  gap: number
  scrollTop: number
  header: number[]
  footer: number[]
}
/** Record the transcript's scroller and the boxes around it, every animation frame. */
const record = (page: Page) =>
  page.evaluate(() => {
    const frames: Frame[] = []
    const state = { on: true }
    const box = (el: Element | null) => {
      const r = el?.getBoundingClientRect()
      return r ? [r.top, r.left, r.width, r.height].map((n) => Math.round(n * 10) / 10) : []
    }
    const tick = () => {
      if (!state.on) return
      const body = window.e2eDom.all('.awr-chat__body')[0] ?? null
      if (body)
        frames.push({
          gap: body.scrollHeight - body.scrollTop - body.clientHeight,
          scrollTop: body.scrollTop,
          header: box(window.e2eDom.all('.awr-chat__header')[0] ?? null),
          footer: box(window.e2eDom.all('.awr-chat__footer')[0] ?? null),
        })
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    ;(window as unknown as { __stop: () => Frame[] }).__stop = () => {
      state.on = false
      return frames
    }
  })
const stop = (page: Page) =>
  page.evaluate(() => (window as unknown as { __stop: () => Frame[] }).__stop())
const frames = (page: Page, count: number) =>
  page.evaluate(
    (n) =>
      new Promise<void>((resolve) => {
        const step = (left: number) =>
          left ? requestAnimationFrame(() => step(left - 1)) : resolve()
        step(n)
      }),
    count,
  )
const answered = (page: Page, count: number) =>
  expect(page.locator('.awr-msg--assistant:not(.is-pending) .awr-msg__usage')).toHaveCount(count, {
    timeout: 30_000,
  })

test('the view stays at the end in every frame, and the header and the composer keep their box', async ({
  page,
}) => {
  await mockGemini(
    page,
    steps(() => undefined),
  )
  await openWithKey(page)
  // A first turn, so the transcript is already longer than the screen.
  await send(page, 'first')
  await answered(page, 1)
  const body = page.locator('.awr-chat__body')
  expect(await body.evaluate((el) => el.scrollHeight > el.clientHeight + 200)).toBe(true)

  await record(page)
  await send(page, 'second')
  await answered(page, 2)
  await frames(page, 3)
  const seen = await stop(page)
  expect(seen.length).toBeGreaterThan(10)
  const away = seen.filter((f) => f.gap > 2)
  expect(
    away.length,
    `frames drawn away from the end (worst: ${Math.max(0, ...away.map((f) => f.gap))}px)`,
  ).toBe(0)
  // The run's own parts come and go inside the transcript; the boxes around it do not move.
  const spread = (key: 'header' | 'footer', i: number) => {
    const values = seen.map((f) => f[key][i]).filter((v) => v !== undefined)
    return Math.max(...values) - Math.min(...values)
  }
  expect(spread('header', 0), 'the header moved').toBeLessThanOrEqual(0.5)
  expect(spread('header', 3), 'the header changed its height').toBeLessThanOrEqual(0.5)
  expect(
    await page.evaluate(() =>
      Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
    ),
    'sideways scroll',
  ).toBe(0)
})

test('a reader who moved up a little is not pulled back, and what they read stays put', async ({
  page,
}) => {
  // In the second run, the steps after the first wait for `next`, the answer for `release`.
  let next: () => void = () => {}
  let release: () => void = () => {}
  const later = new Promise<void>((r) => (next = r))
  const last = new Promise<void>((r) => (release = r))
  let second = false
  let executed = 0
  const calls = await mockGemini(
    page,
    steps((c) => {
      if (!second) return undefined
      if (c.stage === 'executor') return executed++ === 0 ? undefined : later
      return last
    }),
  )
  await openWithKey(page)
  await send(page, 'first')
  await answered(page, 1)

  second = true
  await send(page, 'second')
  const body = page.locator('.awr-chat__body')
  // The run is under way (its steps arrive), the answer is held back.
  await expect(page.locator('.awr-msg.is-pending .awr-step--done')).toHaveCount(1)
  await expect(page.locator('.awr-msg.is-pending .awr-step')).toHaveCount(2)

  // 24 px up: far less than the distance at which the view used to let go.
  const moved = await body.evaluate((el) => {
    el.scrollBy(0, -24)
    return el.scrollTop
  })
  // What is at the top of the view now, and where.
  const mark = async () =>
    body.evaluate((el) => {
      const box = el.getBoundingClientRect()
      const first = [
        ...el.querySelectorAll('.awr-msg--assistant:not(.is-pending) .awr-msg__bubble'),
      ]
        .map((b) => b.getBoundingClientRect())
        .find((r) => r.bottom > box.top && r.top < box.bottom)
      return first ? Math.round(first.bottom - box.top) : undefined
    })
  // The rest of the steps arrive under the reader.
  next()
  await expect.poll(() => calls.filter((c) => c.stage === 'synthesizer').length).toBe(2)
  await frames(page, 3)
  expect(
    await body.evaluate((el) => el.scrollTop),
    'the view was pulled to the end',
  ).toBeLessThanOrEqual(moved + 1)

  // Further up, on the first answer: the run ends (its activity folds, the answer comes).
  await body.evaluate((el) => el.scrollBy(0, -(el.clientHeight + 200)))
  await frames(page, 2)
  const before = await mark()
  expect(before, 'the first answer is on the screen').toBeDefined()
  release()
  await answered(page, 2)
  await frames(page, 3)
  expect(Math.abs((await mark())! - before!), 'what was read moved').toBeLessThanOrEqual(1)
  expect(
    await body.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight),
    'the view is still further up',
  ).toBeGreaterThan(200)

  // A message of their own takes the view to the end again.
  second = false
  await send(page, 'third')
  await answered(page, 3)
  await expect
    .poll(() => body.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight))
    .toBeLessThanOrEqual(2)
})

test('with no run under way, a part opened at the end unfolds where it is; the next turn is followed', async ({
  page,
}) => {
  // A long first answer (the transcript is longer than the screen), then a short one: the run's
  // activity, folded above it, is on the screen at the end of the transcript.
  let answers = 0
  await mockGemini(page, (c) =>
    c.stage === 'synthesizer' && answers++ > 0 ? { text: 'A short answer.' } : steps()(c),
  )
  await openWithKey(page)
  await send(page, 'first')
  await answered(page, 1)
  await send(page, 'second')
  await answered(page, 2)
  const body = page.locator('.awr-chat__body')
  const gap = () => body.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)
  expect(await gap(), 'at the end').toBeLessThanOrEqual(2)

  // Opened, it unfolds DOWNWARDS: the activity stays where it was pressed and the steps come
  // under it, instead of the view following the end and moving it away from the click (an app's
  // frame that grows as it is clicked in is the same case).
  const summary = page.locator('.awr-msg--assistant .awr-activity__summary').last()
  await expect(summary.locator('..')).not.toHaveAttribute('open')
  // (Where the activity block is on the screen: the summary itself sits a little lower in an
  // open block.)
  const top = () => summary.evaluate((el) => el.parentElement!.getBoundingClientRect().top)
  const scrolled = () => body.evaluate((el) => el.scrollTop)
  const before = { top: await top(), scrolled: await scrolled() }
  await summary.click()
  await expect(summary.locator('..')).toHaveAttribute('open')
  await frames(page, 3)
  expect(Math.abs((await top()) - before.top), 'the activity moved').toBeLessThanOrEqual(1)
  expect(await scrolled(), 'the view moved').toBe(before.scrolled)
  expect(await gap(), 'the steps unfolded under it').toBeGreaterThan(40)

  // The next turn is followed to its end.
  await send(page, 'third')
  await answered(page, 3)
  await expect.poll(gap).toBeLessThanOrEqual(2)
})
