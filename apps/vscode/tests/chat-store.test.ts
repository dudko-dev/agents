// The chats in the extension's database (`src/chat-store.ts`): the move from the workspace state,
// what a turn and a deletion write, two windows on one file, and the ways the database can be
// unusable - then the old way goes on, and nothing is lost, doubled or brought back.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { createChatHistory, type SavedChat, type SavedTurn } from '../src/chat-history.ts'
import {
  CHAT_DB,
  STORE_LIMITS,
  chatWorkspaceOf,
  keepsChatDatabase,
  openChatStore,
  viewChats,
  type ChatStore,
  type StoredChatHistory,
} from '../src/chat-store.ts'
import { createLocalGateway, type TurnRunner } from '../src/gateway.ts'
import { chatWindow, memento, tick } from './helpers/chat-window.ts'
import { tempDir } from './helpers/fs-host.ts'

const skip = process.getBuiltinModule?.('node:sqlite') ? false : 'needs node:sqlite'

const turn = (input: string, text = `answer to ${input}`): SavedTurn => ({ input, text })

const sql = async (dir: string) => {
  const { DatabaseSync } = await import('node:sqlite')
  return new DatabaseSync(path.join(dir, CHAT_DB))
}

/** Every chat's turns, as the history lists and opens them. */
const everything = async (chats: StoredChatHistory) => {
  const out: Record<string, SavedTurn[]> = {}
  for (const c of await chats.list()) out[c.id] = (await chats.get(c.id))!.turns
  return out
}

/** The old way's value as the version before this one wrote it. */
const oldValue = async () => {
  const state = memento<SavedChat[]>()
  const old = createChatHistory(state, tick)
  await old.addTurn('first', turn('How is   the build\nmade?', 'With tsup.'))
  await old.addTurn('second', { input: 'Second', text: 'ok', historyText: 'ok\n[did: read_file]' })
  await old.addTurn('first', turn('again'))
  await old.addTurn('first', turn('again'))
  // Cut by the old cap in the middle of a surrogate pair, as that version could leave it.
  await old.addTurn('long', turn(`${'x'.repeat(19_998)}😀😀`, 'long'))
  return state.get() as SavedChat[]
}

test(
  'the move: the old chats at first use, read the same; the old value is left',
  { skip },
  async () => {
    const dir = await tempDir()
    const was = await oldValue()
    const w = chatWindow(dir)
    await w.state.set(was)
    const old = createChatHistory(memento<SavedChat[]>(was))
    assert.deepEqual(await w.chats.list(), old.list())
    for (const { id } of old.list())
      assert.deepEqual((await w.chats.get(id))!.turns, old.get(id)!.turns)
    assert.deepEqual(w.state.get(), was, 'not deleted, not rewritten')
    assert.deepEqual(w.warnings, [])
    await w.chats.close()
    // Another start: nothing again.
    const again = chatWindow(dir)
    await again.state.set(was)
    assert.deepEqual(await again.chats.list(), old.list())
    assert.equal((await again.chats.get('first'))!.turns.length, 3)
    await again.chats.close()
  },
)

