import 'fake-indexeddb/auto'
import { forceCloseDatabase } from 'fake-indexeddb'
import { unwrap, type IDBPDatabase } from 'idb'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  FILES_STORE,
  IndexedDBRunStore,
  IndexedDBStore,
  IndexedDBVault,
  KEYS_STORE,
  RUNS_STORE,
  SECRETS_STORE,
  SESSIONS_STORE,
  VaultCredentialStore,
  VirtualFileSystem,
  getOrCreateVaultKey,
  openAgentWebDB,
  type RunSnapshot,
} from '../dist/index.js'

// One version of a database per page. What an opener gets must not depend on who asked first: the
// app asks for a version (to shut older copies out), a default store of the same page asks for
// none - in either order, in the same tick, after the database was deleted or the connection was
// closed, and with another tab beside it.

const ALL = [KEYS_STORE, SECRETS_STORE, SESSIONS_STORE, FILES_STORE, RUNS_STORE]

/** Another tab running this code: a second copy of the opener, with its own page state. */
const otherTab = async (): Promise<{
  openAgentWebDB: typeof openAgentWebDB
}> => {
  // The source of the one module that holds the page's connections (it imports only `idb`).
  const url = `../src/storage/db.ts?tab=${(tabs += 1)}`
  return (await import(url)) as { openAgentWebDB: typeof openAgentWebDB }
}
let tabs = 0

let n = 0
const fresh = () => `version-page-${(n += 1)}`

/** A plain connection to `name` (no version: as it is), which closes when asked to. */
const raw = (name: string, version?: number, stores: string[] = []) =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const r = version === undefined ? indexedDB.open(name) : indexedDB.open(name, version)
    r.onupgradeneeded = () => {
      for (const s of stores) {
        if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s)
      }
    }
    r.onsuccess = () => {
      r.result.onversionchange = () => r.result.close()
      resolve(r.result)
    }
    r.onerror = () => reject(r.error)
  })

const make = async (name: string, version: number, stores: string[]) =>
  (await raw(name, version, stores)).close()

const look = async (name: string) => {
  const db = await raw(name)
  const out = { version: db.version, stores: [...db.objectStoreNames].sort() }
  db.close()
  return out
}

/** "Delete everything", as another tab (or this one) does it: never left blocked. */
const drop = (name: string) =>
  new Promise<void>((resolve, reject) => {
    const r = indexedDB.deleteDatabase(name)
    r.onsuccess = () => resolve()
    r.onblocked = () => reject(new Error(`the deletion of ${name} is blocked`))
    r.onerror = () => reject(r.error)
  })

const refused = /asked for version \d+ of/

const run = (runId: string, over: object = {}): RunSnapshot =>
  ({
    runId,
    startedAt: 1,
    status: 'executing',
    goal: 'g',
    sessionId: 's',
    plan: { thought: '', steps: [] },
    remaining: [],
    trace: [],
    done: [],
    findings: [],
    usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
    iterations: 0,
    revisions: 0,
    toolCalls: 0,
    applied: 0,
    skills: [],
    discovered: [],
    attachments: 0,
    ...over,
  }) as unknown as RunSnapshot

