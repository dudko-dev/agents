// The rules of the SQLite store that the shared scenarios cannot see: the file on disk, another
// connection, what Node does to a string, a closed or damaged store. Each rule has a mutation check
// (MAINTAINERS.md, "SQLite store").
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { syncBuiltinESMExports } from 'node:module'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  truncateSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { mock, test } from 'node:test'
import { StoreCore } from '../src/store-sqlite/core.ts'
import { ownerDirName } from '../src/store-sqlite/blob-files.ts'
import {
  openSqliteStore,
  StorageError,
  type SqliteStore,
  type StorageNotice,
} from '../src/store-sqlite/index.ts'
import { coreOptions, Store, type MaintenanceOptions } from '../src/store-sqlite/store.ts'
import type { DatabaseSync } from 'node:sqlite'

const root = mkdtempSync(join(tmpdir(), 'store-guards-'))
let made = 0
const newPath = (): string => join(root, `s${(made += 1)}`, 'store.db')

test.after(() => rmSync(root, { recursive: true, force: true }))

const raw = (path: string): DatabaseSync => {
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
  const db = new DatabaseSync(path)
  db.exec('PRAGMA busy_timeout = 5000')
  return db
}

/** A store with timers of the test's choosing. */
const open = async (
  path: string,
  maintenance: MaintenanceOptions = { walTruncateMs: false, scrubAfterMs: false },
  busyTimeoutMs?: number,
): Promise<Store> => {
  const { options } = coreOptions({ path, busyTimeoutMs })
  return new Store(await StoreCore.open(path, options), maintenance)
}

const rejects = (promise: Promise<unknown>, code: string, message?: RegExp): Promise<void> =>
  assert.rejects(promise, (e) => {
    assert.ok(e instanceof StorageError, String(e))
    assert.equal(e.code, code, e.message)
    if (message) assert.match(e.message, message)
    return true
  })

const chat = (id: string, more: Record<string, unknown> = {}) => ({
  id,
  title: 't',
  createdAt: 1,
  contentAt: 2,
  ...more,
})

const items = async (store: SqliteStore, op: string, args: Record<string, unknown> = {}) =>
  (await store.call<{ items: Record<string, unknown>[] }>(op, args)).items

const sha = (data: Buffer): string => createHash('sha256').update(data).digest('hex')

// ---- the file

test('the database is in WAL mode and syncs every commit', async () => {
  const path = newPath()
  const store = await open(path)
  const other = raw(path)
  assert.equal(other.prepare('PRAGMA journal_mode').get()?.journal_mode, 'wal')
  assert.equal(store.core.db.pragma('synchronous'), 2)
  assert.equal(store.core.db.pragma('secure_delete'), 1)
  other.close()
  await store.close()
})

test('what was deleted is not left in the file', async () => {
  const path = newPath()
  const store = await open(path)
  // Longer than a page: the value has overflow pages of its own, which a delete must zero.
  const secret = 'SECRET-OF-A-DELETED-CHAT-'.repeat(2000)
  await store.call('chats.put', chat('a'))
  await store.call('messages.put', {
    chatId: 'a',
    msgId: 'm',
    ord: 1,
    json: { id: 'm', content: secret },
    contentAt: 2,
  })
  await store.call('chats.delete', { id: 'a' })
  await store.close()
  assert.ok(!readFileSync(path).includes('SECRET-OF-A-DELETED'))
  assert.ok(!existsSync(`${path}-wal`) || statSync(`${path}-wal`).size === 0)
})

test('a quiet store cuts its WAL to nothing, and waits for a reader that is in the way', async () => {
  const path = newPath()
  const store = await open(path, { walTruncateMs: 30, scrubAfterMs: false })
  // The timer of the opening has been and gone: the calls arm it from here on.
  await sleep(100)
  await store.call('chats.put', chat('0'))
  const first = Date.now() + 5000
  while (statSync(`${path}-wal`).size > 0 && Date.now() < first) await sleep(20)
  assert.equal(statSync(`${path}-wal`).size, 0)
  const reader = raw(path)
  reader.exec('BEGIN')
  reader.prepare('SELECT COUNT(*) FROM chats').get()
  await store.call('chats.put', chat('a'))
  await sleep(150)
  assert.ok(statSync(`${path}-wal`).size > 0, 'a reader holds the WAL')
  reader.exec('COMMIT')
  const until = Date.now() + 5000
  while (statSync(`${path}-wal`).size > 0 && Date.now() < until) await sleep(20)
  assert.equal(statSync(`${path}-wal`).size, 0)
  reader.close()
  await store.close()
})

