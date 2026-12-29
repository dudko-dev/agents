import type { Locator, Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { startLocalLlm, type LocalLlm } from './local-llm.ts'
import {
  connectGoogle,
  mockGemini,
  plan,
  sidewaysScroll,
  type GeminiCall,
  type GeminiReply,
} from './providers.ts'

// The layout at the sizes of docs/layout-checks.md: boxes and overlaps are measured, pictures are
// never compared. Each test is a fault that reached a screen.

const SIZES = [
  [320, 568], // the narrowest phone
  [568, 320], // the same on its side
  [844, 390], // a phone on its side
  [390, 844],
  [1280, 800],
  [568, 160], // on its side with the keyboard up
] as const

/**
 * The window at another size, once the chat has answered to it: its parts re-lay themselves a few
 * frames later (ResizeObserver, then React), and a sample taken before that could pass by chance.
 */
const resize = async (page: Page, width: number, height: number) => {
  await page.setViewportSize({ width, height })
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        let frames = 10
        const next = () => (frames-- ? requestAnimationFrame(next) : done())
        next()
      }),
  )
}

/** Started on a scripted Gemini: the chat, ready to type. */
const openChat = async (page: Page, script: (c: GeminiCall) => GeminiReply) => {
  await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(page.locator('.awr-composer2__input')).toBeVisible()
}

const send = async (page: Page, text: string) => {
  const box = page.locator('.awr-composer2__input')
  await box.fill(text)
  await expect(async () => {
    if ((await box.inputValue()) !== '') await box.press('Enter')
    await expect(box).toHaveValue('', { timeout: 2_000 })
  }).toPass()
}

/** A control is on the screen and nothing lies over its middle. */
const reachable = async (target: Locator) => {
  await target.scrollIntoViewIfNeeded()
  if (process.env.DEBUG_LAYOUT)
    console.log(
      await target.evaluate((el) => {
        const r = (e: Element) => {
          const b = e.getBoundingClientRect()
          return `${e.className}: x${Math.round(b.left)}-${Math.round(b.right)} y${Math.round(b.top)}-${Math.round(b.bottom)}`
        }
        const b = el.getBoundingClientRect()
        const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
        return [
          innerWidth + 'x' + innerHeight,
          r(el),
          hit ? r(hit) : 'none',
          r(document.querySelector('.awr-chat__body')!),
          r(el.closest('.awr-question, .awr-approval')!),
          document.querySelector('.awr-chat')!.className,
        ].join(' | ')
      }),
    )
  return target.evaluate((el) => {
    const b = el.getBoundingClientRect()
    const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
    return (
      b.top >= -0.5 &&
      b.bottom <= innerHeight + 0.5 &&
      b.left >= -0.5 &&
      b.right <= innerWidth + 0.5 &&
      !!hit &&
      (hit === el || el.contains(hit))
    )
  })
}

/** What of the chat's frame is off the screen or squeezed out, in words. */
const frameFaults = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = []
    const box = (s: string) => document.querySelector(s)!.getBoundingClientRect()
    for (const s of ['.awr-chat__header', '.awr-composer2__input', '.awr-sendbtn']) {
      const b = box(s)
      if (b.top < -0.5 || b.bottom > innerHeight + 0.5 || b.right > innerWidth + 0.5)
        out.push(`${s} at ${Math.round(b.top)}-${Math.round(b.bottom)} of ${innerHeight}`)
    }
    const transcript = box('.awr-chat__body').height
    const least = innerHeight >= 320 ? 120 : 24
    if (transcript < least - 1) out.push(`transcript of ${Math.round(transcript)} px`)
    return out
  })

const atEverySize = async (page: Page, card: Locator, what: string) => {
  for (const [width, height] of SIZES) {
    await resize(page, width, height)
    const at = `${what} at ${width}x${height}`
    await expect.poll(() => frameFaults(page), at).toEqual([])
    expect(await sidewaysScroll(page), at).toBe(0)
    await expect.poll(() => reachable(card), at).toBe(true)
  }
  await resize(page, 1280, 800)
}

