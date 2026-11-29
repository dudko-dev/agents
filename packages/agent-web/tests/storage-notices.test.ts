import 'fake-indexeddb/auto'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  IndexedDBRunStore,
  IndexedDBStore,
  MemoryStore,
  onStorageChange,
  postStorageChange,
  VaultCredentialStore,
  VfsSkillStore,
  VirtualFileSystem,
  defineSkill,
  type RunSnapshot,
  type StorageChange,
} from '../dist/index.js'
import { VaultOAuthStorage } from '../dist/mcp.js'
import { inTab, spyChannel, until } from './helpers/tabs.ts'

// Change notices: after a write COMMITS, the store tells the other tabs which thing changed -
// never what it changed to. Two "tabs" are two AsyncLocalStorage scopes (tests/helpers/tabs.ts);
// Node's BroadcastChannel carries the notice between them as a browser's does between tabs.

const channelOf = (db: string) => `@dudko.dev/agent-web/storage:${encodeURIComponent(db)}`

/** Tab B listening on `db`: what it heard, and what it saw in the store when it heard it. */
const listen = (db: string, onHeard?: (c: StorageChange) => Promise<unknown> | unknown) => {
  const heard: StorageChange[] = []
  const seen: unknown[] = []
  const stop = inTab('B', () =>
    onStorageChange(db, (c) => {
      heard.push(c)
      if (onHeard) void Promise.resolve(onHeard(c)).then((v) => seen.push(v))
    }),
  )
  return { heard, seen, stop }
}

let n = 0
const freshDb = () => `notices-${(n += 1)}`

// "Nothing was announced" without sleeping: after what must stay silent, the SAME tab posts a
// notice of the test's own - one channel, one sender, in order - and the test waits for that one.
// When a listener has it, it has had everything that tab posted before it.
const MARK: StorageChange = { kind: 'chats', op: 'put', key: 'the-test-s-own-notice' }
const mark = (db: string, tab = 'A') => inTab(tab, () => postStorageChange(db, MARK))
const marked = (heard: StorageChange[]) =>
  until(() => heard.some((c) => c.key === MARK.key), "the test's own notice")

test('notices: a file write reaches another tab after it committed - the other tab can read it', async () => {
  const db = freshDb()
  const reader = inTab('B', () => new VirtualFileSystem({ dbName: db, namespace: 'ws' }))
  // Read in the other tab the moment the notice arrives: the write is there (not before commit).
  const b = listen(db, async (c) => (c.op === 'put' ? (await reader.read(c.key!))?.content : null))
  const vfs = inTab('A', () => new VirtualFileSystem({ dbName: db, namespace: 'ws' }))
  await inTab('A', () => vfs.write('/notes/a.md', 'hello'))
  await until(() => b.seen.length > 0, 'the read made when the notice arrived')
  assert.deepEqual(b.heard, [{ kind: 'files', op: 'put', key: '/notes/a.md', namespace: 'ws' }])
  assert.deepEqual(b.seen, ['hello'])
  await inTab('A', () => vfs.delete('/notes/a.md'))
  await until(() => b.heard.length > 1, 'the delete notice')
  assert.equal(b.heard.length, 2)
  assert.deepEqual(b.heard.at(-1), {
    kind: 'files',
    op: 'delete',
    key: '/notes/a.md',
    namespace: 'ws',
  })
  b.stop()
})

test('notices: what the listener reads when it hears a session / key notice is already committed', async () => {
  const db = freshDb()
  const sessions = inTab('B', () => new IndexedDBStore({ dbName: db }))
  const keys = inTab('B', () => new VaultCredentialStore({ dbName: db }))
  const b = listen(db, async (c) =>
    c.kind === 'session' ? (await sessions.load(c.key as string)).length : keys.getApiKey('ref'),
  )
  await inTab('A', () =>
    new IndexedDBStore({ dbName: db }).replace('s1', [{ role: 'user', content: 'hi' }]),
  )
  await inTab('A', () => new VaultCredentialStore({ dbName: db }).setApiKey('ref', 'sk-x'))
  await until(() => b.seen.length === 2, 'both reads made when the notices arrived')
  assert.deepEqual(
    b.heard.map((c) => c.kind),
    ['session', 'credentials'],
  )
  assert.deepEqual(b.seen, [1, 'sk-x'], 'read at notice time: both writes were there')
  b.stop()
})

