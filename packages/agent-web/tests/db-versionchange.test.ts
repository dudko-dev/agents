import 'fake-indexeddb/auto'
import { forceCloseDatabase } from 'fake-indexeddb'
import { unwrap } from 'idb'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  IndexedDBRunStore,
  IndexedDBStore,
  IndexedDBVault,
  KEYS_STORE,
  SECRETS_STORE,
  VaultCredentialStore,
  VfsSkillStore,
  VirtualFileSystem,
  decryptJSON,
  encryptJSON,
  getOrCreateVaultKey,
  openAgentWebDB,
  type EncryptedBlob,
  type RunSnapshot,
} from '../dist/index.js'
import { VaultOAuthStorage } from '../dist/mcp.js'

// Several tabs share the core's IndexedDB. Another tab's `indexedDB.deleteDatabase` (its "delete
// everything") or an upgrade by a newer copy of the package sends `versionchange` to every open
// connection, and waits - `blocked` - until each one is closed. The core's one connection per
// database closes at once, so the other tab goes ahead; the next use here opens the database
// again (a new, empty one after a deletion). In fake-indexeddb, as in a browser, the request of
// "the other tab" is simply a second connection of the same name.

let n = 0
const freshName = () => `versionchange-${(n += 1)}`

/**
 * Held up: the test has its answer. The request would wait for ever - and keep the process alive -,
 * so the connection the core left open is closed the way the browser would close it.
 */
const unblock = (name: string) =>
  void openAgentWebDB({ dbName: name }).then((db) => forceCloseDatabase(unwrap(db)))

/** What a second connection's deletion came to: done, or held up by a connection left open. */
const deleteFromAnotherConnection = (name: string) =>
  new Promise<'deleted' | 'blocked'>((resolve, reject) => {
    const r = indexedDB.deleteDatabase(name)
    r.onsuccess = () => resolve('deleted')
    r.onblocked = () => {
      resolve('blocked')
      unblock(name)
    }
    r.onerror = () => reject(r.error)
  })

/** A second connection upgrading the database (a newer copy of the package, in another tab). */
const upgradeFromAnotherConnection = (name: string, version: number) =>
  new Promise<'upgraded' | 'blocked'>((resolve, reject) => {
    const r = indexedDB.open(name, version)
    r.onsuccess = () => {
      r.result.close()
      resolve('upgraded')
    }
    r.onblocked = () => {
      resolve('blocked')
      unblock(name)
    }
    r.onerror = () => reject(r.error)
  })

const snapshot = (runId: string): RunSnapshot =>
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
  }) as unknown as RunSnapshot

/**
 * Every store of the core that keeps something in IndexedDB, on its own database: what it holds
 * before, how to tell it is gone, and that it works again. They all share one connection per
 * database (`openAgentWebDB`), which is what is closed.
 */
const STORES: Record<
  string,
  (dbName: string) => {
    fill: () => Promise<void>
    gone: () => Promise<boolean>
    again: () => Promise<void>
  }
> = {
  IndexedDBVault: (dbName) => {
    const vault = new IndexedDBVault({ dbName })
    return {
      fill: () => vault.setSecret('a', 'one'),
      gone: async () => (await vault.getSecret('a')) === undefined,
      again: async () => {
        await vault.setSecret('b', 'two')
        assert.equal(await vault.getSecret('b'), 'two')
      },
    }
  },
  VaultCredentialStore: (dbName) => {
    const store = new VaultCredentialStore({ dbName })
    return {
      fill: () => store.setApiKey('openai', 'sk-one'),
      gone: async () => (await store.getApiKey('openai')) === undefined,
      again: async () => {
        await store.setApiKey('openai', 'sk-two')
        assert.equal(await store.getApiKey('openai'), 'sk-two')
      },
    }
  },
  VaultOAuthStorage: (dbName) => {
    const store = new VaultOAuthStorage({ dbName })
    return {
      fill: () => store.set('https://mcp.example/tokens', '{"a":1}'),
      gone: async () => (await store.get('https://mcp.example/tokens')) === undefined,
      again: async () => {
        await store.set('https://mcp.example/tokens', '{"b":2}')
        assert.equal(await store.get('https://mcp.example/tokens'), '{"b":2}')
      },
    }
  },
  IndexedDBStore: (dbName) => {
    const memory = new IndexedDBStore({ dbName })
    return {
      fill: () => memory.replace('chat-1', [{ role: 'user', content: 'hi' }]),
      gone: async () => (await memory.load('chat-1')).length === 0,
      again: async () => {
        await memory.append('chat-1', { role: 'user', content: 'again' })
        assert.deepEqual(await memory.load('chat-1'), [{ role: 'user', content: 'again' }])
      },
    }
  },
  IndexedDBRunStore: (dbName) => {
    const runs = new IndexedDBRunStore({ dbName })
    return {
      fill: () => runs.onRunStart(snapshot('r1')),
      gone: async () => (await runs.loadRun('r1')) === null,
      again: async () => {
        await runs.onRunStart(snapshot('r2'))
        assert.equal((await runs.loadRun('r2'))?.runId, 'r2')
      },
    }
  },
  VirtualFileSystem: (dbName) => {
    const files = new VirtualFileSystem({ dbName })
    return {
      fill: async () => void (await files.write('/a.md', 'one')),
      gone: async () => (await files.list()).length === 0,
      again: async () => {
        await files.write('/b.md', 'two')
        assert.equal((await files.read('/b.md'))?.content, 'two')
      },
    }
  },
  VfsSkillStore: (dbName) => {
    const skills = new VfsSkillStore(new VirtualFileSystem({ dbName }))
    const skill = (name: string) => ({ name, description: 'd', content: 'c' })
    return {
      fill: () => skills.save(skill('first')),
      gone: async () => (await skills.list()).length === 0,
      again: async () => {
        await skills.save(skill('second'))
        assert.deepEqual(
          (await skills.list()).map((s) => s.name),
          ['second'],
        )
      },
    }
  },
}

