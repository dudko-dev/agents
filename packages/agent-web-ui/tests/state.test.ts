import assert from 'node:assert/strict'
import { test } from 'node:test'
import { REPLAY_NOTE, type AgentEvent } from '@dudko.dev/agent-web'
import {
  agentStateReducer,
  createInitialAgentState,
  lessonsOf,
  subagentTree,
  webSearchOf,
  type AgentAction,
  type AgentUiState,
  type SubagentNode,
} from '../dist/index.js'

const event = (state: AgentUiState, e: AgentEvent, maxEvents?: number): AgentUiState =>
  agentStateReducer(state, { type: 'event', event: e, maxEvents } as AgentAction)

const step = { id: 's1', description: 'Add a note' }

test('every step shows the plan as it is now: a replan that grew it renumbers the earlier rows', () => {
  const second = { id: 's2', description: 'Check the note' }
  let s = createInitialAgentState()
  s = event(s, { type: 'run.start', goal: 'add a note' })
  s = event(s, { type: 'plan.created', plan: { thought: '', steps: [step] } })
  s = event(s, { type: 'step.start', step, index: 1, total: 1 })
  s = event(s, {
    type: 'step.complete',
    step,
    result: { step, summary: 'added', blocked: false, toolCalls: [] },
  })
  // The replanner added a step: the plan is two long now.
  s = event(s, { type: 'plan.revised', plan: { thought: '', steps: [second] }, reason: 'check it' })
  s = event(s, { type: 'step.start', step: second, index: 2, total: 2 })
  const rows = (steps: { index: number; total: number }[] | undefined) =>
    (steps ?? []).map((v) => `${v.index}/${v.total}`)
  assert.deepEqual(rows(s.steps), ['1/2', '2/2'])
  // The answer's activity block reads the same.
  assert.deepEqual(rows(s.messages.find((m) => m.role === 'assistant')?.steps), ['1/2', '2/2'])
  // What else the first step had is untouched.
  assert.equal(s.steps[0].status, 'done')
})

test('run.start opens a user turn and a pending assistant turn', () => {
  const s = event(createInitialAgentState(), { type: 'run.start', goal: 'hello' })
  assert.equal(s.goal, 'hello')
  assert.equal(s.messages.length, 2)
  assert.deepEqual(
    s.messages.map((m) => [m.role, m.content, m.pending]),
    [
      ['user', 'hello', false],
      ['assistant', '', true],
    ],
  )
})

test('a full run folds into plan, steps, tool calls, usage and a final answer', () => {
  let s = createInitialAgentState()
  s = event(s, { type: 'run.start', goal: 'add a note' })
  s = event(s, { type: 'plan.created', plan: { thought: 'I will add it', steps: [step] } })
  assert.equal(s.plan?.steps.length, 1)
  assert.equal(s.planThought, 'I will add it')

  s = event(s, { type: 'step.start', step, index: 1, total: 1 })
  assert.equal(s.steps.length, 1)
  assert.equal(s.steps[0].status, 'running')

  s = event(s, { type: 'step.tool-call', step, name: 'add_note', input: { text: 'hi' } })
  assert.equal(s.steps[0].toolCalls[0].status, 'calling')

  s = event(s, { type: 'step.tool-result', step, name: 'add_note', output: { id: 1 }, ok: true })
  assert.equal(s.steps[0].toolCalls[0].status, 'done')
  assert.equal(s.steps[0].toolCalls[0].ok, true)

  s = event(s, {
    type: 'step.complete',
    step,
    result: {
      step,
      summary: 'added',
      blocked: false,
      toolCalls: [{ name: 'add_note', input: { text: 'hi' }, output: { id: 1 }, ok: true }],
    },
  })
  assert.equal(s.steps[0].status, 'done')
  assert.equal(s.steps[0].toolCalls.length, 1)

  s = event(s, {
    type: 'usage',
    phase: 'execute',
    usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
  })
  s = event(s, {
    type: 'usage',
    phase: 'synthesize',
    usage: { inputTokens: 2, outputTokens: 3, totalTokens: 5 },
  })
  assert.deepEqual(s.usage, {
    inputTokens: 12,
    outputTokens: 8,
    totalTokens: 20,
    reasoningTokens: 0,
    cachedInputTokens: 0,
    cacheWriteTokens: 0,
  })

  s = event(s, { type: 'final.text-delta', delta: 'Done' })
  s = event(s, { type: 'final.text-delta', delta: '!' })
  assert.equal(s.messages.at(-1)?.content, 'Done!')
  assert.equal(s.messages.at(-1)?.pending, true)

  s = event(s, { type: 'final', text: 'Done! Added one note.' })
  assert.equal(s.finalText, 'Done! Added one note.')
  assert.equal(s.messages.at(-1)?.content, 'Done! Added one note.')
  assert.equal(s.messages.at(-1)?.pending, false)
})

test('greeting path: an immediate final finalizes the assistant turn', () => {
  let s = event(createInitialAgentState(), { type: 'run.start', goal: 'hi there' })
  s = event(s, { type: 'final', text: 'Hello! What would you like to do?' })
  assert.equal(s.steps.length, 0)
  assert.equal(s.messages.at(-1)?.content, 'Hello! What would you like to do?')
  assert.equal(s.messages.at(-1)?.pending, false)
})

test('stop finalizes the pending turn without an error - marked stopped, with no UI text in the state', () => {
  let s = event(createInitialAgentState(), { type: 'run.start', goal: 'do a thing' })
  s = event(s, { type: 'stopped' })
  assert.equal(s.stopped, true)
  const answer = s.messages.at(-1)
  assert.equal(answer?.pending, false)
  assert.equal(answer?.error, undefined)
  // Nothing was written: the content is empty, and the marker says why (the chat shows the
  // `answerStopped` label for it). The reducer holds no English.
  assert.equal(answer?.content, '')
  assert.equal(answer?.stopped, true)
  assert.doesNotMatch(JSON.stringify(s), /Stopped\./)
})

test('stop after part of the answer arrived keeps that part, marked stopped', () => {
  let s = event(createInitialAgentState(), { type: 'run.start', goal: 'do a thing' })
  s = event(s, { type: 'final.text-delta', delta: 'Half an ans' })
  s = event(s, { type: 'stopped' })
  assert.deepEqual(
    [s.messages.at(-1)?.content, s.messages.at(-1)?.stopped, s.messages.at(-1)?.pending],
    ['Half an ans', true, false],
  )
  // A run that was not stopped carries no marker.
  let done = event(createInitialAgentState(), { type: 'run.start', goal: 'x' })
  done = event(done, { type: 'final', text: 'Done.' })
  assert.equal('stopped' in done.messages.at(-1)!, false)
})

test('a chat saved before the marker existed loads as it was: its "Stopped." is its content', () => {
  const s = agentStateReducer(createInitialAgentState(), {
    type: 'load',
    messages: [
      { id: 'msg-0', role: 'user', content: 'do a thing', pending: false },
      { id: 'msg-1', role: 'assistant', content: 'Stopped.', pending: false },
    ],
  } as AgentAction)
  assert.equal(s.messages[1].content, 'Stopped.')
  assert.equal(s.messages[1].stopped, undefined)
})

test('a top-level run error finalizes the turn; a step error does not', () => {
  let s = event(createInitialAgentState(), { type: 'run.start', goal: 'x' })
  // A step-level error is recorded but keeps the assistant turn pending.
  s = event(s, { type: 'error', phase: 'execute', error: 'tool blew up' })
  assert.equal(s.error, 'tool blew up')
  assert.equal(s.messages.at(-1)?.pending, true)
  // A run-level error is terminal.
  s = event(s, { type: 'error', phase: 'run', error: 'model unreachable' })
  assert.equal(s.messages.at(-1)?.pending, false)
  assert.match(s.messages.at(-1)!.content, /model unreachable/)
})

test('a run error with a code (no plan, no answer) keeps the code for the host to translate', () => {
  let s = event(createInitialAgentState(), { type: 'run.start', goal: 'x' })
  s = event(s, {
    type: 'error',
    phase: 'run',
    error: '[synthesizer] the model returned no text (finish reason: stop)',
    code: 'no-answer',
  })
  assert.equal(s.errorCode, 'no-answer')
  assert.equal(s.messages.at(-1)?.pending, false)
  assert.equal(s.messages.at(-1)?.error, true)
  // The next run starts clean.
  s = event(s, { type: 'run.start', goal: 'y' })
  assert.equal(s.errorCode, undefined)
  assert.equal(s.error, undefined)
})

test('an empty plan answered directly: the streamed answer is the turn, and no plan is shown', () => {
  let s = event(createInitialAgentState(), { type: 'run.start', goal: 'hello' })
  s = event(s, { type: 'final.text-delta', delta: 'Hi' })
  s = event(s, { type: 'final.text-delta', delta: ' there' })
  assert.equal(s.messages.at(-1)?.content, 'Hi there')
  assert.equal(s.messages.at(-1)?.pending, true)
  s = event(s, { type: 'final', text: 'Hi there!' })
  assert.equal(s.messages.at(-1)?.content, 'Hi there!')
  assert.equal(s.messages.at(-1)?.pending, false)
  assert.equal(s.plan, undefined)
  assert.deepEqual(s.steps, [])
})

test('a second run keeps the transcript but clears the per-run view', () => {
  let s = createInitialAgentState()
  s = event(s, { type: 'run.start', goal: 'first' })
  s = event(s, { type: 'step.start', step, index: 1, total: 1 })
  s = event(s, { type: 'final', text: 'first done' })
  s = event(s, { type: 'run.start', goal: 'second' })
  assert.equal(s.steps.length, 0) // cleared
  assert.equal(s.plan, undefined)
  assert.equal(s.messages.length, 4) // first pair + second pair
  assert.equal(s.goal, 'second')
})

test('the raw event log is capped by maxEvents', () => {
  let s = createInitialAgentState()
  for (let i = 0; i < 10; i++) {
    s = event(s, { type: 'model.load', progress: i / 10, text: `step ${i}` }, 3)
  }
  assert.equal(s.events.length, 3)
  assert.equal((s.events.at(-1) as { text: string }).text, 'step 9')
})

test('reset clears the run and the transcript but preserves status', () => {
  let s = createInitialAgentState()
  s = agentStateReducer(s, { type: 'status', status: 'ready' })
  s = event(s, { type: 'run.start', goal: 'x' })
  s = agentStateReducer(s, { type: 'reset' })
  assert.equal(s.messages.length, 0)
  assert.equal(s.status, 'ready')
})

