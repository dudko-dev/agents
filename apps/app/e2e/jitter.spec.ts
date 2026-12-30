import { mkdirSync, writeFileSync } from 'node:fs'
import { devices, type Page, type TestInfo } from '@playwright/test'
import { expect, test } from './test.ts'
import { connectGoogle, mockGemini, plan, type GeminiCall, type GeminiReply } from './providers.ts'
import { LONG_ANSWER } from '../tests/helpers/long-answer.ts'
import {
  jitterOf,
  paceStreams,
  recordFrames,
  stopFrames,
  type Jitter,
  type Recording,
} from './stream.ts'

/**
 * The transcript while an answer streams, on a phone: nothing that is already on the screen may
 * jump. A long Markdown answer arrives a few characters at a time (`paceStreams`), every
 * animation frame is recorded (`recordFrames`), and the invariants are asserted per frame - never
 * on durations, so a slow machine only records fewer frames.
 */

const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}

const start = async (page: Page) => {
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
}

type Scenario = 'plain' | 'tools' | 'thoughts'
const script =
  (scenario: Scenario) =>
  (c: GeminiCall): GeminiReply => {
    if (c.stage === 'planner')
      return scenario === 'tools'
        ? plan('Count the rows of each table', 'Estimate the time per batch')
        : plan('Answer')
    if (c.stage === 'executor') {
      if (scenario === 'tools' && c.functionResponses.length === 0)
        return { call: { name: 'run_sql', args: { sql: 'SELECT 1 AS n' } } }
      return { text: 'Done: the numbers are in.' }
    }
    if (c.stage === 'replanner') return { text: JSON.stringify({ mode: 'continue', reason: '' }) }
    return scenario === 'thoughts'
      ? {
          text: LONG_ANSWER,
          thoughts:
            'The user wants the migration plan. Start with what changes, then the steps, the statements, the estimate, the risks. '.repeat(
              6,
            ),
        }
      : { text: LONG_ANSWER }
  }

/**
 * The numbers of a run, kept with the test's result (printed with JITTER_LOG=1; every frame
 * written to the directory JITTER_DUMP names).
 */
const report = async (info: TestInfo, j: Jitter, rec?: Recording) => {
  if (process.env.JITTER_DUMP && rec) {
    mkdirSync(process.env.JITTER_DUMP, { recursive: true })
    writeFileSync(
      `${process.env.JITTER_DUMP}/${info.titlePath.slice(1).join(' ').replace(/\W+/g, '-')}.json`,
      JSON.stringify(rec),
    )
  }
  await info.attach('jitter', { body: JSON.stringify(j, null, 1), contentType: 'application/json' })
  if (process.env.JITTER_LOG)
    process.stdout.write(`[jitter] ${info.titlePath.slice(1).join(' / ')} ${JSON.stringify(j)}\n`)
}

/** One CSS pixel: what rounding at a fractional device pixel ratio may move. */
const PX = 1

/** Nothing that is on the screen jumped (see `Jitter`). Per frame, never per duration. */
const expectCalm = (j: Jitter) => {
  expect(j.frames, 'frames recorded while the answer was written').toBeGreaterThan(10)
  expect(j.blockFlips, 'a block already drawn became another kind').toEqual([])
  expect(j.markersSeen, 'raw Markdown markers showed in the text').toEqual([])
  expect(j.blockMove, 'a finished block moved or changed its height').toBeLessThanOrEqual(PX)
  expect(j.blockShrink, 'the block being written got shorter').toBeLessThanOrEqual(PX)
  expect(
    j.heightShrink,
    'the transcript got shorter while the answer was written',
  ).toBeLessThanOrEqual(PX)
  expect(j.downMove, 'text on the screen moved down').toBeLessThanOrEqual(PX)
  expect(j.headerMove, 'the header moved or resized').toBeLessThanOrEqual(PX / 2)
  expect(j.footerMove, 'the composer moved or resized').toBeLessThanOrEqual(PX / 2)
  expect(j.bubbleLeft, "the answer's bubble moved sideways").toBeLessThanOrEqual(PX / 2)
  expect(j.bubbleNarrower, "the answer's bubble got narrower").toBeLessThanOrEqual(PX / 2)
  expect(j.sideways, 'sideways scroll').toBe(0)
  // Only the transcript scrolls: the document stays where it is and is no taller than the window.
  expect(j.docScroll, 'the document scrolled').toBe(0)
  expect(j.docExtra, 'the document is taller than the window').toBe(0)
}

/**
 * The page cannot be moved: the document is locked and exactly as tall as the window, the
 * transcript is the one scroller, and a fling at its end is not handed on to the page.
 */
