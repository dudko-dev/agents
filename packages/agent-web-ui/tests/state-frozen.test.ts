import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  agentStateReducer,
  createInitialAgentState,
  type AgentAction,
  type AgentUiState,
} from '../dist/index.js'

// A message that is the very object it was holds what it held: a change of a message is a new
// object. A store that writes a chat by what changed rests on it (the app's `PortChatHistory`,
// `apps/app/src/storage/chats.ts`), so the reducer is driven here with every action and event it
// takes, in orders no run makes, its state frozen to the bottom before each: a write into anything
// a state holds throws.

const freeze = (value: unknown): void => {
  if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value)) return
  if (Object.isFrozen(value)) return
  Object.freeze(value)
  for (const inner of Object.values(value)) freeze(inner)
}

/** Deterministic: a failure is there again on the next run. */
const randomOf = (seed: number) => {
  let state = seed * 7919 + 1
  return (n: number) => (state = (state * 48271) % 2147483647) % n
}

type Loose = Record<string, unknown>

const eventsOf = (random: (n: number) => number) => {
  const pick = <T>(...of: T[]): T => of[random(of.length)]!
  const flag = () => random(2) === 0
  const usage = () => ({ inputTokens: 2, outputTokens: 1, totalTokens: 3 })
  const step = () => ({ id: pick('s1', 's2', 's3'), description: 'a step' })
  const sub = () => ({ id: pick('a1', 'a2'), name: 'helper' })
  const asked = () => pick('q1', 'q2')
  const under = () => (flag() ? { subagent: { id: pick('a1', 'a2'), depth: 1 } } : {})
  const plan = () => ({ thought: 'think', steps: [step(), step()] })
  const inner = (): Loose =>
    pick<() => Loose>(
      () => ({ type: 'step.start', step: step(), index: 1, total: 2, tier: 'fast', model: 'm' }),
      () => ({
        type: 'step.escalated',
        step: step(),
        from: 'fast',
        to: 'deep',
        model: 'm',
        reason: 'r',
      }),
      () => ({ type: 'step.tool-call', step: step(), name: 'tool', input: { a: [1] } }),
      () => ({ type: 'final.text-delta', delta: 'x' }),
      () => ({ type: 'final', text: 'done' }),
      () => ({ type: 'usage', phase: 'executor', usage: usage() }),
      () => ({
        type: 'tool.approval-requested',
        id: asked(),
        name: 'tool',
        input: {},
        readOnly: false,
      }),
      () => ({ type: 'subagent.start', id: 'a3', name: 'inner', task: 'go' }),
    )()
  const events: (() => Loose)[] = [
    () => ({ type: 'run.start', goal: 'a goal', runId: pick('r1', 'r2') }),
    () => ({ type: 'model.load', progress: 0.5, text: 'loading' }),
    () => ({ type: 'plan.thought-delta', delta: 'hm' }),
    () => ({ type: 'plan.step-added', step: step(), index: random(3) }),
    () => ({ type: 'plan.created', plan: plan() }),
    () => ({ type: 'plan.revised', plan: plan(), reason: 'again' }),
    () => ({ type: 'step.start', step: step(), index: 1, total: 2, tier: 'fast', model: 'm' }),
    () => ({
      type: 'step.escalated',
      step: step(),
      from: 'fast',
      to: 'deep',
      model: 'm',
      reason: 'r',
    }),
    () => ({ type: 'step.text-delta', step: step(), delta: 'x' }),
    () => ({ type: 'step.reasoning-delta', step: step(), delta: 'y' }),
    () => ({ type: 'step.tool-call', step: step(), name: 'tool', input: { a: [1] } }),
    () => ({
      type: 'step.tool-result',
      step: step(),
      name: 'tool',
      output: { b: [2] },
      ok: flag(),
    }),
    () => {
      const s = step()
      const result = { step: s, summary: 'done', blocked: flag(), toolCalls: [] }
      return { type: 'step.complete', step: s, result }
    },
    () => ({ type: 'triage.decided', planning: flag(), reason: 'r', by: 'model' }),
    () => ({ type: 'orchestrator.fallback', reason: 'r' }),
    () => ({ type: 'replan.decision', mode: pick('continue', 'revise', 'finish'), reason: 'r' }),
    () => ({ type: 'decision', point: 'finish', accepted: flag(), threshold: 0.5, durationMs: 1 }),
    () => ({ type: 'final.text-delta', delta: 'x' }),
    () => ({ type: 'final.reasoning-delta', delta: 'y' }),
    () => ({ type: 'final', text: pick('', 'the answer') }),
    () => ({ type: 'usage', phase: 'synthesizer', usage: usage() }),
    () => ({ type: 'retry', phase: 'executor', attempt: 2, error: 'e' }),
    () => ({ type: 'budget.exceeded', kind: 'total', tokens: 2, cap: 1 }),
    () => ({ type: 'context.compacted', scope: 'history', beforeTokens: 2, afterTokens: 1 }),
    () => ({ type: 'skill.activated', name: 'n', by: 'plan' }),
    () => ({
      type: 'skill.learned',
      name: pick('n1', 'n2'),
      description: 'd',
      update: flag(),
      chars: 1,
      sources: ['s'],
    }),
    () => ({ type: 'skill.forgotten', name: pick('n1', 'n2') }),
    () => ({
      type: 'media.generated',
      kind: 'image',
      path: pick('a.png', 'b.png'),
      mediaType: 'image/png',
      bytes: 1,
      model: 'm',
      ...(flag() ? { step: step() } : {}),
    }),
    () => ({
      type: 'media.transcribed',
      source: 'attachment',
      name: 'voice',
      text: 'words',
      model: 'm',
    }),
    () => ({
      type: 'file.written',
      path: pick('a.md', 'b.md'),
      mediaType: 'text/plain',
      bytes: 1,
      ...(flag() ? { step: step() } : {}),
    }),
    () => ({ type: 'file.deleted', path: pick('a.md', 'b.md') }),
    () => ({ type: 'tools.discovered', query: 'q', names: [pick('a', 'b')] }),
    () => ({
      type: 'tool.approval-requested',
      id: asked(),
      name: 'tool',
      input: { path: 'x' },
      readOnly: flag(),
      ...under(),
    }),
    () => ({
      type: 'tool.approval-resolved',
      id: asked(),
      name: 'tool',
      approved: flag(),
      automatic: flag(),
    }),
    () => ({
      type: 'user.question-asked',
      id: asked(),
      question: 'which?',
      options: [{ label: 'one' }],
      multiple: false,
      allowOther: true,
      ...under(),
    }),
    () => ({
      type: 'user.question-answered',
      id: asked(),
      action: pick('choice', 'other', 'declined'),
      automatic: false,
      choice: ['one'],
    }),
    () => ({
      type: 'mcp.elicitation-requested',
      id: asked(),
      server: 's',
      tool: 't',
      mode: 'form',
      message: 'm',
      ...under(),
    }),
    () => ({
      type: 'mcp.elicitation-answered',
      id: asked(),
      server: 's',
      tool: 't',
      action: 'accept',
      automatic: false,
    }),
    () => ({
      type: 'mcp.app',
      id: pick('v1', 'v2'),
      server: 's',
      tool: 't',
      toolName: 's__t',
      resourceUri: 'ui://x',
      input: { a: 1 },
      ...(flag() ? { result: { content: [] } } : {}),
      ...(flag() ? { step: step() } : {}),
    }),
    () => ({ type: 'subagent.start', ...sub(), task: 'go' }),
    () => ({ type: 'subagent.event', ...sub(), event: inner() }),
    () => ({ type: 'subagent.complete', ...sub(), text: 'done', usage: usage() }),
    () => ({ type: 'subagent.error', ...sub(), error: 'e', stopped: flag() }),
    () => ({ type: 'egress.request', url: 'https://example.com/', allowed: flag() }),
    () => ({ type: 'message.queued', id: asked(), text: 't' }),
    () => ({ type: 'message.delivered', id: asked(), text: 't', at: 'round' }),
    () => ({ type: 'page.context', keys: ['k'], at: 'run' }),
    () => ({
      type: 'session.busy',
      sessionId: 'x',
      heldBy: { runId: 'r', tabId: 't', since: 1 },
    }),
    () => ({ type: 'session.acquired', sessionId: 'x', waitedMs: 1 }),
    () => ({ type: 'stopped' }),
    () => ({ type: 'error', phase: 'run', error: 'e' }),
  ]
  return { events, pick, flag }
}