test('the move: values out of shape or out of range do not stop it', { skip }, async () => {
  const raw = [
    {
      id: 'a',
      title: 'Zero \u0000 and\nlines \ud800',
      updatedAt: 1500.7,
      turns: [
        { input: 'q\ud800', text: 'a'.repeat(STORE_LIMITS.textChars + 10), historyText: '' },
        { input: 1 },
        null,
        { input: 'q2', text: 't2', historyText: 't2' },
      ],
    },
    { id: 'a', title: 'twice', updatedAt: 10, turns: [] },
    { id: 'empty', title: 'Empty', updatedAt: -5, turns: [] },
    { id: 'far', title: '', updatedAt: 1e300, turns: [{ input: '', text: '' }] },
    { id: 'bad id!', title: 'x', updatedAt: 1, turns: [] },
    { id: 'no-title', updatedAt: 1, turns: [] },
    'junk',
    null,
  ]
  const dir = await tempDir()
  const w = chatWindow(dir)
  await w.state.set(raw as unknown as SavedChat[])
  assert.deepEqual(
    (await w.chats.list()).map((c) => [c.id, c.title, c.turns]),
    [
      ['far', '', 1],
      ['a', 'Zero   and lines \ufffd', 2],
      ['empty', 'Empty', 0],
    ],
  )
  const [first, second] = (await w.chats.get('a'))!.turns
  assert.equal(first!.input, 'q\ud800')
  assert.equal(first!.text.length, STORE_LIMITS.textChars)
  assert.equal(first!.historyText, undefined)
  assert.deepEqual(second, { input: 'q2', text: 't2' })
  assert.deepEqual(w.warnings, [])
  await w.chats.close()
})

test(
  'guard: a move cut off at any call is made again - nothing lost, doubled or brought back',
  { skip },
  async () => {
    const was = await oldValue()
    let cuts = 0
    for (let after = 0; ; after += 1) {
      const dir = await tempDir()
      let calls = 0
      let cut = false
      const open = async (): Promise<ChatStore> => {
        const real = (await openChatStore(dir, undefined))!
        return {
          call: <T>(op: string, args?: Record<string, unknown>) => {
            calls += 1
            if (calls <= after) return real.call<T>(op, args)
            cut = true
            return Promise.reject(new Error('interrupted'))
          },
          close: () => real.close(),
        }
      }
      const first = chatWindow(dir, { open })
      await first.state.set(was)
      // What the same actions make of the old value alone: what must be there in the end.
      const model = createChatHistory(memento<SavedChat[]>(was), tick)
      for (const h of [first.chats, model]) {
        await h.addTurn('first', turn('in between'))
        await h.addTurn('new', turn('made in between'))
        await h.remove('second')
      }
      await first.chats.close()
      assert.equal(first.warnings.length, cut ? 1 : 0, `said once (cut after ${after})`)

      const next = chatWindow(dir)
      await next.state.set(first.state.get() as SavedChat[])
      await next.deletions.set((first.deletions.get() ?? []) as string[])
      const expected = Object.fromEntries(model.list().map((c) => [c.id, model.get(c.id)!.turns]))
      assert.deepEqual(await everything(next.chats), expected, `cut after ${after} calls`)
      assert.deepEqual(next.warnings, [])
      await next.chats.close()
      if (!cut) break
      cuts += 1
    }
    assert.ok(cuts > 15, `every call of a move was cut (${cuts})`)
  },
)

test(
  'what the old way took after the move is added; what the limit dropped stays dropped',
  { skip },
  async () => {
    const dir = await tempDir()
    const limits = { turns: 3 }
    const state = memento<SavedChat[]>()
    const old = createChatHistory(state, tick)
    await old.addTurn('a', turn('one'))
    await old.addTurn('a', turn('two'))
    const first = chatWindow(dir, { limits })
    await first.state.set(state.get() as SavedChat[])
    for (const q of ['three', 'four', 'five']) await first.chats.addTurn('a', turn(q))
    await first.chats.close()
    // An older version of the extension (or a start without the database) writes the old value.
    await old.addTurn('a', turn('six'))
    const next = chatWindow(dir, { limits })
    await next.state.set(state.get() as SavedChat[])
    assert.deepEqual(
      (await next.chats.get('a'))!.turns.map((t) => t.input),
      ['four', 'five', 'six'],
    )
    assert.deepEqual(next.warnings, [])
    await next.chats.close()
  },
)

