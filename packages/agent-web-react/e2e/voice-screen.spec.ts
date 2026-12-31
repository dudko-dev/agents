import type { Page } from '@playwright/test'
import { existsSync } from 'node:fs'
import { defaultLabels } from '../dist/index.js'
import type { VoicePageOptions } from './fixtures/voice-page.ts'
import { startPageServer, type IPageServer } from './page-server.ts'
import { expect, test } from './test.ts'

// The screen of a conversation by voice (`<AgentChat voice={useVoiceChat(...)}>`): taps, focus,
// layout and motion in a real browser. The conversation's state is set by the test
// (fixtures/voice-page.ts); no provider and no audio of it.

const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium'
// The fake microphone is for the message box's recording alone.
test.use({
  permissions: ['microphone'],
  launchOptions: {
    ...(existsSync(PREINSTALLED_CHROMIUM) ? { executablePath: PREINSTALLED_CHROMIUM } : {}),
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  },
})

let server: IPageServer
test.beforeAll(async () => {
  server = await startPageServer('voice-page.ts')
})
test.afterAll(() => server?.close())

const L = defaultLabels.voice

/** Ten frames: the chat answers a new size a few frames later (ResizeObserver, then React). */
const settle = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((done) => {
        let frames = 10
        const next = () => (frames-- ? requestAnimationFrame(next) : done())
        next()
      }),
  )
const resize = async (page: Page, width: number, height: number) => {
  await page.setViewportSize({ width, height })
  await settle(page)
}

const open = async (page: Page, options: VoicePageOptions = {}) => {
  await page.goto(server.url)
  await page.waitForFunction(() => Boolean(window.voice))
  await page.evaluate((o) => window.voice.mount(o), options)
  await expect(page.locator('.awr-chat')).toBeVisible()
  await settle(page)
}

type Patch = Parameters<Window['voice']['set']>[0]
const set = async (page: Page, patch: Patch) => {
  // `undefined` does not cross to the page: said as null, and read back there.
  await page.evaluate(
    ([entries]) =>
      window.voice.set(
        Object.fromEntries(entries.map(([k, v]) => [k, v === null ? undefined : v])),
      ),
    [Object.entries(patch).map(([k, v]) => [k, v === undefined ? null : v] as const)] as const,
  )
  await settle(page)
}
const calls = (page: Page) => page.evaluate(() => window.voice.calls())

const APPROVAL = {
  id: 'a1',
  question: 'Create the file reports/sales-december.md?',
  attempt: 0,
  strict: 'off' as const,
  waiting: true,
  title: 'Create the file?',
  detail: 'reports/sales-december.md · 2.1 kB',
  say: { allow: 'yes, create it', deny: 'no' },
}

/** A conversation under way, listening. */
const ON: Patch = {
  microphone: 'on',
  status: 'listening',
  working: false,
  reconnecting: false,
  approval: undefined,
  closing: undefined,
  problem: undefined,
  error: undefined,
  autopilot: true,
  elapsedSeconds: 760,
  heard: 'Collect the sales report for the quarter',
  heardInterim: 'and compare it with',
  said: '',
  assistantName: undefined,
  overheard: undefined,
}

const OVERHEARD = {
  id: 'o1',
  // More than two lines of the widest bar.
  text: 'and tell him that we will not be at home before eight, so the parcel should go to the neighbours. '.repeat(
    4,
  ),
}
/** 40 characters, wide ones, in words: longer than any line meant for it. */
const LONG_NAME = 'WMWM '.repeat(7) + 'WMWMW'

const STATES: [string, Patch][] = [
  ['opening', { microphone: 'opening', status: 'idle', heard: '', heardInterim: '' }],
  ['listening', {}],
  ['thinking', { status: 'thinking' }],
  [
    'speaking',
    {
      status: 'speaking',
      said: 'Two steps of four are done, I am putting the December table together now, and I will say when the whole report is ready to read.',
    },
  ],
  ['working', { working: true }],
  ['waiting', { approval: APPROVAL }],
  [
    'waiting for the button',
    {
      approval: {
        ...APPROVAL,
        title: undefined,
        detail: undefined,
        say: undefined,
        strict: 'button-only',
      },
    },
  ],
  ['reconnecting', { reconnecting: true }],
  ['overheard', { heard: '', heardInterim: '', overheard: OVERHEARD }],
  [
    'speaking with a long name',
    { assistantName: LONG_NAME, status: 'speaking', said: 'Done.', overheard: OVERHEARD },
  ],
  ['closing', { closing: 'silence', status: 'speaking', said: 'I have not heard you.' }],
  ['error', { microphone: 'off', status: 'idle', problem: 'not-allowed' }],
]

/** Phone, tablet, desktop, on its side, and a low wide window. */
const SIZES = [
  [320, 568],
  [390, 844],
  [768, 1024],
  [1440, 900],
  [844, 390],
  [667, 375],
  [1280, 500],
] as const

/** Narrow or low: the conversation takes the chat's column. */
const COMPACT = [
  [320, 568],
  [390, 844],
  [844, 390],
  [667, 375],
] as const

/** What is cut, covered, off the screen or lying over another part, in words. */
const faults = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = []
    const d = window.e2eDom
    const side = document.documentElement.scrollWidth - document.documentElement.clientWidth
    if (side > 0) out.push(`the page scrolls sideways by ${side}`)
    const name = (el: Element) =>
      `${el.getAttribute('class')} "${(el.textContent ?? '').slice(0, 40)}"`
    const shown = (el: Element) => {
      const s = getComputedStyle(el)
      const r = el.getBoundingClientRect()
      return s.visibility !== 'hidden' && s.display !== 'none' && r.width > 1 && r.height > 1
    }
    // Behind a modal dialog the chat is inert: the dialog alone is looked at then.
    const PARTS = d.all('.awr-voicedialog[open]').length
      ? '.awr-voicedialog[open]'
      : '.awr-voicehead, .awr-voicescreen, .awr-voicedock, .awr-voiceside, .awr-voicetasks'
    // Names end with an ellipsis, on purpose: what is behind it is not looked at.
    const NAMES = '.awr-voicescreen__name, .awr-voicescreen__speaker, .awr-voicebar__name'
    for (const part of d.all(PARTS).filter(shown)) {
      const box = part.getBoundingClientRect()
      if (box.left < -0.5 || box.right > innerWidth + 0.5) out.push(`${name(part)}: off the side`)
      for (const el of part.querySelectorAll('*')) {
        // The pictures (bars, rings) are cut on purpose; the hidden words take room only.
        if (!shown(el) || el.closest('.awr-voiceorb, .awr-voicewave, svg')) continue
        if (el.parentElement?.closest(NAMES)) continue
        const r = el.getBoundingClientRect()
        if (r.left < box.left - 1 || r.right > box.right + 1)
          out.push(`${name(el)}: out of ${part.getAttribute('class')}`)
        const clipped = getComputedStyle(el).overflowX !== 'visible' && !el.matches(NAMES)
        if (clipped && el.scrollWidth > el.clientWidth + 1) out.push(`${name(el)}: cut at the side`)
      }
    }
    // Buttons: whole, on the screen (scrolled to, where their view scrolls), nothing over them.
    const BUTTONS = `:is(${PARTS}) button`
    for (const button of d.all(BUTTONS).filter(shown)) {
      button.scrollIntoView({ block: 'nearest' })
      const r = button.getBoundingClientRect()
      const hit = d.at(r.left + r.width / 2, r.top + r.height / 2)
      if (!hit || !(hit === button || button.contains(hit)))
        out.push(`${name(button)}: ${hit?.getAttribute('class') ?? 'nothing'} is over it`)
      if (r.top < -0.5 || r.bottom > innerHeight + 0.5) out.push(`${name(button)}: off the screen`)
      if (button.scrollWidth > button.clientWidth + 1 && !button.matches('.awr-voicechip'))
        out.push(`${name(button)}: its word does not fit`)
    }
    for (const el of d.all('.awr-voicescreen')) el.scrollTop = 0
    // The screen's blocks, one beside another; the words inside the room kept for them.
    const blocks = d
      .all(
        '.awr-voicescreen .awr-voiceorb__halo, .awr-voicescreen__copy, .awr-voicescreen__tasks, .awr-voicescreen .awr-voiceask, .awr-voicescreen__hint, .awr-voicescreen__controls',
      )
      .filter(shown)
    const scrolls = d.all('.awr-voicescreen').some((s) => s.scrollHeight > s.clientHeight + 1)
    blocks.forEach((a, i) => {
      for (const b of blocks.slice(i + 1)) {
        // A screen that scrolls has its controls over what scrolls under them.
        if (scrolls && b.matches('.awr-voicescreen__controls')) continue
        const p = a.getBoundingClientRect()
        const q = b.getBoundingClientRect()
        const x = Math.min(p.right, q.right) - Math.max(p.left, q.left)
        const y = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top)
        if (x > 1 && y > 1) out.push(`${name(a)} lies over ${name(b)}`)
      }
    })
    for (const copy of d.all('.awr-voicescreen__copy').filter(shown)) {
      const box = copy.getBoundingClientRect()
      for (const child of [...copy.children].filter(shown))
        if (child.getBoundingClientRect().bottom > box.bottom + 1)
          out.push(`${name(child)}: under the room kept for the words`)
    }
    return out
  })