test('thoughts stream into their step and the answer; usage keeps thinking and cache tokens', () => {
  let s = event(createInitialAgentState(), { type: 'run.start', goal: 'x' })
  s = event(s, { type: 'step.start', step, index: 1, total: 1 })
  s = event(s, { type: 'step.reasoning-delta', step, delta: 'hmm, ' })
  s = event(s, { type: 'step.reasoning-delta', step, delta: 'notes' })
  s = event(s, { type: 'final.reasoning-delta', delta: 'summing up' })
  s = event(s, {
    type: 'usage',
    phase: 'execute',
    usage: {
      inputTokens: 10,
      outputTokens: 6,
      totalTokens: 16,
      reasoningTokens: 4,
      cachedInputTokens: 7,
    },
  })
  assert.equal(s.steps[0].reasoning, 'hmm, notes')
  assert.equal(s.finalReasoning, 'summing up')
  assert.equal(s.usage.reasoningTokens, 4)
  assert.equal(s.usage.cachedInputTokens, 7)
})

test('consent requests are tracked until resolved; policy denials are recorded too', () => {
  let s = event(createInitialAgentState(), { type: 'run.start', goal: 'x' })
  s = event(s, { type: 'step.start', step, index: 1, total: 1 })
  s = event(s, {
    type: 'tool.approval-requested',
    id: 'a1',
    name: 'add_note',
    input: { text: 'hi' },
    readOnly: false,
    step,
  })
  assert.equal(s.approvals.length, 1)
  assert.equal(s.approvals[0].status, 'pending')
  assert.equal(s.approvals[0].stepId, 's1')
  assert.equal(s.approvals[0].rule, undefined)
  // A request an 'ask' rule asked says so (no "Always allow" is offered on it).
  const ruled = event(s, {
    type: 'tool.approval-requested',
    id: 'a2',
    name: 'add_note',
    input: {},
    readOnly: false,
    rule: 'add_*',
  })
  assert.equal(ruled.approvals[1].rule, 'add_*')
  assert.equal(ruled.approvals[1].summary, undefined)
  // Outside what a schedule's run was allowed (a field a newer core sends).
  const beyond = (beyondGrant: unknown) =>
    event(s, {
      type: 'tool.approval-requested',
      id: 'a2',
      name: 'add_note',
      input: {},
      readOnly: false,
      beyondGrant,
    } as never).approvals[1]
  assert.equal(beyond(true).beyondGrant, true)
  for (const other of [false, 'yes', undefined]) assert.equal('beyondGrant' in beyond(other), false)
  // The tool's own words about the call are kept as text, capped.
  const summed = event(s, {
    type: 'tool.approval-requested',
    id: 'a3',
    name: 'edit_file',
    input: { path: 'a.ts' },
    readOnly: false,
    summary: `Edit a.ts: +1 -1 lines${'x'.repeat(5000)}`,
  })
  assert.ok(summed.approvals[1].summary?.startsWith('Edit a.ts: +1 -1 lines'))
  assert.equal(summed.approvals[1].summary?.length, 4000)
  s = event(s, {
    type: 'tool.approval-resolved',
    id: 'a1',
    name: 'add_note',
    approved: true,
    automatic: false,
  })
  assert.equal(s.approvals[0].status, 'approved')
  // A read-only-mode refusal arrives without a request.
  s = event(s, {
    type: 'tool.approval-resolved',
    id: 'a2',
    name: 'delete_all',
    approved: false,
    reason: 'the agent is in read-only mode',
    automatic: true,
  })
  assert.deepEqual(
    s.approvals.map((a) => [a.id, a.status, a.automatic]),
    [
      ['a1', 'approved', false],
      ['a2', 'denied', true],
    ],
  )
  assert.equal(s.approvals[1].stepId, 's1')
})

// ── MCP elicitation: a server's question to the user ──────────────────────

const FORM = {
  type: 'object' as const,
  properties: { name: { type: 'string' as const, title: 'Name' } },
  required: ['name'],
}

test('elicitation: a question is pending until answered, and the view never holds an answer', () => {
  let s = event(createInitialAgentState(), { type: 'run.start', goal: 'x' })
  assert.equal('elicitations' in s, false, 'absent until a server asks')
  s = event(s, { type: 'step.start', step, index: 1, total: 1 })
  s = event(s, {
    type: 'mcp.elicitation-requested',
    id: 'e1',
    server: 'wx',
    tool: 'wx__elicit_form',
    mode: 'form',
    message: 'Who is it?',
    requestedSchema: FORM,
    step,
  })
  assert.deepEqual(s.elicitations, [
    {
      id: 'e1',
      server: 'wx',
      tool: 'wx__elicit_form',
      mode: 'form',
      message: 'Who is it?',
      requestedSchema: FORM,
      stepId: 's1',
      status: 'pending',
    },
  ])
  // The same request twice (a replayed event) is one question.
  s = event(s, {
    type: 'mcp.elicitation-requested',
    id: 'e1',
    server: 'wx',
    tool: 'wx__elicit_form',
    mode: 'form',
    message: 'Who is it?',
  })
  assert.equal(s.elicitations?.length, 1)
  s = event(s, {
    type: 'mcp.elicitation-answered',
    id: 'e1',
    server: 'wx',
    tool: 'wx__elicit_form',
    action: 'accept',
    automatic: false,
    fields: ['name'],
  })
  assert.deepEqual(
    [s.elicitations?.[0].status, s.elicitations?.[0].automatic, s.elicitations?.[0].fields],
    ['accepted', false, ['name']],
  )
  // Per-run view only: the transcript (which a chat history saves) holds none of it.
  assert.equal(JSON.stringify(s.messages).includes('Who is it?'), false)
  s = event(s, { type: 'final', text: 'done' })
  assert.equal(JSON.stringify(s.messages).includes('Who is it?'), false)
  // The next run starts clean.
  s = event(s, { type: 'run.start', goal: 'y' })
  assert.equal('elicitations' in s, false)
})

test('elicitation: URL mode keeps the link; decline and cancel have their own status', () => {
  let s = event(createInitialAgentState(), { type: 'run.start', goal: 'x' })
  for (const [id, action] of [
    ['e1', 'decline'],
    ['e2', 'cancel'],
  ] as const) {
    s = event(s, {
      type: 'mcp.elicitation-requested',
      id,
      server: 'wx',
      tool: 'wx__elicit_url',
      mode: 'url',
      message: 'Open the page',
      url: 'https://example.test/elicit/1',
    })
    s = event(s, {
      type: 'mcp.elicitation-answered',
      id,
      server: 'wx',
      tool: 'wx__elicit_url',
      action,
      automatic: false,
    })
  }
  assert.deepEqual(
    s.elicitations?.map((e) => [e.mode, e.url, e.status]),
    [
      ['url', 'https://example.test/elicit/1', 'declined'],
      ['url', 'https://example.test/elicit/1', 'cancelled'],
    ],
  )
})

test('elicitation: a question refused before it could be shown is recorded, with the reason', () => {
  let s = event(createInitialAgentState(), { type: 'run.start', goal: 'x' })
  s = event(s, { type: 'step.start', step, index: 1, total: 1 })
  s = event(s, {
    type: 'mcp.elicitation-answered',
    id: 'e9',
    server: 'wx',
    tool: 'wx__elicit_form',
    action: 'decline',
    automatic: true,
    reason: 'unsupported-schema',
  })
  assert.deepEqual(s.elicitations, [
    {
      id: 'e9',
      server: 'wx',
      tool: 'wx__elicit_form',
      message: '',
      stepId: 's1',
      status: 'declined',
      automatic: true,
      reason: 'unsupported-schema',
    },
  ])
})

test('elicitation: stopping a run cancels whatever was still waiting for an answer', () => {
  let s = event(createInitialAgentState(), { type: 'run.start', goal: 'x' })
  s = event(s, {
    type: 'mcp.elicitation-requested',
    id: 'e1',
    server: 'wx',
    tool: 't',
    mode: 'form',
    message: 'm',
  })
  s = event(s, { type: 'stopped' })
  assert.deepEqual(
    [s.elicitations?.[0].status, s.elicitations?.[0].automatic, s.elicitations?.[0].reason],
    ['cancelled', true, 'stopped'],
  )
})

test("elicitation: a subagent's question surfaces on the run, tied to the step that delegated", () => {
  let s = event(createInitialAgentState(), { type: 'run.start', goal: 'x' })
  s = event(s, { type: 'step.start', step, index: 1, total: 1 })
  s = event(s, {
    type: 'subagent.start',
    id: 'H',
    name: 'helper',
    task: 'fill it in',
    depth: 1,
    dynamic: true,
    role: 'a form filler',
  })
  const wrap = (inner: AgentEvent): AgentEvent => ({
    type: 'subagent.event',
    id: 'H',
    name: 'helper',
    event: inner,
  })
  s = event(
    s,
    wrap({
      type: 'mcp.elicitation-requested',
      id: 'e1',
      server: 'wx',
      tool: 'wx__elicit_form',
      mode: 'form',
      message: 'Who is it?',
      requestedSchema: FORM,
      // The helper's own step: means nothing to the run.
      step: { id: 'inner-step', description: 'x' },
      subagent: { id: 'H', depth: 1 },
    }),
  )
  assert.deepEqual(s.elicitations?.[0].subagent, {
    id: 'H',
    depth: 1,
    name: 'helper',
    role: 'a form filler',
  })
  assert.equal(s.elicitations?.[0].stepId, 's1')
  assert.equal(s.elicitations?.[0].status, 'pending')
  s = event(
    s,
    wrap({
      type: 'mcp.elicitation-answered',
      id: 'e1',
      server: 'wx',
      tool: 'wx__elicit_form',
      action: 'accept',
      automatic: false,
      fields: ['name'],
    }),
  )
  assert.equal(s.elicitations?.[0].status, 'accepted')
  // A helper that was not allowed to ask: the refusal is recorded, nothing was pending.
  s = event(
    s,
    wrap({
      type: 'mcp.elicitation-answered',
      id: 'e2',
      server: 'wx',
      tool: 'wx__elicit_form',
      action: 'cancel',
      automatic: true,
      reason: 'subagent',
    }),
  )
  assert.deepEqual(
    s.elicitations?.map((e) => [e.id, e.status, e.reason ?? null]),
    [
      ['e1', 'accepted', null],
      ['e2', 'cancelled', 'subagent'],
    ],
  )
})

