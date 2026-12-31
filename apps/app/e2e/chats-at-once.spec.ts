// Several chats answered at once: a chat left goes on answering, up to three; what would end the
// answers asks first, about every chat; and what they have so far is saved when the page is hidden.
import type { BrowserContext, Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { connectGoogle, mockGemini, plan, type GeminiCall } from './providers.ts'
import {
  answerSaved,
  databaseState,
  refusalsScript,
  savedChats,
  savedFiles,
  savedSettings,
} from './saved.ts'
import { startLocalMcp, startLocalMcpServer } from './servers.ts'
import { expect, test } from './test.ts'

const STOPS = 'Answers are still being written. This stops them.'

/** A chat is told apart by the `[tag]` in what is asked of it. */
const tagOf = (text: string): string => /\[(\w)\]/.exec(text)?.[1] ?? '?'

/** A model call held until the test lets it go. */
const gate = () => {
  let open = () => {}
  const wait = new Promise<void>((resolve) => (open = resolve))
  return { wait, open }
}
type Gates = Partial<Record<string, ReturnType<typeof gate>>>

/**
 * One step: a tool call (`first` holds it back), then the step's end (`second` holds it), then an
 * answer that names the chat.
 */
const script =
  (
    second: Gates = {},
    first: Gates = {},
    tool: (tag: string) => { name: string; args: Record<string, unknown> } = () => ({
      name: 'fs_list',
      args: {},
    }),
  ) =>
  (c: GeminiCall) => {
    const tag = tagOf(c.user)
    if (c.stage === 'planner') return plan('Look')
    if (c.stage === 'replanner')
      return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
    if (c.stage === 'executor')
      return c.functionResponses.length === 0
        ? { call: tool(tag), ...(first[tag] ? { waitFor: first[tag]!.wait } : {}) }
        : { text: 'Done.', ...(second[tag] ? { waitFor: second[tag]!.wait } : {}) }
    return { text: `Answer about ${tag}.` }
  }

const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const row = (page: Page, tag: string) => page.locator('.awr-history__item', { hasText: `[${tag}]` })
const mark = (page: Page, tag: string) => row(page, tag).locator('.awr-chatmark')
const lastAnswer = (page: Page) => page.locator('.awr-msg--assistant').last()
/** The model calls of one stage for one chat. */
const made = (calls: GeminiCall[], stage: GeminiCall['stage'], tag: string) =>
  calls.filter((c) => c.stage === stage && tagOf(c.user) === tag).length
/** Whether closing or reloading the page would ask first. */
const asksBeforeLeaving = (page: Page) =>
  page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))

const open = async (page: Page) => {
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(box(page)).toBeVisible()
}

const send = async (page: Page, text: string) => {
  await box(page).fill(text)
  await page.getByRole('button', { name: 'Send', exact: true }).click()
}

/** Asked, and held at the end of its step. */
const ask = async (page: Page, calls: GeminiCall[], tag: string) => {
  await send(page, `[${tag}] go`)
  await expect.poll(() => made(calls, 'executor', tag)).toBe(2)
}

const newChat = async (page: Page) => {
  await page.getByRole('button', { name: 'New chat' }).first().click()
  await expect(page.locator('.awr-msg')).toHaveCount(0)
}

const openChat = async (page: Page, tag: string) => {
  await row(page, tag).locator('.awr-history__open').click()
  await expect(page.locator('.awr-msg--user')).toContainText(`[${tag}]`)
}

/** Dialogs of the browser, as they come; answered by `yes`. */
const dialogs = (page: Page) => {
  const seen = { messages: [] as string[], yes: false }
  page.on('dialog', (d) => {
    seen.messages.push(d.message())
    void (seen.yes ? d.accept() : d.dismiss())
  })
  return seen
}