/** Where each of `selectors` stands, to half a pixel. */
const places = (page: Page, selectors: string[]) =>
  page.evaluate((list) => {
    const half = (n: number) => Math.round(n * 2) / 2
    return Object.fromEntries(
      list.map((s) => {
        const r = window.e2eDom.all(s)[0]?.getBoundingClientRect()
        return [s, r ? [half(r.x), half(r.y), half(r.width), half(r.height)] : null]
      }),
    )
  }, selectors)

const entry = (page: Page) => page.locator('.awr-voiceentry')
const chip = (page: Page) => page.locator('.awr-voicehead .awr-voicechip')
const screen = (page: Page) => page.locator('.awr-voicescreen')
const bar = (page: Page) => page.locator('.awr-voicebar')
const dialog = (page: Page) => page.locator('.awr-voicedialog')
const box = (page: Page) => page.locator('.awr-composer2__input')
const focused = (page: Page) =>
  page.evaluate(() => window.e2eDom.active()?.getAttribute('class') ?? '')

test('off without the option: no way in, nothing of it on the page', async ({ page }) => {
  await open(page, { voice: false, state: { microphone: 'on', status: 'listening' } })
  expect(await page.evaluate(() => window.e2eDom.all('[class*="awr-voice"]').length)).toBe(
    // The message box's own voice-message button is not of this.
    await page.locator('.awr-voicebtn').count(),
  )
})

test('a conversation starts from the tap alone: the dialog, then Start inside it', async ({
  page,
}) => {
  await open(page, {
    options: {
      warnAutopilot: true,
      ways: [
        { id: 'live', title: 'Streaming', price: '≈ $0.012 / min' },
        { id: 'chained', title: 'Recognition and speech' },
      ],
    },
  })
  await entry(page).focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeVisible()
  await expect
    .poll(() => page.evaluate(() => Boolean(window.e2eDom.active()?.closest('.awr-voicedialog'))))
    .toBe(true)
  // Escape closes it, starts nothing and gives the focus back.
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toBeHidden()
  await expect.poll(() => focused(page)).toContain('awr-voiceentry')
  expect(await calls(page)).toEqual([])

  await entry(page).click()
  await dialog(page).getByRole('button', { name: L.cancel }).click()
  await expect(dialog(page)).toBeHidden()
  expect(await calls(page)).toEqual([])

  await entry(page).click()
  await dialog(page).getByText('Recognition and speech').click()
  await page.waitForTimeout(750)
  await dialog(page).getByRole('button', { name: L.beginAsking }).click()
  await expect(dialog(page)).toBeHidden()
  await expect(chip(page)).toBeVisible()
  expect(await calls(page)).toEqual(['start chained false in click'])
  await expect(page.locator('.awr-voiceauto')).toHaveCount(0)
})

test('Start turns autopilot on; the badge switches it off', async ({ page }) => {
  await open(page, { options: { warnAutopilot: true } })
  await entry(page).click()
  await page.waitForTimeout(750)
  await dialog(page).getByRole('button', { name: L.begin, exact: true }).click()
  await page.getByRole('button', { name: L.autopilotOff }).click()
  await expect(page.locator('.awr-voiceauto')).toHaveCount(0)
  expect(await calls(page)).toEqual(['start - true in click', 'autopilot off'])
  await expect(chip(page)).toBeVisible()
})

test('without a dialog the button starts inside its own tap, and Retry too', async ({ page }) => {
  await open(page, { options: { confirm: false } })
  await entry(page).click()
  await expect(chip(page)).toBeVisible()
  await set(page, { microphone: 'off', status: 'idle', problem: 'network' })
  await expect(chip(page)).toHaveCount(0)
  await page.waitForTimeout(750)
  await page.getByRole('button', { name: L.retry }).click()
  await expect(chip(page)).toBeVisible()
  await set(page, { microphone: 'off', status: 'idle', problem: 'lost' })
  await page.getByRole('button', { name: defaultLabels.close, exact: true }).click()
  await expect(bar(page)).toHaveCount(0)
  await expect(box(page)).toBeVisible()
  expect(await calls(page)).toEqual(['start - false in click', 'start - false in click', 'dismiss'])
})

test('guard: the second tap of a double one starts nothing and allows nothing', async ({
  page,
}) => {
  // Twice where the button is: at once, and after the moment is over.
  const middle = async (button: Locator): Promise<[number, number]> => {
    const at = (await button.boundingBox())!
    return [at.x + at.width / 2, at.y + at.height / 2]
  }
  const tapsOnce = async (button: Locator, call: string) => {
    await expect(button).toBeVisible()
    const [x, y] = await middle(button)
    const before = await calls(page)
    await page.mouse.click(x, y)
    expect(await calls(page)).toEqual(before)
    await page.waitForTimeout(800)
    await page.mouse.click(x, y)
    await expect.poll(() => calls(page)).toEqual([...before, call])
  }
  await open(page, { options: { warnAutopilot: true } })
  await entry(page).click()
  await tapsOnce(
    dialog(page).getByRole('button', { name: L.begin, exact: true }),
    'start - true in click',
  )
  await set(page, { approval: APPROVAL })
  await tapsOnce(page.getByRole('button', { name: L.allow, exact: true }), 'answer a1 allow')
  await set(page, { overheard: { id: 'o1', text: 'not for it' } })
  await tapsOnce(
    page.locator('.awr-voiceoverheard').getByRole('button', { name: defaultLabels.send }),
    'send o1',
  )
  await set(page, { overheard: undefined, microphone: 'off', status: 'idle', problem: 'network' })
  await tapsOnce(page.getByRole('button', { name: L.retry }), 'start - true in click')
})

test('guard: a double tap on Close, after a conversation failed, begins none', async ({ page }) => {
  await open(page, { options: { confirm: false } })
  const at = (await entry(page).boundingBox())!
  await set(page, { microphone: 'off', status: 'idle', problem: 'lost' })
  // Long after it failed: the message box waited under the bar.
  await page.waitForTimeout(1000)
  await page.getByRole('button', { name: defaultLabels.close, exact: true }).click()
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2)
  await page.waitForTimeout(100)
  expect(await calls(page)).toEqual(['dismiss'])
})

test('a dialog open when a conversation begins does not come back after it', async ({ page }) => {
  await open(page)
  await entry(page).click()
  await expect(dialog(page)).toBeVisible()
  await set(page, { microphone: 'on', status: 'listening' })
  await expect(dialog(page)).toBeHidden()
  await set(page, { microphone: 'off', status: 'idle' })
  await expect(entry(page)).toBeVisible()
  await expect(dialog(page)).toBeHidden()
})

test('the autopilot warning is asked even with no dialog wanted', async ({ page }) => {
  await open(page, { options: { confirm: false, warnAutopilot: true } })
  await entry(page).click()
  await expect(dialog(page)).toBeVisible()
  await expect(dialog(page)).toContainText(L.autopilotWarning)
  expect(await calls(page)).toEqual([])
})

