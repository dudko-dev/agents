// The in-browser mode's store on fake-indexeddb: versions numbered per pipeline and never changed,
// a document the format refuses is never written (a secret value among them), runs kept newest
// first and capped, a run a closed page left `running` marked interrupted.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { IDBFactory, IDBIndex, IDBObjectStore } from 'fake-indexeddb'
import { emptyPipelineDocument } from '@dudko.dev/agent-web-ui/pipeline-format'
import {
  DB_VERSION,
  LOCAL_DB,
  LocalStoreError,
  LocalStudioStore,
  RUNS_KEPT,
  migratePipelineIds,
  type LocalRun,
} from '../src/local-store.ts'
import { isPipelineId } from '../src/routes.ts'

const fresh = () => {
  let t = 1000
  let n = 0
  return new LocalStudioStore({
    indexedDB: new IDBFactory(),
    now: () => t++,
    newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  })
}
const idOf = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

const run = (
  runId: string,
  pipeline: string,
  createdAt: number,
  status: LocalRun['status'] = 'done',
): LocalRun => ({
  runId,
  pipeline,
  version: 1,
  input: 'go',
  status,
  createdAt,
  updatedAt: createdAt,
})

test('save: v1, then v2; each version kept as it was; the list is the last changed first', async () => {
  const s = fresh()
  assert.deepEqual(await s.pipelines(), [])
  const a = emptyPipelineDocument('alpha')
  assert.deepEqual(await s.save(a), { name: 'alpha', version: 1, id: idOf(1) })
  const a2 = { ...a, title: 'Alpha', nodes: [{ ...a.nodes[0]!, instructions: 'Say hi.' }] }
  // A new version keeps the pipeline's id; another pipeline gets one of its own.
  assert.deepEqual(await s.save(a2), { name: 'alpha', version: 2, id: idOf(1) })
  assert.deepEqual(await s.save(emptyPipelineDocument('beta')), {
    name: 'beta',
    version: 1,
    id: idOf(2),
  })
  const list = await s.pipelines()
  assert.deepEqual(
    list.map((p) => [p.name, p.latestVersion]),
    [
      ['beta', 1],
      ['alpha', 2],
    ],
  )
  assert.equal(list[1]!.title, 'Alpha')
  assert.equal((await s.version('alpha', 1))!.document.nodes[0]!.instructions, '')
  assert.equal((await s.version('alpha', 2))!.document.nodes[0]!.instructions, 'Say hi.')
  assert.deepEqual(
    (await s.versions('alpha')).map((v) => v.version),
    [2, 1],
  )
  assert.deepEqual(await s.versions('nope'), [])
  assert.equal(await s.version('alpha', 3), undefined)
})

test('guard: a document the format refuses is not written - a secret value among them', async () => {
  const s = fresh()
  const doc = emptyPipelineDocument('leaky')
  doc.nodes[0]!.instructions = `use sk-${'FAKE'.repeat(6)}`
  await assert.rejects(
    () => s.save(doc),
    (err: unknown) =>
      err instanceof LocalStoreError && err.issues.some((i) => /secret/i.test(i.message)),
  )
  const bad = { ...emptyPipelineDocument('Not A Name') }
  await assert.rejects(() => s.save(bad), LocalStoreError)
  assert.deepEqual(await s.pipelines(), [])
  assert.equal(await s.version('leaky', 1), undefined)
})

test('runs: newest first, per pipeline, the oldest dropped past the cap; state kept as data', async () => {
  const s = fresh()
  for (let i = 0; i < RUNS_KEPT + 3; i++) await s.putRun(run(`r${i}`, 'alpha', i))
  await s.putRun(run('other', 'beta', 5))
  const runs = await s.runs('alpha')
  assert.equal(runs.length, RUNS_KEPT)
  assert.equal(runs[0]!.runId, `r${RUNS_KEPT + 2}`)
  assert.equal(await s.run('r0'), undefined)
  assert.equal((await s.runs('beta')).length, 1)
  // The end of a run replaces its record.
  await s.putRun({ ...run('other', 'beta', 5), status: 'failed', error: 'boom', failedNode: 'n' })
  assert.equal((await s.run('other'))!.status, 'failed')
})