test('three chats are answered at once; a fourth keeps its words until one is over', async ({
  page,
}) => {
  const held: Gates = { a: gate(), b: gate(), c: gate() }
  const { calls } = await mockGemini(page, script(held))
  await open(page)
  for (const tag of ['a', 'b', 'c']) {
    if (tag !== 'a') await newChat(page)
    await ask(page, calls, tag)
  }
  await expect(mark(page, 'a')).toHaveAttribute('data-activity', 'working')
  await expect(mark(page, 'b')).toHaveAttribute('data-activity', 'working')
  await newChat(page)
  await send(page, '[d] go')
  const refused = page.getByText('3 chats are answering. Wait for one to finish, or stop one.')
  await expect(refused).toBeVisible()
  await expect(box(page)).toHaveValue('[d] go')
  expect(made(calls, 'planner', 'd')).toBe(0)
  // A command and a suggestion of the empty screen are refused in words too, never cleared away.
  await box(page).fill('/orchestrate [d] plan it')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(refused).toBeVisible()
  await expect(box(page)).toHaveValue('/orchestrate [d] plan it')
  await box(page).fill('')
  const suggestion = page.locator('.empty__try button').first()
  const words = (await suggestion.innerText()).trim()
  await suggestion.click()
  await expect(refused).toBeVisible()
  await expect(box(page)).toHaveValue(words)
  expect(calls.filter((c) => c.user.includes('plan it') || c.user.includes(words))).toEqual([])
  await box(page).fill('[d] go')

  held.a!.open()
  await expect(mark(page, 'a')).toHaveAttribute('data-activity', 'unseen')
  await expect(refused).toHaveCount(0)
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(lastAnswer(page)).toContainText('Answer about d.')

  held.b!.open()
  held.c!.open()
  for (const tag of ['a', 'b', 'c']) {
    await openChat(page, tag)
    await expect(lastAnswer(page)).toContainText(`Answer about ${tag}.`)
    await expect.poll(() => answerSaved(page, `Answer about ${tag}.`)).toBe(true)
  }
})

test('closing or reloading the page asks while any chat is answered', async ({ page }) => {
  const held: Gates = { a: gate(), b: gate() }
  const { calls } = await mockGemini(page, script(held))
  await open(page)
  expect(await asksBeforeLeaving(page)).toBe(false)
  await ask(page, calls, 'a')
  expect(await asksBeforeLeaving(page)).toBe(true)
  await newChat(page)
  await ask(page, calls, 'b')
  await newChat(page)
  held.a!.open()
  await expect(mark(page, 'a')).toHaveAttribute('data-activity', 'unseen')
  // One of the two is over: the other still asks.
  expect(await asksBeforeLeaving(page)).toBe(true)
  held.b!.open()
  await expect(mark(page, 'b')).toHaveAttribute('data-activity', 'unseen')
  await expect.poll(() => asksBeforeLeaving(page)).toBe(false)
})

/** How the page is hidden or goes, as the browser tells it. */
const GOING = {
  hidden: () => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  },
  // (A page a phone ends, or a navigation: no `visibilitychange` before it.)
  gone: () => void window.dispatchEvent(new PageTransitionEvent('pagehide')),
}

for (const [how, go] of Object.entries(GOING))
  test(`a page that is ${how} has what every chat has so far saved at once`, async ({ page }) => {
    const before: Gates = { a: gate() }
    const held: Gates = { a: gate(), b: gate() }
    const { calls } = await mockGemini(page, script(held, before))
    await open(page)
    await send(page, '[a] go')
    await expect.poll(() => made(calls, 'executor', 'a')).toBe(1)
    // Left before its step has done anything: what comes next is told only every few seconds.
    await newChat(page)
    before.a!.open()
    await expect.poll(() => made(calls, 'executor', 'a')).toBe(2)
    await ask(page, calls, 'b')

    await page.evaluate(go)
    /** The chats whose stored answer has its tool call done. */
    const saved = async () =>
      (await savedChats(page))
        .filter((chat) =>
          chat.messages.some((m) =>
            (m as { steps?: { toolCalls: { status: string }[] }[] }).steps?.some((s) =>
              s.toolCalls.some((c) => c.status === 'done'),
            ),
          ),
        )
        .map((chat) => tagOf(chat.title))
        .sort()
    // (Well under the three seconds a draft may wait.)
    await expect.poll(saved, { timeout: 1_200, intervals: [50, 100, 200] }).toEqual(['a', 'b'])
    held.a!.open()
    held.b!.open()
  })

