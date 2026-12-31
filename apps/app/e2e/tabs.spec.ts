import type { BrowserContext, Page } from '@playwright/test'
import { findAtRest, findInReact } from './at-rest.ts'
import {
  DEEPSEEK_API,
  connectGoogle,
  fixture,
  mockChatApi,
  mockGemini,
  plan,
  sidewaysScroll,
  type GeminiCall,
  type GeminiReply,
} from './providers.ts'
import { startLocalMcpServer, type LocalMcpServer } from './servers.ts'
import {
  countDecrypts,
  cspOf,
  deaf,
  decryptsOf,
  freezable,
  freeze,
  heldIn,
  hold,
  holdStreams,
  missStorageEvents,
  openTab,
  releaseStream,
  tapChannels,
  wake,
  wakeOwnWork,
  wireOf,
  writesOf,
} from './tabs.ts'
import { expect, test } from './test.ts'
import { filePaths } from './listed.ts'
import {
  countSettingsWrites,
  deafDatabasesScript,
  missSettingsNotices,
  refusalsScript,
  savedChats,
  savedSettings,
  storeLeftovers,
  writeSettingsElsewhere,
} from './saved.ts'

/**
 * Several tabs of the app - an installed window and a browser tab of the site are the common
 * pair: two pages of ONE browser context (one origin: one IndexedDB, one localStorage) with the
 * real BroadcastChannel and the real Web Locks. Tab A is the test's `page`; B (and C) are opened
 * beside it. Nothing is reloaded unless a step says so. Only the providers' HTTP answers are
 * scripted (`e2e/providers.ts`), per page.
 */

const KEY = 'AIza-test-key'
const DEEPSEEK_KEY = 'sk-deepseek-tabs-key-0001'
const HEADER = 'hdr-tabs-secret-0001'

const servers: LocalMcpServer[] = []
const tabs: Page[] = []
test.afterEach(async () => {
  for (const s of servers.splice(0)) await s.close().catch(() => {})
  for (const tab of tabs.splice(0)) {
    expect(await cspOf(tab).catch(() => []), 'CSP violations of another tab').toEqual([])
  }
})

const tab = async (context: BrowserContext) => {
  const t = await openTab(context)
  tabs.push(t)
  return t
}

const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const send = async (page: Page, text: string) => {
  await box(page).fill(text)
  await page.getByRole('button', { name: 'Send', exact: true }).click()
}
const answers = (page: Page) => page.locator('.awr-msg--assistant .awr-msg__bubble')
const users = (page: Page) => page.locator('.awr-msg--user .awr-msg__bubble')
const history = (page: Page) => page.locator('.awr-history__title')
const note = (page: Page) => page.locator('.awr-tabnote')
const stopButton = (page: Page) => page.locator('.awr-sendbtn--stop')
const openSettings = async (page: Page, name: string) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name }).click()
}
const backToChat = (page: Page) => page.getByRole('button', { name: 'Back to the chat' }).click()

/** The last of `goals` the call was given (each later goal of a chat comes after the earlier ones). */
const latest = (c: GeminiCall, goals: string[]) =>
  goals.filter((g) => c.user.includes(g)).at(-1) ?? '?'

