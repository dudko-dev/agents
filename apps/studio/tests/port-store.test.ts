// The Studio's store on the shared storage (src/port-*.ts), over the contract's reference backend
// (which refuses a call the contract would) and over the IndexedDB store on fake-indexeddb: a saved
// pipeline's rows are the reference writer's, what a stopped writer leaves is whole or goes, and a
// run's kept contents outlive a blob collection for as long as the run does.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { IndexedDbStorage, type PortBackend } from '@dudko.dev/agent-store-indexeddb'
import type { PipelineUiState } from '@dudko.dev/agent-web-ui/pipeline'
import {
  emptyPipelineDocument,
  validatePipelineDocument,
  type PipelineDocument,
} from '@dudko.dev/agent-web-ui/pipeline-format'
import { createMemoryBackend } from '../../../packages/agent-protocol/storage/reference/memory.ts'
import { createPipelines } from '../../../packages/agent-protocol/storage/reference/pipelines.ts'
import { RUNS_KEPT, type LocalRun } from '../src/local-store.ts'
import { LOCK_TIMEOUT_MS, READ_ONLY, webWriterLock } from '../src/port-pipelines.ts'
import { INTERRUPTED, RUNS_NS, SNAPSHOTS_NS, runFilesNs, runKey } from '../src/port-runs.ts'
import {
  PortStudioStore,
  portWorkspace,
  TOMBSTONE_MS,
  type PortStudioStoreOptions,
} from '../src/port-store.ts'
import { restoreWorkspace, takeSnapshot } from '../src/snapshots.ts'

const DAY = 86_400_000
const NAMESPACES = ['pipelines', 'pipelines.versions', 'pipelines.documents']
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

interface World {
  backend: PortBackend
  /** Every call the store made, by operation (and namespace, where it names one). */
  calls: string[]
  store: (o?: Partial<PortStudioStoreOptions>) => PortStudioStore
  now: () => number
  tick: (ms: number) => Promise<void>
}

const oneAtATime = () => {
  let last: Promise<unknown> = Promise.resolve()
  return <T>(job: () => Promise<T>): Promise<T> => {
    const out = last.then(job)
    last = out.catch(() => undefined)
    return out
  }
}

let databases = 0
const BACKENDS = {
  reference: async (now: () => number) => {
    const memory = createMemoryBackend()
    await memory.call('clock.set', { now: now() })
    return {
      backend: memory as PortBackend,
      set: () => memory.call('clock.set', { now: now() }),
    }
  },
  indexeddb: async (now: () => number) => {
    const storage = await IndexedDbStorage.open(`studio-test-${++databases}`, {
      clock: now,
      broadcast: false,
      scrubAfter: false,
    })
    return { backend: storage as PortBackend, set: async () => {} }
  },
}

const world = async (kind: keyof typeof BACKENDS): Promise<World> => {
  let t = 10 * DAY
  const now = () => t
  const { backend, set } = await BACKENDS[kind](now)
  const calls: string[] = []
  const counted: PortBackend = {
    call: (op, args) => {
      calls.push(typeof args.ns === 'string' ? `${op} ${args.ns}` : op)
      return backend.call(op, args)
    },
  }
  let ids = 0
  const lock = oneAtATime()
  return {
    backend,
    calls,
    now,
    tick: async (ms) => {
      t += ms
      await set()
    },
    store: (o = {}) =>
      new PortStudioStore({
        backend: counted,
        lock,
        isLive: () => false,
        now,
        newId: () => uuid(++ids),
        ...o,
      }),
  }
}

const rows = async (backend: PortBackend, ns: string) => {
  const page = (await backend.call('kv.list', { ns, limit: 500 })) as {
    items: { key: string; json: unknown }[]
  }
  return page.items.map(({ key, json }) => ({ key, json }))
}
const filesOf = async (backend: PortBackend, ns: string) =>
  ((await backend.call('files.list', { ns, limit: 500 })) as { items: unknown[] }).items.length

