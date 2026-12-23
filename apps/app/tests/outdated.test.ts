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
