// Two (or three) TABS of one browser on one database, saving the same chat at the same time: the
// check that a chat two windows save is merged and no run of either is lost.
//
//   node tool/two_tabs.mjs
//
// Each tab is a page of one Chromium context (so they share the origin's IndexedDB and its
// BroadcastChannel, as two tabs of a user do) running a production `IndexedDbStorage`
// (`web/tab_page.dart`, compiled to `build/tab.js`, or `DUDKO_STORE_TAB_PAGE`). A tab behaves as a
// window of the contract does (README "Saving a chat"): it keeps its view of the chat and a BASE -
// the header's `changeSeq` and `contentAt` of what it last read or was answered, and the indexes of
// the messages it already knew - and after every save it takes the answer as its view. A RUN is a
// user message and the assistant's reply to it, saved together.
//
// What is asserted at the end: every run of every tab is in the chat exactly once, in the order of
// its turn, the user message before its reply, each tab's own runs in the order it made them; the
// positions are strictly increasing; the usage is the sum of every reply's; every tab lists the
// same chat; every tab heard every other tab's commits on the channel. And that the tabs really
// raced: some saves answered `merged: true`.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const bundle = process.env.DUDKO_STORE_TAB_PAGE ?? join(here, '..', 'build', 'tab.js')
const requireFromReact = createRequire(join(here, '..', '..', 'agent-web-react', 'package.json'))
const { chromium } = requireFromReact('@playwright/test')

const ORIGIN = 'https://dudko-store.test'
const T0 = 1_700_000_000_000
const REPLY_TOKENS = 15

const browser = await chromium.launch({
  executablePath: process.env.DUDKO_STORE_CHROME || undefined,
  args: process.getuid?.() === 0 ? ['--no-sandbox'] : [],
})

// ---- what runs inside a tab (serialised into the page: no closures)

// Reads the chat as a window opening it does: the header and the messages.
async function adopt({ id }) {
  const call = async (op, args) => {
    const a = JSON.parse(await globalThis.__tab.call(op, JSON.stringify(args)))
    if (a.error) throw new Error(`${op}: ${a.error.code}: ${a.error.message}`)
    return a.result
  }
  const chat = await call('chats.get', { id })
  const items = []
  let cursor
  do {
    const page = await call('messages.list', { chatId: id, ...(cursor ? { cursor } : {}) })
    items.push(...page.items)
    cursor = page.next
  } while (cursor)
  globalThis.__state = { chat, view: items.map((m) => m.json), merged: 0, saves: 0 }
}

// One run of tab `t`: a user message and the reply, saved with the base this tab holds.
async function run({ id, t, r, t0, replyTokens, limit, quiet }) {
  const call = async (op, args) => {
    const a = JSON.parse(await globalThis.__tab.call(op, JSON.stringify(args)))
    if (a.error) throw new Error(`${op}: ${a.error.code}: ${a.error.message}`)
    return a.result
  }
  const s = globalThis.__state
  // A store that adds a view to itself again at every save doubles the chat each time: stop it.
  if (s.view.length > limit) throw new Error(`the chat has grown past ${limit} messages`)
  const startedAt = t0 + r * 1000 + t * 100
  const known = s.view.map((_, i) => i)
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
  const answer = await call('messages.saveChat', {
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
    messages: messages.map((json) => ({ json })),
    base: { contentAt: s.chat.contentAt, changeSeq: s.chat.changeSeq, known },
  })
  s.chat = answer.chat
  s.view = answer.messages.map((m) => m.json)
  s.saves += 1
  if (answer.merged) s.merged += 1
}

async function runAll({ id, t, rounds, t0, replyTokens, limit, quiet }) {
  for (let r = 1; r <= rounds; r++) {
    await globalThis.__runOne({ id, t, r, t0, replyTokens, limit, quiet })
  }
}

// ---- the script's side