/** One operation of every store, with a version or without one (and who to tell of a wait). */
type Operation = (dbName: string, version?: number, onBlocked?: () => void) => Promise<unknown>
const OPERATIONS: Record<string, Operation> = {
  'vault set': (dbName, version, onBlocked) =>
    new IndexedDBVault({ dbName, version, onBlocked }).setSecret('k', 'v'),
  'vault get': (dbName, version, onBlocked) =>
    new IndexedDBVault({ dbName, version, onBlocked }).getSecret('k'),
  'vault delete': (dbName, version, onBlocked) =>
    new IndexedDBVault({ dbName, version, onBlocked }).deleteSecret('k'),
  'vault list': (dbName, version, onBlocked) =>
    new IndexedDBVault({ dbName, version, onBlocked }).listSecretIds(),
  'vault key': (dbName, version, onBlocked) => getOrCreateVaultKey(dbName, { version, onBlocked }),
  'credentials set': (dbName, version, onBlocked) =>
    new VaultCredentialStore({ dbName, version, onBlocked }).setApiKey('openai', 'sk'),
  'session load': (dbName, version, onBlocked) =>
    new IndexedDBStore({ dbName, version, onBlocked }).load('s'),
  'session append': (dbName, version, onBlocked) =>
    new IndexedDBStore({ dbName, version, onBlocked }).append('s', { role: 'user', content: 'x' }),
  'session replace': (dbName, version, onBlocked) =>
    new IndexedDBStore({ dbName, version, onBlocked }).replace('s', []),
  'session clear': (dbName, version, onBlocked) =>
    new IndexedDBStore({ dbName, version, onBlocked }).clear('s'),
  'session list': (dbName, version, onBlocked) =>
    new IndexedDBStore({ dbName, version, onBlocked }).listSessions(),
  'run save': (dbName, version, onBlocked) =>
    new IndexedDBRunStore({ dbName, version, onBlocked }).onStepComplete(run('r')),
  'run save of what a clone cannot hold': (dbName, version, onBlocked) =>
    new IndexedDBRunStore({ dbName, version, onBlocked }).onStepComplete(
      run('r', { extra: () => 1 }),
    ),
  'run load': (dbName, version, onBlocked) =>
    new IndexedDBRunStore({ dbName, version, onBlocked }).loadRun('r'),
  'run resumable': (dbName, version, onBlocked) =>
    new IndexedDBRunStore({ dbName, version, onBlocked }).resumable(),
  'run delete': (dbName, version, onBlocked) =>
    new IndexedDBRunStore({ dbName, version, onBlocked }).delete('r'),
  'run clear': (dbName, version, onBlocked) =>
    new IndexedDBRunStore({ dbName, version, onBlocked }).clear(),
  'file write': (dbName, version, onBlocked) =>
    new VirtualFileSystem({ dbName, version, onBlocked }).write('/a', 'a'),
  'file read': (dbName, version, onBlocked) =>
    new VirtualFileSystem({ dbName, version, onBlocked }).read('/a'),
  'file list': (dbName, version, onBlocked) =>
    new VirtualFileSystem({ dbName, version, onBlocked }).list(),
  'file delete': (dbName, version, onBlocked) =>
    new VirtualFileSystem({ dbName, version, onBlocked }).delete('/a'),
}

// ── No version: the database as it is ─────────────────────────────────────────

test('no version: a database above the package’s own is opened as it is, by every store', async () => {
  for (const [name, op] of Object.entries(OPERATIONS)) {
    const db = fresh()
    await make(db, 4, ALL)
    await op(db)
    assert.deepEqual(await look(db), { version: 4, stores: [...ALL].sort() }, name)
  }
})

test('no version first, then the app’s version: both work (the database was already at it)', async () => {
  const name = fresh()
  await make(name, 4, ALL)
  await new VaultCredentialStore({ dbName: name }).setApiKey('openai', 'sk-one')
  const held = await openAgentWebDB({ dbName: name })
  const asked = await openAgentWebDB({ dbName: name, version: 4 })
  assert.equal(asked, held, 'the very connection: nothing to close and open again')
  assert.equal(
    await new VaultCredentialStore({ dbName: name, version: 4 }).getApiKey('openai'),
    'sk-one',
  )
  // And it is let go like any other when another tab deletes the database.
  await drop(name)
  assert.equal((await openAgentWebDB({ dbName: name })).version, 4)
})

test('no version: a higher database without the package’s stores is an error, never a write', async () => {
  const name = fresh()
  await make(name, 5, [KEYS_STORE, SECRETS_STORE, SESSIONS_STORE])
  const clear = /version 5 without the object stores this package needs \(files, runs\)/
  await assert.rejects(openAgentWebDB({ dbName: name }), clear)
  await assert.rejects(new IndexedDBStore({ dbName: name }).append('s', msg), clear)
  assert.deepEqual(await look(name), {
    version: 5,
    stores: [KEYS_STORE, SECRETS_STORE, SESSIONS_STORE].sort(),
  })
})

const msg = { role: 'user' as const, content: 'hi' }

test('no version: a database below the package’s own is upgraded to it, what it holds kept', async () => {
  const name = fresh()
  const old = await raw(name, 1, [KEYS_STORE, SECRETS_STORE, SESSIONS_STORE])
  await new Promise<void>((done) => {
    const tx = old.transaction(SESSIONS_STORE, 'readwrite')
    tx.objectStore(SESSIONS_STORE).put([msg], 's')
    tx.oncomplete = () => done()
  })
  old.close()
  assert.deepEqual(await new IndexedDBStore({ dbName: name }).load('s'), [msg])
  assert.deepEqual(await look(name), { version: 3, stores: [...ALL].sort() })
})

