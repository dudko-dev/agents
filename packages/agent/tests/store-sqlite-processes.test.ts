// Several processes on one database file: nothing is lost, nothing fails, the file stays whole -
// also when one of them is killed in the middle of its writes.
import assert from 'node:assert/strict'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import { openSqliteStore, type SqliteStore } from '../src/store-sqlite/index.ts'

const root = mkdtempSync(join(tmpdir(), 'store-processes-'))
test.after(() => rmSync(root, { recursive: true, force: true }))

const writer = fileURLToPath(new URL('./helpers/store-sqlite-writer.ts', import.meta.url))

interface Writer {
  child: ChildProcess
  ready: Promise<void>
  go: () => void
  ended: Promise<{ code: number | null; signal: string | null; out: string; err: string }>
}

const start = (path: string, name: string, turns: number): Writer => {
  const child = spawn(
    process.execPath,
    [
      '--experimental-strip-types',
      '--disable-warning=ExperimentalWarning',
      writer,
      path,
      name,
      String(turns),
    ],
    { stdio: ['pipe', 'pipe', 'pipe'] },
  )
  let out = ''
  let err = ''
  let opened: () => void
  const ready = new Promise<void>((resolve) => (opened = resolve))
  child.stdout!.on('data', (d) => {
    out += d
    if (out.includes('ready')) opened()
  })
  child.stderr!.on('data', (d) => (err += d))
  const ended = new Promise<Awaited<Writer['ended']>>((resolve) => {
    child.on('close', (code, signal) => {
      opened()
      resolve({ code, signal, out, err })
    })
  })
  return { child, ready, go: () => void child.stdin!.write('go\n'), ended }
}

const all = async <T>(store: SqliteStore, op: string, args: object): Promise<T[]> => {
  const items: T[] = []
  let cursor: string | undefined
  do {
    const page = await store.call<{ items: T[]; next?: string }>(op, {
      ...args,
      limit: 500,
      cursor,
    })
    items.push(...page.items)
    cursor = page.next
  } while (cursor !== undefined)
  return items
}

interface Message {
  json: { content: string }
}

// The database is whole, and everything that refers to bytes has them.
const checkWhole = async (path: string, store: SqliteStore): Promise<void> => {
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
  const db = new DatabaseSync(path)
  assert.deepEqual(
    db
      .prepare('PRAGMA integrity_check')
      .all()
      .map((r) => r.integrity_check),
    ['ok'],
  )
  const refs = db.prepare('SELECT DISTINCT sha256 FROM blob_refs').all()
  db.close()
  for (const { sha256 } of refs) {
    assert.ok(await store.call('blobs.get', { sha256: String(sha256) }), `no bytes of ${sha256}`)
  }
}

test('processes that open one new store together lose no write', async () => {
  const path = join(root, 'together', 'store.db')
  const names = ['a', 'b', 'c', 'd']
  const turns = 25
  const writers = names.map((name) => start(path, name, turns))
  await Promise.all(writers.map((w) => w.ready))
  for (const w of writers) w.go()
  for (const w of writers) {
    const { code, out, err } = await w.ended
    assert.equal(code, 0, err)
    assert.match(out, /done/)
  }
  const store = await openSqliteStore({ path })
  const expected = names.flatMap((n) => Array.from({ length: turns }, (_, i) => `${n}-${i}`)).sort()
  const session = await all<{ seq: number; json: { text: string } }>(store, 'session.read', {
    sessionId: 'shared',
  })
  assert.deepEqual(session.map((i) => i.json.text).sort(), expected)
  // They did write at the same time: in order of `seq`, the writer changes far more often than the
  // three times it would if they had taken turns as a whole.
  const writerOf = session.map((i) => i.json.text.split('-')[0])
  const switches = writerOf.filter((w, i) => i > 0 && w !== writerOf[i - 1]).length
  assert.ok(switches > 10, `${switches} switches between writers`)
  assert.deepEqual(
    session.map((i) => i.seq),
    expected.map((_, i) => i + 1),
  )
  const messages = await all<Message>(store, 'messages.list', { chatId: 'shared' })
  assert.deepEqual(messages.map((m) => m.json.content).sort(), expected)
  await checkWhole(path, store)
  await store.close()
})

test('a killed writer leaves a store that opens, is whole and takes writes', async () => {
  const path = join(root, 'killed', 'store.db')
  const survivor = start(path, 'survivor', 60)
  await survivor.ready
  survivor.go()
  for (let round = 0; round < 6; round += 1) {
    const victim = start(path, `victim${round}`, 1000)
    await victim.ready
    victim.go()
    await sleep(20 + round * 35)
    victim.child.kill('SIGKILL')
    const { signal } = await victim.ended
    assert.equal(signal, 'SIGKILL')
  }
  const { code, err } = await survivor.ended
  assert.equal(code, 0, err)
  const store = await openSqliteStore({ path })
  await checkWhole(path, store)
  const session = await all<{ seq: number; json: { text: string } }>(store, 'session.read', {
    sessionId: 'shared',
  })
  assert.deepEqual(
    session.map((i) => i.seq),
    session.map((_, i) => i + 1),
  )
  assert.equal(session.filter((i) => i.json.text.startsWith('survivor-')).length, 60)
  const messages = await all<Message>(store, 'messages.list', { chatId: 'shared' })
  assert.equal(messages.filter((m) => m.json.content.startsWith('survivor-')).length, 60)
  await store.call('kv.put', { ns: 'after', key: 'k', json: 1 })
  await store.close()
})

const visitor = fileURLToPath(new URL('./helpers/store-sqlite-visitor.ts', import.meta.url))

// Another process opens the store, writes `key` if given, and closes: as the last one to close, it
// would move the WAL into the database and delete it.
const visit = (path: string, key?: string): void => {
  execFileSync(
    process.execPath,
    [
      '--experimental-strip-types',
      '--disable-warning=ExperimentalWarning',
      visitor,
      path,
      ...(key === undefined ? [] : [key]),
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  )
}

const visitFromAThread = (path: string): Promise<void> =>
  new Promise((resolve, reject) => {
    const worker = new Worker(visitor, { workerData: { path } })
    worker.on('error', reject)
    worker.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`exit ${code}`))))
  })

// POSIX drops every lock a PROCESS holds on a file when it closes any descriptor of that file. An
// opening that read the database's header through the file system did that to a store already open
// here: the next process to close took itself for the last one and deleted a WAL that was in use,
// and what was written after it was lost. The SQLite of Node 22.13 shows it (CI runs this file on
// it too); newer ones hide it.
for (const [who, another] of [
  ['the same thread', async (path: string) => await openSqliteStore({ path })],
  ['a worker thread', async (path: string) => void (await visitFromAThread(path))],
] as const) {
  test(`an opening by ${who} leaves the open store its locks: no write is lost`, async () => {
    const path = join(root, `locks ${who}`, 'store.db')
    const first = await openSqliteStore({ path })
    const put = (key: string) => first.call('kv.put', { ns: 'visit', key, json: true })
    await put('before')
    const second = await another(path)
    visit(path)
    assert.ok(existsSync(`${path}-wal`), 'another process deleted the WAL that is in use')
    for (const key of ['a', 'b', 'c']) await put(key)
    visit(path, 'from-another-process')
    await put('later')
    await first.close()
    await second?.close()
    const again = await openSqliteStore({ path })
    const found = await all<{ key: string }>(again, 'kv.list', { ns: 'visit' })
    await again.close()
    assert.deepEqual(
      found.map((i) => i.key),
      ['a', 'b', 'before', 'c', 'from-another-process', 'later'],
    )
  })
}
