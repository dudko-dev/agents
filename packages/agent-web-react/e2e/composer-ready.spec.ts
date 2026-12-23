import { expect, test, type Page } from './test.ts'
import { startPageServer, type IPageServer } from './page-server.ts'
import type { ReadyPageApi, ReadyRun } from './fixtures/ready-page.ts'

/**
 * A send before the agent is ready (`<AgentComposer>` over the real `useAgent`, its start held by
 * the test - `fixtures/ready-page.ts`): while the agent starts, Enter / Send is remembered and
 * made once it is ready; a change of the box takes the press back; a cancelled wait sends
 * nothing; a failed start sends nothing and says so; never a send that does nothing in silence.
 */

let site: IPageServer
test.beforeAll(async () => {
  site = await startPageServer('ready-page.ts')
})
test.afterAll(async () => {
  await site.close()
})

const call = <T>(page: Page, name: keyof ReadyPageApi): Promise<T> =>
  page.evaluate(
    (n) => (window as unknown as { readyPage: Record<string, () => unknown> }).readyPage[n]() as T,
    name,
  )

const open = async (page: Page) => {
  await page.goto(site.url)
  await expect(page.locator('#status')).toHaveText('ready')
  await call(page, 'show')
  await expect(box(page)).toBeVisible()
  await expect.poll(() => call<string>(page, 'status')).toBe('initializing')
}

const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const waitingNotice = (page: Page) =>
  page.locator('.awr-notice--info', { hasText: 'Sends when the agent is ready' })
const runs = (page: Page) => call<ReadyRun[]>(page, 'runs')
const started = (page: Page) => call<number>(page, 'started')

test('Enter while the agent starts: remembered, the notice shown, nothing sent until it is ready', async ({
  page,
}) => {
  await open(page)
  await box(page).fill('first words')
  await box(page).press('Enter')
  await expect(waitingNotice(page)).toBeVisible()
  await expect(box(page)).toHaveValue('first words')
  await expect(box(page)).toBeEditable()
  // A second Enter changes nothing but keeps the one notice.
  await box(page).press('Enter')
  await expect(waitingNotice(page)).toHaveCount(1)
  await page.waitForTimeout(300)
  expect(await runs(page)).toEqual([])
  expect(await started(page)).toBe(0)

  await call(page, 'release')
  await expect.poll(() => runs(page)).toEqual([{ goal: 'first words' }])
  await expect.poll(() => started(page)).toBe(1)
  await expect(box(page)).toHaveValue('')
  await expect(waitingNotice(page)).toHaveCount(0)
  // Exactly one: the remembered send is not made again.
  await page.waitForTimeout(300)
  expect(await runs(page)).toHaveLength(1)
})

for (const [what, change] of [
  ['the text edited', (page: Page) => box(page).fill('other words')],
  [
    'a file attached',
    (page: Page) =>
      page
        .locator('#composer input[type="file"]')
        .first()
        .setInputFiles({ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('a') }),
  ],
] as const) {
  test(`${what} after the press: the press is taken back, a new one sends`, async ({ page }) => {
    await open(page)
    await box(page).fill('first words')
    await box(page).press('Enter')
    await expect(waitingNotice(page)).toBeVisible()
    await change(page)
    await expect(waitingNotice(page)).toHaveCount(0)

    await call(page, 'release')
    await expect.poll(() => call<string>(page, 'status')).toBe('ready')
    await page.waitForTimeout(300)
    expect(await runs(page)).toEqual([])

    await box(page).press('Enter')
    await expect.poll(() => runs(page)).toHaveLength(1)
  })
}

test('the Send button while the agent starts: takes the click, named for what it does', async ({
  page,
}) => {
  await open(page)
  await box(page).fill('by the button')
  const send = page.getByRole('button', { name: 'Send when the agent is ready' })
  await expect(send).toBeEnabled()
  await send.click()
  await expect(waitingNotice(page)).toBeVisible()
  expect(await runs(page)).toEqual([])

  await call(page, 'release')
  await expect.poll(() => runs(page)).toEqual([{ goal: 'by the button' }])
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible()
})

test('cancelled (the notice dismissed): nothing is sent once the agent is ready, the text stays', async ({
  page,
}) => {
  await open(page)
  await box(page).fill('never mind')
  await box(page).press('Enter')
  await expect(waitingNotice(page)).toBeVisible()
  await page.getByRole('button', { name: 'Don’t send' }).click()
  await expect(waitingNotice(page)).toHaveCount(0)

  await call(page, 'release')
  await expect.poll(() => call<string>(page, 'status')).toBe('ready')
  await page.waitForTimeout(300)
  expect(await runs(page)).toEqual([])
  expect(await started(page)).toBe(0)
  await expect(box(page)).toHaveValue('never mind')
})

