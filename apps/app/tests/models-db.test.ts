import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { after, describe, test } from 'node:test'
import { LISTING_SCHEMA } from '../src/models/tiers.ts'

// The models database is the one the page opens and keeps open itself (`state/models-db.ts`):
// what becomes of that connection when the database is deleted.

const { STORAGE } = await import('../src/storage.ts')
const { freeze } = await import('../src/state/other-tabs.ts')
const { getModels, putModels } = await import('../src/state/models-db.ts')

// Every connection made, closed at the end: one left open would keep a failed run alive.
const opened: IDBDatabase[] = []
const open = indexedDB.open.bind(indexedDB)
indexedDB.open = (name: string, version?: number): IDBOpenDBRequest => {
  const request = open(name, version)
  request.addEventListener('success', () => opened.push(request.result))
  return request
}
after(() => opened.forEach((db) => db.close()))

const names = async () => (await indexedDB.databases()).map((d) => d.name)

/** How the deletion goes: through, or held up by a connection that stays. */
const remove = () =>
  new Promise<'deleted' | 'held'>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(STORAGE.models)
    req.onsuccess = () => resolve('deleted')
    req.onblocked = () => resolve('held')
    req.onerror = () => reject(req.error)
  })

describe('the models database, deleted under the page', () => {
  test('a tab going away lets go of it all the same, and does not make it again', async () => {
    await putModels({
      provider: 'google',
      listing: { schema: LISTING_SCHEMA, provider: 'google', fetchedAt: 1, models: [] },
      overrides: {},
    })
    assert.ok((await names()).includes(STORAGE.models))
    // "Delete everything" here (or another tab's notice first): the tab is frozen.
    freeze()
    assert.equal(await remove(), 'deleted')
    await getModels('google')
    assert.ok(!(await names()).includes(STORAGE.models))
  })
})
