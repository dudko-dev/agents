import { expect, test, type Locator, type Page } from './test.ts'
import { startPageServer, type IPageServer } from './page-server.ts'
import type { SearchMount, SearchPageApi } from './fixtures/search-page.ts'

/**
 * The search of the chats and files panels, in a browser: what is found and opened, the keys, the
 * two switches, and how it moves - sampled frame by frame.
 */

let site: IPageServer

test.beforeAll(async () => {
  site = await startPageServer('search-page.ts')
})

test.afterAll(async () => {
  await site.close()
})

const mount = async (page: Page, options: SearchMount) => {
  await page.goto(site.url)
  await expect(page.locator('#status')).toHaveText('ready')
  await page.evaluate(
    (o) => (window as unknown as { searchPage: SearchPageApi }).searchPage.mount(o),
    options,
  )
  await expect(page.locator('#chat .awr-chat')).toBeVisible()
}

const api = <K extends 'write' | 'removeChat'>(page: Page, call: K, ...args: string[]) =>
  page.evaluate(
    ([name, values]) => {
      const fixture = (window as unknown as { searchPage: Record<string, Function> }).searchPage
      return fixture[name as string]!(...(values as string[]))
    },
    [call, args] as const,
  )

const chats = (page: Page) => page.locator('#chat .awr-chat__sidebar')
const files = (page: Page) => page.locator('#chat .awr-chat__files')
const field = (panel: Locator) => panel.locator('.awr-find__input')
const rows = (panel: Locator) => panel.locator('.awr-find__item:not([data-awr-ghost])')
const sections = (panel: Locator) => panel.locator('.awr-find__section:not([data-awr-ghost])')

const HOUR = 3_600_000
const NOW = Date.UTC(2026, 9, 1)

const CHATS: NonNullable<SearchMount['chats']> = [
  {
    id: 'trip',
    title: 'Trip to Tokyo',
    at: NOW - HOUR,
    messages: [
      ['user', 'Plan three days'],
      ['assistant', 'Day one: **Asakusa** and the river.'],
    ],
  },
  {
    id: 'food',
    title: 'Dinner ideas',
    at: NOW - 2 * HOUR,
    messages: [
      ['user', 'Something like ramen from Tokyo, please'],
      ...Array.from({ length: 30 }, (_, i): [string, string] => [
        'assistant',
        `Idea ${i + 1}: a long paragraph about broth and noodles that takes some room.`,
      ]),
      ['assistant', 'The last one: a Tokyo style shoyu broth.'],
    ],
  },
  {
    id: 'ru',
    title: 'Ёлка и подарки',
    at: NOW - 3 * HOUR,
    messages: [['user', 'Купить гирлянду в ｓｔｏｒｅ Café']],
  },
  {
    id: 'xss',
    title: '<img src=x onerror="window.pwned=1">',
    at: NOW - 4 * HOUR,
    messages: [['user', 'markup <b>in a title</b>']],
  },
]

const FILES: NonNullable<SearchMount['files']> = [
  ['/notes/tokyo-plan.md', 'Asakusa first'],
  ['/notes/recipes.md', 'Ramen: broth, noodles, an egg'],
  ['/out/broth.txt', 'nothing here'],
]

const BOTH = { defaultHistoryOpen: true, defaultFilesOpen: true }

test('a page with a focus rule of its own: one ring, around the box, none inside', async ({
  page,
}) => {
  await mount(page, { chats: CHATS, files: FILES, props: BOTH, width: 1100 })
  await page.addStyleTag({ content: ':focus-visible { outline: 2px solid red }' })
  for (const [input, box] of [
    [field(chats(page)), chats(page).locator('.awr-find__field')],
    [field(files(page)), files(page).locator('.awr-find__field')],
    [page.locator('.awr-composer2__input'), page.locator('.awr-composer2')],
  ] as const) {
    const shadow = () => box.evaluate((el) => getComputedStyle(el).boxShadow)
    const quiet = await shadow()
    await input.focus()
    await expect(input).toBeFocused()
    await expect(input).toHaveCSS('outline-style', 'none')
    await expect.poll(shadow).not.toBe(quiet)
  }
})

test('chats: titles first, then messages; a result opens the chat at the message', async ({
  page,
}) => {
  await mount(page, { chats: CHATS, props: { defaultHistoryOpen: true } })
  const panel = chats(page)
  await field(panel).fill('tokyo')
  await expect(sections(panel)).toHaveText(['In the title · 1', 'In messages · 1'])
  await expect(rows(panel)).toHaveCount(2)
  await expect(rows(panel).nth(0).locator('mark')).toHaveText(['Tokyo'])
  await expect(rows(panel).nth(1)).toContainText('matches: 2')
  await expect(rows(panel).nth(1).locator('.awr-find__snippet mark')).toHaveText(['Tokyo'])
  // The list is not on the screen while the results are.
  await expect(panel.locator('.awr-history__list')).toBeHidden()

  await rows(panel).nth(1).getByRole('button').click()
  const message = page.locator('#chat [data-awr-message="food-0"]')
  await expect(message).toBeInViewport()
  await expect(message).toHaveClass(/is-found/)
  // The mark goes by itself, and nothing pulls the transcript back to its end.
  await expect(message).not.toHaveClass(/is-found/, { timeout: 5000 })
  await expect(message).toBeInViewport()
  // The field keeps the query: the results stay.
  await expect(field(panel)).toHaveValue('tokyo')
})