test('Escape never ends or hides a running conversation', async ({ page }) => {
  await open(page, { state: { microphone: 'on', status: 'listening' } })
  for (const [width, height] of [
    [390, 844],
    [1440, 900],
  ]) {
    await resize(page, width!, height!)
    const view = width! < 700 ? screen(page) : bar(page)
    await view.focus()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await expect(view).toBeVisible()
    await expect(chip(page)).toBeVisible()
  }
  await page.getByRole('button', { name: L.text, exact: true }).click()
  await box(page).focus()
  await page.keyboard.press('Escape')
  await expect(bar(page)).toBeVisible()
  expect(await calls(page)).toEqual([])
})

test('the focus follows the views, never into the message box by itself', async ({ page }) => {
  await resize(page, 390, 844)
  await open(page, { options: { confirm: false } })
  await entry(page).focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => focused(page)).toContain('awr-voicescreen')
  await page.getByRole('button', { name: L.text, exact: true }).press('Enter')
  await expect.poll(() => focused(page)).toContain('awr-voicebar')
  await page.getByRole('button', { name: L.backToVoice, exact: true }).press('Enter')
  await expect.poll(() => focused(page)).toContain('awr-voicescreen')
  await page.getByRole('button', { name: L.end, exact: true }).press('Enter')
  await expect.poll(() => focused(page)).toContain('awr-voiceentry')
})

const talkSend = (page: Page) => page.locator('.awr-composer2 .awr-toolbar > .awr-sendbtn')
const sendButton = (page: Page) =>
  page.getByRole('button', { name: defaultLabels.send, exact: true })
const voiceCommand = (page: Page) => page.getByRole('option', { name: /^\/voice/ })
const FILE = { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('a note') }

/** Which of the two icons shows, by what is seen: their opacity. */
const icons = (page: Page) =>
  page.evaluate(() =>
    window.e2eDom
      .all('.awr-sendswap > span')
      .map((el) => Math.round(Number(getComputedStyle(el).opacity) * 10) / 10),
  )

test('the button at the end of an empty box starts a conversation, and is Send over anything else', async ({
  page,
}) => {
  for (const [width, height] of [
    [390, 844],
    [1440, 900],
  ]) {
    await resize(page, width!, height!)
    await open(page)
    const button = talkSend(page)
    await expect(button).toHaveAccessibleName(L.title)
    await expect(button).toHaveClass(/awr-voiceentry/)
    await expect(button).toBeEnabled()
    await expect(sendButton(page)).toHaveCount(0)
    await expect.poll(() => icons(page)).toEqual([0, 1])
    // The header has no way in of its own.
    await expect(page.locator('.awr-chat__header .awr-voiceentry')).toHaveCount(0)

    // Enter in an empty box starts nothing.
    await box(page).press('Enter')
    await expect(dialog(page)).toBeHidden()
    expect(await calls(page)).toEqual([])

    // Typed: Send, in the same place, and nothing moved.
    await button.evaluate((el) => el.setAttribute('data-e2e', 'the-one'))
    const kept = ['.awr-toolbar > .awr-sendbtn', '.awr-toolbar > .awr-iconbtn']
    const before = await places(page, kept)
    await box(page).fill('hello')
    await expect(button).toHaveAccessibleName(defaultLabels.send)
    await expect(button).not.toHaveClass(/awr-voiceentry/)
    await expect(button).toHaveAttribute('data-e2e', 'the-one')
    await expect.poll(() => icons(page)).toEqual([1, 0])
    expect(await places(page, kept)).toEqual(before)
    await box(page).fill('   ')
    await expect(button).toHaveAccessibleName(L.title)

    // Attached: Send too. The focus stays on the button through both changes.
    await button.focus()
    await page.locator('.awr-composer2 input[type="file"]').setInputFiles(FILE)
    await expect(button).toHaveAccessibleName(defaultLabels.send)
    await expect.poll(() => focused(page)).toContain('awr-sendbtn')
    await page.getByRole('button', { name: defaultLabels.remove(FILE.name) }).click()
    await expect(button).toHaveAccessibleName(L.title)

    // After a message was sent and answered it is the conversation's again.
    await box(page).fill('take December only')
    await box(page).press('Enter')
    await expect(page.locator('.awr-msg--assistant').last()).toContainText('Понял')
    await expect(button).toHaveAccessibleName(L.title)
    expect(await calls(page)).toEqual([])
  }
})

test('a press meant for Stop or Send never starts a conversation', async ({ page }) => {
  await page.clock.install()
  await page.goto(server.url)
  await page.waitForFunction(() => Boolean(window.voice))
  // The page's time stands still from here: it passes only as the test says.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000))
  // The host leaves the state alone, so that each start is one more line of `calls`.
  await page.evaluate(() => window.voice.mount({ manual: true, options: { confirm: false } }))
  const button = talkSend(page)
  const starts = async () => (await calls(page)).length
  const hold = () => page.evaluate(() => window.voice.hold())
  const release = () => page.evaluate(() => window.voice.release())
  const run = async () => {
    await hold()
    await box(page).fill('take December only')
    await box(page).press('Enter')
    await expect(button).toHaveAccessibleName(defaultLabels.stop)
  }
  // The run needs the page's timers to end: they go on in small steps, so that the pause after the
  // change has barely begun when this returns.
  const ended = () =>
    expect
      .poll(async () => (await page.clock.runFor(10), button.getAttribute('aria-label')))
      .toBe(L.title)
  const over = async () => {
    await release()
    await ended()
  }

  // An empty box at page load: at once.
  await button.click()
  expect(await starts()).toBe(1)

  // Stop, pressed just as the run ended by itself: nothing, and the button is as ever.
  await run()
  await over()
  await button.click()
  await button.focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press(' ')
  expect(await starts()).toBe(1)
  await expect(button).toBeEnabled()
  await expect(button).toBeFocused()
  await page.clock.runFor(600)
  await button.click()
  expect(await starts()).toBe(1)
  await page.clock.runFor(100)
  await button.click()
  expect(await starts()).toBe(2)
  await button.press('Enter')
  expect(await starts()).toBe(3)

  // Send pressed twice, the run over at once.
  await box(page).fill('take December only')
  await button.click()
  await ended()
  await button.click()
  expect(await starts()).toBe(3)

  // A press begun on Stop never counts, however late it is let go: a pointer's, then a key's.
  for (const [down, up] of [
    [() => page.mouse.down(), () => page.mouse.up()],
    [() => page.keyboard.down(' '), () => page.keyboard.up(' ')],
  ]) {
    await run()
    await button.hover()
    await button.focus()
    await down!()
    await over()
    await page.clock.runFor(1000)
    await up!()
    expect(await starts()).toBe(3)
  }

  // Enter held down on Stop repeats on the button it turned into: nothing.
  await run()
  await button.focus()
  await page.keyboard.down('Enter')
  await over()
  await page.clock.runFor(1000)
  await page.keyboard.down('Enter')
  await page.keyboard.up('Enter')
  expect(await starts()).toBe(3)

  // "/voice" is a command of its own, not a press on the button: at once.
  await run()
  await over()
  await box(page).fill('/voice')
  await box(page).press('Enter')
  expect(await starts()).toBe(4)
})

