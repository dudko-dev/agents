import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { mockGemini, plan, type GeminiCall, type GeminiReply } from './gemini.ts'

/**
 * Two tabs of the demo in ONE browser context - one origin, one IndexedDB - with the real
 * BroadcastChannel and the real Web Locks (`navigator.locks`): what the unit tests run on Node's
 * channel and a stand-in lock manager. Only Gemini's HTTP answers are scripted (per page).
 */

const KEY = 'AIza-test-key'

const saveKey = async (page: Page) => {
  await page.getByPlaceholder('AIza…').fill(KEY)
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible()
}

const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}

/** A gate the scripted model waits on. */
const hold = () => {
  let open!: () => void
  const opened = new Promise<void>((r) => (open = r))
  return { opened, open }
}

const answers = (page: Page) => page.locator('.awr-msg--assistant .awr-msg__bubble')

/** Page A has saved the key and answered a first message: the conversation both tabs share. */
const firstChat = async (context: BrowserContext, script: (c: GeminiCall) => GeminiReply) => {
  const a = await context.newPage()
  const callsA = await mockGemini(a, script)
  await a.goto('/')
  await saveKey(a)
  await send(a, 'hello there')
  await expect(answers(a).last()).toHaveText('Hi.')
  return { a, callsA }
}

test('a key saved in one tab is in the other tab’s settings without a reload', async ({
  context,
}) => {
  const b = await context.newPage()
  await b.goto('/')
  await expect(b.locator('.settings__summary-status')).toHaveText('add a key')

  const a = await context.newPage()
  await a.goto('/')
  await saveKey(a)

  // No reload of B: the vault's notice (no key in it) makes B look again.
  await expect(b.locator('.settings__summary-status')).toHaveText('key stored ✓')
  await expect(b.getByRole('button', { name: 'Send' })).toBeVisible()
})

