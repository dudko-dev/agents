import type { Page } from '@playwright/test'
import { connectGoogle, mockGemini, plan, type GeminiCall } from './providers.ts'
import { hold, openTab } from './tabs.ts'
import { expect, test } from './test.ts'

/**
 * A message is in the saved chat, and the chat in the list, as soon as it is sent, and what is
 * answered after each model step: a page reloaded mid-answer shows the turn as it was, said to be
 * interrupted, and the run's end never adds it a second time.
 */

const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const send = async (page: Page, text: string) => {
  await box(page).fill(text)
  await page.getByRole('button', { name: 'Send', exact: true }).click()
}
const users = (page: Page) => page.locator('.awr-msg--user .awr-msg__bubble')
const answers = (page: Page) => page.locator('.awr-msg--assistant')
const history = (page: Page) => page.locator('.awr-history__title')
const interrupted = (page: Page) => page.locator('.awr-msg__interrupted')

const begin = async (page: Page) => {
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(box(page)).toBeVisible()
}

/** What the saved chats hold, as text: the old database, or the store after the switch. */
const saved = (page: Page) =>
  page.evaluate(async () => {
    // Not counted as the app's own (see `counted`).
    const all =
      (window as unknown as { plainGetAll?: IDBObjectStore['getAll'] }).plainGetAll ??
      IDBObjectStore.prototype.getAll
    const there = (await indexedDB.databases()).map((d) => d.name)
    const rows: unknown[] = []
    for (const name of ['agent-app-chats', 'agent-app-store']) {
      if (!there.includes(name)) continue
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const r = indexedDB.open(name)
        r.onsuccess = () => resolve(r.result)
        r.onerror = () => reject(r.error)
      })
      for (const store of db.objectStoreNames)
        rows.push(
          await new Promise<unknown[]>((resolve, reject) => {
            const r = all.call(db.transaction(store).objectStore(store))
            r.onsuccess = () => resolve(r.result)
            r.onerror = () => reject(r.error)
          }),
        )
      db.close()
    }
    return JSON.stringify(rows)
  })

/** A plan of two steps; the second one's answer waits for `second`. */
const twoSteps = (second: Promise<void>) => {
  let executed = 0
  return (c: GeminiCall) => {
    if (c.stage === 'planner') return plan('Look it up', 'Work it out')
    if (c.stage === 'replanner')
      return { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
    if (c.stage === 'executor') {
      executed += 1
      return executed === 1
        ? { text: 'The first step found it.' }
        : { text: 'The second step worked it out.', waitFor: second }
    }
    return { text: 'The whole answer.' }
  }
}

const once = async (page: Page, asked: string) => {
  await expect(users(page).filter({ hasText: asked })).toHaveCount(1)
  await expect(history(page).filter({ hasText: asked })).toHaveCount(1)
}

test('a message is kept and listed as soon as it is sent; a reload says it was interrupted', async ({
  page,
}) => {
  const answer = hold()
  await mockGemini(page, (c) =>
    c.stage === 'planner' ? { text: '{}', waitFor: answer.opened } : { text: 'Never.' },
  )
  await begin(page)
  await send(page, 'Where did I leave the keys?')
  await expect.poll(() => saved(page)).toContain('Where did I leave the keys?')
  await expect(history(page)).toHaveText(['Where did I leave the keys?'])
  await page.reload()
  await once(page, 'Where did I leave the keys?')
  await expect(answers(page)).toHaveCount(1)
  await expect(interrupted(page)).toHaveCount(1)
  // No spinner of a run that is not going on.
  await expect(page.locator('.awr-msg.is-pending')).toHaveCount(0)
})

test('what a step answered is kept; the next message follows the interrupted turn, each once', async ({
  page,
}) => {
  const second = hold()
  await mockGemini(page, twoSteps(second.opened))
  await begin(page)
  await send(page, 'Count the trains to Vilnius')
  await expect.poll(() => saved(page)).toContain('The first step found it.')
  await page.reload()
  await once(page, 'Count the trains to Vilnius')
  await expect(interrupted(page)).toHaveCount(1)
  await expect(answers(page)).toHaveCount(1)
  await page.locator('.awr-activity__summary').click()
  await expect(page.getByText('Look it up')).toBeVisible()

  await page.unroute('https://generativelanguage.googleapis.com/**')
  await mockGemini(page, (c) => {
    if (c.stage === 'planner') return plan('Answer')
    if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: '' }) }
    return { text: 'There are two.' }
  })
  await send(page, 'And to Kaunas?')
  await expect(answers(page).last()).toContainText('There are two.')
  await expect(page.locator('.awr-msg.is-pending')).toHaveCount(0, { timeout: 30_000 })
  await expect.poll(() => saved(page)).toContain('There are two.')
  await page.reload()
  await expect(users(page)).toHaveText(['Count the trains to Vilnius', 'And to Kaunas?'])
  await expect(answers(page)).toHaveCount(2)
  await expect(interrupted(page)).toHaveCount(1)
})

