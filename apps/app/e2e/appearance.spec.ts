import { mkdirSync, writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { LONG_ANSWER } from '../tests/helpers/long-answer.ts'
import {
  connectGoogle,
  mockGemini,
  plan,
  sidewaysScroll,
  type GeminiCall,
  type GeminiReply,
} from './providers.ts'
import { paceStreams } from './stream.ts'
import { openTab } from './tabs.ts'
import { expect, test } from './test.ts'

/**
 * Settings → App and data → Appearance (`src/ui/appearance.ts`, `app.css`' "Appearance"): Glass
 * puts the frame on glass - the service bar, the composer, the side panels, dialogs - and leaves
 * the answer on a solid surface; it falls back to solid where the device asks for less
 * transparency; the choice is a setting (kept across a reload, followed by another tab); Paper and
 * High contrast are the chat's presets on the whole app. `APPEARANCE_RENDERS=<dir>` writes the
 * renders (each look at 390 and 1280 px); `APPEARANCE_PERF=1` measures frame times of Standard
 * and Glass on a phone with the CPU slowed 4x (printed, not asserted).
 */

const LOOKS = ['standard', 'glass', 'paper', 'contrast'] as const
const LOOK_NAME = {
  standard: 'Standard',
  glass: 'Glass',
  paper: 'Paper',
  contrast: 'High contrast',
} as const

// A run with a plan, a tool call and an answer with code and a table.
const script = (c: GeminiCall): GeminiReply => {
  if (c.stage === 'planner')
    return plan('Count the orders per day', 'Write the migration plan with the statements')
  if (c.stage === 'executor')
    return c.functionResponses.length === 0
      ? { call: { name: 'run_sql', args: { sql: 'SELECT 42 AS orders_per_day' } } }
      : { text: 'Counted: 42 orders a day on average.' }
  if (c.stage === 'replanner') return { text: JSON.stringify({ mode: 'continue', reason: '' }) }
  return { text: LONG_ANSWER }
}

const start = async (page: Page) => {
  await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
}

const ask = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page.locator('.awr-msg--assistant .md table').last()).toBeVisible()
  await expect(page.locator('.awr-msg.is-pending')).toHaveCount(0)
}

const openAppSettings = async (page: Page) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'App and data' }).click()
}

const choose = async (page: Page, look: (typeof LOOKS)[number]) => {
  await openAppSettings(page)
  await page.getByTestId('appearance').getByRole('radio', { name: LOOK_NAME[look] }).check()
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
}

const lookOf = (page: Page) =>
  page.evaluate(() => document.documentElement.getAttribute('data-appearance') ?? 'standard')

/** The blur and the background of an element (or its pseudo-element), as computed. */
const surface = (page: Page, selector: string, pseudo?: '::before') =>
  page.evaluate(
    ([sel, ps]) => {
      const el = document.querySelector(sel)
      if (!el) return null
      const s = getComputedStyle(el, ps || null)
      return { filter: s.backdropFilter, background: s.backgroundColor }
    },
    [selector, pseudo ?? ''] as const,
  )

/** The alpha of a computed colour (`rgb(…)` is 1). */
const alpha = (color: string) => {
  const m = /rgba?\(([^)]+)\)/.exec(color)
  if (!m) return 1
  const parts = m[1].split(/[\s,/]+/).filter(Boolean)
  return parts.length === 4 ? Number(parts[3]) : 1
}

/** Every element from the answer's text up to the page: none blurs what is behind it. */
const answerBlurs = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = []
    for (
      let el: Element | null = document.querySelector('.awr-msg--assistant .md p');
      el;
      el = el.parentElement
    ) {
      const f = getComputedStyle(el).backdropFilter
      if (f && f !== 'none') out.push(`${el.className}: ${f}`)
    }
    return out
  })

const bar = (page: Page) =>
  page.locator('.awr-chat__header').evaluate((el) => {
    const r = el.getBoundingClientRect()
    const s = getComputedStyle(el)
    return {
      box: [r.top, r.left, r.width, r.height],
      border: s.borderTopWidth,
      radius: s.borderTopLeftRadius,
    }
  })