const actionsOf = (random: (n: number) => number) => {
  const { events, pick, flag } = eventsOf(random)
  let at = 0
  return (state: AgentUiState): AgentAction => {
    at += 1
    const kind = random(20)
    let action: Loose
    if (kind < 13) {
      action = {
        type: 'event',
        event: events[random(events.length)]!(),
        at,
        ...(random(6) === 0 ? { remote: true } : {}),
        ...(flag() ? { goal: 'waits' } : {}),
        ...(flag() ? { attachments: [{ name: 'a.txt', mediaType: 'text/plain' }] } : {}),
        ...(flag() ? { byVoice: true } : {}),
        maxEvents: 5,
      }
    } else if (kind === 13) {
      // A run begins often enough for the others to have a message to change.
      action = { type: 'event', event: { type: 'run.start', goal: 'again' }, at }
    } else if (kind === 14) {
      action = { type: 'submitted', goal: 'sent', ...(flag() ? { byVoice: true } : {}) }
    } else if (kind === 15) {
      action = pick<Loose>(
        { type: 'status', status: 'ready' },
        { type: 'status', status: 'running' },
        { type: 'status', status: 'error', error: 'e' },
      )
    } else if (kind === 16) {
      // The state's own messages, as a host that reads the chat again: some still being written.
      const messages = state.messages.map((m, i) => (i % 3 === 0 ? { ...m, pending: true } : m))
      action = random(4) === 0 ? { type: 'reset' } : { type: 'load', messages }
    } else if (kind === 17) {
      action = pick<Loose>(
        { type: 'remote', remote: { running: true, runId: 'r' } },
        { type: 'remote', remote: { running: false, ended: 'gone' } },
        { type: 'remote', remote: undefined },
      )
    } else if (kind === 18) {
      action = pick<Loose>(
        { type: 'remote-send', id: 'x1', text: 't' },
        { type: 'remote-answer', id: 'x1', text: 't', answer: pick('taken', 'refused') },
        { type: 'undelivered', texts: flag() ? ['t'] : [] },
      )
    } else {
      // The voice's: words no run made, an answer the voice was cut on, a reading stopped.
      const answer = state.messages.findLast((m) => m.role === 'assistant' && !m.pending)
      action = pick<Loose>(
        { type: 'notebook', lessons: [] },
        { type: 'exchange', user: 'said', assistant: 'answered aloud', at },
        {
          type: 'spoken',
          id: answer?.id ?? 'none',
          spoken: answer?.content.slice(0, 1) ?? '',
        },
        { type: 'heard', id: answer?.id ?? 'none', offset: flag() ? 1 : undefined },
        { type: 'chat-language', lang: flag() ? pick('en-US', 'ru-RU') : undefined },
      )
    }
    return action as AgentAction
  }
}