test('close cuts the WAL, also while another connection is open', async () => {
  const path = newPath()
  const store = await open(path)
  const other = raw(path)
  other.prepare('SELECT COUNT(*) FROM chats').get()
  await store.call('chats.put', chat('a'))
  assert.ok(statSync(`${path}-wal`).size > 0)
  await store.close()
  assert.equal(statSync(`${path}-wal`).size, 0)
  other.close()
})

test('the public store cuts the WAL two seconds after the last call', async () => {
  const path = newPath()
  const store = await openSqliteStore({ path })
  await store.call('chats.put', chat('a'))
  assert.ok(statSync(`${path}-wal`).size > 0)
  await sleep(2600)
  assert.equal(statSync(`${path}-wal`).size, 0)
  await store.close()
})

test('tombstones of an earlier release are scrubbed after opening, batch after batch', async () => {
  const path = newPath()
  const first = await open(path)
  const db = raw(path)
  const put = db.prepare(
    'INSERT INTO kv (owner_id, ns, key, json, legacy_key, change_seq, updated_at, deleted_at) ' +
      "VALUES ('local', 'n', ?, '\"still here\"', NULL, 1, 1, 1)",
  )
  for (let i = 0; i < 1200; i += 1) put.run(`k${i}`)
  await first.close()
  const store = await open(path, { walTruncateMs: false, scrubAfterMs: 10 })
  const left = () =>
    db.prepare('SELECT COUNT(*) AS n FROM kv WHERE json = \'"still here"\'').get()?.n
  const until = Date.now() + 5000
  while (left() !== 0 && Date.now() < until) await sleep(10)
  assert.equal(left(), 0)
  db.close()
  await store.close()
})

test('a store of a newer schema is refused and not touched', async () => {
  const path = newPath()
  await (await open(path)).close()
  const db = raw(path)
  db.exec("UPDATE meta SET value = '2' WHERE key = 'schema_version'")
  db.exec('PRAGMA user_version = 2')
  db.exec('PRAGMA journal_mode = DELETE')
  db.close()
  const before = readFileSync(path)
  await rejects(openSqliteStore({ path }), 'schema_too_new', /version 2/)
  assert.ok(readFileSync(path).equals(before), 'the file changed')
  assert.deepEqual(readdirSync(join(path, '..')), ['store.db'])
})

test('a newer store that a crash left with a WAL is refused without recovering it', async () => {
  const path = newPath()
  await (await open(path)).close()
  const newer = raw(path)
  newer.exec('PRAGMA user_version = 7')
  newer.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  newer.exec('PRAGMA wal_autocheckpoint = 0')
  newer.exec("INSERT INTO owner_state (owner_id, change_seq) VALUES ('later', 1)")
  // The files as a killed process of the newer release would leave them.
  const image = newPath()
  mkdirSync(dirname(image), { recursive: true })
  copyFileSync(path, image)
  copyFileSync(`${path}-wal`, `${image}-wal`)
  newer.close()
  const database = readFileSync(image)
  const wal = readFileSync(`${image}-wal`)
  assert.ok(wal.length > 0)

  await rejects(openSqliteStore({ path: image }), 'schema_too_new', /version 7/)
  // Opening it for writing would recover the WAL, and closing would checkpoint it into the file.
  // What a reader of a WAL adds is the index beside it (`-shm`), which holds nothing of the store.
  assert.deepEqual(
    readdirSync(dirname(image)).filter((f) => f !== 'store.db-shm'),
    ['store.db', 'store.db-wal'],
  )
  assert.ok(readFileSync(image).equals(database), 'the database changed')
  assert.ok(readFileSync(`${image}-wal`).equals(wal), 'the WAL changed')
})

