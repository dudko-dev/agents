import type { Locator, Page } from '@playwright/test'
import { defaultLabels } from '../dist/index.js'
import type { VoiceChatTask } from '../dist/voice.js'
import type { VoicePageOptions } from './fixtures/voice-page.ts'
import { startPageServer, type IPageServer } from './page-server.ts'
import { expect, test } from './test.ts'

// The background tasks of a conversation by voice (`useVoiceChat({ tasks, onStopTask })`) in a real
// browser, in the page and in a shadow root. The tasks are scripted: the test says what each does.

let server: IPageServer
test.beforeAll(async () => {
  server = await startPageServer('voice-page.ts')
})
test.afterAll(() => server?.close())

const L = defaultLabels
const V = L.voice

const task = (id: string, title: string, over: Partial<VoiceChatTask> = {}): VoiceChatTask => ({
  id,
  title,
  state: 'running',
  createdAt: 0,
  waiting: false,
  approvals: [],
  progress: { done: 0 },
  trouble: false,
  ...over,
})
const REPORT = task('report', 'Sales report', { progress: { done: 2, planned: 5 } })
const LONG = task(
  'prices',
  'Compare the prices of three suppliers of packaging and put all of them in one table',
)
const LETTER = task('letter', 'Letter to Anna', {
  state: 'waiting-for-approval',
  waiting: true,
  approvals: [
    { id: 'r1', name: 'fs_write', input: { path: 'anna.md' }, readOnly: false, status: 'pending' },
  ],
})
const ENDED = [
  task('notes', 'Meeting notes', { state: 'done', finishedAt: 5 }),
  task('photos', 'Upload the photos', { state: 'failed', trouble: true, finishedAt: 1 }),
  task('folder', 'Tidy the folder', { state: 'done', trouble: true, finishedAt: 4 }),
  task('old', 'An old one', { state: 'done', finishedAt: 2 }),
  task('older', 'Another one', { state: 'stopped', finishedAt: 3 }),
]
const ALL = [...ENDED, task('next', 'Book a table', { state: 'queued' }), REPORT, LONG, LETTER]

const ON = { microphone: 'on', status: 'listening', elapsedSeconds: 60 } as const
const OFF = { microphone: 'off', status: 'idle' } as const
const ASKED = {
  id: 'r1',
  taskId: 'letter',
  question: 'Create the file?',
  attempt: 0,
  strict: 'off' as const,
  waiting: true,
  detail: 'anna.md',
}

const settle = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((done) => {
        let frames = 10
        const next = () => (frames-- ? requestAnimationFrame(next) : done())
        next()
      }),
  )
const open = async (page: Page, [width, height]: [number, number], options: VoicePageOptions) => {
  await page.setViewportSize({ width, height })
  await page.goto(server.url)
  await page.waitForFunction(() => Boolean(window.voice))
  await page.evaluate((o) => window.voice.mount(o), options)
  await expect(page.locator('.awr-chat')).toBeVisible()
  await settle(page)
}
const set = async (page: Page, patch: Parameters<Window['voice']['set']>[0]) => {
  await page.evaluate((p) => window.voice.set(p), patch)
  await settle(page)
}
const calls = (page: Page) => page.evaluate(() => window.voice.calls())

const PHONE: [number, number] = [390, 844]
const DESKTOP: [number, number] = [1280, 800]

const list = (page: Page) => page.getByRole('region', { name: V.tasks })
const rows = (page: Page) => page.locator('.awr-voicetask')
const row = (page: Page, id: string) => page.locator(`.awr-voicetask[data-task="${id}"]`)
const line = (page: Page) => page.locator('.awr-voicetasklist__line')
const cards = (page: Page) => page.locator('.awr-voiceask').filter({ visible: true })
const stop = (page: Page, title: string) =>
  page.getByRole('button', { name: `${L.stop}: ${title}`, exact: true })
const toChat = (page: Page) => page.locator('.awr-voicehead .awr-voicechip').click()