test('no action writes into anything a state holds: a changed message is a new object', () => {
  const taken = new Set<string>()
  let changed = 0
  for (let seed = 1; seed <= 40; seed += 1) {
    const next = actionsOf(randomOf(seed))
    let state = createInitialAgentState()
    for (let n = 0; n < 400; n += 1) {
      const action = next(state)
      taken.add(action.type === 'event' ? action.event.type : action.type)
      freeze(state)
      const before = state.messages
      const last = before.at(-1)
      try {
        state = agentStateReducer(state, action)
      } catch (e) {
        assert.fail(`seed ${seed}, step ${n}, ${JSON.stringify(action)}: ${String(e)}`)
      }
      if (last && state.messages.length === before.length && state.messages.at(-1) !== last) {
        changed += 1
      }
    }
  }
  // The runs changed messages in place of their arrays often, not only added them.
  assert.ok(changed > 1000, `${changed} changes of a message`)
  // Every case the reducer names was reached: a new one is added above.
  const source = readFileSync(new URL('../src/state.ts', import.meta.url), 'utf8')
  const named = [...source.matchAll(/case '([^']+)':/g)].map((m) => m[1]!)
  assert.ok(named.length > 50)
  assert.deepEqual(
    [...new Set(named)].filter((type) => type !== 'event' && !taken.has(type)),
    [],
  )
})

test('a write into a frozen state is seen', () => {
  const state = agentStateReducer(createInitialAgentState(), {
    type: 'event',
    event: { type: 'run.start', goal: 'g' },
  })
  freeze(state)
  assert.throws(() => {
    ;(state.messages[0] as { content: string }).content = 'written in place'
  }, TypeError)
})