test('where nothing moves, a found message is still marked, then the mark goes', async ({
  page,
}) => {
  await mount(page, { chats: CHATS, props: { defaultHistoryOpen: true, motion: 'none' } })
  const panel = chats(page)
  await field(panel).fill('tokyo')
  await rows(panel).nth(1).getByRole('button').click()
  const message = page.locator('#chat [data-awr-message="food-0"]')
  await expect(message).toHaveClass(/is-found/)
  await page.waitForTimeout(400)
  await expect(message).not.toHaveCSS('box-shadow', 'none')
  await expect(message).toHaveCSS('animation-name', 'none')
  await expect(message).not.toHaveClass(/is-found/, { timeout: 5000 })
  await expect(message).toHaveCSS('box-shadow', 'none')
})

test('what is found: Russian, accents, full width, several words; a title is text', async ({
  page,
}) => {
  await mount(page, { chats: CHATS, props: { defaultHistoryOpen: true } })
  const panel = chats(page)
  for (const [query, title, mark] of [
    ['елка', 'Ёлка и подарки', 'Ёлка'],
    ['cafe', 'Ёлка и подарки', 'Café'],
    ['store', 'Ёлка и подарки', 'ｓｔｏｒｅ'],
    ['river asakusa', 'Trip to Tokyo', undefined],
  ] as const) {
    await field(panel).fill(query)
    await expect(rows(panel), query).toHaveCount(1)
    await expect(rows(panel).locator('.awr-find__title'), query).toHaveText(title)
    if (mark) await expect(rows(panel).locator('mark').first(), query).toHaveText(mark)
  }
  await field(panel).fill('onerror')
  await expect(rows(panel).locator('.awr-find__title')).toHaveText(
    '<img src=x onerror="window.pwned=1">',
  )
  await expect(panel.locator('img, b')).toHaveCount(0)
  expect(await page.evaluate(() => (window as { pwned?: number }).pwned)).toBeUndefined()
})

test('files: by name, then in the text; preview, download and delete from a result', async ({
  page,
}) => {
  await mount(page, { files: FILES, props: { defaultFilesOpen: true } })
  const panel = files(page)
  await field(panel).fill('broth')
  await expect(sections(panel)).toHaveText(['By name · 1', 'In the text · 1'])
  await expect(rows(panel).nth(0)).toContainText('broth.txt')
  await expect(rows(panel).nth(0).locator('.awr-find__folder')).toHaveText('out')
  await expect(rows(panel).nth(1)).toContainText('recipes.md')
  await expect(rows(panel).nth(1).locator('.awr-find__snippet mark')).toHaveText(['broth'])

  await rows(panel).nth(1).locator('.awr-find__hit').click()
  await expect(panel.locator('.awr-filepreview pre')).toContainText('noodles')

  const download = page.waitForEvent('download')
  await panel.getByRole('button', { name: 'Download /out/broth.txt' }).click()
  expect((await download).suggestedFilename()).toBe('broth.txt')

  await panel.getByRole('button', { name: 'Delete /out/broth.txt' }).click()
  await expect(rows(panel)).toHaveCount(1)
  await expect(sections(panel)).toHaveText(['In the text · 1'])
  // Clearing brings the list back, without the deleted file.
  await panel.getByRole('button', { name: 'Clear search' }).click()
  await expect(panel.locator('.awr-filelist__item')).toHaveCount(2)
  await expect(rows(panel)).toHaveCount(0)
})

test('a chat or a file that changes while results are shown: the list follows', async ({
  page,
}) => {
  await mount(page, { chats: CHATS, files: FILES, props: BOTH, width: 1100 })
  await field(chats(page)).fill('tokyo')
  await expect(rows(chats(page))).toHaveCount(2)
  await api(page, 'removeChat', 'trip')
  await expect(rows(chats(page))).toHaveCount(1)
  await expect(sections(chats(page))).toHaveText(['In messages · 1'])

  await field(files(page)).fill('tokyo')
  await expect(rows(files(page))).toHaveCount(1)
  await api(page, 'write', '/new/tokyo-2.md', 'x')
  await expect(rows(files(page))).toHaveCount(2)
})

