import { expect, test, type Page } from './test.ts'
import { startPageServer, type IPageServer } from './page-server.ts'
import type { LanesMount, LanesPageApi } from './fixtures/lanes-page.ts'

/**
 * Chats answered at once (`backgroundRuns`), in a browser: two answers going, what the list and
 * its button say of each, a refused message, a consent in a chat that is not shown, coming back,
 * deleting and stopping, and nothing that moves as it happens. `fixtures/lanes-page.ts` is the page.
 */

let site: IPageServer

test.beforeAll(async () => {
  site = await startPageServer('lanes-page.ts')
})

test.afterAll(async () => {
  await site.close()
})

type Api = Omit<LanesPageApi, 'mount'>

const mount = async (page: Page, options: LanesMount = {}) => {
  await page.goto(site.url)
  await expect(page.locator('#status')).toHaveText('ready')
  await page.evaluate(
    (o) => (window as unknown as { lanesPage: LanesPageApi }).lanesPage.mount(o),
    options,
  )
  await expect(page.locator('#chat .awr-chat')).toBeVisible()
  if (!options.holdList) await expect(input(page)).toBeEnabled()
}

const api = <K extends keyof Api>(
  page: Page,
  call: K,
  ...args: Parameters<Api[K]>
): Promise<ReturnType<Api[K]>> =>
  page.evaluate(
    ([name, values]) => {
      const fixture = (window as unknown as { lanesPage: Record<string, Function> }).lanesPage
      return fixture[name as string]!(...(values as unknown[]))
    },
    [call, args] as const,
  ) as Promise<ReturnType<Api[K]>>

const chat = (page: Page) => page.locator('#chat .awr-chat')
const input = (page: Page) => chat(page).getByRole('textbox', { name: 'Message' })
const body = (page: Page) => chat(page).locator('.awr-chat__body')
const bubbles = (page: Page) => body(page).locator('.awr-msg__bubble')
const sidebar = (page: Page) => chat(page).locator('.awr-chat__sidebar')
const listButton = (page: Page) => chat(page).locator('.awr-chat__header > .awr-iconbtn').first()
const row = (page: Page, title: string) =>
  sidebar(page).locator('.awr-history__item').filter({ hasText: title })
const mark = (page: Page, title: string) => row(page, title).locator('.awr-chatmark')
const stopButton = (page: Page) => chat(page).getByRole('button', { name: 'Stop', exact: true })
const stopAll = (page: Page) => chat(page).getByRole('button', { name: 'Stop all' })
const refusal = (page: Page) => chat(page).locator('.awr-refusal:not([data-awr-ghost])')
const consent = (page: Page) => body(page).locator('.awr-approval:not([data-awr-ghost] *)')
const cardChat = (page: Page) => body(page).locator('.awr-cards__chat')
const chips = (page: Page) => chat(page).locator('.awr-composer2 > .awr-files .awr-file')
const fileInput = (page: Page) => chat(page).locator('.awr-composer2 input[type="file"]')

const note = (name: string) => ({
  name,
  mimeType: 'text/plain',
  buffer: Buffer.from(`the words of ${name}`),
})

const send = async (page: Page, text: string) => {
  await input(page).fill(text)
  await input(page).press('Enter')
}

const showList = async (page: Page) => {
  if (!(await sidebar(page).isVisible())) await listButton(page).click()
  await expect(sidebar(page)).toBeVisible()
}

const newChat = async (page: Page) => {
  await showList(page)
  await sidebar(page).getByRole('button', { name: 'New chat' }).click()
  await expect(bubbles(page)).toHaveCount(0)
}

const pick = async (page: Page, title: string) => {
  await showList(page)
  await row(page, title).locator('.awr-history__open').click()
}

const writing = (page: Page, tag: string, yes = true) =>
  expect.poll(() => api(page, 'writing', tag)).toBe(yes)

/** Ask `[tag] go` in the shown chat and wait for its answer to begin. */
const begin = async (page: Page, tag: string) => {
  await send(page, `[${tag}] go`)
  await writing(page, tag)
  await api(page, 'push', tag, `${tag} one. `)
  await expect(bubbles(page).last()).toContainText(`${tag} one.`)
}