test("a subagent's step reads index/total, and an older server's 0-based step never reads 0/undefined", () => {
  let s = event(createInitialAgentState(), { type: 'run.start', goal: 'x' })
  s = event(s, { type: 'subagent.start', id: 'sa1', name: 'analyst', task: 'look' })
  const inner = { id: 'c1', description: 'Search' }
  const sub = (e: unknown) =>
    (s = event(s, { type: 'subagent.event', id: 'sa1', name: 'analyst', event: e } as never))
  sub({ type: 'step.start', step: inner, index: 2, total: 3 })
  assert.equal(s.subagents[0].activity, 'step 2/3: Search')
  // The same in parts: a front end words it in the person's language.
  assert.deepEqual(s.subagents[0].doing, { kind: 'step', place: '2/3', text: 'Search' })
  // A Node core before the alignment: 0-based, no total.
  sub({ type: 'step.start', step: inner, index: 0 })
  assert.equal(s.subagents[0].activity, 'step 1: Search')
})

test('stopping a run denies whatever was still waiting for consent', () => {
  let s = event(createInitialAgentState(), { type: 'run.start', goal: 'x' })
  s = event(s, { type: 'tool.approval-requested', id: 'a1', name: 't', input: {}, readOnly: false })
  s = event(s, { type: 'stopped' })
  assert.equal(s.approvals[0].status, 'denied')
})

test('subagents are folded from their own nested events', () => {
  let s = event(createInitialAgentState(), { type: 'run.start', goal: 'x' })
  s = event(s, { type: 'step.start', step, index: 1, total: 1 })
  s = event(s, { type: 'subagent.start', id: 'sa1', name: 'analyst', task: 'look at e4' })
  const inner = { id: 'c1', description: 'Search' }
  s = event(s, {
    type: 'subagent.event',
    id: 'sa1',
    name: 'analyst',
    event: { type: 'step.start', step: inner, index: 1, total: 2 },
  })
  s = event(s, {
    type: 'subagent.event',
    id: 'sa1',
    name: 'analyst',
    event: { type: 'step.tool-call', step: inner, name: 'engine', input: {} },
  })
  assert.equal(s.subagents[0].stepId, 's1')
  assert.equal(s.subagents[0].steps, 1)
  assert.equal(s.subagents[0].toolCalls, 1)
  assert.equal(s.subagents[0].activity, '→ engine')
  assert.deepEqual(s.subagents[0].doing, { kind: 'tool', name: 'engine' })
  s = event(s, {
    type: 'subagent.complete',
    id: 'sa1',
    name: 'analyst',
    text: 'e4 is best',
    usage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 },
  })
  assert.equal(s.subagents[0].status, 'done')
  assert.equal(s.subagents[0].text, 'e4 is best')
  assert.equal('doing' in s.subagents[0], false)
  s = event(s, { type: 'subagent.start', id: 'sa2', name: 'analyst', task: 'd4' })
  s = event(s, { type: 'subagent.error', id: 'sa2', name: 'analyst', error: 'timed out' })
  assert.equal(s.subagents[1].status, 'error')
  assert.equal(s.subagents[1].error, 'timed out')
})

test("seq / attempt (the order of a run's events across resumes) change nothing the reducer folds", () => {
  const inner = { id: 'c1', description: 'Search' }
  const run: AgentEvent[] = [
    { type: 'run.start', goal: 'x', runId: 'r1' },
    { type: 'plan.created', plan: { thought: 't', steps: [step] } },
    { type: 'step.start', step, index: 1, total: 1 },
    { type: 'subagent.start', id: 'sa1', name: 'analyst', task: 'look' },
    {
      type: 'subagent.event',
      id: 'sa1',
      name: 'analyst',
      event: { type: 'step.tool-call', step: inner, name: 'engine', input: {} },
    },
    { type: 'step.tool-call', step, name: 'add_note', input: { text: 'hi' } },
    { type: 'step.tool-result', step, name: 'add_note', output: { id: 1 }, ok: true },
    {
      type: 'usage',
      phase: 'execute',
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    },
    { type: 'final', text: 'Done.' },
  ]
  // As the core sends them: numbered, the envelope in the parent run, the child event in its own.
  const numbered = run.map((e, i): AgentEvent => {
    const n = { ...e, seq: i + 1, attempt: 2 } as AgentEvent
    return n.type === 'subagent.event'
      ? ({ ...n, event: { ...n.event, seq: 7, attempt: 1 } } as AgentEvent)
      : n
  })
  const fold = (events: AgentEvent[]): AgentUiState =>
    events.reduce((s, e) => event(s, e), createInitialAgentState())
  const plain = fold(run)
  const withOrder = fold(numbered)
  // The raw log keeps what arrived; everything folded from it is the same.
  assert.deepEqual({ ...withOrder, events: [] }, { ...plain, events: [] })
  assert.equal(withOrder.events.at(-1)?.seq, run.length)
})

test('skills, discovered tools, compactions and budget stops are recorded per run', () => {
  let s = event(createInitialAgentState(), { type: 'run.start', goal: 'x' })
  s = event(s, { type: 'skill.activated', name: 'tone', by: 'plan' })
  s = event(s, { type: 'skill.activated', name: 'tone', by: 'tool' })
  s = event(s, { type: 'tools.discovered', query: 'q', names: ['a__b', 'a__c'] })
  s = event(s, { type: 'tools.discovered', query: 'q2', names: ['a__c', 'a__d'] })
  s = event(s, { type: 'context.compacted', scope: 'trace', beforeTokens: 900, afterTokens: 200 })
  s = event(s, { type: 'budget.exceeded', kind: 'total', tokens: 1200, cap: 1000 })
  // A skill an MCP server serves (`skills: true`) is named `<server>/<skill>`: the name says whose.
  s = event(s, { type: 'skill.activated', name: 'docs/pdf-processing', by: 'tool', server: 'docs' })
  assert.deepEqual(s.skills, ['tone', 'docs/pdf-processing'])
  assert.deepEqual(s.discoveredTools, ['a__b', 'a__c', 'a__d'])
  assert.deepEqual(s.compactions, [{ scope: 'trace', beforeTokens: 900, afterTokens: 200 }])
  // A compaction that could write no summary says so.
  const shortened = event(s, {
    type: 'context.compacted',
    scope: 'history',
    beforeTokens: 900,
    afterTokens: 200,
    fallback: true,
  })
  assert.equal(shortened.compactions[1].fallback, true)
  assert.deepEqual(s.budget, { kind: 'total', tokens: 1200, cap: 1000 })
  // A new run starts clean.
  s = event(s, { type: 'run.start', goal: 'y' })
  assert.deepEqual(s.skills, [])
  assert.equal(s.budget, undefined)
})

// ── steering a run that is going ─────────────────────────────────────────────

const stepA = { id: 'a', description: 'Fetch it' }
const stepB = { id: 'b', description: 'Report it' }
const startedRun = (): AgentUiState => {
  let s = createInitialAgentState()
  s = event(s, { type: 'run.start', goal: 'go' })
  s = event(s, { type: 'plan.created', plan: { thought: '', steps: [stepA, stepB] } })
  return event(s, { type: 'step.start', step: stepA, index: 1, total: 2 })
}
const completeStep = (s: AgentUiState, st: typeof stepA): AgentUiState =>
  event(s, {
    type: 'step.complete',
    step: st,
    result: { step: st, summary: 'ok', blocked: false, toolCalls: [] },
  })

test('a message sent mid-run waits in the queue until the agent has shown it to the model', () => {
  let s = startedRun()
  s = event(s, { type: 'message.queued', id: 'msg-1', text: 'use the staging database' })
  assert.deepEqual(s.queued, [{ id: 'msg-1', text: 'use the staging database' }])
  assert.deepEqual(s.notes, [], 'not a note yet: the model has not seen it')
  // A repeated announcement is not a second message.
  s = event(s, { type: 'message.queued', id: 'msg-1', text: 'use the staging database' })
  assert.equal(s.queued.length, 1)

  s = event(s, {
    type: 'message.delivered',
    id: 'msg-1',
    text: 'use the staging database',
    at: 'round',
  })
  assert.deepEqual(s.queued, [])
  assert.deepEqual(s.notes, [
    { id: 'msg-1', text: 'use the staging database', at: 'round', stepId: 'a' },
  ])
})

test('a note is anchored where it landed: the running step, the step just ended, or the end', () => {
  let s = startedRun()
  s = event(s, { type: 'message.queued', id: 'm1', text: 'between tool calls' })
  s = event(s, { type: 'message.delivered', id: 'm1', text: 'between tool calls', at: 'round' })
  s = completeStep(s, stepA)
  s = event(s, { type: 'message.queued', id: 'm2', text: 'at the boundary' })
  s = event(s, { type: 'message.delivered', id: 'm2', text: 'at the boundary', at: 'step' })
  s = event(s, { type: 'message.queued', id: 'm3', text: 'before the answer' })
  s = event(s, { type: 'message.delivered', id: 'm3', text: 'before the answer', at: 'final' })
  assert.deepEqual(
    s.notes.map((n) => [n.id, n.at, n.stepId]),
    [
      ['m1', 'round', 'a'],
      ['m2', 'step', 'a'],
      ['m3', 'final', undefined],
    ],
  )
  assert.ok(!('stepId' in s.notes[2]), 'a final note is not tied to any step')
})

test('notes are kept on the assistant turn, so a later run does not take them away', () => {
  let s = startedRun()
  s = event(s, { type: 'message.queued', id: 'm1', text: 'mind the budget' })
  s = event(s, { type: 'message.delivered', id: 'm1', text: 'mind the budget', at: 'round' })
  const assistant = s.messages[s.messages.length - 1]
  assert.deepEqual(
    assistant.notes?.map((n) => n.text),
    ['mind the budget'],
  )

  s = event(s, { type: 'final', text: 'done' })
  s = event(s, { type: 'run.start', goal: 'next' })
  assert.deepEqual(s.notes, [], 'the live view starts clean')
  assert.deepEqual(s.queued, [])
  assert.deepEqual(
    s.messages[1].notes?.map((n) => n.text),
    ['mind the budget'],
    'the old turn keeps it',
  )
  assert.equal(s.messages[3].notes, undefined, 'and the new one has none')
})

test('a replan caused by a message says so, and a revise keeps that', () => {
  let s = startedRun()
  s = event(s, {
    type: 'replan.decision',
    mode: 'revise',
    reason: 'the user changed course',
    byUser: true,
  })
  assert.deepEqual(s.replan, { mode: 'revise', reason: 'the user changed course', byUser: true })
  s = event(s, {
    type: 'plan.revised',
    plan: { thought: '', steps: [stepB] },
    reason: 'the user changed course',
  })
  assert.equal(
    s.replan?.byUser,
    true,
    'plan.revised follows the decision and must not lose the flag',
  )

  // An ordinary failure-driven replan carries no such flag.
  let t = startedRun()
  t = event(t, { type: 'replan.decision', mode: 'continue', reason: 'fits' })
  assert.deepEqual(t.replan, { mode: 'continue', reason: 'fits' })
})