test('keys: down into the results and back, Enter opens the first, Esc clears', async ({
  page,
}) => {
  await mount(page, { chats: CHATS, props: { defaultHistoryOpen: true } })
  const panel = chats(page)
  const input = field(panel)
  await input.fill('tokyo')
  await expect(rows(panel)).toHaveCount(2)
  await input.press('ArrowDown')
  await expect(rows(panel).nth(0).getByRole('button')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(rows(panel).nth(1).getByRole('button')).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await expect(input).toBeFocused()
  await input.press('Enter')
  await expect(page.locator('#chat [data-awr-message="trip-1"]')).toBeVisible()
  // Tab goes through the field, its × and the rows.
  await input.focus()
  await page.keyboard.press('Tab')
  await expect(panel.getByRole('button', { name: 'Clear search' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(rows(panel).nth(0).getByRole('button')).toBeFocused()
  // Esc on a row clears and returns to the field.
  await page.keyboard.press('Escape')
  await expect(input).toHaveValue('')
  await expect(input).toBeFocused()
  await expect(panel.locator('.awr-history__list')).toBeVisible()
  // An empty field has no × to reach.
  await page.keyboard.press('Tab')
  await expect(panel.locator('.awr-find__clear')).not.toBeFocused()
})

test('the states: searching after a delay, nothing found, not all read; each said aloud', async ({
  page,
}) => {
  await mount(page, {
    chats: CHATS,
    props: { defaultHistoryOpen: true },
    delayMs: 250,
    broken: ['food'],
  })
  const panel = chats(page)
  const said = panel.locator('.awr-find__sr[role="status"]')
  const status = panel.locator('.awr-find__status:not([data-awr-ghost])')
  await field(panel).fill('zzz')
  await expect(status).toHaveText('Searching…')
  await expect(said).toHaveText('Searching…')
  await expect(status).toHaveText('Not everything could be read.')
  await expect(said).toHaveText('Not everything could be read.')
  await field(panel).fill('tokyo')
  await expect(said).toHaveText('1 result. Not everything could be read.')

  await mount(page, { chats: CHATS, props: { defaultHistoryOpen: true } })
  await field(chats(page)).fill('zzz')
  await expect(status).toHaveText('Nothing found')
  await expect(said).toHaveText('Nothing found')
})

for (const chat of [true, false]) {
  for (const file of [true, false]) {
    test(`chat search ${chat ? 'on' : 'off'}, file search ${file ? 'on' : 'off'}`, async ({
      page,
    }) => {
      await mount(page, {
        chats: CHATS,
        files: FILES,
        width: 1100,
        props: { ...BOTH, showChatSearch: chat, showFileSearch: file },
      })
      await expect(field(chats(page))).toHaveCount(chat ? 1 : 0)
      await expect(field(files(page))).toHaveCount(file ? 1 : 0)
      // Off keeps no room: the list starts right under the panel's head.
      for (const [panel, on] of [
        [chats(page), chat],
        [files(page), file],
      ] as const) {
        const head = (await panel.locator('.awr-panel__head').boundingBox())!
        const list = (await panel.locator('ul').first().boundingBox())!
        const gap = list.y - (head.y + head.height)
        if (on) expect(gap).toBeGreaterThan(30)
        else expect(gap).toBeLessThan(12)
      }
      // Nothing is read for a panel without its search.
      if (chat) await field(chats(page)).fill('broth')
      if (file) await field(files(page)).fill('broth')
      if (chat) await expect(rows(chats(page))).toHaveCount(1)
      if (file) await expect(rows(files(page))).toHaveCount(2)
      const reads = await page.evaluate(() =>
        (window as unknown as { searchPage: SearchPageApi }).searchPage.reads(),
      )
      if (!chat) expect(reads.chats).toBe(0)
      if (!file) expect(reads.files).toBe(0)
    })
  }
}

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('targets of 44 px, nothing past the edge, Esc clears before it closes', async ({ page }) => {
    await mount(page, { chats: CHATS, files: FILES, width: 374, height: 700 })
    await page.getByRole('button', { name: 'Show chats' }).click()
    const panel = chats(page)
    const input = field(panel)
    const box = async (el: Locator) => (await el.boundingBox())!
    expect((await box(panel.locator('.awr-find__field'))).height).toBeGreaterThanOrEqual(44)
    await input.fill('tokyo')
    await expect(rows(panel)).toHaveCount(2)
    const clear = await box(panel.getByRole('button', { name: 'Clear search' }))
    // (A hair under 44 is the layout's own rounding of it.)
    expect(Math.min(clear.width, clear.height)).toBeGreaterThanOrEqual(43.9)
    for (const hit of await panel.locator('.awr-find__hit').all())
      expect((await box(hit)).height).toBeGreaterThanOrEqual(43.9)
    expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
    await input.press('Escape')
    await expect(input).toHaveValue('')
    await expect(panel).toBeVisible()
    await input.press('Escape')
    await expect(panel).toHaveCount(0)

    // A result closes the panel over the transcript and shows the message.
    await page.getByRole('button', { name: 'Show chats' }).click()
    await field(chats(page)).fill('shoyu')
    await rows(chats(page)).getByRole('button').tap()
    await expect(chats(page)).toHaveCount(0)
    await expect(page.locator('#chat [data-awr-message="food-31"]')).toBeInViewport()

    await page.getByRole('button', { name: 'Show files' }).click()
    await field(files(page)).fill('broth')
    await expect(rows(files(page))).toHaveCount(2)
    for (const control of await files(page)
      .locator('.awr-find__item .awr-iconbtn, .awr-find__open, .awr-find__hit')
      .all()) {
      // (A hair under 44 is the layout's own rounding of it.)
      expect((await box(control)).height).toBeGreaterThanOrEqual(43.9)
    }
  })
})

// ── motion, frame by frame ───────────────────────────────────────────────────────────────────

interface Frame {
  t: number
  /** Where each result row is drawn, by its key. */
  rows: Record<string, { top: number; opacity: number }>
  /** The opacity of the list's box and of the results' box (0: not drawn). */
  list: number
  results: number
  status: string
}

/** Records every frame of the chats panel until `stop`. */
const record = async (page: Page) => {
  // (Through a locator: the chat may be inside a shadow root.)
  await chats(page).evaluate((panel) => {
    const frames: Frame[] = []
    let on = true
    const opacity = (selector: string) => {
      const el = panel.querySelector<HTMLElement>(selector)
      return el && !el.hidden ? Number(getComputedStyle(el).opacity) : 0
    }
    const tick = () => {
      const rows: Frame['rows'] = {}
      for (const li of panel.querySelectorAll<HTMLElement>('li[data-flip]')) {
        rows[li.dataset.flip!] = {
          top: li.getBoundingClientRect().top,
          opacity: Number(getComputedStyle(li).opacity),
        }
      }
      frames.push({
        t: performance.now(),
        rows,
        list: opacity('.awr-find__list-view'),
        results: opacity('.awr-find__results'),
        status: panel.querySelector('.awr-find__status')?.textContent ?? '',
      })
      if (on) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    ;(window as unknown as { stopFrames: () => Frame[] }).stopFrames = () => {
      on = false
      return frames
    }
  })
  return () =>
    page.evaluate(() => (window as unknown as { stopFrames: () => Frame[] }).stopFrames())
}

/** How one row travelled: the distance, the largest step of one frame, the places in between. */
const travel = (frames: Frame[], key: string) => {
  const tops = frames.flatMap((f) => (f.rows[key] ? [f.rows[key]!.top] : []))
  const distance = Math.abs(tops.at(-1)! - tops[0]!)
  const step = Math.max(0, ...tops.slice(1).map((top, i) => Math.abs(top - tops[i]!)))
  const between = new Set(
    tops
      .map((top) => Math.round(top * 2) / 2)
      .filter((top) => Math.abs(top - tops[0]!) > 1 && Math.abs(top - tops.at(-1)!) > 1),
  )
  return { distance, step, between: between.size }
}

const MANY: NonNullable<SearchMount['chats']> = Array.from({ length: 12 }, (_, i) => ({
  id: `c${i}`,
  title: i % 2 ? `alpha beta ${i}` : `alpha ${i}`,
  at: NOW - i * HOUR,
  messages: [['user', `message ${i}`]],
}))

/** Longer than the stylesheet's, so that a loaded machine still draws many frames of a move. */
const slow = (page: Page) =>
  page.locator('#chat .awr-chat').evaluate((el) => {
    el.style.setProperty('--awr-motion-duration-base', '900ms')
    el.style.setProperty('--awr-motion-duration-fast', '600ms')
    el.style.setProperty('--awr-motion-duration-exit', '600ms')
  })

test.describe('moving', () => {
  test.use({ motion: true })

  test('rows that stay slide, new ones fade in: no row leaps in one frame', async ({ page }) => {
    await mount(page, { chats: MANY, props: { defaultHistoryOpen: true }, height: 700 })
    const panel = chats(page)
    await field(panel).fill('alpha')
    await expect(rows(panel)).toHaveCount(12)
    await slow(page)
    await page.waitForTimeout(700)

    const stop = await record(page)
    await field(panel).fill('beta')
    await expect(rows(panel)).toHaveCount(6)
    await page.waitForTimeout(1400)
    const frames = await stop()
    // The rows that stayed: c1, c3, c5 ... each moves up to its new place through many places.
    for (const [i, key] of [
      [1, 'chat:c1'],
      [3, 'chat:c3'],
      [5, 'chat:c5'],
    ] as const) {
      const { distance, step, between } = travel(frames, key)
      expect(distance, `${key} moved`).toBeGreaterThan(40 * ((i + 1) / 2))
      expect(step / distance, `${key}: the largest step of one frame`).toBeLessThan(0.3)
      expect(between, `${key}: places in between`).toBeGreaterThan(8)
    }

    // New rows fade in.
    const back = await record(page)
    await field(panel).fill('alpha')
    await expect(rows(panel)).toHaveCount(12)
    await page.waitForTimeout(1400)
    const shown = (await back()).flatMap((f) => f.rows['chat:c0']?.opacity ?? [])
    expect(Math.min(...shown)).toBeLessThan(0.3)
    expect(shown.at(-1)).toBe(1)
    expect(new Set(shown.map((o) => o.toFixed(2))).size).toBeGreaterThan(8)
  })

  test('list and results cross-fade: the panel is never empty, and the list keeps its place', async ({
    page,
  }) => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      id: `c${i}`,
      title: `alpha ${i}`,
      at: NOW - i * HOUR,
      messages: [['user', `message ${i}`]] as [string, string][],
    }))
    await mount(page, { chats: many, props: { defaultHistoryOpen: true }, height: 500 })
    const panel = chats(page)
    await expect(panel.locator('.awr-history__item')).toHaveCount(40)
    await slow(page)
    const input = field(panel)
    // The field has the focus, the person has scrolled on down the list, then types.
    await input.focus()
    await panel.evaluate((el) => el.scrollTo(0, 600))

    const stop = await record(page)
    await page.keyboard.type('alpha', { delay: 150 })
    await expect(rows(panel)).toHaveCount(40)
    await page.waitForTimeout(900)
    const frames = await stop()
    // Every frame shows the list or the results, at least faintly - never neither.
    const faintest = Math.min(...frames.map((f) => Math.max(f.list, f.results)))
    expect(faintest).toBeGreaterThan(0.3)
    expect(frames.filter((f) => f.results > 0 && f.results < 1).length).toBeGreaterThan(5)
    // Between the keys nothing flickers: once there, the results stay.
    const first = frames.findIndex((f) => f.results === 1)
    expect(frames.slice(first).every((f) => f.results === 1)).toBe(true)
    expect(frames.some((f) => f.status !== '')).toBe(false)

    await input.press('Escape')
    await expect(panel.locator('.awr-find__results')).toHaveCount(0)
    expect(await panel.evaluate((el) => el.scrollTop)).toBe(600)
  })

  // React draws the results in the background and drops that work for the next key: what was never
  // on the screen must not be seen leaving it.
  test('results a key interrupts do not flash', async ({ page }) => {
    const many = Array.from({ length: 60 }, (_, i) => ({
      id: `c${i}`,
      title: `alpha ${i}`,
      at: NOW - i * HOUR,
      messages: [['user', `message ${i}`]] as [string, string][],
    }))
    await mount(page, { chats: many, props: { defaultHistoryOpen: true }, height: 500 })
    const panel = chats(page)
    await expect(panel.locator('.awr-history__item')).toHaveCount(60)
    await slow(page)
    // How often the list came back while the person was only typing.
    await panel.evaluate((el) => {
      const seen = window as unknown as { listBack: number }
      seen.listBack = 0
      const list = el.querySelector('.awr-find__list-view')!
      new MutationObserver(() => {
        if (list.classList.contains('is-entering')) seen.listBack++
      }).observe(list, { attributes: true, attributeFilter: ['class'] })
    })
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 })
    const input = field(panel)
    for (const delay of [130, 150, 170]) {
      await input.pressSequentially('alpha', { delay })
      await expect(rows(panel)).toHaveCount(60)
      expect(await page.evaluate(() => (window as unknown as { listBack: number }).listBack)).toBe(
        0,
      )
      await input.press('Escape')
      await expect(panel.locator('.awr-find__results')).toHaveCount(0)
      await page.evaluate(() => ((window as unknown as { listBack: number }).listBack = 0))
    }
  })

  test('late results do not push the row under the pointer or the focus', async ({ page }) => {
    const many = Array.from({ length: 14 }, (_, i): [string, string] => [
      `/m/report-${String(i + 10)}.txt`,
      'x',
    ])
    await mount(page, { files: many, props: { defaultFilesOpen: true }, height: 500 })
    const panel = files(page)
    await field(panel).fill('report')
    await expect(rows(panel)).toHaveCount(14)
    await panel.evaluate((el) => el.scrollTo(0, 150))
    await page.waitForTimeout(400)
    const row = panel.getByRole('button', { name: /report-16/ }).first()
    for (const [hold, added] of [
      ['hover', '/a/report-00.txt'],
      ['focus', '/a/report-01.txt'],
    ] as const) {
      if (hold === 'hover') await row.hover()
      else {
        await page.mouse.move(0, 0)
        await row.focus()
      }
      const before = (await row.boundingBox())!.y
      const count = await rows(panel).count()
      await api(page, 'write', added, 'x')
      await expect(rows(panel)).toHaveCount(count + 1)
      await page.waitForTimeout(500)
      expect((await row.boundingBox())!.y, hold).toBeCloseTo(before, 0)
    }
  })

  test('reduced motion: rows are in their new places at once', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await mount(page, { chats: MANY, props: { defaultHistoryOpen: true }, height: 700 })
    const panel = chats(page)
    await field(panel).fill('alpha')
    await expect(rows(panel)).toHaveCount(12)
    await slow(page)
    await page.waitForTimeout(700)
    const stop = await record(page)
    await field(panel).fill('beta')
    await expect(rows(panel)).toHaveCount(6)
    await page.waitForTimeout(900)
    const frames = await stop()
    for (const key of ['chat:c1', 'chat:c3', 'chat:c5']) {
      expect(travel(frames, key).between, `${key}: no places in between`).toBe(0)
      expect(travel(frames, key).distance).toBeGreaterThan(40)
    }
  })
})

