// The Orchestrator mode's platform-free part: the approval decision for an edit, the session's
// side (the graph's child, its answer as the turn's, the messages it forwards) and the pipeline's
// (the pause as the activity is given it, the edits counted, the untrusted tools, the report).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PipelineRevisionView } from '@dudko.dev/agent/pipeline-engine'
import {
  acceptGraphMessage,
  GRAPH_EDIT_CANNOT_ASK,
  GRAPH_EDIT_READ_ONLY,
  GRAPH_TRACE_TEXT_MAX_CHARS,
  graphEditDecision,
  graphMessagesToSend,
  graphReportOf,
  graphReviseInputOf,
  graphRevised,
  graphTurnOutcomeOf,
  graphVisitFinished,
  initialGraphState,
  isOrchestrated,
  orchestratedPipelineInput,
  untrustedOf,
} from '../src/orchestrator-state.ts'
import { GRAPH_ITEM_ID, graphItemIdOf, graphWorkflowIdOf } from '../src/session-ids.ts'
import type { ISessionOptions, ITurnInput } from '../src/session-types.ts'

const usage = { inputTokens: 1, outputTokens: 2, totalTokens: 3 }
const options: ISessionOptions = {
  idleTimeoutMs: 0,
  turnTimeoutMs: 60_000,
  heartbeatTimeoutMs: 10_000,
  maxTurnAttempts: 3,
  maxTurnsPerRun: 100,
  historyMaxChars: 100_000,
  maxQueuedMessages: 10,
}
const definition = {
  version: 1 as const,
  entry: 'a',
  nodes: [{ id: 'a', instructions: 'do a' }],
  edges: [],
}

test('isOrchestrated: only a session whose options say orchestrator', () => {
  assert.equal(isOrchestrated(options), false)
  assert.equal(isOrchestrated({ ...options, mode: 'plan' }), false)
  assert.equal(isOrchestrated({ ...options, mode: 'orchestrator' }), true)
})

test('graphEditDecision: a narrowing edit everywhere; a widening or tainted one under autopilot only', () => {
  const narrow = { widens: [], tainted: false }
  for (const mode of ['autopilot', 'read-only', 'ask-writes', 'ask-all', undefined, 'odd']) {
    assert.deepEqual(graphEditDecision(mode, narrow), { apply: true }, String(mode))
  }
  for (const edit of [
    { widens: ['tool web_fetch'], tainted: false },
    { widens: [], tainted: true },
  ]) {
    assert.deepEqual(graphEditDecision('autopilot', edit), { apply: true })
    // The core's default mode is autopilot (no toolApproval at all).
    assert.deepEqual(graphEditDecision(undefined, edit), { apply: true })
    assert.deepEqual(graphEditDecision('read-only', edit), {
      apply: false,
      reason: GRAPH_EDIT_READ_ONLY,
    })
    // v1: nobody is asked while a graph runs - refused, never applied.
    for (const mode of ['ask-writes', 'ask-all', 'something-new']) {
      assert.deepEqual(graphEditDecision(mode, edit), {
        apply: false,
        reason: GRAPH_EDIT_CANNOT_ASK,
      })
    }
  }
})

test('untrustedOf: the tools whose results the run does not control, once each', () => {
  assert.deepEqual(untrustedOf(['web_fetch', 'read', 'web_fetch', 'web_search']), [
    'web_fetch',
    'web_search',
  ])
  assert.deepEqual(untrustedOf(['docs__search']), [])
})

test("the graph's ids: one per turn, an item id no core item has", () => {
  assert.equal(graphItemIdOf(3), 'graph-3')
  assert.equal(graphWorkflowIdOf('s', 3), 'graph-s-3')
  assert.ok(GRAPH_ITEM_ID.test('graph-3'))
  for (const id of ['graph-0', 'graph-', 'graph-3a', 'p_graph-3', 'graph-01']) {
    assert.ok(!GRAPH_ITEM_ID.test(id), id)
  }
})

test("orchestratedPipelineInput: the turn's graph child, its events in the session's stream", () => {
  const turn: ITurnInput = { sessionId: 's', turn: 4, input: 'do it', history: [], messageIds: [] }
  assert.deepEqual(orchestratedPipelineInput({ sessionId: 's', options }, turn, definition), {
    sessionId: 's',
    turn: 4,
    parentRunId: 'graph-s-4',
    itemId: 'graph-4',
    workflowId: 'graph-s-4',
    stream: 's',
    name: 'orchestrator',
    task: 'do it',
    options: { turnTimeoutMs: 60_000, heartbeatTimeoutMs: 10_000, maxTurnAttempts: 3 },
    definition,
    orchestrated: { version: 1 },
  })
})