test('removing a key while a chat not shown is answered asks, and says it stops it', async ({
  page,
}) => {
  const held: Gates = { a: gate(), b: gate() }
  const { calls } = await mockGemini(page, script(held))
  await open(page)
  await ask(page, calls, 'a')
  await newChat(page)
  const asked = dialogs(page)
  const remove = async () => {
    await page.getByRole('button', { name: 'Settings' }).click()
    await page
      .locator('[data-provider="google"]')
      .getByRole('button', { name: 'Remove the key' })
      .click()
  }
  await remove()
  await expect.poll(() => asked.messages.length).toBe(1)
  expect(asked.messages[0]).toContain(STOPS)
  // Refused: the answer goes on.
  held.a!.open()
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  await openChat(page, 'a')
  await expect(lastAnswer(page)).toContainText('Answer about a.')

  await newChat(page)
  await ask(page, calls, 'b')
  await newChat(page)
  asked.yes = true
  await remove()
  await expect(
    page.locator('[data-provider="google"]').getByRole('button', { name: 'Connect' }),
  ).toBeVisible()
  expect(asked.messages[1]).toContain(STOPS)
  // Stopped, and saved as it was: nothing of it is left waiting.
  const stored = async () =>
    (await savedChats(page)).find((c) => tagOf(c.title) === 'b')?.messages.at(-1)
  await expect.poll(async () => (await stored())?.pending).toBeFalsy()
  expect((await stored())?.role).toBe('assistant')
  expect(made(calls, 'synthesizer', 'b')).toBe(0)
  held.b!.open()
})

test('removing an MCP server asks about the answers too', async ({ page }) => {
  const mcp = await startLocalMcpServer({ cors: '*' })
  try {
    const held: Gates = { a: gate() }
    const { calls } = await mockGemini(page, script(held))
    await open(page)
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('tab', { name: 'MCP servers' }).click()
    await page.getByRole('button', { name: 'Add a server' }).click()
    const form = page.getByTestId('mcp-form')
    await form.getByLabel('Address').fill(mcp.url)
    await form.getByLabel('Name (optional)').fill('docs')
    await form.getByRole('button', { name: 'Connect' }).click()
    const server = page.locator('[data-mcp="docs"]')
    await expect(server.locator('[data-tool="docs__echo"]')).toHaveCount(1)
    await page.getByRole('button', { name: 'Back to the chat' }).click()
    await ask(page, calls, 'a')
    await newChat(page)
    const asked = dialogs(page)
    const remove = async () => {
      await page.getByRole('button', { name: 'Settings' }).click()
      await page.getByRole('tab', { name: 'MCP servers' }).click()
      await server.getByRole('button', { name: 'Remove', exact: true }).click()
    }
    await remove()
    await expect.poll(() => asked.messages.length).toBe(1)
    expect(asked.messages[0]).toContain('Remove docs from this device')
    expect(asked.messages[0]).toContain(STOPS)
    await expect(server).toHaveCount(1)
    asked.yes = true
    await page.getByRole('button', { name: 'Back to the chat' }).click()
    await remove()
    await expect(server).toHaveCount(0)
    // The answer was stopped first.
    held.a!.open()
    await page.getByRole('button', { name: 'Back to the chat' }).click()
    await expect(mark(page, 'a')).not.toHaveAttribute('data-activity', 'working')
    expect(made(calls, 'synthesizer', 'a')).toBe(0)
  } finally {
    await mcp.close()
  }
})

