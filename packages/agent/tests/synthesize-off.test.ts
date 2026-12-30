import assert from 'node:assert/strict'
import test from 'node:test'
import { createRunControl } from '../src/control.ts'
import { createAgent, type IAgent } from '../src/index.ts'
import { stepsOwnWords } from '../src/runner.ts'
import type { AgentEvent, IAgentConfig, IAgentRunResult, IStepResult } from '../src/types.ts'
import {
  startLocalOpenAI,
  systemOf,
  type IChatRequest,
  type ILocalOpenAI,
  type Script,
} from './helpers/openai-server.ts'

// config.synthesize: false - a run whose tool calls are the answer ends after its last step.
// Over real sockets against the scripted OpenAI-compatible endpoint: the synthesizer is never
// called, and the answer is what the steps themselves said.

type Stage = 'planner' | 'executor' | 'replanner' | 'synthesizer' | 'other'
const stageOf = (req: IChatRequest): Stage => {
  const system = systemOf(req)
  if (system.includes('You are the Planner')) return 'planner'
  if (system.includes('You are the Replanner')) return 'replanner'
  if (system.includes('You are the Synthesizer')) return 'synthesizer'
  if (system.includes('You are the Executor')) return 'executor'
  return 'other'
}

const plan = JSON.stringify({
  thought: 'Two steps.',
  steps: ['s1', 's2'].map((id) => ({
    id,
    description: `Step ${id}`,
    expectedOutcome: `${id} done`,
    suggestedTools: [],
  })),
})

/** The planner plans two steps; the executor says `words[n]` at its nth step. */
const scripted = (words: string[]): Script => {
  let step = 0
  return (req) => {
    switch (stageOf(req)) {
      case 'planner':
        return { text: plan }
      case 'executor':
        return { text: words[step++] ?? '' }
      case 'synthesizer':
        return { text: 'The synthesized answer.' }
      default:
        return { text: JSON.stringify({ mode: 'continue', reason: 'on track' }) }
    }
  }
}

const config = (baseURL: string, extra: Partial<IAgentConfig> = {}): IAgentConfig => ({
  clientName: 'synthesize-off',
  providerType: 'openai-compatible',
  baseURL,
  apiKey: 'not-a-real-key',
  model: 'scripted',
  mcpServers: {},
  maxIterations: 4,
  maxStepsPerTask: 3,
  llmMaxRetries: 0,
  logLevel: 'none',
  ...extra,
})

const withRun = async (
  script: Script,
  extra: Partial<IAgentConfig>,
  body: (r: { llm: ILocalOpenAI; events: AgentEvent[]; result: IAgentRunResult }) => void,
): Promise<void> => {
  const llm = await startLocalOpenAI(script)
  let agent: IAgent | undefined
  try {
    agent = await createAgent(config(llm.baseURL, extra))
    const events: AgentEvent[] = []
    const result = await agent.run({ input: 'Do two things', onEvent: (e) => events.push(e) })
    body({ llm, events, result })
  } finally {
    await agent?.close().catch(() => {})
    await llm.close()
  }
}

const calls = (llm: ILocalOpenAI, stage: Stage): number =>
  llm.requests.filter((r) => stageOf(r) === stage).length

const finals = (events: AgentEvent[]): string[] =>
  events.flatMap((e) => (e.type === 'final' ? [e.text] : []))

test('synthesize: false - no synthesizer call, the answer is the steps own words', async () => {
  await withRun(scripted(['Moved e2 to e4.', 'Told the board.']), { synthesize: false }, (r) => {
    assert.equal(calls(r.llm, 'planner'), 1)
    assert.equal(calls(r.llm, 'executor'), 2)
    assert.equal(calls(r.llm, 'synthesizer'), 0, 'the synthesizer is never called')
    assert.equal(r.llm.requests.length, 3, 'nothing else is called in its place')
    assert.equal(r.result.text, 'Moved e2 to e4.\n\nTold the board.')
    assert.deepEqual(finals(r.events), [r.result.text], 'one final event, with the same text')
    assert.equal(r.result.trace.length, 2, 'every planned step ran')
    assert.ok(
      !r.events.some((e) => e.type === 'usage' && e.phase === 'synthesize'),
      'no usage is charged to a stage that did not run',
    )
  })
})

test('synthesize: false - steps that said nothing give an empty answer, no stock sentence', async () => {
  await withRun(scripted(['', '']), { synthesize: false }, (r) => {
    assert.equal(calls(r.llm, 'synthesizer'), 0)
    assert.equal(r.result.text, '')
    assert.deepEqual(finals(r.events), [''])
  })
})

test('by default, and with synthesize: true, the synthesizer writes the answer', async () => {
  for (const extra of [{}, { synthesize: true }] as Partial<IAgentConfig>[]) {
    await withRun(scripted(['Moved e2 to e4.', 'Told the board.']), extra, (r) => {
      assert.equal(calls(r.llm, 'synthesizer'), 1)
      assert.equal(r.result.text, 'The synthesized answer.')
    })
  }
})

test('stepsOwnWords: the model own words in order, never the executor stand-ins', () => {
  const step = (summary: string): IStepResult => ({
    step: { id: 's', description: 'd', expectedOutcome: 'e', suggestedTools: [] },
    summary,
    toolCalls: [],
    durationMs: 0,
    blocked: false,
  })
  assert.equal(stepsOwnWords([]), '')
  assert.equal(stepsOwnWords([step('  one  '), step('two')]), 'one\n\ntwo')
  assert.equal(
    stepsOwnWords([
      step('Step produced no output.'),
      step('kept'),
      step(
        'Executed 2 tool call(s) without producing a final message; consider raising maxStepsPerTask.',
      ),
      step("Stopped early: the run's token budget was reached after 1 tool call(s)."),
      step("Stopped early: the run's tool-call budget was reached after 3 tool call(s)."),
      step('   '),
    ]),
    'kept',
  )
  // Only the whole stand-in is dropped: a step that quotes one keeps its words.
  assert.equal(
    stepsOwnWords([step('It said: Step produced no output.')]),
    'It said: Step produced no output.',
  )
})

test('synthesize: false - a message that comes after the last step is undelivered', async () => {
  const llm = await startLocalOpenAI(scripted(['Moved e2 to e4.', 'Told the board.']))
  const control = createRunControl()
  const events: AgentEvent[] = []
  let agent: IAgent | undefined
  try {
    agent = await createAgent(config(llm.baseURL, { synthesize: false }))
    const onEvent = (e: AgentEvent) => {
      events.push(e)
      // The steps are done: nobody is left to read it.
      if (e.type === 'replan.decision' && e.cause === 'last-step') control.send('and castle')
    }
    const result = await agent.run({ input: 'Do two things', control, onEvent })
    assert.deepEqual(result.undelivered, ['and castle'])
    assert.equal(events.filter((e) => e.type === 'message.delivered').length, 0)
  } finally {
    await agent?.close().catch(() => {})
    await llm.close()
  }
})
