import { expect, test } from './test.ts'
import { mockGemini, plan } from '../../agent-web-react/e2e/gemini.ts'
import { eventNames, events, openPage, send } from './helpers.ts'
import { startPageServer, type IPageServer } from './page-server.ts'

/**
 * `background-runs` / `backgroundRuns`: a chat goes on answering after another is opened, a run
 * over the limit leaves the message in the box and tells the page nothing, `stopAll()` stops the
 * chats that are not on screen, and every run is told once.
 */

let site: IPageServer
test.beforeAll(async () => {
  site = await startPageServer()
})
test.afterAll(async () => {
  await site.close()
})

type Element = {
  backgroundRuns: unknown
  runRefusal: () => unknown
  run: (goal: string) => Promise<unknown>
  stopAll: () => void
}

test('a chat goes on behind a new one; over the limit the message stays; stopAll ends it once', async ({
  page,
}) => {
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  const calls = await mockGemini(page, (c) =>
    c.stage === 'planner' || c.stage === 'replanner'
      ? plan('Answer')
      : { text: 'Done.', waitFor: held },
  )
  await openPage(page, site, 'background.html', {
    body: `<dd-agent-chat id="chat" background-runs></dd-agent-chat>
<dd-agent-chat id="plain"></dd-agent-chat>`,
    configure: ['chat'],
    setup: `window.fromAttribute = document.getElementById('chat').backgroundRuns
  document.getElementById('chat').backgroundRuns = { maxRuns: 1 }`,
  })
  expect(
    await page.evaluate(() => [
      (window as unknown as { fromAttribute: unknown }).fromAttribute,
      (document.getElementById('plain') as unknown as Element).backgroundRuns,
    ]),
  ).toEqual([true, false])

  const chat = page.locator('#chat')
  const box = chat.getByRole('textbox').first()
  const refusal = () =>
    page.evaluate(() => (document.getElementById('chat') as unknown as Element).runRefusal())
  await send(chat, 'first')
  await expect.poll(() => calls.some((c) => c.stage !== 'planner')).toBe(true)
  expect(await refusal()).toBeUndefined()

  await box.fill('/new')
  await box.press('Enter')
  await expect(box).toHaveValue('')
  await expect.poll(refusal).toEqual({ reason: 'too-many-chats', limit: 1 })
  expect((await eventNames(page)).filter((n) => n === 'dd-agent-run-end')).toEqual([])

  await send(chat, 'second')
  await expect(chat.locator('.awr-refusal')).toBeVisible()
  await expect(box).toHaveValue('second')
  // The page's own `run` while refused: nothing is sent, so nothing is told either; its words go
  // into the box, above what was there, as any refused run's do.
  expect(
    await page.evaluate(() => (document.getElementById('chat') as unknown as Element).run('third')),
  ).toBeUndefined()
  expect((await eventNames(page)).filter((n) => n === 'dd-agent-message')).toHaveLength(1)
  await expect(box).toHaveValue('third\nsecond')

  await page.evaluate(() => (document.getElementById('chat') as unknown as Element).stopAll())
  await expect.poll(refusal).toBeUndefined()
  await expect
    .poll(async () => (await events(page)).filter((e) => e.name === 'dd-agent-run-end').length)
    .toBe(1)
  const [end] = (await events(page)).filter((e) => e.name === 'dd-agent-run-end')
  expect((end.detail as { stopped?: boolean }).stopped).toBe(true)
  await expect(box).toHaveValue('third\nsecond')
  release()
})

test('a run the element did not start is told once when it ends behind another chat', async ({
  page,
}) => {
  const gate = () => {
    let open = () => {}
    const wait = new Promise<void>((resolve) => (open = resolve))
    return { wait, open }
  }
  const first = gate()
  const second = gate()
  // What is typed too late for a run is sent by the chat itself once it ends.
  const calls = await mockGemini(page, (c) => {
    const next = c.user.includes('too late for it')
    if (c.stage === 'planner' || c.stage === 'replanner')
      return { ...plan('Answer'), ...(next ? { waitFor: second.wait } : {}) }
    return { text: 'Done.', ...(c.stage === 'synthesizer' && !next ? { waitFor: first.wait } : {}) }
  })
  await openPage(page, site, 'background-late.html', {
    body: `<dd-agent-chat id="chat" background-runs></dd-agent-chat>`,
  })
  const chat = page.locator('#chat')
  const box = chat.getByRole('textbox').first()
  const ends = async () => (await events(page)).filter((e) => e.name === 'dd-agent-run-end')
  await send(chat, 'first')
  await expect.poll(() => calls.some((c) => c.stage === 'synthesizer')).toBe(true)
  await box.fill('too late for it')
  await box.press('Enter')
  await expect(box).toHaveValue('')
  first.open()
  await expect.poll(() => calls.some((c) => c.user.includes('too late for it'))).toBe(true)
  await expect.poll(async () => (await ends()).length).toBe(1)

  await box.fill('/new')
  await box.press('Enter')
  await expect(box).toHaveValue('')
  second.open()
  await expect.poll(async () => (await ends()).length).toBe(2)
  await page.waitForTimeout(300)
  expect((await ends()).map((e) => (e.detail as { stopped?: boolean }).stopped)).toEqual([
    false,
    false,
  ])
})