test('signing out of an MCP server asks about the answers too', async ({ page }) => {
  const mcp = await startLocalMcp({ cors: '*', requireAuth: true })
  try {
    // The test authorization server has no consent page: the test answers "yes".
    await page.route(`${mcp.issuer}/authorize*`, async (route) => {
      const asked = new URL(route.request().url())
      const back = new URL(asked.searchParams.get('redirect_uri')!)
      back.searchParams.set('code', 'the-code')
      back.searchParams.set('state', asked.searchParams.get('state') ?? '')
      await route.fulfill({ status: 302, headers: { location: back.href } })
    })
    const held: Gates = { a: gate() }
    const { calls } = await mockGemini(page, script(held))
    await open(page)
    const openServers = async () => {
      await page.getByRole('button', { name: 'Settings' }).click()
      await page.getByRole('tab', { name: 'MCP servers' }).click()
    }
    await openServers()
    await page.getByRole('button', { name: 'Add a server' }).click()
    const form = page.getByTestId('mcp-form')
    await form.getByLabel('Address').fill(mcp.url)
    await form.getByLabel('Name (optional)').fill('guarded')
    await form.getByRole('radio', { name: 'Sign in (OAuth)' }).check()
    await form.getByRole('button', { name: 'Connect' }).click()
    const server = page.locator('[data-mcp="guarded"]')
    await server.getByRole('button', { name: 'Sign in' }).click()
    await expect(server.getByRole('status')).toHaveText('Connected')
    await page.getByRole('button', { name: 'Back to the chat' }).click()
    await ask(page, calls, 'a')
    await newChat(page)
    const asked = dialogs(page)
    const signOut = async () => {
      await openServers()
      await server.getByRole('button', { name: 'Sign out' }).click()
    }
    await signOut()
    await expect.poll(() => asked.messages.length).toBe(1)
    expect(asked.messages[0]).toContain(STOPS)
    await expect(server.getByRole('status')).toHaveText('Connected')
    asked.yes = true
    await page.getByRole('button', { name: 'Back to the chat' }).click()
    await signOut()
    await expect(server.getByRole('status')).toHaveText('Sign-in needed')
    expect(asked.messages[1]).toContain(STOPS)
    held.a!.open()
    await page.getByRole('button', { name: 'Back to the chat' }).click()
    await expect(mark(page, 'a')).not.toHaveAttribute('data-activity', 'working')
    expect(made(calls, 'synthesizer', 'a')).toBe(0)
  } finally {
    await mcp.close()
  }
})

test('a restore asks before it stops the answers, and writes nothing when refused', async ({
  page,
}) => {
  const held: Gates = { a: gate() }
  const { calls } = await mockGemini(page, script(held))
  await open(page)
  await send(page, '[z] go')
  await expect(lastAnswer(page)).toContainText('Answer about z.')
  const openData = async () => {
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('tab', { name: 'App and data' }).click()
  }
  await openData()
  await page.getByRole('button', { name: 'Back up', exact: true }).click()
  const backup = page.getByTestId('backup-dialog')
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    backup.getByRole('button', { name: 'Download the backup' }).click(),
  ])
  const buffer = readFileSync((await download.path())!)
  await backup.getByRole('button', { name: 'Close' }).last().click()
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  await newChat(page)
  await ask(page, calls, 'a')
  await newChat(page)
  const asked = dialogs(page)
  await openData()
  await page.getByRole('button', { name: 'Restore from a backup' }).click()
  const dialog = page.getByTestId('restore-dialog')
  await dialog
    .getByTestId('restore-file')
    .setInputFiles({ name: 'agent-backup.zip', mimeType: 'application/zip', buffer })
  const restore = dialog.getByRole('button', { name: 'Restore', exact: true })
  const restored = dialog.getByText('Restored. Restart the app to see everything.')
  await restore.click()
  await expect.poll(() => asked.messages.length).toBe(1)
  expect(asked.messages[0]).toContain(STOPS)
  await expect(restore).toBeEnabled()
  await expect(restored).toHaveCount(0)
  asked.yes = true
  await restore.click()
  await expect(restored).toBeVisible()
  expect(asked.messages[1]).toContain(STOPS)
  // Stopped, and saved as it was: nothing of it is left waiting.
  await expect
    .poll(async () => {
      const chat = (await savedChats(page)).find((c) => tagOf(c.title) === 'a')
      return chat?.messages.at(-1)?.pending ?? false
    })
    .toBeFalsy()
  held.a!.open()
  expect(made(calls, 'synthesizer', 'a')).toBe(0)
})