test('"toolbar": a button of its own beside the voice message button; Send stays Send', async ({
  page,
}) => {
  await open(page, {
    options: { buttonPlace: 'toolbar' },
    chat: { composer: { voiceMessage: true } },
  })
  const own = page.locator('.awr-toolbar > .awr-voiceentry')
  await expect(own).toHaveAccessibleName(L.title)
  await expect(talkSend(page)).toHaveAccessibleName(defaultLabels.send)
  await expect(talkSend(page)).toBeDisabled()
  // The hidden file input lies between.
  expect(
    await own.evaluate((el) =>
      el.previousElementSibling?.previousElementSibling?.getAttribute('aria-label'),
    ),
  ).toBe(defaultLabels.recordVoiceMessage)
  await box(page).fill('hello')
  await expect(own).toBeVisible()
  await own.click()
  await expect(dialog(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect.poll(() => focused(page)).toContain('awr-voiceentry')
})

/** The model's name on the toolbar: what it says, and whether it is cut. */
const chipOf = (page: Page) =>
  page.evaluate(() => {
    const el = window.e2eDom.all('.awr-popwrap--model .awr-tchip__label')[0]!
    return { said: el.textContent, cut: el.scrollWidth > el.clientWidth + 1 }
  })

test('the button cuts no name on the toolbar: narrow, large text, long model names', async ({
  page,
}) => {
  test.slow()
  const long = 'A model with a very long name'
  const models = [
    { label: 'Example AI · Auto', shortLabel: 'Auto', options: [], value: '' },
    { label: `Example AI · ${long} 2.5`, shortLabel: long, options: [], value: '' },
  ]
  // A step of 20 px: whatever the font, some width is where one more button would cut the name.
  const sizes: [number, number][] = [320, 340, 360, 380, 400, 420, 440, 460].map((w) => [w, 844])
  sizes.push([568, 320], [844, 390])
  let movedIntoSend = 0
  for (const model of models)
    for (const font of ['', '28px']) {
      const chip: Record<string, { said: string | null; cut: boolean }[]> = {}
      // 'header' is the message box without the button: the measure of the other two.
      for (const buttonPlace of ['header', 'send', 'toolbar'] as const) {
        await resize(page, ...sizes[0]!)
        await open(page, {
          dictation: true,
          options: { buttonPlace },
          chat: {
            composer: { voiceMessage: true, model },
            ...(font ? { style: { '--awr-font-size': font } as never } : {}),
          },
        })
        chip[buttonPlace] = []
        for (const [width, height] of sizes) {
          await resize(page, width, height)
          await settle(page)
          chip[buttonPlace]!.push(await chipOf(page))
          if (buttonPlace === 'header') continue
          await expect(page.locator('.awr-composer2 .awr-voiceentry')).toHaveCount(1)
          if (buttonPlace === 'toolbar')
            movedIntoSend += await page
              .locator('.awr-composer2 .awr-sendbtn.awr-voiceentry')
              .count()
        }
      }
      expect(chip.send, `${model.shortLabel} ${font}`).toEqual(chip.header)
      sizes.forEach(([width, height], n) => {
        const at = `${model.shortLabel}, ${width}x${height} ${font}`
        if (!chip.header![n]!.cut) expect(chip.toolbar![n]!.cut, at).toBe(false)
      })
    }
  expect(movedIntoSend).toBeGreaterThan(0)
})

test('"/voice" starts it inside the person’s own Enter, pick or tap', async ({ page }) => {
  await open(page, { options: { confirm: false } })
  const end = () => page.getByRole('button', { name: L.end, exact: true }).click()

  // The list names it, with the words of the language.
  await box(page).fill('/')
  await expect(voiceCommand(page)).toContainText(defaultLabels.commandDescriptions.voice)
  await box(page).fill('/voi')
  await box(page).press('Enter')
  await expect(chip(page)).toBeVisible()
  expect(await calls(page)).toEqual(['start - false in keydown'])
  await end()
  await expect(box(page)).toHaveValue('')

  await box(page).fill('/voi')
  await voiceCommand(page).click()
  await expect(chip(page)).toBeVisible()
  await end()

  // Typed whole, the list closed by the space, and sent with the button.
  await box(page).fill('/voice ')
  await sendButton(page).click()
  await expect(chip(page)).toBeVisible()
  await end()
  expect((await calls(page)).filter((c) => c.startsWith('start'))).toEqual([
    'start - false in keydown',
    'start - false in click',
    'start - false in click',
  ])
  // Not a message of the chat.
  await expect(page.locator('.awr-msg--user')).toHaveCount(0)
})

test('"/voice" is offered only while the button is', async ({ page }) => {
  // Talking, with the message box brought back: no command, and Send is Send.
  await open(page, { state: { microphone: 'on', status: 'listening' } })
  await page.getByRole('button', { name: L.text, exact: true }).click()
  await expect(talkSend(page)).toHaveAccessibleName(defaultLabels.send)
  await box(page).fill('/')
  await expect(page.getByRole('option', { name: /^\/compact/ })).toBeVisible()
  await expect(voiceCommand(page)).toHaveCount(0)

  // Put off by the host: the button is off and the command is not there.
  await open(page, { options: { disabled: true } })
  await expect(talkSend(page)).toHaveAccessibleName(L.title)
  await expect(talkSend(page)).toBeDisabled()
  await box(page).fill('/')
  await expect(voiceCommand(page)).toHaveCount(0)
})

test('the focus goes to the conversation from the button and from "/voice", and back', async ({
  page,
}) => {
  const end = page.getByRole('button', { name: L.end, exact: true })
  for (const [width, height, view] of [
    [390, 844, 'awr-voicescreen'],
    [1440, 900, 'awr-voicebar'],
  ] as const) {
    await resize(page, width, height)
    await open(page)
    // By keyboard: the button, the dialog, Start.
    await talkSend(page).focus()
    await page.keyboard.press('Enter')
    await dialog(page).getByRole('button', { name: L.begin, exact: true }).press('Enter')
    await expect.poll(() => focused(page)).toContain(view)
    await end.press('Enter')
    await expect.poll(() => focused(page)).toContain('awr-voiceentry')

    // By the command.
    await box(page).fill('/voice')
    await box(page).press('Enter')
    await dialog(page).getByRole('button', { name: L.begin, exact: true }).press('Enter')
    await expect.poll(() => focused(page)).toContain(view)
    await end.press('Enter')
    await expect.poll(() => focused(page)).toContain('awr-voiceentry')
  }
})

test('with a draft the focus comes back beside Send, never onto it', async ({ page }) => {
  await open(page, { options: { confirm: false } })
  await box(page).fill('/voice')
  await box(page).press('Enter')
  await expect(bar(page)).toBeVisible()
  await page.getByRole('button', { name: L.text, exact: true }).click()
  await box(page).fill('half a thought')
  await page.getByRole('button', { name: L.end, exact: true }).press('Enter')
  await expect
    .poll(() => page.evaluate(() => window.e2eDom.active()?.getAttribute('aria-label')))
    .toBe(defaultLabels.attach)
  await expect(page.locator('.awr-msg--user')).toHaveCount(0)
})

test('the draft is kept through the screen, the text view and the end', async ({ page }) => {
  await resize(page, 390, 844)
  // With a draft in the box the button in Send's place is Send: its own button here.
  await open(page, { options: { confirm: false, buttonPlace: 'toolbar' } })
  await box(page).fill('half a thought')
  await entry(page).click()
  await expect(screen(page)).toBeVisible()
  await expect(box(page)).toBeHidden()
  await page.getByRole('button', { name: L.text, exact: true }).click()
  await expect(box(page)).toHaveValue('half a thought')
  await box(page).fill('half a thought, and more')
  await page.getByRole('button', { name: L.backToVoice, exact: true }).click()
  await expect(screen(page)).toBeVisible()
  await page.getByRole('button', { name: L.end, exact: true }).click()
  await expect(box(page)).toHaveValue('half a thought, and more')
  // The indicator's tap goes to the chat and back.
  await entry(page).click()
  await chip(page).click()
  await expect(screen(page)).toHaveCount(0)
  await expect(bar(page)).toBeVisible()
  await expect(box(page)).toBeHidden()
  await chip(page).click()
  await expect(screen(page)).toBeVisible()
})

test('on a wide chat the bar stands in the message box’s place; "Text" brings the box back', async ({
  page,
}) => {
  await open(page, { options: { confirm: false, buttonPlace: 'toolbar' } })
  await box(page).fill('a draft')
  await entry(page).click()
  await expect(bar(page)).toBeVisible()
  await expect(box(page)).toBeHidden()
  // Off the window's edge, also where a host took the footer's padding away.
  const gap = await page.evaluate(() => {
    const footer = window.e2eDom.all('.awr-chat__footer')[0] as HTMLElement
    footer.style.paddingBottom = '0'
    const bar = window.e2eDom.all('.awr-voicebar')[0]!
    return footer.getBoundingClientRect().bottom - bar.getBoundingClientRect().bottom
  })
  expect(gap).toBeGreaterThanOrEqual(8)
  await page.getByRole('button', { name: L.text, exact: true }).click()
  await expect(box(page)).toHaveValue('a draft')
  await expect(bar(page)).toBeVisible()
  await chip(page).click()
  await expect(box(page)).toBeHidden()
})

test('a request for approval is answered by its own buttons', async ({ page }) => {
  await resize(page, 390, 844)
  await open(page, { state: { microphone: 'on', status: 'listening' } })
  await set(page, { approval: APPROVAL })
  await expect(screen(page).getByText('yes, create it')).toBeVisible()
  await page.waitForTimeout(750)
  await page.getByRole('button', { name: L.allow, exact: true }).click()
  await expect(page.locator('.awr-voiceask')).toHaveCount(0)
  await set(page, { approval: { ...APPROVAL, id: 'a2' } })
  await page.getByRole('button', { name: defaultLabels.deny, exact: true }).click()
  expect(await calls(page)).toEqual(['answer a1 allow', 'answer a2 deny'])
})

test('a long request scrolls in its card: its buttons and the state stay in view', async ({
  page,
}) => {
  const long = 'Delete the reports of December, the drafts of them and every copy. '.repeat(12)
  const LONG = { ...APPROVAL, title: 'Delete all of the reports? '.repeat(4), detail: long }
  // A phone held upright and a small one: neither is low for the usual text.
  for (const [width, height] of [
    [390, 844],
    [320, 568],
  ] as const) {
    await resize(page, width, height)
    await open(page, { state: { microphone: 'on', status: 'listening' }, chat: { history: false } })
    await set(page, { approval: LONG })
    const at = `${width}x${height}`
    const over = (selector: string) =>
      page.locator(selector).evaluate((el) => el.scrollHeight - el.clientHeight)
    // The long text scrolls in its own box, or the card does: never the screen.
    expect(
      (await over('.awr-voiceask__detail')) + (await over('.awr-voiceask')),
      at,
    ).toBeGreaterThan(0)
    expect(await over('.awr-voicescreen'), at).toBeLessThanOrEqual(1)
    for (const name of [L.allow, defaultLabels.deny]) {
      const button = page.getByRole('button', { name, exact: true })
      expect(
        await button.evaluate((el) => {
          const r = el.getBoundingClientRect()
          const hit = window.e2eDom.at(r.left + r.width / 2, r.top + r.height / 2)
          return Boolean(hit && el.contains(hit))
        }),
        `${name} at ${at}`,
      ).toBe(true)
    }
    const state = (await page.locator('.awr-voicescreen__state').boundingBox())!
    const view = (await screen(page).boundingBox())!
    expect(state.y, at).toBeGreaterThanOrEqual(view.y)
  }
})

test('something the screen cannot show brings the chat forward', async ({ page }) => {
  await resize(page, 390, 844)
  await open(page, { state: { microphone: 'on', status: 'listening' } })
  await set(page, { needsChat: true })
  await expect(screen(page)).toHaveCount(0)
  await expect(bar(page)).toBeVisible()
  await set(page, { needsChat: false })
  await expect(screen(page)).toBeVisible()
})

test('the state is announced, politely, never the words', async ({ page }) => {
  await open(page, { state: { microphone: 'on', status: 'listening' } })
  const live = page.locator('.awr-voicesr[aria-live="polite"]')
  await expect(live).toHaveText(L.listening)
  await set(page, { status: 'speaking', said: 'secret words', elapsedSeconds: 9 })
  await expect(live).toHaveText(L.speaking)
  await set(page, { status: 'idle', microphone: 'off' })
  await expect(live).toHaveText(L.ended)
})

test('the indicator stays in view over a side panel and with a header of the host’s own', async ({
  page,
}) => {
  await resize(page, 390, 844)
  await open(page, { state: { microphone: 'on', status: 'listening', elapsedSeconds: 61 } })
  const float = page.locator('.awr-voicefloat')
  await expect(float).toBeHidden()
  await page.getByRole('button', { name: defaultLabels.showHistory }).click()
  await expect(page.locator('.awr-chat__sidebar')).toBeVisible()
  await expect(float).toBeVisible()
  await expect(float).toContainText('1:01')
  const onTop = await float.evaluate((el: HTMLElement) => {
    el.style.pointerEvents = 'auto'
    const r = el.getBoundingClientRect()
    const hit = window.e2eDom.at(r.left + r.width / 2, r.top + r.height / 2)
    el.style.pointerEvents = ''
    return Boolean(hit && el.contains(hit))
  })
  expect(onTop).toBe(true)

  for (const header of ['own', 'none'] as const) {
    await open(page, { header, options: { confirm: false } })
    await entry(page).click()
    await expect(chip(page)).toBeVisible()
    expect(await faults(page), header).toEqual([])
  }
})

test('the message box’s own microphones stop when a conversation starts', async ({
  page,
  context,
}) => {
  await context.addInitScript(() => {
    const tracks: MediaStreamTrack[] = []
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia = async (c) => {
      const stream = await real(c)
      tracks.push(...stream.getTracks())
      return stream
    }
    Object.defineProperty(window, 'e2eTracks', { value: tracks })
  })
  const live = () =>
    page.evaluate(
      () =>
        (window as unknown as { e2eTracks: MediaStreamTrack[] }).e2eTracks.filter(
          (t) => t.readyState === 'live',
        ).length,
    )
  await open(page, {
    dictation: true,
    chat: { composer: { voiceMessage: true } },
    // Over the box's own microphone the button in Send's place is Send: its own button here.
    options: { confirm: false, buttonPlace: 'toolbar' },
  })
  await page.getByRole('button', { name: defaultLabels.dictate }).click()
  await expect.poll(() => calls(page)).toEqual(['dictation on'])
  await entry(page).click()
  await expect.poll(() => calls(page)).toContain('dictation off')
  await page.getByRole('button', { name: L.end, exact: true }).click()

  await page.getByRole('button', { name: defaultLabels.recordVoiceMessage }).click()
  await expect.poll(live).toBe(1)
  await entry(page).click()
  await expect.poll(live).toBe(0)
})

for (const theme of ['dark', 'light'] as const) {
  test(`every state at every size, ${theme}: nothing cut, covered or scrolling sideways`, async ({
    page,
  }) => {
    test.slow()
    await open(page, { chat: { theme, history: false } })
    for (const [width, height] of SIZES) {
      await resize(page, width, height)
      for (const [state, patch] of STATES) {
        await set(page, { ...ON, ...patch })
        expect(await faults(page), `${state} at ${width}x${height}`).toEqual([])
      }
    }
  })
}

test('the dialog fits every size', async ({ page }) => {
  await open(page, {
    options: {
      warnAutopilot: true,
      limits: { silenceMinutes: 3, maxMinutes: 30, inSettings: true },
      ways: [
        {
          id: 'live',
          title: 'Streaming, with a long name of its provider',
          price: '≈ $0.012 / min',
          note: 'Answers in about a second. The sound of the microphone goes to the provider with your key.',
        },
        { id: 'chained', title: 'Recognition and speech', price: '≈ $0.02 / min' },
      ],
    },
  })
  await entry(page).click()
  for (const [width, height] of SIZES) {
    await resize(page, width, height)
    expect(await faults(page), `${width}x${height}`).toEqual([])
  }
})

/** A phone on its side, and the same with less: the chat list beside it makes it narrow too. */
const LOW = [
  [844, 390],
  [740, 360],
  [667, 375],
  [568, 320],
] as const
/** Small phones held upright: low only where the text is large. */
const UPRIGHT = [
  [320, 568],
  [390, 844],
] as const

const ANNOUNCING = {
  ...APPROVAL,
  say: undefined,
  auto: { line: 'It runs in 5 s. Say anything to hold it.', stop: 'Stop' },
}

/** What the conversation shows while it goes on; nothing of it may need a scroll. */
const ONGOING: [string, Patch][] = [
  ['listening', {}],
  ['thinking', { status: 'thinking' }],
  ['opening', { microphone: 'opening', status: 'idle', heard: '', heardInterim: '' }],
  ['working', { working: true }],
  ['reconnecting', { reconnecting: true }],
  ['closing', { closing: 'silence', status: 'speaking', said: 'I have not heard you.' }],
  ['speaking', { status: 'speaking', said: 'Two steps of four are done. '.repeat(20) }],
  ['waiting', { approval: APPROVAL }],
  ['announcing', { approval: ANNOUNCING }],
  ['overheard', { heard: '', heardInterim: '', overheard: OVERHEARD }],
]

/**
 * A low screen holds all of it: no scroll (what a scroll takes off goes under the header), each
 * part whole, inside the screen and beside the others, and the state's words unbroken.
 */
const fitFaults = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = []
    const d = window.e2eDom
    const screen = d.all('.awr-voicescreen')[0]
    if (!screen) return ['no screen']
    const over = screen.scrollHeight - screen.clientHeight
    if (over > 1) out.push(`the screen scrolls by ${over}`)
    const side = screen.scrollWidth - screen.clientWidth
    if (side > 1) out.push(`the screen scrolls sideways by ${side}`)
    const view = screen.getBoundingClientRect()
    const header = d.all('.awr-chat__header')[0]?.getBoundingClientRect()
    if (header && view.top < header.bottom - 1) out.push('the screen is under the header')
    const shown = (el: Element) => {
      const s = getComputedStyle(el)
      const r = el.getBoundingClientRect()
      return s.visibility !== 'hidden' && s.display !== 'none' && r.width > 1 && r.height > 1
    }
    const name = (el: Element) => el.getAttribute('class')!.split(' ')[0]!
    const within = (r: DOMRect, box: DOMRect) =>
      r.top >= box.top - 1 &&
      r.bottom <= box.bottom + 1 &&
      r.left >= box.left - 1 &&
      r.right <= box.right + 1
    /** Inside the screen and inside every box between that cuts what leaves it. */
    const whole = (el: Element) => {
      const r = el.getBoundingClientRect()
      for (let up = el.parentElement; up && up !== screen; up = up.parentElement)
        if (getComputedStyle(up).overflowY !== 'visible' && !within(r, up.getBoundingClientRect()))
          return false
      return within(r, view)
    }
    const all = (selector: string) => d.all(`.awr-voicescreen ${selector}`).filter(shown)
    for (const el of all(
      ':is(.awr-voiceorb, .awr-voicescreen__state, .awr-voicescreen__hint, .awr-voicectl__circle)',
    ))
      if (!whole(el)) out.push(`${name(el)} is cut`)
    for (const button of all(':is(.awr-voiceask, .awr-voiceoverheard) button')) {
      if (!whole(button)) out.push(`the button "${button.textContent}" is cut`)
    }
    // What is asked is read over the card's buttons, scrolled or not.
    const card = all('.awr-voiceask')[0]
    const foot = all('.awr-voiceask__actions')[0]
    if (card && foot) {
      const room = foot.getBoundingClientRect().top - card.getBoundingClientRect().top
      if (room < 48) out.push(`the card has ${Math.round(room)} px to read in`)
    }
    const state = all('.awr-voicescreen__state')[0]
    if (!state) out.push('no state')
    const text = state?.firstChild
    for (const word of text?.textContent?.matchAll(/\S+/g) ?? []) {
      const range = document.createRange()
      range.setStart(text!, word.index)
      range.setEnd(text!, word.index + word[0].length)
      const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top)))
      if (lines.size > 1) out.push(`"${word[0]}" is broken`)
    }
    const blocks = all(
      ':is(.awr-voiceorb, .awr-voicescreen__head, .awr-voiceoverheard, .awr-voicescreen__hint, .awr-voiceask, .awr-voicescreen__controls)',
    )
    blocks.forEach((a, i) => {
      for (const b of blocks.slice(i + 1)) {
        const p = a.getBoundingClientRect()
        const q = b.getBoundingClientRect()
        const x = Math.min(p.right, q.right) - Math.max(p.left, q.left)
        const y = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top)
        if (x > 1 && y > 1) out.push(`${name(a)} lies over ${name(b)}`)
      }
    })
    return out
  })