const expectOnlyTranscriptScrolls = async (page: Page) => {
  const at = await page.evaluate(() => {
    const body = document.querySelector('.awr-chat__body')!
    const style = getComputedStyle(body)
    // Try to move the page, as a browser following the answer or a stray fling would.
    window.scrollTo(0, 300)
    document.documentElement.scrollTop = 300
    document.body.scrollTop = 300
    return {
      html: getComputedStyle(document.documentElement).overflowY,
      body: getComputedStyle(document.body).overflowY,
      overscroll: getComputedStyle(document.documentElement).overscrollBehaviorY,
      moved: window.scrollY + document.documentElement.scrollTop + document.body.scrollTop,
      app: document.querySelector('.app')!.getBoundingClientRect().height - window.innerHeight,
      list: [style.overflowY, style.overscrollBehaviorY],
      // Shorter than what it holds: its floor in a low chat never makes it grow with the answer.
      scrolled: body.scrollTop > 0 && body.scrollHeight > body.clientHeight,
    }
  })
  expect(at).toEqual({
    html: 'hidden',
    body: 'hidden',
    overscroll: 'none',
    moved: 0,
    app: 0,
    list: ['auto', 'contain'],
    scrolled: true,
  })
}

const iphone = devices['iPhone 14']
const pixel = devices['Pixel 7']
// The device's screen, pixel ratio, touch and user agent - in Chromium, the engine these tests
// run (the descriptors name WebKit for the iPhone; `defaultBrowserType` is left out).
const PHONES = {
  'iPhone 14': {
    viewport: iphone.viewport,
    userAgent: iphone.userAgent,
    deviceScaleFactor: iphone.deviceScaleFactor,
    isMobile: true,
    hasTouch: true,
  },
  'Pixel 7': {
    viewport: pixel.viewport,
    userAgent: pixel.userAgent,
    deviceScaleFactor: pixel.deviceScaleFactor,
    isMobile: true,
    hasTouch: true,
  },
  '390x844 touch': { viewport: { width: 390, height: 844 }, hasTouch: true },
} as const

const QUESTION = 'How do we move the orders table to the new store without downtime?'
const done = (page: Page) =>
  expect(page.locator('.awr-msg--assistant:not(.is-pending) .awr-msg__usage')).toHaveCount(1, {
    timeout: 90_000,
  })
const nextFrames = (page: Page, count = 3) =>
  page.evaluate(
    (n) =>
      new Promise<void>((resolve) => {
        const step = (left: number) =>
          left ? requestAnimationFrame(() => step(left - 1)) : resolve()
        step(n)
      }),
    count,
  )

/** Send the question and record every frame until the answer is finished. */
const streamAnswer = async (
  page: Page,
  scenario: Scenario,
  options: { cpu?: number; pace?: Parameters<typeof paceStreams>[1] } = {},
): Promise<Recording> => {
  await paceStreams(page, options.pace ?? { chars: 9, everyMs: 30 })
  await mockGemini(page, script(scenario))
  await start(page)
  if (options.cpu) {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: options.cpu })
  }
  await recordFrames(page)
  await send(page, QUESTION)
  await done(page)
  // A few frames after the end: the usage line, the activity folding.
  await nextFrames(page)
  return stopFrames(page)
}

for (const [name, phone] of Object.entries(PHONES)) {
  test.describe(`a streamed answer on a phone: ${name}`, () => {
    test.use(phone)
    for (const scenario of ['plain', 'tools', 'thoughts'] as const) {
      test(`nothing on the screen jumps (${scenario})`, async ({ page }, info) => {
        test.setTimeout(150_000)
        const rec = await streamAnswer(page, scenario)
        const j = jitterOf(rec)
        await report(info, j, rec)
        expectCalm(j)
        // The view follows the answer: at the end of the transcript in every frame drawn, and
        // never back.
        expect(j.gapFrames, `frames drawn away from the end (worst: ${j.gapMax}px)`).toBe(0)
        expect(j.scrollBack, 'the view moved back').toBeLessThanOrEqual(PX)
        await expectOnlyTranscriptScrolls(page)
      })
    }
  })
}

test.describe('a streamed answer on a slow phone', () => {
  test.use(PHONES['Pixel 7'])

  test('the same holds with the processor six times slower, and in bursts', async ({
    page,
  }, info) => {
    test.setTimeout(240_000)
    // A real stream stalls and bursts: every 12th piece comes as eight at once.
    const rec = await streamAnswer(page, 'tools', {
      cpu: 6,
      pace: { chars: 12, everyMs: 25, burstEvery: 12, burst: 8 },
    })
    const j = jitterOf(rec)
    await report(info, j)
    expectCalm(j)
    expect(j.gapFrames, `frames drawn away from the end (worst: ${j.gapMax}px)`).toBe(0)
    expect(j.scrollBack, 'the view moved back').toBeLessThanOrEqual(PX)
  })
})

