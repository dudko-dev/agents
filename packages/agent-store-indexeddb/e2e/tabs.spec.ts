// Two (or three) TABS of one browser on one database, saving the same chat at the same time: the
// check that a chat two windows save is merged and no run of either is lost.
//
// Each tab is a page of ONE browser context (so they share the origin's IndexedDB and its
// BroadcastChannel, as two tabs of a user do) running a production `IndexedDbStorage`. A tab
// behaves as a window of the contract does (README "Saving a chat"): it keeps its view of the chat
// and a BASE - the header's `changeSeq` and `contentAt` of what it last read or was answered, and
// the indexes of the messages it already knew - and after every save it takes the answer as its
// view. A RUN is a user message and the assistant's reply to it, saved together.
//
// What is asserted at the end: every run of every tab is in the chat exactly once, in the order of
// its turn, the user message before its reply, each tab's own runs in the order it made them; the
// positions are strictly increasing; the usage is the sum of every reply's; every tab lists the
// same chat; every tab heard every other tab's commits on the channel. And that the tabs really
// raced: some saves answered `merged: true` (a run in which nothing merged proves nothing).
//
// The functions below that run in the page are serialised (`toString`) and so use no closures:
// only their arguments and `globalThis`.
import type { Page } from '@playwright/test'
import { expect, test } from './helpers.ts'

const T0 = 1_700_000_000_000
const REPLY_TOKENS = 15

interface RunArgs {
  id: string
  t: number
  r: number
  t0: number
  replyTokens: number
  limit: number
  quiet: boolean
}

// ---- what runs inside a tab

/** Reads the chat as a window opening it does: the header and the messages. */
async function adopt(id: string): Promise<void> {
  const g = globalThis as any
  const chat = await g.__tab.store.call('chats.get', { id })
  const items: any[] = []
  let cursor: string | undefined
  do {
    const page = await g.__tab.store.call('messages.list', {
      chatId: id,
      ...(cursor ? { cursor } : {}),
    })
    items.push(...page.items)
    cursor = page.next ?? undefined
  } while (cursor)
  g.__state = { chat, view: items.map((m) => m.json), merged: 0, saves: 0 }
}

/** One run of tab `t`: a user message and the reply, saved with the base this tab holds. */
async function run(a: RunArgs): Promise<void> {
  const { id, t, r, t0, replyTokens, limit, quiet } = a
  const g = globalThis as any
  const s = g.__state
  // A store that adds a view to itself again at every save doubles the chat each time: stop it.
  if (s.view.length > limit) throw new Error(`the chat has grown past ${limit} messages`)
  const startedAt = t0 + r * 1000 + t * 100
  const known = s.view.map((_: unknown, i: number) => i)
  const messages = [
    ...s.view,
    { id: `t${t}-r${r}-u`, role: 'user', content: `run ${t}.${r} asks`, startedAt },
    {
      id: `t${t}-r${r}-a`,
      role: 'assistant',
      content: `run ${t}.${r} answers`,
      startedAt,
      // A quiet run leaves the header's own fields alone (no usage, no later time): the rows are
      // the only thing that changes, and the header's counter must still tell the others.
      ...(quiet ? {} : { usage: { inputTokens: 10, outputTokens: 5, totalTokens: replyTokens } }),
    },
  ]
  const prev = s.chat.usage ?? { inputTokens: 0, outputTokens: 0, totalTokens: 0 }
  const answer = await g.__tab.store.call('messages.saveChat', {
    id,
    title: 'hello',
    createdAt: s.chat.createdAt,
    contentAt: quiet ? s.chat.contentAt : Math.max(Date.now(), s.chat.contentAt),
    usage: quiet
      ? prev
      : {
          inputTokens: (prev.inputTokens ?? 0) + 10,
          outputTokens: (prev.outputTokens ?? 0) + 5,
          totalTokens: (prev.totalTokens ?? 0) + replyTokens,
        },
    messages: messages.map((json: unknown) => ({ json })),
    base: { contentAt: s.chat.contentAt, changeSeq: s.chat.changeSeq, known },
  })
  s.chat = answer.chat
  s.view = answer.messages.map((m: any) => m.json)
  s.saves += 1
  if (answer.merged) s.merged += 1
}