test('a turn adds its messages and leaves the rest of the file as it was', { skip }, async () => {
  const dir = await tempDir()
  const w = chatWindow(dir)
  await w.chats.addTurn('a', turn('one'))
  await w.chats.addTurn('a', turn('two'))
  await w.chats.addTurn('b', turn('other'))
  const rows = async () => {
    const db = await sql(dir)
    const all = db
      .prepare('SELECT chat_id, msg_id, change_seq FROM messages ORDER BY chat_id, ord')
      .all()
      .map((r) => `${r.chat_id}/${r.msg_id}@${r.change_seq}`)
    db.close()
    return all
  }
  const before = await rows()
  await w.chats.addTurn('a', turn('three'))
  const after = await rows()
  assert.equal(after.length, before.length + 2)
  assert.deepEqual(
    after.filter((r) => before.includes(r)),
    before,
  )
  assert.deepEqual(
    (await w.chats.list()).map((c) => [c.id, c.title, c.turns]),
    [
      ['a', 'one', 3],
      ['b', 'other', 1],
    ],
  )
  await w.chats.close()
})

test('two windows write one file at once', { skip }, async () => {
  const dir = await tempDir()
  const program = fileURLToPath(new URL('./helpers/chat-window.ts', import.meta.url))
  const window = (name: string) =>
    promisify(execFile)(process.execPath, [
      '--experimental-strip-types',
      '--disable-warning=ExperimentalWarning',
      program,
      dir,
      name,
    ])
  await Promise.all([window('one'), window('two')])
  const w = chatWindow(dir)
  const all = await everything(w.chats)
  for (const name of ['one', 'two']) {
    const asked = Array.from({ length: 25 }, (_, i) => `${name} ${i}`)
    assert.deepEqual(
      all[`own-${name}`]!.map((t) => t.input),
      asked,
    )
    assert.deepEqual(
      all['shared']!.map((t) => t.input).filter((t) => t.startsWith(name)),
      asked,
    )
  }
  assert.equal(all['shared']!.length, 50)
  await w.chats.close()
})

test('guard: a chat deleted by another window stays deleted', { skip }, async () => {
  const dir = await tempDir()
  const here = chatWindow(dir)
  const there = chatWindow(dir)
  await here.chats.addTurn('made-here', turn('q'))
  await there.chats.addTurn('opened-here', turn('q'))
  assert.ok(await here.chats.get('opened-here'))
  await there.chats.remove('made-here')
  await there.chats.remove('opened-here')
  await here.chats.addTurn('made-here', turn('late'))
  await here.chats.addTurn('opened-here', turn('late'))
  assert.deepEqual(await here.chats.list(), [])
  assert.deepEqual(await there.chats.list(), [])
  // Nor does a later start of a window whose old value still holds it.
  await here.chats.close()
  await there.chats.close()
})

test(
  'guard: deleted elsewhere, it goes from this window old value and does not come back',
  { skip },
  async () => {
    const dir = await tempDir()
    const was = await oldValue()
    const one = chatWindow(dir)
    await one.state.set(was)
    await one.chats.list()
    await one.chats.close()
    const other = chatWindow(dir)
    await other.chats.remove('second')
    await other.chats.close()
    const later = chatWindow(dir)
    await later.state.set(was)
    assert.deepEqual(
      (await later.chats.list()).map((c) => c.id),
      ['long', 'first'],
    )
    assert.ok(!JSON.stringify(later.state.get()).includes('[did: read_file]'))
    await later.chats.close()
  },
)

const eventually = async (done: () => Promise<boolean>) => {
  const end = Date.now() + 10_000
  while (!(await done())) {
    assert.ok(Date.now() < end, 'timed out')
    await new Promise((r) => setTimeout(r, 5))
  }
}

/** A gateway whose turns wait until released (or stopped). */
const heldGateway = (chats: StoredChatHistory) => {
  let release = () => {}
  let started = 0
  const runTurn: TurnRunner = (t) =>
    new Promise((resolve, reject) => {
      started += 1
      release = () => resolve({ text: `answer to ${t.input}` })
      t.signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true })
    })
  const gateway = createLocalGateway({
    runTurn,
    onTurnEnded: (id, ended) => void chats.addTurn(id, ended),
  })
  const post = async (url: string, body: unknown) =>
    (await gateway
      .handle(new Request(`http://bridge${url}`, { method: 'POST', body: JSON.stringify(body) }))
      .then((r) => r.json())) as { sessionId: string }
  const status = async (id: string) =>
    (
      (await (await gateway.handle(new Request(`http://bridge/sessions/${id}`))).json()) as {
        status: string
      }
    ).status
  return { gateway, post, status, release: () => release(), started: () => started }
}