/** No scroll sideways: neither the page nor the chat. */
const fits = async (page: Page) => {
  const wider = await page.evaluate(() => {
    const root = window.e2eDom.all('#chat .awr-chat')[0] as HTMLElement
    const doc = document.scrollingElement as HTMLElement
    return {
      page: doc.scrollWidth - doc.clientWidth,
      chat: root.scrollWidth - root.clientWidth,
      out: window.e2eDom
        .all('#chat .awr-chat__main *')
        .filter((el) => {
          const r = el.getBoundingClientRect()
          const box = root.getBoundingClientRect()
          return r.width > 1 && (r.right > box.right + 1 || r.left < box.left - 1)
        })
        .map((el) => el.className)
        .slice(0, 5),
    }
  })
  expect(wider).toEqual({ page: 0, chat: 0, out: [] })
}

const boxesOf = (page: Page, selectors: string[]) =>
  page.evaluate(
    (all) =>
      all.map((selector) =>
        window.e2eDom.all(selector).map((el) => {
          const r = el.getBoundingClientRect()
          return [r.x, r.y, r.width, r.height].map(Math.round).join(' ')
        }),
      ),
    selectors,
  )

test('two chats answer at once, and coming back shows the live answer at once', async ({
  page,
}) => {
  await mount(page)
  await begin(page, 'alpha')
  await newChat(page)
  await begin(page, 'beta')
  await expect(body(page)).not.toContainText('alpha')

  await expect(mark(page, '[alpha]')).toHaveAttribute('data-activity', 'working')
  await expect(mark(page, '[alpha]')).toContainText('Working…')
  // The one not shown goes on, and nothing of it is drawn here.
  await api(page, 'push', 'alpha', 'alpha two. ')

  // Every drawing from the click on is the chat left or the live answer of the one come back to.
  await page.evaluate(() => {
    const w = window as unknown as { drawn: string[] }
    w.drawn = []
    const at = window.e2eDom.all('#chat .awr-chat__body')[0]!
    new MutationObserver(() => {
      w.drawn.push([...at.querySelectorAll('.awr-msg__bubble')].map((b) => b.textContent).join('|'))
    }).observe(at, { subtree: true, childList: true, characterData: true })
  })
  await pick(page, '[alpha]')
  await expect(bubbles(page).last()).toContainText('alpha one. alpha two.')
  const drawn = await page.evaluate(() => (window as unknown as { drawn: string[] }).drawn)
  expect(drawn.length).toBeGreaterThan(0)
  for (const frame of drawn) {
    const beta = frame.includes('beta')
    const alpha = frame.includes('alpha')
    expect(beta !== alpha, `one chat at a time: ${frame}`).toBe(true)
    if (alpha) expect(frame).toContain('alpha two.')
  }
  // The one on screen is marked too (listed since it was left).
  await expect(mark(page, '[alpha]')).toHaveAttribute('data-activity', 'working')
  await expect(mark(page, '[beta]')).toHaveAttribute('data-activity', 'working')

  // Ended unseen: marked until it is looked at.
  await api(page, 'end', 'beta')
  await expect(mark(page, '[beta]')).toHaveAttribute('data-activity', 'unseen')
  await expect(mark(page, '[beta]')).toContainText('new answer')
  await pick(page, '[beta]')
  await expect(bubbles(page).last()).toContainText('beta one.')
  await expect(mark(page, '[beta]')).not.toHaveAttribute('data-activity')
  await api(page, 'end', 'alpha')
  await expect(mark(page, '[alpha]')).toHaveAttribute('data-activity', 'unseen')
})

test('each mark says what goes on: a question waiting, an answer that failed', async ({ page }) => {
  await mount(page)
  await send(page, '[qa] go')
  await expect(body(page).locator('.awr-question')).toBeVisible()
  await newChat(page)
  await expect(mark(page, '[qa]')).toHaveAttribute('data-activity', 'waiting')
  await expect(mark(page, '[qa]')).toContainText('waiting for you')
  await expect(body(page).locator('.awr-question')).toHaveCount(0)

  // A run that fails once it is not looked at.
  await api(page, 'hold', 'plan')
  await send(page, '[f] go')
  await newChat(page)
  await expect(mark(page, '[f]')).toHaveAttribute('data-activity', 'working')
  await api(page, 'release', 'plan')
  await expect(mark(page, '[f]')).toHaveAttribute('data-activity', 'failed')
  await expect(mark(page, '[f]')).toContainText('failed')
  // Shapes, not colour alone: a question, a warning.
  await expect(mark(page, '[qa]').locator('svg')).toHaveCount(1)
  const shapes = await Promise.all(
    ['[qa]', '[f]'].map((t) => mark(page, t).locator('svg').innerHTML()),
  )
  expect(shapes[0]).not.toBe(shapes[1])
})

