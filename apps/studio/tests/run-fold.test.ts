// The executor's event log folded into the editor's run state: the ui package's reducer for the
// engine's and the node agents' events, the executor's run-level events on top (a retry, a cancel,
// the end), duplicates and replays skipped by seq.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { emptyFold, foldEvent, foldEvents, type RunEvent } from '../src/run-fold.ts'

let seq = 0
const ev = (e: Omit<RunEvent, 'seq'>): RunEvent => ({ ...e, seq: ++seq }) as RunEvent

const started = (nodeId: string, visit = 1, from: string[] = []) =>
  ev({ type: 'pipeline.node.started', nodeId, visit, from })
const finished = (nodeId: string, text: string, visit = 1) =>
  ev({ type: 'pipeline.node.finished', nodeId, visit, text })

test('a run folds to what the canvas draws: request, node statuses, the answer', () => {
  seq = 0
  const f = foldEvents([
    ev({ type: 'run.created', input: 'go', pipeline: 'p', version: 1 }),
    ev({ type: 'run.started', attempt: 1 }),
    ev({ type: 'pipeline.started', pipeline: 'P' }),
    started('a'),
    ev({ type: 'step.tool-call', nodeId: 'a', visit: 1, name: 'word_count' }),
    finished('a', 'a done'),
    ev({ type: 'pipeline.edge', from: 'a', to: 'b', edgeId: 'ab', visit: 1, fired: true }),
    started('b', 1, ['a']),
    finished('b', 'b done'),
    ev({ type: 'pipeline.finished', runs: 2 }),
    ev({
      type: 'run.finished',
      attempt: 1,
      status: 'done',
      text: 'b done',
      usage: { inputTokens: 3, outputTokens: 4, totalTokens: 7 },
    }),
  ])
  assert.equal(f.state.status, 'done')
  assert.equal(f.state.input, 'go')
  assert.equal(f.state.text, 'b done')
  assert.equal(f.state.nodes.a!.status, 'done')
  assert.equal(f.state.nodes.b!.status, 'done')
  assert.equal(f.state.edges.ab!.fired, true)
  assert.equal(f.state.usage.totalTokens, 7)
  assert.equal(f.seq, seq)
})

test('a frame seen twice (a reconnect) is folded once', () => {
  seq = 0
  const a = ev({ type: 'run.created', input: 'go' })
  const b = started('a')
  const once = foldEvents([a, b])
  assert.deepEqual(foldEvents([a, b, a, b]), once)
  assert.equal(foldEvent(once, b), once)
  assert.equal(foldEvent(once, a), once)
})

test('a failure, then the retry: the run runs again, the failed node waits, then it is done', () => {
  seq = 0
  let f = foldEvents([
    ev({ type: 'run.created', input: 'go' }),
    started('a'),
    finished('a', 'ok'),
    started('b'),
    ev({ type: 'pipeline.node.failed', nodeId: 'b', visit: 1, error: 'down' }),
    ev({
      type: 'run.finished',
      attempt: 1,
      status: 'failed',
      error: 'down',
      failedNode: { nodeId: 'b', visit: 1 },
    }),
  ])
  assert.equal(f.state.status, 'failed')
  assert.equal(f.state.failedNode, 'b')
  assert.equal(f.state.nodes.b!.status, 'failed')
  f = foldEvent(f, ev({ type: 'run.retried', attempt: 2, nodeId: 'b', visit: 1 }))
  assert.equal(f.state.status, 'running')
  assert.equal(f.state.failedNode, undefined)
  assert.equal(f.state.error, undefined)
  assert.equal(f.state.nodes.b!.status, 'waiting')
  assert.equal(f.state.nodes.a!.status, 'done', 'what was done stays done')
  f = foldEvents(
    [
      started('b'),
      finished('b', 'fixed'),
      ev({ type: 'run.finished', attempt: 2, status: 'done', text: 'fixed' }),
    ],
    f,
  )
  assert.equal(f.state.status, 'done')
  assert.equal(f.state.nodes.b!.status, 'done')
  assert.equal(f.state.text, 'fixed')
})

test('a cancel: cancelling while it stops, stopped at the end', () => {
  seq = 0
  let f = foldEvents([ev({ type: 'run.created', input: 'go' }), started('a')])
  f = foldEvent(f, ev({ type: 'run.cancelling' }))
  assert.equal(f.cancelling, true)
  f = foldEvent(f, ev({ type: 'run.finished', attempt: 1, status: 'cancelled' }))
  assert.equal(f.state.status, 'stopped')
  assert.equal(f.cancelling, false)
})

test('an empty fold is idle', () => {
  assert.equal(emptyFold().state.status, 'idle')
})