test('a subagent the user stopped is "stopped", not "error"; its profile is shown', () => {
  let s = startedRun()
  s = event(s, {
    type: 'subagent.start',
    id: 'k1',
    name: 'researcher',
    task: 'dig',
    profile: 'deep',
  })
  s = event(s, { type: 'subagent.start', id: 'k2', name: 'researcher', task: 'skim' })
  assert.equal(s.subagents[0].profile, 'deep')
  assert.ok(!('profile' in s.subagents[1]), 'no profile chosen, none shown')

  s = event(s, {
    type: 'subagent.error',
    id: 'k1',
    name: 'researcher',
    error: 'stopped by the user',
    stopped: true,
  })
  s = event(s, { type: 'subagent.error', id: 'k2', name: 'researcher', error: 'boom' })
  assert.deepEqual(
    s.subagents.map((x) => [x.id, x.status, x.activity]),
    [
      ['k1', 'stopped', 'stopped'],
      ['k2', 'error', 'failed'],
    ],
  )
  // Mirrored onto the turn like any other subagent state.
  assert.equal(s.messages[s.messages.length - 1].subagents?.[0].status, 'stopped')
})

test('undelivered: the hook reports what the run never showed the agent; it also empties the queue', () => {
  let s = startedRun()
  s = event(s, { type: 'message.queued', id: 'm1', text: 'too late' })
  assert.equal(s.queued.length, 1)
  s = agentStateReducer(s, { type: 'undelivered', texts: ['too late'] })
  assert.deepEqual(s.undelivered, ['too late'])
  assert.deepEqual(s.queued, [], 'handed over, no longer "waiting"')
  s = agentStateReducer(s, { type: 'undelivered', texts: [] })
  assert.deepEqual(s.undelivered, [])
  // A new run starts without them.
  s = agentStateReducer(s, { type: 'undelivered', texts: ['again'] })
  s = event(s, { type: 'run.start', goal: 'next' })
  assert.deepEqual(s.undelivered, [])
})

test('reset and load clear the steering state too', () => {
  let s = startedRun()
  s = event(s, { type: 'message.queued', id: 'm1', text: 'x' })
  s = agentStateReducer(s, { type: 'undelivered', texts: ['y'] })
  const reset = agentStateReducer(s, { type: 'reset' })
  assert.deepEqual([reset.queued, reset.notes, reset.undelivered], [[], [], []])
  const loaded = agentStateReducer(s, { type: 'load', messages: [] })
  assert.deepEqual([loaded.queued, loaded.notes, loaded.undelivered], [[], [], []])
})

// ── the agent's notebook and the web ─────────────────────────────────────────

const learnedEvent = (
  name: string,
  over: { update?: boolean; sources?: string[] } = {},
): AgentEvent => ({
  type: 'skill.learned',
  name,
  description: `when ${name} applies`,
  update: over.update ?? false,
  chars: 120,
  sources: over.sources ?? [],
})

test('skill.learned adds a lesson to the notebook and to the turn that wrote it', () => {
  let s = startedRun()
  s = event(s, learnedEvent('image-format-jpg', { sources: ['https://docs.example.com/formats'] }))
  assert.deepEqual(s.learned, [
    {
      name: 'image-format-jpg',
      description: 'when image-format-jpg applies',
      revision: 1,
      chars: 120,
      sources: ['https://docs.example.com/formats'],
    },
  ])
  assert.deepEqual(s.learnedNow, ['image-format-jpg'])
  const turn = s.messages.at(-1)
  assert.deepEqual(turn?.learned, ['image-format-jpg'], 'the assistant turn keeps it')
})

test('a rewrite of a lesson bumps its revision instead of adding a second entry', () => {
  let s = startedRun()
  s = event(s, learnedEvent('a'))
  s = event(s, learnedEvent('b'))
  s = event(s, learnedEvent('a', { update: true }))
  s = event(s, learnedEvent('a', { update: true }))
  assert.deepEqual(
    s.learned.map((l) => [l.name, l.revision]),
    [
      ['a', 3],
      ['b', 1],
    ],
  )
  assert.deepEqual(s.learnedNow, ['a', 'b'], 'each name once per run')
})

test('skill.forgotten removes the lesson from the notebook, and only that one', () => {
  let s = startedRun()
  s = event(s, learnedEvent('a'))
  s = event(s, learnedEvent('b'))
  s = event(s, { type: 'skill.forgotten', name: 'a' })
  assert.deepEqual(
    s.learned.map((l) => l.name),
    ['b'],
  )
  assert.equal(event(s, { type: 'skill.forgotten', name: 'nope' }).learned.length, 1)
})

test('the notebook belongs to the agent: it outlives the next run, a reset and a chat switch', () => {
  let s = startedRun()
  s = event(s, learnedEvent('a'))
  // Next run: the per-run list starts empty, the notebook stays.
  s = event(s, { type: 'run.start', goal: 'again' })
  assert.deepEqual(s.learnedNow, [])
  assert.equal(s.learned.length, 1)
  assert.equal(s.messages.at(-1)?.learned, undefined, 'a later turn did not learn it')
  // New conversation / another saved chat: the lessons are the agent's, not the conversation's.
  assert.equal(agentStateReducer(s, { type: 'reset' }).learned.length, 1)
  assert.equal(agentStateReducer(s, { type: 'load', messages: [] }).learned.length, 1)
})

test('notebook: the hook replaces it with what the freshly built agent holds', () => {
  let s = startedRun()
  s = event(s, learnedEvent('old'))
  s = agentStateReducer(s, {
    type: 'notebook',
    lessons: [{ name: 'stored', description: 'd', revision: 4, chars: 9, sources: [] }],
  })
  assert.deepEqual(
    s.learned.map((l) => [l.name, l.revision]),
    [['stored', 4]],
  )
  // ...and a rewrite of a stored lesson continues its count.
  s = event(s, learnedEvent('stored', { update: true }))
  assert.equal(s.learned[0].revision, 5)
})

test("lessonsOf: the agent's own skills only, with where each came from", () => {
  const lessons = lessonsOf([
    { name: 'host', description: 'h', content: 'configured by the host' },
    {
      name: 'mine',
      description: 'm',
      content: 'twelve chars',
      origin: {
        kind: 'learned',
        at: 1,
        revision: 3,
        sources: ['the docs'],
        fetched: ['https://docs.example.com/x'],
      },
    },
  ])
  assert.deepEqual(lessons, [
    {
      name: 'mine',
      description: 'm',
      revision: 3,
      chars: 12,
      sources: ['the docs', 'https://docs.example.com/x'],
    },
  ])
})

test('egress.request: what the model fetched, and what was refused, goes on the turn', () => {
  let s = startedRun()
  s = event(s, {
    type: 'egress.request',
    url: 'https://docs.example.com/guide',
    allowed: true,
    status: 200,
  })
  s = event(s, {
    type: 'egress.request',
    url: 'https://169.254.169.254/latest',
    allowed: false,
    reason: 'denied-address: not a public address',
  })
  assert.deepEqual(s.fetches, [
    { url: 'https://docs.example.com/guide', allowed: true, status: 200 },
    {
      url: 'https://169.254.169.254/latest',
      allowed: false,
      reason: 'denied-address: not a public address',
    },
  ])
  assert.equal(s.messages.at(-1)?.fetches?.length, 2)
  // A new run starts a new list; the old turn keeps its own.
  const next = event(s, { type: 'run.start', goal: 'again' })
  assert.deepEqual(next.fetches, [])
  assert.equal(next.messages.find((m) => m.fetches)?.fetches?.length, 2)
})

// ── model tiers and escalation ────────────────────────────────────────────────

const runOneStep = (withTiers: boolean): AgentUiState => {
  let s = createInitialAgentState()
  s = event(s, { type: 'run.start', goal: 'add a note' })
  s = event(s, {
    type: 'step.start',
    step,
    index: 1,
    total: 1,
    ...(withTiers
      ? { tier: 'light' as const, model: 'small-1', tierReason: 'planned' as const }
      : {}),
  })
  s = event(s, { type: 'step.text-delta', step, delta: 'Adding it.' })
  s = event(s, { type: 'step.tool-call', step, name: 'add_note', input: { text: 'hi' } })
  s = event(s, { type: 'step.tool-result', step, name: 'add_note', output: { id: 1 }, ok: true })
  return event(s, {
    type: 'step.complete',
    step,
    result: {
      step,
      summary: 'added',
      blocked: false,
      toolCalls: [{ name: 'add_note', input: { text: 'hi' }, output: { id: 1 }, ok: true }],
      ...(withTiers ? { tier: 'light' as const, model: 'small-1' } : {}),
    },
  })
}

test('tiers off: the step view and its tool calls have exactly the keys they always had', () => {
  const s = runOneStep(false)
  assert.deepEqual(Object.keys(s.steps[0]).sort(), [
    'blocked',
    'id',
    'index',
    'reasoning',
    'status',
    'step',
    'summary',
    'text',
    'toolCalls',
    'total',
  ])
  assert.deepEqual(Object.keys(s.steps[0].toolCalls[0]).sort(), [
    'input',
    'inputTokens',
    'name',
    'ok',
    'output',
    'outputTokens',
    'status',
  ])
  assert.equal(s.replan, undefined)
  // And the turn's copy is the same object: nothing tier-shaped is added on the way.
  assert.equal(s.messages[1].steps, s.steps)
})

test('step.start with tiers: the step carries its tier, model and why it started there', () => {
  const s = runOneStep(true)
  assert.equal(s.steps[0].tier, 'light')
  assert.equal(s.steps[0].model, 'small-1')
  assert.equal(s.steps[0].tierReason, 'planned')
  assert.equal(s.steps[0].escalations, undefined)
  assert.equal(s.steps[0].toolCalls[0].attempt, undefined)
})