for (const [name, make] of Object.entries(STORES)) {
  test(`versionchange: another connection deletes the database under an open ${name} - it is not held up, and the store works again on a new, empty database`, async () => {
    const dbName = freshName()
    const store = make(dbName)
    await store.fill()
    assert.equal(await store.gone(), false, 'it holds something (its connection is open)')
    assert.equal(await deleteFromAnotherConnection(dbName), 'deleted')
    assert.equal(await store.gone(), true, 'what it held went with the database')
    await store.again()
  })
}

test('versionchange: the vault after a deletion writes under the NEW database’s key - a secret it stores can be read with what that database holds', async () => {
  const dbName = freshName()
  const vault = new IndexedDBVault({ dbName })
  await vault.setSecret('a', 'one')
  const before = await getOrCreateVaultKey(dbName)
  assert.equal(await deleteFromAnotherConnection(dbName), 'deleted')
  await vault.setSecret('b', 'two')
  // What a reload would find: the key and the secret in the database itself, matching.
  const db = await openAgentWebDB({ dbName })
  const key = (await db.get(KEYS_STORE, 'vault-key-v1')) as CryptoKey | undefined
  assert.ok(key, 'the new database holds a key')
  const blob = (await db.get(SECRETS_STORE, 'b')) as EncryptedBlob
  assert.equal(await decryptJSON<string>(key, blob), 'two')
  // A new key (a stored CryptoKey is a clone: compared by what it decrypts, not by identity).
  await assert.rejects(decryptJSON(before, blob), 'the deleted database’s key does not read it')
  const now = await encryptJSON(await getOrCreateVaultKey(dbName), 'x')
  assert.equal(await decryptJSON<string>(key, now), 'x', 'the key the vault uses is that one')
})

test('versionchange: a secret being encrypted while the database is deleted is refused - never written under a key the new database does not hold', async () => {
  const dbName = freshName()
  const vault = new IndexedDBVault({ dbName })
  await vault.setSecret('warm', 'up')
  // Hold the encryption: the deletion happens while it runs.
  const subtle = crypto.subtle
  const real = subtle.encrypt.bind(subtle)
  let entered!: () => void
  const inEncrypt = new Promise<void>((r) => (entered = r))
  let release!: () => void
  const released = new Promise<void>((r) => (release = r))
  Object.defineProperty(subtle, 'encrypt', {
    configurable: true,
    value: async (...args: Parameters<SubtleCrypto['encrypt']>) => {
      entered()
      await released
      return real(...args)
    },
  })
  try {
    const writing = vault.setSecret('late', 'value')
    await inEncrypt
    assert.equal(await deleteFromAnotherConnection(dbName), 'deleted')
    release()
    await assert.rejects(writing, { name: 'InvalidStateError' })
  } finally {
    delete (subtle as unknown as Record<string, unknown>).encrypt
  }
  assert.equal(await vault.getSecret('late'), undefined, 'nothing was written')
  // Once, not forever: the next write goes to the new database, under its key.
  await vault.setSecret('late', 'value')
  assert.equal(await vault.getSecret('late'), 'value')
})

test('versionchange: an upgrade by another connection (a newer copy) is not held up either; this copy then cannot open it, saying so', async () => {
  const dbName = freshName()
  const memory = new IndexedDBStore({ dbName })
  await memory.replace('s', [{ role: 'user', content: 'hi' }])
  assert.equal(await upgradeFromAnotherConnection(dbName, 99), 'upgraded')
  await assert.rejects(memory.load('s'), { name: 'VersionError' })
  // Each call asks again (nothing failed is kept): once the database is back to what this copy
  // knows - deleted here - it opens again.
  assert.equal(await deleteFromAnotherConnection(dbName), 'deleted')
  assert.deepEqual(await memory.load('s'), [])
})

test('versionchange: after an upgrade a page that asked for a version cannot open it, saying so', async () => {
  const dbName = freshName()
  const memory = new IndexedDBStore({ dbName, version: 3 })
  await memory.replace('s', [{ role: 'user', content: 'hi' }])
  assert.equal(await upgradeFromAnotherConnection(dbName, 99), 'upgraded')
  await assert.rejects(memory.load('s'), { name: 'VersionError' })
  // Each call asks again (nothing failed is kept): once the database is back to what this page
  // asked for - deleted here - it opens again.
  assert.equal(await deleteFromAnotherConnection(dbName), 'deleted')
  assert.deepEqual(await memory.load('s'), [])
})

test('versionchange: a connection the browser closed by itself (site data cleared) is let go - the next use opens a new one', async () => {
  const dbName = freshName()
  const memory = new IndexedDBStore({ dbName })
  await memory.replace('s', [{ role: 'user', content: 'hi' }])
  const first = await openAgentWebDB({ dbName })
  forceCloseDatabase(unwrap(first))
  const second = await openAgentWebDB({ dbName })
  assert.notEqual(second, first)
  assert.deepEqual(await memory.load('s'), [{ role: 'user', content: 'hi' }])
})

test('versionchange: one connection per database, kept while nobody asks for it', async () => {
  const dbName = freshName()
  const a = await openAgentWebDB({ dbName })
  assert.equal(await openAgentWebDB({ dbName }), a)
  assert.equal(await deleteFromAnotherConnection(dbName), 'deleted')
  const b = await openAgentWebDB({ dbName })
  assert.notEqual(b, a, 'a new connection after the deletion')
  assert.equal(await openAgentWebDB({ dbName }), b)
})