for (const [what, options] of [
  ['', {}],
  [' in German', { lang: 'de' }],
  [' in Russian', { lang: 'ru' }],
  [' with text at 200 %', { chat: { style: { '--awr-font-size': '28px' } as never } }],
  [
    ' in German with text at 200 %',
    { lang: 'de', chat: { style: { '--awr-font-size': '28px' } as never } },
  ],
] as [string, VoicePageOptions][]) {
  test(`a low or small chat holds the whole screen, the list open or closed${what}`, async ({
    page,
  }) => {
    test.slow()
    const faultsSeen: string[] = []
    for (const [width, height] of [...LOW, ...UPRIGHT])
      for (const list of [false, true]) {
        await page.setViewportSize({ width, height })
        await open(page, options)
        const sidebar = page.locator('.awr-chat__sidebar')
        // A wide chat begins with its list open, a narrow one with it closed.
        if ((await sidebar.count()) !== (list ? 1 : 0)) {
          await page.locator('.awr-chat__header button[aria-pressed]').first().click()
          await settle(page)
        }
        await expect(sidebar).toHaveCount(list ? 1 : 0)
        for (const autopilot of [false, true])
          for (const [state, patch] of ONGOING) {
            await set(page, { ...ON, autopilot, ...patch })
            const at = `${state}, autopilot ${autopilot}, ${width}x${height}, list ${list}`
            for (const fault of await fitFaults(page)) faultsSeen.push(`${at}: ${fault}`)
          }
      }
    expect(faultsSeen).toEqual([])
  })
}