test('notices: a write that fails (or does nothing) sends none', async () => {
  const db = freshDb()
  const b = listen(db)
  const vfs = inTab('A', () => new VirtualFileSystem({ dbName: db, maxFileBytes: 4 }))
  await assert.rejects(
    inTab('A', () => vfs.write('/big.txt', 'too large')),
    /limit/,
  )
  // A file that is not there: nothing was deleted.
  assert.equal(await inTab('A', () => vfs.delete('/missing.txt')), false)
  // IndexedDB refuses a value it cannot clone: the put fails, nothing is announced.
  const store = inTab('A', () => new IndexedDBStore({ dbName: db }))
  await assert.rejects(
    inTab('A', () =>
      store.replace('s', [{ role: 'user', content: 'x', fn: () => 1 } as unknown as never]),
    ),
  )
  mark(db)
  await marked(b.heard)
  assert.deepEqual(b.heard, [MARK], 'nothing before it')
  b.stop()
})

test('notices: never data - no key value, no file content, no message text, no lesson, no goal', async () => {
  const db = freshDb()
  const spy = spyChannel(channelOf(db))
  const SECRET = 'sk-live-0123456789abcdefSECRET'
  await inTab('A', async () => {
    await new VaultCredentialStore({ dbName: db }).setApiKey('openai-key-ref', SECRET)
    await new VaultCredentialStore({ dbName: db }).deleteApiKey('openai-key-ref')
    await new VaultOAuthStorage({ dbName: db }).set(
      'mcp-oauth:https://mcp.example.com/x?token=QUERYSECRET:tokens',
      '{"access_token":"TOKENVALUE"}',
    )
    const vfs = new VirtualFileSystem({ dbName: db })
    await vfs.write('/report.md', 'FILE-CONTENT-PRIVATE')
    await new IndexedDBStore({ dbName: db }).replace('chat-1', [
      { role: 'user', content: 'MESSAGE-TEXT-PRIVATE' },
    ])
    await new VfsSkillStore(vfs, '/skills/x').save(
      defineSkill({
        name: 'retry-on-429',
        description: 'LESSON-DESCRIPTION',
        content: 'LESSON-INSTRUCTIONS',
        origin: { kind: 'learned', at: 1, revision: 1 },
      }),
    )
    await new IndexedDBRunStore({ dbName: db }).onRunStart({
      runId: 'run-1',
      goal: 'GOAL-PRIVATE',
    } as unknown as RunSnapshot)
  })
  await spy.drained()
  const wire = JSON.stringify(spy.messages)
  for (const leak of [
    SECRET,
    'openai-key-ref',
    'QUERYSECRET',
    'mcp.example.com',
    'TOKENVALUE',
    'FILE-CONTENT-PRIVATE',
    'MESSAGE-TEXT-PRIVATE',
    'LESSON-DESCRIPTION',
    'LESSON-INSTRUCTIONS',
    'GOAL-PRIVATE',
  ]) {
    assert.ok(!wire.includes(leak), `${leak} must not cross the channel`)
  }
  // What does cross: the kind, the op, a name at most.
  const kinds = spy.messages.map((m) => (m as { kind: string }).kind)
  assert.deepEqual(kinds, [
    'credentials',
    'credentials',
    'oauth',
    'files',
    'session',
    'files',
    'files',
    'skills',
    'runs',
  ])
  assert.deepEqual(
    spy.messages.map((m) => {
      const { kind, op, key, ns } = m as Record<string, unknown>
      return [kind, op, key, ns]
    }),
    [
      ['credentials', 'put', undefined, undefined],
      ['credentials', 'delete', undefined, undefined],
      ['oauth', 'put', undefined, undefined],
      ['files', 'put', '/report.md', 'default'],
      ['session', 'put', 'chat-1', undefined],
      ['files', 'put', '/skills/x/retry-on-429/SKILL.md', 'default'],
      ['files', 'put', '/skills/x/retry-on-429/.origin.json', 'default'],
      ['skills', 'put', 'retry-on-429', '/skills/x'],
      ['runs', 'put', 'run-1', undefined],
    ],
  )
  spy.close()
})