test('a consent in a chat that is not shown waits for it, and its card names it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await mount(page, { height: 760 })
  await send(page, '[wa] go')
  await expect(consent(page)).toHaveCount(1)
  await expect(cardChat(page)).toHaveText('[wa] go')
  await newChat(page)
  await begin(page, 'beta')

  await expect(sidebar(page)).toHaveCount(0)
  await expect(consent(page)).toHaveCount(0)
  await expect(cardChat(page)).toHaveCount(0)
  // The list is closed: its button says that a chat waits.
  await expect(listButton(page).locator('.awr-chatmark')).toHaveAttribute(
    'data-activity',
    'waiting',
  )
  await expect(listButton(page)).toHaveAccessibleName('Show chats, waiting for you')
  await expect(chat(page).locator('.awr-waiting-elsewhere')).toHaveText('[wa] go: waiting for you')
  await fits(page)
  expect(await api(page, 'written')).toEqual([])

  await showList(page)
  await expect(mark(page, '[wa]')).toHaveAttribute('data-activity', 'waiting')
  await pick(page, '[wa]')
  await expect(consent(page)).toHaveCount(1)
  await expect(cardChat(page)).toHaveText('[wa] go')
  await expect(listButton(page).locator('.awr-chatmark')).not.toHaveAttribute('data-activity')
  await expect(listButton(page)).toHaveAccessibleName('Show chats')
  await fits(page)
  expect(await api(page, 'written')).toEqual([])
  await consent(page).getByRole('button', { name: 'Allow once' }).click()
  await expect.poll(() => api(page, 'written')).toEqual(['wa'])
})

test('a fourth message is refused and stays, with who is answering and a way there', async ({
  page,
}) => {
  await mount(page, { files: true })
  await begin(page, 'a')
  await newChat(page)
  await begin(page, 'b')
  await newChat(page)
  await begin(page, 'c')
  await newChat(page)
  await fileInput(page).setInputFiles(note('plan.txt'))
  await expect(chips(page)).toHaveCount(1)
  await send(page, '[delta] go')

  await expect(refusal(page)).toContainText('3 chats are answering')
  await expect(input(page)).toHaveValue('[delta] go')
  await expect(chips(page)).toHaveCount(1)
  await expect(bubbles(page)).toHaveCount(0)
  // Refused before anything of it is written.
  expect(await api(page, 'saved')).toBe(0)
  await expect(refusal(page).getByRole('button', { name: /^Open: / })).toHaveText([
    'Open: [a] go',
    'Open: [b] go',
    'Open: [c] go',
  ])
  await fits(page)

  // The refusal that only the run itself finds gives the message back as well.
  await refusal(page).getByRole('button', { name: 'Dismiss' }).click()
  await expect(refusal(page)).toHaveCount(0)
  await api(page, 'blind', true)
  await input(page).press('Enter')
  await expect(input(page)).toHaveValue('[delta] go')
  await expect(chips(page)).toHaveCount(1)
  // What was written for it is taken away again: sent later, it is not there twice.
  expect(await api(page, 'saved')).toBe(1)
  await expect.poll(() => api(page, 'paths')).toEqual([])
  await api(page, 'blind', false)

  // Once one is over the notice goes, and the same message goes.
  await input(page).press('Enter')
  await expect(refusal(page)).toHaveCount(1)
  await api(page, 'end', 'a')
  await expect(refusal(page)).toHaveCount(0)
  await input(page).press('Enter')
  await writing(page, 'delta')
  await expect(input(page)).toHaveValue('')
  await expect(chips(page)).toHaveCount(0)
  expect(await api(page, 'paths')).toEqual(['/attachments/plan.txt'])
})

test('a chat that is not listed yet still has a name in the refusal', async ({ page }) => {
  await mount(page, { holdSave: true })
  await begin(page, 'a')
  await newChat(page)
  await begin(page, 'b')
  await newChat(page)
  await begin(page, 'c')
  await newChat(page)
  await send(page, '[delta] go')
  await expect(refusal(page).getByRole('button', { name: /^Open: / })).toHaveText([
    'Open: New chat',
    'Open: New chat',
    'Open: New chat',
  ])
})

