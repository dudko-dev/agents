// A pipeline's replay (src/pipeline-run.ts) against the emulator, with the node visits played by
// the test: every time something settles, a task replays the pipeline from its log. What it pins:
// a replay makes the same calls whatever came before it (a visit is started once, an event is
// written once), the visits' outcomes are taken in the log's ONE order, the graph ends as it
// would have in one go, a stop aborts it, and a log the engine cannot have made fails the
// pipeline instead of looping.
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import {
  pipelineNodeWorkflowIdOf,
  pipelineWorkflowIdOf,
  START_CURSOR,
  type PipelineNodeOutcome,
} from 'swarm-shared'
import { advancePipeline } from '../src/pipeline-run.ts'
import { preparedDefinition, type IPipelineConfig } from '../src/pipelines.ts'
import { eventsAfter } from '../src/store.ts'
import {
  closeStores,
  message,
  OPTIONS,
  parkedResult,
  pipelineCall,
  SKIP,
  testSwarm,
  USAGE,
  type ITestSwarm,
} from './helpers/store.ts'

const it = (name: string, fn: () => Promise<void>) => test(name, { skip: SKIP }, fn)

after(closeStores)

// start -> left + right (a wave of two) -> end.
const definition = preparedDefinition('review', {
  version: 1,
  name: 'review',
  entry: 'start',
  nodes: [
    { id: 'start', instructions: 'NODE=start' },
    { id: 'left', instructions: 'NODE=left' },
    { id: 'right', instructions: 'NODE=right' },
    { id: 'end', instructions: 'NODE=end' },
  ],
  edges: [
    { from: 'start', to: 'left' },
    { from: 'start', to: 'right' },
    { from: 'left', to: 'end' },
    { from: 'right', to: 'end' },
  ],
})
const pipelines: Record<string, IPipelineConfig> = {
  review: { description: 'Review a text', definition },
}

const WP = pipelineWorkflowIdOf('s1', 'run-1', 'p')
const visit = (node: string, n = 1): string => pipelineNodeWorkflowIdOf(WP, node, n)

const started = async (): Promise<ITestSwarm> => {
  const t = testSwarm()
  await t.swarm.create('s1', OPTIONS, 0, message('hello'))
  await t.swarm.turnOutcome('s1', 1, 0, parkedResult([pipelineCall('p', 'the text')]))
  return t
}

const advance = (t: ITestSwarm, p = pipelines) =>
  advancePipeline({ swarm: t.swarm, pipelines: p }, 's1', WP)

const done = (text: string): PipelineNodeOutcome => ({
  status: 'completed',
  runId: `run-${text}`,
  attempt: 1,
  text,
  usage: USAGE,
})

const childTasks = (t: ITestSwarm): string[] =>
  t.queue.tasks.filter((x) => x.path === '/tasks/child').map((x) => x.name)

const stream = async (t: ITestSwarm): Promise<{ seq: number; type: string }[]> =>
  (await eventsAfter(t.paths, 's1/p', START_CURSOR, 1000)).map((r) => ({
    seq: r.cursor.seq,
    type: (JSON.parse(r.json) as { type: string }).type,
  }))

it('a pipeline is replayed from its log: each visit started once, each event written once, the graph ends as in one go', async () => {
  const t = await started()
  // The first replay: the entry node's visit, and nothing else yet.
  assert.deepEqual(await advance(t), { status: 'waiting' })
  assert.deepEqual(childTasks(t), [`child-${visit('start')}-0`])
  // A second replay with nothing new (a task delivered twice) makes nothing.
  assert.deepEqual(await advance(t), { status: 'waiting' })
  assert.deepEqual(childTasks(t), [`child-${visit('start')}-0`])
  const first = await stream(t)
  assert.equal(first[0]?.type, 'turn.started')
  assert.deepEqual(
    first.map((e) => e.seq),
    [...new Set(first.map((e) => e.seq))],
  )

  await t.swarm.childOutcome('s1', visit('start'), 0, done('S'))
  assert.deepEqual(await advance(t), { status: 'waiting' })
  // The wave: both, started together.
  assert.deepEqual(childTasks(t).slice(1).sort(), [
    `child-${visit('left')}-0`,
    `child-${visit('right')}-0`,
  ])
  // What the wave's nodes are given: the entry's answer.
  const left = await t.swarm.core.childPhase('s1', visit('left'), 0)
  assert.ok('input' in left && left.kind === 'node')
  assert.match(JSON.stringify(left.input), /"S"/)

  // The wave ends right first, then left; the replay takes them in that order.
  await t.swarm.childOutcome('s1', visit('right'), 0, done('R'))
  assert.deepEqual(await advance(t), { status: 'waiting' })
  assert.equal(childTasks(t).length, 3, 'the join waits for both')
  await t.swarm.childOutcome('s1', visit('left'), 0, done('L'))
  assert.deepEqual(await advance(t), { status: 'waiting' })
  assert.deepEqual(childTasks(t).slice(3), [`child-${visit('end')}-0`])
  await t.swarm.childOutcome('s1', visit('end'), 0, done('E'))
  const before = (await stream(t)).length
  assert.deepEqual(await advance(t), { status: 'completed' })
  assert.equal(childTasks(t).length, 4, 'four visits, each started once')

  // The pipeline's own stream: numbered once, in order, ended.
  const events = await stream(t)
  assert.ok(events.length > before)
  assert.equal(events.at(-1)?.type, 'turn.ended')
  const seqs = events.filter((e) => e.type.startsWith('pipeline.')).map((e) => e.seq)
  assert.deepEqual(
    seqs,
    Array.from({ length: seqs.length }, (_, i) => i + 1),
  )
  assert.ok(events.some((e) => e.type === 'pipeline.finished' || e.type === 'pipeline.completed'))
  // Its outcome answers the parked turn's item: the turn goes on.
  const next = await t.swarm.core.turnPhase('s1', 1, 1)
  assert.ok('input' in next)
  assert.deepEqual(next.input.answers?.p?.value, { output: 'E' })
  // A replay after the end is nothing.
  assert.deepEqual(await advance(t), { status: 'gone' })
  const rec = await t.swarm.core.pipeline('s1', WP)
  assert.equal(rec?.child.advanced, 4)
})