test('a turn saved while it ran is there once after its end', async ({ page }) => {
  const second = hold()
  await mockGemini(page, twoSteps(second.opened))
  await begin(page)
  await send(page, 'Plan the weekend')
  await expect.poll(() => saved(page)).toContain('The first step found it.')
  second.open()
  await expect(answers(page).last()).toContainText('The whole answer.')
  await expect(page.locator('.awr-msg.is-pending')).toHaveCount(0, { timeout: 30_000 })
  await expect.poll(() => saved(page)).toContain('The whole answer.')
  await page.reload()
  await once(page, 'Plan the weekend')
  await expect(answers(page)).toHaveCount(1)
  await expect(answers(page)).toContainText('The whole answer.')
  await expect(interrupted(page)).toHaveCount(0)
})

test('a tab opened while another writes the answer shows the turn once, as does the end', async ({
  context,
  page,
}) => {
  const second = hold()
  await mockGemini(page, twoSteps(second.opened))
  await begin(page)
  await send(page, 'Name three rivers')
  await expect.poll(() => saved(page)).toContain('The first step found it.')

  const other = await openTab(context)
  await mockGemini(other, () => ({ text: 'Not asked.' }))
  await other.goto('./')
  // Followed live: the saved copy of the running turn gives way to the run itself.
  await expect(other.locator('.awr-msg.is-pending')).toHaveCount(1)
  await once(other, 'Name three rivers')
  await expect(interrupted(other)).toHaveCount(0)

  second.open()
  await expect(answers(page).last()).toContainText('The whole answer.')
  await expect(answers(other).last()).toContainText('The whole answer.')
  await expect(other.locator('.awr-msg.is-pending')).toHaveCount(0, { timeout: 30_000 })
  await once(other, 'Name three rivers')
  await expect(answers(other)).toHaveCount(1)
  await other.reload()
  await once(other, 'Name three rivers')
  await expect(answers(other)).toHaveCount(1)
  await expect(interrupted(other)).toHaveCount(0)
})

/**
 * A tab that hears nothing of another tab's run: what is written there is not handed to that run,
 * it starts one of its own, which waits at the chat's lock.
 */
const unaware = (page: Page) =>
  page.addInitScript(() => {
    const Real = BroadcastChannel
    window.BroadcastChannel = class extends Real {
      constructor(name: string) {
        super(name.startsWith('@dudko.dev/agent-web/session:') ? `unheard:${Math.random()}` : name)
      }
    }
  })

/** Tab A's run is held at its second step; tab B, on the same chat, sends and waits its turn. */
const queuedBehind = async (page: Page, other: Page, second: Promise<void>) => {
  await unaware(other)
  await mockGemini(page, twoSteps(second))
  await begin(page)
  await send(page, 'First question')
  await expect.poll(() => saved(page)).toContain('The first step found it.')
  await mockGemini(other, (c) => {
    if (c.stage === 'planner') return plan('Answer')
    if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: '' }) }
    return { text: 'The other answer.' }
  })
  await other.goto('./')
  await expect(users(other)).toHaveText(['First question'])
  await send(other, 'Second question')
  // Waiting for the first tab's run, as a queued message.
  await expect(other.locator('.awr-queued__item')).toContainText('Second question')
}