test('a button of the refusal opens the chat that is answering', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await mount(page, { height: 760 })
  await begin(page, 'a')
  await newChat(page)
  await begin(page, 'b')
  await newChat(page)
  await begin(page, 'c')
  await newChat(page)
  await send(page, '[delta] go')
  // On a phone the three are all there to tap, none under the box's edge.
  const open = refusal(page).getByRole('button', { name: /^Open: / })
  await expect(open).toHaveCount(3)
  const box = (await chat(page).locator('.awr-composer2 > .awr-notices').boundingBox())!
  for (const button of await open.all()) {
    const at = (await button.boundingBox())!
    expect(at.y + at.height).toBeLessThanOrEqual(box.y + box.height + 0.5)
  }
  await refusal(page).getByRole('button', { name: 'Open: [b] go' }).click()
  await expect(bubbles(page).last()).toContainText('b one.')
  await expect(refusal(page)).toHaveCount(0)
})

test('compacting and a second run are refused while another chat holds the on-device model', async ({
  page,
}) => {
  await mount(page, {
    device: true,
    props: { showContext: 100_000 },
    chats: [{ id: 'old', title: 'Old talk', at: 1, messages: [['user', 'Hello']] }],
  })
  await expect(bubbles(page)).toHaveCount(1)
  await newChat(page)
  await begin(page, 'a')
  await pick(page, 'Old talk')
  await expect(bubbles(page)).toHaveText(['Hello'])

  await send(page, '/compact')
  await expect(refusal(page)).toContainText('model on this device')
  await expect(input(page)).toHaveValue('/compact')
  // The command stays typed, and its list does not lie over the notice.
  await expect(chat(page).getByRole('listbox', { name: 'Commands' })).toHaveCount(0)
  await refusal(page).getByRole('button', { name: 'Dismiss' }).click()
  // Sent by the button, not picked from the list: refused the same, and the command stays.
  await chat(page).getByRole('button', { name: 'Send', exact: true }).click()
  await expect(refusal(page)).toContainText('model on this device')
  await expect(input(page)).toHaveValue('/compact')
  await refusal(page).getByRole('button', { name: 'Dismiss' }).click()
  await input(page).fill('')

  await chat(page).getByRole('button', { name: 'Compact' }).click()
  await expect(refusal(page)).toContainText('model on this device')
  // The model is free again: the notice goes by itself.
  await api(page, 'end', 'a')
  await expect(refusal(page)).toHaveCount(0)
})

test('"Send now" for words a stopped run left is refused over the limit', async ({ page }) => {
  await mount(page)
  await begin(page, 'd')
  await send(page, 'and this too')
  await stopButton(page).click()
  await writing(page, 'd', false)
  const left = chat(page).locator('.awr-queued__item--undelivered')
  await expect(left).toContainText('and this too')
  for (const tag of ['a', 'b', 'c']) {
    await newChat(page)
    await begin(page, tag)
  }
  await pick(page, '[d]')
  await left.getByRole('button', { name: 'Send now' }).click()
  await expect(refusal(page)).toContainText('3 chats are answering')
  await expect(left).toContainText('and this too')
})

test('a chat deleted while it answers is stopped first, and does not come back', async ({
  page,
}) => {
  await mount(page)
  await begin(page, 'alpha')
  await newChat(page)
  await begin(page, 'beta')
  const remove = row(page, '[alpha]').getByRole('button', { name: /^Delete chat/ })

  const asked: string[] = []
  page.once('dialog', (dialog) => {
    asked.push(dialog.message())
    void dialog.dismiss()
  })
  await remove.click()
  expect(asked).toEqual([
    '[alpha] go\n\nThis chat is still being answered. Deleting it stops the answer.',
  ])
  await expect(row(page, '[alpha]')).toHaveCount(1)
  expect(await api(page, 'writing', 'alpha')).toBe(true)

  page.once('dialog', (dialog) => void dialog.accept())
  await remove.click()
  await writing(page, 'alpha', false)
  await expect(row(page, '[alpha]')).toHaveCount(0)
  await api(page, 'end', 'beta')
  await expect(mark(page, '[beta]')).not.toHaveAttribute('data-activity')
  await page.waitForTimeout(300)
  await expect(row(page, '[alpha]')).toHaveCount(0)
})

