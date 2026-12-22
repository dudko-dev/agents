// The run store on the storage ports (`src/storage/runs.ts`) over the reference backend of the
// contract: the rules it keeps on its own (the one rule of "resumable", the key rule, encoding). What
// it does the SAME as the core's IndexedDB run store is held by the differential test in
// `packages/agent-store-indexeddb/e2e/adapters-sessions-runs.spec.ts`.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { RunSnapshot } from '@dudko.dev/agent-web'
import { legacyId } from '@dudko.dev/agent-store-indexeddb'
import { createMemoryBackend } from '../../../packages/agent-protocol/storage/reference/memory.ts'
import type { PortBackend } from '../src/storage/ports.ts'
import { PortRunStore } from '../src/storage/runs.ts'

const step = { id: 's1', title: 'a step' }

/** A run a resume can continue, unless `over` says otherwise. */
const run = (runId: string, over: Record<string, unknown> = {}): RunSnapshot =>
  ({
    runId,
    startedAt: 1000,
    status: 'executing',
    goal: 'a goal',
    sessionId: 'chat-1',
    plan: { steps: [step] },
    remaining: [step],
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
    ...over,
  }) as unknown as RunSnapshot

const ids = (runs: RunSnapshot[]) => runs.map((r) => r.runId)

describe('PortRunStore', () => {
  test('the hooks write the latest snapshot and loadRun answers it', async () => {
    const store = new PortRunStore(createMemoryBackend())
    assert.equal(await store.loadRun('r1'), null)
    await store.onRunStart(run('r1'))
    assert.deepEqual(await store.loadRun('r1'), run('r1'))
    await store.onStepComplete(run('r1', { iterations: 1 }))
    assert.equal((await store.loadRun('r1'))?.iterations, 1)
    await store.onRunResume(run('r1', { iterations: 1, attempt: 2 }))
    assert.equal((await store.loadRun('r1'))?.attempt, 2)
  })

  test('a run that completed is removed, unless the store keeps them', async () => {
    const dropping = new PortRunStore(createMemoryBackend())
    await dropping.onRunStart(run('r1'))
    await dropping.onRunComplete(run('r1', { status: 'complete', remaining: [] }))
    assert.equal(await dropping.loadRun('r1'), null)

    const keeping = new PortRunStore(createMemoryBackend(), { keepCompleted: true })
    await keeping.onRunStart(run('r1'))
    await keeping.onRunComplete(run('r1', { status: 'complete', remaining: [] }))
    assert.equal((await keeping.loadRun('r1'))?.status, 'complete')
    assert.deepEqual(await keeping.resumable(), [])

    // A run that failed or was stopped is kept: it can be resumed.
    for (const status of ['failed', 'cancelled']) {
      const store = new PortRunStore(createMemoryBackend())
      await store.onRunComplete(run('r1', { status }))
      assert.deepEqual(ids(await store.resumable()), ['r1'], status)
    }
  })

  describe('resumable is what the core resumes (one rule: canResume)', () => {
    const cases: [string, Record<string, unknown>, boolean][] = [
      ['a run with steps left', {}, true],
      ['a complete run', { status: 'complete' }, false],
      ['no steps left', { remaining: [] }, false],
      ['no steps left, an Orchestrator run', { remaining: [], orchestrator: { graph: {} } }, true],
      ['no plan', { plan: undefined }, false],
      ['no trace', { trace: undefined }, false],
      ['remaining that is no list', { remaining: 'x' }, false],
      ['attempt 1', { attempt: 1 }, true],
      ['attempt 0', { attempt: 0 }, false],
      ['attempt 1.5', { attempt: 1.5 }, false],
      ['attempt that is text', { attempt: '2' }, false],
    ]
    for (const [name, over, listed] of cases) {
      test(`${name}: ${listed ? 'listed' : 'not listed, still loadable'}`, async () => {
        const store = new PortRunStore(createMemoryBackend())
        await store.onStepComplete(run('r1', over))
        assert.deepEqual(ids(await store.resumable()), listed ? ['r1'] : [])
        assert.equal((await store.latestResumable())?.runId, listed ? 'r1' : undefined)
        assert.equal((await store.loadRun('r1'))?.runId, 'r1')
      })
    }

    test('the flag follows the latest save: a run that completes after a step stops being listed', async () => {
      const store = new PortRunStore(createMemoryBackend(), { keepCompleted: true })
      await store.onStepComplete(run('r1'))
      assert.deepEqual(ids(await store.resumable()), ['r1'])
      await store.onRunComplete(run('r1', { status: 'complete', remaining: [] }))
      assert.deepEqual(await store.resumable(), [])
    })
  })

  test('newest start first, runs that started together by id, of one session or of all', async () => {
    const store = new PortRunStore(createMemoryBackend())
    await store.onRunStart(run('b', { startedAt: 2000 }))
    await store.onRunStart(run('a', { startedAt: 2000 }))
    await store.onRunStart(run('c', { startedAt: 3000, sessionId: 'chat-2' }))
    await store.onRunStart(run('d', { startedAt: 1000, sessionId: 'chat-2' }))
    await store.onRunStart(run('e', { startedAt: 500, sessionId: '' }))
    assert.deepEqual(ids(await store.resumable()), ['c', 'a', 'b', 'd', 'e'])
    assert.deepEqual(ids(await store.resumable('chat-1')), ['a', 'b'])
    assert.deepEqual(ids(await store.resumable('chat-2')), ['c', 'd'])
    assert.deepEqual(ids(await store.resumable('')), ['e'])
    assert.deepEqual(await store.resumable('nobody'), [])
    assert.equal((await store.latestResumable('chat-2'))?.runId, 'c')
    assert.equal(await store.latestResumable('nobody'), undefined)
  })

  test('a session id the ids of the contract do not allow goes through the key rule', async () => {
    const store = new PortRunStore(createMemoryBackend())
    const odd = 'chat\u0000x:%' + 'y'.repeat(2000)
    await store.onRunStart(run('r1', { sessionId: odd }))
    await store.onRunStart(run('r2'))
    assert.deepEqual(ids(await store.resumable(odd)), ['r1'])
    assert.deepEqual(ids(await store.resumable('chat-1')), ['r2'])
  })

  test('delete removes one run and nothing else', async () => {
    const store = new PortRunStore(createMemoryBackend())
    await store.onRunStart(run('r1'))
    await store.onRunStart(run('r2'))
    await store.delete('r1')
    await store.delete('never')
    assert.equal(await store.loadRun('r1'), null)
    assert.deepEqual(ids(await store.resumable()), ['r2'])
  })

  test('a snapshot comes back as it was: a tool output of any kind, keys that look like tags', async () => {
    const backend = createMemoryBackend()
    const store = new PortRunStore(backend)
    const odd = {
      at: new Date(5),
      seen: new Map([['k', new Set([1])]]),
      bytes: new Float32Array([1.5]),
      none: Number.NaN,
      big: 12n,
      failed: new TypeError('boom', { cause: 'why' }),
      like: { '@Date': 'x', '@bytes': 'AQID', '@kind': 'Uint8Array', '@@': [{ '@type': 'ld' }] },
      clip: new Blob(['hi'], { type: 'a/b' }),
    }
    const given = run('r1', { findings: ['ok'], trace: [{ output: odd }] })
    const saved = store.onStepComplete(given)
    // Taken at the call, as a put takes it.
    odd.big = 13n
    await saved
    const [{ output: back }] = (await store.loadRun('r1'))!.trace as unknown as {
      output: typeof odd
    }[]
    assert.equal(await back.clip.text(), 'hi')
    assert.equal(back.clip.type, 'a/b')
    assert.deepStrictEqual({ ...back, clip: odd.clip }, { ...odd, big: 12n })
    assert.equal(back.failed.cause as string, 'why')
    assert.deepStrictEqual((await store.resumable())[0]!.trace.length, 1)
    // In the backend it is plain JSON, and a key that looks like a tag is written with one more @.
    const row = (await backend.call('runs.get', { runId: 'r1' })) as { snapshot: unknown }
    assert.match(JSON.stringify(row.snapshot), /"@Date":"1970-01-01T00:00:00.005Z"/)
    assert.match(JSON.stringify(row.snapshot), /"@@Date":"x"/)
  })

  test('a tool output a clone cannot hold does not lose the checkpoint: its JSON form, as the old store kept it', async () => {
    const store = new PortRunStore(createMemoryBackend())
    await store.onStepComplete(
      run('r1', {
        findings: ['ok'],
        extra: {
          fn: () => 1,
          err: new Error('boom'),
          big: 12n,
          gone: undefined,
          n: 1,
          at: new Date(0),
          like: { '@Map': 1 },
        },
      }),
    )
    const back = (await store.loadRun('r1')) as unknown as { extra: Record<string, unknown> }
    assert.deepStrictEqual(back.extra, {
      err: 'boom',
      big: '12',
      n: 1,
      at: '1970-01-01T00:00:00.000Z',
      like: { '@Map': 1 },
    })
  })

  test('calls land in the order they were made, though a Blob is read before its write', async () => {
    const backend = createMemoryBackend()
    const store = new PortRunStore(backend)
    const calls = Promise.all([
      store.onStepComplete(run('r1', { findings: [new Blob(['x'.repeat(100_000)])] })),
      store.onStepComplete(run('r1', { iterations: 2 })),
    ])
    // Read right after, without waiting: what was written before is there.
    assert.equal((await store.loadRun('r1'))?.iterations, 2)
    await calls
    const done = store.onRunComplete(run('r1', { status: 'complete', remaining: [] }))
    assert.equal(await store.loadRun('r1'), null)
    await done
  })

  test('a save that fails does not stop the ones after it', async () => {
    const inner = createMemoryBackend()
    let fail = true
    const store = new PortRunStore({
      call: async (op, args) => {
        if (op === 'runs.save' && fail) {
          fail = false
          throw Object.assign(new Error('no room'), { code: 'quota_exceeded' })
        }
        return inner.call(op, args)
      },
    } satisfies PortBackend)
    await assert.rejects(store.onRunStart(run('r1')), { code: 'quota_exceeded' })
    await store.onRunStart(run('r2'))
    assert.deepEqual(ids(await store.resumable()), ['r2'])
  })

  test('a run that is gone when the list is read is not an error', async () => {
    const inner = createMemoryBackend()
    const plain = new PortRunStore(inner)
    await plain.onRunStart(run('r1', { startedAt: 2 }))
    await plain.onRunStart(run('r2', { startedAt: 1 }))
    const store = new PortRunStore({
      call: async (op, args) => {
        const out = await inner.call(op, args)
        // Another tab completes r2 after the list was read and before it is fetched.
        if (op === 'runs.listInterrupted') await plain.delete('r2')
        return out
      },
    } satisfies PortBackend)
    assert.deepEqual(ids(await store.resumable()), ['r1'])
  })

  test('a run id the ids of the contract do not allow goes through the key rule too', async () => {
    const store = new PortRunStore(createMemoryBackend())
    const odd = 'r\u0001:' + 'z'.repeat(1500)
    await store.onRunStart(run(odd))
    assert.equal((await store.loadRun(odd))?.runId, odd)
    assert.deepEqual(ids(await store.resumable()), [odd])
    await store.delete(odd)
    assert.equal(await store.loadRun(odd), null)
  })

  test('what the backend is told: the key, the session and whether a resume could go on', async () => {
    const backend = createMemoryBackend()
    const store = new PortRunStore(backend)
    type Stored = { sessionId: string | null; legacyKey: string | null; resumable: boolean }
    const stored = async (runId: string) =>
      (await backend.call('runs.get', { runId: legacyId(runId) })) as Stored
    const listed = async () =>
      ((await backend.call('runs.listInterrupted', {})) as { items: { runId: string }[] }).items
        .map((r) => r.runId)
        .sort()

    const odd = 'r\u0001:odd'
    await store.onRunStart(run(odd))
    await store.onRunStart(run('plain', { sessionId: '' }))
    await store.onStepComplete(run('planless', { plan: undefined }))
    assert.equal((await stored(odd)).legacyKey, odd)
    assert.ok(!(await stored('plain')).legacyKey)
    // "" is no session: the backend holds none, not the id the key rule would make of it.
    assert.equal((await stored('plain')).sessionId, null)
    assert.equal((await stored('planless')).resumable, false)
    assert.deepEqual(await listed(), [legacyId(odd), 'plain'].sort())
  })

  test('a run the backend lists but no resume could go on with is not offered', async () => {
    const backend = createMemoryBackend()
    // Written by another writer of the same store, with a looser idea of "resumable".
    await backend.call('runs.save', {
      runId: 'r1',
      sessionId: 'chat-1',
      status: 'executing',
      resumable: true,
      snapshot: run('r1', { plan: undefined }),
    })
    assert.deepEqual(await new PortRunStore(backend).resumable(), [])
  })

  test('every page of the listing is read: more runs than one page holds', async () => {
    const store = new PortRunStore(createMemoryBackend())
    for (let i = 0; i < 501; i += 1) await store.onRunStart(run(`r${i}`, { startedAt: i }))
    const offered = await store.resumable()
    assert.equal(offered.length, 501)
    assert.equal(offered[0]?.runId, 'r500')
    assert.equal(offered[500]?.runId, 'r0')
  })

  test('an error of the backend is the error of the call', async () => {
    const failing: PortBackend = {
      call: async () => {
        throw Object.assign(new Error('no room'), { code: 'quota_exceeded' })
      },
    }
    const store = new PortRunStore(failing)
    await assert.rejects(store.onRunStart(run('r1')), { code: 'quota_exceeded' })
    await assert.rejects(store.loadRun('r1'), { code: 'quota_exceeded' })
    await assert.rejects(store.resumable(), { code: 'quota_exceeded' })
    await assert.rejects(store.delete('r1'), { code: 'quota_exceeded' })
  })
})