const DIALOG_WAYS = [
  {
    id: 'live',
    title: 'Streaming from Google AI',
    price: 'About $0.012 a minute',
    note: 'The sound goes to Google AI with your key, and Google answers aloud.',
  },
  {
    id: 'chained',
    title: 'Recognition and read aloud',
    price: 'About $0.02 to $0.03 a minute',
    note: 'The sound goes to Google AI with your key to be written down. Your browser reads answers.',
  },
]

for (const [what, options] of [
  ['', {}],
  [' in Russian', { lang: 'ru' }],
  [' with text at 200 %', { chat: { style: { '--awr-font-size': '28px' } as never } }],
] as [string, VoicePageOptions][]) {
  test(`the start dialog keeps its buttons whole and in view${what}`, async ({ page }) => {
    const sizes = [[390, 844], [320, 568], ...LOW, [1440, 900]] as const
    let scrolled = 0
    for (const [width, height] of sizes) {
      const at = `${width}x${height}`
      await page.setViewportSize({ width, height })
      await open(page, {
        ...options,
        chat: { ...options.chat, history: false },
        options: {
          warnAutopilot: true,
          limits: { silenceMinutes: 3, maxMinutes: 30, inSettings: true },
          ways: DIALOG_WAYS,
        },
      })
      await entry(page).click()
      await settle(page)
      const seen = await page.evaluate(() => {
        const d = window.e2eDom
        const out: string[] = []
        const dialog = d.all('.awr-voicedialog[open]')[0]!
        const box = dialog.getBoundingClientRect()
        const text = d.all('.awr-voicedialog__text')[0]!
        const actions = d.all('.awr-voicedialog__actions')[0]!
        const row = actions.getBoundingClientRect()
        const em = parseFloat(getComputedStyle(dialog).fontSize)
        const narrow = box.width <= 30 * em
        /** So large a text that the buttons stand one under another. */
        const stacked = dialog.clientWidth <= 16 * em
        const buttons = d.all('.awr-voicedialog__actions button').map((button) => {
          const r = button.getBoundingClientRect()
          const word = button.textContent
          if (r.top < box.top || r.bottom > Math.min(box.bottom, innerHeight) + 0.5)
            out.push(`${word}: not whole in view`)
          if (r.left < box.left || r.right > box.right) out.push(`${word}: off the side`)
          if (r.height < (narrow ? 43.5 : 39.5)) out.push(`${word}: ${r.height} px high`)
          if (button.scrollWidth > button.clientWidth + 1) out.push(`${word}: does not fit`)
          const hit = d.at(r.left + r.width / 2, r.top + r.height / 2)
          if (!hit || !button.contains(hit)) out.push(`${word}: covered`)
          return r
        })
        const [cancel, asking, begin] = buttons as [DOMRect, DOMRect, DOMRect]
        if (stacked) {
          if (asking.top < cancel.bottom || begin.top < asking.bottom)
            out.push('not one under another')
        } else if (narrow) {
          // Two side by side, and the one that starts on a row of its own, as wide as both.
          if (Math.abs(cancel.top - asking.top) > 1) out.push('the two are not side by side')
          if (begin.top < cancel.bottom || Math.abs(begin.width - row.width) > 1)
            out.push('the one that starts has no row of its own')
        }
        // What is read: a window of a few lines at least, over the buttons.
        const read = text.getBoundingClientRect()
        if (read.height < 48) out.push(`${read.height} px to read in`)
        if (read.bottom > row.top) out.push('the words lie over the buttons')
        const more = text.scrollHeight - text.clientHeight > 1
        const sign = getComputedStyle(actions, '::before').content !== 'none'
        if (more !== sign) out.push(`more to read: ${more}, its sign: ${sign}`)
        return { out, more }
      })
      expect(seen.out, at).toEqual([])
      if (!seen.more) continue
      scrolled++
      // Read to the end, the sign goes.
      await page
        .locator('.awr-voicedialog__text')
        .evaluate((el) => (el.scrollTop = el.scrollHeight))
      await expect(page.locator('.awr-voicedialog__in'), at).not.toHaveAttribute('data-more', /.*/)
    }
    // A phone on its side does not hold the whole dialog: the sign was seen.
    expect(scrolled).toBeGreaterThan(2)
  })
}

