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
            const r = db.transaction(store).objectStore(store).getAll()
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