test('guard: a chat deleted while its turn runs is not made again when the turn ends', async () => {
  for (const database of skip ? [false] : [true, false]) {
    const dir = await tempDir()
    const w = chatWindow(dir, database ? {} : { open: async () => undefined })
    const g = heldGateway(w.chats)
    const view = viewChats(w.chats, g.gateway)
    const { sessionId: id } = await g.post('/sessions', { message: 'one' })
    await eventually(async () => g.started() === 1)
    g.release()
    await eventually(async () => (await view.list()).items.length === 1)
    await g.post(`/sessions/${id}/messages`, { text: 'two' })
    await eventually(async () => g.started() === 2)
    await view.remove(id)
    // Its turn is stopped, and what ended is not kept.
    await eventually(async () => (await g.status(id)) === 'idle')
    assert.deepEqual((await view.list()).items, [], database ? 'database' : 'workspace state')
    assert.equal(await view.open('unknown'), undefined)
    g.gateway.close()
    await w.chats.close()
  }
})

test('guard: deleted by another window while its turn runs: not made again', { skip }, async () => {
  const dir = await tempDir()
  const here = chatWindow(dir)
  const there = chatWindow(dir)
  const g = heldGateway(here.chats)
  const { sessionId: id } = await g.post('/sessions', { message: 'one' })
  await eventually(async () => g.started() === 1)
  g.release()
  await eventually(async () => (await here.chats.list()).length === 1)
  await g.post(`/sessions/${id}/messages`, { text: 'two' })
  await eventually(async () => g.started() === 2)
  await there.chats.remove(id)
  g.release()
  await eventually(async () => (await g.status(id)) === 'idle')
  assert.deepEqual(await here.chats.list(), [])
  g.gateway.close()
  await here.chats.close()
  await there.chats.close()
})

test(
  'a stopped turn and a failed one are kept, with the agent history text',
  { skip },
  async () => {
    const dir = await tempDir()
    const w = chatWindow(dir)
    const runTurn: TurnRunner = (t) =>
      t.input === 'fail'
        ? Promise.reject(new Error('the provider said no'))
        : new Promise((resolve) => {
            t.signal.addEventListener('abort', () =>
              resolve({ text: 'late', actionRecord: '[done: read_file]' }),
            )
          })
    const gateway = createLocalGateway({
      runTurn,
      onTurnEnded: (id, ended) => void w.chats.addTurn(id, ended),
    })
    const post = async (url: string, body: unknown) =>
      (await gateway
        .handle(new Request(`http://bridge${url}`, { method: 'POST', body: JSON.stringify(body) }))
        .then((r) => r.json())) as { sessionId: string }
    const { sessionId: id } = await post('/sessions', { message: 'fail' })
    await eventually(async () => (await w.chats.list()).length === 1)
    await post(`/sessions/${id}/messages`, { text: 'stop me' })
    await new Promise((r) => setTimeout(r, 20))
    await post(`/sessions/${id}/stop`, {})
    await eventually(async () => (await w.chats.list())[0]!.turns === 2)
    const [failed, stopped] = (await w.chats.get(id))!.turns
    assert.match(failed!.text, /run failed/)
    assert.equal(stopped!.input, 'stop me')
    assert.match(stopped!.text, /run was stopped/)
    assert.match(stopped!.historyText!, /\[done: read_file\]/)
    gateway.close()
    await w.chats.close()
  },
)

