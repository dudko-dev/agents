import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  createAgent,
  createPipeline,
  nodeResolver,
  reasonsByDefault,
  type IAgentConfig,
  type PipelineDefinition,
} from '../src/index.ts'
import {
  startLocalOpenAI,
  systemOf,
  type IChatRequest,
  type IScriptedReply,
} from './helpers/openai-server.ts'

// A model that reasons BY DEFAULT (Claude 5, the o-series, GPT-5, Gemini 2.5+) thinks with no
// `thinking` in the config. A default output cap sized for the answer alone is then eaten by the
// reasoning, and the call is made again without it - one wasted call per stage per agent, and a
// pipeline builds an agent per node. The capability table (`reasonsByDefault`) marks such a stage
// as one that thinks before its first call. The same rule and the same test as the browser
// sibling's.

const here = (path: string): URL => new URL(path, import.meta.url)

test('reasonsByDefault: the table is the same in both packages', (t) => {
  const sibling = here('../../agent-web/src/thinking.ts')
  if (!existsSync(sibling)) return t.skip('the browser sibling is not in this checkout')
  const table = (source: string): string => source.slice(source.indexOf('// Model families'))
  assert.equal(
    table(readFileSync(here('../src/thinking.ts'), 'utf8')),
    table(readFileSync(sibling, 'utf8')),
    'reasonsByDefault in src/thinking.ts is a deliberate copy of agent-web/src/thinking.ts',
  )
})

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
    'scripted',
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

const isRouter = (req: IChatRequest): boolean => systemOf(req).includes('You are the Router')
const isPlanner = (req: IChatRequest): boolean =>
  !isRouter(req) && systemOf(req).includes('You are the Planner')
const roleOf = (req: IChatRequest): string =>
  /ROLE-(\w+)/.exec(systemOf(req))?.[1].toLowerCase() ?? 'none'
const capOf = (req: IChatRequest): number | undefined => req.max_tokens ?? req.max_completion_tokens

const answer = (req: IChatRequest): IScriptedReply => {
  if (isRouter(req)) return { text: JSON.stringify({ route: 'approve' }) }
  const system = systemOf(req)
  const role = roleOf(req)
  if (system.includes('You are the Planner')) {
    return {
      text: JSON.stringify({
        thought: 'One step.',
        steps: [{ id: 's1', description: `Do the ${role} work`, expectedOutcome: 'Done' }],
      }),
    }
  }
  if (system.includes('You are the Synthesizer')) return { text: `${role} says done` }
  return { text: `${role} worked` }
}

// A model that reasons whatever it is told: a call with an output cap spends all of it reasoning
// and is cut off (`finish_reason: 'length'`), as Claude Haiku 5.5 did at the planner's cap.
const reasoner =
  (cut: (req: IChatRequest) => boolean) =>
  (req: IChatRequest): IScriptedReply => {
    const cap = capOf(req)
    if (cap !== undefined && cut(req)) {
      return { text: '', cutOff: true, usage: { completion: cap, reasoning: cap } }
    }
    return { ...answer(req), usage: { completion: 300, reasoning: 250 } }
  }

const baseConfig = (baseURL: string, model: string): IAgentConfig => ({
  clientName: 'reasons-test',
  providerType: 'openai-compatible',
  baseURL,
  apiKey: 'not-a-real-key',
  model,
  mcpServers: {},
  maxIterations: 3,
  maxStepsPerTask: 4,
  llmMaxRetries: 0,
  logLevel: 'none',
})

const plannerCallsPerNode = (requests: IChatRequest[]): Record<string, number> => {
  const out: Record<string, number> = {}
  for (const r of requests.filter(isPlanner)) out[roleOf(r)] = (out[roleOf(r)] ?? 0) + 1
  return out
}

const runPipeline = async (model: string, cut: (req: IChatRequest) => boolean) => {
  const llm = await startLocalOpenAI(reasoner(cut))
  const pipeline = createPipeline(definition, {
    resolveNode: nodeResolver({ base: baseConfig(llm.baseURL, model) }),
  })
  try {
    const result = await pipeline.run({ input: 'Check my text' })
    return { result, requests: [...llm.requests] }
  } finally {
    await pipeline.close()
    await llm.close()
  }
}

test('pipeline on a model that reasons by default: ONE planner call per node, no stage capped', async () => {
  const { result, requests } = await runPipeline('claude-haiku-5-5', () => true)
  assert.equal(result.text, 'publisher says done')
  assert.deepEqual(plannerCallsPerNode(requests), { reviewer: 1, publisher: 1 })
  assert.equal(requests.filter(isRouter).length, 1, 'the route call is not repeated either')
  assert.deepEqual(
    requests.filter((r) => capOf(r) !== undefined).map((r) => systemOf(r).slice(0, 40)),
    [],
    'no default cap on any stage: planner, executor, replanner, synthesizer, triage, route',
  )
})

test('pipeline on an unknown model that reasons: still one repeat per node, the observed fallback', async () => {
  // The same model under an id the table does not know: the first planner call of each node is
  // cut off and made again without the cap (`withReasoningRoom`) - what the table spares.
  const { result, requests } = await runPipeline('scripted', isPlanner)
  assert.equal(result.text, 'publisher says done')
  assert.deepEqual(plannerCallsPerNode(requests), { reviewer: 2, publisher: 2 })
})

test('a stage whose thinking the config sets is left to the config: none keeps the default cap', async () => {
  const llm = await startLocalOpenAI(answer)
  const plannerCaps = async (model: string, extra: Partial<IAgentConfig>) => {
    const before = llm.requests.length
    const agent = await createAgent({ ...baseConfig(llm.baseURL, model), ...extra })
    try {
      await agent.run({ input: 'Do it' })
    } finally {
      await agent.close()
    }
    return llm.requests.slice(before).filter(isPlanner).map(capOf)
  }
  try {
    assert.deepEqual(await plannerCaps('claude-haiku-5-5', {}), [undefined], 'no cap')
    assert.deepEqual(
      await plannerCaps('claude-haiku-5-5', { stageThinking: { planner: 'none' } }),
      [2000],
      'told not to think',
    )
    assert.deepEqual(
      await plannerCaps('claude-haiku-5-5', { limits: { perCall: { planner: 321 } } }),
      [321],
      'a cap the host set stays',
    )
    assert.deepEqual(
      await plannerCaps('scripted', {}),
      [2000],
      'a model not in the table keeps its share',
    )
  } finally {
    await llm.close()
  }
})