test('no version: deleted between the two opens of a higher database, it is made at 3, not left at 1', async () => {
  const name = fresh()
  await make(name, 4, ALL)
  const open = indexedDB.open.bind(indexedDB)
  let dropped = false
  indexedDB.open = ((db: string, version?: number) => {
    // The open that names no version, after the open at 3 failed: a deletion gets in first.
    if (db === name && version === undefined && !dropped) {
      dropped = true
      indexedDB.deleteDatabase(name)
    }
    return version === undefined ? open(db) : open(db, version)
  }) as typeof indexedDB.open
  try {
    assert.equal((await openAgentWebDB({ dbName: name })).version, 3)
  } finally {
    indexedDB.open = open
  }
  assert.equal(dropped, true)
})

// ── Every order ───────────────────────────────────────────────────────────────

/** How many connections to `name` are made until `stop`. */
const connections = (name: string) => {
  const open = indexedDB.open.bind(indexedDB)
  let count = 0
  indexedDB.open = ((db: string, version?: number) => {
    const r = version === undefined ? open(db) : open(db, version)
    r.addEventListener('success', () => void (count += db === name ? 1 : 0))
    return r
  }) as typeof indexedDB.open
  return { count: () => count, stop: () => void (indexedDB.open = open) }
}

/** The two openers of a page, in each order and in the same tick or one after the other. */
const ORDERS: Record<
  string,
  (
    name: string,
  ) => Promise<[PromiseSettledResult<IDBPDatabase>, PromiseSettledResult<IDBPDatabase>]>
> = {
  'none then 4, same tick': async (name) => {
    const a = openAgentWebDB({ dbName: name })
    const b = openAgentWebDB({ dbName: name, version: 4 })
    return Promise.allSettled([a, b])
  },
  '4 then none, same tick': async (name) => {
    const b = openAgentWebDB({ dbName: name, version: 4 })
    const a = openAgentWebDB({ dbName: name })
    return Promise.allSettled([a, b])
  },
  'none then 4, one after the other': async (name) => {
    const [a] = await Promise.allSettled([openAgentWebDB({ dbName: name })])
    const [b] = await Promise.allSettled([openAgentWebDB({ dbName: name, version: 4 })])
    return [a, b]
  },
  '4 then none, one after the other': async (name) => {
    const [b] = await Promise.allSettled([openAgentWebDB({ dbName: name, version: 4 })])
    const [a] = await Promise.allSettled([openAgentWebDB({ dbName: name })])
    return [a, b]
  },
}

for (const [order, open] of Object.entries(ORDERS)) {
  for (const [state, prepare] of Object.entries({
    absent: async (_name: string) => {},
    'at 3': (name: string) => make(name, 3, ALL),
    'at 4': (name: string) => make(name, 4, ALL),
  })) {
    test(`order: ${order}, database ${state}: both open, and the page is at 4`, async () => {
      const name = fresh()
      await prepare(name)
      const [a, b] = await open(name)
      assert.equal(a.status, 'fulfilled')
      assert.equal(b.status, 'fulfilled')
      const now = await openAgentWebDB({ dbName: name })
      assert.equal(now.version, 4)
      assert.equal((b as PromiseFulfilledResult<IDBPDatabase>).value, now)
      await new IndexedDBVault({ dbName: name }).setSecret('k', 'v')
      assert.equal(await new IndexedDBVault({ dbName: name, version: 4 }).getSecret('k'), 'v')
    })
  }

  test(`order: ${order}, database at 5: 4 is refused, and who names none gets it as it is - in every order`, async () => {
    const name = fresh()
    await make(name, 5, ALL)
    const made = connections(name)
    const [a, b] = await open(name).finally(made.stop)
    assert.equal((b as PromiseRejectedResult).reason?.name, 'VersionError', '4')
    assert.equal(a.status, 'fulfilled', String((a as PromiseRejectedResult).reason))
    // The refusal cost the page nothing: one connection was made, none closed for it.
    assert.equal(made.count(), 1)
    const held = (a as PromiseFulfilledResult<IDBPDatabase>).value
    assert.equal(held.version, 5)
    // The version that did not open is not the page's: later calls work as before.
    assert.equal(await openAgentWebDB({ dbName: name }), held)
    await assert.rejects(openAgentWebDB({ dbName: name, version: 4 }), { name: 'VersionError' })
    await held.put(SECRETS_STORE, 'still open', 'k')
    assert.equal(await openAgentWebDB({ dbName: name }), held)
    assert.equal((await look(name)).version, 5)
  })
}