test('an escalated step does not glue the failed attempt’s text to the next attempt’s', () => {
  let s = createInitialAgentState()
  s = event(s, { type: 'run.start', goal: 'file the report' })
  s = event(s, {
    type: 'step.start',
    step,
    index: 1,
    total: 1,
    tier: 'light',
    model: 'small-1',
    tierReason: 'planned',
  })
  s = event(s, { type: 'step.reasoning-delta', step, delta: 'hmm' })
  s = event(s, { type: 'step.text-delta', step, delta: 'I cannot ' })
  s = event(s, { type: 'step.text-delta', step, delta: 'do this.' })
  s = event(s, { type: 'step.tool-call', step, name: 'save', input: { n: 1 } })
  s = event(s, { type: 'step.tool-result', step, name: 'save', output: 'saved', ok: true })

  s = event(s, {
    type: 'step.escalated',
    step,
    from: 'light',
    to: 'strong',
    model: 'big-1',
    reason: 'blocked',
  })
  const mid = s.steps[0]
  assert.equal(mid.text, '', 'the live text starts over')
  assert.equal(mid.reasoning, '')
  assert.equal(mid.status, 'running')
  assert.equal(mid.tier, 'strong', 'the step is on the stronger tier now')
  assert.equal(mid.model, 'big-1')
  assert.equal(mid.tierReason, 'planned', 'why it STARTED where it did is kept')
  assert.deepEqual(mid.escalations, [
    { from: 'light', to: 'strong', reason: 'blocked', model: 'big-1', text: 'I cannot do this.' },
  ])
  // The earlier attempt's call happened: it stays, marked as that attempt's.
  assert.equal(mid.toolCalls.length, 1)
  assert.equal(mid.toolCalls[0].attempt, 1)

  s = event(s, { type: 'step.text-delta', step, delta: 'Filed.' })
  assert.equal(s.steps[0].text, 'Filed.')

  // The stronger model repeats the write (the core answers it from the first attempt) and
  // makes one call of its own.
  const replay =
    '[not run again: this exact call already succeeded in an earlier attempt at this step, and its effect is in place. Its result then:] saved'
  s = event(s, { type: 'step.tool-call', step, name: 'save', input: { n: 1 } })
  s = event(s, { type: 'step.tool-result', step, name: 'save', output: replay, ok: true })
  s = event(s, { type: 'step.tool-call', step, name: 'send', input: {} })
  s = event(s, { type: 'step.tool-result', step, name: 'send', output: 'sent', ok: true })
  assert.deepEqual(
    s.steps[0].toolCalls.map((c) => [c.name, c.attempt, c.replayed]),
    [
      ['save', 1, undefined],
      ['save', undefined, true],
      ['send', undefined, undefined],
    ],
  )

  s = event(s, {
    type: 'step.complete',
    step,
    result: {
      step,
      summary: 'Filed.',
      blocked: false,
      // Every attempt's calls, in order - what the core reports.
      toolCalls: [
        { name: 'save', input: { n: 1 }, output: 'saved', ok: true },
        { name: 'save', input: { n: 1 }, output: replay, ok: true },
        { name: 'send', input: {}, output: 'sent', ok: true },
      ],
      tier: 'strong',
      model: 'big-1',
      escalations: [{ from: 'light', to: 'strong', reason: 'blocked' }],
    },
  })
  const done = s.steps[0]
  assert.equal(done.status, 'done')
  assert.equal(done.text, 'Filed.')
  assert.equal(done.tier, 'strong')
  assert.deepEqual(
    done.toolCalls.map((c) => [c.name, c.attempt, c.replayed]),
    [
      ['save', 1, undefined],
      ['save', undefined, true],
      ['send', undefined, undefined],
    ],
  )
  assert.deepEqual(done.escalations, [
    { from: 'light', to: 'strong', reason: 'blocked', model: 'big-1', text: 'I cannot do this.' },
  ])
  // The turn keeps it after the run.
  assert.equal(s.messages[1].steps?.[0].escalations?.length, 1)
})

test('escalations known only from the result (a resumed or replayed view) are still listed', () => {
  let s = createInitialAgentState()
  s = event(s, { type: 'run.start', goal: 'x' })
  s = event(s, { type: 'step.start', step, index: 1, total: 1, tier: 'light', model: 'small-1' })
  s = event(s, {
    type: 'step.complete',
    step,
    result: {
      step,
      summary: 'ok',
      blocked: false,
      toolCalls: [],
      tier: 'standard',
      model: 'mid-1',
      escalations: [{ from: 'light', to: 'standard', reason: 'error' }],
    },
  })
  assert.equal(s.steps[0].tier, 'standard')
  assert.deepEqual(s.steps[0].escalations, [{ from: 'light', to: 'standard', reason: 'error' }])
})

test('two escalations of one step number their attempts 1 and 2', () => {
  let s = createInitialAgentState()
  s = event(s, { type: 'run.start', goal: 'x' })
  s = event(s, { type: 'step.start', step, index: 1, total: 1, tier: 'light', model: 'a' })
  s = event(s, { type: 'step.tool-call', step, name: 't', input: 1 })
  s = event(s, { type: 'step.tool-result', step, name: 't', output: 'e', ok: false })
  s = event(s, {
    type: 'step.escalated',
    step,
    from: 'light',
    to: 'standard',
    model: 'b',
    reason: 'tool-arguments',
  })
  s = event(s, { type: 'step.tool-call', step, name: 't', input: 2 })
  s = event(s, { type: 'step.tool-result', step, name: 't', output: 'e', ok: false })
  s = event(s, {
    type: 'step.escalated',
    step,
    from: 'standard',
    to: 'strong',
    model: 'c',
    reason: 'empty-result',
  })
  assert.deepEqual(
    s.steps[0].toolCalls.map((c) => c.attempt),
    [1, 2],
  )
  assert.equal(s.steps[0].escalations?.length, 2)
  assert.equal(s.steps[0].escalations?.[0].text, undefined, 'an attempt that wrote nothing')
  assert.equal(s.steps[0].model, 'c')
})

// ── a replanner that failed ───────────────────────────────────────────────────

test('a replanner failure is a warning on the step, not an error of the run', () => {
  let s = runOneStep(false)
  s = event(s, { type: 'error', phase: 'replan', error: 'provider down' })
  assert.equal(s.error, undefined, 'the run did not fail')
  s = event(s, {
    type: 'replan.decision',
    mode: 'continue',
    reason: 'replanner failed',
    failed: true,
  })
  assert.equal(s.error, undefined)
  assert.deepEqual(s.replan, {
    mode: 'continue',
    reason: 'replanner failed',
    failed: true,
    error: 'provider down',
  })
  assert.equal(s.steps[0].replanFailed, 'provider down')
  assert.equal(s.steps[0].blocked, false)
  assert.equal(s.messages[1].steps?.[0].replanFailed, 'provider down')
  assert.equal(s.messages[1].error, undefined)
  assert.equal(s.messages[1].pending, true, 'the run goes on')

  // The next real decision is not marked.
  s = event(s, { type: 'replan.decision', mode: 'continue', reason: 'fine' })
  assert.deepEqual(s.replan, { mode: 'continue', reason: 'fine' })
})

test('other errors are shown as before: a step error stays in `error`, a run error ends the turn', () => {
  let s = runOneStep(false)
  s = event(s, { type: 'error', phase: 'execute', error: 'quota' })
  assert.equal(s.error, 'quota')
  assert.equal(s.messages[1].pending, true)
  s = event(s, { type: 'error', phase: 'run', error: 'boom' })
  assert.equal(s.error, 'boom')
  assert.equal(s.messages[1].error, true)
  assert.equal(s.messages[1].content, 'Error: boom')
  assert.equal(s.messages[1].pending, false)
})

// ── the subagent tree ───────────────────────────────────────────────────────

const at = (state: AgentUiState, e: AgentEvent, ms: number): AgentUiState =>
  agentStateReducer(state, { type: 'event', event: e, at: ms } as AgentAction)

/** `inner` as it reaches the top of the stream from the subagent `ids` (outermost first). */
const wrapped = (ids: string[], inner: AgentEvent): AgentEvent =>
  ids.reduceRight<AgentEvent>(
    (e, id) => ({ type: 'subagent.event', id, name: 'spawn_subagent', event: e }),
    inner,
  )

const shape = (nodes: SubagentNode[]): unknown[] =>
  nodes.map((n) => (n.children.length ? [n.id, shape(n.children)] : n.id))

const u = (input: number, output: number) => ({
  inputTokens: input,
  outputTokens: output,
  totalTokens: input + output,
})

test('the subagent tree: static subagents and helpers are nodes of one tree, nested envelopes land on their own node', () => {
  let s = startedRun()
  // A static subagent and a helper the model started, both by the run (depth 1, parent = the run).
  s = at(
    s,
    {
      type: 'subagent.start',
      id: 'A',
      name: 'analyst',
      task: 'weigh e4',
      parentId: 'run-1',
      depth: 1,
    },
    1000,
  )
  s = at(
    s,
    {
      type: 'subagent.start',
      id: 'H',
      name: 'spawn_subagent',
      task: 'read the docs',
      parentId: 'run-1',
      depth: 1,
      dynamic: true,
      role: 'researcher',
      tools: ['fs_read', 'web_fetch'],
    },
    1100,
  )
  // The helper starts a helper of its own: its start comes up through H, already adopted.
  s = at(
    s,
    wrapped(['H'], {
      type: 'subagent.start',
      id: 'G',
      name: 'spawn_subagent',
      task: 'read chapter 2',
      parentId: 'H',
      depth: 2,
      dynamic: true,
      tools: [],
    }),
    1200,
  )
  assert.deepEqual(
    s.subagents.map((n) => [n.id, n.depth, n.parentId, n.dynamic, n.stepId]),
    [
      ['A', 1, undefined, undefined, 'a'],
      ['H', 1, undefined, true, 'a'],
      ['G', 2, 'H', true, 'a'],
    ],
  )
  assert.ok(!('parentId' in s.subagents[0]), "the run's own subagents have no parent node")
  assert.equal(s.subagents[1].role, 'researcher')
  assert.deepEqual(s.subagents[1].tools, ['fs_read', 'web_fetch'])
  assert.deepEqual(s.subagents[2].tools, [], 'a helper that only reasons')
  assert.deepEqual(shape(subagentTree(s.subagents)), ['A', ['H', ['G']]])

  // Events at depth 2 land on G, not on H.
  const inner = { id: 'c1', description: 'Read' }
  s = at(
    s,
    wrapped(['H', 'G'], {
      type: 'step.start',
      step: inner,
      index: 1,
      total: 1,
      tier: 'light',
      model: 'small-1',
    }),
    1300,
  )
  s = at(
    s,
    wrapped(['H', 'G'], { type: 'step.tool-call', step: inner, name: 'fs_read', input: {} }),
    1310,
  )
  s = at(s, wrapped(['H', 'G'], { type: 'usage', phase: 'execute', usage: u(30, 10) }), 1320)
  // G's spend is charged to H as it happens (a `usage` event of H's own run).
  s = at(s, wrapped(['H'], { type: 'usage', phase: 'subagent', usage: u(30, 10) }), 1321)
  s = at(s, wrapped(['H'], { type: 'usage', phase: 'plan', usage: u(5, 5) }), 1322)
  const [, h, g] = s.subagents
  assert.equal(g.toolCalls, 1)
  assert.equal(g.steps, 1)
  assert.equal(g.model, 'small-1')
  assert.equal(g.tier, 'light')
  assert.equal(g.usage.totalTokens, 40)
  assert.equal(h.toolCalls, 0, "a nested helper's calls are not its parent's")
  assert.equal(h.steps, 0)
  assert.equal(h.model, undefined)
  assert.equal(h.usage.totalTokens, 50, 'rolled up live: its own 10 and its helper 40')

  // Status transitions, time and the rolled-up usage each end reports.
  s = at(
    s,
    wrapped(['H'], {
      type: 'subagent.complete',
      id: 'G',
      name: 'spawn_subagent',
      text: 'chapter 2 says X',
      usage: u(31, 11),
    }),
    2200,
  )
  assert.equal(s.subagents[2].status, 'done')
  assert.equal(s.subagents[2].durationMs, 1000)
  assert.equal(s.subagents[2].usage.totalTokens, 42, "the end's total replaces the live count")
  assert.equal(s.subagents[1].status, 'running', 'its parent goes on')
  s = at(
    s,
    {
      type: 'subagent.error',
      id: 'H',
      name: 'spawn_subagent',
      error: 'stopped by the user',
      stopped: true,
      usage: u(60, 20),
    },
    3100,
  )
  assert.equal(s.subagents[1].status, 'stopped')
  assert.equal(s.subagents[1].durationMs, 2000)
  assert.equal(s.subagents[1].usage.totalTokens, 80, 'a helper says what it had spent')
  s = at(s, { type: 'subagent.error', id: 'A', name: 'analyst', error: 'boom' }, 3200)
  assert.equal(s.subagents[0].status, 'error')
  assert.equal(s.subagents[0].usage.totalTokens, 0, 'a static subagent that failed reports none')
  // The whole tree is on the turn.
  assert.deepEqual(shape(subagentTree(s.messages[1].subagents ?? [])), ['A', ['H', ['G']]])
})