test("Stop stops the chat on screen, and Stop all every chat's run", async ({ page }) => {
  await mount(page)
  await begin(page, 'alpha')
  await expect(stopAll(page)).toHaveCount(0)
  await newChat(page)
  await begin(page, 'beta')
  await expect(stopAll(page)).toBeVisible()
  await stopButton(page).click()
  await writing(page, 'beta', false)
  expect(await api(page, 'writing', 'alpha')).toBe(true)
  await expect(stopAll(page)).toHaveCount(0)

  await newChat(page)
  await begin(page, 'gamma')
  await stopAll(page).click()
  await writing(page, 'alpha', false)
  await writing(page, 'gamma', false)
  await expect(sidebar(page).locator('.awr-chatmark[data-activity="working"]')).toHaveCount(0)
})

test('each chat has its own words and attachments in the box', async ({ page }) => {
  await mount(page)
  await begin(page, 'alpha')
  await newChat(page)
  await begin(page, 'beta')
  await input(page).fill('draft for beta')
  await fileInput(page).setInputFiles(note('beta.txt'))
  await expect(chips(page)).toHaveCount(1)

  await pick(page, '[alpha]')
  await expect(input(page)).toHaveValue('')
  await expect(chips(page)).toHaveCount(0)
  await input(page).fill('draft for alpha')

  await pick(page, '[beta]')
  await expect(input(page)).toHaveValue('draft for beta')
  await expect(chips(page)).toHaveText([/beta\.txt/])

  await newChat(page)
  await expect(input(page)).toHaveValue('')
  await input(page).fill('not started yet')
  await pick(page, '[alpha]')
  await expect(input(page)).toHaveValue('draft for alpha')
  await newChat(page)
  await expect(input(page)).toHaveValue('not started yet')
})

test('a file still being read goes to the chat it was picked in', async ({ page }) => {
  await mount(page)
  await begin(page, 'alpha')
  await newChat(page)
  await begin(page, 'beta')
  await api(page, 'hold', 'read')
  await fileInput(page).setInputFiles(note('slow.txt'))
  await pick(page, '[alpha]')
  await api(page, 'release', 'read')
  await page.waitForTimeout(200)
  await expect(chips(page)).toHaveCount(0)
  await pick(page, '[beta]')
  await expect(chips(page)).toHaveText([/slow\.txt/])
})

test('a voice recording ends as its chat is left, and stays in it', async ({ page }) => {
  await mount(page, { props: { composer: { voiceMessage: true } } })
  await begin(page, 'alpha')
  await newChat(page)
  await begin(page, 'beta')
  await chat(page).getByRole('button', { name: 'Record a voice message' }).click()
  const done = chat(page).getByRole('button', { name: 'Attach the recording' })
  await expect(done).toBeVisible()
  await page.waitForTimeout(500)
  await pick(page, '[alpha]')
  await expect(done).toHaveCount(0)
  await page.waitForTimeout(300)
  await expect(chips(page)).toHaveCount(0)
  await pick(page, '[beta]')
  await expect(chips(page)).toHaveText([/voice/i])
})

test('a message still being saved is not sent into the chat opened meanwhile', async ({ page }) => {
  await mount(page, { files: true })
  await begin(page, 'alpha')
  await newChat(page)
  await fileInput(page).setInputFiles(note('beta.txt'))
  await expect(chips(page)).toHaveCount(1)
  await api(page, 'hold', 'write')
  await send(page, '[beta] go')
  await pick(page, '[alpha]')
  await api(page, 'release', 'write')
  await page.waitForTimeout(400)
  expect(await api(page, 'writing', 'beta')).toBe(false)
  await expect(bubbles(page).first()).toContainText('[alpha] go')
  await expect(body(page)).not.toContainText('[beta]')
  await expect(input(page)).toHaveValue('')
  await expect.poll(() => api(page, 'paths')).toEqual([])
  await newChat(page)
  await expect(input(page)).toHaveValue('[beta] go')
  await expect(chips(page)).toHaveCount(1)
  await input(page).press('Enter')
  await writing(page, 'beta')
  expect(await api(page, 'paths')).toEqual(['/attachments/beta.txt'])
})