test('a message typed in a chat not shown is still there after another screen', async ({
  page,
}) => {
  await mockGemini(page, script())
  await open(page)
  await send(page, '[a] go')
  await expect(lastAnswer(page)).toContainText('Answer about a.')
  await box(page).fill('Half a thought')
  await newChat(page)
  await expect(box(page)).toHaveValue('')
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  await openChat(page, 'a')
  await expect(box(page)).toHaveValue('Half a thought')
})

test('delete everything says it stops the answers, and leaves nothing', async ({ page }) => {
  const held: Gates = { a: gate() }
  const { calls } = await mockGemini(page, script(held))
  await open(page)
  await ask(page, calls, 'a')
  await newChat(page)
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'App and data' }).click()
  await page.getByRole('button', { name: 'Delete everything on this device' }).click()
  const dialog = page.getByTestId('delete-dialog')
  await expect(dialog).toContainText(STOPS)
  await dialog.getByRole('button', { name: 'Delete everything', exact: true }).click()
  await expect(page.getByRole('button', { name: /^Google AI/ })).toBeVisible()
  held.a!.open()
  await page.waitForTimeout(1_000)
  expect(await savedChats(page)).toEqual([])
  // Nor what the stopped answers would have put into the agent's memory, the notes or the files.
  for (const name of ['agent-app', 'agent-app-memory', 'agent-app-files'])
    expect(await databaseState(page, name), name).not.toBe('kept')
})

test('two chats writing one file: each asks in its own chat, both parts are kept', async ({
  page,
}) => {
  const { calls } = await mockGemini(
    page,
    script({}, {}, (tag) => ({
      name: 'fs_write',
      args: { path: 'shared.md', content: `from ${tag}\n`, append: true },
    })),
  )
  await open(page)
  const cards = page.locator('.awr-approval')
  const allow = () => cards.getByRole('button', { name: 'Allow once' }).click()
  await send(page, '[a] go')
  await expect(cards).toContainText('from a')
  await newChat(page)
  // The other chat's request waits there, and is marked so.
  await expect(mark(page, 'a')).toHaveAttribute('data-activity', 'waiting')
  await expect(cards).toHaveCount(0)
  await send(page, '[b] go')
  await expect(cards).toContainText('from b')
  await expect(cards).toHaveCount(1)
  await allow()
  await expect(lastAnswer(page)).toContainText('Answer about b.')
  expect(made(calls, 'executor', 'a')).toBe(1)
  await openChat(page, 'a')
  await allow()
  await expect(lastAnswer(page)).toContainText('Answer about a.')
  const file = (await savedFiles(page)).find((f) => f.path.endsWith('shared.md'))
  expect((file as { content?: string }).content).toBe('from b\nfrom a\n')
})

test('showing a chat that is being answered leaves the mode the person picked', async ({
  page,
}) => {
  const held: Gates = { a: gate() }
  const { calls } = await mockGemini(page, script(held))
  await open(page)
  await ask(page, calls, 'a')
  await newChat(page)
  await page.locator('.awr-mode').first().click()
  await page.getByRole('menuitemradio', { name: /^Auto Never ask/ }).click()
  const stored = async () => (await savedSettings(page)).approvalMode
  await expect.poll(stored).toBe('autopilot')
  // The chat left keeps its own mode; showing it is no choice of the person's.
  await openChat(page, 'a')
  await expect(page.locator('.awr-mode--ask-writes').first()).toBeVisible()
  await page.waitForTimeout(1_000)
  expect(await stored()).toBe('autopilot')
  await newChat(page)
  await expect(page.locator('.awr-mode--autopilot').first()).toBeVisible()
  held.a!.open()
})