for (const [first, second] of [
  [4, 5],
  [5, 4],
]) {
  test(`order: ${first} then ${second} is refused, same tick and after, and changes nothing`, async () => {
    for (const sameTick of [true, false]) {
      const name = fresh()
      const a = openAgentWebDB({ dbName: name, version: first })
      if (!sameTick) await a
      await assert.rejects(openAgentWebDB({ dbName: name, version: second }), refused)
      assert.equal((await a).version, first)
      assert.equal((await openAgentWebDB({ dbName: name })).version, first)
      assert.equal(await openAgentWebDB({ dbName: name, version: first }), await a)
      assert.equal((await look(name)).version, first)
    }
  })
}

test('version below the one the page holds: refused, the connection kept, nothing remembered', async () => {
  const name = fresh()
  await make(name, 5, ALL)
  const held = await openAgentWebDB({ dbName: name })
  await assert.rejects(openAgentWebDB({ dbName: name, version: 4 }), {
    name: 'VersionError',
    message: new RegExp(`"${name}" is open at version 5, above the version 4 asked for`),
  })
  await held.put(SECRETS_STORE, 'v', 'k')
  assert.equal(await openAgentWebDB({ dbName: name }), held)
  // 4 is not the page's version: another one can be asked for.
  assert.equal((await openAgentWebDB({ dbName: name, version: 6 })).version, 6)
})

test('version: one whose open failed is not remembered', async () => {
  const name = fresh()
  const open = indexedDB.open.bind(indexedDB)
  indexedDB.open = ((db: string, version?: number) => {
    if (db === name && version === 4) throw new DOMException('no room', 'QuotaExceededError')
    return version === undefined ? open(db) : open(db, version)
  }) as typeof indexedDB.open
  try {
    const four = openAgentWebDB({ dbName: name, version: 4 })
    // Asked in the same tick: it named none, so it is not the failure's.
    const none = new IndexedDBStore({ dbName: name }).load('s')
    await assert.rejects(four, { name: 'QuotaExceededError' })
    await none
    assert.equal((await openAgentWebDB({ dbName: name })).version, 3)
    await assert.rejects(openAgentWebDB({ dbName: name, version: 4 }), {
      name: 'QuotaExceededError',
    })
    assert.equal((await openAgentWebDB({ dbName: name })).version, 3)
  } finally {
    indexedDB.open = open
  }
  assert.equal((await openAgentWebDB({ dbName: name, version: 4 })).version, 4)
})

test('version: a move whose upgrade fails leaves the page working, at the version it was', async () => {
  const name = fresh()
  await openAgentWebDB({ dbName: name })
  const open = indexedDB.open.bind(indexedDB)
  indexedDB.open = ((db: string, version?: number) => {
    if (db === name && version === 4) throw new DOMException('no room', 'QuotaExceededError')
    return version === undefined ? open(db) : open(db, version)
  }) as typeof indexedDB.open
  try {
    await assert.rejects(openAgentWebDB({ dbName: name, version: 4 }), {
      name: 'QuotaExceededError',
    })
  } finally {
    indexedDB.open = open
  }
  await new IndexedDBStore({ dbName: name }).append('s', { role: 'user', content: 'x' })
  assert.equal((await openAgentWebDB({ dbName: name })).version, 3)
})

// ── A held-back upgrade ──────────────────────────────────────────────────────

/** A connection that does not close when asked to: what holds an upgrade back. */
const stubborn = async (name: string, version: number) => {
  const db = await raw(name, version, ALL)
  db.onversionchange = null
  return db
}

const until = async (what: () => boolean, label = ''): Promise<void> => {
  for (let i = 0; i < 200 && !what(); i += 1) await new Promise((done) => setTimeout(done, 5))
  assert.ok(what(), label)
}

const pause = () => new Promise((done) => setTimeout(done, 30))

test('onBlocked: told once, the calls wait, and they end when the other connection closes', async () => {
  const name = fresh()
  const other = await stubborn(name, 3)
  let told = 0
  const onBlocked = () => void (told += 1)
  let ended = 0
  const count = <T>(p: Promise<T>) => p.then(() => void (ended += 1))
  // Two callers with one listener, and one with none.
  const calls = [
    count(openAgentWebDB({ dbName: name, version: 4, onBlocked })),
    count(new IndexedDBStore({ dbName: name, onBlocked }).load('s')),
    count(new IndexedDBStore({ dbName: name }).load('s')),
  ]
  await until(() => told > 0)
  // One that comes while it waits hears at once.
  let late = 0
  calls.push(
    count(new IndexedDBVault({ dbName: name, onBlocked: () => void (late += 1) }).listSecretIds()),
  )
  assert.equal(late, 1)
  // One that waits with a listener that was already told: not told twice.
  calls.push(count(new IndexedDBStore({ dbName: name, onBlocked }).load('s')))
  await pause()
  assert.deepEqual([told, ended], [1, 0])
  other.close()
  await Promise.all(calls)
  assert.deepEqual([told, late, ended], [1, 1, 5])
})

