// A page older than the data: the numbers it compares with are the ones its own opens make (too low
// a number would call a healthy device newer), a database above them is told, and asking changes
// nothing - no database made, none upgraded.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openAgentWebDB } from '@dudko.dev/agent-web'
import { ChatHistoryStore } from '@dudko.dev/agent-web-react'
import { BUILT_IN_VERSIONS, DATABASES, STORAGE } from '../src/storage.ts'

const { pageOutdated } = await import('../src/state/outdated.ts')
const modelsDb = await import('../src/state/models-db.ts')
const clips = await import('../src/voice-clone/clips.ts')
const { FactsStore } = await import('../src/memory/store.ts')
const { IdbKnowledgeStore } = await import('../src/knowledge/db.ts')

const versions = async () =>
  Object.fromEntries((await indexedDB.databases()).map((d) => [d.name!, d.version!]))

/** An open at `version`, closed again. */
const openAt = (name: string, version: number) =>
  new Promise<void>((resolve, reject) => {
    const req = indexedDB.open(name, version)
    req.onsuccess = () => {
      req.result.close()
      resolve()
    }
    req.onerror = () => reject(req.error)
  })

const erase = async () => {
  for (const { name } of await indexedDB.databases()) {
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase(name!)
      req.onsuccess = () => resolve()
    })
  }
}

test('every database the app opens has a number here, but those of the storage ports', () => {
  const ports: string[] = [STORAGE.store, STORAGE.search]
  assert.deepEqual(
    Object.keys(BUILT_IN_VERSIONS).sort(),
    DATABASES.filter((name) => !ports.includes(name)).sort(),
  )
})

test('with no database: not out of date, and none is made', async () => {
  assert.equal(await pageOutdated(), false)
  assert.deepEqual(await versions(), {})
})

test('any one database above its number: out of date, and nothing is changed', async () => {
  for (const [name, version] of Object.entries(BUILT_IN_VERSIONS)) {
    await erase()
    await openAt(name, version + 1)
    assert.equal(await pageOutdated(), true, name)
    assert.deepEqual(await versions(), { [name]: version + 1 }, name)
  }
})

test('an older database is not out of date, and is not upgraded by the question', async () => {
  await erase()
  await openAt(STORAGE.core, 1)
  assert.equal(await pageOutdated(), false)
  assert.deepEqual(await versions(), { [STORAGE.core]: 1 })
})

// A tab of an older build holds a database: the app's own upgrade must be the one that hears it is
// held up. A check that asks for a number stands in line before it, and it hears nothing.
for (const [name, version] of Object.entries(BUILT_IN_VERSIONS)) {
  const older = Math.max(1, version - 1)
  for (const listing of [true, false]) {
    test(`${name} held at ${older}: the check asks no upgrade${listing ? '' : ', without databases()'}`, async (t) => {
      await erase()
      const list = indexedDB.databases.bind(indexedDB)
      if (!listing) {
        indexedDB.databases = () => Promise.reject(new TypeError('not here'))
        t.after(() => {
          indexedDB.databases = list
        })
      }
      const held = await new Promise<IDBDatabase>((resolve) => {
        const req = indexedDB.open(name, older)
        req.onsuccess = () => resolve(req.result)
      })
      let asked = 0
      held.onversionchange = () => asked++
      assert.equal(await pageOutdated(), false)
      assert.equal(asked, 0)
      if (version === older) return held.close()
      // The app's own open, next: it is the one told it is held up.
      let blocked = 0
      await new Promise<void>((resolve) => {
        const req = indexedDB.open(name, version)
        req.onblocked = () => {
          blocked++
          held.close()
        }
        req.onsuccess = () => {
          req.result.close()
          resolve()
        }
        setTimeout(() => held.close(), 1000)
      })
      assert.equal(blocked, 1)
    })
  }
}

test('where the browser cannot list its databases, the core’s number answers for all', async (t) => {
  const list = indexedDB.databases.bind(indexedDB)
  await erase()
  t.after(() => {
    indexedDB.databases = list
  })
  indexedDB.databases = undefined as never
  assert.equal(await pageOutdated(), false)
  assert.deepEqual(await list(), [], 'none made')
  await openAt(STORAGE.core, 1)
  assert.equal(await pageOutdated(), false)
  await openAt(STORAGE.core, BUILT_IN_VERSIONS[STORAGE.core]! + 1)
  assert.equal(await pageOutdated(), true)
  assert.deepEqual(
    (await list()).map((d) => [d.name, d.version]),
    [[STORAGE.core, BUILT_IN_VERSIONS[STORAGE.core]! + 1]],
  )
})

test('a browser that does not answer is not waited for', async (t) => {
  const list = indexedDB.databases.bind(indexedDB)
  t.after(() => {
    indexedDB.databases = list
  })
  indexedDB.databases = () => new Promise(() => {})
  const from = Date.now()
  assert.equal(await pageOutdated(), false)
  assert.ok(Date.now() - from < 900)
})

// Last: the app's openers keep their connections, which would answer a later deletion.
test('the numbers are the ones the opens of the app and of its packages make', async () => {
  await erase()
  for (const name of [STORAGE.core, STORAGE.files, STORAGE.lessons, STORAGE.skills]) {
    ;(await openAgentWebDB({ dbName: name })).close()
  }
  await new ChatHistoryStore({ dbName: STORAGE.chats }).list()
  await modelsDb.getModels('openai')
  await new FactsStore().load()
  await clips.keptClip('a-voice')
  await new IdbKnowledgeStore(() => {}).meta()
  assert.deepEqual(await versions(), { ...BUILT_IN_VERSIONS })
  assert.equal(await pageOutdated(), false)
  assert.deepEqual(await versions(), { ...BUILT_IN_VERSIONS })
})