test('words typed in a chat not shown are asked about before the page goes, and go with their chat', async ({
  page,
}) => {
  await mockGemini(page, script())
  await open(page)
  await send(page, '[a] go')
  await expect(lastAnswer(page)).toContainText('Answer about a.')
  await box(page).fill('Half a thought')
  await newChat(page)
  await expect.poll(() => asksBeforeLeaving(page)).toBe(true)
  // The chat is deleted: what was typed in it goes too.
  await page.getByRole('button', { name: 'Delete the chat: [a] go' }).click()
  await expect(row(page, 'a')).toHaveCount(0)
  await expect.poll(() => asksBeforeLeaving(page)).toBe(false)
})

/** Another tab of the app backs up and restores, up to its "Restart the app". */
const restoreElsewhere = async (context: BrowserContext) => {
  const other = await context.newPage()
  await mockGemini(other, script())
  await other.goto('./')
  await expect(box(other)).toBeVisible()
  await other.getByRole('button', { name: 'Settings' }).click()
  await other.getByRole('tab', { name: 'App and data' }).click()
  await other.getByRole('button', { name: 'Back up', exact: true }).click()
  const backup = other.getByTestId('backup-dialog')
  const [download] = await Promise.all([
    other.waitForEvent('download'),
    backup.getByRole('button', { name: 'Download the backup' }).click(),
  ])
  const buffer = readFileSync((await download.path())!)
  await backup.getByRole('button', { name: 'Close' }).last().click()
  await other.getByRole('button', { name: 'Restore from a backup' }).click()
  const dialog = other.getByTestId('restore-dialog')
  await dialog
    .getByTestId('restore-file')
    .setInputFiles({ name: 'agent-backup.zip', mimeType: 'application/zip', buffer })
  await dialog.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(dialog.getByText('Restored. Restart the app to see everything.')).toBeVisible()
}

test('a restore in another tab asks before it takes the words typed in a chat not shown', async ({
  page,
  context,
}) => {
  await mockGemini(page, script())
  await open(page)
  await send(page, '[a] go')
  await expect(lastAnswer(page)).toContainText('Answer about a.')
  await box(page).fill('Half a thought')
  await newChat(page)
  const asked = dialogs(page)
  await restoreElsewhere(context)
  // The browser asks before this tab starts again; refused, the words are still there.
  await expect.poll(() => asked.messages.length).toBeGreaterThan(0)
  await openChat(page, 'a')
  await expect(box(page)).toHaveValue('Half a thought')
})

test('a restore in another tab leaves a screen over a chat answered unseen to that chat', async ({
  page,
  context,
}) => {
  await page.addInitScript({ content: refusalsScript })
  const held: Gates = { a: gate() }
  const { calls } = await mockGemini(page, script(held))
  await open(page)
  await ask(page, calls, 'a')
  await newChat(page)
  await page.getByRole('button', { name: 'Settings' }).click()
  const title = page.locator('.screenhead__title')
  await expect(title).toHaveText('Settings')
  // What is written from now on is refused: the chat kept under the screen cannot be saved yet.
  await page.evaluate(() => Object.assign(window, { refusePut: true }))
  await restoreElsewhere(context)
  await page.waitForTimeout(2_000)
  // It is that chat's to save, to say so and to start again: the screen is not closed for it.
  await expect(title).toHaveText('Settings')
  held.a!.open()
})

