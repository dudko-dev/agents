import 'fake-indexeddb/auto'
import { forceCloseDatabase } from 'fake-indexeddb'
import { unwrap } from 'idb'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  FILES_STORE,
  IndexedDBRunStore,
  IndexedDBStore,
  IndexedDBVault,
  KEYS_STORE,
  VaultCredentialStore,
  RUNS_STORE,
  SECRETS_STORE,
  SESSIONS_STORE,
  VirtualFileSystem,
  getOrCreateVaultKey,
  type RunSnapshot,
  openAgentWebDB,
} from '../dist/index.js'
import { VaultOAuthStorage } from '../dist/mcp.js'

// `version` is an option of the opener: a host that moves its data out of the database (the React
// app, in the release that switches to the new storage) opens it one version up, so that every
// older copy of the package - which opens with its own, lower, version - gets `VersionError` and
// cannot write what the new release now owns. The DEFAULT stays the package's own (3): a host
// that does not ask is never moved to a version it cannot go back from.

let n = 0
const fresh = () => `version-option-${(n += 1)}`

/** The version a database is at, read by a second connection with no version (never upgrades). */
const versionOf = (name: string) =>
  new Promise<number>((resolve, reject) => {
    const r = indexedDB.open(name)
    r.onsuccess = () => {
      const v = r.result.version
      r.result.close()
      resolve(v)
    }
    r.onerror = () => reject(r.error)
  })

/** What an older copy of the package does: open at its own, lower, version. */
const openAs = (name: string, version: number) =>
  new Promise<'opened' | string>((resolve) => {
    const r = indexedDB.open(name, version)
    r.onsuccess = () => {
      r.result.close()
      resolve('opened')
    }
    r.onerror = () => resolve(r.error?.name ?? 'error')
    r.onblocked = () => resolve('blocked')
  })

test('default: the package opens at its own version, 3, as it always did', async () => {
  const name = fresh()
  const db = await openAgentWebDB({ dbName: name })
  assert.equal(db.version, 3)
  for (const s of [KEYS_STORE, SECRETS_STORE, SESSIONS_STORE, FILES_STORE, RUNS_STORE]) {
    assert.ok(db.objectStoreNames.contains(s), s)
  }
})

test('version: the database is opened at that version and has every store', async () => {
  const name = fresh()
  const db = await openAgentWebDB({ dbName: name, version: 4 })
  assert.equal(db.version, 4)
  assert.equal(await versionOf(name), 4)
  for (const s of [KEYS_STORE, SECRETS_STORE, SESSIONS_STORE, FILES_STORE, RUNS_STORE]) {
    assert.ok(db.objectStoreNames.contains(s), s)
  }
})

test('version: an older copy (opening at 3) gets VersionError - that is the shut-out', async () => {
  const name = fresh()
  await openAgentWebDB({ dbName: name, version: 4 })
  // The connection of the new release is closed first, as a tab that went away would have.
  forceCloseDatabase(unwrap(await openAgentWebDB({ dbName: name, version: 4 })))
  assert.equal(await openAs(name, 3), 'VersionError')
  assert.equal(await openAs(name, 4), 'opened')
})

test('version: a database at 3 with data is upgraded to 4, the data kept (an upgrade only adds)', async () => {
  const name = fresh()
  const old = new IndexedDBVault({ dbName: name })
  await old.setSecret('a', 'one')
  assert.equal(await versionOf(name), 3)
  forceCloseDatabase(unwrap(await openAgentWebDB({ dbName: name })))
  const next = new IndexedDBVault({ dbName: name, version: 4 })
  assert.equal(await next.getSecret('a'), 'one')
  assert.equal(await versionOf(name), 4)
})

// Every way into the database, each as the FIRST use of a database of its own: the version is the
// one it was given, not the default (a method that forgot it would open at 3 and then every other
// method, asking for 4, would be refused).
const run = (): RunSnapshot =>
  ({
    runId: 'r',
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
  }) as unknown as RunSnapshot