test(
  'delete and clear take the rows and the text out of the file and the old value',
  { skip },
  async () => {
    const dir = await tempDir()
    const w = chatWindow(dir)
    await w.state.set([
      { id: 'gone', title: 'MARKER-title', updatedAt: 5, turns: [turn('MARKER-q', 'MARKER-a')] },
    ])
    await w.chats.addTurn('gone', { input: 'MARKER-2', text: 'MARKER-3', historyText: 'MARKER-4' })
    await w.chats.addTurn('kept', turn('stays'))
    await w.chats.remove('gone')
    const held = async () => {
      const files = await readdir(dir)
      return Buffer.concat(await Promise.all(files.map((f) => readFile(path.join(dir, f)))))
    }
    const db = await sql(dir)
    assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM chats WHERE id = 'gone'`).get()!.n, 0)
    assert.equal(
      db.prepare(`SELECT COUNT(*) AS n FROM messages WHERE chat_id = 'gone'`).get()!.n,
      0,
    )
    db.close()
    assert.deepEqual(w.state.get(), [])
    await w.chats.close()
    assert.ok(!(await held()).includes('MARKER'), 'no text of it left in the file')

    const again = chatWindow(dir)
    await again.chats.clear()
    await again.chats.close()
    assert.ok(!(await held()).includes('stays'))
  },
)

test(
  'the limits: the oldest turns of a chat go, and the oldest chat of a workspace',
  { skip },
  async () => {
    const dir = await tempDir()
    const w = chatWindow(dir, { limits: { turns: 3, chats: 2 } })
    for (let i = 0; i < 6; i += 1) await w.chats.addTurn('a', turn(`q${i}`))
    assert.deepEqual(
      (await w.chats.get('a'))!.turns.map((t) => t.input),
      ['q3', 'q4', 'q5'],
    )
    assert.equal((await w.chats.list())[0]!.title, 'q0', 'the title stays')
    await w.chats.addTurn('b', turn('b'))
    await w.chats.addTurn('c', turn('c'))
    assert.deepEqual(
      (await w.chats.list()).map((c) => c.id),
      ['c', 'b'],
    )
    assert.deepEqual(w.warnings, [])
    await w.chats.close()
  },
)

test('the chats of a workspace are its own; its key is stable', { skip }, async () => {
  const dir = await tempDir()
  const one = chatWindow(dir, { workspace: chatWorkspaceOf('file:///one', memento<string>()) })
  const two = chatWindow(dir, { workspace: chatWorkspaceOf('file:///two', memento<string>()) })
  await one.chats.addTurn('a', turn('of one'))
  await two.chats.addTurn('b', turn('of two'))
  assert.deepEqual(
    (await one.chats.list()).map((c) => c.id),
    ['a'],
  )
  assert.equal(await two.chats.get('a'), undefined)
  await two.chats.remove('a')
  assert.ok(await one.chats.get('a'), 'not another workspace to delete')
  await one.chats.close()
  await two.chats.close()

  const kept = memento<string>()
  const key = chatWorkspaceOf('file:///one', kept)
  assert.match(key, /^ws-[0-9a-f]{32}$/)
  assert.equal(chatWorkspaceOf('file:///one', memento<string>()), key)
  // The workspace state comes along when the folder becomes a workspace: so does the key.
  assert.equal(chatWorkspaceOf('untitled:/two-folders', kept), key)
  const none = memento<string>()
  assert.equal(chatWorkspaceOf(undefined, none), 'no-folder')
  assert.equal(none.get(), undefined)
})

test('no node:sqlite: the old way, said by nothing, no file made', async () => {
  const dir = await tempDir()
  const real = process.getBuiltinModule
  process.getBuiltinModule = ((id: string) =>
    id === 'node:sqlite' ? undefined : real.call(process, id)) as typeof real
  try {
    const w = chatWindow(dir)
    await w.chats.addTurn('a', turn('one'))
    await w.chats.addTurn('b', turn('two'))
    await w.chats.remove('b')
    await w.chats.addTurn('b', turn('late'))
    assert.deepEqual(
      (await w.chats.list()).map((c) => c.id),
      ['a'],
    )
    assert.deepEqual((await w.chats.get('a'))!.turns, [turn('one')])
    assert.deepEqual(w.warnings, [])
    assert.deepEqual(await readdir(dir), [])
    await w.chats.close()
  } finally {
    process.getBuiltinModule = real
  }
})

test('guard: in a container the old way, and no file there: a rebuild would take it', async () => {
  // The remotes that are inside a container, and the others.
  const containers = ['dev-container', 'attached-container', 'k8s-container', 'apple-container']
  const inside = [...containers, 'exec', 'codespaces']
  for (const name of inside) assert.equal(keepsChatDatabase(name), false, name)
  for (const name of [undefined, 'ssh-remote', 'wsl', 'tunnel'])
    assert.equal(keepsChatDatabase(name), true, String(name))
  const dir = await tempDir()
  const w = chatWindow(dir, { open: () => openChatStore(dir, 'dev-container') })
  await w.chats.addTurn('a', turn('one'))
  assert.deepEqual((await w.chats.get('a'))!.turns, [turn('one')])
  assert.equal((w.state.get() as SavedChat[]).length, 1)
  assert.deepEqual(w.warnings, [])
  assert.deepEqual(await readdir(dir), [])
  await w.chats.close()
})

test(
  'guard: a damaged file is said once, left as it is, and the chat goes on',
  { skip },
  async () => {
    const noise = await tempDir()
    await writeFile(path.join(noise, CHAT_DB), 'not a database. '.repeat(1000))
    // A database whose pages past the first are noise: it opens, and fails when read.
    const pages = await tempDir()
    const full = chatWindow(pages)
    for (let i = 0; i < 20; i += 1)
      await full.chats.addTurn(`c${i}`, turn(`q${i}`, 'x'.repeat(3000)))
    await full.chats.close()
    const bytes = await readFile(path.join(pages, CHAT_DB))
    bytes.fill(0xab, 4096)
    await writeFile(path.join(pages, CHAT_DB), bytes)

    for (const dir of [noise, pages]) {
      const before = await readFile(path.join(dir, CHAT_DB))
      const w = chatWindow(dir)
      await w.state.set([{ id: 'old', title: 'old', updatedAt: 1, turns: [turn('old')] }])
      await w.chats.addTurn('a', turn('one'))
      await w.chats.addTurn('a', turn('two'))
      assert.deepEqual(
        (await w.chats.list()).map((c) => [c.id, c.turns]),
        [
          ['a', 2],
          ['old', 1],
        ],
      )
      assert.equal(w.warnings.length, 1)
      await w.chats.close()
      assert.deepEqual(await readFile(path.join(dir, CHAT_DB)), before)
    }
  },
)

test(
  'a locked database: the old way, and what was made then is there at the next start',
  { skip },
  async () => {
    const dir = await tempDir()
    const start = chatWindow(dir)
    await start.chats.addTurn('a', turn('before'))
    await start.chats.close()
    const other = await sql(dir)
    other.exec('BEGIN EXCLUSIVE')
    const locked = chatWindow(dir, { open: () => openChatStore(dir, undefined, 200) })
    await locked.chats.addTurn('a', turn('while locked'))
    await locked.chats.addTurn('b', turn('new while locked'))
    assert.equal(locked.warnings.length, 1)
    assert.equal((await locked.chats.list()).length, 2)
    other.exec('ROLLBACK')
    other.close()
    await locked.chats.close()
    const next = chatWindow(dir)
    await next.state.set(locked.state.get() as SavedChat[])
    assert.deepEqual(await everything(next.chats), {
      a: [turn('before'), turn('while locked')],
      b: [turn('new while locked')],
    })
    assert.equal((await next.chats.list()).find((c) => c.id === 'a')!.title, 'before')
    await next.chats.close()
  },
)
