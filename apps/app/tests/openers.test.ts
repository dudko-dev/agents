// The app's own openers open at the app's own numbers (`OPEN_AT`), in every build: a database the
// move has raised refuses them, so a window of this build reads nothing from it and puts nothing
// into it. One thing still reaches it, and only takes away: search by meaning turned off.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openVersion, useRaised } from '../src/state/versions.ts'
import { DATABASES, OPEN_AT, STORAGE } from '../src/storage.ts'

const modelsDb = await import('../src/state/models-db.ts')
const clips = await import('../src/voice-clone/clips.ts')
const { FactsStore } = await import('../src/memory/store.ts')
const { IdbKnowledgeStore } = await import('../src/knowledge/db.ts')
const { dropKnowledgeIndex, dropKnowledgeVectors } = await import('../src/knowledge/drop.ts')

/** An open at `version` (the one it has when left out): the database made with `upgrade`. */
const open = (name: string, version?: number, upgrade?: (db: IDBDatabase) => void) =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(name, version)
    req.onupgradeneeded = () => upgrade?.(req.result)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })

const done = (t: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve()
    t.onerror = () => reject(t.error)
  })

/**
 * A database of the release before, moved: one record in `store`, then raised by one, as the move
 * does.
 */
const moved = async (name: string, was: number, store: string, keyPath: string, value: object) => {
  const db = await open(name, was, (made) => made.createObjectStore(store, { keyPath }))
  const t = db.transaction(store, 'readwrite')
  t.objectStore(store).put(value)
  await done(t)
  db.close()
  ;(await open(name, was + 1)).close()
}

/** What is in the database now, read as it is. */
const contents = async (name: string, store: string) => {
  const db = await open(name)
  const all = await new Promise<unknown[]>((resolve, reject) => {
    const req = db.transaction(store).objectStore(store).getAll()
    req.onsuccess = () => resolve(req.result as unknown[])
    req.onerror = () => reject(req.error)
  })
  const version = db.version
  db.close()
  return { version, all }
}

test('the numbers are the ones the app has used all along, and nothing assigns them', () => {
  assert.deepEqual(OPEN_AT, { models: 1, memory: 1, voices: 1, knowledge: 2 })
  assert.ok(Object.isFrozen(OPEN_AT))
  assert.ok((DATABASES as readonly string[]).includes(STORAGE.store))
})

test('the raised model records are neither read nor written', async () => {
  const record = { provider: 'openai', listing: { at: 1, models: [] }, overrides: {} }
  await moved(STORAGE.models, 1, 'models', 'provider', record)
  assert.equal(await modelsDb.getModels('openai'), undefined)
  await modelsDb.putModels({ ...record, listing: { at: 2, models: [] } } as never)
  assert.deepEqual(await contents(STORAGE.models, 'models'), { version: 2, all: [record] })
})

test('the raised notes are neither read nor written', async () => {
  const fact = { id: 'fabcdefgh', text: 'likes tea', at: 5, by: 'person' }
  await moved(STORAGE.memory, 1, 'facts', 'id', fact)
  const notes = new FactsStore()
  await notes.load()
  assert.deepEqual(notes.list(), [])
  await notes.add('likes coffee', 'person')
  assert.deepEqual(await contents(STORAGE.memory, 'facts'), { version: 2, all: [fact] })
})

test('the raised clips are neither read nor written', async () => {
  const clip = { name: 'Mine', clip: new Blob(['abc'], { type: 'audio/wav' }), savedAt: 1 }
  await moved(STORAGE.voices, 1, 'clips', 'name', clip)
  assert.equal(await clips.keptClip('Mine'), undefined)
  assert.equal(await clips.keepClip('Other', new Blob(['x'])), false)
  const after = await contents(STORAGE.voices, 'clips')
  assert.equal(after.version, 2)
  assert.deepEqual(
    after.all.map((c) => (c as { name: string }).name),
    ['Mine'],
  )
})