async function newTabs(count, name) {
  const context = await browser.newContext()
  await context.route(`${ORIGIN}/**`, (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/tab.js') {
      return route.fulfill({
        status: 200,
        contentType: 'text/javascript',
        body: readFileSync(bundle),
      })
    }
    return route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><meta charset="utf-8"><script src="/tab.js"></script>',
    })
  })
  const pages = []
  for (let i = 0; i < count; i++) {
    const page = await context.newPage()
    page.on('pageerror', (e) => process.stderr.write(`tab ${i} page error: ${e}\n`))
    await page.goto(`${ORIGIN}/`)
    await page.waitForFunction(() => globalThis.__ready === true, null, { timeout: 30_000 })
    // The helpers the tab's loop uses, defined in the page (a function cannot be sent by value).
    await page.evaluate(`globalThis.__runOne = ${run.toString()}`)
    const opened = await page.evaluate(
      ([n, id]) => globalThis.__tab.open(n, id),
      [name, `tab-${i}`],
    )
    if (JSON.parse(opened).error) throw new Error(`tab ${i}: ${opened}`)
    pages.push(page)
  }
  return { context, pages }
}

const call = async (page, op, args) => {
  const answer = JSON.parse(
    await page.evaluate(([o, a]) => globalThis.__tab.call(o, a), [op, JSON.stringify(args)]),
  )
  if (answer.error) throw new Error(`${op}: ${answer.error.code}: ${answer.error.message}`)
  return answer.result
}

async function listAll(page, id) {
  const items = []
  let cursor
  do {
    const p = await call(page, 'messages.list', { chatId: id, ...(cursor ? { cursor } : {}) })
    items.push(...p.items)
    cursor = p.next
  } while (cursor)
  return items
}