test('a message waiting behind another tab: both turns once, whichever tab saved when', async ({
  context,
  page,
}) => {
  const second = hold()
  const other = await openTab(context)
  await queuedBehind(page, other, second.opened)
  // Saved as sent, though it waits: the first tab's save at its end has this to merge with.
  await expect.poll(() => saved(page)).toContain('Second question')
  second.open()
  await expect(other.getByText('The other answer.').first()).toBeVisible()
  await expect(other.locator('.awr-msg.is-pending')).toHaveCount(0, { timeout: 30_000 })
  await expect.poll(() => saved(page)).toContain('The other answer.')
  for (const tab of [page, other]) {
    await tab.reload()
    await expect(users(tab)).toHaveText(['First question', 'Second question'])
    await expect(answers(tab)).toHaveCount(2)
    await expect(answers(tab).first()).toContainText('The whole answer.')
    await expect(answers(tab).last()).toContainText('The other answer.')
    await expect(interrupted(tab)).toHaveCount(0)
    await expect(history(tab)).toHaveCount(1)
  }
})

test('a waiting message taken back is not left in the saved chat', async ({ context, page }) => {
  const second = hold()
  const other = await openTab(context)
  await queuedBehind(page, other, second.opened)
  await expect.poll(() => saved(page)).toContain('Second question')
  await other.locator('.awr-sendbtn--stop').click()
  // Handed back, to be sent again or dropped - and so no longer in the chat.
  await expect(other.locator('.awr-queued__item--undelivered')).toContainText('Second question')
  await expect.poll(() => saved(page)).not.toContain('Second question')
  second.open()
  await expect(answers(page).last()).toContainText('The whole answer.')
  await expect.poll(() => saved(page)).toContain('The whole answer.')
  await page.reload()
  await expect(users(page)).toHaveText(['First question'])
  await expect(answers(page)).toHaveCount(1)
})

test('a tab that followed a run whose tab closed keeps that turn when it writes next', async ({
  context,
  page,
}) => {
  const second = hold()
  await mockGemini(page, twoSteps(second.opened))
  await begin(page)
  await send(page, 'First question')
  await expect.poll(() => saved(page)).toContain('The first step found it.')
  const other = await openTab(context)
  await mockGemini(other, (c) => {
    if (c.stage === 'planner') return plan('Answer')
    if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: '' }) }
    return { text: 'The other answer.' }
  })
  await other.goto('./')
  await expect(other.locator('.awr-msg.is-pending')).toHaveCount(1)
  await page.close()
  await expect(other.locator('.awr-msg.is-pending')).toHaveCount(0)
  await send(other, 'Second question')
  await expect(answers(other).last()).toContainText('The other answer.')
  await expect.poll(() => saved(other)).toContain('The other answer.')
  await other.reload()
  await expect(users(other)).toHaveText(['First question', 'Second question'])
  await expect(answers(other)).toHaveCount(2)
  await expect(interrupted(other)).toHaveCount(1)
  await expect(answers(other).first().locator('.awr-msg__interrupted')).toHaveCount(1)
})

/** The session's lock is taken just before the run asks for it: the run waits, unbegun. */
const heldBack = (page: Page) =>
  page.addInitScript(() => {
    const real = LockManager.prototype.request as (...args: unknown[]) => Promise<unknown>
    LockManager.prototype.request = function (this: LockManager, ...args: unknown[]) {
      if (String(args[0]).startsWith('@dudko.dev/agent-web/session:'))
        void real.call(this, args[0], () => new Promise(() => {}))
      return real.apply(this, args)
    } as LockManager['request']
  })

test('a message taken back before its run began leaves no chat behind', async ({ page }) => {
  await heldBack(page)
  await mockGemini(page, twoSteps(Promise.resolve()))
  await begin(page)
  await send(page, 'First question')
  await expect(history(page)).toHaveCount(1)
  await page.locator('.awr-sendbtn--stop').click()
  await expect(page.locator('.awr-queued__item--undelivered')).toContainText('First question')
  await expect(history(page)).toHaveCount(0)
  await expect.poll(() => saved(page)).not.toContain('First question')
})