test('an empty box by the time the agent is ready: nothing is sent', async ({ page }) => {
  await open(page)
  await box(page).fill('gone soon')
  await box(page).press('Enter')
  await expect(waitingNotice(page)).toBeVisible()
  await box(page).fill('')

  await call(page, 'release')
  await expect.poll(() => call<string>(page, 'status')).toBe('ready')
  await expect(waitingNotice(page)).toHaveCount(0)
  await page.waitForTimeout(300)
  expect(await runs(page)).toEqual([])
})

test('the start fails while a send waits: nothing sent, the text kept, and it says so', async ({
  page,
}) => {
  await open(page)
  await box(page).fill('will it go?')
  await box(page).press('Enter')
  await expect(waitingNotice(page)).toBeVisible()

  await call(page, 'fail')
  const notSent = page.locator('.awr-notice', {
    hasText: 'Not sent: the agent could not start.',
  })
  await expect(notSent).toBeVisible()
  await expect(waitingNotice(page)).toHaveCount(0)
  // The error itself is the error notice, once - not repeated by ours.
  await expect(page.locator('.awr-notice--error')).toHaveCount(1)
  await expect(box(page)).toHaveValue('will it go?')
  expect(await runs(page)).toEqual([])

  // A send now (the agent never started) is refused out loud too, not remembered.
  await notSent.getByRole('button').click()
  await box(page).press('Enter')
  await expect(notSent).toBeVisible()
  await expect(waitingNotice(page)).toHaveCount(0)
  expect(await runs(page)).toEqual([])
})

// Every frame of the composer's send area, as the person sees it: how many send-row buttons, and
// whether the one there is Stop or spins. Recorded on each animation frame by the page itself.
interface SendFrame {
  buttons: number
  stop: boolean
  spinning: boolean
  waiting: boolean
  status: string
}

test('guard - while the agent starts, one Send button in every frame: no Stop, no spinner unless a send waits', async ({
  page,
}) => {
  // Reported on an iPhone: on a cold first load the button sat in a "sending" state for the
  // seconds the agent took to build (a spinner in the Send button, where a message in flight
  // shows), with nothing sent. The start is held here as long as that load.
  await page.goto(site.url)
  await expect(page.locator('#status')).toHaveText('ready')
  await page.evaluate(() => {
    const w = window as unknown as {
      sendFrames: SendFrame[]
      readyPage: { status: () => string }
    }
    w.sendFrames = []
    const tick = () => {
      const composer = document.querySelector('#composer .awr-composer2')
      if (composer) {
        const buttons = [...composer.querySelectorAll('.awr-sendbtn')]
        w.sendFrames.push({
          buttons: buttons.length,
          stop: buttons.some((b) => b.classList.contains('awr-sendbtn--stop')),
          spinning: buttons.some((b) => b.querySelector('.awr-spin') !== null),
          waiting: [...composer.querySelectorAll('.awr-notice--info')].some((n) =>
            n.textContent?.includes('Sends when the agent is ready'),
          ),
          status: w.readyPage.status(),
        })
      }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  const frames = () =>
    page.evaluate(() => (window as unknown as { sendFrames: SendFrame[] }).sendFrames)

  await call(page, 'show')
  await expect(box(page)).toBeVisible()
  await expect.poll(() => call<string>(page, 'status')).toBe('initializing')
  // The start held: what a slow first load shows for its whole length.
  await page.waitForTimeout(600)
  const send = page.getByRole('button', { name: 'Send when the agent is ready' })
  await expect(send).toBeVisible()
  await expect(send.locator('.awr-spin')).toHaveCount(0)

  // A send now IS on its way: the spinner says so, with the notice.
  await box(page).fill('two plus two')
  await box(page).press('Enter')
  await expect(waitingNotice(page)).toBeVisible()
  await expect(send.locator('.awr-spin')).toHaveCount(1)
  await page.waitForTimeout(300)

  await call(page, 'release')
  await expect.poll(() => runs(page)).toEqual([{ goal: 'two plus two' }])
  await expect.poll(() => call<string>(page, 'status')).toBe('ready')
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible()

  const seen = await frames()
  const starting = seen.filter((f) => f.status === 'initializing')
  expect(starting.length).toBeGreaterThan(10)
  // One button in every frame of the whole sequence: never a Send beside a Stop.
  expect(seen.filter((f) => f.buttons !== 1)).toEqual([])
  // While the agent only starts: never Stop, and a spinner only while a send waits.
  expect(starting.filter((f) => f.stop)).toEqual([])
  expect(starting.filter((f) => f.spinning && !f.waiting)).toEqual([])
  expect(starting.some((f) => f.spinning && f.waiting)).toBe(true)
  // Once it is over: the paper plane.
  expect(seen.at(-1)).toMatchObject({ buttons: 1, stop: false, spinning: false })
})