/** What of the list is off its side, or makes something scroll sideways. */
const sideways = (page: Page) =>
  page.evaluate(() => {
    const root = document.documentElement
    const out = root.scrollWidth > root.clientWidth ? ['the page'] : []
    for (const el of window.e2eDom.all('.awr-voicetasklist, .awr-voicetasklist *')) {
      if (el.closest('svg, .awr-voicesr, .awr-voicetask__title')) continue
      const r = el.getBoundingClientRect()
      const name = `${el.getAttribute('class')} "${el.textContent?.slice(0, 30)}"`
      if (r.left < -0.5 || r.right > innerWidth + 0.5) out.push(`${name}: off the side`)
      if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline')
        out.push(`${name}: wider than its room`)
    }
    return out
  })

test('a row for each: what waits first, then running, queued, ended, each state in words', async ({
  page,
}) => {
  await open(page, DESKTOP, { state: ON, list: ALL })
  await expect(rows(page).locator('.awr-voicetask__title')).toHaveText([
    LETTER.title,
    REPORT.title,
    LONG.title,
    'Book a table',
    'Meeting notes',
    'Tidy the folder',
    'Another one',
    // It failed: shown, though older than what is folded.
    'Upload the photos',
  ])
  await expect(rows(page).locator('.awr-voicetask__state > :first-child')).toHaveText([
    V.taskApproval,
    V.taskWorking,
    V.taskWorking,
    V.taskQueued,
    V.taskDone,
    V.taskTrouble,
    V.taskStopped,
    V.taskFailed,
  ])
  await expect(row(page, 'report')).toContainText(V.taskSteps(2, 5))
  await expect(list(page)).toContainText('2 working, 1 needs you, 1 queued, 1 failed')
  const more = page.getByRole('button', { name: V.tasksMore(1) })
  await more.click()
  await expect(row(page, 'old')).toBeVisible()
  await page.getByRole('button', { name: L.fileShowLess }).click()
  await expect(row(page, 'old')).toHaveCount(0)

  // A title that is cut shows whole by keyboard or a tap; one that fits is no button.
  const title = row(page, 'prices').locator('.awr-voicetask__title')
  const height = () => title.evaluate((el) => el.getBoundingClientRect().height)
  const one = await height()
  await row(page, 'prices').getByRole('button', { name: LONG.title, exact: true }).press('Enter')
  await expect.poll(height).toBeGreaterThan(one * 1.8)
  await expect(row(page, 'notes').getByRole('button')).toHaveCount(0)

  // No tasks: no list and no column for one.
  await set(page, { list: [] })
  await expect(list(page)).toHaveCount(0)
  await expect(page.locator('.awr-voiceside')).toHaveCount(0)
})

test('Stop: at once, said until the task is over, and the focus is not lost', async ({ page }) => {
  await open(page, DESKTOP, { state: ON, list: [REPORT, LONG] })
  await stop(page, REPORT.title).focus()
  await page.keyboard.press('Enter')
  expect(await calls(page)).toEqual(['stop report'])
  await expect(row(page, 'report')).toContainText(V.taskStopping)
  await expect(row(page, 'prices')).toContainText(V.taskWorking)
  await page.keyboard.press('Enter')
  expect(await calls(page)).toEqual(['stop report'])
  // The view changes meanwhile: it is still being stopped.
  await page.setViewportSize({ width: PHONE[0], height: PHONE[1] })
  await expect(page.locator('.awr-voicescreen')).toBeVisible()
  await expect(row(page, 'report')).toContainText(V.taskStopping)
  await stop(page, REPORT.title).focus()
  await set(page, { list: [{ ...REPORT, state: 'stopped', finishedAt: 1 }, LONG] })
  await expect(row(page, 'report')).toContainText(V.taskStopped)
  await expect(stop(page, REPORT.title)).toHaveCount(0)
  await expect
    .poll(() => page.evaluate(() => window.e2eDom.active()?.getAttribute('class')))
    .toContain('awr-voicetasklist')
})