test('the chat bar: round buttons in its round ends, the name in its middle', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 })
  await start(page)
  const header = page.locator('.awr-chat__header')
  const radii = await header
    .locator('button')
    .evaluateAll((all) => all.map((el) => getComputedStyle(el).borderTopLeftRadius))
  expect(radii.length).toBeGreaterThan(2)
  expect(new Set(radii)).toEqual(new Set(['50%']))
  const middle = async (selector: string) => {
    const r = (await page.locator(selector).first().boundingBox())!
    return r.y + r.height / 2
  }
  const bar = await middle('.awr-chat__header')
  expect(Math.abs((await middle('.awr-chat__header .brand')) - bar)).toBeLessThanOrEqual(1)
})

test('Glass: the frame on glass, the answer on solid ground, and back to Standard', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 860 })
  await start(page)
  await ask(page, 'Plan the orders migration')
  expect(await lookOf(page)).toBe('standard')
  const standardBar = await bar(page)

  await choose(page, 'glass')
  expect(await lookOf(page)).toBe('glass')
  await expect(page.locator('.awr-chat')).toHaveAttribute('data-awr-skin', 'glass')
  // The frame blurs what is behind it: the service bar and the composer (on their layer).
  for (const sel of ['.awr-chat__header', '.awr-composer2']) {
    const s = await surface(page, sel, '::before')
    expect(s?.filter, sel).toContain('blur(')
    expect(alpha(s!.background), sel).toBeLessThan(1)
  }
  // The answer does not: its bubble is solid and nothing between it and the page blurs.
  const bubble = await surface(page, '.awr-msg--assistant .awr-msg__bubble')
  expect(alpha(bubble!.background)).toBe(1)
  expect(await answerBlurs(page)).toEqual([])
  for (const sel of ['.awr-activity', '.awr-tool']) {
    const s = await surface(page, sel)
    if (s) expect(s.filter, sel).toBe('none')
  }
  // The service bar is the same box: only its surface changed.
  const glassBar = await bar(page)
  expect(glassBar.border).toBe(standardBar.border)
  expect(glassBar.radius).toBe(standardBar.radius)
  glassBar.box.forEach((v, i) => expect(v).toBeCloseTo(standardBar.box[i], 0))
  // The settings' header and a dialog are glass too.
  await openAppSettings(page)
  expect((await surface(page, '.screenhead'))?.filter).toContain('blur(')
  await page.getByRole('button', { name: 'Delete everything on this device' }).click()
  expect((await surface(page, '.dialog'))?.filter).toContain('blur(')
  await page.getByRole('button', { name: 'Cancel' }).click()

  // Back to Standard: no attribute, no skin, the bar as before.
  await page.getByTestId('appearance').getByRole('radio', { name: 'Standard' }).check()
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  expect(await lookOf(page)).toBe('standard')
  await expect(page.locator('.awr-chat')).not.toHaveAttribute('data-awr-skin', /./)
  expect(await bar(page)).toEqual(standardBar)
})

test('Glass falls back to solid surfaces when the device asks for less transparency', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await start(page)
  await choose(page, 'glass')
  const before = await surface(page, '.awr-chat__header', '::before')
  expect(before?.filter).toContain('blur(')
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }],
  })
  expect(
    await page.evaluate(() => matchMedia('(prefers-reduced-transparency: reduce)').matches),
  ).toBe(true)
  for (const sel of ['.awr-chat__header', '.awr-composer2']) {
    const s = await surface(page, sel, '::before')
    expect(s?.filter, sel).toBe('none')
    expect(alpha(s!.background), sel).toBe(1)
  }
  // The ambient field is gone: the page is its plain colour.
  expect(await page.evaluate(() => getComputedStyle(document.body, '::before').display)).toBe(
    'none',
  )
  await openAppSettings(page)
  const head = await surface(page, '.screenhead')
  expect(head?.filter).toBe('none')
  expect(alpha(head!.background)).toBe(1)
  // More contrast asked for: solid as well.
  await cdp.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-contrast', value: 'more' }],
  })
  expect((await surface(page, '.screenhead'))?.filter).toBe('none')
})

