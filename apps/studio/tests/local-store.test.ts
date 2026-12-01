// The in-browser mode's store on fake-indexeddb: versions numbered per pipeline and never changed,
// a document the format refuses is never written (a secret value among them), runs kept newest
// first and capped, a run a closed page left `running` marked interrupted.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { IDBFactory } from 'fake-indexeddb'
import { emptyPipelineDocument } from '@dudko.dev/agent-web-ui/pipeline-format'
import { LocalStoreError, LocalStudioStore, RUNS_KEPT, type LocalRun } from '../src/local-store.ts'

const fresh = () => {
  let t = 1000
  return new LocalStudioStore({ indexedDB: new IDBFactory(), now: () => t++ })
}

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
  assert.deepEqual(await s.save(a), { name: 'alpha', version: 1 })
  const a2 = { ...a, title: 'Alpha', nodes: [{ ...a.nodes[0]!, instructions: 'Say hi.' }] }
  assert.deepEqual(await s.save(a2), { name: 'alpha', version: 2 })
  assert.deepEqual(await s.save(emptyPipelineDocument('beta')), { name: 'beta', version: 1 })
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

test('a run left running by a page that went away is interrupted; the live one is not', async () => {
  const s = fresh()
  await s.putRun(run('stale', 'alpha', 1, 'running'))
  await s.putRun(run('live', 'alpha', 2, 'running'))
  await s.putRun(run('fine', 'alpha', 3, 'done'))
  assert.equal(await s.interruptStale((id) => id === 'live'), 1)
  assert.equal((await s.run('stale'))!.status, 'interrupted')
  assert.ok((await s.run('stale'))!.endedAt)
  assert.equal((await s.run('live'))!.status, 'running')
  assert.equal((await s.run('fine'))!.status, 'done')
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