test('runs: pruned by their keys alone - writing a run reads no run', async (t) => {
  const s = fresh()
  for (let i = 0; i < RUNS_KEPT; i++) await s.putRun(run(`r${i}`, 'alpha', i))
  // Every read of the runs store that answers a record.
  const read: string[] = []
  for (const proto of [IDBIndex.prototype, IDBObjectStore.prototype]) {
    for (const m of ['get', 'getAll', 'openCursor'] as const) {
      const original = proto[m] as (...args: unknown[]) => unknown
      t.mock.method(proto, m, function (this: any, ...args: unknown[]) {
        if ((this.objectStore ?? this).name === 'runs') read.push(m)
        return original.apply(this, args)
      })
    }
  }
  await s.putRun(run('newest', 'alpha', RUNS_KEPT))
  assert.deepEqual(read, [])
  t.mock.restoreAll()
  assert.equal(await s.run('r0'), undefined)
  assert.equal((await s.runs('alpha')).length, RUNS_KEPT)
})

test('a run left running by a page that went away is interrupted; the live one is not', async () => {
  const s = fresh()
  await s.putRun(run('stale', 'alpha', 1, 'running'))
  await s.putRun(run('live', 'alpha', 2, 'running'))
  await s.putRun(run('fine', 'alpha', 3, 'done'))
  // Asked through a promise, as the Web Lock of another tab's run is.
  assert.equal(await s.interruptStale(async (id) => id === 'live'), 1)
  assert.equal((await s.run('stale'))!.status, 'interrupted')
  assert.ok((await s.run('stale'))!.endedAt)
  assert.equal((await s.run('live'))!.status, 'running')
  assert.equal((await s.run('fine'))!.status, 'done')
  // One that ends while it is asked about keeps how it ended.
  await s.putRun(run('ending', 'alpha', 4, 'running'))
  const marked = await s.interruptStale(async (id) => {
    if (id === 'ending') await s.putRun(run('ending', 'alpha', 4, 'done'))
    return id === 'live'
  })
  assert.equal(marked, 0)
  assert.equal((await s.run('ending'))!.status, 'done')
})

test('remove: the pipeline, its versions and its runs', async () => {
  const s = fresh()
  await s.save(emptyPipelineDocument('alpha'))
  await s.save(emptyPipelineDocument('alpha'))
  await s.putRun(run('r1', 'alpha', 1))
  await s.save(emptyPipelineDocument('beta'))
  await s.remove('alpha')
  assert.deepEqual(
    (await s.pipelines()).map((p) => p.name),
    ['beta'],
  )
  assert.deepEqual(await s.versions('alpha'), [])
  assert.deepEqual(await s.runs('alpha'), [])
})

// ── Every pipeline has an id (its address: /studio/pipeline/<id>/v/<n>) ────────────────────────

test('pipelineById: the pipeline of that id; a string that is not a UUID finds nothing', async () => {
  const s = fresh()
  await s.save(emptyPipelineDocument('alpha'))
  await s.save(emptyPipelineDocument('beta'))
  assert.equal((await s.pipelineById(idOf(2)))?.name, 'beta')
  assert.equal((await s.pipelineById(idOf(1)))?.name, 'alpha')
  assert.equal(await s.pipelineById(idOf(9)), undefined)
  for (const bad of ['alpha', '', '..', `${idOf(1)}/v/1`, `${idOf(1)} `])
    assert.equal(await s.pipelineById(bad), undefined, bad)
})

test('saveAsNew: never a version of a pipeline already here - the first free name', async () => {
  const s = fresh()
  await s.save(emptyPipelineDocument('graph-v1'))
  const second = await s.saveAsNew(emptyPipelineDocument('graph-v1'))
  assert.deepEqual(second, { name: 'graph-v1-2', version: 1, id: idOf(2) })
  const third = await s.saveAsNew(emptyPipelineDocument('graph-v1'))
  assert.equal(third.name, 'graph-v1-3')
  assert.equal((await s.version('graph-v1-2', 1))?.document.name, 'graph-v1-2')
  assert.equal((await s.pipeline('graph-v1'))?.latestVersion, 1, 'the first one untouched')
  // A free name is kept as it is.
  assert.equal((await s.saveAsNew(emptyPipelineDocument('fresh'))).name, 'fresh')
})