// Said by the header or by `meta`, a newer version may be in the WAL alone.
for (const [by, move] of [
  ['the header', 'PRAGMA user_version = 7'],
  ['meta', "UPDATE meta SET value = '7' WHERE key = 'schema_version'"],
] as const) {
  test(`a newer version that only the WAL holds in ${by}, or closed, is refused untouched`, async () => {
    const path = newPath()
    await (await open(path)).close()
    const newer = raw(path)
    newer.exec('PRAGMA wal_autocheckpoint = 0')
    newer.exec(move)
    const image = newPath()
    mkdirSync(dirname(image), { recursive: true })
    copyFileSync(path, image)
    copyFileSync(`${path}-wal`, `${image}-wal`)
    newer.close()
    const database = readFileSync(image)
    const wal = readFileSync(`${image}-wal`)
    await rejects(openSqliteStore({ path: image }), 'schema_too_new', /version 7/)
    assert.ok(readFileSync(image).equals(database), 'the database changed')
    assert.ok(readFileSync(`${image}-wal`).equals(wal), 'the WAL changed')

    // Closed cleanly (the last close moved the WAL in and removed it).
    const closed = readFileSync(path)
    await rejects(openSqliteStore({ path }), 'schema_too_new', /version 7/)
    assert.ok(readFileSync(path).equals(closed), 'the database changed')
    assert.equal(statSync(`${path}-wal`, { throwIfNoEntry: false })?.size ?? 0, 0)
  })
}

test('a store with the journal of a write a crash cut is opened and rolled back', async () => {
  const path = newPath()
  await (await open(path)).close()
  const db = raw(path)
  db.exec('PRAGMA journal_mode = DELETE')
  db.exec('CREATE TABLE filler (x)')
  db.exec('PRAGMA cache_size = 1')
  db.exec('BEGIN')
  const insert = db.prepare('INSERT INTO filler VALUES (randomblob(1000))')
  for (let i = 0; i < 500; i += 1) insert.run()
  // As a killed process leaves them: pages of the unfinished write in the file, a journal beside.
  const image = newPath()
  mkdirSync(dirname(image), { recursive: true })
  copyFileSync(path, image)
  copyFileSync(`${path}-journal`, `${image}-journal`)
  db.exec('ROLLBACK')
  db.close()

  const store = await open(image)
  assert.deepEqual(await store.call('store.info'), { schemaVersion: 1 })
  await store.close()
  const after = raw(image)
  assert.equal(after.prepare('SELECT count(*) AS n FROM filler').get()?.n, 0)
  after.close()
})

// The read-only check cannot read behind such a journal, so the writing connection must judge.
test('a newer store behind the journal of a crash is refused before WAL is set', async () => {
  const path = newPath()
  await (await open(path)).close()
  const db = raw(path)
  db.exec('PRAGMA journal_mode = DELETE')
  db.exec("UPDATE meta SET value = '7' WHERE key = 'schema_version'")
  db.exec('PRAGMA user_version = 7')
  db.exec('CREATE TABLE filler (x)')
  db.exec('PRAGMA cache_size = 1')
  db.exec('BEGIN')
  const insert = db.prepare('INSERT INTO filler VALUES (randomblob(1000))')
  for (let i = 0; i < 500; i += 1) insert.run()
  const image = newPath()
  mkdirSync(dirname(image), { recursive: true })
  copyFileSync(path, image)
  copyFileSync(`${path}-journal`, `${image}-journal`)
  db.exec('ROLLBACK')
  db.close()

  await rejects(openSqliteStore({ path: image }), 'schema_too_new', /version 7/)
  // Bytes 18 and 19 of the header: 1 is a rollback journal, 2 is WAL.
  assert.deepEqual([...readFileSync(image).subarray(18, 20)], [1, 1])
})

test('the database and the files beside it are opened by SQLite alone', async () => {
  const path = newPath()
  await (await open(path)).close()
  const fs = process.getBuiltinModule('node:fs')
  const seen: string[] = []
  const names = ['openSync', 'open', 'readFileSync', 'readFile', 'copyFileSync'] as const
  for (const name of names) {
    const real = fs[name] as (...args: unknown[]) => unknown
    mock.method(fs, name, (...args: unknown[]) => {
      seen.push(String(args[0]))
      return real(...args)
    })
  }
  syncBuiltinESMExports()
  try {
    const store = await open(path)
    const second = await open(path)
    await store.call('store.reopen')
    await store.call('chats.put', chat('a'))
    await second.close()
    await store.close()
  } finally {
    mock.restoreAll()
    syncBuiltinESMExports()
  }
  assert.deepEqual(
    seen.filter((f) => [path, `${path}-wal`, `${path}-shm`, `${path}-journal`].includes(f)),
    [],
  )
})