test('six attachments, a long draft, waiting messages, a question, then an approval: Send, the header and the card stay reachable', async ({
  page,
}) => {
  let step = 0
  await openChat(page, (c) => {
    if (c.stage === 'planner') return plan('Ask, then count')
    if (c.stage === 'replanner') return { text: '{"decision":"finish","reason":"ok"}' }
    if (c.stage !== 'executor') return { text: 'Done.' }
    step += 1
    if (step === 1) {
      const options = [{ label: 'The first one' }, { label: 'The second one' }]
      return { call: { name: 'ask_user', args: { question: 'Which report first?', options } } }
    }
    return step === 2 ? { call: { name: 'run_js', args: { code: '1 + 1' } } } : { text: 'Done.' }
  })
  await send(page, 'Count the reports')
  const option = page.locator('.awr-question button').filter({ hasText: 'The first one' })
  await expect(option).toBeVisible()
  for (const n of [1, 2, 3, 4]) await send(page, `And message ${n}, sent while the run goes on`)
  await page.locator('.awr-composer2 input[type="file"]').setInputFiles(
    [1, 2, 3, 4, 5, 6].map((n) => ({
      name: `quarterly-report-number-${n}.txt`,
      mimeType: 'text/plain',
      buffer: Buffer.from(`report ${n}`),
    })),
  )
  await expect(page.locator('.awr-composer2 > .awr-files > *')).toHaveCount(6)
  await page
    .locator('.awr-composer2__input')
    .fill(Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of a long draft`).join('\n'))
  await atEverySize(page, option, 'the question')

  await option.click()
  const allow = page.getByRole('button', { name: 'Allow once' })
  await expect(allow).toBeVisible()
  await atEverySize(page, allow, 'the approval')
})

test('a folder six deep: the name is readable, and its size is over no button', async ({
  page,
}) => {
  const path = 'reports/2026/quarter-four/europe/germany/final/quarterly-report-summary.md'
  await openChat(page, (c) => {
    if (c.stage === 'planner') return plan('Write it')
    if (c.stage === 'executor' && !c.functionResponses.length)
      return { call: { name: 'fs_write', args: { path, content: '# Summary' } } }
    return { text: 'Written.' }
  })
  await send(page, 'Write the summary')
  await page.getByRole('button', { name: 'Allow once' }).click()
  await expect(page.getByText('Written.').first()).toBeVisible()
  const show = page.getByRole('button', { name: 'Show files' })
  if ((await show.getAttribute('aria-pressed')) !== 'true') await show.click()
  const closed = page.locator('.awr-filelist__folderhead[aria-expanded="false"]')
  for (let depth = 0; depth < 6; depth++) if (await closed.count()) await closed.first().click()
  await expect(page.locator('.awr-filelist__item')).toBeVisible()
  for (const [width, height] of [
    [1280, 800],
    [390, 844],
    [320, 568],
  ]) {
    await resize(page, width!, height!)
    await expect(page.locator('.awr-filelist__item')).toBeVisible()
    const faults = await page.locator('.awr-filelist').evaluate((list) => {
      const out: string[] = []
      for (const row of list.querySelectorAll('.awr-filelist__item, .awr-filelist__folderhead')) {
        const name = row.querySelector('.awr-filelist__name, .awr-filelist__foldername')!
        const width = name.getBoundingClientRect().width
        if (width < 60) out.push(`${name.textContent}: ${Math.round(width)} px`)
        const size = row.querySelector('.awr-filelist__size')?.getBoundingClientRect()
        const button = row.querySelector('.awr-iconbtn')?.getBoundingClientRect()
        if (size && button && size.right > button.left + 0.5 && size.bottom > button.top + 0.5)
          out.push(`${name.textContent}: the size lies over a button`)
      }
      return out
    })
    expect(faults, `${width}x${height}`).toEqual([])
  }
})

/** A phone on its side with a notch: what is drawn must stay inside these. */
const INSETS = { top: 0, right: 59, bottom: 21, left: 59 }

const emulateInsets = async (page: Page) => {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setSafeAreaInsetsOverride' as never, { insets: INSETS } as never)
}

/** What `selector` shows is inside the insets (waited for: nothing drawn would pass too). */
const expectInside = async (page: Page, selector: string) => {
  await expect(page.locator(selector).first()).toBeVisible()
  const under = () =>
    page.locator(selector).evaluateAll(
      (parts, inset) =>
        parts
          .filter((el) => {
            const b = el.getBoundingClientRect()
            return (
              b.width > 0 &&
              (b.left < inset.left - 0.5 ||
                b.right > innerWidth - inset.right + 0.5 ||
                b.top < -0.5 ||
                b.bottom > innerHeight - inset.bottom + 0.5)
            )
          })
          .map((el) => el.getAttribute('class') || el.tagName),
      INSETS,
    )
  await expect.poll(under, selector).toEqual([])
}

/** Fields of the open dialog that something lies over while they have the focus. */
const coveredFields = (page: Page) =>
  page.evaluate(async () => {
    const out: string[] = []
    const fields = document.querySelectorAll<HTMLElement>(
      'dialog[open] input:not([type=hidden]), dialog[open] select, dialog[open] textarea',
    )
    for (const field of fields) {
      field.focus()
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      const b = field.getBoundingClientRect()
      for (const y of [b.top + 2, b.top + b.height / 2, b.bottom - 2]) {
        const hit = document.elementFromPoint(b.left + b.width / 2, y)
        if (hit === field || hit?.closest('label')?.contains(field)) continue
        out.push(`${field.getAttribute('type') ?? field.tagName} under ${hit?.className}`)
        break
      }
    }
    return out
  })

const openSettingsTab = async (page: Page, name: string) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('tab', { name, exact: true }).click()
}

test('a notch: the menus, the graph and the backup dialog stay inside it, and no field is under the dialog’s buttons', async ({
  page,
}) => {
  await page.setViewportSize({ width: 844, height: 390 })
  const graph = {
    thought: 'two steps',
    entry: 'a',
    nodes: [
      { id: 'a', role: 'Collect', instructions: 'Collect the facts.' },
      { id: 'b', role: 'Compare', instructions: 'Compare them.' },
    ],
    edges: [{ from: 'a', to: 'b' }],
  }
  await openChat(page, (c) => {
    if (c.system.includes('You are the Orchestrator')) return { text: JSON.stringify(graph) }
    if (c.stage === 'planner') return plan('Answer')
    return { text: 'Done.' }
  })
  await send(page, '/orchestrate compare a and b')
  await expect(page.locator('.awr-graph-open')).toBeVisible()
  await emulateInsets(page)

  await page.getByRole('button', { name: 'Commands', exact: true }).click()
  await expectInside(page, '.awr-menu')
  await page.keyboard.press('Escape')
  await page.locator('.awr-popwrap--model .awr-tchip--btn').click()
  await expectInside(page, '.awr-menu')
  await page.keyboard.press('Escape')
  await page.locator('.awr-graph-open').click()
  await expectInside(page, '.awr-graph__panel, .awr-graph__head button')
  await page.keyboard.press('Escape')

  // A narrower phone on its side: the dialog's own width has to leave the insets.
  await resize(page, 667, 375)
  await openSettingsTab(page, 'App and data')
  await page.locator('[aria-labelledby="set-backup"] .btn--primary').click()
  const dialog = page.getByTestId('backup-dialog')
  await expect(dialog).toBeVisible()
  const keys = dialog.locator('input[type=checkbox]').first()
  if (await keys.count()) await keys.check({ force: true })
  // The dialog scrolls: its box is what a notch could cover.
  await expectInside(page, '[data-testid="backup-dialog"]')
  expect(await coveredFields(page), 'at 667x375').toEqual([])
})

/** Words of the page that are broken over two lines: a column of letters. */
const brokenWords = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = []
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const node = walker.currentNode as Text
      const el = node.parentElement!
      if (!el.checkVisibility() || el.closest('code, textarea, select, option, script, style'))
        continue
      // A word as a person reads one: what has a place to break of its own is left out.
      for (const m of node.data.matchAll(/[^\s\-‐–/.@:_()]+/g)) {
        if (m[0].length < 2 || m[0].length > 30) continue
        const range = document.createRange()
        range.setStart(node, m.index)
        range.setEnd(node, m.index + m[0].length)
        const tops = [...range.getClientRects()].filter((r) => r.width > 0.5).map((r) => r.top)
        if (tops.length && Math.max(...tops) - Math.min(...tops) > 6) out.push(m[0])
      }
    }
    return out
  })

for (const { locale, text } of [
  { locale: 'ru-RU', text: 100 },
  { locale: 'de-DE', text: 100 },
  { locale: 'en-US', text: 200 },
]) {
  test.describe(`${locale}, text at ${text}%`, () => {
    test.use({ locale })
    test('Settings at 320 px: no word is broken in two', async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 700 })
      if (text !== 100) {
        const cdp = await page.context().newCDPSession(page)
        await cdp.send('Page.enable')
        await cdp.send('Page.setFontSizes', {
          fontSizes: { standard: (16 * text) / 100, fixed: (13 * text) / 100 },
        })
      }
      await mockGemini(page, () => ({ text: 'Hi.' }))
      await page.goto('./')
      await page.getByRole('button', { name: /^Google AI/ }).click()
      await page.locator('input[type="password"]').fill('AIza-test-key')
      await page.locator('form button[type="submit"]').click()
      await page.locator('button.btn--primary').last().click()
      await page.locator('.awr-composer2__input').waitFor()
      await page.locator('.awr-chat__header button[aria-label]').last().click()
      const tabs = page.locator('.settings [role="tab"]')
      await expect(tabs.first()).toBeVisible()
      for (const tab of await tabs.all()) {
        await tab.click()
        const name = (await tab.textContent()) ?? ''
        await expect(page.getByRole('tabpanel')).toBeVisible()
        await expect.poll(() => brokenWords(page), name).toEqual([])
      }
      // The dialogs' own words too, and on the tallest text no field under their buttons.
      await page.locator('[aria-labelledby="set-backup"] .btn--primary').click()
      await expect(page.getByTestId('backup-dialog')).toBeVisible()
      expect(await brokenWords(page), 'the backup dialog').toEqual([])
      if (text !== 100) expect(await coveredFields(page)).toEqual([])
    })
  })
}

/** What of the composer's bar lies over its neighbour, and whether the model's name is cut. */
const barFaults = (page: Page) =>
  page.locator('.awr-composer2 > .awr-toolbar').evaluate((bar) => {
    const out: string[] = []
    const label = bar.querySelector('.awr-popwrap--model .awr-tchip__label')!
    if (label.scrollWidth > label.clientWidth + 1) out.push(`${label.textContent} is cut`)
    // The chip's words stay inside it. (Not `scrollWidth`: the unseen 44 px hit area counts.)
    const chip = bar.querySelector('.awr-popwrap--model > .awr-tchip')!
    for (const word of chip.children)
      if (word.getBoundingClientRect().right > chip.getBoundingClientRect().right + 0.5)
        out.push(`${word.textContent} sticks out of the chip`)
    const parts = [...bar.querySelectorAll<HTMLElement>('button, .awr-tchip')]
      .filter((el) => !el.closest('.awr-menu') && el.getBoundingClientRect().width > 0)
      .map((el) => el.getBoundingClientRect())
    parts.forEach((a, i) => {
      const b = parts[i + 1]
      if (b && a.right > b.left + 0.5) out.push(`part ${i} lies over the next`)
    })
    return out
  })

test.describe('Russian, a touch screen', () => {
  test.use({ locale: 'ru-RU', hasTouch: true, isMobile: true })
  test('the model’s chip keeps its name while a helper runs', async ({ page }) => {
    const held = new Promise<void>(() => {})
    await mockGemini(page, (c) => {
      if (c.stage === 'planner') return plan('Ask a helper')
      if (c.stage !== 'executor') return { text: 'Done.' }
      if (!c.tools.includes('spawn_subagent')) return { text: 'Done.', waitFor: held }
      return { call: { name: 'spawn_subagent', args: { task: 'Check.', role: 'Checker' } } }
    })
    await page.goto('./')
    await page.getByRole('button', { name: /^Google AI/ }).click()
    await page.getByLabel('API-ключ').fill('AIza-test-key')
    await page.getByRole('button', { name: 'Подключить' }).click()
    await page.getByRole('button', { name: 'Начать разговор' }).click()
    await expect(page.locator('.awr-composer2__input')).toBeVisible()
    await send(page, 'Проверь')
    await expect(page.locator('.awr-agents')).toBeVisible()
    for (const [width, height] of [
      [320, 568],
      [844, 390],
    ]) {
      await resize(page, width!, height!)
      await expect.poll(() => barFaults(page), `${width}x${height}`).toEqual([])
    }
  })

  test('a finger has 44 px on the icon buttons', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await mockGemini(page, () => ({ text: 'Hi.' }))
    await page.goto('./')
    await page.getByRole('button', { name: /^Google AI/ }).click()
    await page.getByLabel('API-ключ').fill('AIza-test-key')
    await page.getByRole('button', { name: 'Подключить' }).click()
    await page.getByRole('button', { name: 'Начать разговор' }).click()
    await expect(page.locator('.awr-composer2__input')).toBeVisible()
    const small = await page
      .locator('.awr-chat :is(.awr-iconbtn, .awr-sendbtn)')
      .evaluateAll((buttons) =>
        buttons
          .filter((el) => el.checkVisibility())
          .filter((el) => {
            const b = el.getBoundingClientRect()
            const x = b.left + b.width / 2
            // 21 px above and below the middle: the button still answers there.
            return [-21, 21].some((dy) => {
              const hit = document.elementFromPoint(x, b.top + b.height / 2 + dy)
              return !hit || !(hit === el || el.contains(hit))
            })
          })
          .map((el) => el.getAttribute('aria-label') ?? el.className),
      )
    expect(small).toEqual([])
  })
})

let server: LocalLlm | undefined
test.afterEach(async () => {
  await server?.close()
  server = undefined
})

test('the model picker: long ids that differ at their ends are told apart at 320 px, and it stays inside a notch', async ({
  page,
  baseURL,
}) => {
  const stem = 'accounts/fireworks/models/llama-v3p1-405b-instruct-turbo'
  server = await startLocalLlm({
    cors: new URL(baseURL!).origin,
    // Past 20 models the composer's menu offers the search.
    models: [
      `${stem}-long-context`,
      `${stem}-short-context`,
      ...Array.from({ length: 24 }, (_, i) => `meta-llama/Llama-3.3-70B-Instruct-${i}`),
    ],
  })
  await page.setViewportSize({ width: 320, height: 700 })
  await page.goto('./')
  await page.getByRole('button', { name: /^Your server/ }).click()
  await page.getByLabel('Server address').fill(server.url)
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await page.locator('.awr-popwrap--model .awr-tchip--btn').click()
  await page.getByRole('menuitemradio', { name: 'Search all models…' }).click()
  const picker = page.getByTestId('model-picker')
  await expect(picker).toBeVisible()
  await picker.getByRole('combobox').fill('llama v3p1')
  for (const end of ['long-context', 'short-context']) {
    const row = picker.getByRole('option').filter({ hasText: end })
    await expect(row).toHaveCount(1)
    // The last letter of the name is on the screen, not behind an ellipsis.
    const seen = await row.evaluate((el, end) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      while (walker.nextNode()) {
        const node = walker.currentNode as Text
        if (!node.data.endsWith(end)) continue
        const range = document.createRange()
        range.setStart(node, node.length - 1)
        range.setEnd(node, node.length)
        const at = range.getBoundingClientRect()
        const hit = document.elementFromPoint(at.right - 1, at.top + at.height / 2)
        return at.width > 0 && !!hit && el.contains(hit)
      }
      return false
    }, end)
    expect(seen, end).toBe(true)
  }
  await resize(page, 812, 375)
  await emulateInsets(page)
  await expectInside(page, '[data-testid="model-picker"]')
})

test('with no script and no style, "Reload" can be pressed', async ({ page }) => {
  // The tries of recover.js are used up: the page is left with its words and its button.
  await page.addInitScript(() => sessionStorage.setItem('agent-app:load-tries', '3'))
  await page.route('**/app/assets/*.{js,css}', (route) =>
    route.fulfill({ status: 404, body: 'gone' }),
  )
  for (const [width, height] of [
    [320, 568],
    [844, 390],
    [1280, 800],
  ]) {
    await page.setViewportSize({ width: width!, height: height! })
    await page.goto('./')
    const button = page.locator('#load-failed button')
    await expect(button).toBeVisible()
    expect(await reachable(button), `${width}x${height}`).toBe(true)
  }
})