test('a request has one card, which says its task; without the voice it is in the row', async ({
  page,
}) => {
  const tasks = [REPORT, LETTER]
  for (const size of [DESKTOP, PHONE]) {
    await open(page, size, { state: { ...ON, approval: ASKED }, list: tasks })
    await expect(cards(page)).toHaveCount(1)
    await expect(cards(page)).toContainText(LETTER.title)
    await expect(page.locator('.awr-voicetask .awr-voiceask')).toHaveCount(0)
    await page.waitForTimeout(750)
    await cards(page).getByRole('button', { name: V.allow }).click()
    expect(await calls(page)).toEqual(['answer r1 allow'])
  }
  // The conversation asks nothing now (`approval` is gone), and the request still waits.
  const card = row(page, 'letter').locator('.awr-voiceask')
  await expect(cards(page)).toHaveCount(1)
  await expect(card).toContainText('anna.md')
  await expect(card).not.toContainText(V.sayYesOrNo)
  await card.getByRole('button', { name: L.deny }).click()
  expect(await calls(page)).toEqual(['answer r1 allow', 'answer r1 deny'])
})

test('beside the narrow bar: one line that opens the list', async ({ page }) => {
  await open(page, PHONE, { state: ON, list: [REPORT, LONG, LETTER] })
  await toChat(page)
  await expect(line(page)).toContainText('2 working, 1 needs you')
  await expect(rows(page)).toHaveCount(0)
  expect((await line(page).boundingBox())!.height).toBeLessThan(50)
  await line(page).press('Enter')
  await expect(line(page)).toHaveAttribute('aria-expanded', 'true')
  await expect(rows(page)).toHaveCount(3)
  await expect(page.locator('.awr-voicebar')).toBeInViewport()
  await stop(page, LONG.title).click()
  expect(await calls(page)).toEqual(['stop prices'])
  await line(page).click()
  await expect(rows(page)).toHaveCount(0)
})

test('the conversation over: tasks go on, say so and can be stopped; then the list goes', async ({
  page,
}) => {
  for (const size of [DESKTOP, PHONE]) {
    await open(page, size, { state: ON, list: [REPORT, ENDED[0]!] })
    await expect(page.getByText(V.tasksGoOn)).toHaveCount(0)
    await set(page, OFF)
    await expect(page.getByText(V.tasksGoOn)).toBeVisible()
    await expect(page.locator('.awr-composer2__input')).toBeInViewport()
    if (size === PHONE) await line(page).click()
    await stop(page, REPORT.title).click()
    expect(await calls(page)).toEqual(['stop report'])
    const close = list(page).getByRole('button', { name: L.close, exact: true })
    await expect(close).toHaveCount(0)
    const over = [{ ...REPORT, state: 'stopped' as const, finishedAt: 9 }, ENDED[0]!]
    await set(page, { list: over })
    await expect(page.getByText(V.tasksGoOn)).toHaveCount(0)
    await close.click()
    await expect(list(page)).toHaveCount(0)
    // A new one is shown, the ones put away are not.
    await set(page, { list: [...over, LONG] })
    if (size === PHONE) await line(page).click()
    await expect(rows(page)).toHaveCount(1)
  }
})

test('a failure of the conversation leaves the tasks in view', async ({ page }) => {
  await open(page, PHONE, { state: { ...OFF, problem: 'lost' }, list: [REPORT, LONG] })
  await expect(page.getByRole('button', { name: V.retry })).toBeInViewport()
  await expect(row(page, 'prices')).toBeInViewport()
  await expect(page.getByText(V.tasksGoOn)).toBeVisible()
  expect(await sideways(page)).toEqual([])
})

test('a screen reader is told a change of state once, never a step', async ({ page }) => {
  await open(page, PHONE, { state: ON, list: [REPORT, LONG] })
  const said = page.locator('.awr-voicesr[role="status"]').nth(1)
  await set(page, { list: [{ ...REPORT, progress: { done: 3, planned: 5 } }, LONG] })
  await page.waitForTimeout(900)
  await expect(said).toHaveText('')
  // Two together, on the screen that shows a card in the list's place.
  await set(page, {
    approval: ASKED,
    list: [{ ...REPORT, state: 'done', finishedAt: 1, trouble: true }, LONG, LETTER],
  })
  await expect(said).toHaveText(
    `${REPORT.title}: ${V.taskTrouble}. ${LETTER.title}: ${V.taskApproval}`,
  )
})