test('the subagent tree: events for an id that was never started, a start that comes late, an unknown parent', () => {
  let s = startedRun()
  // G's event arrives before anything said G (or H) exists.
  const inner = { id: 'c1', description: 'Read' }
  s = event(
    s,
    wrapped(['H', 'G'], { type: 'step.tool-call', step: inner, name: 'fs_read', input: {} }),
  )
  assert.deepEqual(
    s.subagents.map((n) => [n.id, n.depth, n.parentId, n.task, n.toolCalls, n.status]),
    [
      ['H', 1, undefined, '', 0, 'running'],
      ['G', 2, 'H', '', 1, 'running'],
    ],
  )
  // The starts arrive late: they fill the nodes in, nothing is duplicated or reset.
  s = event(
    s,
    wrapped(['H'], {
      type: 'subagent.start',
      id: 'G',
      name: 'spawn_subagent',
      task: 'read',
      parentId: 'H',
      depth: 2,
      dynamic: true,
    }),
  )
  s = event(s, { type: 'subagent.start', id: 'H', name: 'spawn_subagent', task: 'dig', depth: 1 })
  assert.equal(s.subagents.length, 2)
  assert.deepEqual(
    s.subagents.map((n) => [n.id, n.task, n.toolCalls]),
    [
      ['H', 'dig', 0],
      ['G', 'read', 1],
    ],
  )
  // An end for an id nobody announced still gives a node with that end.
  s = event(s, { type: 'subagent.error', id: 'Z', name: 'analyst', error: 'lost' })
  assert.deepEqual(
    s.subagents.slice(2).map((n) => [n.id, n.status, n.depth]),
    [['Z', 'error', 1]],
  )
  // A bare start that names a parent which is not there: kept, and drawn at the top.
  s = event(s, {
    type: 'subagent.start',
    id: 'O',
    name: 'spawn_subagent',
    task: 'orphan',
    parentId: 'ghost',
    depth: 2,
  })
  assert.equal(s.subagents[3].parentId, 'ghost')
  assert.equal(s.subagents[3].depth, 2)
  assert.deepEqual(shape(subagentTree(s.subagents)), [['H', ['G']], 'Z', 'O'])
  // A parent chain that loops is not a tree: nothing disappears.
  const loop = subagentTree([
    { ...s.subagents[0], id: 'x', parentId: 'y' },
    { ...s.subagents[0], id: 'y', parentId: 'x' },
  ])
  assert.deepEqual(shape(loop), ['x', 'y'])
})

test("a helper's consent request reaches the user, and says which helper asks", () => {
  let s = startedRun()
  s = event(s, {
    type: 'subagent.start',
    id: 'H',
    name: 'spawn_subagent',
    task: 'tidy the board',
    depth: 1,
    dynamic: true,
    role: 'tidier',
  })
  const inner = { id: 'c1', description: 'Remove' }
  s = event(
    s,
    wrapped(['H'], {
      type: 'tool.approval-requested',
      id: 'ap1',
      name: 'remove_note',
      input: { id: 3 },
      readOnly: false,
      step: inner,
      subagent: { id: 'H', depth: 1 },
    }),
  )
  assert.deepEqual(s.approvals, [
    {
      id: 'ap1',
      name: 'remove_note',
      input: { id: 3 },
      readOnly: false,
      stepId: 'a',
      subagent: { id: 'H', depth: 1, name: 'spawn_subagent', role: 'tidier' },
      status: 'pending',
    },
  ])
  s = event(
    s,
    wrapped(['H'], {
      type: 'tool.approval-resolved',
      id: 'ap1',
      name: 'remove_note',
      approved: true,
      automatic: false,
    }),
  )
  assert.equal(s.approvals[0].status, 'approved')
  assert.equal(s.messages[1].approvals?.[0].subagent?.id, 'H')

  // A subagent with a consent gate of its own (no `subagent` on the event) is its host's.
  s = event(
    s,
    wrapped(['H'], {
      type: 'tool.approval-requested',
      id: 'ap2',
      name: 'remove_note',
      input: {},
      readOnly: false,
    }),
  )
  assert.equal(s.approvals.length, 1)
  // The run's own request is what it always was: no `subagent` key at all.
  s = event(s, {
    type: 'tool.approval-requested',
    id: 'ap3',
    name: 'add_note',
    input: {},
    readOnly: false,
    step: stepA,
  })
  assert.ok(!('subagent' in s.approvals[1]))
})

// ── media, the decision model, usage ────────────────────────────────────────

test('a picture made with reference pictures keeps which they were and whether they were used - paths, never bytes', () => {
  let s = startedRun()
  s = event(s, {
    type: 'media.generated',
    kind: 'image',
    path: '/media/image-1.png',
    mediaType: 'image/png',
    bytes: 2048,
    model: 'img-1',
    references: { used: true, count: 1, paths: ['/attachments/me.jpg'] },
    step: stepA,
  })
  s = event(s, {
    type: 'media.generated',
    kind: 'image',
    path: '/media/image-2.png',
    mediaType: 'image/png',
    bytes: 2048,
    model: 'img-1',
    references: { used: false, count: 2, paths: ['/attachments/me.jpg', '/a.png'] },
  })
  assert.deepEqual(s.media?.[0].references, {
    used: true,
    count: 1,
    paths: ['/attachments/me.jpg'],
  })
  assert.deepEqual(s.steps[0].media?.[0].references, s.media?.[0].references)
  assert.deepEqual(s.media?.[1].references, {
    used: false,
    count: 2,
    paths: ['/attachments/me.jpg', '/a.png'],
  })
  // A picture made from text alone has none.
  s = event(s, {
    type: 'media.generated',
    kind: 'image',
    path: '/media/image-3.png',
    mediaType: 'image/png',
    bytes: 1,
    model: 'img-1',
  })
  assert.ok(!('references' in s.media![2]))
})

test('generated media is kept on the turn, and on the step that made it', () => {
  let s = startedRun()
  s = event(s, {
    type: 'media.generated',
    kind: 'image',
    path: '/media/poster.png',
    mediaType: 'image/png',
    bytes: 2048,
    model: 'img-1',
    step: stepA,
  })
  s = event(s, {
    type: 'media.generated',
    kind: 'speech',
    path: '/media/hello.mp3',
    mediaType: 'audio/mpeg',
    bytes: 512,
    model: 'tts-1',
  })
  const image = {
    kind: 'image',
    path: '/media/poster.png',
    mediaType: 'image/png',
    bytes: 2048,
    model: 'img-1',
    stepId: 'a',
  }
  const speech = {
    kind: 'speech',
    path: '/media/hello.mp3',
    mediaType: 'audio/mpeg',
    bytes: 512,
    model: 'tts-1',
  }
  assert.deepEqual(s.media, [image, speech])
  assert.deepEqual(s.steps[0].media, [image], 'only the one whose event named the step')
  assert.deepEqual(s.messages[1].media, [image, speech])
  assert.deepEqual(s.messages[1].steps?.[0].media, [image])

  s = event(s, {
    type: 'media.transcribed',
    source: 'attachment',
    name: 'memo.mp3',
    text: 'Buy milk.',
    language: 'en',
    durationInSeconds: 3,
    model: 'stt-1',
  })
  const transcript = {
    source: 'attachment',
    name: 'memo.mp3',
    text: 'Buy milk.',
    language: 'en',
    durationInSeconds: 3,
    model: 'stt-1',
  }
  assert.deepEqual(s.transcripts, [transcript])
  assert.deepEqual(s.messages[1].transcripts, [transcript])

  // What a subagent generated is in the same workspace: it shows in the turn, tied to no step.
  s = event(s, { type: 'subagent.start', id: 'H', name: 'spawn_subagent', task: 't', depth: 1 })
  s = event(
    s,
    wrapped(['H'], {
      type: 'media.generated',
      kind: 'image',
      path: '/media/chart.webp',
      mediaType: 'image/webp',
      bytes: 9,
      model: 'img-1',
      step: { id: 'a', description: "the helper's own step a" },
    }),
  )
  assert.equal(s.media?.length, 3)
  assert.ok(!('stepId' in s.media![2]))
  assert.equal(s.steps[0].media?.length, 1)

  // The next run starts clean; the finished turn keeps its own.
  s = event(s, { type: 'final', text: 'done' })
  s = event(s, { type: 'run.start', goal: 'again' })
  assert.ok(!('media' in s) && !('transcripts' in s))
  assert.equal(s.messages[1].media?.length, 3)
  assert.ok(!('media' in s.messages[3]))
})