it('two replays at once (two visits settled together) make the same calls: nothing twice', async () => {
  const t = await started()
  await advance(t)
  await t.swarm.childOutcome('s1', visit('start'), 0, done('S'))
  const [a, b] = await Promise.all([advance(t), advance(t)])
  assert.deepEqual([a, b], [{ status: 'waiting' }, { status: 'waiting' }])
  assert.equal(childTasks(t).length, 3)
  await Promise.all([
    t.swarm.childOutcome('s1', visit('left'), 0, done('L')),
    t.swarm.childOutcome('s1', visit('right'), 0, done('R')),
  ])
  await Promise.all([advance(t), advance(t)])
  assert.equal(childTasks(t).length, 4)
  await t.swarm.childOutcome('s1', visit('end'), 0, done('E'))
  const ends = await Promise.all([advance(t), advance(t)])
  assert.ok(ends.some((e) => e.status === 'completed'))
  const events = await stream(t)
  assert.equal(events.filter((e) => e.type === 'turn.ended').length, 1)
  const seqs = events.filter((e) => e.type.startsWith('pipeline.')).map((e) => e.seq)
  assert.deepEqual(
    seqs,
    Array.from({ length: seqs.length }, (_, i) => i + 1),
  )
})

it('a node that fails fails the pipeline - after the other visit of its wave was stopped and has ended', async () => {
  const t = await started()
  await advance(t)
  await t.swarm.childOutcome('s1', visit('start'), 0, done('S'))
  await advance(t)
  await t.swarm.childOutcome('s1', visit('left'), 0, { status: 'failed', error: 'left broke' })
  // The engine gives the wave up: the other visit is told to stop; the pipeline waits for it.
  assert.deepEqual(await advance(t), { status: 'waiting' })
  assert.equal(await t.swarm.core.childStopping('s1', visit('right'), 0), true)
  await t.swarm.childOutcome('s1', visit('right'), 0, { status: 'stopped' })
  assert.deepEqual(await advance(t), { status: 'failed' })
  const next = await t.swarm.core.turnPhase('s1', 1, 1)
  assert.ok('input' in next)
  assert.match(JSON.stringify(next.input.answers?.p?.value), /left broke/)
  assert.equal(childTasks(t).length, 3, 'the end node never ran')
})

it('a stop of the session aborts the graph: the pipeline ends stopped once its visits have', async () => {
  const t = await started()
  await advance(t)
  await t.swarm.stop('s1', { at: 1 })
  // The stop is in the pipeline's log; its visit is told to stop.
  assert.equal(await t.swarm.core.childStopping('s1', visit('start'), 0), true)
  assert.deepEqual(await advance(t), { status: 'waiting' })
  await t.swarm.childOutcome('s1', visit('start'), 0, { status: 'stopped' })
  assert.deepEqual(await advance(t), { status: 'stopped' })
  assert.equal(childTasks(t).length, 1, 'nothing started after the stop')
  assert.equal((await stream(t)).at(-1)?.type, 'turn.ended')
})

it('the pipeline runs the definition it started with; one that is not configured fails at once', async () => {
  const t = await started()
  await advance(t)
  // A deploy changes PIPELINES under the run: the replay still runs the graph it started with.
  const other: Record<string, IPipelineConfig> = {
    review: {
      description: 'x',
      definition: preparedDefinition('review', {
        version: 1,
        name: 'review',
        entry: 'only',
        nodes: [{ id: 'only', instructions: 'NODE=only' }],
        edges: [],
      }),
    },
  }
  await t.swarm.childOutcome('s1', visit('start'), 0, done('S'))
  assert.deepEqual(await advance(t, other), { status: 'waiting' })
  assert.equal(childTasks(t).length, 3, 'the wave of the first definition')

  const u = await started()
  assert.deepEqual(await advance(u, {}), { status: 'failed' })
  const next = await u.swarm.core.turnPhase('s1', 1, 1)
  assert.ok('input' in next)
  assert.match(JSON.stringify(next.input.answers?.p?.value), /not configured/)
})

it('a log the engine cannot have made (an outcome for a visit it never started) fails the pipeline, it does not loop', async () => {
  const t = await started()
  await advance(t)
  // A visit of a node the graph would not have started yet, made by hand.
  await t.swarm.startNodeVisit('s1', WP, {
    sessionId: 's1',
    turn: 1,
    itemId: 'p',
    pipeline: 'review',
    workflowId: visit('end'),
    stream: 's1/p/end/1',
    node: { id: 'end', instructions: 'NODE=end' },
    input: { visit: 1, from: [] },
    options: { turnTimeoutMs: 1, heartbeatTimeoutMs: 1, maxTurnAttempts: 1 },
  } as never)
  await t.swarm.childOutcome('s1', visit('end'), 0, done('E'))
  assert.deepEqual(await advance(t), { status: 'failed' })
  assert.deepEqual(await advance(t), { status: 'gone' })
})