test('a newer version that only meta says is refused too', async () => {
  const path = newPath()
  await (await open(path)).close()
  const db = raw(path)
  db.exec("UPDATE meta SET value = '7' WHERE key = 'schema_version'")
  db.exec('PRAGMA journal_mode = DELETE')
  db.close()
  const before = readFileSync(path)
  await rejects(openSqliteStore({ path }), 'schema_too_new', /version 7/)
  assert.ok(readFileSync(path).equals(before), 'the file changed')
})

test('a store another process has moved on refuses every write and call from then on', async () => {
  const path = newPath()
  const store = await open(path)
  await store.call('chats.put', chat('a'))
  const db = raw(path)
  db.exec('PRAGMA user_version = 2')
  await rejects(store.call('chats.rename', { id: 'a', title: 'x' }), 'schema_too_new')
  await rejects(store.call('chats.get', { id: 'a' }), 'schema_too_new')
  assert.equal(db.prepare('SELECT title FROM chats').get()?.title, 't')
  // Nor does closing write to it: the WAL stays for the release that knows it.
  await store.close()
  assert.ok(statSync(`${path}-wal`).size > 0)
  db.close()
})

test('a file that is not a database, or not a store, is store_unusable and left as it is', async () => {
  const path = newPath()
  await (await open(path)).close()
  writeFileSync(path, 'this is not a database '.repeat(500))
  const before = readFileSync(path)
  await rejects(openSqliteStore({ path }), 'store_unusable')
  assert.ok(readFileSync(path).equals(before))

  const corrupt = newPath()
  await (await open(corrupt)).close()
  const db = raw(corrupt)
  db.exec("UPDATE meta SET value = 'one' WHERE key = 'schema_version'")
  db.close()
  await rejects(openSqliteStore({ path: corrupt }), 'store_unusable', /not a number/)
})

test('a path that is not a file is refused before anything is made', async () => {
  for (const path of ['', ':memory:', undefined as unknown as string]) {
    await rejects(openSqliteStore({ path }), 'invalid_argument')
  }
})

// ---- strings

test('a NUL or a leading BOM in a text comes back whole', async () => {
  const store = await open(newPath())
  const title = '\uFEFFbefore\u0000after'
  const legacyKey = 'old\u0000key'
  await store.call('chats.put', chat('old%00key', { title, legacyKey }))
  const got = await store.call<Record<string, unknown>>('chats.get', { id: 'old%00key' })
  assert.equal(got.title, title)
  assert.equal(got.legacyKey, legacyKey)
  assert.equal((await items(store, 'chats.list'))[0]!.title, title)

  const text = 'one\u0000two'
  await store.call('search.putDoc', {
    key: 'd',
    kind: 'file',
    stamp: text,
    chunks: [{ text, terms: text, textHash: 'h' }],
  })
  assert.deepEqual(await items(store, 'search.docs'), [{ key: 'd', kind: 'file', stamp: text }])
  const [chunk] = await items(store, 'search.chunks', { doc: 'd' })
  assert.equal(chunk!.text, text)
  assert.equal(chunk!.terms, text)
  await store.call('vectors.setModel', { model: text })
  assert.deepEqual(await store.call('vectors.model'), { model: text })
  await store.close()
})

// ---- arguments

test('arguments are what JSON makes of them, and anything else is invalid_argument', async () => {
  const store = await open(newPath())
  await store.call('chats.put', chat('a', { usage: undefined, source: undefined }))
  const loop: Record<string, unknown> = {}
  loop.self = loop
  for (const bad of [
    { id: 'a', usage: 1n },
    { id: 'a', usage: loop },
  ]) {
    await rejects(store.call('chats.put', { ...chat('b'), ...bad }), 'invalid_argument')
  }
  await rejects(store.call('chats.put', chat('b', { extra: 1 })), 'invalid_argument', /extra/)
  await rejects(store.call('chats.get', {}), 'invalid_argument', /lacks "id"/)
  await rejects(store.call('chats.drop', { id: 'a' }), 'invalid_argument', /no such operation/)
  await rejects(store.call('constructor', {}), 'invalid_argument', /no such operation/)
  await rejects(store.call('clock.set', { now: 1 }), 'invalid_argument', /not implemented/)
  // A message saved twice with a field the second time `undefined` is the same message.
  const view = { messages: [{ json: { id: 'm', role: 'user', content: 'hi' } }] }
  const first = await store.call<{ chat: { changeSeq: number } }>('messages.saveChat', {
    ...chat('c'),
    ...view,
  })
  const again = await store.call<{ chat: { changeSeq: number } }>('messages.saveChat', {
    ...chat('c'),
    messages: [{ json: { id: 'm', role: 'user', content: 'hi', error: undefined } }],
    base: { contentAt: 2, changeSeq: first.chat.changeSeq, known: [0] },
  })
  assert.equal(again.chat.changeSeq, first.chat.changeSeq)
  await store.close()
})

