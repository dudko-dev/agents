// createPipelineRunController: the core's `createPipeline` as a store - what React's `usePipeline`
// and the Vue / Angular / Svelte bindings wrap. Over a REAL core: a scripted `runNode` for the
// scheduling, and a real node agent on a scripted model for the messages to a step at work.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  defineTool,
  type BrowserAgentConfig,
  type PipelineDefinition,
  type PipelineNodeInput,
} from '@dudko.dev/agent-web'
import {
  createInitialPipelineRunSnapshot,
  createPipelineRunController,
  type PipelineRunController,
} from '../dist/pipeline.js'
import { scriptedModel, stageOf, type Reply } from './helpers/scripted-model.ts'

const chain: PipelineDefinition = {
  version: 1,
  name: 'chain',
  entry: 'a',
  nodes: [{ id: 'a' }, { id: 'b' }],
  edges: [{ id: 'ab', from: 'a', to: 'b' }],
}

const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))
const until = async (check: () => boolean, what: string, ms = 20_000): Promise<void> => {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await turn()
  }
}

/** A runner that records each node's request; `a` waits until `finishA()`. */
const holdingA = () => {
  const requests: Record<string, string> = {}
  let finishA = () => {}
  const runNode = async (node: { id: string }, input: PipelineNodeInput) => {
    requests[node.id] = input.request
    if (node.id === 'a') await new Promise<void>((r) => (finishA = r))
    return { text: `${node.id} done` }
  }
  return { requests, runNode, finishA: () => finishA() }
}

const counted = (c: PipelineRunController) => {
  const seen = { calls: 0 }
  const stop = c.subscribe(() => (seen.calls += 1))
  return { seen, stop }
}

test('pipeline controller: a run folds into the snapshot - statuses, the answer, the result', async () => {
  const c = createPipelineRunController(chain, {
    runNode: async (node) => ({ text: `${node.id} done` }),
  })
  const first = c.getSnapshot()
  assert.equal(first.status, 'idle')
  assert.equal(first.isRunning, false)
  assert.equal(first.validation.ok, true)
  assert.ok(Object.isFrozen(first), 'the snapshot is frozen')
  assert.equal(c.getSnapshot(), first, 'the same object until a change')
  const { seen } = counted(c)
  assert.equal(seen.calls, 0, 'subscribe never calls at once')

  const events: string[] = []
  c.update(chain, {
    runNode: async (node) => ({ text: `${node.id} done` }),
    onEvent: (e) => events.push(e.type),
  })
  const done = c.run('go')
  assert.equal(c.getSnapshot().isRunning, true, 'running from the call')
  const result = await done
  const end = c.getSnapshot()
  assert.equal(result?.text, 'b done')
  assert.equal(end.status, 'done')
  assert.equal(end.text, 'b done')
  assert.equal(end.result, result)
  assert.equal(end.nodes.a?.status, 'done')
  assert.equal(end.nodes.b?.status, 'done')
  assert.ok(
    end.visits.every((v) => typeof v.startedAt === 'number'),
    'the clock of the host',
  )
  assert.ok(events.length > 0, 'onEvent, read at each event')
  assert.ok(seen.calls > 2)

  c.reset()
  assert.equal(c.getSnapshot().status, 'idle')
  assert.equal(c.getSnapshot().result, undefined, 'reset forgets the result')
  c.dispose()
})

test('pipeline controller: an invalid definition does not start - the error, no run', async () => {
  const ran: string[] = []
  const broken: PipelineDefinition = { ...chain, entry: 'missing' }
  const c = createPipelineRunController(broken, {
    runNode: async (node) => (ran.push(node.id), { text: '' }),
  })
  assert.equal(c.getSnapshot().validation.ok, false)
  assert.equal(await c.run('go'), undefined)
  assert.equal(c.getSnapshot().status, 'failed')
  assert.ok(c.getSnapshot().error)
  assert.deepEqual(ran, [])
  c.dispose()
})

test('pipeline controller: one run at a time; pause, send, resume outside a run do nothing', async () => {
  const { requests, runNode, finishA } = holdingA()
  const c = createPipelineRunController(chain, { runNode })
  c.pause()
  assert.equal(c.getSnapshot().paused, false, 'no run: nothing to pause')
  assert.equal(c.send('hello'), false, 'no step at work')
  const done = c.run('go')
  assert.equal(await c.run('again'), undefined, 'a run in flight: the second does not start')
  await until(() => 'a' in requests, 'a to start')
  finishA()
  await done
  c.dispose()
})

test('pipeline controller: pause holds the next step, resume lets it go with the note', async () => {
  const { requests, runNode, finishA } = holdingA()
  const c = createPipelineRunController(chain, { runNode })
  const done = c.run('Build it')
  await until(() => 'a' in requests, 'a to start')
  c.pause()
  assert.equal(c.getSnapshot().paused, true)
  finishA()
  await until(() => c.getSnapshot().held.join() === 'b', 'b held at the pause')
  assert.equal(requests.b, undefined, 'b has not started')
  c.resume('Use British spelling.')
  const result = await done
  assert.equal(result?.text, 'b done')
  assert.match(requests.b!, /for this step:\nUse British spelling\.$/)
  assert.equal(c.getSnapshot().paused, false)
  assert.deepEqual(c.getSnapshot().held, [])
  c.dispose()
})