test('notices: one database never hears another (isolation by dbName)', async () => {
  const one = freshDb()
  const two = freshDb()
  const b1 = listen(one)
  const b2 = listen(two)
  await inTab('A', () => new VirtualFileSystem({ dbName: one }).write('/a', 'x'))
  await until(() => b1.heard.length > 0, 'the notice')
  // Posted after the write, by the same tab, on the OTHER database's channel.
  mark(two)
  await marked(b2.heard)
  assert.equal(b1.heard.length, 1)
  assert.deepEqual(b2.heard, [MARK], 'the other database heard nothing of the write')
  b1.stop()
  b2.stop()
})

test('notices: a tab does not hear its own writes', async () => {
  const db = freshDb()
  const own = inTab('A', () => {
    const heard: StorageChange[] = []
    return { heard, stop: onStorageChange(db, (c) => heard.push(c)) }
  })
  const other = listen(db)
  await inTab('A', () => new VirtualFileSystem({ dbName: db }).write('/a', 'x'))
  await until(() => other.heard.length > 0, 'the notice, in another tab')
  // The writing tab's listener is alive and has caught up: it hears another tab's notice,
  // posted after the write was announced.
  mark(db, 'B')
  await marked(own.heard)
  assert.deepEqual(own.heard, [MARK], 'the writing tab is not told what it did')
  assert.equal(other.heard.length, 1, 'another tab is (and not what it posted itself)')
  own.stop()
  other.stop()
})

test('notices: unsubscribing stops them', async () => {
  const db = freshDb()
  const b = listen(db)
  // A second listener of the same tab, on the same channel: what it hears, the first would have
  // heard in the same breath.
  const still = listen(db)
  b.stop()
  await inTab('A', () => new VirtualFileSystem({ dbName: db }).write('/a', 'x'))
  await until(() => still.heard.length > 0, 'the notice, in the listener left on')
  assert.equal(b.heard.length, 0)
  // The last listener gone, the tab's channel is closed: a write then reaches nobody there. A
  // page of the origin sees it posted; a listener put on after it hears only what comes after.
  still.stop()
  const page = spyChannel(channelOf(db))
  await inTab('A', () => new VirtualFileSystem({ dbName: db }).write('/b', 'x'))
  await until(() => page.messages.length > 0, 'the second write, announced')
  const late = listen(db)
  mark(db)
  await marked(late.heard)
  assert.deepEqual(late.heard, [MARK])
  assert.equal(b.heard.length, 0)
  assert.equal(still.heard.length, 1)
  late.stop()
  page.close()
})

test('notices: an in-memory store sends none (nothing of it is shared)', async () => {
  const spy = spyChannel(channelOf('agent-web'))
  const memory = new VirtualFileSystem({ memory: true })
  // No database: nothing to announce under, and a UI has nothing to listen to for it.
  assert.equal(memory.dbName, undefined)
  assert.equal(new VirtualFileSystem().dbName, 'agent-web')
  await inTab('A', async () => {
    await memory.write('/a', 'x')
    await new MemoryStore().replace('s', [{ role: 'user', content: 'x' }])
  })
  // The default database's channel, after both writes: the test's own notice, and nothing else.
  mark('agent-web')
  await until(() => spy.messages.length > 0, "the test's own notice")
  await spy.drained()
  assert.deepEqual(
    spy.messages.map((m) => (m as { key?: string }).key),
    [MARK.key],
  )
  spy.close()
})