// ── files: the search over the folder tree ───────────────────────────────────────────────────

/** Folders of files: `broth` is found by name in two, in the text of the rest. */
const TREE: NonNullable<SearchMount['files']> = [
  ...Array.from({ length: 6 }, (_, i): [string, string] => [`/archive/old-${i}.txt`, 'x']),
  ['/notes/recipes.md', 'Ramen: broth, noodles, an egg\n'.repeat(6)],
  ['/notes/tokyo-plan.md', 'Asakusa first'],
  ['/out/broth.txt', 'nothing here\n'.repeat(6)],
  ['/out/broth-page.html', '<h1>Hi</h1>'],
  ...Array.from({ length: 20 }, (_, i): [string, string] => [
    `/reports/report-${i + 10}.txt`,
    `broth, line ${i}\n`.repeat(4),
  ]),
]

const treeRow = (panel: Locator, path: string) =>
  panel.locator(`.awr-filelist__item[data-path="${path}"]`)
const foundRow = (panel: Locator, path: string) =>
  panel.locator(`.awr-find__item[data-path="${path}"]:not([data-awr-ghost])`)
const folders = (panel: Locator) =>
  panel
    .locator('.awr-filelist__folderhead')
    .evaluateAll((heads) =>
      heads.map((h) => `${h.getAttribute('data-path')} ${h.getAttribute('aria-expanded')}`),
    )