test('the last key removed in another tab stops and saves the answers here', async ({
  page,
  context,
}) => {
  const held: Gates = { a: gate() }
  const { calls } = await mockGemini(page, script(held))
  await open(page)
  await ask(page, calls, 'a')
  await newChat(page)

  const other = await context.newPage()
  await mockGemini(other, script())
  await other.goto('./')
  await expect(box(other)).toBeVisible()
  dialogs(other).yes = true
  await other.getByRole('button', { name: 'Settings' }).click()
  await other
    .locator('[data-provider="google"]')
    .getByRole('button', { name: 'Remove the key' })
    .click()

  // This tab's chat screen goes with the key; the answer was ended and written first.
  await expect(box(page)).toHaveCount(0)
  const stored = async () =>
    (await savedChats(page)).find((c) => tagOf(c.title) === 'a')?.messages.at(-1)
  await expect.poll(async () => (await stored())?.role).toBe('assistant')
  expect((await stored())?.pending).toBeFalsy()
  held.a!.open()
})

test('a server’s question is asked in its own chat, which is marked as waiting', async ({
  page,
}) => {
  const mcp = await startLocalMcpServer({ cors: '*', elicitationTools: true, protocol: 'dual' })
  try {
    await mockGemini(
      page,
      script({}, {}, () => ({ name: 'asks__elicit_form', args: {} })),
    )
    await open(page)
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('tab', { name: 'MCP servers' }).click()
    await page.getByRole('button', { name: 'Add a server' }).click()
    const form = page.getByTestId('mcp-form')
    await form.getByLabel('Address').fill(mcp.url)
    await form.getByLabel('Name (optional)').fill('asks')
    await form.getByRole('button', { name: 'Connect' }).click()
    await expect(page.locator('[data-mcp="asks"]').getByRole('status')).toHaveText('Connected')
    await page.getByRole('button', { name: 'Back to the chat' }).click()

    await send(page, '[a] go')
    await page.locator('.awr-approval').getByRole('button', { name: 'Allow once' }).click()
    const card = page.locator('.awr-elicit')
    await expect(card).toBeVisible({ timeout: 30_000 })
    await newChat(page)
    await expect(mark(page, 'a')).toHaveAttribute('data-activity', 'waiting')
    await expect(card).toHaveCount(0)
    await openChat(page, 'a')
    await expect(card).toBeVisible()
  } finally {
    await mcp.close()
  }
})

test('switching an MCP server off asks about the answers too', async ({ page }) => {
  const mcp = await startLocalMcpServer({ cors: '*' })
  try {
    const held: Gates = { a: gate() }
    const { calls } = await mockGemini(page, script(held))
    await open(page)
    const openServers = async () => {
      await page.getByRole('button', { name: 'Settings' }).click()
      await page.getByRole('tab', { name: 'MCP servers' }).click()
    }
    await openServers()
    await page.getByRole('button', { name: 'Add a server' }).click()
    const form = page.getByTestId('mcp-form')
    await form.getByLabel('Address').fill(mcp.url)
    await form.getByLabel('Name (optional)').fill('docs')
    await form.getByRole('button', { name: 'Connect' }).click()
    const server = page.locator('[data-mcp="docs"]')
    await expect(server.getByRole('status')).toHaveText('Connected')
    await page.getByRole('button', { name: 'Back to the chat' }).click()
    await ask(page, calls, 'a')
    await newChat(page)
    const asked = dialogs(page)
    await openServers()
    const use = server.getByRole('switch', { name: 'Use the server docs' })
    await use.click()
    await expect.poll(() => asked.messages.length).toBe(1)
    expect(asked.messages[0]).toContain(STOPS)
    await expect(use).toBeChecked()
    asked.yes = true
    await use.click()
    await expect(use).not.toBeChecked()
    await page.getByRole('button', { name: 'Back to the chat' }).click()
    await expect(mark(page, 'a')).not.toHaveAttribute('data-activity', 'working')
    expect(made(calls, 'synthesizer', 'a')).toBe(0)
    held.a!.open()
  } finally {
    await mcp.close()
  }
})