// ── a request answered on the screen ──

const wants = (id: string, path: string, over: object = {}) => ({
  id,
  name: 'fs_delete',
  input: { path },
  readOnly: false,
  status: 'pending' as const,
  ...over,
})
const asks = (id: string, title: string, ...approvals: ReturnType<typeof wants>[]) =>
  task(id, title, { state: 'waiting-for-approval', waiting: true, approvals })
const spoken = (id: string, taskId: string, detail: string) => ({ ...ASKED, id, taskId, detail })
const allow = (page: Page) => cards(page).getByRole('button', { name: V.allow })
const press = async (page: Page, target: Locator) => {
  const box = (await target.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
}
const TMP = wants('r1', 'tmp.txt')
const THESIS = wants('r2', 'thesis.docx')

test('a press begun on one request of a task never answers its next one', async ({ page }) => {
  for (const by of ['mouse', 'Space']) {
    await open(page, PHONE, { state: ON, list: [asks('a', 'Tidy', TMP, THESIS)] })
    await expect(cards(page)).toContainText('tmp.txt')
    if (by === 'mouse') await press(page, allow(page))
    else {
      await allow(page).focus()
      await page.keyboard.down('Space')
    }
    await set(page, { list: [asks('a', 'Tidy', THESIS)] })
    await expect(cards(page)).toContainText('thesis.docx')
    if (by === 'mouse') await page.mouse.up()
    else await page.keyboard.up('Space')
    expect(await calls(page), by).toEqual([])
    await page.waitForTimeout(750)
    await allow(page).click()
    expect(await calls(page), by).toEqual(['answer r2 allow'])
  }
})

test('nor does one begun on the card of the conversation', async ({ page }) => {
  const list = [asks('a', 'Tidy', TMP), asks('b', 'Thesis', THESIS)]
  for (const size of [PHONE, DESKTOP]) {
    await open(page, size, { state: { ...ON, approval: spoken('r1', 'a', 'tmp.txt') }, list })
    await press(page, allow(page))
    await set(page, {
      approval: spoken('r2', 'b', 'thesis.docx'),
      list: [task('a', 'Tidy'), list[1]!],
    })
    await expect(cards(page)).toContainText('thesis.docx')
    await page.mouse.up()
    expect(await calls(page), size.join('x')).toEqual([])
  }
})

test('what a row cannot show brings the chat into view; answered, the screen is back', async ({
  page,
}) => {
  const screen = page.locator('.awr-voicescreen')
  const site = wants('r1', 'x', { site: { host: 'a.example', url: 'https://a.example/' } })
  await open(page, PHONE, { state: ON, list: [REPORT] })
  for (const waits of [
    asks('a', 'News', site),
    task('a', 'News', { state: 'waiting-for-answer', waiting: true }),
  ]) {
    await expect(screen).toBeVisible()
    await set(page, { list: [REPORT, waits] })
    await expect(screen).toHaveCount(0)
    await expect(line(page)).toContainText('1 needs you')
    await set(page, { list: [REPORT, task('a', 'News')] })
  }
  await expect(screen).toBeVisible()
})

test('Allow is never on a low screen without what it allows: the chat is', async ({ page }) => {
  const screen = page.locator('.awr-voicescreen')
  for (const size of [
    [320, 568],
    [844, 390],
  ] as [number, number][]) {
    await open(page, size, { state: ON, list: [asks('a', 'Tidy', TMP), REPORT] })
    await expect(screen).toHaveCount(0)
    await expect(cards(page)).toHaveCount(0)
    await set(page, { list: [task('a', 'Tidy'), REPORT] })
    await expect(screen).toBeVisible()
  }
  await open(page, PHONE, { state: ON, list: [asks('a', 'Tidy', TMP), REPORT] })
  await expect(screen).toBeVisible()
  await expect(allow(page)).toBeInViewport()
})

test('a phone turned upright again has the card on the screen', async ({ page }) => {
  const screen = page.locator('.awr-voicescreen')
  await open(page, [844, 390], { state: ON, list: [asks('a', 'Tidy', TMP), REPORT] })
  await expect(screen).toHaveCount(0)
  await page.setViewportSize({ width: PHONE[0], height: PHONE[1] })
  await expect(screen).toBeVisible()
  await expect(allow(page)).toBeInViewport()
  await page.setViewportSize({ width: 844, height: 390 })
  await expect(screen).toHaveCount(0)
})

test('a Stop that found nothing to stop says nothing', async ({ page }) => {
  await open(page, DESKTOP, { state: ON, list: [REPORT], refuseStop: true })
  await stop(page, REPORT.title).click()
  expect(await calls(page)).toEqual(['stop report'])
  await expect(row(page, 'report')).toContainText(V.taskWorking)
  await stop(page, REPORT.title).click()
  expect(await calls(page)).toEqual(['stop report', 'stop report'])
})

test('the focus: kept on a Stop whose row moves, and on something once the list is closed', async ({
  page,
}) => {
  const active = () =>
    page.evaluate(() => {
      const el = window.e2eDom.active()
      return el?.getAttribute('aria-label') ?? el?.tagName ?? ''
    })
  // Each of the two is the one that React moves, by the other's change of place.
  for (const [mine, other] of [
    [REPORT, LONG],
    [LONG, REPORT],
  ] as const) {
    await open(page, DESKTOP, { state: ON, list: [REPORT, LONG] })
    await stop(page, mine.title).focus()
    for (const list of [
      [mine, { ...other, state: 'waiting-for-approval' as const }],
      [{ ...mine, state: 'waiting-for-approval' as const }, other],
      [mine, { ...other, state: 'waiting-for-approval' as const }],
    ]) {
      await set(page, { list })
      expect(await active()).toBe(`${L.stop}: ${mine.title}`)
    }
  }
  // Let go by the person, it is not taken back.
  await page.evaluate(() => (window.e2eDom.active() as HTMLElement).blur())
  await set(page, { list: [LONG, REPORT] })
  expect(await active()).not.toContain(L.stop)

  await open(page, DESKTOP, { state: OFF, list: [ENDED[0]!] })
  await list(page).getByRole('button', { name: L.close, exact: true }).press('Enter')
  await expect(list(page)).toHaveCount(0)
  expect(await active()).toBe(V.title)
})

for (const [what, options] of [
  ['left to right', {}],
  ['right to left, light', { dir: 'rtl', chat: { theme: 'light' } }],
  ['German at 200 %', { lang: 'de', chat: { style: { '--awr-font-size': '28px' } as never } }],
] as [string, VoicePageOptions][]) {
  test(`every place at every width, ${what}: nothing scrolls sideways`, async ({ page }) => {
    test.slow()
    const sizes: [number, number][] = [[320, 568], PHONE, [844, 390], [768, 1024], DESKTOP]
    for (const size of sizes) {
      const at = size.join('x')
      // Without a card: on a low screen it brings the chat instead.
      const list = ALL.map((of) => ({ ...of, approvals: [] }))
      await open(page, size, { ...options, state: ON, list })
      expect(await sideways(page), `${at}: in the conversation`).toEqual([])
      // What waits for the person is in view, with its Stop.
      if (!options.lang) await expect(stop(page, LETTER.title)).toBeInViewport({ ratio: 0.9 })
      if (await page.locator('.awr-voicescreen').isVisible()) {
        await toChat(page)
        await line(page).click()
        expect(await sideways(page), `${at}: over the bar`).toEqual([])
      }
      await set(page, OFF)
      expect(await sideways(page), `${at}: after it`).toEqual([])
    }
  })
}