test('a run in one tab shows live in the other, which can write to it (marked) and stop it', async ({
  context,
}) => {
  const first = hold()
  const second = hold()
  const script = (c: GeminiCall): GeminiReply => {
    if (c.user.includes('hello there') && !c.user.includes('slow job')) {
      return c.stage === 'planner' ? plan('Say hi') : { text: 'Hi.' }
    }
    if (c.stage === 'planner') return plan('Add a note')
    if (c.stage === 'executor') {
      // Held twice: the first round while B writes, the second while B presses Stop.
      return c.functionResponses.length === 0
        ? { call: { name: 'add_note', args: { text: 'slow' } }, waitFor: first.opened }
        : { text: 'Added.', waitFor: second.opened }
    }
    if (c.stage === 'replanner')
      return { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
    return { text: 'Done.' }
  }
  const { a, callsA } = await firstChat(context, script)

  // B opens the same conversation (the latest chat) after A saved it.
  const b = await context.newPage()
  await mockGemini(b, script)
  await b.goto('/')
  await expect(answers(b).last()).toHaveText('Hi.')

  await send(a, 'slow job')
  const note = b.locator('.awr-tabnote')
  await expect(note).toContainText('Running in another tab')
  // Live in B: the turn as it goes, the composer steering it, a Stop button.
  await expect(b.locator('.awr-msg--user .awr-msg__bubble').last()).toHaveText('slow job')
  await expect(b.locator('.awr-sendbtn--stop')).toBeVisible()
  const box = b.getByRole('textbox', { name: 'Message' })
  // A text A refuses (over the relay's cap) comes back to B's composer as not delivered.
  await box.fill('x'.repeat(32_001))
  await b.getByRole('button', { name: 'Send to the agent' }).click()
  const undelivered = b.locator('.awr-queued__item--undelivered')
  await expect(undelivered).toContainText('Not delivered (1 message)')
  await undelivered.getByRole('button', { name: 'Discard' }).click()
  await expect(undelivered).toHaveCount(0)
  await expect(a.locator('.awr-queued__item')).toHaveCount(0)

  await box.fill('use metric units')
  await b.getByRole('button', { name: 'Send to the agent' }).click()
  await expect(box).toHaveValue('')
  // A shows it waiting, marked as written in another tab.
  await expect(a.locator('.awr-queued__item')).toContainText('use metric units')
  await expect(a.locator('.awr-queued__item')).toContainText('from another tab')

  first.open()
  // It reached A's model at the next boundary.
  await expect
    .poll(() => callsA.filter((c) => c.stage === 'executor' && c.user.includes('slow job')).length)
    .toBe(2)
  const round2 = callsA.filter((c) => c.stage === 'executor' && c.user.includes('slow job'))[1]
  expect(round2.user).toContain('use metric units')
  // Where it arrived, still marked - in A, and in B that follows.
  await expect(a.locator('.awr-note').filter({ hasText: 'use metric units' })).toContainText(
    'from another tab',
  )

  // Stop in B stops the run in A.
  await b.locator('.awr-sendbtn--stop').click()
  await expect(answers(a).last()).toHaveText('Stopped.')
  await expect(a.locator('.awr-sendbtn--stop')).toHaveCount(0)
  await expect(note).toHaveCount(0)
  await expect(answers(b).last()).toHaveText('Stopped.')
  await expect(b.locator('.awr-sendbtn--stop')).toHaveCount(0)
  second.open()
  // Nothing was synthesized after the stop.
  expect(callsA.some((c) => c.stage === 'synthesizer' && c.user.includes('slow job'))).toBe(false)
})

test('a second run of the same conversation waits for the first, then goes with its turn in memory', async ({
  context,
}) => {
  const release = hold()
  const script = (c: GeminiCall): GeminiReply => {
    if (c.user.includes('hello there') && !c.user.includes('slow job')) {
      return c.stage === 'planner' ? plan('Say hi') : { text: 'Hi.' }
    }
    if (c.user.includes('second question')) {
      return c.stage === 'planner' ? plan('Answer') : { text: 'Second answer.' }
    }
    if (c.stage === 'planner') return plan('Add a note')
    if (c.stage === 'executor') {
      return c.functionResponses.length === 0
        ? { call: { name: 'add_note', args: { text: 'slow' } }, waitFor: release.opened }
        : { text: 'Added.' }
    }
    return { text: 'Slow job done.' }
  }
  const { a } = await firstChat(context, script)

  // C cannot hear the other tabs (no BroadcastChannel): it does not know A is running - only
  // the session's Web Lock stands between the two runs.
  const c = await context.newPage()
  await c.addInitScript(() => {
    delete (window as { BroadcastChannel?: unknown }).BroadcastChannel
  })
  const callsC = await mockGemini(c, script)
  await c.goto('/')
  await expect(answers(c).last()).toHaveText('Hi.')

  await send(a, 'slow job')
  await expect(a.locator('.awr-sendbtn--stop')).toBeVisible()
  await send(c, 'second question')
  await expect(c.locator('.awr-tabnote')).toContainText(
    'Waiting for the other tab to finish this conversation',
  )
  // It waits: not a single model call of C's yet. What C sent shows as queued meanwhile.
  await c.waitForTimeout(500)
  expect(callsC.filter((x) => x.user.includes('second question'))).toHaveLength(0)
  await expect(c.locator('.awr-queued__item').first()).toContainText('second question')
  // ...waiting for the other tab, not for "the agent's next step": the run has not started.
  await expect(c.locator('.awr-queued__item').first()).toContainText(
    'waiting for the other tab to finish',
  )
  await expect(c.locator('.awr-queued__item').first()).not.toContainText('next step')

  release.open()
  await expect(answers(a).last()).toHaveText('Slow job done.')
  await expect(answers(c).last()).toHaveText('Second answer.')
  await expect(c.locator('.awr-tabnote')).toHaveCount(0)
  // C read the session's memory only once A was done: A's whole turn is in C's planner prompt.
  const planner = callsC.find((x) => x.stage === 'planner' && x.user.includes('second question'))
  expect(planner?.user).toContain('slow job')
  expect(planner?.user).toContain('Slow job done.')
  // C never saw A's turn, yet its saved chat keeps it, in its place: C's own turn went after
  // the record A saved meanwhile (not over it), and C shows what was saved.
  const turns = ['hello there', 'slow job', 'second question']
  await expect(c.locator('.awr-msg--user .awr-msg__bubble')).toHaveText(turns)
  await expect(answers(c)).toHaveText(['Hi.', 'Slow job done.', 'Second answer.'])
  await a.reload()
  await expect(a.locator('.awr-msg--user .awr-msg__bubble')).toHaveText(turns)
})

test('another tab deletes the databases this one has open: it is not held up, and this tab goes on saving into new ones', async ({
  context,
}) => {
  const script = (c: GeminiCall): GeminiReply => {
    if (c.user.includes('after the deletion')) {
      return c.stage === 'planner' ? plan('Answer') : { text: 'Still here.' }
    }
    return c.stage === 'planner' ? plan('Say hi') : { text: 'Hi.' }
  }
  // A holds both: the core's database (the key, the agent's memory) and the saved chats.
  const { a } = await firstChat(context, script)
  // B, another tab of the origin, deletes them - the "delete everything" of a site.
  const b = await context.newPage()
  await mockGemini(b, script)
  await b.goto('/')
  await expect(answers(b).last()).toHaveText('Hi.')
  const outcomes = await b.evaluate(
    (names) =>
      Promise.all(
        names.map(
          (name) =>
            new Promise<string>((resolve) => {
              const r = indexedDB.deleteDatabase(name)
              r.onsuccess = () => resolve('deleted')
              // Held up by a connection left open - in A, or in B itself.
              r.onblocked = () => resolve('blocked')
              r.onerror = () => resolve(`error: ${r.error?.name}`)
            }),
        ),
      ),
    ['agent-web', 'agent-web-demo-chats-notes'],
  )
  expect(outcomes).toEqual(['deleted', 'deleted'])
  const left = async (page: Page) =>
    page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name).sort())

  // A goes on: its next turn is answered, and saved - into a new chats database.
  await send(a, 'after the deletion')
  await expect(answers(a).last()).toHaveText('Still here.')
  await expect.poll(() => left(a)).toContain('agent-web-demo-chats-notes')
  // What A saved is what it had in view: a tab that goes on after another deleted everything
  // writes into the new database (docs/chat.md, "Several tabs").
  await a.reload()
  await expect(a.locator('.awr-msg--user .awr-msg__bubble')).toHaveText([
    'hello there',
    'after the deletion',
  ])
})