// ---- another connection holds the lock

test('a write waits for another connection without blocking the event loop, in order', async () => {
  const path = newPath()
  const store = await open(path)
  await store.call('session.append', { sessionId: 's', items: ['first'] })
  const other = raw(path)
  other.exec('BEGIN IMMEDIATE')
  // Reads go on beside a writer.
  assert.equal((await items(store, 'session.read', { sessionId: 's' })).length, 1)
  const done: string[] = []
  let ticks = 0
  const timer = setInterval(() => (ticks += 1), 10)
  const second = store
    .call('session.append', { sessionId: 's', items: ['second'] })
    .then(() => done.push('second'))
  const third = store
    .call('session.append', { sessionId: 's', items: ['third'] })
    .then(() => done.push('third'))
  // A read made after a waiting write sees it.
  const read = items(store, 'session.read', { sessionId: 's' }).then((r) => {
    done.push('read')
    return r.map((i) => i.json)
  })
  await sleep(200)
  clearInterval(timer)
  assert.deepEqual(done, [])
  assert.ok(ticks >= 5, `the event loop was blocked: ${ticks} ticks in 200 ms`)
  other.exec('COMMIT')
  await Promise.all([second, third])
  assert.deepEqual(await read, ['first', 'second', 'third'])
  assert.deepEqual(done, ['second', 'third', 'read'])
  other.close()
  await store.close()
})

test('a write gives up after the busy timeout, and the store goes on', async () => {
  const path = newPath()
  const store = await open(path, { walTruncateMs: false, scrubAfterMs: false }, 150)
  const other = raw(path)
  other.exec('BEGIN IMMEDIATE')
  const started = Date.now()
  await rejects(store.call('chats.put', chat('a')), 'internal', /locked/)
  assert.ok(Date.now() - started >= 140)
  other.exec('COMMIT')
  await store.call('chats.put', chat('b'))
  assert.deepEqual(
    (await items(store, 'chats.list')).map((c) => c.id),
    ['b'],
  )
  other.close()
  await store.close()
})

test('the connection never waits inside SQLite: the wait is the timers’', async () => {
  const path = newPath()
  const store = await open(path, { walTruncateMs: false, scrubAfterMs: false }, 5000)
  const timeout = (): unknown => store.core.db.pragma('busy_timeout')
  assert.equal(timeout(), 0)
  await store.call('chats.put', chat('a'))
  await items(store, 'chats.list')
  assert.equal(timeout(), 0)
  store.core.truncateWal()
  assert.equal(timeout(), 0)
  await store.close()
})

test('a write takes the lock before it reads', async () => {
  const path = newPath()
  const store = await open(path)
  await store.call('chats.put', chat('a'))
  const statements: string[] = []
  const db = store.core.db
  const exec = db.exec.bind(db)
  db.exec = (sql: string) => {
    statements.push(sql)
    exec(sql)
  }
  await store.call('chats.rename', { id: 'a', title: 'x' })
  assert.ok(statements.includes('BEGIN IMMEDIATE'), statements.join('; '))
  assert.ok(!statements.includes('BEGIN'))
  await store.close()
})

test('opening waits for a connection that holds the new file', async () => {
  const path = newPath()
  await (await open(path)).close()
  const other = raw(path)
  other.exec('PRAGMA journal_mode = DELETE')
  other.exec('BEGIN EXCLUSIVE')
  let opened = false
  let ticks = 0
  const timer = setInterval(() => (ticks += 1), 10)
  const opening = open(path).then((s) => {
    opened = true
    return s
  })
  await sleep(200)
  clearInterval(timer)
  assert.equal(opened, false)
  assert.ok(ticks >= 5, `the event loop was blocked: ${ticks} ticks in 200 ms`)
  other.exec('COMMIT')
  other.close()
  await (await opening).close()
})

