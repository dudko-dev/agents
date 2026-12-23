// The app's own openers open a database the move has raised as it is (`versionToOpen`): the data is
// there, and an upgrade makes only what is missing. They raise nothing themselves.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DATABASES, OPEN_AT, STORAGE, versionToOpen } from '../src/storage.ts'

const modelsDb = await import('../src/state/models-db.ts')
const clips = await import('../src/voice-clone/clips.ts')
const { FactsStore } = await import('../src/memory/store.ts')
const { IdbKnowledgeStore } = await import('../src/knowledge/db.ts')

/** A database as the release before left it: version `version`, one store, one record. */
const seed = (name: string, version: number, store: string, keyPath: string, value: object) =>
  new Promise<void>((resolve, reject) => {
    const open = indexedDB.open(name, version)
    open.onupgradeneeded = () => open.result.createObjectStore(store, { keyPath })
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const t = db.transaction(store, 'readwrite')
      t.objectStore(store).put(value)
      t.oncomplete = () => {
        db.close()
        resolve()
      }
    }
  })

/** The move's raise of a database: opened one version up, nothing else changed. */
const raise = (name: string, version: number) =>
  new Promise<void>((resolve, reject) => {
    const open = indexedDB.open(name, version)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      open.result.close()
      resolve()
    }
  })

const versionOf = async (name: string): Promise<number | undefined> =>
  (await indexedDB.databases()).find((d) => d.name === name)?.version

test('the numbers are the ones the app has used all along, and nothing assigns them', () => {
  assert.deepEqual(OPEN_AT, { models: 1, memory: 1, voices: 1, knowledge: 2 })
  assert.ok(Object.isFrozen(OPEN_AT))
  assert.ok((DATABASES as readonly string[]).includes(STORAGE.store))
})

test('a database is opened at the version it was found at, one above the app’s number at most', async () => {
  const name = 'versions'
  assert.equal(await versionToOpen(name, 2), 2, 'none there')
  await raise(name, 1)
  assert.equal(await versionToOpen(name, 2), 2, 'older: upgraded')
  await raise(name, 2)
  assert.equal(await versionToOpen(name, 2), 2)
  await raise(name, 3)
  assert.equal(await versionToOpen(name, 2), 3, 'raised by the move')
  await raise(name, 4)
  assert.equal(await versionToOpen(name, 2), 2, 'raised further: not this app’s to open')
})

test('the model records of a raised database are read as they are', async () => {
  const record = { provider: 'openai', listing: { at: 1, models: [] }, overrides: {} }
  await seed(STORAGE.models, 1, 'models', 'provider', record)
  await raise(STORAGE.models, 2)
  assert.deepEqual(await modelsDb.getModels('openai'), record)
  assert.equal(await versionOf(STORAGE.models), 2)
})

test('the notes of a raised database are read as they are', async () => {
  const fact = { id: 'fabcdefgh', text: 'likes tea', at: 5, by: 'person' }
  await seed(STORAGE.memory, 1, 'facts', 'id', fact)
  await raise(STORAGE.memory, 2)
  const notes = new FactsStore()
  await notes.load()
  assert.deepEqual(
    notes.list().map((f) => f.text),
    ['likes tea'],
  )
  assert.equal(await versionOf(STORAGE.memory), 2)
})

test('the clips of a raised database are read as they are', async () => {
  await seed(STORAGE.voices, 1, 'clips', 'name', {
    name: 'Mine',
    clip: new Blob(['abc'], { type: 'audio/wav' }),
    savedAt: 1,
  })
  await raise(STORAGE.voices, 2)
  assert.equal(await (await clips.keptClip('Mine'))?.text(), 'abc')
  assert.equal(await versionOf(STORAGE.voices), 2)
})

test('the index of a raised database is read as it is, and a fresh one is made whole', async () => {
  const meta = { format: 1, tokenizer: 't' }
  const first = new IdbKnowledgeStore(() => {}, STORAGE.search)
  await first.reset(meta as never)
  assert.equal(await versionOf(STORAGE.search), 2)
  await raise(STORAGE.search, 3)
  const raised = new IdbKnowledgeStore(() => {}, STORAGE.search)
  assert.deepEqual(await raised.meta(), meta)
  assert.equal(await versionOf(STORAGE.search), 3)
  // No database at all: made at the app's own number.
  const fresh = new IdbKnowledgeStore(() => {}, STORAGE.knowledge)
  await fresh.reset(meta as never)
  assert.deepEqual(await fresh.meta(), meta)
  assert.equal(await versionOf(STORAGE.knowledge), 2)
})