test('the raised index is refused; turning search by meaning off still takes its vectors away', async () => {
  const meta = { format: 1, tokenizer: 't' }
  const first = new IdbKnowledgeStore(() => {})
  await first.reset(meta as never)
  const seeded = await open(STORAGE.knowledge)
  const t = seeded.transaction('vectors', 'readwrite')
  t.objectStore('vectors').put({ id: 'v1', doc: 'd' })
  await done(t)
  seeded.close()
  // Not raised yet: emptied by the setting, as ever.
  await dropKnowledgeVectors()
  assert.deepEqual(await contents(STORAGE.knowledge, 'vectors'), { version: 2, all: [] })

  const again = await open(STORAGE.knowledge)
  const put = again.transaction('vectors', 'readwrite')
  put.objectStore('vectors').put({ id: 'v2', doc: 'd' })
  await done(put)
  again.close()
  ;(await open(STORAGE.knowledge, 3)).close()
  await assert.rejects(new IdbKnowledgeStore(() => {}).meta(), { name: 'VersionError' })
  // What the release live now does too: the person asked for them to go, and the move's pass over
  // what old windows did takes them from the new store.
  await dropKnowledgeVectors()
  assert.deepEqual(await contents(STORAGE.knowledge, 'vectors'), { version: 3, all: [] })
})

test('turning search by meaning off makes no index where there is none, and upgrades none', async () => {
  const before = await indexedDB.databases()
  assert.ok(!before.some((d) => d.name === STORAGE.search))
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(STORAGE.knowledge)
    req.onsuccess = () => resolve()
    req.onblocked = () => {}
  })
  await dropKnowledgeVectors()
  assert.ok(!(await indexedDB.databases()).some((d) => d.name === STORAGE.knowledge))
  ;(await open(STORAGE.knowledge, 1)).close()
  await dropKnowledgeVectors()
  assert.equal((await indexedDB.databases()).find((d) => d.name === STORAGE.knowledge)?.version, 1)
})

const listed = async (name: string) =>
  (await indexedDB.databases()).find((d) => d.name === name)?.version

const erase = (name: string) =>
  new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(name)
    req.onsuccess = () => resolve()
  })

test('turning search off deletes the index of this build', async () => {
  await erase(STORAGE.knowledge)
  await new IdbKnowledgeStore(() => {}).reset({ format: 1, tokenizer: 't' } as never)
  assert.equal(await listed(STORAGE.knowledge), 2)
  await dropKnowledgeIndex()
  assert.equal(await listed(STORAGE.knowledge), undefined)
  // With none there: nothing is made.
  await dropKnowledgeIndex()
  assert.equal(await listed(STORAGE.knowledge), undefined)
  // And one of the version before is deleted too.
  ;(await open(STORAGE.knowledge, 1)).close()
  await dropKnowledgeIndex()
  assert.equal(await listed(STORAGE.knowledge), undefined)
})

test('turning search off leaves a raised index where it is', async () => {
  await erase(STORAGE.knowledge)
  await moved(STORAGE.knowledge, 2, 'docs', 'key', { key: 'file:/a.md' })
  await dropKnowledgeIndex()
  assert.deepEqual(await contents(STORAGE.knowledge, 'docs'), {
    version: 3,
    all: [{ key: 'file:/a.md' }],
  })
  await assert.rejects(new IdbKnowledgeStore(() => {}).meta(), { name: 'VersionError' })
})

test('a database the start found raised is opened one above, and its records read', async () => {
  const [held] = (await contents(STORAGE.memory, 'facts')).all as { text: string }[]
  assert.equal(openVersion(STORAGE.memory), OPEN_AT.memory)
  useRaised([STORAGE.memory])
  try {
    assert.equal(openVersion(STORAGE.memory), OPEN_AT.memory + 1)
    assert.equal(openVersion(STORAGE.models), OPEN_AT.models)
    const notes = new FactsStore()
    await notes.load()
    assert.deepEqual(
      notes.list().map((n) => n.text),
      [held!.text],
    )
  } finally {
    useRaised([])
  }
  assert.throws(() => openVersion('agent-app-nothing'), /no version is known/)
})