async function scenario({ name, tabs, rounds, lockstep, quiet = false }) {
  const failures = []
  const fail = (m) => failures.push(m)
  const db = `two-tabs-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
  const id = 'c'
  const { context, pages } = await newTabs(tabs, db)
  try {
    // Tab 0 starts the chat; the others open it, as a window opening a stored chat does.
    await call(pages[0], 'messages.saveChat', {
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
    for (const p of pages) await p.evaluate(adopt, { id })

    const limit = 2 + tabs * rounds * 2 + 4
    const args = (t) => ({ id, t, rounds, t0: T0, replyTokens: REPLY_TOKENS, limit, quiet })
    const errors = []
    if (lockstep) {
      // Every round starts in all the tabs at once, and ends before the next begins.
      for (let r = 1; r <= rounds; r++) {
        const done = await Promise.allSettled(
          pages.map((p, t) => p.evaluate((a) => globalThis.__runOne(a), { ...args(t), r })),
        )
        for (const d of done) if (d.status === 'rejected') errors.push(String(d.reason))
      }
    } else {
      // Every tab runs all its rounds without waiting for the others.
      const done = await Promise.allSettled(
        pages.map((p, t) => p.evaluate(`(${runAll.toString()})(${JSON.stringify(args(t))})`)),
      )
      for (const d of done) if (d.status === 'rejected') errors.push(String(d.reason))
    }
    for (const e of errors) fail(`a save failed: ${e}`)

    // ---- what is stored
    const items = await listAll(pages[0], id)
    const chat = await call(pages[0], 'chats.get', { id })
    const contents = items.map((m) => m.json.content)
    const seen = new Map()
    for (const c of contents) seen.set(c, (seen.get(c) ?? 0) + 1)
    const expected = ['hello', 'Hi.']
    for (let t = 0; t < tabs; t++) {
      for (let r = 1; r <= rounds; r++) expected.push(`run ${t}.${r} asks`, `run ${t}.${r} answers`)
    }
    for (const c of expected) {
      const n = seen.get(c) ?? 0
      if (n !== 1) fail(`"${c}" is in the chat ${n} times`)
    }
    if (items.length !== expected.length) {
      fail(`the chat has ${items.length} messages, ${expected.length} were saved`)
    }
    // The order: by the turn's start, the user's message before its reply, each tab's own runs in
    // the order it made them.
    const startOf = (m) => m.json.startedAt ?? 0
    for (let i = 1; i < items.length; i++) {
      if (startOf(items[i]) < startOf(items[i - 1])) {
        fail(
          `message ${i} ("${contents[i]}") starts before the one above it ("${contents[i - 1]}")`,
        )
        break
      }
    }
    for (let t = 0; t < tabs; t++) {
      let last = -1
      for (let r = 1; r <= rounds; r++) {
        const u = contents.indexOf(`run ${t}.${r} asks`)
        const a = contents.indexOf(`run ${t}.${r} answers`)
        if (u < 0 || a < 0) continue
        if (a !== u + 1) fail(`run ${t}.${r}: the reply is not right after its question`)
        if (u < last) fail(`run ${t}.${r} is above run ${t}.${r - 1}`)
        last = u
      }
    }
    const ords = items.map((m) => m.ord)
    for (let i = 1; i < ords.length; i++) {
      if (!(ords[i] > ords[i - 1])) {
        fail(`positions are not increasing at ${i}: ${ords[i - 1]}, ${ords[i]}`)
        break
      }
    }
    const ids = new Set(items.map((m) => m.msgId))
    if (ids.size !== items.length) fail('two messages share an id')
    // The usage is the sum of every reply's.
    const replies = quiet ? 1 : 1 + tabs * rounds
    if (chat.usage?.totalTokens !== replies * REPLY_TOKENS) {
      fail(`usage ${JSON.stringify(chat.usage)}, expected ${replies * REPLY_TOKENS} tokens`)
    }
    // Every tab lists the same chat.
    for (let t = 1; t < tabs; t++) {
      const other = await listAll(pages[t], id)
      if (
        JSON.stringify(other.map((m) => [m.msgId, m.ord])) !==
        JSON.stringify(items.map((m) => [m.msgId, m.ord]))
      ) {
        fail(`tab ${t} lists another chat than tab 0`)
      }
    }
    // The tabs raced: some saves had to merge. (A run with no merge proves nothing.)
    const stats = await Promise.all(
      pages.map((p) =>
        p.evaluate(() => ({ saves: globalThis.__state.saves, merged: globalThis.__state.merged })),
      ),
    )
    const merged = stats.reduce((n, s) => n + s.merged, 0)
    const saves = stats.reduce((n, s) => n + s.saves, 0)
    if (merged === 0) fail('no save was merged: the tabs never raced, the check proved nothing')
    // Every tab heard every other tab's commits.
    let settled = false
    let heard = []
    let own = []
    for (let wait = 0; wait < 60 && !settled; wait++) {
      own = await Promise.all(
        pages.map(async (p) => JSON.parse(await p.evaluate(() => globalThis.__tab.own()))),
      )
      heard = await Promise.all(
        pages.map(async (p) => JSON.parse(await p.evaluate(() => globalThis.__tab.remote()))),
      )
      settled = pages.every(
        (_, i) => heard[i].length === own.reduce((n, o, j) => n + (j === i ? 0 : o.length), 0),
      )
      if (!settled) await new Promise((r) => setTimeout(r, 50))
    }
    if (!settled) {
      fail(
        `a tab did not hear the others: heard ${heard.map((h) => h.length)}, they committed ${own.map((o) => o.length)}`,
      )
    }
    const line = `${tabs} tabs x ${rounds} runs${lockstep ? ' in lockstep' : ''}: ${items.length} messages, ${saves} saves of which ${merged} merged`
    return { name, ok: failures.length === 0, failures, line }
  } finally {
    for (const p of pages) await p.evaluate(() => globalThis.__tab.close()).catch(() => {})
    await context.close()
  }
}

const scenarios = [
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
let failed = 0
for (const s of scenarios) {
  let r
  try {
    r = await scenario(s)
  } catch (e) {
    r = { name: s.name, ok: false, failures: [`the script failed: ${e?.stack ?? e}`], line: '' }
  }
  if (r.ok) console.log(`ok   ${r.name} - ${r.line}`)
  else {
    failed += 1
    console.log(`FAIL ${r.name} - ${r.line}`)
    for (const f of r.failures.slice(0, 12)) console.log(`       ${f}`)
  }
}
await browser.close()
console.log(`${scenarios.length - failed}/${scenarios.length} two-tab scenarios passed`)
process.exit(failed === 0 ? 0 : 1)