test("graphTurnOutcomeOf: the graph's answer is the turn's, with the plan's usage", () => {
  const plan = { inputTokens: 10, outputTokens: 0, totalTokens: 10 }
  assert.deepEqual(
    graphTurnOutcomeOf(
      { status: 'completed', text: 'done', usage, runs: 2, steeredIds: ['m1'] },
      plan,
      'graph-s-1',
    ),
    {
      status: 'completed',
      runId: 'graph-s-1',
      attempt: 1,
      text: 'done',
      usage: { inputTokens: 11, outputTokens: 2, totalTokens: 13 },
      steeredIds: ['m1'],
      steered: 1,
    },
  )
  assert.deepEqual(graphTurnOutcomeOf({ status: 'stopped', runs: 1, usage }, plan, 'g'), {
    status: 'stopped',
    runId: 'g',
    usage: { inputTokens: 11, outputTokens: 2, totalTokens: 13 },
  })
  assert.deepEqual(
    graphTurnOutcomeOf({ status: 'failed', error: 'boom', runs: 1, usage }, plan, 'g'),
    { status: 'failed', error: 'boom' },
  )
})

test('the messages: forwarded once each, taken at a pause once, reported as delivered', () => {
  const m = (id: string) => ({ id, text: `say ${id}`, at: 1 })
  const sent = new Set(['m1'])
  assert.deepEqual(graphMessagesToSend([m('m1'), m('m2')], sent), [m('m2')])
  const g = initialGraphState()
  assert.equal(acceptGraphMessage(g, m('m1')), true)
  assert.equal(acceptGraphMessage(g, m('m1')), false, 'a repeat is dropped')
  assert.equal(acceptGraphMessage(g, m('m2')), true)
  const view: PipelineRevisionView = {
    version: 1,
    definition,
    wave: 1,
    visits: { a: 1 },
    runs: 1,
    pending: [],
    failed: [],
    trace: [
      { type: 'node', nodeId: 'a', visit: 1, wave: 0, from: [], text: 'x'.repeat(10_000) },
      { type: 'edge', from: 'a', to: 'b', edgeId: 'e1', visit: 1, fired: true },
    ],
  }
  const first = graphReviseInputOf(g, { sessionId: 's', turn: 2, task: 'the task' }, view)
  assert.deepEqual(first.messages, ['say m1', 'say m2'])
  assert.equal(first.version, 1)
  assert.equal(first.request, 'the task')
  assert.ok(!('definition' in first.view), 'never a graph: the activity reads the recorded one')
  assert.equal(first.view.trace.length, 1, 'the node entries only')
  const text = (first.view.trace[0] as { text: string }).text
  assert.equal(text.length, GRAPH_TRACE_TEXT_MAX_CHARS)
  const second = graphReviseInputOf(g, { sessionId: 's', turn: 2, task: 'the task' }, view)
  assert.deepEqual(second.messages, [], 'each message reaches the editor once')
  assert.deepEqual(graphReportOf(g), { steeredIds: ['m1', 'm2'] })
})

test('graphRevised: an applied edit is the next version, counted; it clears the untrusted tools', () => {
  const g = initialGraphState()
  graphVisitFinished(g, ['web_fetch', 'read'])
  graphVisitFinished(g, ['web_fetch'])
  assert.deepEqual(g.untrusted, ['web_fetch'])
  graphRevised(g, { decision: 'keep', version: 1, events: [], usage })
  graphRevised(g, { decision: 'refused', version: 1, events: [], usage })
  assert.equal(g.version, 1)
  assert.deepEqual(g.untrusted, ['web_fetch'], 'nothing was applied: the taint holds')
  graphRevised(g, {
    decision: 'edit',
    version: 2,
    revision: { definition, reason: 'r' },
    events: [],
    usage,
  })
  assert.equal(g.version, 2)
  assert.equal(g.edits, 1)
  assert.deepEqual(g.untrusted, [])
  // An answer that does not move the version forward counts nothing.
  graphRevised(g, { decision: 'edit', version: 2, revision: { definition }, events: [], usage })
  assert.equal(g.edits, 1)
  assert.deepEqual(g.usage, { inputTokens: 4, outputTokens: 8, totalTokens: 12 })
  assert.deepEqual(graphReportOf(g), { edits: 1 })
  // A finish is no new version.
  graphRevised(g, { decision: 'finish', version: 2, revision: { finish: true }, events: [], usage })
  assert.equal(g.version, 2)
})