const topOf = async (el: Locator) => (await el.boundingBox())!.y

/**
 * Where everything of the files panel is painted, on every frame until `stop`: read after the
 * frame's own callbacks have run (the panel scrolls in them).
 */
interface Drawn {
  field: number
  value: string
  scroll: number
  /** The top of each row and preview on screen, by what it is (`found /a.txt`). */
  tops: Record<string, number>
}

const watchFiles = async (page: Page) => {
  await files(page).evaluate((panel) => {
    const frames: Drawn[] = []
    let on = true
    const look = () => requestAnimationFrame(() => setTimeout(tick))
    const tick = () => {
      const tops: Drawn['tops'] = {}
      const note = (key: string, el: Element) => {
        const box = el.getBoundingClientRect()
        if (el.getClientRects().length && !el.closest('[data-awr-ghost]')) tops[key] = box.top
      }
      for (const el of panel.querySelectorAll('.awr-filelist__item, .awr-filelist__folderhead'))
        note(`tree ${el.getAttribute('data-path')}`, el)
      for (const el of panel.querySelectorAll('.awr-find__item[data-path]'))
        note(`found ${el.getAttribute('data-path')}`, el)
      for (const el of panel.querySelectorAll('.awr-find__section'))
        note(`section ${el.getAttribute('data-flip')}`, el)
      // How tall each result's preview is, as it opens and closes.
      for (const el of panel.querySelectorAll('.awr-find__item + .awr-filelist__preview')) {
        const path = el.previousElementSibling!.getAttribute('data-path')
        if (el.getClientRects().length && !el.closest('[data-awr-ghost]'))
          tops[`height ${path}`] = el.getBoundingClientRect().height
      }
      const field = panel.querySelector<HTMLInputElement>('.awr-find__input')!
      frames.push({
        field: field.getBoundingClientRect().top,
        value: field.value,
        scroll: panel.scrollTop,
        tops,
      })
      if (on) look()
    }
    tick()
    ;(window as unknown as { stopWatch: () => Drawn[] }).stopWatch = () => {
      on = false
      return frames
    }
  })
  return async (ms = 1400) => {
    await page.waitForTimeout(ms)
    return page.evaluate(() => (window as unknown as { stopWatch: () => Drawn[] }).stopWatch())
  }
}