test('a message sent while the run works is saved at once: after a reload it is shown once, as not delivered', async ({
  page,
}) => {
  const second = hold()
  await mockGemini(page, twoSteps(second.opened))
  await begin(page)
  await send(page, 'Count the trains to Vilnius')
  await expect.poll(() => saved(page)).toContain('The first step found it.')
  await box(page).fill('Only the night ones')
  await page.getByRole('button', { name: 'Send to the assistant' }).click()
  await expect(page.locator('.awr-queued__item')).toContainText('Only the night ones')
  await expect.poll(() => saved(page)).toContain('Only the night ones')
  await page.reload()
  // Never in the transcript (the agent has not had it), and offered to be sent again.
  await expect(users(page)).toHaveText(['Count the trains to Vilnius'])
  const left = page.locator('.awr-queued__item--undelivered')
  await expect(left).toContainText('Only the night ones')
  await expect(page.getByText('Only the night ones')).toHaveCount(1)
  // A second reload: still once.
  await page.reload()
  await expect(left).toContainText('Only the night ones')
  await expect(page.getByText('Only the night ones')).toHaveCount(1)

  await page.unroute('https://generativelanguage.googleapis.com/**')
  await mockGemini(page, (c) => {
    if (c.stage === 'planner') return plan('Answer')
    if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: '' }) }
    return { text: 'Two of them.' }
  })
  await left.getByRole('button', { name: 'Send now' }).click()
  await expect(answers(page).last()).toContainText('Two of them.')
  await expect(page.locator('.awr-msg.is-pending')).toHaveCount(0, { timeout: 30_000 })
  await expect.poll(() => saved(page)).toContain('Two of them.')
  await page.reload()
  await expect(users(page)).toHaveText(['Count the trains to Vilnius', 'Only the night ones'])
  await expect(left).toHaveCount(0)
})

test('a request waiting for an answer is saved with the plan, and reads as not answered after a reload', async ({
  page,
}) => {
  await mockGemini(page, (c) => {
    if (c.stage === 'planner') return plan('Add them up')
    if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: '' }) }
    return { call: { name: 'run_js', args: { code: '1 + 2' } } }
  })
  await begin(page)
  await send(page, 'Add one and two')
  await expect(page.locator('.awr-approval').first()).toContainText('run_js')
  await expect.poll(() => saved(page)).toContain('"status":"pending"')
  await page.reload()
  await once(page, 'Add one and two')
  await expect(interrupted(page)).toHaveCount(1)
  // Nothing to answer any more: no card, no spinner.
  await expect(page.locator('.awr-approval')).toHaveCount(0)
  await page.locator('.awr-activity__summary').click()
  await expect(page.getByText('Add them up')).toBeVisible()
  await expect(page.locator('.awr-tool--approval-unanswered')).toContainText('not answered')
  // The call never began, so there is no row of it.
  await expect(page.locator('.awr-tool--unfinished')).toHaveCount(0)
  await expect(page.locator('.awr-tool__spin')).toHaveCount(0)
})

test('a chat deleted in another tab while it is answered stays deleted', async ({
  context,
  page,
}) => {
  const second = hold()
  await mockGemini(page, twoSteps(second.opened))
  await begin(page)
  await send(page, 'Name three rivers')
  await expect.poll(() => saved(page)).toContain('The first step found it.')
  // Delete is off in a tab that follows the run: this one hears nothing of it.
  const other = await openTab(context)
  await unaware(other)
  await mockGemini(other, () => ({ text: 'Not asked.' }))
  await other.goto('./')
  await expect(other.locator('.awr-history__title')).toHaveCount(1)
  const remove = other.getByRole('button', { name: 'Delete the chat: Name three rivers' })
  if (!(await remove.isVisible())) await other.getByRole('button', { name: 'Show chats' }).click()
  await remove.click()
  await expect.poll(() => saved(other)).not.toContain('Name three rivers')
  second.open()
  await expect(page.locator('.awr-msg.is-pending')).toHaveCount(0, { timeout: 30_000 })
  // The end's save, and any timer of a draft, have had their time.
  await page.waitForTimeout(4000)
  expect(await saved(page)).not.toContain('Name three rivers')
})