test('close waits for the calls in flight and refuses those after', async () => {
  const path = newPath()
  const store = await open(path)
  const other = raw(path)
  other.exec('BEGIN IMMEDIATE')
  const put = store.call('chats.put', chat('a'))
  const closing = store.close()
  await rejects(store.call('chats.list'), 'store_unusable', /closed/)
  await sleep(50)
  other.exec('COMMIT')
  await put
  await closing
  await store.close()
  assert.equal(other.prepare('SELECT COUNT(*) AS n FROM chats').get()?.n, 1)
  other.close()
})

// ---- notices

test('a notice comes after the commit, and a listener cannot fail the write', async () => {
  const path = newPath()
  const store = await open(path)
  const other = raw(path)
  const seen: [StorageNotice, unknown][] = []
  store.onNotice(() => {
    throw new Error('a listener of the host')
  })
  const stop = store.onNotice((n) => {
    seen.push([n, other.prepare('SELECT COUNT(*) AS n FROM chats').get()?.n])
  })
  await store.call('chats.put', chat('a'))
  await rejects(store.call('chats.rename', { id: 'none', title: 'x' }), 'not_found')
  assert.deepEqual(seen, [[{ kind: 'chats', op: 'put', key: 'a' }, 1]])
  stop()
  await store.call('chats.put', chat('b'))
  assert.equal(seen.length, 1)
  other.close()
  await store.close()
})

// ---- the files of blobs

const blobDir = (path: string, hash: string, owner = 'local'): string =>
  join(`${path}-blobs`, ownerDirName(owner), hash.slice(0, 2), hash)

test('a blob whose files are gone or cut is blob_missing, never short bytes, and heals', async () => {
  for (const damage of [
    (part: string) => unlinkSync(part),
    (part: string) => truncateSync(part, 3),
  ]) {
    const path = newPath()
    const store = await open(path)
    const data = Buffer.from('the bytes of a blob')
    await store.call('blobs.put', { data: data.toString('base64') })
    damage(join(blobDir(path, sha(data)), '0.part'))
    await rejects(store.call('blobs.get', { sha256: sha(data) }), 'blob_missing')
    assert.deepEqual(await store.call('blobs.has', { sha256: sha(data) }), { exists: false })
    await rejects(
      store.call('files.put', { ns: 'n', path: 'p', sha256: sha(data) }),
      'blob_missing',
    )
    await store.call('blobs.put', { data: data.toString('base64') })
    const got = await store.call<{ data: string }>('blobs.get', { sha256: sha(data) })
    assert.equal(Buffer.from(got.data, 'base64').toString(), data.toString())
    await store.close()
  }
})

test('a file cut between the listing and the read is blob_missing', async () => {
  const path = newPath()
  const store = await open(path)
  const data = Buffer.from('the bytes of a blob')
  await store.call('blobs.put', { data: data.toString('base64') })
  store.core.blobs.hooks.beforeRead = (part) => truncateSync(part, 3)
  await rejects(store.call('blobs.get', { sha256: sha(data) }), 'blob_missing')
  store.core.blobs.hooks.beforeRead = (part) => unlinkSync(part)
  await store.call('blobs.put', { data: data.toString('base64') })
  await rejects(store.call('blobs.get', { sha256: sha(data) }), 'blob_missing')
  await store.close()
})

test('a part is flushed with its directories before the commit, or nothing is committed', async () => {
  const path = newPath()
  const store = await open(path)
  const data = Buffer.from('flushed')
  const flushed: string[] = []
  const real = store.core.blobs.hooks.syncDir
  store.core.blobs.hooks.syncDir = (dir) => {
    flushed.push(dir)
    real(dir)
  }
  await store.call('blobs.put', { data: data.toString('base64') })
  const dir = blobDir(path, sha(data))
  // The blob's directory and the parent of every directory this write made, up to the database's.
  assert.deepEqual(flushed, [
    dir,
    join(dir, '..'),
    join(dir, '..', '..'),
    `${path}-blobs`,
    join(path, '..'),
  ])
  const other = Buffer.from('not flushed')
  store.core.blobs.hooks.syncDir = () => {
    throw new Error('the disk said no')
  }
  await rejects(store.call('blobs.put', { data: other.toString('base64') }), 'internal', /disk/)
  assert.deepEqual(await store.call('blobs.has', { sha256: sha(other) }), { exists: false })
  assert.equal(await store.call('blobs.get', { sha256: sha(other) }), null)
  await store.close()
})