test('words dictated into a chat that was left follow the same length rule there', async ({
  page,
}) => {
  // A recognizer of the test's own: the words come when the test says.
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>
    let current: FakeRecognition | undefined
    class FakeRecognition {
      onresult: ((ev: unknown) => void) | null = null
      onerror: ((ev: unknown) => void) | null = null
      onend: (() => void) | null = null
      start() {
        current = this
      }
      stop() {}
      abort() {
        this.onend?.()
      }
    }
    w.SpeechRecognition = FakeRecognition
    w.webkitSpeechRecognition = FakeRecognition
    w.dictate = (text: string) => {
      current!.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: text } }] })
      current!.onend?.()
    }
  })
  await mount(page, { props: { composer: { longText: { maxInputChars: 20 } } } })
  await begin(page, 'alpha')
  await newChat(page)
  await begin(page, 'beta')
  await chat(page)
    .getByRole('button', { name: /^Dictate/ })
    .click()
  await pick(page, '[alpha]')
  await page.evaluate(() =>
    (window as unknown as { dictate: (text: string) => void }).dictate(
      'many more words than the box takes',
    ),
  )
  await expect(input(page)).toHaveValue('')
  await expect(chips(page)).toHaveCount(0)
  await pick(page, '[beta]')
  await expect(input(page)).toHaveValue('')
  await expect(chips(page)).toHaveText([/dictat/i])
})

test('a message waiting for the location goes back to its own box', async ({ page }) => {
  await mount(page, { geo: true })
  await api(page, 'hold', 'geo')
  await api(page, 'release', 'geo')
  await begin(page, 'alpha')
  await newChat(page)
  // (The position is reused for a while: a page of its own asks anew.)
  await mount(page, {
    geo: true,
    chats: [{ id: 'old', title: 'Old talk', at: 1, messages: [['user', 'Hello']] }],
  })
  await expect(bubbles(page)).toHaveText(['Hello'])
  await newChat(page)
  await api(page, 'hold', 'geo')
  await send(page, '[beta] go')
  await expect(input(page)).toHaveValue('')
  await pick(page, 'Old talk')
  await api(page, 'release', 'geo')
  await page.waitForTimeout(400)
  expect(await api(page, 'writing', 'beta')).toBe(false)
  await expect(bubbles(page)).toHaveText(['Hello'])
  await expect(input(page)).toHaveValue('')
  await newChat(page)
  await expect(input(page)).toHaveValue('[beta] go')
})

test('words typed while the latest chat is being read stay in the box', async ({ page }) => {
  await mount(page, {
    holdList: true,
    chats: [{ id: 'old', title: 'Old talk', at: 1, messages: [['user', 'Hello']] }],
  })
  await input(page).fill('typed early')
  await api(page, 'release', 'list')
  await expect(bubbles(page)).toHaveText(['Hello'])
  await expect(input(page)).toHaveValue('typed early')
})

test('each chat keeps its place: at its end, or on what was being read', async ({ page }) => {
  await mount(page, { height: 460 })
  await begin(page, 'long')
  const lines = (from: number, n: number) =>
    Array.from({ length: n }, (_, i) => `Line ${from + i} of the long answer.`).join('\n\n')
  await api(page, 'push', 'long', lines(1, 40))
  const gap = () =>
    body(page).evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight))
  const top = () => body(page).evaluate((el) => Math.round(el.scrollTop))
  await expect.poll(gap).toBeLessThan(2)
  await body(page).hover()
  await page.mouse.wheel(0, -300)
  await expect.poll(gap).toBeGreaterThan(200)
  const read = await top()

  await newChat(page)
  await begin(page, 'other')
  await api(page, 'push', 'other', lines(1, 30))
  await expect.poll(gap).toBeLessThan(2)
  // The one left goes on meanwhile.
  await api(page, 'push', 'long', `\n\n${lines(41, 10)}`)

  await pick(page, '[long]')
  await expect(body(page)).toContainText('Line 50 of')
  expect(Math.abs((await top()) - read)).toBeLessThanOrEqual(1)
  await pick(page, '[other]')
  await expect(body(page)).toContainText('Line 30 of')
  await expect.poll(gap).toBeLessThan(2)
})

test('reading aloud stops as its chat is left', async ({ page }) => {
  await mount(page, {
    readAloud: true,
    chats: [
      {
        id: 'one',
        title: 'First talk',
        at: 2,
        messages: [
          ['user', 'Hi'],
          ['assistant', 'One'],
        ],
      },
      {
        id: 'two',
        title: 'Second talk',
        at: 1,
        messages: [
          ['user', 'Yo'],
          ['assistant', 'Two'],
        ],
      },
    ],
  })
  await chat(page).getByRole('button', { name: 'Listen' }).click()
  await expect.poll(() => api(page, 'spoken')).toEqual(['speak One.'])
  await pick(page, 'Second talk')
  await expect(bubbles(page).last()).toContainText('Two')
  await expect.poll(() => api(page, 'spoken')).toEqual(['speak One.', 'stop'])
})