test('notices: removing a lesson, deleting and clearing runs are announced too', async () => {
  const db = freshDb()
  const b = listen(db)
  await inTab('A', async () => {
    const vfs = new VirtualFileSystem({ dbName: db })
    const skills = new VfsSkillStore(vfs)
    await skills.save(
      defineSkill({
        name: 'one',
        description: 'd',
        content: 'c',
        origin: { kind: 'learned', at: 1, revision: 1 },
      }),
    )
    await skills.remove('one')
    // A lesson that is not there: nothing removed, nothing said.
    await skills.remove('two')
    const runs = new IndexedDBRunStore({ dbName: db })
    await runs.onRunStart({ runId: 'r1' } as unknown as RunSnapshot)
    await runs.onRunComplete({ runId: 'r1', status: 'complete' } as unknown as RunSnapshot)
    await runs.clear()
  })
  mark(db)
  await marked(b.heard)
  assert.deepEqual(
    b.heard.filter((c) => c.kind === 'skills' || c.kind === 'runs'),
    [
      { kind: 'skills', op: 'put', key: 'one', namespace: '/skills' },
      { kind: 'skills', op: 'delete', key: 'one', namespace: '/skills' },
      { kind: 'runs', op: 'put', key: 'r1' },
      { kind: 'runs', op: 'delete', key: 'r1' },
      { kind: 'runs', op: 'clear' },
    ],
  )
  b.stop()
})

test('notices: postStorageChange for a store of your own - and what it will not send', async () => {
  const db = freshDb()
  const spy = spyChannel(channelOf(db))
  const b = listen(db)
  inTab('A', () => {
    postStorageChange(db, { kind: 'chats', op: 'put', key: 'chat-9' })
    // The vault's kinds never carry a name, whoever posts them.
    postStorageChange(db, { kind: 'credentials', op: 'put', key: 'openai' })
    // Not a notice: dropped, never thrown (it follows a write that already happened).
    postStorageChange(db, { kind: 'nope' as never, op: 'put' })
    postStorageChange(db, { kind: 'files', op: 'put', key: 'x'.repeat(2000) })
    postStorageChange(undefined, { kind: 'files', op: 'put', key: '/a' })
  })
  mark(db)
  await marked(b.heard)
  assert.deepEqual(b.heard, [
    { kind: 'chats', op: 'put', key: 'chat-9' },
    { kind: 'credentials', op: 'put' },
    MARK,
  ])
  await spy.drained()
  assert.equal(spy.messages.length, 3, "the two notices and the test's own")
  b.stop()
  spy.close()
})

test("notices: `host` - a store of the host's own that is none of the built-in kinds", async () => {
  const db = freshDb()
  const spy = spyChannel(channelOf(db))
  const b = listen(db)
  inTab('A', () => {
    // A record of one of the host's stores (its name, its store), and a store cleared.
    postStorageChange(db, { kind: 'host', op: 'put', key: 'google', namespace: 'models' })
    postStorageChange(db, { kind: 'host', op: 'clear', namespace: 'device' })
    // The same bounds as any name: a key that is not a name is not sent.
    postStorageChange(db, { kind: 'host', op: 'put', key: 'x'.repeat(2000), namespace: 'models' })
    postStorageChange(db, { kind: 'host', op: 'put', key: 'a', namespace: 'n'.repeat(300) })
  })
  mark(db)
  await marked(b.heard)
  assert.deepEqual(b.heard, [
    { kind: 'host', op: 'put', key: 'google', namespace: 'models' },
    { kind: 'host', op: 'clear', namespace: 'device' },
    MARK,
  ])
  await spy.drained()
  assert.equal(spy.messages.length, 3, "the two notices and the test's own")
  b.stop()
  spy.close()
})