test('usage: media calls and decision calls are carried, and absent until there is one', () => {
  let s = event(createInitialAgentState(), { type: 'run.start', goal: 'x' })
  s = event(s, { type: 'usage', phase: 'plan', usage: u(10, 5) })
  assert.deepEqual(Object.keys(s.usage).sort(), [
    'cacheWriteTokens',
    'cachedInputTokens',
    'inputTokens',
    'outputTokens',
    'reasoningTokens',
    'totalTokens',
  ])
  s = event(s, {
    type: 'usage',
    phase: 'media',
    usage: { ...u(0, 0), mediaCalls: 1, imagesGenerated: 1 },
  })
  s = event(s, {
    type: 'usage',
    phase: 'media',
    usage: { ...u(0, 0), mediaCalls: 2, speechCharacters: 40, transcriptionSeconds: 2.5 },
  })
  s = event(s, { type: 'usage', phase: 'decision', usage: { ...u(7, 1), decisionCalls: 1 } })
  s = event(s, { type: 'usage', phase: 'decision', usage: { ...u(7, 1), decisionCalls: 1 } })
  const expected = {
    inputTokens: 24,
    outputTokens: 7,
    totalTokens: 31,
    reasoningTokens: 0,
    cachedInputTokens: 0,
    cacheWriteTokens: 0,
    mediaCalls: 3,
    imagesGenerated: 1,
    speechCharacters: 40,
    transcriptionSeconds: 2.5,
    decisionCalls: 2,
  }
  assert.deepEqual(s.usage, expected)
  assert.deepEqual(s.totalUsage, expected)
  assert.deepEqual(s.messages[1].usage, expected)
  // The conversation total keeps them across runs.
  s = event(s, { type: 'final', text: 'ok' })
  s = event(s, { type: 'run.start', goal: 'y' })
  s = event(s, { type: 'usage', phase: 'decision', usage: { ...u(1, 1), decisionCalls: 1 } })
  assert.equal(s.usage.decisionCalls, 1)
  assert.equal(s.usage.mediaCalls, undefined)
  assert.equal(s.totalUsage.decisionCalls, 3)
  assert.equal(s.totalUsage.mediaCalls, 3)
  // A subagent's node counts them too.
  s = event(s, { type: 'subagent.start', id: 'H', name: 'spawn_subagent', task: 't', depth: 1 })
  s = event(
    s,
    wrapped(['H'], { type: 'usage', phase: 'media', usage: { ...u(0, 0), mediaCalls: 1 } }),
  )
  assert.equal(s.subagents[0].usage.mediaCalls, 1)
})

test('a decision is recorded on the step it follows; one before any step is kept on the run', () => {
  let s = event(createInitialAgentState(), { type: 'run.start', goal: 'x' })
  s = event(s, {
    type: 'decision',
    point: 'route',
    accepted: true,
    choice: 'billing',
    confidence: 0.97,
    threshold: 0.8,
    durationMs: 40,
  })
  assert.deepEqual(s.decisions, [
    {
      point: 'route',
      accepted: true,
      choice: 'billing',
      confidence: 0.97,
      threshold: 0.8,
      durationMs: 40,
    },
  ])
  s = event(s, { type: 'step.start', step: stepA, index: 1, total: 2 })
  s = completeStep(s, stepA)
  s = event(s, {
    type: 'decision',
    point: 'replan',
    accepted: true,
    choice: 'continue',
    confidence: 0.934,
    threshold: 0.8,
    durationMs: 120,
    model: 'decision-1',
  })
  s = event(s, {
    type: 'replan.decision',
    mode: 'continue',
    reason: 'decision model',
    confidence: 0.934,
  })
  assert.deepEqual(s.replan, { mode: 'continue', reason: 'decision model', confidence: 0.934 })
  s = event(s, { type: 'step.start', step: stepB, index: 2, total: 2 })
  s = completeStep(s, stepB)
  s = event(s, {
    type: 'decision',
    point: 'replan',
    accepted: false,
    choice: 'finish',
    confidence: 0.41,
    threshold: 0.8,
    reason: 'low-confidence',
    durationMs: 90,
  })
  assert.equal(s.decisions?.length, 1, 'the later ones are on their steps')
  assert.deepEqual(s.steps[0].decisions, [
    {
      point: 'replan',
      accepted: true,
      choice: 'continue',
      confidence: 0.934,
      threshold: 0.8,
      durationMs: 120,
      model: 'decision-1',
    },
  ])
  assert.deepEqual(s.steps[1].decisions, [
    {
      point: 'replan',
      accepted: false,
      choice: 'finish',
      confidence: 0.41,
      threshold: 0.8,
      reason: 'low-confidence',
      durationMs: 90,
    },
  ])
  assert.equal(s.messages[1].steps?.[1].decisions?.[0].reason, 'low-confidence')
  // The one asked before any step (the triage) stays on the answer, after the run and the next.
  assert.equal(s.messages[1].decisions?.[0]?.choice, 'billing')
  s = event(s, { type: 'run.start', goal: 'y' })
  assert.equal(s.decisions, undefined, 'a new run starts without them')
  assert.equal(s.messages[1].decisions?.[0]?.choice, 'billing')
  assert.equal(s.messages[3].decisions, undefined)
  // An ordinary replan decision is what it was.
  s = event(s, { type: 'replan.decision', mode: 'finish', reason: 'done' })
  assert.deepEqual(s.replan, { mode: 'finish', reason: 'done' })
})

test('without subagents, media or a decision model the state is exactly what it was', () => {
  // The keys of the view before any of the three existed.
  const STATE_KEYS = [
    'approvals',
    'budget',
    'compactions',
    'discoveredTools',
    'error',
    'events',
    'fetches',
    'finalReasoning',
    'finalText',
    'goal',
    'learned',
    'learnedNow',
    'messages',
    'modelLoad',
    'notes',
    'plan',
    'planThought',
    'queued',
    'replan',
    'runMessageId',
    'runStartedAt',
    'seq',
    'skills',
    'status',
    'steps',
    'stopped',
    'subagents',
    'totalUsage',
    'undelivered',
    'usage',
  ]
  assert.deepEqual(Object.keys(createInitialAgentState()).sort(), STATE_KEYS)
  let s = runOneStep(false)
  s = event(s, { type: 'usage', phase: 'execute', usage: u(10, 5) })
  s = event(s, { type: 'replan.decision', mode: 'continue', reason: 'ok' })
  s = event(s, { type: 'final', text: 'Added.' })
  assert.deepEqual(Object.keys(s).sort(), STATE_KEYS)
  assert.deepEqual(s.subagents, [])
  assert.deepEqual(Object.keys(s.replan ?? {}).sort(), ['mode', 'reason'])
  assert.deepEqual(Object.keys(s.steps[0]).sort(), [
    'blocked',
    'id',
    'index',
    'reasoning',
    'status',
    'step',
    'summary',
    'text',
    'toolCalls',
    'total',
  ])
  assert.deepEqual(Object.keys(s.messages[1]).sort(), [
    'content',
    'id',
    'pending',
    'role',
    'skills',
    'steps',
    'subagents',
    'usage',
  ])
  assert.deepEqual(s.messages[1].subagents, [])
  assert.deepEqual(Object.keys(s.usage).length, 6)
})

test('a static subagent keeps the fields it had, and gains only its place in the tree', () => {
  let s = startedRun()
  s = event(s, { type: 'subagent.start', id: 'k1', name: 'analyst', task: 'weigh e4' })
  assert.deepEqual(s.subagents[0], {
    id: 'k1',
    name: 'analyst',
    task: 'weigh e4',
    depth: 1,
    status: 'running',
    stepId: 'a',
    activity: 'starting',
    doing: { kind: 'starting' },
    steps: 0,
    toolCalls: 0,
    text: '',
    usage: {
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      reasoningTokens: 0,
      cachedInputTokens: 0,
      cacheWriteTokens: 0,
    },
  })
})

// ── a replayed write, a web search ──────────────────────────────────────────

test("a replayed write is recognised by the core's own note, not by a copy of its wording", () => {
  let s = event(createInitialAgentState(), { type: 'run.start', goal: 'x' })
  s = event(s, { type: 'step.start', step, index: 1, total: 1 })
  s = event(s, { type: 'step.tool-call', step, name: 'add_note', input: { text: 'hi' } })
  s = event(s, {
    type: 'step.tool-result',
    step,
    name: 'add_note',
    output: `${REPLAY_NOTE} {"id":1}`,
    ok: true,
  })
  assert.equal(s.steps[0].toolCalls[0].replayed, true)
  s = event(s, { type: 'step.tool-call', step, name: 'add_note', input: { text: 'yo' } })
  s = event(s, {
    type: 'step.tool-result',
    step,
    name: 'add_note',
    output: `it said: ${REPLAY_NOTE}`,
    ok: true,
  })
  assert.equal(s.steps[0].toolCalls[1].replayed, undefined)
})

test("webSearchOf reads the search tool's result and nothing else; a link is always http(s)", () => {
  const out = {
    query: 'vitest  browser mode',
    results: [
      { title: 'Browser Mode', url: 'https://vitest.dev/guide/browser/', snippet: 'Run tests…' },
      { title: '<b>x</b>', url: 'javascript:alert(1)', snippet: 'evil' },
      { title: '', url: 'http://example.com/a?b=1', snippet: '', date: '2026-10-01' },
      { title: 'no url', snippet: 'x' },
      'junk',
    ],
    filtered: 2,
    truncated: true,
    untrusted: true,
  }
  const view = webSearchOf(out)
  assert.deepEqual(view, {
    query: 'vitest browser mode',
    results: [
      {
        title: 'Browser Mode',
        url: 'https://vitest.dev/guide/browser/',
        host: 'vitest.dev',
        snippet: 'Run tests…',
      },
      {
        title: 'example.com',
        url: 'http://example.com/a?b=1',
        host: 'example.com',
        snippet: '',
        date: '2026-10-01',
      },
    ],
    filtered: 2,
    truncated: true,
  })
  assert.deepEqual(webSearchOf(JSON.stringify(out)), view, 'a result that came back as text')
  for (const other of [undefined, 'web_search failed: HTTP 401', { results: [] }, [1], 42])
    assert.equal(webSearchOf(other), undefined)
})