/** What a page asked of the chats' object store: reads of all, writes and their size. */
const counted = (page: Page) =>
  page.addInitScript(() => {
    const io = { getAll: 0, put: 0, bytes: 0 }
    ;(window as unknown as { chatIo: typeof io }).chatIo = io
    const chats = (s: IDBObjectStore) =>
      s.name === 'chats' && s.transaction.db.name === 'agent-app-chats'
    const { getAll, put } = IDBObjectStore.prototype
    ;(window as unknown as { plainGetAll: typeof getAll }).plainGetAll = getAll
    IDBObjectStore.prototype.getAll = function (this: IDBObjectStore, ...args: []) {
      if (chats(this)) io.getAll += 1
      return getAll.apply(this, args)
    }
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: [unknown]) {
      if (chats(this)) {
        io.put += 1
        io.bytes += JSON.stringify(args[0]).length
      }
      return put.apply(this, args)
    }
  })
const chatIo = (page: Page) =>
  page.evaluate(() => ({
    ...(window as unknown as { chatIo: { getAll: number; put: number; bytes: number } }).chatIo,
  }))

for (const steps of [6, 30]) {
  test(`what saving costs a run of ${steps} steps, with a second tab: no list read until it ends`, async ({
    context,
    page,
  }) => {
    test.slow()
    const end = hold()
    let done = 0
    await counted(page)
    await mockGemini(page, (c) => {
      if (c.stage === 'planner')
        return plan(...Array.from({ length: steps }, (_, i) => `Step ${i + 1}`))
      if (c.stage === 'replanner')
        return { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
      if (c.stage === 'executor') {
        done += 1
        return { text: `Step ${done} done.` }
      }
      return { text: 'The whole answer.', waitFor: end.opened }
    })
    await begin(page)
    // A plan of that many steps, and as many rounds: the app's own limits are 8.
    await page.evaluate(() => {
      const key = Object.keys(localStorage).find((k) => k.endsWith('settings'))!
      const now = JSON.parse(localStorage.getItem(key)!) as object
      const agentPrefs = { maxPlanSteps: 30, maxIterations: 50 }
      localStorage.setItem(key, JSON.stringify({ ...now, agentPrefs }))
    })
    await page.reload()
    await expect(box(page)).toBeVisible()
    const other = await openTab(context)
    await counted(other)
    await mockGemini(other, () => ({ text: 'Not asked.' }))
    await other.goto('./')
    await expect(box(other)).toBeVisible()
    await page.waitForTimeout(1500)
    const before = { one: await chatIo(page), other: await chatIo(other) }
    const since = async () => {
      const [one, two] = [await chatIo(page), await chatIo(other)]
      const less = (a: typeof one, b: typeof one) => ({
        getAll: a.getAll - b.getAll,
        put: a.put - b.put,
        bytes: a.bytes - b.bytes,
      })
      return { one: less(one, before.one), other: less(two, before.other) }
    }
    const started = Date.now()
    await send(page, 'Work through it')
    // The answer is held: every step is done, the run is not over.
    await expect.poll(() => done, { timeout: 120_000 }).toBe(steps)
    await expect.poll(() => saved(page)).toContain(`Step ${steps} done.`)
    const during = await since()
    const took = Date.now() - started
    console.log(`cost ${steps} steps, ${took} ms, during: ${JSON.stringify(during)}`)
    expect(during.one.getAll).toBe(0)
    expect(during.other.getAll).toBe(0)
    expect(during.other.put).toBe(0)
    // As sent, as begun, and then one in three seconds at most.
    expect(during.one.put).toBeLessThanOrEqual(3 + Math.floor(took / 3000))
    end.open()
    await expect(page.locator('.awr-msg.is-pending')).toHaveCount(0, { timeout: 30_000 })
    await expect.poll(() => saved(page)).toContain('The whole answer.')
    await page.waitForTimeout(2500)
    console.log(`cost ${steps} steps, all: ${JSON.stringify(await since())}`)
  })
}