/** Plan one step, do it, answer with the goal it was asked: "Answer: <goal>". */
const plainly =
  (goals: string[]) =>
  (c: GeminiCall): GeminiReply =>
    c.stage === 'planner'
      ? plan('Answer it')
      : c.stage === 'executor'
        ? { text: 'ok' }
        : c.stage === 'replanner'
          ? { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
          : { text: `Answer: ${latest(c, goals)}` }

/** Tab A: a key connected, the chat open. */
const startA = async (page: Page) => {
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(box(page)).toBeVisible()
}

/** Another tab on the same device: the key is there already, the latest chat opens. */
const openB = async (b: Page) => {
  await b.goto('./')
  await expect(box(b)).toBeVisible()
}

// ── 1. chats ─────────────────────────────────────────────────────────────────────────────────

test('chats: one started or deleted in a tab is in the other tab’s list without a reload, and two tabs keep each other’s messages', async ({
  page: a,
  context,
}) => {
  const goals = ['first chat', 'second chat', 'from B', 'from A again']
  await mockGemini(a, plainly(goals))
  await startA(a)
  await send(a, 'first chat')
  await expect(answers(a).last()).toHaveText('Answer: first chat')

  const b = await tab(context)
  await mockGemini(b, plainly(goals))
  await openB(b)
  await expect(users(b)).toHaveText(['first chat'])
  await expect(history(b)).toHaveText(['first chat'])

  // A new chat in A: B's list has it, B stays where it is.
  await a.getByRole('button', { name: 'New chat' }).click()
  await send(a, 'second chat')
  await expect(answers(a).last()).toHaveText('Answer: second chat')
  await expect(history(b)).toHaveText(['second chat', 'first chat'])
  await expect(users(b)).toHaveText(['first chat'])

  // B goes on with the first chat; A opens it and goes on too. Each tab's turn is kept: B (idle,
  // on that chat) reads what A saved, and the record holds all three turns in order.
  await send(b, 'from B')
  await expect(answers(b).last()).toHaveText('Answer: from B')
  await a.locator('.awr-history__open', { hasText: 'first chat' }).click()
  await expect(users(a)).toHaveText(['first chat', 'from B'])
  await send(a, 'from A again')
  await expect(answers(a).last()).toHaveText('Answer: from A again')
  const turns = ['first chat', 'from B', 'from A again']
  await expect(users(b)).toHaveText(turns)
  await expect(answers(b)).toHaveText(turns.map((t) => `Answer: ${t}`))
  for (const t of [a, b]) {
    await t.reload()
    await expect(users(t)).toHaveText(turns)
  }

  // Deleted in A: gone from B's list.
  await a.getByRole('button', { name: 'Delete the chat: second chat' }).click()
  await expect(history(a)).toHaveText(['first chat'])
  await expect(history(b)).toHaveText(['first chat'])
})

// ── 2. a run in another tab ──────────────────────────────────────────────────────────────────

test('a run in another tab: B follows it live (the note, the answer as it is written), writes to it and stops it', async ({
  page: a,
  context,
}) => {
  const step = hold()
  const script = (c: GeminiCall): GeminiReply => {
    if (!c.user.includes('slow job')) return plainly(['hello'])(c)
    if (c.stage === 'planner') return plan('Do the slow job')
    if (c.stage === 'executor') return { text: 'Step done.', waitFor: step.opened }
    if (c.stage === 'replanner')
      return { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
    return { text: 'Metric it is,⏸ and here is the rest.' }
  }
  await holdStreams(a)
  const { calls } = await mockGemini(a, script)
  await startA(a)
  await send(a, 'hello')
  await expect(answers(a).last()).toHaveText('Answer: hello')

  const b = await tab(context)
  await mockGemini(b, script)
  await openB(b)
  await expect(answers(b).last()).toHaveText('Answer: hello')

  await send(a, 'slow job')
  await expect(note(b)).toHaveText(
    'The assistant is working on this chat in another tab: follow it here, write to it or stop it.',
  )
  await expect(users(b).last()).toHaveText('slow job')
  await expect(stopButton(b)).toBeVisible()

  // Written in B, it goes to A's run: queued there, marked.
  await box(b).fill('use metric units')
  await b.getByRole('button', { name: 'Send to the assistant' }).click()
  await expect(box(b)).toHaveValue('')
  const queued = a.locator('.awr-queued__item')
  await expect(queued).toContainText('use metric units')
  await expect(queued).toContainText('from another tab')

  // The step ends; the message reaches A's model before the answer, and the answer streams - B
  // shows it while it is written.
  step.open()
  await expect
    .poll(() => calls.some((c) => c.stage === 'synthesizer' && c.user.includes('use metric units')))
    .toBe(true)
  await expect(answers(b).last()).toContainText('Metric it is,')
  await expect(answers(b).last()).not.toContainText('the rest')
  await expect(note(b)).toBeVisible()

  // Stop in B stops A's run.
  await stopButton(b).click()
  await expect(stopButton(a)).toHaveCount(0)
  await expect(stopButton(b)).toHaveCount(0)
  await expect(note(b)).toHaveCount(0)
  await releaseStream(a)
  await expect(answers(a).last()).not.toContainText('the rest')
  await expect(answers(b).last()).not.toContainText('the rest')
})

// The owner's case (an iPhone, 2026-11-29): one chat in two tabs, a run going in A, A in the
// background - frozen by the browser - and a message written in B. It used to come back as "Not
// delivered" after 3 s; Send now then ran it in B as well as in A, which took it when it woke: one
// message, two answers. Now B shows it waiting for A, and A's run takes it once. At phone widths,
// rendered when asked (`TABS_RENDERS=<dir>`).
for (const size of [
  { name: 'phone-390', width: 390, height: 844 },
  { name: 'phone-320', width: 320, height: 640 },
]) {
  test(`a message written to a tab the browser froze mid-run waits for it, then one turn handles it once (${size.width} px)`, async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({
      baseURL,
      viewport: { width: size.width, height: size.height },
      deviceScaleFactor: 2,
      colorScheme: 'dark',
      serviceWorkers: 'block',
      locale: 'en-US',
    })
    try {
      await freezable(context)
      const step = hold()
      const script = (c: GeminiCall): GeminiReply => {
        if (!c.user.includes('slow job')) return plainly(['hello'])(c)
        if (c.stage === 'planner') return plan('Do the slow job')
        if (c.stage === 'executor') return { text: 'Step done.', waitFor: step.opened }
        if (c.stage === 'replanner')
          return { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
        return { text: 'The picture is ready.' }
      }
      const a = await tab(context)
      const { calls: callsA } = await mockGemini(a, script)
      await startA(a)
      await send(a, 'hello')
      await expect(answers(a).last()).toHaveText('Answer: hello')
      const b = await tab(context)
      const { calls: callsB } = await mockGemini(b, script)
      await openB(b)
      await expect(answers(b).last()).toHaveText('Answer: hello')

      await send(a, 'slow job')
      await expect(note(b)).toContainText('working on this chat in another tab')
      await expect(users(b).last()).toHaveText('slow job')
      await expect
        .poll(
          () => callsA.filter((c) => c.stage === 'executor' && c.user.includes('slow job')).length,
        )
        .toBe(1)

      // A goes to the background and is frozen (`freeze`: what reaches it waits).
      await freeze(a)

      await box(b).fill('Can you?')
      await b.getByRole('button', { name: 'Send to the assistant' }).click()
      await expect(box(b)).toHaveValue('')
      const queued = b.locator('.awr-queued__item')
      await expect(queued).toHaveCount(1)
      await expect(queued).toContainText('waiting for the other tab to pick it up')
      await expect.poll(() => heldIn(a)).toBeGreaterThan(0)
      // Past the 3 s after which B used to say "Not delivered": still waiting for A.
      await b.waitForTimeout(3_500)
      await expect(queued).toContainText('waiting for the other tab to pick it up')
      await expect(b.locator('.awr-queued__item--undelivered')).toHaveCount(0)
      await expect(b.getByRole('button', { name: 'Send now' })).toHaveCount(0)
      await expect(note(b)).toContainText('working on this chat in another tab')
      expect(await sidewaysScroll(b), `waiting at ${size.width}`).toBe(0)
      const item = await queued.boundingBox()
      expect(item && item.x + item.width).toBeLessThanOrEqual(size.width)
      if (RENDERS) await b.screenshot({ path: `${RENDERS}/remote-send-waiting-${size.name}.png` })

      expect(await a.locator('.awr-queued__item').count(), 'nothing reached A while frozen').toBe(0)
      expect(await wake(a)).toBeGreaterThan(0)

      // A took it: B's entry is A's run's own now - one, marked.
      await expect(queued).toHaveCount(1)
      await expect(queued).toContainText('from another tab')
      await expect(queued).toContainText('waiting for the assistant’s next step')
      if (RENDERS) await b.screenshot({ path: `${RENDERS}/remote-send-taken-${size.name}.png` })
      step.open()
      await expect(answers(a).last()).toHaveText('The picture is ready.')
      await expect(answers(b).last()).toHaveText('The picture is ready.')
      // One turn handled it: A's, which planned twice in all (hello, slow job) and gave it to the
      // model before the answer; B never ran it.
      expect(callsA.filter((c) => c.stage === 'planner')).toHaveLength(2)
      expect(callsA.some((c) => c.stage === 'synthesizer' && c.user.includes('Can you?'))).toBe(
        true,
      )
      expect(callsB.filter((c) => c.user.includes('Can you?'))).toEqual([])
      for (const page of [a, b]) {
        await expect(users(page)).toHaveText(['hello', 'slow job'])
        await expect(answers(page)).toHaveText(['Answer: hello', 'The picture is ready.'])
        await expect(page.locator('.awr-queued__item')).toHaveCount(0)
      }
      await expect(note(b)).toHaveCount(0)
      // The saved chat: one message, one turn.
      await b.reload()
      await expect(users(b)).toHaveText(['hello', 'slow job'])
      await expect(answers(b)).toHaveText(['Answer: hello', 'The picture is ready.'])
      expect(callsB.filter((c) => c.user.includes('Can you?'))).toEqual([])
    } finally {
      await context.close()
    }
  })
}

/** The saved chat's messages as stored (the one chat of the test), role and text. */
const savedTurns = async (page: Page) =>
  ((await savedChats(page))[0]?.messages ?? []).map((m) => `${m.role}: ${m.content}`)

// The owner's second case (the same iPhone): one chat in two tabs. A runs a turn and is frozen
// once that run is over - it has given the session back (the core's `track.end`, before `run()`
// resolves), but nothing of the answer is written. (The save starts as the answer shows; a frozen
// page writes nothing, so the test refuses A's writes until it wakes.) B followed that turn (B
// never saves it),
// then the person writes in B: B's turn takes the free session, the agent's memory has A's turn,
// and B saves the chat - without A's turn, which is not saved yet. A wakes and saves late. Its turn
// used to land AFTER B's (the reloaded chat out of order) when A's save went first on waking; when
// A first heard B's run end, A did not save its turn at all, and then showed B's record without it.
for (const waking of [
  { name: 'its save first', wakeA: wakeOwnWork },
  { name: 'what B posted first', wakeA: wake },
]) {
  test(`a turn the frozen tab saves late keeps its place before the turn written in the other tab after it - the reloaded chat in order (on waking, ${waking.name})`, async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({ baseURL, serviceWorkers: 'block', locale: 'en-US' })
    try {
      await freezable(context)
      const step = hold()
      const goals = ['hello', 'first job', 'second job']
      const script = (c: GeminiCall): GeminiReply => {
        if (latest(c, goals) !== 'first job') return plainly(goals)(c)
        if (c.stage === 'planner') return plan('Do the first job')
        if (c.stage === 'executor') return { text: 'Step done.', waitFor: step.opened }
        if (c.stage === 'replanner')
          return { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
        return { text: 'First job done.' }
      }
      const a = await tab(context)
      await a.addInitScript({ content: refusalsScript })
      const writes = (refused: boolean) =>
        a.evaluate((v) => Object.assign(window, { refusePut: v }), refused)
      const { calls: callsA } = await mockGemini(a, script)
      await startA(a)
      await send(a, 'hello')
      await expect(answers(a).last()).toHaveText('Answer: hello')
      const b = await tab(context)
      await tapChannels(b)
      const { calls: callsB } = await mockGemini(b, script)
      await openB(b)
      await expect(answers(b).last()).toHaveText('Answer: hello')

      // A runs the first job; B follows it.
      await send(a, 'first job')
      await expect(note(b)).toContainText('working on this chat in another tab')
      await expect(users(b).last()).toHaveText('first job')
      await expect
        .poll(() => callsA.filter((c) => c.stage === 'executor' && c.user.includes('first job')))
        .toHaveLength(1)
      // A is frozen; its run goes on to its end and gives the session back - what A does after
      // that (the run resolving, the chat's save) waits for it to wake.
      await freeze(a)
      await writes(true)
      step.open()
      await expect(answers(b).last()).toHaveText('First job done.')
      await expect(note(b)).toHaveCount(0)
      await expect.poll(() => heldIn(a)).toBeGreaterThan(0)
      // A saved its message as it was sent, and nothing since.
      const sent = ['user: first job', 'assistant: ']
      expect(await savedTurns(b)).toEqual(['user: hello', 'assistant: Answer: hello', ...sent])

      // B's turn: the session is free, the agent's memory has A's turn; B saves its own.
      await send(b, 'second job')
      await expect(answers(b).last()).toHaveText('Answer: second job')
      // B's run read the memory once A's had given the session back: A's turn is in its planner prompt.
      const planner = callsB.find((c) => c.stage === 'planner' && c.user.includes('second job'))
      expect(planner?.user).toContain('first job')
      expect(planner?.user).toContain('First job done.')
      await expect
        .poll(() => savedTurns(b))
        .toEqual([
          'user: hello',
          'assistant: Answer: hello',
          // Never B's copy of the turn it only followed: that is A's to save.
          ...sent,
          'user: second job',
          'assistant: Answer: second job',
        ])
      // ...and B goes on showing what it followed.
      await expect(answers(b)).toHaveText([
        'Answer: hello',
        'First job done.',
        'Answer: second job',
      ])

      // A wakes and saves its turn late: in its place, before B's.
      await writes(false)
      expect(await waking.wakeA(a)).toBeGreaterThan(0)
      const inOrder = [
        'user: hello',
        'assistant: Answer: hello',
        'user: first job',
        'assistant: First job done.',
        'user: second job',
        'assistant: Answer: second job',
      ]
      await expect.poll(() => savedTurns(b)).toEqual(inOrder)
      // What B posted meanwhile reaches A too (when it did not already): nothing changes.
      await wake(a)
      await expect(users(a)).toHaveText(['hello', 'first job', 'second job'])
      await expect(users(b)).toHaveText(['hello', 'first job', 'second job'])
      expect(await savedTurns(b)).toEqual(inOrder)
      // B saved its own turn once it was over (a copy saved while it ran is told as a draft), and
      // never its copy of the turn it only followed (the page's wire, read before a reload starts
      // it again).
      const chatSaves = (await wireOf(b)).filter(
        (m) => m.name.endsWith('storage:agent-app-chats') && m.data.includes('"kind":"chats"'),
      )
      expect(chatSaves).toHaveLength(1)
      for (const page of [a, b]) {
        await page.reload()
        await expect(users(page)).toHaveText(['hello', 'first job', 'second job'])
        await expect(answers(page)).toHaveText([
          'Answer: hello',
          'First job done.',
          'Answer: second job',
        ])
      }
      expect(await savedTurns(a)).toEqual(inOrder)
      // Each turn ran once, where it was written.
      expect(callsA.filter((c) => c.stage === 'planner')).toHaveLength(2)
      expect(callsB.filter((c) => c.stage === 'planner')).toHaveLength(1)
    } finally {
      await context.close()
    }
  })
}

test('a run in another tab that waits for consent: answered only where it runs - B says so, without buttons', async ({
  page: a,
  context,
}) => {
  const script = (c: GeminiCall): GeminiReply => {
    if (!c.user.includes('compute it')) return plainly(['hello'])(c)
    if (c.stage === 'planner') return plan('Compute')
    if (c.stage === 'executor')
      return c.functionResponses.length === 0
        ? { call: { name: 'run_js', args: { code: '6 * 7' } } }
        : { text: 'Computed.' }
    if (c.stage === 'replanner')
      return { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
    return { text: 'It is 42.' }
  }
  await mockGemini(a, script)
  await startA(a)
  await send(a, 'hello')
  await expect(answers(a).last()).toHaveText('Answer: hello')
  const b = await tab(context)
  await mockGemini(b, script)
  await openB(b)

  await send(a, 'compute it')
  const card = a.locator('.awr-approval').first()
  await expect(card).toContainText('run_js')
  await expect(note(b)).toContainText('It waits for your answer in the other tab.')
  await expect(b.locator('.awr-approval')).toHaveCount(0)
  await expect(b.getByRole('button', { name: 'Allow once' })).toHaveCount(0)
  await expect(b.getByRole('button', { name: 'Deny' })).toHaveCount(0)

  await card.getByRole('button', { name: 'Allow once' }).click()
  await expect(answers(a).last()).toHaveText('It is 42.')
  await expect(answers(b).last()).toHaveText('It is 42.')
  await expect(note(b)).toHaveCount(0)
})

test('a second run of the same chat waits for the first (the note), then reads its turn', async ({
  page: a,
  context,
}) => {
  const release = hold()
  const script = (c: GeminiCall): GeminiReply => {
    if (c.user.includes('second question'))
      return c.stage === 'planner' ? plan('Answer') : { text: 'Second answer.' }
    if (!c.user.includes('slow job')) return plainly(['hello'])(c)
    if (c.stage === 'planner') return plan('Do the slow job')
    if (c.stage === 'executor') return { text: 'Step done.', waitFor: release.opened }
    if (c.stage === 'replanner')
      return { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
    return { text: 'Slow job done.' }
  }
  await mockGemini(a, script)
  await startA(a)
  await send(a, 'hello')
  await expect(answers(a).last()).toHaveText('Answer: hello')

  // C hears no other tab, so it does not know A is running: it starts a run of its own - what B
  // does when it sends in the moment before it learns of A's run. Only the session's lock is
  // between the two.
  const c = await tab(context)
  await deaf(c)
  const callsC = await mockGemini(c, script)
  await openB(c)
  await expect(answers(c).last()).toHaveText('Answer: hello')

  await send(a, 'slow job')
  await expect(stopButton(a)).toBeVisible()
  await send(c, 'second question')
  await expect(note(c)).toHaveText('Waiting for the other tab to finish this chat…')
  await expect(c.locator('.awr-queued__item').first()).toContainText('second question')
  expect(callsC.calls.filter((x) => x.user.includes('second question'))).toHaveLength(0)

  release.open()
  await expect(answers(a).last()).toHaveText('Slow job done.')
  await expect(answers(c).last()).toHaveText('Second answer.')
  await expect(note(c)).toHaveCount(0)
  // C read the chat's memory only once A was done: A's turn is in C's planner prompt.
  const planner = callsC.calls.find((x) => x.stage === 'planner' && x.user.includes('second'))
  expect(planner?.user).toContain('slow job')
  expect(planner?.user).toContain('Slow job done.')
  await expect(users(c)).toHaveText(['hello', 'slow job', 'second question'])
})

test('the tab that runs the chat closes mid-run: the other tab notices and says so', async ({
  page: a,
  context,
}) => {
  const never = hold()
  const script = (c: GeminiCall): GeminiReply => {
    if (!c.user.includes('slow job')) return plainly(['hello'])(c)
    if (c.stage === 'planner') return plan('Do the slow job')
    return { text: 'Step done.', waitFor: never.opened }
  }
  await mockGemini(a, script)
  await startA(a)
  await send(a, 'hello')
  await expect(answers(a).last()).toHaveText('Answer: hello')
  const b = await tab(context)
  await mockGemini(b, script)
  await openB(b)

  await send(a, 'slow job')
  await expect(note(b)).toContainText('working on this chat in another tab')
  await a.close()
  await expect(note(b)).toHaveText(
    'The tab where the assistant was working on this chat closed before it finished.',
  )
  await expect(stopButton(b)).toHaveCount(0)
  // The button at the end of the message box is back (a conversation's while the box is empty).
  await expect(b.locator('.awr-toolbar > .awr-sendbtn')).toBeVisible()
  never.open()
})

// ── 3. keys and providers ────────────────────────────────────────────────────────────────────

test('a key connected or removed in one tab: the other tab’s providers, roles and menu follow - nothing decrypted, no key on the wire', async ({
  page: a,
  context,
}) => {
  await tapChannels(a)
  const goals = ['hello']
  const geminiA = await mockGemini(a, plainly(goals))
  await mockChatApi(a, DEEPSEEK_API, fixture('deepseek-models.json'))
  await startA(a)

  const b = await tab(context)
  await tapChannels(b)
  await countDecrypts(b)
  const geminiB = await mockGemini(b, plainly(goals))
  const deepseekB = await mockChatApi(b, DEEPSEEK_API, fixture('deepseek-models.json'))
  await openB(b)
  await openSettings(b, 'Providers')
  const row = b.locator('[data-provider="deepseek"]')
  await expect(row.getByRole('button', { name: 'Connect' })).toBeVisible()
  const decrypts = await decryptsOf(b)
  const listings = geminiB.listing.requests

  // DeepSeek connected in A.
  await a.getByRole('button', { name: 'Settings' }).click()
  await a.locator('[data-provider="deepseek"]').getByRole('button', { name: 'Connect' }).click()
  await a.getByLabel('API key').fill(DEEPSEEK_KEY)
  await a.getByRole('button', { name: 'Connect' }).click()
  await expect(a.getByRole('heading', { name: 'Models' })).toBeVisible()

  // B, not reloaded: connected there too. To know it, B read the vault's list of refs and A's
  // listing - it decrypted nothing and asked no provider anything. One of its models has a role
  // (Auto across providers, below): it answers in the chat.
  await expect(row.locator('.badge')).toHaveText('Answers in the chat')
  await expect(row.getByRole('button', { name: 'Remove the key' })).toBeVisible()
  expect(await decryptsOf(b)).toBe(decrypts)
  expect(deepseekB.requests).toEqual([])
  expect(geminiB.listing.requests).toBe(listings)
  // The roles across both providers, and the menu's sections.
  await b.getByRole('tab', { name: 'Models' }).click()
  const roles = b.locator('[data-roles]')
  await expect(roles.getByRole('switch', { name: 'Auto across providers' })).toBeChecked()
  await expect(roles.locator('[data-tier="cheap"] .tier__provider')).toHaveText('DeepSeek')
  await backToChat(b)
  const chip = b.locator('.awr-popwrap--model .awr-tchip--btn')
  // The chip's label (its second line is the thinking level).
  const label = b.locator('.awr-popwrap--model .awr-tchip__label')
  await expect(label).toHaveText('Auto across providers')
  await chip.click()
  await expect(b.getByRole('menu').getByRole('group', { name: 'DeepSeek' })).toBeVisible()
  await b.keyboard.press('Escape')

  // Removed in A: gone from B's menu and providers.
  await a.getByRole('button', { name: 'Start chatting' }).click()
  await a.getByRole('button', { name: 'Settings' }).click()
  a.once('dialog', (d) => void d.accept())
  await a
    .locator('[data-provider="deepseek"]')
    .getByRole('button', { name: 'Remove the key' })
    .click()
  await expect(
    a.locator('[data-provider="deepseek"]').getByRole('button', { name: 'Connect' }),
  ).toBeVisible()
  await expect(label).toHaveText('Google AI · Auto')
  await chip.click()
  await expect(b.getByRole('menu').getByRole('group', { name: 'DeepSeek' })).toHaveCount(0)
  await b.keyboard.press('Escape')

  // What crossed between the tabs: no key of either provider, and a key's notice names nothing.
  const wire = [...(await wireOf(a)), ...(await wireOf(b))]
  expect(wire.length).toBeGreaterThan(0)
  for (const m of wire) {
    expect(m.data).not.toContain(DEEPSEEK_KEY)
    expect(m.data).not.toContain(KEY)
  }
  const notices = wire.map((m) => JSON.parse(m.data) as Record<string, unknown>)
  const keys = notices.filter((n) => n.kind === 'credentials')
  // Google connected at the start, DeepSeek connected, DeepSeek removed.
  expect(keys.map((n) => n.op)).toEqual(['put', 'put', 'delete'])
  for (const n of keys) expect(Object.keys(n).sort()).toEqual(['from', 'kind', 'op', 't', 'v'])
  expect(geminiA.calls.every((c) => c.key === KEY)).toBe(true)
})

// ── 4. settings ──────────────────────────────────────────────────────────────────────────────

test('settings changed in one tab apply in the other, are never written back older, and are checked as any read', async ({
  page: a,
  context,
}) => {
  const goals = ['hello', 'still fine?']
  await mockGemini(a, plainly(goals))
  await startA(a)
  const b = await tab(context)
  await countSettingsWrites(b)
  await mockGemini(b, plainly(goals))
  await openB(b)
  // C misses the browser's storage events: it keeps the settings it read at load.
  const c = await tab(context)
  await missStorageEvents(c)
  await missSettingsNotices(c)
  await mockGemini(c, plainly(goals))
  await openB(c)

  const mode = (page: Page) => page.locator('.awr-mode')
  const pickMode = async (page: Page, name: RegExp) => {
    await mode(page).click()
    await page.getByRole('menuitemradio', { name }).click()
  }
  const stored = () => savedSettings(a)

  // The consent mode, picked in A: B takes it, and does not write its own back - B writes no
  // settings at all for a change it only follows.
  await pickMode(a, /^Read only/)
  await expect(mode(b)).toHaveClass(/awr-mode--read-only/)
  expect(await writesOf(b)).toBe(0)
  await expect(mode(a)).toHaveClass(/awr-mode--read-only/)
  await expect.poll(async () => (await stored()).approvalMode).toBe('read-only')

  // A skill switched off and the language, in A's Settings.
  await openSettings(a, 'Skills')
  await a.locator('[data-skill="computing-with-sql"]').getByRole('switch').uncheck()
  await a.getByRole('tab', { name: 'App and data' }).click()
  await a.locator('#settings-language').selectOption('de')
  await expect(b.getByRole('button', { name: 'Einstellungen' })).toBeVisible()
  await a.locator('#settings-language').selectOption('auto')
  await expect(b.getByRole('button', { name: 'Settings' })).toBeVisible()
  await openSettings(b, 'Skills')
  await expect(b.locator('[data-skill="computing-with-sql"]').getByRole('switch')).not.toBeChecked()
  await backToChat(b)
  expect(await writesOf(b)).toBe(0)

  // C never heard of any of it - and its own change goes over what is stored, not over its copy.
  await expect(mode(c)).toHaveClass(/awr-mode--ask-writes/)
  await pickMode(c, /^Ask always/)
  await expect.poll(async () => (await stored()).approvalMode).toBe('ask-all')
  const after = await stored()
  expect(after.skillsOff).toEqual(['computing-with-sql'])
  expect(after.language).toBe('auto')
  await expect(mode(b)).toHaveClass(/awr-mode--ask-all/)

  // Whatever another page of the origin writes there is read as any stored settings are: what
  // no app has falls back to the defaults, and B goes on working.
  const junk = { v: 4, approvalMode: 'yolo', language: 'xx', skillsOff: 'all', roles: 7 }
  await writeSettingsElsewhere(a, junk)
  await expect(mode(b)).toHaveClass(/awr-mode--ask-writes/)
  await expect(b.getByRole('button', { name: 'Settings' })).toBeVisible()
  await send(b, 'still fine?')
  await expect(answers(b).last()).toHaveText('Answer: still fine?')
})

// ── 5. files, skills, MCP servers ────────────────────────────────────────────────────────────

test('the workspace, the skills and the MCP list follow in the other tab; a server removed there is closed here, its header only ever in the vault', async ({
  page: a,
  context,
}) => {
  const mcp = await startLocalMcpServer({ cors: '*', requireAuth: true })
  servers.push(mcp)
  mcp.validTokens.add(HEADER)
  await tapChannels(a)
  const toolsOf = (calls: GeminiCall[]) =>
    calls.filter((c) => c.stage === 'executor').flatMap((c) => c.tools)
  await mockGemini(a, plainly(['hello']))
  await startA(a)
  const b = await tab(context)
  await tapChannels(b)
  const gemB = await mockGemini(b, plainly(['use the tools', 'and now']))
  await openB(b)

  // Files: B's panel is open while A uploads and deletes.
  await b.getByRole('button', { name: 'Show files' }).click()
  await expect(b.getByText('No files yet.')).toBeVisible()
  await a.getByRole('button', { name: 'Show files' }).click()
  await a.getByTestId('workspace-upload').setInputFiles({
    name: 'note.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('written in another tab'),
  })
  await expect.poll(() => filePaths(b)).toEqual(['/uploads/note.txt'])
  await expect(b.getByRole('button', { name: 'More file actions' })).toBeVisible()
  a.once('dialog', (d) => void d.accept())
  await a.getByRole('button', { name: 'More file actions' }).click()
  await a.getByRole('menuitem', { name: 'Delete all files' }).click()
  await expect(b.getByText('No files yet.')).toBeVisible()
  await expect(b.getByRole('button', { name: 'More file actions' })).toHaveCount(0)

  // A server added in A (its header to the vault), while B stays in the chat: B loads the
  // connector for it and connects, with the header it reads from the vault itself.
  await openSettings(a, 'MCP servers')
  await a.getByRole('button', { name: 'Add a server' }).click()
  const form = a.getByTestId('mcp-form')
  await form.getByLabel('Address').fill(mcp.url)
  await form.getByLabel('Name (optional)').fill('vault')
  await form.getByRole('radio', { name: 'Headers' }).check()
  await form.getByLabel('Header name').fill('Authorization')
  await form.getByLabel('Value').fill(`Bearer ${HEADER}`)
  await form.getByRole('button', { name: 'Connect' }).click()
  await expect(a.locator('[data-mcp="vault"]').getByRole('status')).toHaveText('Connected')
  // One connection each: A's, and B's - B never left the chat.
  await expect.poll(() => mcp.requests.filter((r) => r.method === 'initialize').length).toBe(2)
  await openSettings(b, 'MCP servers')
  await expect(b.locator('[data-mcp="vault"]').getByRole('status')).toHaveText('Connected')

  // A skill added in A is in B's Settings.
  await b.getByRole('tab', { name: 'Skills' }).click()
  await a.getByRole('tab', { name: 'Skills' }).click()
  await a.getByTestId('skill-file').setInputFiles({
    name: 'house-style.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# House style\n\nWrite short sentences.\n'),
  })
  await a.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(b.locator('[data-skill="house-style"]')).toBeVisible()
  await backToChat(b)
  await send(b, 'use the tools')
  await expect(answers(b).last()).toHaveText('Answer: use the tools')
  expect(toolsOf(gemB.calls)).toContain('vault__echo')

  // Removed in A: closed in B, its tools gone from B's next run.
  await a.getByRole('tab', { name: 'MCP servers' }).click()
  a.once('dialog', (d) => void d.accept())
  await a.locator('[data-mcp="vault"]').getByRole('button', { name: 'Remove' }).click()
  await expect(a.locator('[data-mcp="vault"]')).toHaveCount(0)
  await openSettings(b, 'MCP servers')
  await expect(b.locator('[data-mcp="vault"]')).toHaveCount(0)
  await expect(b.getByText('No servers yet.')).toBeVisible()
  await backToChat(b)
  const before = gemB.calls.length
  await send(b, 'and now')
  await expect(answers(b).last()).toHaveText('Answer: and now')
  expect(toolsOf(gemB.calls.slice(before))).not.toContain('vault__echo')
  expect(toolsOf(gemB.calls.slice(before))).toContain('run_js')

  // The header: never on the wire, in either tab's storage or React state.
  for (const m of [...(await wireOf(a)), ...(await wireOf(b))]) expect(m.data).not.toContain(HEADER)
  expect((await findAtRest(b, HEADER)).where).toEqual([])
  expect(await findInReact(b, HEADER)).toEqual([])
  expect(await findInReact(a, HEADER)).toEqual([])
})

// ── 6. "Delete everything" and a restore ─────────────────────────────────────────────────────

const deleteEverything = async (page: Page) => {
  await openSettings(page, 'App and data')
  await page.getByRole('button', { name: 'Delete everything on this device' }).click()
  await page
    .getByTestId('delete-dialog')
    .getByRole('button', { name: 'Delete everything', exact: true })
    .click()
  await expect(page.getByRole('heading', { name: 'Your assistant, in this browser' })).toBeVisible()
}

/** What is left on the device of the app's data: rows of its databases and its Web Storage keys. */
const leftOf = async (page: Page) => [
  ...(await findAtRest(page, '\u0000none\u0000')).rows.filter(
    (r) =>
      // The new store by its own rows below: a fresh start makes some of them by itself.
      (!r.startsWith('agent-app-store/') &&
        /^agent-app[-\w]*\/(sessions|secrets|chats|models|files|runs)/.test(r)) ||
      /^web storage agent-app:(settings|mcp-servers)/.test(r),
  ),
  ...(await storeLeftovers(page)),
]

const WIPED =
  'Everything on this device was deleted in another tab of the app, so this one started again.'

test('"Delete everything" in one tab is not undone by another, even one in the middle of a run: it starts again and says so', async ({
  page: a,
  context,
}) => {
  const step = hold()
  const script = (c: GeminiCall): GeminiReply => {
    if (!c.user.includes('slow in B')) return plainly(['keep me?'])(c)
    if (c.stage === 'planner') return plan('Do it slowly')
    if (c.stage === 'executor') return { text: 'Step done.', waitFor: step.opened }
    return { text: 'B is done.' }
  }
  await mockGemini(a, script)
  await startA(a)
  await send(a, 'keep me?')
  await expect(answers(a).last()).toHaveText('Answer: keep me?')
  const b = await tab(context)
  // B hears of it by the notice alone: the database's own signal (a connection told of the
  // deletion, the next test) is kept from the app here.
  await b.addInitScript({ content: deafDatabasesScript('stays') })
  await mockGemini(b, script)
  await openB(b)
  // B holds the chat, its settings and a run that is going.
  await b.locator('.awr-mode').click()
  await b.getByRole('menuitemradio', { name: /^Auto Never ask/ }).click()
  await send(b, 'slow in B')
  await expect(stopButton(b)).toBeVisible()

  // What the scan below looks for is there now (it reads every row of the app's databases).
  expect((await leftOf(a)).length).toBeGreaterThan(0)
  await deleteEverything(a)
  await expect(b.getByTestId('replaced-note')).toContainText(WIPED)
  await expect(b.getByRole('heading', { name: 'Your assistant, in this browser' })).toBeVisible()
  // B's run had been stopped: its step coming back now finds nobody to write.
  step.open()
  await a.reload()
  await expect(a.getByRole('heading', { name: 'Your assistant, in this browser' })).toBeVisible()
  // Nothing came back: no chat, no memory, no key, no setting, no model list.
  expect(await leftOf(a)).toEqual([])
  const all = (await findAtRest(a, 'keep me?')).where.concat(
    (await findAtRest(a, 'slow in B')).where,
  )
  expect(all).toEqual([])
  // The note is said once.
  await b.reload()
  await expect(b.getByRole('heading', { name: 'Your assistant, in this browser' })).toBeVisible()
  await expect(b.getByTestId('replaced-note')).toHaveCount(0)
})

test('"Delete everything" reaches a tab that hears no notice too: the database\'s own signal starts it again', async ({
  page: a,
  context,
}) => {
  await mockGemini(a, plainly(['keep me?']))
  await startA(a)
  await send(a, 'keep me?')
  await expect(answers(a).last()).toHaveText('Answer: keep me?')
  const b = await tab(context)
  await deaf(b)
  await mockGemini(b, plainly(['keep me?']))
  await openB(b)
  await expect(answers(b).last()).toHaveText('Answer: keep me?')

  await deleteEverything(a)
  await expect(b.getByTestId('replaced-note')).toContainText(WIPED)
  await a.reload()
  await expect(a.getByRole('heading', { name: 'Your assistant, in this browser' })).toBeVisible()
  expect(await leftOf(a)).toEqual([])
})

test('a restore in one tab is not undone by another: it starts again with what was restored, and says so', async ({
  page: a,
  context,
}) => {
  const goals = ['before the backup', 'after the restore']
  await mockGemini(a, plainly(goals))
  await startA(a)
  await send(a, 'before the backup')
  await expect(answers(a).last()).toHaveText('Answer: before the backup')
  // The backup: the consent mode is the default then.
  await openSettings(a, 'App and data')
  await a.getByRole('button', { name: 'Back up', exact: true }).click()
  const [download] = await Promise.all([
    a.waitForEvent('download'),
    a.getByTestId('backup-dialog').getByRole('button', { name: 'Download the backup' }).click(),
  ])
  const file = await download.path()
  await a.getByTestId('backup-dialog').getByRole('button', { name: 'Close' }).last().click()

  // Since then: Autopilot, in B - which holds it in memory.
  const b = await tab(context)
  await mockGemini(b, plainly(goals))
  await openB(b)
  await b.locator('.awr-mode').click()
  await b.getByRole('menuitemradio', { name: /^Auto Never ask/ }).click()
  await expect(b.locator('.awr-mode')).toHaveClass(/awr-mode--autopilot/)

  // Restored in A.
  await a.getByRole('button', { name: 'Restore from a backup' }).click()
  const dialog = a.getByTestId('restore-dialog')
  await dialog.getByTestId('restore-file').setInputFiles(file!)
  await dialog.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(dialog.getByText('Restored. Restart the app to see everything.')).toBeVisible()

  // B starts again with it, and says why.
  await expect(b.getByTestId('replaced-note')).toContainText(
    'A backup was restored in another tab of the app, so this one started again with it.',
  )
  await expect(b.locator('.awr-mode')).toHaveClass(/awr-mode--ask-writes/)
  await expect(users(b)).toHaveText(['before the backup'])
  await send(b, 'after the restore')
  await expect(answers(b).last()).toHaveText('Answer: after the restore')
  // Nothing of B's earlier copy came back.
  expect((await savedSettings(b)).approvalMode).toBe('ask-writes')
  await dialog.getByRole('button', { name: 'Restart the app' }).click()
  await expect(a.locator('.awr-mode')).toHaveClass(/awr-mode--ask-writes/)
  await expect(users(a)).toHaveText(['before the backup', 'after the restore'])
})

/** A backup downloaded in `page` (Settings → App and data), left on that screen. */
const backUp = async (page: Page): Promise<string> => {
  await openSettings(page, 'App and data')
  await page.getByRole('button', { name: 'Back up', exact: true }).click()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('backup-dialog').getByRole('button', { name: 'Download the backup' }).click(),
  ])
  const file = (await download.path())!
  await page.getByTestId('backup-dialog').getByRole('button', { name: 'Close' }).last().click()
  return file
}

/** `file` restored from the screen `backUp` left, up to "Restored". */
const restore = async (page: Page, file: string) => {
  await page.getByRole('button', { name: 'Restore from a backup' }).click()
  const dialog = page.getByTestId('restore-dialog')
  await dialog.getByTestId('restore-file').setInputFiles(file)
  await dialog.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(dialog.getByText('Restored. Restart the app to see everything.')).toBeVisible()
}

const RESTORED =
  'A backup was restored in another tab of the app, so this one started again with it.'

test('a restore while another tab is in the middle of an answer: that turn is kept there', async ({
  page: a,
  context,
}) => {
  await holdStreams(a)
  await mockGemini(a, (c) =>
    c.stage === 'synthesizer' && c.user.includes('second')
      ? { text: 'Half of it ⏸ and the rest.' }
      : plainly(['first', 'second'])(c),
  )
  await startA(a)
  await send(a, 'first')
  await expect(answers(a).last()).toHaveText('Answer: first')
  const b = await tab(context)
  await mockGemini(b, plainly(['first']))
  await openB(b)
  const file = await backUp(b)

  await send(a, 'second')
  await expect(answers(a).last()).toContainText('Half of it')
  await restore(b, file)

  await expect(a.getByTestId('replaced-note')).toContainText(RESTORED)
  await expect(users(a)).toHaveText(['first', 'second'])
  await expect(answers(a).last()).toContainText('Half of it')
  await expect(box(a)).toBeEnabled()
})

/** Saves refused from now on (a full disk), or taken again. */
const refuse = (page: Page, on: boolean) =>
  page.evaluate((v) => ((window as unknown as { refusePut: boolean }).refusePut = v), on)

/** Tab A with a turn it could not save ("second"), and tab B with a backup made before it. */
const unsavedInA = async (a: Page, context: BrowserContext) => {
  await a.addInitScript({ content: refusalsScript })
  await mockGemini(a, plainly(['first', 'second']))
  await startA(a)
  await send(a, 'first')
  await expect(answers(a).last()).toHaveText('Answer: first')
  const b = await tab(context)
  await mockGemini(b, plainly(['first', 'second']))
  await openB(b)
  const file = await backUp(b)
  await refuse(a, true)
  await send(a, 'second')
  await expect(answers(a).last()).toHaveText('Answer: second')
  await expect(a.locator('.awr-unsaved')).toBeVisible()
  return { b, file }
}

/** The turn of `unsavedInA` on screen, said to be unsaved; then saved, and the tab starts again. */
const keptThenSaved = async (a: Page) => {
  await expect(box(a)).toBeDisabled()
  // Tried again, still refused: the tab stays, and says so.
  await a.locator('.awr-unsaved').getByRole('button', { name: 'Try again' }).click()
  await expect(a.locator('.awr-unsaved__status')).toContainText('Still not saved')
  await expect(a.getByTestId('replaced-note')).toHaveCount(0)
  await expect(users(a)).toHaveText(['first', 'second'])
  await expect(answers(a).last()).toHaveText('Answer: second')

  // Saving works again and "Try again" is pressed in one go: a failed save is also tried once by
  // itself some seconds later, and between two steps that could save first and take the button
  // away before the press.
  await a
    .locator('.awr-unsaved')
    .getByRole('button', { name: 'Try again' })
    .evaluate((button: HTMLButtonElement) => {
      ;(window as unknown as { refusePut: boolean }).refusePut = false
      button.click()
    })
  await expect(a.getByTestId('replaced-note')).toContainText(RESTORED)
  await expect(users(a)).toHaveText(['first', 'second'])
  await expect(answers(a).last()).toHaveText('Answer: second')
  await expect(a.locator('.awr-unsaved')).toHaveCount(0)
  await expect(box(a)).toBeEnabled()
}

test('a restore while another tab holds an answer it could not save: it is kept and said, and saved into the restored data when it can be', async ({
  page: a,
  context,
}) => {
  const { b, file } = await unsavedInA(a, context)
  await restore(b, file)
  await keptThenSaved(a)
})

test('a restore while another tab is on Settings with an answer it could not save: it is brought back to that chat', async ({
  page: a,
  context,
}) => {
  const { b, file } = await unsavedInA(a, context)
  await openSettings(a, 'App and data')
  await restore(b, file)
  await expect(a.locator('.awr-unsaved')).toBeVisible()
  await keptThenSaved(a)
})

test('a restore while another tab is on Settings with a turn it can save by then: saved, and the tab starts again', async ({
  page: a,
  context,
}) => {
  const { b, file } = await unsavedInA(a, context)
  await openSettings(a, 'App and data')
  await refuse(a, false)
  await restore(b, file)
  // A load opens on the chat, whichever screen it left: the turn is in the restored one.
  await expect(a.getByTestId('replaced-note')).toContainText(RESTORED)
  await expect(users(a)).toHaveText(['first', 'second'])
  await expect(a.locator('.awr-unsaved')).toHaveCount(0)
})

test('a tab that stays to save a turn starts nothing new, not what it had left unsent either', async ({
  page: a,
  context,
}) => {
  await a.addInitScript({ content: refusalsScript })
  await holdStreams(a)
  const provider = await mockGemini(a, (c) =>
    c.stage === 'synthesizer' && c.user.includes('second')
      ? { text: 'Half of it ⏸ and the rest.' }
      : plainly(['first', 'second'])(c),
  )
  await startA(a)
  await send(a, 'first')
  await expect(answers(a).last()).toHaveText('Answer: first')
  const b = await tab(context)
  await mockGemini(b, plainly(['first']))
  await openB(b)
  const file = await backUp(b)
  await send(a, 'second')
  await expect(answers(a).last()).toContainText('Half of it')
  // Sent while the answer is written: it waits for the run, which the restore will stop.
  await box(a).fill('and also')
  await a.getByRole('button', { name: 'Send to the assistant' }).click()
  await refuse(a, true)
  await restore(b, file)

  await expect(a.locator('.awr-unsaved')).toBeVisible()
  await expect(box(a)).toBeDisabled()
  const unsent = a.locator('.awr-queued__item--undelivered')
  await expect(unsent).toContainText('and also')
  const calls = provider.calls.length
  await unsent.getByRole('button', { name: 'Send now' }).click()
  await expect(unsent).toContainText('and also')
  await expect(users(a)).toHaveText(['first', 'second'])
  expect(provider.calls.length).toBe(calls)
  // Nor by a suggestion, in a new chat of this tab.
  await a.getByRole('button', { name: 'New chat' }).first().click()
  const suggestions = a.locator('.empty__try button')
  await expect(suggestions).toHaveCount(3)
  for (const suggestion of await suggestions.all()) await expect(suggestion).toBeDisabled()
})

test('a restore while a message waits for the conversation: the tab starts again at once, and the message stays', async ({
  page: a,
  context,
}) => {
  await mockGemini(a, plainly(['first', 'second']))
  await startA(a)
  await send(a, 'first')
  await expect(answers(a).last()).toHaveText('Answer: first')
  const b = await tab(context)
  await mockGemini(b, plainly(['first']))
  await openB(b)
  const file = await backUp(b)
  // The conversation held elsewhere, as by another tab's run: what tab A sends waits for it.
  const id = new URL(a.url()).pathname.split('/').at(-1)!
  await b.evaluate(
    (name) =>
      new Promise<void>((held) => {
        void navigator.locks.request(name, () => {
          held()
          return new Promise(() => {})
        })
      }),
    `@dudko.dev/agent-web/session:agent-app:${id}`,
  )
  await send(a, 'second')
  await expect.poll(async () => JSON.stringify(await savedChats(a))).toContain('second')
  // The new page is slow to come: what the old one does meanwhile, having stopped the run, must
  // not take the message back out of the store.
  await a.route('**/app/**', async (route) => {
    if (route.request().resourceType() === 'document') await new Promise((r) => setTimeout(r, 1500))
    await route.fallback()
  })
  await restore(b, file)

  await expect(a.getByTestId('replaced-note')).toContainText(RESTORED)
  await expect(users(a)).toHaveText(['first', 'second'])
})

test('"Delete everything" still wins over a tab that waits to save what a restore found unsaved', async ({
  page: a,
  context,
}) => {
  const { b, file } = await unsavedInA(a, context)
  await restore(b, file)
  await expect(box(a)).toBeDisabled()
  // A write would be taken again: nothing may make one.
  await refuse(a, false)
  await b.reload()
  await expect(box(b)).toBeVisible()
  await deleteEverything(b)
  await expect(a.getByTestId('replaced-note')).toContainText(WIPED)
  await expect(a.getByRole('heading', { name: 'Your assistant, in this browser' })).toBeVisible()
  expect(await leftOf(b)).toEqual([])
  const all = (await findAtRest(b, 'first')).where.concat((await findAtRest(b, 'second')).where)
  expect(all).toEqual([])
})

test('a restore of a newer copy of the chat is not overwritten by the answer another tab was writing', async ({
  page: a,
  context,
  browser,
}) => {
  await holdStreams(a)
  await mockGemini(a, (c) =>
    c.stage === 'synthesizer' && c.user.includes('second')
      ? { text: 'Half of it ⏸ and the rest.' }
      : plainly(['first', 'second'])(c),
  )
  await startA(a)
  await send(a, 'first')
  await expect(answers(a).last()).toHaveText('Answer: first')
  const b = await tab(context)
  await mockGemini(b, plainly(['first']))
  await openB(b)
  const early = await backUp(b)

  // Another device with the same chat: the backup restored there.
  const elsewhere = await browser.newContext()
  const d = await openTab(elsewhere)
  await mockGemini(d, plainly(['first', 'elsewhere']))
  await startA(d)
  await openSettings(d, 'App and data')
  await restore(d, early)
  await d.getByRole('button', { name: 'Restart the app' }).click()
  await expect(answers(d).last()).toHaveText('Answer: first')

  // Tab A is mid-answer when the other device goes on and is backed up: the newer copy, whose
  // messages have the very ids of the ones tab A is writing.
  await send(a, 'second')
  await expect(answers(a).last()).toContainText('Half of it')
  await send(d, 'elsewhere')
  await expect(answers(d).last()).toHaveText('Answer: elsewhere')
  const later = await backUp(d)

  // (Its downloads go with that device's context: closed once the file is read.)
  await restore(b, later)
  await elsewhere.close()
  await expect(a.getByTestId('replaced-note')).toContainText(RESTORED)
  await expect(users(a)).toHaveText(['first', 'second', 'elsewhere'])
  await expect(answers(a).nth(1)).toContainText('Half of it')
  await expect(answers(a).nth(2)).toHaveText('Answer: elsewhere')
})

// ── phones, and what the notes look like ─────────────────────────────────────────────────────

/** Where the renders go when asked for (`TABS_RENDERS=<dir>`): dark, at twice the pixels. */
const RENDERS = process.env.TABS_RENDERS
const SIZES = [
  { name: 'desktop', width: 1280, height: 800, render: true },
  { name: 'phone-390', width: 390, height: 844, render: true },
  { name: 'phone-320', width: 320, height: 640, render: false },
]

for (const size of SIZES) {
  test(`the other-tab notes at ${size.width} px: following, waiting, wiped - no sideways scroll`, async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({
      baseURL,
      viewport: { width: size.width, height: size.height },
      deviceScaleFactor: 2,
      colorScheme: 'dark',
      serviceWorkers: 'block',
      locale: 'en-US',
    })
    const shot = async (page: Page, state: string) => {
      expect(await sidewaysScroll(page), `${state} at ${size.width}`).toBe(0)
      const box = await note(page).boundingBox()
      if (box) expect(box.x + box.width).toBeLessThanOrEqual(size.width)
      if (RENDERS && size.render)
        await page.screenshot({ path: `${RENDERS}/${state}-${size.name}.png` })
    }
    try {
      const release = hold()
      const script = (c: GeminiCall): GeminiReply => {
        if (c.user.includes('second question'))
          return c.stage === 'planner' ? plan('Answer') : { text: 'Second answer.' }
        if (!c.user.includes('Summarise the report')) return plainly(['hello'])(c)
        if (c.stage === 'planner') return plan('Read the report', 'Summarise it')
        if (c.stage === 'executor') return { text: 'Read it.', waitFor: release.opened }
        return { text: 'The summary.' }
      }
      const a = await tab(context)
      await mockGemini(a, script)
      await startA(a)
      await send(a, 'hello')
      await expect(answers(a).last()).toHaveText('Answer: hello')
      const b = await tab(context)
      await mockGemini(b, script)
      await openB(b)
      const c = await tab(context)
      await deaf(c)
      await mockGemini(c, script)
      await openB(c)

      await send(a, 'Summarise the report')
      await expect(note(b)).toContainText('working on this chat in another tab')
      await expect(users(b).last()).toHaveText('Summarise the report')
      await shot(b, 'following')

      await send(c, 'second question')
      await expect(note(c)).toHaveText('Waiting for the other tab to finish this chat…')
      await shot(c, 'waiting')

      release.open()
      await expect(answers(c).last()).toHaveText('Second answer.')
      await deleteEverything(a)
      await expect(b.getByTestId('replaced-note')).toContainText(WIPED)
      expect(await sidewaysScroll(b)).toBe(0)
      if (RENDERS && size.render) await b.screenshot({ path: `${RENDERS}/wiped-${size.name}.png` })
    } finally {
      await context.close()
    }
  })
}