test('the executor’s "[BLOCKER]" signal never shows in a step’s text, even split across deltas', () => {
  const step = { id: 's1', description: 'Make the picture' }
  let s = event(createInitialAgentState(), { type: 'run.start', goal: 'x' })
  s = event(s, { type: 'plan.created', plan: { thought: '', steps: [step] } })
  s = event(s, { type: 'step.start', step, index: 1, total: 1 })
  s = event(s, { type: 'step.text-delta', step, delta: 'The service refused. [BLO' })
  s = event(s, { type: 'step.text-delta', step, delta: 'CKER] I did not try again. [BLOCKER]' })
  assert.equal(s.steps[0].text, 'The service refused.  I did not try again. ')
})

test('a run without a planner: the direct plan is kept, its note is not shown as a thought', () => {
  const direct = { id: 'direct', description: 'What is in the base?', direct: true as const }
  let s = createInitialAgentState()
  s = event(s, { type: 'run.start', goal: 'What is in the base?' })
  s = event(s, {
    type: 'plan.created',
    plan: { thought: 'Planning is off: one step carries out the request.', steps: [direct] },
  })
  assert.equal(s.planThought, '', 'the runner`s note is not a model`s thought')
  assert.deepEqual(s.plan?.steps, [direct])
  s = event(s, { type: 'step.start', step: direct, index: 1, total: 1 })
  assert.equal(s.steps[0].step.description, 'What is in the base?')
  // A planner's thought is shown as ever.
  let planned = createInitialAgentState()
  planned = event(planned, {
    type: 'plan.created',
    plan: { thought: 'I will look', steps: [step] },
  })
  assert.equal(planned.planThought, 'I will look')
})

test('an answer made of a step`s own words is not shown twice: the step keeps its row, not its text', () => {
  const run = (final: string) => {
    let s = createInitialAgentState()
    s = agentStateReducer(s, { type: 'submitted', goal: 'move' })
    s = event(s, { type: 'run.start', goal: 'move' })
    s = event(s, { type: 'plan.created', plan: { thought: '', steps: [step] } })
    s = event(s, { type: 'step.start', step, index: 1, total: 1 })
    s = event(s, { type: 'step.text-delta', step, delta: ' Played e5. ' })
    return event(s, { type: 'final', text: final })
  }
  // No synthesizer: the answer is the step's words.
  const own = run('Played e5.')
  assert.equal(own.steps[0].text, '')
  assert.equal(own.messages.at(-1)?.content, 'Played e5.')
  assert.equal(own.messages.at(-1)?.steps?.[0].text, '', 'the saved turn too')
  // A synthesizer's own answer: the step's words stay where they were.
  const written = run('Black answered with the king`s pawn.')
  assert.equal(written.steps[0].text, ' Played e5. ')
})

test('a direct step`s words are shown as the answer while they arrive, not in its row', () => {
  const direct = { id: 'direct', description: 'What is in the base?', direct: true as const }
  const start = () => {
    let s = createInitialAgentState()
    s = agentStateReducer(s, { type: 'submitted', goal: 'What is in the base?' })
    s = event(s, { type: 'run.start', goal: 'What is in the base?' })
    s = event(s, { type: 'plan.created', plan: { thought: '', steps: [direct] } })
    s = event(s, { type: 'step.start', step: direct, index: 1, total: 1 })
    s = event(s, { type: 'step.text-delta', step: direct, delta: 'Three ' })
    return event(s, { type: 'step.text-delta', step: direct, delta: 'notes.' })
  }
  const live = start()
  assert.equal(live.messages.at(-1)?.content, 'Three notes.')
  assert.equal(live.messages.at(-1)?.pending, true)
  assert.equal(live.steps[0].asAnswer, true)
  // No answering call: the words are the answer, once.
  const own = event(live, { type: 'final', text: 'Three notes.' })
  assert.equal(own.messages.at(-1)?.content, 'Three notes.')
  assert.equal(own.steps[0].text, '')
  assert.equal(own.steps[0].asAnswer, undefined)
  // An answering call writes its own: the step has its words back in its row.
  const written = event(live, { type: 'final.text-delta', delta: 'The base holds' })
  assert.equal(written.messages.at(-1)?.content, 'The base holds')
  assert.equal(written.steps[0].text, 'Three notes.')
  assert.equal(written.steps[0].asAnswer, undefined)
  // A planned step's words never stand in for the answer.
  let planned = createInitialAgentState()
  planned = agentStateReducer(planned, { type: 'submitted', goal: 'go' })
  planned = event(planned, { type: 'run.start', goal: 'go' })
  planned = event(planned, { type: 'step.start', step, index: 1, total: 1 })
  planned = event(planned, { type: 'step.text-delta', step, delta: 'Did it.' })
  assert.equal(planned.messages.at(-1)?.content, '')
  assert.equal(planned.steps[0].asAnswer, undefined)
})

test('guard: run.start takes over the turn shown at submit - the same message ids, place and seq (never a copy that replaces it)', () => {
  let s = createInitialAgentState()
  s = event(s, { type: 'run.start', goal: 'earlier' })
  s = event(s, { type: 'final', text: 'Done.' })
  s = agentStateReducer(s, { type: 'submitted', goal: 'привет' })
  const shown = s.messages.slice(-2).map((m) => m.id)
  const seq = s.seq
  s = agentStateReducer(s, {
    type: 'event',
    event: { type: 'run.start', goal: 'привет' },
    at: 1700000000000,
  })
  assert.deepEqual(
    s.messages.slice(-2).map((m) => m.id),
    shown,
  )
  assert.equal(s.messages.length, 4)
  assert.equal(s.seq, seq, 'no new ids were made')
  assert.equal(s.runMessageId, shown[1])
  assert.equal(s.submitted, undefined)
  const [user, answer] = s.messages.slice(-2)
  assert.equal(user!.content, 'привет')
  assert.equal(user!.startedAt, 1700000000000)
  assert.equal(answer!.pending, true)
  // The run's answer goes into the message drawn at the send.
  s = event(s, { type: 'final', text: 'Привет!' })
  assert.equal(s.messages.at(-1)?.id, shown[1])
  assert.equal(s.messages.at(-1)?.content, 'Привет!')
  // The label shown at the send is replaced by the run's goal in the same message; attachments
  // given at the send stay when the start names none.
  let a = agentStateReducer(createInitialAgentState(), {
    type: 'submitted',
    goal: 'look',
    attachments: [{ name: 'a.png', mediaType: 'image/png', size: 1 }],
  })
  a = event(a, { type: 'run.start', goal: 'look at this' })
  assert.deepEqual(
    a.messages.map((m) => m.id),
    ['msg-0', 'msg-1'],
  )
  assert.equal(a.messages[0]!.content, 'look at this')
  assert.equal(a.messages[0]!.attachments?.[0]?.name, 'a.png')
  // Without a turn shown at submit (a run started elsewhere): new messages, as before.
  let b = event(createInitialAgentState(), { type: 'run.start', goal: 'x' })
  assert.deepEqual(
    b.messages.map((m) => m.id),
    ['msg-0', 'msg-1'],
  )
  b = event(b, { type: 'stopped' })
  b = event(b, { type: 'run.start', goal: 'y' })
  assert.deepEqual(
    b.messages.map((m) => m.id),
    ['msg-0', 'msg-1', 'msg-2', 'msg-3'],
  )
})

test('a site question (`egress.ask`) keeps its host and address for the card, whole or not at all', () => {
  const site = { host: 'example.com', url: 'https://example.com/pricing?q=1' }
  const asked = (id: string, extra: object): AgentEvent =>
    ({
      type: 'tool.approval-requested',
      id,
      name: 'web_fetch',
      input: { url: 'HTTPS://Example.com/pricing?q=1' },
      readOnly: true,
      ...extra,
    }) as AgentEvent
  let s = event(createInitialAgentState(), { type: 'run.start', goal: 'x' })
  s = event(s, asked('a1', { site }))
  assert.deepEqual(s.approvals[0].site, site)
  // A helper's question carries it too.
  const helper = event(s, {
    type: 'subagent.event',
    id: 'h1',
    name: 'helper',
    event: asked('a2', { site, subagent: { id: 'h1', depth: 1 } }),
  } as AgentEvent)
  assert.deepEqual(helper.approvals[1].site, site)
  // Half of one is none: the card falls back to the ordinary one.
  for (const half of [{ host: 'example.com' }, { url: site.url }, null, 'example.com']) {
    const other = event(s, asked('a3', { site: half }))
    assert.equal(other.approvals[1].site, undefined, JSON.stringify(half))
  }
  // It stays once answered.
  s = event(s, {
    type: 'tool.approval-resolved',
    id: 'a1',
    name: 'web_fetch',
    approved: true,
    automatic: false,
  })
  assert.deepEqual(s.approvals[0].site, site)
})

test('a write question (`egress.siteHeaders`) keeps what the card needs, whole or not at all', () => {
  const siteWrite = {
    method: 'POST',
    url: 'https://api.example.com/v1/issues',
    host: 'api.example.com',
    body: '{"title":"x"}',
    contentType: 'application/json',
    headers: ['Authorization'],
  }
  const asked = (id: string, extra: object): AgentEvent =>
    ({
      type: 'tool.approval-requested',
      id,
      name: 'web_fetch',
      input: { url: siteWrite.url, method: 'POST', body: siteWrite.body },
      readOnly: false,
      ...extra,
    }) as AgentEvent
  let s = event(createInitialAgentState(), { type: 'run.start', goal: 'x' })
  s = event(s, asked('a1', { siteWrite }))
  assert.deepEqual(s.approvals[0].siteWrite, siteWrite)
  // A helper's question carries it too; a DELETE has no body.
  const { body: _body, contentType: _type, ...bare } = siteWrite
  const helper = event(s, {
    type: 'subagent.event',
    id: 'h1',
    name: 'helper',
    event: asked('a2', { siteWrite: bare, subagent: { id: 'h1', depth: 1 } }),
  } as AgentEvent)
  assert.deepEqual(helper.approvals[1].siteWrite, bare)
  // Half of one is none: the card falls back to the ordinary one.
  for (const half of [
    { ...siteWrite, host: undefined },
    { ...siteWrite, url: 1 },
    { ...siteWrite, method: undefined },
    { ...siteWrite, headers: 'Authorization' },
    { ...siteWrite, headers: [1] },
    { ...siteWrite, body: {} },
    { ...siteWrite, contentType: 1 },
    null,
    'POST',
  ]) {
    const other = event(s, asked('a3', { siteWrite: half }))
    assert.equal(other.approvals[1].siteWrite, undefined, JSON.stringify(half))
  }
  // It stays once answered.
  s = event(s, {
    type: 'tool.approval-resolved',
    id: 'a1',
    name: 'web_fetch',
    approved: true,
    automatic: false,
  })
  assert.deepEqual(s.approvals[0].siteWrite, siteWrite)
})