test("a server's question waits for the chat whose run asked it", async ({ page }) => {
  await mount(page)
  await begin(page, 'alpha')
  const run = await api(page, 'runId')
  expect(run).toBeTruthy()
  await newChat(page)
  await begin(page, 'beta')
  await api(page, 'elicit', [{ id: 'e1', message: 'Which seat for alpha?', runId: run }])
  await expect(body(page)).not.toContainText('Which seat for alpha?')
  await expect(cardChat(page)).toHaveCount(0)
  await pick(page, '[alpha]')
  await expect(body(page).locator('.awr-elicit')).toContainText('Which seat for alpha?')
  await expect(cardChat(page)).toHaveText('[alpha] go')
  // One with no run is the shown chat's.
  await api(page, 'elicit', [{ id: 'e2', message: 'Anywhere?' }])
  await pick(page, '[beta]')
  await expect(body(page).locator('.awr-elicit')).toContainText('Anywhere?')
})

test.describe('moving', () => {
  test.use({ motion: true })

  test('nothing of the chat left stays on the next one', async ({ page }) => {
    await mount(page)
    await send(page, '[wa] go')
    await expect(consent(page)).toHaveCount(1)
    await newChat(page)
    await begin(page, 'beta')
    await pick(page, '[wa]')
    await expect(consent(page)).toHaveCount(1)
    // What is there as the chat comes back is simply there: no card and no step comes in again.
    const moving = () =>
      page.evaluate(
        () =>
          window.e2eDom
            .all('#chat .awr-approval, #chat .awr-msg.is-pending *')
            .flatMap((el) => el.getAnimations())
            .filter((a) => Number(a.effect?.getTiming().duration) > 0 && a.playState === 'running')
            .filter((a) => (a as CSSAnimation).animationName === 'awr-rise-in').length,
      )
    await pick(page, '[beta]')
    // Right away, before any exit could have run out: not a card of the other chat, not a copy.
    const stale = await page.evaluate(
      () => window.e2eDom.all('#chat .awr-chat__body .awr-approval').length,
    )
    expect(stale).toBe(0)
    await pick(page, '[wa]')
    expect(await moving()).toBe(0)
  })
})

test("an answer's graph closes as its chat is left", async ({ page }) => {
  const graph = {
    versions: [],
    edits: [],
    run: {
      status: 'done',
      nodes: {},
      edges: {},
      lastFired: [],
      visits: [],
      text: '',
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
      runs: 0,
    },
  }
  await mount(page, {
    graph: true,
    chats: ['one', 'two'].map((id, i) => ({
      id,
      title: `Talk ${id}`,
      at: 2 - i,
      messages: [
        ['user', 'Hi'],
        ['assistant', `answer ${id}`],
      ] as [string, string][],
      // The same id in both, as stored chats may have.
      ids: ['q', 'a'],
      graph,
    })),
  })
  await chat(page).locator('.awr-graph-open').click()
  await expect(page.locator('.test-graph')).toHaveText('answer one')
  await showList(page)
  await row(page, 'Talk two').locator('.awr-history__open').click()
  await expect(bubbles(page).last()).toContainText('answer two')
  await expect(page.locator('.test-graph')).toHaveCount(0)
})