test('the line under an answer is its own chat’s, though two chats count messages alike', async ({
  page,
}) => {
  const held: Gates = { a: gate() }
  const again = gate()
  const reply = script(held)
  const { calls } = await mockGemini(page, (c: GeminiCall) =>
    c.stage === 'executor' && c.functionResponses.length > 0 && c.user.includes('once more')
      ? { text: 'Done.', waitFor: again.wait }
      : reply(c),
  )
  await open(page)
  const line = page.getByTestId('run-window')
  // A is answered while B is asked: B's messages are numbered from what A had by then, and so
  // are A's next ones.
  await ask(page, calls, 'a')
  await newChat(page)
  await send(page, '[b] go')
  await expect(line).toHaveCount(1)
  await openChat(page, 'a')
  held.a!.open()
  await expect(line).toHaveCount(1)
  await send(page, '[a] once more')
  await expect(page.locator('.awr-msg.is-pending')).toContainText('fs_list')
  // A's first answer has its line; the one being written has none, B's least of all.
  await expect(line).toHaveCount(1)
  again.open()
  await expect(line).toHaveCount(2)
})

// Pictures for the owner, written where `LANES_RENDERS` names; skipped without it.
const RENDERS = process.env.LANES_RENDERS
for (const size of [
  { name: 'desktop', width: 1280, height: 720 },
  { name: 'phone', width: 390, height: 844 },
])
  for (const scheme of ['light', 'dark'] as const)
    test(`renders at ${size.name}, ${scheme}`, async ({ page }) => {
      test.skip(!RENDERS, 'LANES_RENDERS names no folder')
      await page.setViewportSize(size)
      await page.emulateMedia({ colorScheme: scheme })
      const held: Gates = { b: gate(), c: gate() }
      const { calls } = await mockGemini(
        page,
        script(held, {}, (tag) =>
          tag === 'a'
            ? { name: 'fs_write', args: { path: 'shared.md', content: 'from a\n' } }
            : { name: 'fs_list', args: {} },
        ),
      )
      const shot = (name: string) =>
        page.screenshot({ path: `${RENDERS}/${size.name}-${scheme}-${name}.png` })
      const fresh = async () => {
        const button = page.getByRole('button', { name: 'New chat' }).locator('visible=true')
        if ((await button.count()) === 0)
          await page.getByRole('button', { name: 'Show chats' }).click()
        await button.first().click()
        await expect(page.locator('.awr-msg')).toHaveCount(0)
      }
      await open(page)
      // The app's own look is dark whatever the system asks: the light one is chosen.
      if (scheme === 'light') {
        await page.getByRole('button', { name: 'Settings' }).click()
        await page.getByRole('tab', { name: 'App and data' }).click()
        await page.getByRole('radio', { name: 'Paper' }).check()
        await page.getByRole('button', { name: 'Back to the chat' }).click()
      }
      await send(page, '[a] go')
      await expect(page.locator('.awr-approval')).toContainText('from a')
      await fresh()
      await ask(page, calls, 'b')
      await fresh()
      await ask(page, calls, 'c')
      await fresh()
      await send(page, '[d] go')
      await expect(page.getByText(/^3 chats are answering\./)).toBeVisible()
      await shot('refused')
      const list = page.getByRole('button', { name: 'Show chats' })
      if (!(await row(page, 'a').isVisible())) await list.click()
      await expect(mark(page, 'a')).toHaveAttribute('data-activity', 'waiting')
      await shot('list')
      held.b!.open()
      await expect(mark(page, 'b')).toHaveAttribute('data-activity', 'unseen')
      await shot('list-new-answer')
      // On a narrow screen the list of chats lies over the rest of the page.
      if (size.name === 'phone') await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Settings' }).locator('visible=true').first().click()
      await page.getByRole('tab', { name: 'App and data' }).click()
      await page.getByRole('button', { name: 'Delete everything on this device' }).click()
      await expect(page.getByTestId('delete-dialog')).toContainText(STOPS)
      await shot('delete')
      held.c!.open()
    })