test('pipeline controller: a note given while the step at work finishes goes to the next step', async () => {
  const { requests, runNode, finishA } = holdingA()
  const c = createPipelineRunController(chain, { runNode })
  const done = c.run('Build it')
  await until(() => 'a' in requests, 'a to start')
  c.pause()
  c.resume('Keep it short.')
  finishA()
  await done
  assert.match(requests.b!, /for this step:\nKeep it short\.$/)
  // Outside a run a note is kept for nothing: the next run starts without it.
  c.resume('A stale note.')
  const again = c.run('Again')
  await until(() => requests.a === 'Again', 'a again')
  finishA()
  await again
  assert.doesNotMatch(requests.b!, /stale note/)
  c.dispose()
})

test('pipeline controller: stop while paused ends the run, aborted', async () => {
  const ran: string[] = []
  const c = createPipelineRunController(chain, {
    runNode: async (node) => (ran.push(node.id), { text: node.id }),
  })
  const done = c.run('go')
  c.pause()
  await until(() => c.getSnapshot().held.length > 0, 'a step held')
  c.stop()
  const result = await done
  assert.equal(result?.stoppedBy, 'aborted')
  assert.equal(c.getSnapshot().status, 'stopped')
  assert.deepEqual(ran, ['a'], 'nothing after the pause ran')
  assert.equal(c.getSnapshot().paused, false)
  assert.deepEqual(c.getSnapshot().held, [])
  c.dispose()
})

test('pipeline controller: update - a new definition is checked again, told a microtask later', async () => {
  const runs: string[] = []
  const runNode = async (node: { id: string }) => (runs.push(node.id), { text: node.id })
  const c = createPipelineRunController(chain, { runNode })
  const { seen } = counted(c)
  c.update(chain, { runNode })
  await turn()
  assert.equal(seen.calls, 0, 'the same definition: no change')

  const before = c.getSnapshot()
  const broken: PipelineDefinition = { ...chain, entry: 'missing' }
  c.update(broken)
  assert.equal(c.getSnapshot().validation.ok, false, 'read at once')
  assert.notEqual(c.getSnapshot(), before)
  assert.equal(seen.calls, 0, 'not told while the caller may be drawing')
  await Promise.resolve()
  assert.equal(seen.calls, 1, 'told a microtask later')

  // The options without a definition are kept: the next run uses them.
  c.update(chain)
  await c.run('go')
  assert.deepEqual(runs, ['a', 'b'])
  c.dispose()
})

test('pipeline controller: the built pipeline is kept while the definition and options are', async () => {
  let built = 0
  const runNode = async (node: { id: string }) => ({ text: node.id })
  const options = {
    runNode,
    configure: (config: BrowserAgentConfig) => config,
  }
  // `createPipeline` is not observable from here; the node runner's identity is - a rebuild with
  // a new runner runs the new one.
  const c = createPipelineRunController(chain, options)
  await c.run('one')
  const other = async (node: { id: string }) => ((built += 1), { text: `${node.id}!` })
  c.update(chain, { ...options, runNode: other })
  const result = await c.run('two')
  assert.equal(result?.text, 'b!', 'a new runner: the pipeline is built again')
  assert.equal(built, 2)
  c.dispose()
})

test('pipeline controller: dispose aborts the run, lets the held step go and goes quiet', async () => {
  const ran: string[] = []
  const c = createPipelineRunController(chain, {
    runNode: async (node) => (ran.push(node.id), { text: node.id }),
  })
  const { seen } = counted(c)
  const done = c.run('go')
  c.pause()
  await until(() => c.getSnapshot().held.length > 0, 'a step held')
  const last = c.getSnapshot()
  const calls = seen.calls
  c.dispose()
  assert.equal(c.disposed, true)
  const result = await done
  assert.equal(result?.stoppedBy, 'aborted', 'the run in flight still resolves, aborted')
  assert.deepEqual(ran, ['a'])
  assert.equal(c.getSnapshot(), last, 'the snapshot is frozen')
  assert.equal(seen.calls, calls, 'no listener after dispose')
  assert.equal(await c.run('again'), undefined, 'nothing runs after dispose')
  c.update({ ...chain })
  c.reset()
  assert.equal(c.getSnapshot(), last)
})