/** The largest move of one frame of `key`, over the frames it is drawn in. */
const worstStep = (frames: Drawn[], key: string) =>
  Math.max(
    0,
    ...frames.slice(1).map((f, i) => {
      const was = frames[i]!.tops[key]
      const is = f.tops[key]
      return was === undefined || is === undefined ? 0 : Math.abs(is - was)
    }),
  )

/** Everything drawn that moved more than `px` within one frame. */
const jumps = (frames: Drawn[], px = 1) =>
  [...new Set(frames.flatMap((f) => Object.keys(f.tops)))].filter(
    (key) => worstStep(frames, key) > px,
  )

/** A way travelled in small steps: the distance, the largest step, the places in between. */
const way = (frames: Drawn[], key: string) => {
  const tops = frames.flatMap((f) => f.tops[key] ?? [])
  return {
    distance: Math.abs(tops.at(-1)! - tops[0]!),
    step: worstStep(frames, key),
    places: new Set(tops.map((t) => Math.round(t))).size,
  }
}

test.describe('files: the search over the tree', () => {
  const mountTree = async (page: Page, props: Record<string, unknown> = {}, height = 620) => {
    // Every folder told: left out, the one with the newest file is open on the first look, and
    // files written within a millisecond make that any of them.
    const open = { '/archive': false, '/notes': false, '/out': false, '/reports': true }
    await mount(page, {
      files: TREE,
      props: { defaultFilesOpen: true, openFolders: open, ...props },
      height,
    })
    const panel = files(page)
    await expect(panel.locator('.awr-filelist__folderhead')).toHaveCount(4)
    return panel
  }

  test('a match shows its row and folder; clearing gives the tree back as it was left', async ({
    page,
  }) => {
    const panel = await mountTree(page)
    await panel.locator('.awr-filelist__folderhead[data-path="/notes"]').click()
    await panel.locator('.awr-filelist__folderhead[data-path="/out"]').click()
    await panel.locator('.awr-filelist__folderhead[data-path="/out"]').click()
    const watched = treeRow(panel, '/reports/report-20.txt')
    await watched.locator('.awr-filelist__open').click()
    await expect(panel.locator('.awr-filepreview')).toBeVisible()
    await panel.evaluate((el) => el.scrollTo(0, 220))
    const before = await folders(panel)
    const at = await topOf(watched)

    // Typed from the keyboard, the field out of sight: it comes into sight with the results.
    await field(panel).evaluate((el) => (el as HTMLElement).focus({ preventScroll: true }))
    await page.keyboard.type('broth')
    await expect(foundRow(panel, '/out/broth.txt')).toBeVisible()
    await expect(foundRow(panel, '/out/broth.txt').locator('.awr-find__folder')).toHaveText('out')
    await expect(panel.locator('.awr-filelist')).toBeHidden()
    await expect(panel.locator('.awr-filespanel__note')).toBeHidden()
    // Written meanwhile, above everything: the row in view is where it was, no folder opens.
    await api(page, 'write', '/aaa/first.txt', 'x')
    await page.waitForTimeout(500)

    await field(panel).press('Escape')
    await expect(panel.locator('.awr-find__results')).toHaveCount(0)
    expect((await folders(panel)).filter((f) => !f.startsWith('/aaa'))).toEqual(before)
    expect(await folders(panel)).toContain('/aaa false')
    await expect(watched.locator('.awr-filelist__open')).toHaveAttribute('aria-expanded', 'true')
    await expect(panel.locator('.awr-filepreview')).toHaveCount(1)
    expect(Math.abs((await topOf(watched)) - at)).toBeLessThanOrEqual(1)
    // At the top it stays at the top: what was written is what is seen.
    await panel.evaluate((el) => el.scrollTo(0, 0))
    await field(panel).fill('broth')
    await expect(rows(panel).first()).toBeVisible()
    await api(page, 'write', '/aab/second.txt', 'x')
    await field(panel).press('Escape')
    await expect(panel.locator('.awr-find__results')).toHaveCount(0)
    expect(await panel.evaluate((el) => el.scrollTop)).toBe(0)
  })

  test('a result opens its preview under its row, one at a time, and closes on a second press', async ({
    page,
  }) => {
    const panel = await mountTree(page)
    await field(panel).fill('broth')
    await expect(rows(panel)).toHaveCount(23)
    const press = (path: string) =>
      foundRow(panel, path).locator('.awr-find__open, .awr-find__hit').click()
    for (const path of ['/out/broth.txt', '/out/broth-page.html', '/reports/report-12.txt']) {
      await press(path)
      const button = foundRow(panel, path).locator('.awr-find__open, .awr-find__hit')
      await expect(button).toHaveAttribute('aria-expanded', 'true')
      // One preview, the next thing after the row.
      await expect(panel.locator('.awr-filepreview')).toHaveCount(1)
      const under = foundRow(panel, path).locator('+ li.awr-filelist__preview .awr-filepreview')
      await expect(under).toBeVisible()
      const id = await button.getAttribute('aria-controls')
      await expect(panel.locator(`[id="${id}"] .awr-filepreview`)).toHaveCount(1)
      const gap = (await topOf(under)) - (await topOf(foundRow(panel, path)))
      expect(gap).toBeGreaterThan(20)
      await expect(foundRow(panel, path)).toBeInViewport()
      await expect(under).toBeInViewport()
    }
    await press('/reports/report-12.txt')
    await expect(panel.locator('.awr-filepreview')).toHaveCount(0)
    await expect(
      foundRow(panel, '/reports/report-12.txt').locator('.awr-find__hit'),
    ).toHaveAttribute('aria-expanded', 'false')

    // The results' preview goes with the results; a later search starts with none open.
    await press('/out/broth.txt')
    await expect(panel.locator('.awr-filepreview')).toHaveCount(1)
    await field(panel).press('Escape')
    await expect(panel.locator('.awr-filepreview')).toHaveCount(0)
    await field(panel).fill('broth')
    await expect(rows(panel)).toHaveCount(23)
    await expect(panel.locator('.awr-filepreview')).toHaveCount(0)
    // A file that no longer matches takes its preview with it.
    await press('/out/broth.txt')
    await field(panel).fill('broth line')
    await expect(rows(panel)).toHaveCount(20)
    await expect(panel.locator('.awr-filepreview')).toHaveCount(0)
  })

  test('a result deleted with its preview open takes the preview with it', async ({ page }) => {
    const panel = await mountTree(page)
    await field(panel).fill('broth')
    await expect(rows(panel)).toHaveCount(23)
    await foundRow(panel, '/out/broth.txt').locator('.awr-find__open').click()
    await expect(panel.locator('.awr-filepreview')).toHaveCount(1)
    await panel.getByRole('button', { name: 'Delete /out/broth.txt' }).click()
    await expect(rows(panel)).toHaveCount(22)
    await expect(panel.locator('.awr-filepreview')).toHaveCount(0)
  })

  for (const width of [240, 300]) {
    test(`at ${width} px a result's name and folder are read whole or cut in the middle`, async ({
      page,
    }) => {
      const long = 'a-very-long-quarterly-report-name-that-goes-on-and-on-final_v2.md'
      await mount(page, {
        files: [
          [`/clients/northern-region/2026/third-quarter/${long}`, 'x'],
          [`/clients/northern-region/2026/third-quarter/notes.txt`, 'x'],
          [`/memo/of-the-week/summary.txt`, `the quarterly ${long}`],
        ],
        props: { defaultFilesOpen: true, filesWidth: width },
      })
      const panel = files(page)
      await field(panel).fill('quarter')
      await expect(rows(panel)).toHaveCount(3)
      expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
      for (const el of await panel.locator('.awr-find__folder, .awr-find__name').all())
        expect(await el.evaluate((n) => n.scrollWidth - n.clientWidth)).toBeLessThanOrEqual(0)
      await expect(panel.locator('.awr-find__folder').first()).toContainText('third-quarter')
      // A name with nothing to mark is on one line, as in the tree.
      await expect(panel.locator('.awr-find__place > .awr-filelist__name')).toHaveText('notes.txt')
      await expect(panel.locator('.awr-find__title .awr-filelist__name')).toHaveText('summary.txt')
    })
  }

  test.describe('moving', () => {
    test.use({ motion: true })

    test('a file written during a search moves no row, not the preview, not the text', async ({
      page,
    }) => {
      const panel = await mountTree(page)
      await field(panel).fill('broth')
      await expect(rows(panel)).toHaveCount(23)
      await foundRow(panel, '/reports/report-11.txt').locator('.awr-find__hit').click()
      await expect(panel.locator('.awr-filepreview')).toBeVisible()
      await slow(page)
      await page.waitForTimeout(900)
      // Wherever the pointer and the focus are.
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
      await page.mouse.move(600, 300)

      let count = 23
      for (const scroll of [0, 160]) {
        await panel.evaluate((el, to) => el.scrollTo(0, to), scroll)
        await page.waitForTimeout(300)
        for (const [path, text] of [
          // A name that would be listed first, a text that would be listed among the others,
          // a file that does not match, and one of the listed ones written again.
          [`/aaa/broth-${scroll}.txt`, 'x'],
          [`/aaa/z-${scroll}.txt`, 'broth'],
          [`/aaa/other-${scroll}.txt`, 'x'],
          ['/reports/report-10.txt', `${scroll} broth\nbroth\nbroth\nbroth\nbroth`],
        ] as const) {
          const stop = await watchFiles(page)
          await api(page, 'write', path, text)
          const frames = await stop(900)
          const first = frames[0]!
          for (const f of frames) {
            expect(f.value).toBe('broth')
            expect(Math.abs(f.field - first.field), `${path}: the field`).toBeLessThanOrEqual(1)
            expect(f.scroll, `${path}: the scroll`).toBe(first.scroll)
            for (const [key, top] of Object.entries(first.tops))
              expect(Math.abs(f.tops[key]! - top), `${path}: ${key}`).toBeLessThanOrEqual(1)
          }
          if (path.startsWith('/aaa/') && !path.includes('other')) count++
          await expect(rows(panel)).toHaveCount(count)
        }
      }
      // Under all that was listed.
      await expect(panel.locator('.awr-find__rows--late > li.awr-find__item')).toHaveCount(4)
      // The next search lists in order again.
      await field(panel).fill('brot')
      await expect(panel.locator('.awr-find__rows--late')).toHaveCount(0)
      await expect(sections(panel).first()).toHaveText('By name · 4')
    })

    test('results, previews and the way back move in steps; the row pressed stays', async ({
      page,
    }) => {
      const panel = await mountTree(page, {}, 700)
      await panel.locator('.awr-filelist__folderhead[data-path="/notes"]').click()
      await treeRow(panel, '/notes/recipes.md').locator('.awr-filelist__open').click()
      await expect(panel.locator('.awr-filepreview')).toBeVisible()
      await slow(page)
      await page.waitForTimeout(900)

      // The results take the tree's place: neither moves while they cross-fade.
      let stop = await watchFiles(page)
      await field(panel).fill('broth')
      expect(jumps(await stop()), 'search').toEqual([])
      await expect(rows(panel)).toHaveCount(23)

      // A preview opens under its row: the row stays, those under it slide.
      const press = (path: string) =>
        foundRow(panel, path).locator('.awr-find__open, .awr-find__hit').dispatchEvent('click')
      const stays = (frames: Drawn[], key: string) => {
        const tops = frames.flatMap((f) => f.tops[key] ?? [])
        for (const top of tops) expect(Math.abs(top - tops[0]!), key).toBeLessThanOrEqual(1.5)
      }
      const glides = (frames: Drawn[], key: string, label: string) => {
        const { distance, step, places } = way(frames, key)
        expect(distance, label).toBeGreaterThan(20)
        expect(step / distance, `${label}: the largest step of one frame`).toBeLessThan(0.3)
        expect(places, `${label}: places in between`).toBeGreaterThan(8)
      }
      stop = await watchFiles(page)
      await press('/out/broth.txt')
      let frames = await stop()
      stays(frames, 'found /out/broth.txt')
      glides(frames, 'height /out/broth.txt', 'the preview opening')
      glides(frames, 'found /notes/recipes.md', 'opening')

      // Another one, under the open one: that one closes, the row pressed stays where it is.
      await foundRow(panel, '/reports/report-12.txt').evaluate((el) =>
        el.scrollIntoView({ block: 'center' }),
      )
      await page.waitForTimeout(300)
      stop = await watchFiles(page)
      await press('/reports/report-10.txt')
      frames = await stop()
      stays(frames, 'found /reports/report-10.txt')
      glides(frames, 'found /reports/report-14.txt', 'switching')

      stop = await watchFiles(page)
      await press('/reports/report-10.txt')
      frames = await stop()
      stays(frames, 'found /reports/report-10.txt')
      glides(frames, 'found /reports/report-11.txt', 'closing')

      // A row deleted leaves, those under it slide up.
      await files(page).evaluate((el) => el.scrollTo(0, 0))
      await page.waitForTimeout(300)
      stop = await watchFiles(page)
      await panel.getByRole('button', { name: 'Delete /out/broth.txt' }).dispatchEvent('click')
      frames = await stop()
      glides(frames, 'found /notes/recipes.md', 'deleting')

      // Cleared with a preview open: the tree is there where it was, on every frame.
      await press('/reports/report-10.txt')
      await page.waitForTimeout(1200)
      stop = await watchFiles(page)
      await field(panel).press('Escape')
      frames = await stop()
      expect(jumps(frames), 'clearing').toEqual([])
      expect(frames.at(-1)!.tops['tree /notes/recipes.md']).toBeDefined()
    })

    test('few results in a scrolled panel: nothing drops when the list has gone', async ({
      page,
    }) => {
      const panel = await mountTree(page, {}, 500)
      await slow(page)
      await panel.evaluate((el) => el.scrollTo(0, 30))
      await field(panel).evaluate((el) => (el as HTMLElement).focus({ preventScroll: true }))
      const stop = await watchFiles(page)
      await page.keyboard.type('recipes')
      const frames = await stop(2000)
      await expect(rows(panel)).toHaveCount(1)
      await expect(panel.locator('.awr-filelist')).toBeHidden()
      for (const f of frames) {
        expect(Math.abs(f.field - frames[0]!.field), 'the field').toBeLessThanOrEqual(1)
        expect(f.scroll).toBe(30)
      }
      expect(jumps(frames), 'rows').toEqual([])
    })

    for (const how of ['reduced', 'none'] as const) {
      test(`motion ${how}: previews and rows are in their places at once`, async ({ page }) => {
        if (how === 'reduced') await page.emulateMedia({ reducedMotion: 'reduce' })
        const panel = await mountTree(page, how === 'none' ? { motion: 'none' } : {}, 700)
        if (how === 'reduced') await slow(page)
        await field(panel).fill('broth')
        await expect(rows(panel)).toHaveCount(23)
        await page.waitForTimeout(900)
        for (const [label, act] of [
          ['opening', () => foundRow(panel, '/out/broth.txt').locator('.awr-find__open').click()],
          [
            'deleting',
            () => panel.getByRole('button', { name: 'Delete /out/broth-page.html' }).click(),
          ],
          ['clearing', () => field(panel).press('Escape')],
        ] as const) {
          const stop = await watchFiles(page)
          await act()
          const frames = await stop(700)
          for (const key of new Set(frames.flatMap((f) => Object.keys(f.tops))))
            expect(way(frames, key).places, `${label}: ${key}`).toBeLessThanOrEqual(2)
        }
      })
    }
  })
})