/** Every round of tab `t` without waiting for the others. */
async function runAll(a: Omit<RunArgs, 'r'> & { rounds: number }): Promise<void> {
  for (let r = 1; r <= a.rounds; r += 1) await (globalThis as any).__runOne({ ...a, r })
}

// ---- the test's side

const openTab = async (page: Page, name: string, instanceId: string): Promise<void> => {
  await page.evaluate(`globalThis.__runOne = ${run.toString()}`)
  await page.evaluate(
    async ([n, i]) => {
      const store = await __lib.IndexedDbStorage.open(n, { instanceId: i })
      const own: unknown[] = []
      const remote: unknown[] = []
      store.onNotice((x: unknown) => own.push(x))
      store.onRemoteNotice((x: { from: string; notice: object }) =>
        remote.push({ from: x.from, ...x.notice }),
      )
      Object.assign(globalThis, { __tab: { store, own, remote } })
    },
    [name, instanceId],
  )
}

const callOn = (page: Page, op: string, args: object): Promise<any> =>
  page.evaluate(([o, a]) => (globalThis as any).__tab.store.call(o, a), [op, args] as const)

const listAll = async (page: Page, id: string): Promise<any[]> => {
  const items: any[] = []
  let cursor: string | undefined
  do {
    const p = await callOn(page, 'messages.list', { chatId: id, ...(cursor ? { cursor } : {}) })
    items.push(...p.items)
    cursor = p.next ?? undefined
  } while (cursor)
  return items
}

interface Scenario {
  name: string
  tabs: number
  rounds: number
  lockstep: boolean
  quiet?: boolean
}

const scenarios: Scenario[] = [
  { name: 'two tabs, in lockstep', tabs: 2, rounds: 25, lockstep: true },
  { name: 'two tabs, free running', tabs: 2, rounds: 40, lockstep: false },
  { name: 'three tabs, free running', tabs: 3, rounds: 25, lockstep: false },
  {
    name: 'two tabs, header untouched, in lockstep',
    tabs: 2,
    rounds: 25,
    lockstep: true,
    quiet: true,
  },
  {
    name: 'two tabs, header untouched, free running',
    tabs: 2,
    rounds: 40,
    lockstep: false,
    quiet: true,
  },
]