test('the choice is kept across a reload and followed by another tab', async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await start(page)
  const other = await openTab(context)
  await mockGemini(other, script)
  await other.goto('./')
  await expect(other.getByRole('textbox', { name: 'Message' })).toBeVisible()
  expect(await lookOf(other)).toBe('standard')

  await choose(page, 'glass')
  await expect.poll(() => lookOf(other)).toBe('glass')
  await expect(other.locator('.awr-chat')).toHaveAttribute('data-awr-skin', 'glass')

  await page.reload()
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  expect(await lookOf(page)).toBe('glass')

  await choose(page, 'paper')
  await expect.poll(() => lookOf(other)).toBe('paper')
  await expect(other.locator('.awr-chat')).toHaveAttribute('data-awr-theme', 'light')
  await choose(page, 'standard')
  await expect.poll(() => lookOf(other)).toBe('standard')
  await expect(other.locator('.awr-chat')).toHaveAttribute('data-awr-theme', 'dark')
  await other.close()
})

test('Paper and High contrast: the preset on the chat and the app around it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await start(page)
  const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  const chatBg = () =>
    page.locator('.awr-chat').evaluate((el) => getComputedStyle(el).backgroundColor)
  for (const [look, color] of [
    ['paper', 'rgb(251, 247, 239)'],
    ['contrast', 'rgb(255, 255, 255)'],
  ] as const) {
    await choose(page, look)
    await expect(page.locator('.awr-chat')).toHaveAttribute('data-awr-theme', 'light')
    expect(await bg()).toBe(color)
    expect(await chatBg()).toBe(color)
    expect(
      await page.evaluate(() =>
        document.querySelector('meta[name="color-scheme"]')?.getAttribute('content'),
      ),
    ).toBe('light')
  }
  await choose(page, 'standard')
  expect(await bg()).toBe('rgb(4, 7, 14)')
  expect(await page.locator('style#app-appearance').count()).toBe(0)
})

test('no sideways scroll at 320 px in any look, Settings and the chat', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await start(page)
  await ask(page, 'Plan the orders migration')
  for (const look of LOOKS) {
    await choose(page, look)
    expect(await sidewaysScroll(page), `${look}: the chat`).toBe(0)
    await openAppSettings(page)
    await expect(page.getByTestId('appearance')).toBeVisible()
    expect(await sidewaysScroll(page), `${look}: Settings`).toBe(0)
    await page.getByRole('button', { name: 'Back to the chat' }).click()
  }
})

const RENDERS = process.env.APPEARANCE_RENDERS
test('renders: each look at 390 and 1280 px', async ({ page }) => {
  test.skip(!RENDERS, 'APPEARANCE_RENDERS=<dir> writes the renders')
  test.setTimeout(90_000)
  mkdirSync(RENDERS!, { recursive: true })
  await page.setViewportSize({ width: 1280, height: 900 })
  await start(page)
  await ask(page, 'Plan the orders migration: count the orders first, then the statements')
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    for (const look of LOOKS) {
      await choose(page, look)
      // The page change's view transition has ended.
      await page.waitForTimeout(700)
      // The plan, the tool call and the start of the answer in view.
      const box = (await page.locator('.awr-chat__body').boundingBox())!
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.mouse.wheel(0, -30_000)
      // The run's activity open: the plan and the tool calls.
      const activity = page.locator('.awr-activity summary').first()
      if ((await activity.count()) && !(await page.locator('.awr-activity[open]').count()))
        await activity.click()
      await page.mouse.wheel(0, -30_000)
      await page.waitForTimeout(400)
      await page.screenshot({ path: `${RENDERS}/${look}-${width}-chat.png` })
      const table = (await page.locator('.awr-msg--assistant .md table').boundingBox())!
      await page.mouse.wheel(0, table.y - 300)
      await page.waitForTimeout(400)
      await page.screenshot({ path: `${RENDERS}/${look}-${width}-answer.png` })
      await openAppSettings(page)
      await page.getByTestId('appearance').scrollIntoViewIfNeeded()
      await page.waitForTimeout(700)
      await page.screenshot({ path: `${RENDERS}/${look}-${width}-settings.png` })
      await page.getByRole('button', { name: 'Back to the chat' }).click()
    }
  }
  writeFileSync(`${RENDERS}/README.txt`, 'Each look: chat (plan + tool call), answer, settings.\n')
})