test('the collector removes the files with the rows, and what a crash left', async () => {
  let now = 1000
  const path = newPath()
  const store = await openSqliteStore({ path, clock: () => now })
  const data = Buffer.from('collected')
  await store.call('blobs.put', { data: data.toString('base64') })
  const orphan = blobDir(path, sha(Buffer.from('a crash left this')))
  const { mkdirSync } = await import('node:fs')
  mkdirSync(orphan, { recursive: true })
  writeFileSync(join(orphan, '0.part'), 'x')
  writeFileSync(join(blobDir(path, sha(data)), '1.tmp-99'), 'x')
  await store.call('blobs.collect')
  assert.ok(!existsSync(orphan))
  assert.deepEqual(readdirSync(blobDir(path, sha(data))), ['0.part'])
  now += 86_400_001
  assert.deepEqual(await store.call('blobs.collect'), { removed: [sha(data)] })
  assert.ok(!existsSync(blobDir(path, sha(data))))
  await store.close()
})

test('a simulated crash leaves no row and no readable bytes', async () => {
  const path = newPath()
  const store = await open(path)
  const data = Buffer.from('crash')
  store.core.crashAt = 1
  await rejects(store.call('blobs.put', { data: data.toString('base64') }), 'crashed')
  assert.equal(await store.call('blobs.get', { sha256: sha(data) }), null)
  assert.ok(!existsSync(blobDir(path, sha(data))))
  await store.close()
})

test('an owner is a directory of its own, named by a hash', async () => {
  const path = newPath()
  const store = await open(path)
  const data = Buffer.from('mine')
  for (const owner of ['a/../../b', 'CON', 'local']) {
    await store.call('blobs.put', { data: data.toString('base64'), owner })
    assert.ok(existsSync(join(blobDir(path, sha(data), owner), '0.part')), owner)
  }
  assert.equal(readdirSync(`${path}-blobs`).length, 3)
  assert.throws(() => store.core.blobs.dirOf('local', '../../etc'), /not a sha256/)
  await store.close()
})

test('blobDir puts the bytes where the host says', async () => {
  const path = newPath()
  const blobs = join(root, 'elsewhere')
  const store = await openSqliteStore({ path, blobDir: blobs })
  await store.call('blobs.put', { data: Buffer.from('x').toString('base64') })
  assert.equal(readdirSync(blobs).length, 1)
  assert.ok(!existsSync(`${path}-blobs`))
  await store.close()
})

// ---- review of the pull request: each was found broken and is kept by these

test('a reopening that fails leaves a store that refuses every call, until one succeeds', async () => {
  const path = newPath()
  const store = await open(path)
  await store.call('chats.put', chat('a'))
  const db = raw(path)
  db.exec("DELETE FROM meta WHERE key = 'schema_version'")
  await rejects(store.call('store.reopen'), 'store_unusable')
  await rejects(store.call('chats.put', chat('b')), 'store_unusable')
  await rejects(store.call('chats.get', { id: 'a' }), 'store_unusable')
  await rejects(store.call('store.info'), 'store_unusable')
  assert.equal(db.prepare('SELECT count(*) AS n FROM chats').get()?.n, 1)
  db.exec("INSERT INTO meta (key, value) VALUES ('schema_version', '1')")
  await store.call('store.reopen')
  await store.call('chats.put', chat('b'))
  await store.close()
  db.close()

  // A file that cannot be opened at all: the calls still say why.
  const gone = newPath()
  const other = await open(gone)
  // Another file in its place (closing the old connection must not write into it).
  writeFileSync(`${gone}.other`, 'this is not a database '.repeat(500))
  renameSync(`${gone}.other`, gone)
  for (const end of ['-wal', '-shm']) rmSync(`${gone}${end}`, { force: true })
  await rejects(other.call('store.reopen'), 'store_unusable')
  await rejects(other.call('chats.list'), 'store_unusable', /cannot be opened/)
  // Nor can a directory be, not even to be refused.
  rmSync(gone)
  mkdirSync(gone)
  await rejects(other.call('store.reopen'), 'store_unusable', /cannot be opened/)
  await rejects(other.call('chats.list'), 'store_unusable', /cannot be opened/)
  await other.close()
})