const WAYS: Record<string, (dbName: string) => Promise<unknown>> = {
  'IndexedDBVault.setSecret': (d) =>
    new IndexedDBVault({ dbName: d, version: 4 }).setSecret('k', 'v'),
  'IndexedDBVault.getSecret': (d) => new IndexedDBVault({ dbName: d, version: 4 }).getSecret('k'),
  'IndexedDBVault.deleteSecret': (d) =>
    new IndexedDBVault({ dbName: d, version: 4 }).deleteSecret('k'),
  'IndexedDBVault.listSecretIds': (d) =>
    new IndexedDBVault({ dbName: d, version: 4 }).listSecretIds(),
  getOrCreateVaultKey: (d) => getOrCreateVaultKey(d, 4),
  'IndexedDBStore.load': (d) => new IndexedDBStore({ dbName: d, version: 4 }).load('c'),
  'IndexedDBStore.replace': (d) =>
    new IndexedDBStore({ dbName: d, version: 4 }).replace('c', [{ role: 'user', content: 'hi' }]),
  'IndexedDBStore.append': (d) =>
    new IndexedDBStore({ dbName: d, version: 4 }).append('c', { role: 'user', content: 'hi' }),
  'IndexedDBStore.clear': (d) => new IndexedDBStore({ dbName: d, version: 4 }).clear('c'),
  'IndexedDBStore.listSessions': (d) =>
    new IndexedDBStore({ dbName: d, version: 4 }).listSessions(),
  'IndexedDBRunStore.onRunStart': (d) =>
    new IndexedDBRunStore({ dbName: d, version: 4 }).onRunStart(run()),
  'IndexedDBRunStore.loadRun': (d) => new IndexedDBRunStore({ dbName: d, version: 4 }).loadRun('r'),
  'IndexedDBRunStore.resumable': (d) =>
    new IndexedDBRunStore({ dbName: d, version: 4 }).resumable(),
  'IndexedDBRunStore.delete': (d) => new IndexedDBRunStore({ dbName: d, version: 4 }).delete('r'),
  'IndexedDBRunStore.clear': (d) => new IndexedDBRunStore({ dbName: d, version: 4 }).clear(),
  'IndexedDBRunStore.onRunComplete': (d) =>
    new IndexedDBRunStore({ dbName: d, version: 4 }).onRunComplete({
      ...run(),
      status: 'complete',
    }),
  'VirtualFileSystem.write': (d) =>
    new VirtualFileSystem({ dbName: d, version: 4 }).write('/a', 'a'),
  'VirtualFileSystem.read': (d) => new VirtualFileSystem({ dbName: d, version: 4 }).read('/a'),
  'VirtualFileSystem.list': (d) => new VirtualFileSystem({ dbName: d, version: 4 }).list(),
  'VirtualFileSystem.delete': (d) => new VirtualFileSystem({ dbName: d, version: 4 }).delete('/a'),
  'VaultCredentialStore.setApiKey': (d) =>
    new VaultCredentialStore({ dbName: d, version: 4 }).setApiKey('openai', 'sk-one'),
  'VaultCredentialStore.getApiKey': (d) =>
    new VaultCredentialStore({ dbName: d, version: 4 }).getApiKey('openai'),
  'VaultOAuthStorage.set': (d) =>
    new VaultOAuthStorage({ dbName: d, version: 4 }).set('https://mcp.example/t', '{"a":1}'),
  'VaultOAuthStorage.get': (d) =>
    new VaultOAuthStorage({ dbName: d, version: 4 }).get('https://mcp.example/t'),
}

for (const [way, use] of Object.entries(WAYS)) {
  test(`version: ${way} opens the database at the version it was given`, async () => {
    const name = fresh()
    await use(name)
    assert.equal(await versionOf(name), 4)
  })
}

test('version: the same version again reuses the one connection', async () => {
  const name = fresh()
  const a = await openAgentWebDB({ dbName: name, version: 4 })
  const b = await openAgentWebDB({ dbName: name, version: 4 })
  assert.equal(a, b)
})

test('version: asking for another version than the open one is refused, not upgraded under its users', async () => {
  const name = fresh()
  await openAgentWebDB({ dbName: name, version: 4 })
  await assert.rejects(openAgentWebDB({ dbName: name, version: 5 }), /already open .* version 4/)
  assert.equal(await versionOf(name), 4)
})

test('version: an opener that names none uses the open connection, whatever its version', async () => {
  const name = fresh()
  const a = await openAgentWebDB({ dbName: name, version: 4 })
  const b = await openAgentWebDB({ dbName: name })
  assert.equal(a, b)
  assert.equal(b.version, 4)
})

test('version: a version the database is already above fails with VersionError, and is not cached', async () => {
  const name = fresh()
  forceCloseDatabase(unwrap(await openAgentWebDB({ dbName: name, version: 4 })))
  await assert.rejects(openAgentWebDB({ dbName: name, version: 3 }), { name: 'VersionError' })
  // The failed open stays no cached rejection: asking for the right version works.
  const db = await openAgentWebDB({ dbName: name, version: 4 })
  assert.equal(db.version, 4)
})

test('version: not a whole number of at least 1 is a RangeError, and nothing is opened', async () => {
  for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    const name = fresh()
    await assert.rejects(openAgentWebDB({ dbName: name, version: bad }), RangeError, String(bad))
    const names = (await indexedDB.databases()).map((d) => d.name)
    assert.ok(!names.includes(name), `${bad}: a database was made`)
  }
})

test('version: databases of other names are independent', async () => {
  const a = fresh()
  const b = fresh()
  await openAgentWebDB({ dbName: a, version: 4 })
  await openAgentWebDB({ dbName: b })
  assert.equal(await versionOf(a), 4)
  assert.equal(await versionOf(b), 3)
})