for (const [width, height] of [
  [390, 844],
  [844, 390],
  [1280, 800],
] as const) {
  test(`at ${width}x${height} marks come and go and nothing moves or overflows`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height })
    await mount(page, { height: height - 40 })
    await begin(page, 'alpha')
    await api(page, 'end', 'alpha')
    await newChat(page)
    await send(page, '[wa] go')
    await expect(consent(page)).toHaveCount(1)
    await fits(page)
    await newChat(page)
    await begin(page, 'beta')
    await api(page, 'end', 'beta')
    await expect(stopButton(page)).toHaveCount(0)
    const parts = [
      '#chat .awr-chat__header > *:not(.awr-find__sr):not(.awr-chat__usage)',
      '#chat .awr-composer2',
      '#chat .awr-chat__body',
    ]
    const rows = [
      '#chat .awr-history__item',
      '#chat .awr-history__title',
      '#chat .awr-history__delete',
    ]
    await expect(listButton(page)).toBeVisible()
    await page.waitForTimeout(300)
    const waiting = await boxesOf(page, parts)
    await showList(page)
    await expect(mark(page, '[wa]')).toHaveAttribute('data-activity', 'waiting')
    await page.waitForTimeout(400)
    const marked = await boxesOf(page, rows)
    await fits(page)

    await pick(page, '[wa]')
    await consent(page).getByRole('button', { name: 'Allow once' }).click()
    await writing(page, 'wa')
    await api(page, 'end', 'wa')
    await expect(stopButton(page)).toHaveCount(0)
    await pick(page, '[beta]')
    await expect(bubbles(page).first()).toContainText('[beta]')
    await showList(page)
    await expect(sidebar(page).locator('.awr-chatmark[data-activity]')).toHaveCount(0)
    await page.waitForTimeout(400)
    // The rows as they were, the newest first now being another one: each the same size.
    const sizes = (all: string[][]) =>
      all.map((list) => list.map((box) => box.split(' ').slice(2).join(' ')).sort())
    expect(sizes(await boxesOf(page, rows))).toEqual(sizes(marked))
    if (
      await listButton(page)
        .getAttribute('aria-pressed')
        .then((v) => v === 'true')
    )
      if (width < 760) await sidebar(page).getByRole('button', { name: 'Close' }).click()
    await expect(listButton(page).locator('.awr-chatmark')).not.toHaveAttribute('data-activity')
    await page.waitForTimeout(400)
    expect(await boxesOf(page, parts)).toEqual(waiting)
    await fits(page)
  })
}

test('a host hides or replaces each new part', async ({ page }) => {
  await mount(page, {
    props: {
      showChatActivity: false,
      showCardChat: false,
      showStopAll: false,
      showRunRefusal: false,
    },
  })
  await send(page, '[wa] go')
  await expect(consent(page)).toHaveCount(1)
  await expect(cardChat(page)).toHaveCount(0)
  await newChat(page)
  await begin(page, 'b')
  await expect(sidebar(page).locator('.awr-chatmark')).toHaveCount(0)
  await expect(listButton(page)).toHaveAccessibleName('Show chats')
  await expect(chat(page).locator('.awr-waiting-elsewhere')).toHaveCount(0)
  await expect(stopAll(page)).toHaveCount(0)
  await newChat(page)
  await begin(page, 'c')
  await newChat(page)
  await send(page, '[delta] go')
  await expect(input(page)).toHaveValue('[delta] go')
  await expect(refusal(page)).toHaveCount(0)

  // The host's own in their places.
  await mount(page, { custom: 'yes' })
  for (const tag of ['a', 'b', 'c']) {
    if (tag !== 'a') await newChat(page)
    await begin(page, tag)
  }
  await expect(mark(page, '[a]').locator('.test-mark')).toHaveText('working')
  await newChat(page)
  await send(page, '[delta] go')
  await expect(chat(page).locator('.test-refusal')).toHaveText('too-many-chats')
  await row(page, '[a]')
    .getByRole('button', { name: /^Delete chat/ })
    .click()
  await writing(page, 'a', false)
  await expect(row(page, '[a]')).toHaveCount(0)
})

test('off, one run at a time and nothing of the above', async ({ page }) => {
  await mount(page, {
    backgroundRuns: false,
    chats: [{ id: 'old', title: 'Old talk', at: 1, messages: [['user', 'Hello']] }],
  })
  await begin(page, 'alpha')
  await showList(page)
  await expect(sidebar(page).getByRole('button', { name: 'New chat' })).toBeDisabled()
  await expect(row(page, 'Old talk').locator('.awr-history__open')).toBeDisabled()
  await expect(sidebar(page).locator('.awr-chatmark')).toHaveCount(0)
  await expect(chat(page).locator('.awr-cards')).toHaveCount(0)
  await expect(chat(page).locator('.awr-waiting-elsewhere')).toHaveCount(0)
})

test('the minimal composer keeps a message that does not go', async ({ page }) => {
  await mount(page)
  await api(page, 'minimal', true)
  const box = page.locator('#minimal textarea')
  await box.fill('not this one')
  await box.press('Enter')
  await expect(box).toHaveValue('not this one')
  await api(page, 'minimal', false)
  await box.fill('this one')
  await box.press('Enter')
  await expect(box).toHaveValue('')
})