test('pipeline controller: a message reaches the step at work (a real node agent)', async () => {
  let release = () => {}
  let holding: Promise<void> | undefined = new Promise<void>((r) => (release = r))
  let calls = 0
  const tools = {
    work: {
      wait: defineTool({
        description: 'Do the work.',
        inputSchema: {
          [Symbol.for('vercel.ai.schema')]: true,
          jsonSchema: { type: 'object', properties: {} },
          validate: async (value: unknown) => ({ success: true, value }),
        } as never,
        execute: async () => {
          calls += 1
          if (holding) await holding
          holding = undefined
          return 'worked'
        },
      }),
    },
  }
  const prompts: string[] = []
  const { model } = scriptedModel((info): Reply => {
    prompts.push(info.user)
    switch (stageOf(info)) {
      case 'planner':
        return { text: JSON.stringify({ thought: 'Work.', steps: [{ description: 'Work' }] }) }
      case 'executor':
        return info.results.length < 1
          ? { toolCalls: [{ name: 'wait', args: {} }] }
          : { text: 'ok' }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      default:
        return { text: 'done' }
    }
  })
  const one: PipelineDefinition = {
    version: 1,
    name: 'one',
    entry: 'a',
    nodes: [{ id: 'a', tools: ['work'] }],
    edges: [],
  }
  const c = createPipelineRunController(one, {
    base: { model, toolMode: 'native' } as BrowserAgentConfig,
    tools,
  })
  const done = c.run('go')
  await until(() => calls === 1, 'the step at work')
  assert.equal(c.send('Also check the spelling.', 'other'), false, 'another node: not taken')
  assert.equal(c.send('Also check the spelling.', 'a'), true, 'taken by the step at work')
  release()
  const result = await done
  assert.ok(result, c.getSnapshot().error)
  assert.ok(
    prompts.some((p) => p.includes('Also check the spelling.')),
    'the message reached the agent',
  )
  c.dispose()
})

test('createInitialPipelineRunSnapshot: what a view shows before a controller', () => {
  const s = createInitialPipelineRunSnapshot(chain)
  assert.equal(s.status, 'idle')
  assert.equal(s.validation.ok, true)
  assert.equal(s.paused, false)
  assert.deepEqual(s.held, [])
  assert.ok(Object.isFrozen(s))
})

test('pipelineRunBarStatus: the run bar badge - none idle, Pausing, Paused before the held, the ends', async () => {
  const { pipelineRunBarStatus, defaultPipelineLabels: L } = await import('../dist/pipeline.js')
  const names = (id: string) => ({ writer: 'Writer', reviewer: 'Reviewer' })[id] ?? id
  assert.equal(pipelineRunBarStatus({ status: 'idle' }, L), undefined)
  assert.deepEqual(pipelineRunBarStatus({ status: 'running' }, L, names), {
    tone: 'running',
    text: L.runStatus.running,
  })
  // Asked to pause, nothing held yet: the steps at work finish first.
  assert.deepEqual(pipelineRunBarStatus({ status: 'running', paused: true, held: [] }, L), {
    tone: 'pausing',
    text: 'Pausing…',
  })
  assert.deepEqual(
    pipelineRunBarStatus({ status: 'running', paused: true, held: ['reviewer', 'x'] }, L, names),
    { tone: 'paused', text: 'Paused before Reviewer, x' },
  )
  // A pause flag left on a run that ended says nothing of a pause.
  assert.equal(pipelineRunBarStatus({ status: 'done', paused: true, held: [] }, L)?.tone, 'done')
  assert.deepEqual(pipelineRunBarStatus({ status: 'failed' }, L), {
    tone: 'failed',
    text: L.runStatus.failed,
  })
  assert.equal(pipelineRunBarStatus({ status: 'stopped' }, L)?.tone, 'stopped')
  const capped = { nodeId: 'writer', reason: 'maxRuns' as const }
  assert.deepEqual(pipelineRunBarStatus({ status: 'done', capped }, L), {
    tone: 'limit',
    text: L.limitStatus,
  })
  assert.equal(pipelineRunBarStatus({ status: 'running', capped }, L)?.tone, 'running')
})

test('pipeline controller: a listener never sees a run that ended without its answer (done, then stopped)', async () => {
  const c = createPipelineRunController(chain, {
    runNode: async (node) => ({ text: `${node.id} done` }),
  })
  const ends: { status: string; text: string; onEvent: boolean }[] = []
  let inEvent = false
  c.update(chain, {
    runNode: async (node) => ({ text: `${node.id} done` }),
    // The host hears of the end as an event, as before.
    onEvent: (e) => {
      if (e.type === 'pipeline.finished') inEvent = true
    },
  })
  c.subscribe(() => {
    const s = c.getSnapshot()
    if (s.status !== 'running' && s.status !== 'idle')
      ends.push({ status: s.status, text: s.text, onEvent: inEvent })
  })
  await c.run('go')
  assert.equal(inEvent, true, 'onEvent still gets pipeline.finished')
  assert.deepEqual(
    ends,
    [{ status: 'done', text: 'b done', onEvent: true }],
    'one change: done with its answer',
  )

  // Stopped: the same - one end, stopped, with the run's own words.
  const h = holdingA()
  const s = createPipelineRunController(chain, { runNode: h.runNode })
  const seen: string[] = []
  s.subscribe(() => {
    const snap = s.getSnapshot()
    if (snap.status !== 'running') seen.push(snap.status)
  })
  const run = s.run('go')
  await until(() => 'a' in h.requests, 'a to start')
  s.stop()
  h.finishA()
  await run
  assert.deepEqual(seen, ['stopped'])
  assert.equal(s.getSnapshot().stoppedBy, 'aborted')
  c.dispose()
  s.dispose()
})