// ── untrusted input: any page of the origin can post on the channel ──────────────────────────

const valid = { v: 1, t: 'change', from: 'pageX', kind: 'files', op: 'put', key: '/a' }
const malformed: [string, unknown][] = [
  ['not an object', 'files put /a'],
  ['an array', [valid]],
  ['null', null],
  ['another version', { ...valid, v: 2 }],
  ['another message type', { ...valid, t: 'event' }],
  ['no sender', { ...valid, from: undefined }],
  ['a sender id that is not an id', { ...valid, from: 'x y' }],
  ['an unknown kind', { ...valid, kind: 'cookies' }],
  ['an unknown op', { ...valid, op: 'drop' }],
  ['a key that is not a string', { ...valid, key: 42 }],
  ['an empty key', { ...valid, key: '' }],
  ['a key longer than a name', { ...valid, key: '/'.padEnd(1025, 'a') }],
  ['a key on a keyless kind', { ...valid, kind: 'credentials', key: 'openai' }],
  ['a host key longer than a name', { ...valid, kind: 'host', key: '/'.padEnd(1025, 'a') }],
  ['a host namespace longer than a name', { ...valid, kind: 'host', ns: 'n'.repeat(257) }],
  ['a namespace longer than a name', { ...valid, ns: 'n'.repeat(257) }],
]

for (const [what, message] of malformed) {
  test(`notices: a message with ${what} is ignored`, async () => {
    const db = freshDb()
    const page = spyChannel(channelOf(db))
    const b = listen(db)
    page.post(message)
    // ...while the well-formed one gets through, with only the fields a notice has. The same page
    // posts it after the bad one: when it is heard, the bad one has been and gone.
    page.post({ ...valid, extra: 'ignored', value: 'never passed on' })
    await until(() => b.heard.length > 0, 'the well-formed notice')
    assert.deepEqual(b.heard, [{ kind: 'files', op: 'put', key: '/a' }])
    b.stop()
    page.close()
  })
}

test('notices: nothing at all without BroadcastChannel - and the writes still work', async () => {
  const saved = globalThis.BroadcastChannel
  // @ts-expect-error - removed for the test, as in a browser without it
  delete globalThis.BroadcastChannel
  try {
    const db = freshDb()
    const stop = inTab('B', () => onStorageChange(db, () => assert.fail('nothing to hear')))
    const vfs = inTab('A', () => new VirtualFileSystem({ dbName: db }))
    await inTab('A', () => vfs.write('/a', 'x'))
    assert.equal((await vfs.read('/a'))?.content, 'x')
    inTab('A', () => postStorageChange(db, { kind: 'files', op: 'put', key: '/a' }))
    stop()
  } finally {
    globalThis.BroadcastChannel = saved
  }
})

test('notices: two copies of the library in one page are ONE tab - they never hear each other', async () => {
  const { createRequire } = await import('node:module')
  const cjs = createRequire(import.meta.url)(
    '../dist/index.cjs',
  ) as typeof import('../dist/index.js')
  const db = freshDb()
  const heardByEsm: StorageChange[] = []
  const heardElsewhere: StorageChange[] = []
  const stopEsm = inTab('A', () => onStorageChange(db, (c) => heardByEsm.push(c)))
  const stopOther = inTab('B', () => onStorageChange(db, (c) => heardElsewhere.push(c)))
  // The CJS copy writes in the same tab.
  await inTab('A', () => new cjs.VirtualFileSystem({ dbName: db }).write('/a', 'x'))
  await until(() => heardElsewhere.length > 0, 'the notice, in another tab')
  // The ESM copy's listener is alive and has caught up: it hears another tab's notice, posted
  // after the write was announced.
  mark(db, 'B')
  await marked(heardByEsm)
  assert.deepEqual(heardByEsm, [MARK], 'the other copy in this tab is this tab')
  assert.equal(heardElsewhere.length, 1, 'another tab hears it')
  stopEsm()
  stopOther()
})