for (const [what, options] of [
  ['right to left', { dir: 'rtl' }],
  ['German', { lang: 'de' }],
  ['Greek', { lang: 'el' }],
  ['text at 200 %', { chat: { style: { '--awr-font-size': '28px' } as never } }],
  ['German text at 200 %', { lang: 'de', chat: { style: { '--awr-font-size': '28px' } as never } }],
] as [string, VoicePageOptions][]) {
  test(`${what}: every state on a phone, on its side and on a desktop`, async ({ page }) => {
    test.slow()
    await open(page, {
      ...options,
      options: { warnAutopilot: true },
      chat: { ...options.chat, history: false },
    })
    await entry(page).click()
    for (const [width, height] of COMPACT) {
      await resize(page, width, height)
      expect(await faults(page), `the dialog at ${width}x${height}`).toEqual([])
    }
    await page.keyboard.press('Escape')
    for (const [width, height] of [...COMPACT, [1440, 900] as const]) {
      await resize(page, width, height)
      for (const [state, patch] of STATES) {
        await set(page, { ...ON, ...patch })
        expect(await faults(page), `${state} at ${width}x${height}`).toEqual([])
      }
    }
    // The text view, with the bar over the message box.
    await set(page, ON)
    await resize(page, 320, 568)
    await page.locator('.awr-voicectl--text').click()
    await settle(page)
    expect(await faults(page), 'the text view').toEqual([])
  })
}

const SAME = ['listening', 'thinking', 'speaking', 'working', 'reconnecting', 'closing']

for (const [what, options] of [
  ['', {}],
  [' with German text at 200 %', { lang: 'de', chat: { style: { '--awr-font-size': '28px' } } }],
] as [string, VoicePageOptions][]) {
  test(`the circle stays where it is, at its size, whatever is going on${what}`, async ({
    page,
  }) => {
    await open(page, options)
    for (const [width, height] of COMPACT) {
      await resize(page, width, height)
      await set(page, ON)
      const parts = [
        '.awr-voicescreen .awr-voiceorb',
        '.awr-voicectl--end',
        '.awr-voicehead .awr-voicechip',
        '.awr-voicescreen__state',
      ]
      const first = await places(page, parts)
      for (const [state, patch] of STATES.filter(([s]) => SAME.includes(s))) {
        await set(page, { ...ON, ...patch })
        const now = await places(page, parts)
        const at = `${state} at ${width}x${height}`
        for (const part of parts.slice(0, 3))
          expect(now[part], `${at}: ${part}`).toEqual(first[part])
        // Upright, the state's line starts where it did (on its side it is centred with words).
        if (height > 430) expect(now[parts[3]!]![1], at).toBe(first[parts[3]!]![1])
      }
    }
  })
}

test('a list of the host’s own has its place: what it holds moves neither circle nor buttons', async ({
  page,
}) => {
  const SCREEN = [
    '.awr-voicescreen .awr-voiceorb',
    '.awr-voicectl--mic',
    '.awr-voicectl--text',
    '.awr-voicectl--end',
  ]
  const WIDE = [
    '.awr-voicebar__mic',
    '.awr-voicebar__text',
    '.awr-voicebar__end',
    '.awr-voicehead .awr-voicechip',
  ]
  const AT = [
    [390, 844],
    [844, 390],
    [1280, 800],
  ] as const
  const rows = page.locator('.e2e-tasks button')
  const list = page.locator('.e2e-tasks')
  // Without the option the screen stands as it does with it.
  const bare: Awaited<ReturnType<typeof places>>[] = []
  await open(page, { state: ON })
  for (const [width, height] of AT.slice(0, 2)) {
    await resize(page, width, height)
    bare.push(await places(page, SCREEN))
  }
  await open(page, { tasks: true, state: ON })
  for (const [i, [width, height]] of AT.entries()) {
    const wide = width === 1280
    const at = `${width}x${height}`
    await resize(page, width, height)
    await set(page, { ...ON, tasks: undefined })
    const parts = wide ? WIDE : SCREEN
    const empty = await places(page, parts)
    if (!wide) expect(empty, at).toEqual(bare[i])
    await set(page, { tasks: 8 })
    await expect(rows).toHaveCount(8)
    await expect(list).toHaveAttribute('data-place', wide ? 'side' : 'screen')
    expect(await places(page, parts), at).toEqual(empty)
    // Room for a row at least; the others are scrolled to.
    const slot = page.locator(wide ? '.awr-voiceside' : '.awr-voicescreen__tasks')
    expect((await slot.boundingBox())!.height, at).toBeGreaterThanOrEqual(56)
    expect(await faults(page), at).toEqual([])

    // The conversation over, the tasks go on: they stay in view, with the message box.
    await set(page, { microphone: 'off', status: 'idle', autopilot: false })
    await expect(rows).toHaveCount(8)
    await expect(list).toHaveAttribute('data-place', wide ? 'side' : 'dock')
    await expect(box(page)).toBeInViewport()
    await rows.last().click()
    await expect(rows.last()).toBeInViewport()
    expect(await faults(page), `${at} after`).toEqual([])
    // Nothing to show: no empty place.
    await set(page, { tasks: undefined })
    await expect(page.locator('.awr-voiceside, .awr-voicetasks')).toHaveCount(0)
  }
  // Beside a request the card has the screen; in the chat's view the list is above the bar.
  await resize(page, 390, 844)
  await set(page, { ...ON, tasks: 3, approval: APPROVAL })
  await expect(page.locator('.awr-voicescreen__tasks')).toBeHidden()
  await set(page, { approval: undefined })
  await chip(page).click()
  await expect(list).toHaveAttribute('data-place', 'dock')
  await expect(bar(page)).toBeVisible()
  expect(await faults(page), 'the chat’s view').toEqual([])
})