// Refused already, or newer since the last call: either way the WAL is the newer release's.
for (const [when, sql, refused] of [
  ['a refused store', "UPDATE meta SET value = '7' WHERE key = 'schema_version'", true],
  ['a store that turned newer while open', 'PRAGMA user_version = 7', false],
] as const) {
  test(`closing ${when} does not move the WAL into the database`, async () => {
    const path = newPath()
    const store = await open(path)
    const db = raw(path)
    db.exec(sql)
    if (refused) await rejects(store.call('store.reopen'), 'schema_too_new')
    const database = readFileSync(path)
    await store.close()
    assert.ok(readFileSync(path).equals(database), 'the database changed')
    assert.ok(statSync(`${path}-wal`).size > 0)
    db.close()
  })
}

test('the busy timeout of a call counts from the call, not from its turn', async () => {
  const path = newPath()
  const timeout = 500
  const store = await open(path, undefined, timeout)
  const other = raw(path)
  other.exec('BEGIN IMMEDIATE')
  const started = performance.now()
  const after = (p: Promise<unknown>) =>
    p.then(
      () => assert.fail('written under another lock'),
      () => performance.now() - started,
    )
  const ends = await Promise.all(
    [1, 2, 3, 4, 5].map((i) => after(store.call('kv.put', { ns: 't', key: `k${i}`, json: i }))),
  )
  // Each has its own 500 ms from the call, so they give up together: one after another they
  // would end 2000 ms apart.
  assert.ok(Math.max(...ends) - Math.min(...ends) < timeout * 2, String(ends))
  assert.ok(Math.min(...ends) >= timeout - 5, String(ends))

  // One whose time ran out while it waited its turn still has its one try.
  const first = store.call('kv.put', { ns: 't', key: 'first', json: 1 })
  const second = store.call('kv.put', { ns: 't', key: 'second', json: 2 })
  await assert.rejects(first.finally(() => other.exec('ROLLBACK')))
  await second
  await store.close()
  other.close()
})

test('a name that is not well-formed Unicode is refused: two of them would be one row', async () => {
  const store = await open(newPath())
  const bad = 'k\ud800'
  const vec = Buffer.alloc(4).toString('base64')
  const calls: [string, Record<string, unknown>][] = [
    ['kv.put', { ns: 't', key: bad, json: 1 }],
    ['kv.put', { ns: bad, key: 'k', json: 1 }],
    ['kv.put', { ns: 't', key: 'k', json: 1, owner: bad }],
    ['kv.list', { ns: 't', prefix: bad }],
    ['chats.put', { ...chat(bad) }],
    ['chats.put', { ...chat('a'), legacyKey: bad }],
    ['files.put', { ns: 't', path: bad, inline: '' }],
    ['session.append', { sessionId: bad, items: [{}] }],
    ['messages.saveChat', { ...chat('a'), messages: [{ json: { id: bad, role: 'user' } }] }],
    ['vectors.setModel', { model: bad }],
    ['vectors.put', { model: 'm', items: [{ textHash: bad, dim: 1, vec }] }],
    ['vectors.get', { model: 'm', hashes: [bad] }],
    ['search.putDoc', { key: bad, kind: 'file', stamp: '1', chunks: [] }],
    ['importState.set', { store: bad, lastKey: 'k', done: false }],
    ['importState.set', { store: 's', lastKey: bad, done: false }],
  ]
  for (const [op, args] of calls) {
    await rejects(store.call(op, args), 'invalid_argument', /not well-formed/)
  }
  // A pair of surrogates is one character, and what is not a name is kept as SQLite keeps it.
  await store.call('kv.put', { ns: 't', key: '\ud83d\ude00', json: bad })
  await store.call('chats.put', chat('b', { title: bad }))
  await store.close()
})

test('a number past 2^53 - 1 is not one of the contract’s integers', async () => {
  const store = await open(newPath())
  const sha256 = sha(Buffer.from('big'))
  await rejects(store.call('blobs.begin', { sha256, size: 2 ** 53 }), 'invalid_argument', /size/)
  await rejects(store.call('blobs.begin', { sha256, size: 1e300 }), 'invalid_argument', /size/)
  await rejects(store.call('chats.put', chat('a', { createdAt: 2 ** 53 })), 'invalid_argument')
  await store.call('blobs.begin', { sha256, size: Number.MAX_SAFE_INTEGER })
  assert.equal(await store.call('blobs.has', { sha256 }).then(() => true), true)
  await store.close()
})