/** Frame times while an answer streams and while the transcript is scrolled, on a slow phone. */
test('performance: Standard vs Glass on a phone with the CPU slowed 4x', async ({ page }) => {
  test.skip(!process.env.APPEARANCE_PERF, 'APPEARANCE_PERF=1 measures (printed, not asserted)')
  test.setTimeout(600_000)
  await page.setViewportSize({ width: 390, height: 844 })
  await paceStreams(page, { chars: 6, everyMs: 16, minLength: 400 })
  await start(page)
  // A variant to compare (a smaller blur, fewer layers): APPEARANCE_PERF_CSS is added as a sheet.
  if (process.env.APPEARANCE_PERF_CSS)
    await page.addStyleTag({ content: process.env.APPEARANCE_PERF_CSS })
  // A long transcript: three long answers.
  for (const n of [1, 2]) await ask(page, `Plan the orders migration, part ${n}`)
  const cdp = await page.context().newCDPSession(page)
  const measure = async (what: 'stream' | 'scroll') => {
    await page.evaluate(() => {
      const w = window as unknown as { __ft: number[]; __on: boolean }
      w.__ft = []
      w.__on = true
      let last = performance.now()
      const tick = (t: number) => {
        if (!w.__on) return
        w.__ft.push(t - last)
        last = t
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    if (what === 'stream') {
      await page.getByRole('textbox', { name: 'Message' }).fill('And once more, in full')
      await page.getByRole('button', { name: 'Send' }).click()
      await expect(page.locator('.awr-msg.is-pending')).toHaveCount(0, { timeout: 300_000 })
    } else {
      const box = (await page.locator('.awr-chat__body').boundingBox())!
      for (const dy of [-2400, 2400, -2400, 2400])
        await cdp.send('Input.synthesizeScrollGesture', {
          x: Math.round(box.x + box.width / 2),
          y: Math.round(box.y + box.height / 2),
          yDistance: dy,
          speed: 1600,
          gestureSourceType: 'touch',
        })
    }
    const ft = await page.evaluate(() => {
      const w = window as unknown as { __ft: number[]; __on: boolean }
      w.__on = false
      return w.__ft.slice(1)
    })
    const sorted = [...ft].sort((a, b) => a - b)
    const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]
    const mean = ft.reduce((a, b) => a + b, 0) / ft.length
    return {
      frames: ft.length,
      mean: +mean.toFixed(1),
      p50: +q(0.5).toFixed(1),
      p95: +q(0.95).toFixed(1),
      p99: +q(0.99).toFixed(1),
      over33: ft.filter((t) => t > 33.4).length,
    }
  }
  const results: Record<string, unknown> = {}
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  for (const look of ['standard', 'glass', 'glass', 'standard', 'standard', 'glass'] as const) {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    await choose(page, look)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    const key = `${look}#${Object.keys(results).filter((k) => k.startsWith(look)).length + 1}`
    results[key] = { scroll: await measure('scroll'), stream: await measure('stream') }
  }
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
  process.stdout.write(`[appearance-perf] ${JSON.stringify(results)}\n`)
  if (process.env.APPEARANCE_PERF_OUT)
    writeFileSync(process.env.APPEARANCE_PERF_OUT, JSON.stringify(results, null, 1))
})

for (const look of LOOKS)
  test(`${look}: Settings' tabs scroll away with the screen, as in the native app`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await start(page)
    await choose(page, look)
    await page.getByRole('button', { name: 'Settings' }).click()
    const tabs = page.locator('.settings > .tabs')
    const before = (await tabs.boundingBox())!
    await page.evaluate(() => window.scrollTo(0, 300))
    // Moved by exactly the scroll: nothing holds them, so no card can show through them.
    await expect.poll(async () => (await tabs.boundingBox())!.y).toBeCloseTo(before.y - 300, 0)
    await expect(tabs).not.toBeInViewport()
    await expect(page.locator('.screenhead')).toBeInViewport()
  })