for (const sc of scenarios) {
  test(`${sc.name}: every run of every tab is saved exactly once, in order, none lost`, async ({
    app,
    tab,
  }) => {
    const { tabs, rounds, lockstep } = sc
    const quiet = sc.quiet === true
    const db = `tabs-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
    const id = 'c'
    const pages: Page[] = [app]
    for (let i = 1; i < tabs; i += 1) pages.push(await tab())
    for (let i = 0; i < tabs; i += 1) await openTab(pages[i]!, db, `tab-${i}`)

    // Tab 0 starts the chat; the others open it, as a window opening a stored chat does.
    await callOn(pages[0]!, 'messages.saveChat', {
      id,
      title: 'hello',
      createdAt: T0,
      contentAt: T0,
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: REPLY_TOKENS },
      messages: [
        { json: { id: 'msg-0', role: 'user', content: 'hello', startedAt: T0 } },
        {
          json: {
            id: 'msg-1',
            role: 'assistant',
            content: 'Hi.',
            startedAt: T0,
            usage: { inputTokens: 10, outputTokens: 5, totalTokens: REPLY_TOKENS },
          },
        },
      ],
    })
    for (const p of pages) await p.evaluate(adopt, id)

    const limit = 2 + tabs * rounds * 2 + 4
    const args = (t: number) => ({ id, t, t0: T0, replyTokens: REPLY_TOKENS, limit, quiet })
    const errors: string[] = []
    if (lockstep) {
      // Every round starts in all the tabs at once, and ends before the next begins.
      for (let r = 1; r <= rounds; r += 1) {
        const done = await Promise.allSettled(
          pages.map((p, t) =>
            p.evaluate((a) => (globalThis as any).__runOne(a), { ...args(t), r }),
          ),
        )
        for (const d of done) if (d.status === 'rejected') errors.push(String(d.reason))
      }
    } else {
      // Every tab runs all its rounds without waiting for the others.
      const done = await Promise.allSettled(
        pages.map((p, t) =>
          p.evaluate(`(${runAll.toString()})(${JSON.stringify({ ...args(t), rounds })})`),
        ),
      )
      for (const d of done) if (d.status === 'rejected') errors.push(String(d.reason))
    }
    expect(errors, 'saves that failed').toEqual([])

    // ---- what is stored
    const items = await listAll(pages[0]!, id)
    const chat = await callOn(pages[0]!, 'chats.get', { id })
    const contents: string[] = items.map((m) => m.json.content)
    const expected = ['hello', 'Hi.']
    for (let t = 0; t < tabs; t += 1) {
      for (let r = 1; r <= rounds; r += 1)
        expected.push(`run ${t}.${r} asks`, `run ${t}.${r} answers`)
    }
    // Every run exactly once, and nothing else.
    expect([...contents].sort()).toEqual([...expected].sort())
    // The order: by the turn's start, the user's message before its reply, each tab's own runs in
    // the order it made them.
    const startOf = (m: any): number => m.json.startedAt ?? 0
    for (let i = 1; i < items.length; i += 1) {
      expect(
        startOf(items[i]) >= startOf(items[i - 1]),
        `message ${i} ("${contents[i]}") starts before the one above it ("${contents[i - 1]}")`,
      ).toBe(true)
    }
    for (let t = 0; t < tabs; t += 1) {
      let last = -1
      for (let r = 1; r <= rounds; r += 1) {
        const u = contents.indexOf(`run ${t}.${r} asks`)
        const a = contents.indexOf(`run ${t}.${r} answers`)
        expect(a, `run ${t}.${r}: the reply is right after its question`).toBe(u + 1)
        expect(u, `run ${t}.${r} is below run ${t}.${r - 1}`).toBeGreaterThan(last)
        last = u
      }
    }
    const ords: number[] = items.map((m) => m.ord)
    for (let i = 1; i < ords.length; i += 1) {
      expect(ords[i]!, `position ${i} is above position ${i - 1}`).toBeGreaterThan(ords[i - 1]!)
    }
    expect(new Set(items.map((m) => m.msgId)).size, 'two messages share an id').toBe(items.length)
    // The usage is the sum of every reply's.
    const replies = quiet ? 1 : 1 + tabs * rounds
    expect(chat.usage?.totalTokens).toBe(replies * REPLY_TOKENS)
    // Every tab lists the same chat.
    const seen = JSON.stringify(items.map((m) => [m.msgId, m.ord]))
    for (let t = 1; t < tabs; t += 1) {
      const other = await listAll(pages[t]!, id)
      expect(
        JSON.stringify(other.map((m) => [m.msgId, m.ord])),
        `tab ${t} lists tab 0's chat`,
      ).toBe(seen)
    }
    // The tabs raced: some saves had to merge. (A run with no merge proves nothing.)
    const stats: { saves: number; merged: number }[] = await Promise.all(
      pages.map((p) =>
        p.evaluate(() => ({
          saves: (globalThis as any).__state.saves,
          merged: (globalThis as any).__state.merged,
        })),
      ),
    )
    const merged = stats.reduce((n, s) => n + s.merged, 0)
    const saves = stats.reduce((n, s) => n + s.saves, 0)
    console.log(`${sc.name}: ${items.length} messages, ${saves} saves of which ${merged} merged`)
    expect(saves).toBe(tabs * rounds)
    expect(
      merged,
      'no save was merged: the tabs never raced, the check proved nothing',
    ).toBeGreaterThan(0)
    // Every tab heard every other tab's commits (a notice per commit that wrote, none to itself).
    await expect
      .poll(
        async () => {
          const own = await Promise.all(
            pages.map((p) => p.evaluate(() => (globalThis as any).__tab.own.length as number)),
          )
          const heard = await Promise.all(
            pages.map((p) => p.evaluate(() => (globalThis as any).__tab.remote.length as number)),
          )
          const total = own.reduce((n, x) => n + x, 0)
          return heard.every((h, i) => h === total - own[i]!)
        },
        { message: 'a tab did not hear the commits of the others', timeout: 5000 },
      )
      .toBe(true)
    for (const p of pages) await p.evaluate(() => (globalThis as any).__tab.store.close())
  })
}