/** A database as Studio's version 2 left it: pipelines without an id. */
const version2 = async (factory: IDBFactory, names: string[]) => {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const r = factory.open(LOCAL_DB, 2)
    r.onupgradeneeded = () => {
      const d = r.result
      d.createObjectStore('pipelines', { keyPath: 'name' })
      d.createObjectStore('versions', { keyPath: ['name', 'version'] })
      d.createObjectStore('runs', { keyPath: 'runId' }).createIndex('pipeline', 'pipeline')
      d.createObjectStore('snapshots', { keyPath: ['runId', 'seq'] }).createIndex('run', 'runId')
      d.createObjectStore('blobs', { keyPath: 'hash' })
    }
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
  const tx = db.transaction(['pipelines', 'versions'], 'readwrite')
  for (const name of names) {
    tx.objectStore('pipelines').put({ name, latestVersion: 1, createdAt: 1, updatedAt: 1 })
    tx.objectStore('versions').put({
      name,
      version: 1,
      createdAt: 1,
      document: emptyPipelineDocument(name),
    })
  }
  await new Promise<void>((resolve) => (tx.oncomplete = () => resolve()))
  db.close()
}

test('migration to version 3: every pipeline of an older Studio gets an id, once', async () => {
  const factory = new IDBFactory()
  await version2(factory, ['alpha', 'beta'])
  let n = 0
  const s = new LocalStudioStore({
    indexedDB: factory,
    newId: () => idOf(++n),
  })
  const list = await s.pipelines()
  assert.deepEqual(list.map((p) => p.name).sort(), ['alpha', 'beta'])
  const ids = list.map((p) => p.id)
  assert.ok(
    ids.every((id) => isPipelineId(id)),
    ids.join(),
  )
  assert.equal(new Set(ids).size, 2, 'each its own')
  assert.equal(n, 2)
  // Found by it, and a new version keeps it.
  const alpha = list.find((p) => p.name === 'alpha')!
  assert.equal((await s.pipelineById(alpha.id))?.name, 'alpha')
  assert.equal((await s.save(emptyPipelineDocument('alpha'))).id, alpha.id)
  s.close()
  // Opened again (version 3 already): nothing is given again, nothing changes.
  const again = new LocalStudioStore({ indexedDB: factory, newId: () => idOf(++n) })
  assert.deepEqual(
    (await again.pipelines()).map((p) => [p.name, p.id]).sort(),
    list.map((p) => [p.name, p.id]).sort(),
  )
  assert.equal(n, 2)
  again.close()
})

test('migratePipelineIds is idempotent: a pipeline that has an id keeps it', async () => {
  const factory = new IDBFactory()
  await version2(factory, ['alpha'])
  // One pipeline already carries an id (a record written by a newer Studio, then an older one).
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const r = factory.open(LOCAL_DB, 2)
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
  const tx = db.transaction('pipelines', 'readwrite')
  tx.objectStore('pipelines').put({
    name: 'kept',
    id: idOf(77),
    latestVersion: 1,
    createdAt: 1,
    updatedAt: 1,
  })
  await new Promise<void>((resolve) => (tx.oncomplete = () => resolve()))
  db.close()
  let n = 0
  const s = new LocalStudioStore({ indexedDB: factory, newId: () => idOf(++n) })
  const byName = Object.fromEntries((await s.pipelines()).map((p) => [p.name, p.id]))
  assert.equal(byName.kept, idOf(77))
  assert.equal(byName.alpha, idOf(1))
  assert.equal(n, 1)
  // Run on the upgraded database again: nothing given.
  const db3 = await new Promise<IDBDatabase>((resolve, reject) => {
    const r = factory.open(LOCAL_DB, DB_VERSION + 1)
    r.onupgradeneeded = () =>
      void migratePipelineIds(r.transaction!, () => {
        throw new Error('no pipeline lacks an id')
      })
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
  db3.close()
  s.close()
})
