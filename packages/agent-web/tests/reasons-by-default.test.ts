import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createAgent,
  createPipeline,
  nodeResolver,
  reasonsByDefault,
  type PipelineDefinition,
} from '../dist/index.js'
import { scriptedModel, stageOf, type CallInfo, type Reply } from './helpers/scripted-model.ts'

// A model that reasons BY DEFAULT (Claude 5, the o-series, GPT-5, Gemini 2.5+) thinks with no
// `thinking` in the config. A default output cap sized for the answer alone is then eaten by the
// reasoning, and the call is made again without it - one wasted call per stage per agent, and a
// pipeline builds an agent per node. The capability table (`reasonsByDefault`) marks such a stage
// as one that thinks before its first call. The same rule and the same test as the Node sibling's.

test('reasonsByDefault: the families that think when nothing is sent, by model id', () => {
  for (const id of [
    'claude-haiku-5-5',
    'claude-sonnet-5-5',
    'claude-sonnet-5',
    'claude-opus-5-5',
    'claude-fable-5-2',
    'claude-mythos-5-1',
    'anthropic/claude-haiku-5-5',
    'us.anthropic.claude-opus-5-5-v1:0',
    'o3',
    'o4-mini',
    'o1-2024-12-17',
    'gpt-5',
    'gpt-5-mini',
    'gpt-5-nano-2025-08-07',
    'openai/gpt-oss-120b',
    'gemini-2.5-pro',
    'gemini-2.5-flash',
    'models/gemini-3-pro-preview',
    'deepseek-reasoner',
    'grok-4',
    'grok-3-mini',
  ]) {
    assert.equal(reasonsByDefault(id), true, id)
  }
  for (const id of [
    'claude-opus-4-8',
    'claude-sonnet-4-6',
    'claude-haiku-4-5',
    'claude-3-5-sonnet-latest',
    'gpt-4o',
    'gpt-4.1-mini',
    'gpt-5-chat-latest',
    'gpt-5.1',
    'gemini-2.5-flash-lite',
    'gemini-2.0-flash',
    'deepseek-chat',
    'grok-4-fast-non-reasoning',
    'scripted-1',
    '',
  ]) {
    assert.equal(reasonsByDefault(id), false, id)
  }
  assert.equal(
    reasonsByDefault({ provider: 'anthropic.messages', modelId: 'claude-haiku-5-5' }),
    true,
  )
  assert.equal(reasonsByDefault({ provider: 'openai.chat', modelId: 'gpt-4o' }), false)
  assert.equal(reasonsByDefault(undefined), false)
})

const definition: PipelineDefinition = {
  version: 1,
  name: 'review',
  entry: 'reviewer',
  nodes: [
    {
      id: 'reviewer',
      instructions: 'ROLE-REVIEWER: judge the text.',
      routes: [{ label: 'approve' }, { label: 'revise' }],
    },
    { id: 'publisher', instructions: 'ROLE-PUBLISHER: publish the text.' },
    { id: 'writer', instructions: 'ROLE-WRITER: rewrite the text.' },
  ],
  edges: [
    { id: 'ok', from: 'reviewer', to: 'publisher', when: { kind: 'route', label: 'approve' } },
    { id: 'redo', from: 'reviewer', to: 'writer', when: { kind: 'route', label: 'revise' } },
  ],
}

const isRouter = (info: CallInfo): boolean => info.system.includes('You are the Router')
const roleOf = (info: CallInfo): string =>
  /ROLE-(\w+)/.exec(info.system)?.[1].toLowerCase() ?? 'none'
const capOf = (info: CallInfo): unknown => info.options.maxOutputTokens

const answer = (info: CallInfo): Reply => {
  if (isRouter(info)) return { text: JSON.stringify({ route: 'approve' }) }
  const role = roleOf(info)
  switch (stageOf(info)) {
    case 'planner':
      return { text: JSON.stringify({ thought: 'ok', steps: [{ description: `${role} work` }] }) }
    case 'synthesizer':
      return { text: `${role} says done` }
    default:
      return { text: `${role} worked` }
  }
}

// A model that reasons whatever it is told: a call with an output cap spends all of it reasoning
// and is cut off (`finishReason: 'length'`), as Claude Haiku 5.5 did at the 800-token planner cap.
const reasoner =
  (cut: (info: CallInfo) => boolean) =>
  (info: CallInfo): Reply => {
    const cap = capOf(info)
    if (typeof cap === 'number' && cut(info)) {
      return { text: '', cutOff: true, usage: { output: cap, reasoning: cap } }
    }
    return { ...answer(info), usage: { output: 300, reasoning: 250 } }
  }

const plannerCallsPerNode = (calls: CallInfo[]): Record<string, number> => {
  const out: Record<string, number> = {}
  for (const c of calls) {
    if (stageOf(c) === 'planner' && !isRouter(c)) out[roleOf(c)] = (out[roleOf(c)] ?? 0) + 1
  }
  return out
}

test('pipeline on a model that reasons by default: ONE planner call per node, no stage capped', async () => {
  const m = scriptedModel(
    reasoner(() => true),
    { provider: 'anthropic.messages', modelId: 'claude-haiku-5-5' },
  )
  const pipeline = createPipeline(definition, {
    resolveNode: nodeResolver({ base: { model: m.model } }),
  })
  const result = await pipeline.run({ input: 'Check my text' })
  assert.equal(result.text, 'publisher says done')
  assert.deepEqual(plannerCallsPerNode(m.calls), { reviewer: 1, publisher: 1 })
  assert.equal(m.calls.filter(isRouter).length, 1, 'the route call is not repeated either')
  assert.deepEqual(
    m.calls.filter((c) => capOf(c) !== undefined).map((c) => `${roleOf(c)}:${stageOf(c)}`),
    [],
    'no default cap on any stage: planner, executor, replanner, synthesizer, triage, route',
  )
})

test('pipeline on an unknown model that reasons: still one repeat per node, the observed fallback', async () => {
  // The same model under an id the table does not know: the first planner call of each node is
  // cut off and made again without the cap (`withReasoningRoom`) - what the table spares.
  const m = scriptedModel(reasoner((info) => stageOf(info) === 'planner' && !isRouter(info)))
  const pipeline = createPipeline(definition, {
    resolveNode: nodeResolver({ base: { model: m.model } }),
  })
  const result = await pipeline.run({ input: 'Check my text' })
  assert.equal(result.text, 'publisher says done')
  assert.deepEqual(plannerCallsPerNode(m.calls), { reviewer: 2, publisher: 2 })
})

test('a stage whose thinking the config sets is left to the config: none keeps the default cap', async () => {
  const run = async (extra: Record<string, unknown>) => {
    const m = scriptedModel(answer, { modelId: 'claude-haiku-5-5' })
    const agent = await createAgent({ model: m.model, ...extra })
    await agent.run('Do it')
    return m.calls.filter((c) => stageOf(c) === 'planner').map(capOf)
  }
  assert.deepEqual(await run({}), [undefined], 'reasons by default: no cap')
  assert.deepEqual(await run({ stageThinking: { planner: 'none' } }), [800], 'told not to think')
  assert.deepEqual(
    await run({ limits: { perCall: { planner: 321 } } }),
    [321],
    'a cap the host set stays',
  )
  const other = scriptedModel(answer)
  const agent = await createAgent({ model: other.model })
  await agent.run('Do it')
  assert.deepEqual(
    other.calls.filter((c) => stageOf(c) === 'planner').map(capOf),
    [800],
    'a model not in the table keeps its share of the window',
  )
})