test('onBlocked: a move to a version that another connection holds back says so', async () => {
  const name = fresh()
  const other = await stubborn(name, 3)
  await openAgentWebDB({ dbName: name })
  let told = 0
  const moved = openAgentWebDB({ dbName: name, version: 4, onBlocked: () => void (told += 1) })
  await until(() => told === 1)
  other.close()
  assert.equal((await moved).version, 4)
})

test('onBlocked: not called when nothing holds the upgrade back, and what it throws is its own', async (t) => {
  let told = 0
  await openAgentWebDB({ dbName: fresh(), version: 4, onBlocked: () => void (told += 1) })
  assert.equal(told, 0)

  const warned = t.mock.method(console, 'warn', () => {})
  const name = fresh()
  const other = await stubborn(name, 3)
  const moved = openAgentWebDB({
    dbName: name,
    version: 4,
    onBlocked: () => {
      throw new Error('the host’s own bug')
    },
  })
  await until(() => warned.mock.callCount() === 1)
  other.close()
  assert.equal((await moved).version, 4)
})

test('onBlocked: every store passes it to the open', async () => {
  for (const [name, op] of Object.entries(OPERATIONS)) {
    const db = fresh()
    const other = await stubborn(db, 3)
    let told = 0
    const running = op(db, 4, () => void (told += 1))
    await until(() => told === 1, name)
    other.close()
    await running
  }
})

test('version: not a whole number of at least 3 is a RangeError naming it, and asks for nothing', async () => {
  const shown: [unknown, string][] = [
    [2, '2'],
    [1, '1'],
    [0, '0'],
    [3.5, '3.5'],
    ['4', '"4"'],
    [null, 'null'],
    [Number.NaN, 'null'],
    [1e300, '1e+300'],
    [2 ** 53, '9007199254740992'],
  ]
  for (const [bad, text] of shown) {
    const name = fresh()
    await assert.rejects(
      openAgentWebDB({ dbName: name, version: bad as number }),
      (e: Error) => e instanceof RangeError && e.message.endsWith(`, not ${text}`),
      String(bad),
    )
    assert.ok(!(await indexedDB.databases()).some((d) => d.name === name), String(bad))
    assert.equal((await openAgentWebDB({ dbName: name, version: 4 })).version, 4, String(bad))
  }
})

// ── Remembered for the life of the page ───────────────────────────────────────

test('remembered: after “delete everything” an opener that names none makes it at the page’s version', async () => {
  const name = fresh()
  await new IndexedDBStore({ dbName: name, version: 4 }).replace('s', [msg])
  await drop(name)
  assert.deepEqual(await new IndexedDBStore({ dbName: name }).load('s'), [])
  assert.equal((await look(name)).version, 4)
  await new IndexedDBStore({ dbName: name, version: 4 }).append('s', msg)
})

test('remembered: after the browser closed the connection', async () => {
  const name = fresh()
  const first = await openAgentWebDB({ dbName: name, version: 4 })
  forceCloseDatabase(unwrap(first))
  const second = await openAgentWebDB({ dbName: name })
  assert.notEqual(second, first)
  assert.equal(second.version, 4)
})

test('remembered: another tab’s upgrade above the page’s version shuts the page out', async () => {
  const name = fresh()
  await openAgentWebDB({ dbName: name, version: 4 })
  await make(name, 6, ALL)
  await assert.rejects(openAgentWebDB({ dbName: name }), { name: 'VersionError' })
})

// ── Operations in flight when the page moves to a version ─────────────────────

/** Run `during` once, inside the named WebCrypto call of the next operation. */
const during = async (
  method: 'encrypt' | 'generateKey',
  then: () => void,
  op: () => Promise<unknown>,
): Promise<void> => {
  const subtle = globalThis.crypto.subtle as unknown as Record<string, (...a: unknown[]) => unknown>
  const real = subtle[method]
  let fired = false
  subtle[method] = async (...args: unknown[]) => {
    subtle[method] = real
    fired = true
    then()
    // Time for a move that does not wait to close the connection.
    await new Promise((done) => setTimeout(done, 30))
    return real.apply(globalThis.crypto.subtle, args)
  }
  try {
    await op()
  } finally {
    subtle[method] = real
  }
  assert.equal(fired, true, method)
}