const doc = (name: string, instructions = 'Say hi.', title?: string): PipelineDocument => {
  const empty = emptyPipelineDocument(name)
  const checked = validatePipelineDocument({
    ...empty,
    ...(title ? { title } : {}),
    nodes: [{ ...empty.nodes[0]!, instructions }],
  })
  assert.ok(checked.ok)
  return checked.document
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

const canvas = (text: string) =>
  ({ status: 'running', visits: [{ nodeId: 'a', text }] }) as unknown as PipelineUiState

for (const kind of ['reference', 'indexeddb'] as const) {
  describe(kind, () => {
    test('pipelines: the rows are what the reference writer leaves', async () => {
      const mine = await world(kind)
      const theirs = await world(kind)
      const studio = mine.store()
      const reference = createPipelines(
        { name: 'reference', call: (op, args) => theirs.backend.call(op, args) },
        {},
      )
      let ids = 0
      const save = async (document: PipelineDocument) => {
        await mine.tick(1000)
        await theirs.tick(1000)
        await studio.save(document)
        await reference.save({
          id: uuid((await reference.byName(document.name)) ? 0 : ++ids),
          name: document.name,
          document: document as unknown as Record<string, unknown>,
          ...(document.title ? { title: document.title } : {}),
          nodes: document.nodes.length,
          savedAt: theirs.now(),
        })
      }
      await save(doc('alpha'))
      await save(doc('beta'))
      await save(doc('alpha', 'Say bye.', 'Alpha'))
      await studio.remove('beta')
      await reference.delete(uuid(2))
      for (const ns of NAMESPACES) {
        assert.deepEqual(await rows(mine.backend, ns), await rows(theirs.backend, ns), ns)
      }
    })

    test('pipelines: read back as the old store answered', async () => {
      const w = await world(kind)
      const s = w.store()
      assert.deepEqual(await s.pipelines(), [])
      assert.deepEqual(await s.save(doc('alpha')), { name: 'alpha', version: 1, id: uuid(1) })
      for (let v = 2; v <= 11; v++) {
        await w.tick(1000)
        assert.equal((await s.save(doc('alpha', `v${v}`, 'Alpha'))).version, v)
      }
      await w.tick(1000)
      // As new: the first free name, an id of its own.
      assert.deepEqual(await s.saveAsNew(doc('alpha')), {
        name: 'alpha-2',
        version: 1,
        id: uuid(2),
      })
      const list = await s.pipelines()
      assert.deepEqual(
        list.map((p) => [p.name, p.latestVersion, p.title]),
        [
          ['alpha-2', 1, undefined],
          ['alpha', 11, 'Alpha'],
        ],
      )
      assert.equal(list[1]!.createdAt, 10 * DAY)
      assert.deepEqual(
        (await s.versions('alpha')).map((v) => v.version),
        [11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1],
      )
      assert.equal((await s.version('alpha', 10))!.document.nodes[0]!.instructions, 'v10')
      assert.equal(await s.version('alpha', 12), undefined)
      assert.equal(await s.version('alpha', 0), undefined)
      assert.deepEqual(await s.versions('nope'), [])
      assert.equal((await s.pipelineById(uuid(2)))!.name, 'alpha-2')
      assert.equal(await s.pipelineById(uuid(9)), undefined)
      assert.equal(await s.pipelineById('alpha'), undefined)
      const bad = { ...doc('bad'), nodes: [] } as unknown as PipelineDocument
      await assert.rejects(() => s.save(bad), /not valid/)
      assert.equal((await s.pipelines()).length, 2)
    })

    test('a writer stopped before any of its writes leaves whole pipelines, and the rest goes', async () => {
      const writes = /^(kv\.put|kv\.delete) pipelines/
      const steps: [string, (s: PortStudioStore) => Promise<unknown>][] = [
        ['first save', (s) => s.save(doc('one', 'v1'))],
        ['second save', (s) => s.save(doc('one', 'v2'))],
        ['remove', (s) => s.remove('one')],
      ]
      for (const [step, [label, act]] of steps.entries()) {
        for (let at = 1; ; at++) {
          const w = await world(kind)
          const s = w.store()
          for (const [, before] of steps.slice(0, step)) await before(s)
          let n = 0
          let died = false
          const dying = w.store({
            backend: {
              call: async (op, args) => {
                if (writes.test(`${op} ${String(args.ns)}`) && ++n === at) died = true
                if (died) throw new Error('the page closed')
                return w.backend.call(op, args)
              },
            },
          })
          await act(dying).catch((e: unknown) => assert.ok(died, String(e)))
          if (!died) break
          const where = `${label}, before write ${at}`
          for (const p of await s.pipelines()) {
            const versions = await s.versions(p.name)
            assert.equal(versions.length, p.latestVersion, where)
            for (const v of versions) assert.ok(await s.version(p.name, v.version), where)
          }
          await s.maintain()
          const listed = new Set((await s.pipelines()).map((p) => p.id))
          for (const ns of NAMESPACES.slice(1)) {
            for (const { key } of await rows(w.backend, ns)) {
              assert.ok(listed.has(key.split('/')[0]!), `${where}: ${ns} ${key}`)
            }
          }
          await s.save(doc('one', 'after'))
          assert.ok(await s.version('one', (await s.pipeline('one'))!.latestVersion), where)
        }
      }
    })

    test('runs: newest first, the row only on a status change, fifty kept, never a live one', async () => {
      const w = await world(kind)
      const live = new Set(['r01'])
      const s = w.store({ isLive: (id) => live.has(id) })
      await s.save(doc('p'))
      const id = (name: number) => `r${String(name).padStart(2, '0')}`
      const workspace = portWorkspace(w.backend)
      await workspace.write('/a.txt', 'kept')
      for (let i = 0; i < RUNS_KEPT + 2; i++) {
        await w.tick(1000)
        await s.putRun(run(id(i), 'p', w.now(), 'running'))
        if (i === 0) await takeSnapshot(workspace, s, id(i), {})
        w.calls.length = 0
        await s.putRun(run(id(i), 'p', w.now(), 'running'))
        assert.deepEqual(w.calls, ['runs.save'], 'a visit writes the record alone')
        await s.putRun(run(id(i), 'p', w.now(), 'done'))
      }
      const kept = (await s.runs('p')).map((r) => r.runId)
      // r00 is past the cap and goes; r01 is past it too but a tab is running it.
      assert.equal(kept.length, RUNS_KEPT + 1)
      assert.equal(kept[0], id(RUNS_KEPT + 1))
      assert.equal(kept.at(-1), 'r01')
      assert.equal(await s.run('r00'), undefined)
      assert.deepEqual(await s.snapshots('r00'), [])
      assert.equal(await filesOf(w.backend, runFilesNs('r00')), 0)
      assert.equal((await rows(w.backend, RUNS_NS)).length, RUNS_KEPT + 1)
      // Removing the pipeline removes what is left of its runs.
      await s.remove('p')
      assert.deepEqual(await rows(w.backend, RUNS_NS), [])
      assert.equal(await s.run('r01'), undefined)
      // A run of a pipeline that is gone is not kept.
      await s.putRun(run('late', 'p', w.now()))
      assert.equal(await s.run('late'), undefined)
    })

    test('snapshots: contents outlive a collection for as long as their run; a visit reads what changed', async () => {
      const w = await world(kind)
      const s = w.store()
      await s.save(doc('p'))
      const workspace = portWorkspace(w.backend)
      const big = 'x'.repeat(200_000)
      await workspace.write('/a.txt', '\uFEFFone')
      await workspace.write('/b.bin', new Uint8Array([0, 1, 2, 255]))
      await workspace.write('/big.txt', big)
      await workspace.write('/none.txt', '')
      await w.tick(1000)
      await s.putRun(run('r1', 'p', w.now(), 'running'))
      const [first] = await takeSnapshot(workspace, s, 'r1', {})
      await workspace.write('/a.txt', 'two')
      await w.tick(1000)

      // What one node visit costs: the manifests and headers listed, the one changed file read
      // and stored, the manifest and the record written.
      w.calls.length = 0
      const inWorkspace = portWorkspace({
        call: (op, args) => {
          w.calls.push(typeof args.ns === 'string' ? `${op} ${args.ns}` : op)
          return w.backend.call(op, args)
        },
      })
      const all = await takeSnapshot(inWorkspace, s, 'r1', { nodeId: 'n', visit: 1 })
      await s.putRun(run('r1', 'p', w.now(), 'running'))
      assert.deepEqual(w.calls, [
        `kv.list ${SNAPSHOTS_NS}`,
        'files.list workspace.studio',
        'files.get workspace.studio',
        'blobs.begin',
        'blobs.putPart',
        'blobs.commit',
        `files.put ${runFilesNs('r1')}`,
        `kv.put ${SNAPSHOTS_NS}`,
        'runs.save',
      ])
      assert.deepEqual(
        all.map((x) => [x.seq, x.nodeId, x.visit]),
        [
          [0, undefined, undefined],
          [1, 'n', 1],
        ],
      )
      assert.deepEqual(all[1]!.files.slice(1), first!.files.slice(1))
      assert.deepEqual(await s.snapshots('r1'), all)

      await w.tick(2 * DAY)
      await s.maintain()
      await workspace.clear()
      await restoreWorkspace(workspace, s, all[0]!)
      assert.equal((await workspace.read('/a.txt'))!.content, '\uFEFFone')
      assert.equal((await workspace.read('/big.txt'))!.content, big)
      assert.equal((await workspace.read('/none.txt'))!.content, '')
      const binary = (await workspace.read('/b.bin'))!
      assert.deepEqual([binary.encoding, binary.content], ['base64', 'AAEC/w=='])

      // The run goes, and with it, a day later, the contents only it kept.
      await s.remove('p')
      await workspace.clear()
      await w.tick(2 * DAY)
      await s.maintain()
      assert.equal(await filesOf(w.backend, runFilesNs('r1')), 0)
      for (const f of all[0]!.files) assert.equal(await s.blob(f.hash), undefined, f.path)
    })

    test('a canvas too large for the record is kept as a blob when the run ends', async () => {
      const w = await world(kind)
      const s = w.store({ maxCanvasChars: 100 })
      await s.save(doc('p'))
      const long = 'y'.repeat(500)
      await s.putRun({ ...run('r1', 'p', w.now(), 'running'), state: canvas('short') })
      await s.putRun({ ...run('r1', 'p', w.now(), 'running'), state: canvas(long) })
      // While it runs, the record keeps the last canvas that fitted and no blob is written.
      assert.deepEqual((await s.run('r1'))!.state, canvas('short'))
      assert.equal(await filesOf(w.backend, runFilesNs('r1')), 0)
      await s.putRun({ ...run('r1', 'p', w.now()), state: canvas(long) })
      await w.tick(2 * DAY)
      await s.maintain()
      assert.deepEqual((await s.run('r1'))!.state, canvas(long))
      assert.deepEqual((await s.runs('p'))[0]!.state, canvas(long))
      const stored = (await w.backend.call('runs.get', { runId: 'r1' })) as { snapshot: object }
      assert.ok(!('state' in stored.snapshot))
    })

    test('a run a page left running is interrupted; a live one is left; rows are set right', async () => {
      const w = await world(kind)
      const s = w.store()
      await s.save(doc('p'))
      const id = (await s.pipeline('p'))!.id
      for (const runId of ['dead', 'live']) {
        await w.tick(1000)
        await s.putRun({ ...run(runId, 'p', w.now(), 'running'), state: canvas('so far') })
      }
      // A row whose record was never written, and one the record's end did not reach.
      const row = async (runId: string, createdAt: number) =>
        w.backend.call('kv.put', {
          ns: RUNS_NS,
          key: runKey(id, createdAt, runId),
          json: { runId, version: 1, status: 'running', createdAt, updatedAt: createdAt },
        })
      await row('never', 1)
      await w.tick(1000)
      await s.putRun(run('ended', 'p', w.now()))
      await row('ended', w.now())
      await w.tick(1000)
      const reopened = w.store()
      assert.equal(await reopened.interruptStale((runId) => runId === 'live'), 1)
      assert.deepEqual(
        (await reopened.runs('p')).map((r) => [r.runId, r.status]),
        [
          ['ended', 'done'],
          ['live', 'running'],
          ['dead', 'interrupted'],
        ],
      )
      const dead = (await reopened.run('dead'))!
      assert.deepEqual([dead.error, dead.endedAt], [INTERRUPTED, w.now()])
      assert.deepEqual(dead.state, canvas('so far'))
      assert.deepEqual(
        (await rows(w.backend, RUNS_NS)).map((r) => (r.json as { status: string }).status),
        ['done', 'running', 'interrupted'],
      )
    })

    test('opening removes what a delete that stopped left, and old tombstones', async () => {
      const w = await world(kind)
      const s = w.store()
      await s.save(doc('gone'))
      await s.save(doc('here'))
      const gone = (await s.pipeline('gone'))!.id
      await s.putRun(run('r-gone', 'gone', w.now()))
      await s.putRun(run('r-here', 'here', w.now()))
      // The delete stopped after its commit: the header alone went.
      await w.backend.call('kv.delete', { ns: 'pipelines', key: gone })
      await w.tick(TOMBSTONE_MS + 1000)
      w.calls.length = 0
      await s.maintain()
      assert.deepEqual(w.calls.slice(-2), ['tombstones.purge', 'blobs.collect'])
      assert.equal(await s.run('r-gone'), undefined)
      assert.ok(await s.run('r-here'))
      assert.equal((await rows(w.backend, 'pipelines.documents')).length, 1)
    })

    test('skills: exactly the saved list, each checked', async () => {
      const w = await world(kind)
      const s = w.store()
      assert.deepEqual(await s.skills(), [])
      const a = { name: 'alpha', description: 'First', content: 'Do this.' }
      const b = { name: 'beta', description: 'Second', content: 'Do that.' }
      await s.saveSkills([a, b])
      assert.deepEqual(await s.skills(), [a, b])
      await s.saveSkills([{ ...b, content: 'Do more.' }])
      assert.deepEqual(await s.skills(), [{ ...b, content: 'Do more.' }])
      await w.backend.call('skills.put', { id: 'broken', json: { name: 'broken' } })
      assert.equal((await s.skills()).length, 1)
    })
  })
}

// Web Locks as far as the writer's lock needs them: exclusive, waited for until a signal.
const fakeLocks = () => {
  let held: Promise<unknown> = Promise.resolve()
  return {
    request: (
      _name: string,
      options: { signal?: AbortSignal },
      body: (lock: object) => Promise<unknown>,
    ) =>
      new Promise((resolve, reject) => {
        let entered = false
        options.signal?.addEventListener('abort', () => !entered && reject(options.signal!.reason))
        const turn = held.then(async () => {
          if (options.signal?.aborted) return
          entered = true
          await body({}).then(resolve, reject)
        })
        held = turn
      }),
  }
}

test('a write waits for another tab’s with a limit; without Web Locks nothing is written', async (t) => {
  // `AbortSignal.timeout` does not keep Node running; something must.
  const running = setTimeout(() => {}, 30_000)
  t.after(() => clearTimeout(running))
  const locks = fakeLocks()
  Object.defineProperty(globalThis.navigator, 'locks', { value: locks, configurable: true })
  t.after(() => delete (globalThis.navigator as { locks?: unknown }).locks)
  assert.equal(LOCK_TIMEOUT_MS, 10_000)
  const w = await world('reference')
  const s = w.store({ lock: webWriterLock('pipelines-test', 30)! })
  let release = () => {}
  const other = locks.request('pipelines-test', {}, () => new Promise<void>((r) => (release = r)))
  await assert.rejects(() => s.save(doc('p')), /Another Studio tab is still saving/)
  assert.deepEqual(await s.pipelines(), [])
  release()
  await other
  assert.equal((await s.save(doc('p'))).version, 1)

  const readOnly = w.store({ lock: undefined })
  await assert.rejects(() => readOnly.save(doc('p')), new RegExp(READ_ONLY.slice(0, 30)))
  await assert.rejects(() => readOnly.remove('p'), new RegExp(READ_ONLY.slice(0, 30)))
  assert.equal((await readOnly.pipelines()).length, 1)
  assert.ok(await readOnly.version('p', 1))
  w.calls.length = 0
  await readOnly.maintain()
  assert.deepEqual(w.calls, [])
})