test('a tab closed mid-run: the other tab notices (the browser frees the lock) and says so', async ({
  context,
}) => {
  const never = hold()
  const script = (c: GeminiCall): GeminiReply => {
    if (c.user.includes('hello there') && !c.user.includes('slow job')) {
      return c.stage === 'planner' ? plan('Say hi') : { text: 'Hi.' }
    }
    if (c.stage === 'planner') return plan('Add a note')
    return { call: { name: 'add_note', args: { text: 'slow' } }, waitFor: never.opened }
  }
  const { a } = await firstChat(context, script)
  const b = await context.newPage()
  await mockGemini(b, script)
  await b.goto('/')
  await expect(answers(b).last()).toHaveText('Hi.')

  await send(a, 'slow job')
  await expect(b.locator('.awr-tabnote')).toContainText('Running in another tab')
  await a.close()
  await expect(b.locator('.awr-tabnote')).toContainText(
    'The tab running this conversation closed before it finished.',
  )
  await expect(b.locator('.awr-sendbtn--stop')).toHaveCount(0)
  await expect(b.getByRole('button', { name: 'Send' })).toBeVisible()
  never.open()
})

test('a stop while only waiting for the session ends the wait alone: the text comes back, the other run goes on', async ({
  context,
}) => {
  const release = hold()
  const script = (c: GeminiCall): GeminiReply => {
    if (c.user.includes('hello there') && !c.user.includes('slow job')) {
      return c.stage === 'planner' ? plan('Say hi') : { text: 'Hi.' }
    }
    if (c.stage === 'planner') return plan('Add a note')
    if (c.stage === 'executor') {
      return c.functionResponses.length === 0
        ? { call: { name: 'add_note', args: { text: 'slow' } }, waitFor: release.opened }
        : { text: 'Added.' }
    }
    return { text: 'Slow job done.' }
  }
  const { a } = await firstChat(context, script)
  // C hears no other tab (no BroadcastChannel): its run only waits on the session's Web Lock.
  const c = await context.newPage()
  await c.addInitScript(() => {
    delete (window as { BroadcastChannel?: unknown }).BroadcastChannel
  })
  const callsC = await mockGemini(c, script)
  await c.goto('/')
  await expect(answers(c).last()).toHaveText('Hi.')

  await send(a, 'slow job')
  await expect(a.locator('.awr-sendbtn--stop')).toBeVisible()
  await send(c, 'my question')
  await expect(c.locator('.awr-tabnote')).toContainText('Waiting for the other tab')
  await expect(c.locator('.awr-queued__item').first()).toContainText('my question')

  // Stop in C: only C's wait ends. Its text comes back to send again; A's run goes on.
  await c.locator('.awr-sendbtn--stop').click()
  await expect(c.locator('.awr-tabnote')).toHaveCount(0)
  const back = c.locator('.awr-queued__item--undelivered')
  await expect(back).toContainText('my question')
  await expect(c.locator('.awr-msg--user .awr-msg__bubble').last()).not.toHaveText('my question')
  await expect(a.locator('.awr-sendbtn--stop')).toBeVisible()
  release.open()
  await expect(answers(a).last()).toHaveText('Slow job done.')
  expect(callsC.filter((x) => x.user.includes('my question'))).toHaveLength(0)
})

test('a slow lock manager: the sent turn shows at once, and the run goes once it has the session', async ({
  page,
}) => {
  // Every lock request is granted 2 s late: the run's `run.start` waits for it, the turn does not.
  await page.addInitScript(() => {
    const locks = navigator.locks
    const request = locks.request.bind(locks) as (...a: unknown[]) => Promise<unknown>
    Object.defineProperty(locks, 'request', {
      value: (...a: unknown[]) => new Promise((r) => setTimeout(r, 2000)).then(() => request(...a)),
    })
  })
  const calls = await mockGemini(page, (c: GeminiCall): GeminiReply =>
    c.stage === 'planner' ? plan('Say hi') : { text: 'Hi.' },
  )
  await page.goto('/')
  await saveKey(page)
  await send(page, 'hello there')
  // Shown while the lock is still being granted: the user's turn and a pending answer.
  await expect(page.locator('.awr-msg--user .awr-msg__bubble').last()).toHaveText('hello there', {
    timeout: 1000,
  })
  await expect(page.locator('.awr-msg--assistant')).toHaveCount(1, { timeout: 1000 })
  expect(calls).toHaveLength(0)
  // Then the run goes, in that same turn.
  await expect(answers(page).last()).toHaveText('Hi.')
  await expect(page.locator('.awr-msg--user')).toHaveCount(1)
  expect(calls.some((c) => c.stage === 'executor')).toBe(true)
})