test('in flight: the vault’s write, asked for a version while it encrypts, lands', async () => {
  const name = fresh()
  const vault = new IndexedDBVault({ dbName: name })
  await vault.setSecret('warm', 'up')
  let moved: Promise<IDBPDatabase> | undefined
  await during(
    'encrypt',
    () => (moved = openAgentWebDB({ dbName: name, version: 4 })),
    () => vault.setSecret('k', 'v'),
  )
  assert.equal((await moved!).version, 4)
  assert.equal(await vault.getSecret('k'), 'v')
})

test('in flight: the vault key, asked for a version while it is generated, is stored', async () => {
  const name = fresh()
  await openAgentWebDB({ dbName: name })
  let moved: Promise<IDBPDatabase> | undefined
  await during(
    'generateKey',
    () => (moved = openAgentWebDB({ dbName: name, version: 4 })),
    () => getOrCreateVaultKey(name),
  )
  const db = await moved!
  assert.equal(await db.count(KEYS_STORE), 1)
})

test('in flight: no operation of any store is broken by the move, at whatever moment it is asked', async () => {
  for (const [name, op] of Object.entries(OPERATIONS)) {
    // `ticks`: how far the operation got before the page asked for its version.
    for (let ticks = 0; ticks < 12; ticks += 1) {
      const db = fresh()
      await openAgentWebDB({ dbName: db })
      const running = op(db)
      for (let i = 0; i < ticks; i += 1) await null
      const moved = openAgentWebDB({ dbName: db, version: 4 })
      await assert.doesNotReject(running, `${name} after ${ticks} ticks`)
      assert.equal((await moved).version, 4, name)
    }
  }
})

// ── Two tabs ──────────────────────────────────────────────────────────────────

test('two tabs: one asks for a version - it is not held up, and the other carries on at it', async () => {
  const name = fresh()
  const tab = await otherTab()
  const mine = new IndexedDBStore({ dbName: name })
  await mine.replace('s', [msg])
  assert.equal((await tab.openAgentWebDB({ dbName: name, version: 4 })).version, 4)
  await mine.append('s', msg)
  assert.deepEqual(await mine.load('s'), [msg, msg])
  assert.equal((await openAgentWebDB({ dbName: name })).version, 4)
})

test('two tabs: after one deletes everything, the one that asked for a version brings it back to it', async () => {
  const name = fresh()
  const tab = await otherTab()
  await tab.openAgentWebDB({ dbName: name, version: 4 })
  await drop(name)
  // This page never asked: it makes the database at the package's own version ...
  await new IndexedDBStore({ dbName: name }).append('s', msg)
  assert.equal((await look(name)).version, 3)
  // ... and the other page moves it up again, what was written kept; this one carries on.
  const theirs = await tab.openAgentWebDB({ dbName: name })
  assert.equal(theirs.version, 4)
  assert.deepEqual(await theirs.get(SESSIONS_STORE, 's'), [msg])
  await new IndexedDBStore({ dbName: name }).append('s', msg)
  assert.equal((await openAgentWebDB({ dbName: name })).version, 4)
})

test('two tabs: two versions - the higher shuts the lower out', async () => {
  const name = fresh()
  const tab = await otherTab()
  await openAgentWebDB({ dbName: name, version: 4 })
  assert.equal((await tab.openAgentWebDB({ dbName: name, version: 5 })).version, 5)
  await assert.rejects(openAgentWebDB({ dbName: name }), { name: 'VersionError' })
  assert.equal((await tab.openAgentWebDB({ dbName: name })).version, 5)
})

test('two tabs: a write in flight when ANOTHER tab upgrades fails, as before; the next one works', async () => {
  const name = fresh()
  const tab = await otherTab()
  const vault = new IndexedDBVault({ dbName: name })
  await vault.setSecret('warm', 'up')
  let theirs: Promise<IDBPDatabase> | undefined
  await assert.rejects(
    during(
      'encrypt',
      () => (theirs = tab.openAgentWebDB({ dbName: name, version: 4 })),
      () => vault.setSecret('k', 'v'),
    ),
    { name: 'InvalidStateError' },
  )
  assert.equal((await theirs!).version, 4)
  await vault.setSecret('k', 'v')
  assert.equal(await vault.getSecret('k'), 'v')
})