test('the assistant’s name: by the state and before its words, the label without one', async ({
  page,
}) => {
  await open(page, { state: ON })
  await resize(page, 390, 844)
  const name = page.locator('.awr-voicescreen__name')
  const speaker = page.locator('.awr-voicescreen__speaker')
  await expect(name).toHaveText(L.assistantName)
  // The person's words are not under its name.
  await expect(speaker).toHaveCount(0)
  await set(page, { assistantName: 'Ada', status: 'speaking', said: 'Done.' })
  await expect(name).toHaveText('Ada')
  await expect(page.locator('.awr-voicescreen__caption')).toHaveText(
    `${L.speakerLine('Ada')} Done.`,
  )
  await resize(page, 1280, 800)
  await expect(page.locator('.awr-voicebar__name')).toHaveText('Ada')
  await set(page, { assistantName: '  ' })
  await expect(page.locator('.awr-voicebar__name')).toHaveText(L.assistantName)
})

/** The circle and the buttons: what neither a name nor a line may move. Upright the state stays
 * too (on its side it is centred with the words). */
const screenParts = (height: number) => [
  '.awr-voicescreen .awr-voiceorb',
  '.awr-voicectl--mic',
  '.awr-voicectl--text',
  '.awr-voicectl--end',
  ...(height > 430 ? ['.awr-voicescreen__state'] : []),
]
const BAR_PARTS = [
  '.awr-voicebar__mic',
  '.awr-voicebar__state',
  '.awr-voicebar__text',
  '.awr-voicebar__end',
]
const PLACES_AT = [
  [390, 844],
  [844, 390],
  [1280, 800],
] as const

/** Shown in one line, the rest behind an ellipsis. */
const ellipsised = (page: Page, selector: string) =>
  page.locator(selector).evaluate((el) => {
    const style = getComputedStyle(el)
    return (
      style.textOverflow === 'ellipsis' &&
      el.scrollWidth > el.clientWidth &&
      el.clientHeight < 2 * parseFloat(style.lineHeight)
    )
  })

test('a long name ends with an ellipsis and moves nothing', async ({ page }) => {
  await open(page, { state: ON })
  for (const [width, height] of PLACES_AT) {
    const wide = width === 1280
    const at = `${width}x${height}`
    const parts = wide ? BAR_PARTS : screenParts(height)
    const name = wide ? '.awr-voicebar__name' : '.awr-voicescreen__name'
    await resize(page, width, height)
    for (const patch of [{}, { status: 'speaking', said: 'Done.' }] as Patch[]) {
      await set(page, { ...ON, ...patch })
      const short = await places(page, parts)
      await set(page, { assistantName: LONG_NAME })
      expect(await places(page, parts), at).toEqual(short)
      expect(await ellipsised(page, name), at).toBe(true)
      expect(await faults(page), at).toEqual([])
    }
    if (!wide) expect(await ellipsised(page, '.awr-voicescreen__speaker'), at).toBe(true)
  }
})

test('words it did not take as said to it: one quiet line with Send, moving nothing', async ({
  page,
}) => {
  await open(page, { state: ON })
  const line = page.locator('.awr-voiceoverheard')
  const send = line.getByRole('button', { name: defaultLabels.send })
  const quiet = { ...ON, heard: '', heardInterim: '' }
  const shown = async (parts: string[], at: string) => {
    await set(page, quiet)
    const before = await places(page, parts)
    await set(page, { overheard: OVERHEARD })
    await expect(line).toContainText(L.notSent('').trim())
    await expect(line).toContainText(OVERHEARD.text.slice(0, 40))
    expect(await places(page, parts), at).toEqual(before)
    // Two lines at most, the rest behind an ellipsis.
    const words = await line.locator('.awr-voiceoverheard__words').evaluate((el) => ({
      lines: el.clientHeight / parseFloat(getComputedStyle(el).lineHeight),
      more: el.scrollHeight > el.clientHeight + 1,
    }))
    expect(words.lines, at).toBeLessThanOrEqual(2.05)
    expect(words.more, at).toBe(true)
    expect(await faults(page), at).toEqual([])
    await set(page, { overheard: undefined })
    await expect(line).toHaveCount(0)
    expect(await places(page, parts), at).toEqual(before)
  }
  for (const [width, height] of PLACES_AT) {
    await resize(page, width, height)
    await shown(width === 1280 ? BAR_PARTS : screenParts(height), `${width}x${height}`)
  }
  // The bar of the chat's view on a phone.
  await resize(page, 390, 844)
  await chip(page).click()
  await shown(BAR_PARTS, 'the chat’s view')

  // "Send" tells the host which words, and the focus stays with the conversation.
  await chip(page).click()
  await set(page, { overheard: OVERHEARD })
  await send.focus()
  await page.keyboard.press('Enter')
  await expect(line).toHaveCount(0)
  expect(await calls(page)).toEqual(['send o1'])
  await expect.poll(() => focused(page)).toContain('awr-voicescreen')
  // A request has the screen to itself.
  await set(page, { overheard: OVERHEARD, approval: APPROVAL })
  await expect(line).toHaveCount(0)
})

test('nothing jumps as the time grows or the state changes in the header and the bar', async ({
  page,
}) => {
  await open(page, { state: { microphone: 'on', status: 'listening', elapsedSeconds: 9 } })
  const parts = [
    '.awr-voicehead .awr-voicechip',
    '.awr-voicebar__mic',
    '.awr-voicebar__end',
    '.awr-voicebar__text',
    '.awr-voicewave',
    '.awr-chat__title',
  ]
  const first = await places(page, parts)
  for (const patch of [
    { elapsedSeconds: 599 },
    { elapsedSeconds: 600, status: 'thinking' },
    { status: 'speaking' },
    { status: 'listening', working: true },
  ] as Patch[]) {
    await set(page, patch)
    expect(await places(page, parts), JSON.stringify(patch)).toEqual(first)
  }
})

test.describe('touch', () => {
  test.use({ hasTouch: true })

  test('every control takes 44 px for a finger', async ({ page }) => {
    await open(page, { options: { warnAutopilot: true }, mute: true })
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true)
    const small = () =>
      page.evaluate(() =>
        window.e2eDom
          .all(
            ':is(.awr-voicehead, .awr-voicescreen, .awr-voicedock, .awr-voicedialog[open]) :is(button, .awr-voiceway)',
          )
          .map((el) => [el.getAttribute('class'), el.getBoundingClientRect()] as const)
          .filter(([, r]) => r.width > 0 && (r.width < 43.5 || r.height < 43.5))
          .map(([name, r]) => `${name}: ${r.width}x${r.height}`),
      )
    for (const [width, height] of [
      [390, 844],
      [844, 390],
      [1440, 900],
    ]) {
      await resize(page, width!, height!)
      const at = `${width}x${height}`
      expect(await small(), `entry ${at}`).toEqual([])
      // The button stands where End was a moment ago.
      await page.waitForTimeout(750)
      await entry(page).click()
      expect(await small(), `dialog ${at}`).toEqual([])
      await page.waitForTimeout(750)
      await dialog(page).getByRole('button', { name: L.begin, exact: true }).click()
      expect(await small(), `talking ${at}`).toEqual([])
      await set(page, { approval: APPROVAL })
      expect(await small(), `approval ${at}`).toEqual([])
      await set(page, { approval: undefined })
      await page.locator('.awr-voicectl--text, .awr-voicebar__text').click()
      await settle(page)
      expect(await small(), `text view ${at}`).toEqual([])
      await page.locator('.awr-voicebar__end').click()
    }
  })
})

test.describe('motion', () => {
  test.use({ motion: true })

  /** Animations of the voice parts that are running. */
  const running = (page: Page) =>
    page.evaluate(
      () =>
        window.e2eDom
          .all('.awr-voiceorb *, .awr-voicewave *')
          .flatMap((el) => el.getAnimations())
          .filter((a) => a.playState === 'running').length,
    )

  test('the circle moves while it speaks; with reduced motion nothing moves', async ({ page }) => {
    await resize(page, 390, 844)
    await open(page, { state: { microphone: 'on', status: 'speaking' } })
    await expect.poll(() => running(page)).toBeGreaterThan(0)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect.poll(() => running(page)).toBe(0)
    await set(page, { status: 'thinking' })
    expect(await running(page)).toBe(0)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    for (const motion of ['reduced', 'none'] as const) {
      await open(page, { state: { microphone: 'on', status: 'speaking' }, chat: { motion } })
      expect(await running(page), motion).toBe(0)
    }
  })
})