test.describe('reading further up while the answer is written', () => {
  test.use(PHONES['iPhone 14'])

  test('the view is not dragged down, and what is read does not move', async ({ page }, info) => {
    test.setTimeout(150_000)
    await paceStreams(page, { chars: 9, everyMs: 30 })
    await mockGemini(page, script('tools'))
    await start(page)
    // As an engine without scroll anchoring of its own (Safari): the chat keeps the place itself.
    await page.addStyleTag({
      content: '.awr-chat__body, .awr-chat__body * { overflow-anchor: none !important; }',
    })
    await send(page, QUESTION)
    const body = page.locator('.awr-chat__body')
    const blocks = page.locator('.awr-msg--assistant .md > *')
    // Well into the answer (the transcript is longer than the screen), and still being written.
    await expect.poll(() => blocks.count(), { timeout: 60_000 }).toBeGreaterThan(5)
    await expect(page.locator('.awr-msg.is-pending')).toHaveCount(1)

    // A slow drag up: a few pixels at a time, with pieces of the answer landing in between.
    // No step is taken back: the position after two frames is the position the step left.
    const pulls = await body.evaluate(async (el) => {
      const frame = () => new Promise((r) => requestAnimationFrame(r))
      const pulled: number[] = []
      for (let i = 0; i < 8; i++) {
        el.scrollBy(0, -6)
        const left = el.scrollTop
        await frame()
        await frame()
        await frame()
        pulled.push(el.scrollTop - left)
      }
      return pulled
    })
    expect(Math.max(...pulls), `a slow drag up was pulled back: ${pulls}`).toBeLessThanOrEqual(PX)
    expect(
      await body.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight),
      'the view left the end',
    ).toBeGreaterThanOrEqual(40)
    await body.evaluate((el) => el.scrollBy(0, -260))
    const reading = await body.evaluate((el) => el.scrollTop)

    await recordFrames(page)
    await done(page)
    await nextFrames(page)
    const rec = await stopFrames(page)
    const j = jitterOf(rec, { following: false })
    await report(info, j)
    expectCalm(j)
    // What was being read is where it was: no block on the screen moved, up or down - through
    // the rest of the answer and the end of the run (the activity above folds, the usage line
    // comes).
    const first = rec.frames[0]
    const last = rec.frames[rec.frames.length - 1]
    expect(first.pending, 'the answer was still being written when the reading began').toBe(true)
    expect(last.scrollHeight, 'the answer went on below').toBeGreaterThan(first.scrollHeight)
    const seen = first.blocks
      .map((b, k) => ({ k, ...b }))
      .filter(
        // On the screen, whole or in part (a long list fills it), and not the one being written.
        (b) => b.y + b.height > 0 && b.y < first.clientHeight && b.k < first.blocks.length - 1,
      )
    expect(seen.length, 'finished blocks on the screen').toBeGreaterThan(0)
    for (const frame of rec.frames)
      for (const b of seen)
        expect(
          Math.abs(frame.blocks[b.k].y - b.y),
          `block ${b.k} moved on the screen`,
        ).toBeLessThanOrEqual(PX)
    expect(Math.abs(reading - first.scrollTop)).toBeLessThanOrEqual(PX)

    // Back at the end, the next answer is followed again.
    await body.evaluate((el) => el.scrollTo(0, el.scrollHeight))
    await recordFrames(page)
    await send(page, 'And the rollback?')
    await expect(page.locator('.awr-msg--assistant:not(.is-pending) .awr-msg__usage')).toHaveCount(
      2,
      {
        timeout: 90_000,
      },
    )
    await nextFrames(page)
    const again = jitterOf(await stopFrames(page))
    expect(again.gapFrames, `frames drawn away from the end (worst: ${again.gapMax}px)`).toBe(0)
  })

  test('a message sent from further up takes the view to the end', async ({ page }) => {
    test.setTimeout(150_000)
    await paceStreams(page, { chars: 40, everyMs: 5 })
    await mockGemini(page, script('plain'))
    await start(page)
    await send(page, QUESTION)
    await done(page)
    const body = page.locator('.awr-chat__body')
    await body.evaluate((el) => el.scrollTo(0, 0))
    await send(page, 'And the rollback?')
    await expect(page.locator('.awr-msg--user')).toHaveCount(2)
    await expect
      .poll(() => body.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight))
      .toBeLessThanOrEqual(2)
  })
})
