import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import {
  askDecisionModel,
  createAgent,
  decisionEgressPolicy,
  logprobsDecisionModel,
  logprobsDecisionPrompt,
  parseDecisionModelSpec,
  resolveDecisionModel,
  type AgentEvent,
  type IAgent,
  type IAgentConfig,
  type IDecisionModel,
  type IDecisionModelSpec,
  type IDecisionQuestion,
} from '../src/index.ts'
import {
  DECISION_PATHS,
  logprobsAnswer,
  plainAnswer,
  startDecisionServer,
  vendorAnswer,
  type DecisionVendor,
  type IReply,
} from './helpers/decision-servers.ts'
import { startLocalOpenAI, systemOf, type IChatRequest } from './helpers/openai-server.ts'

// `config.decisionModel` as a SPEC: the cloud decision APIs (Google, OpenAI, OpenRouter, TypeSafe)
// through their AI SDK providers, and an OpenAI-compatible server of yours read through token
// logprobs (`decision-logprobs.ts`). Every vendor against a local imitation of its documented
// answer (`tests/helpers/decision-servers.ts`); the request pinned to the API's host by
// `decisionEgressPolicy`. No real API, no key.

const here = (path: string): URL => new URL(path, import.meta.url)

test('decision logprobs: the adapter and the imitations are the same files in both packages', (t) => {
  for (const [mine, theirs] of [
    ['../src/decision-logprobs.ts', '../../agent-web/src/decision-logprobs.ts'],
    ['./helpers/decision-servers.ts', '../../agent-web/tests/helpers/decision-servers.ts'],
  ]) {
    if (!existsSync(here(theirs))) return t.skip('the browser sibling is not in this checkout')
    assert.equal(
      readFileSync(here(mine), 'utf8'),
      readFileSync(here(theirs), 'utf8'),
      `${mine} is a deliberate copy of the browser sibling's: change both`,
    )
  }
})

const replanQuestion: IDecisionQuestion = {
  id: 'replan',
  prompt: 'What next?',
  options: [
    { id: 'continue', description: 'carry on' },
    { id: 'finish', description: 'stop now' },
    { id: 'revise' },
  ],
  context: 'the plan and the results',
}

// Made up; must reach the API's host only.
const KEY = 'zq-decision-provider-test-key-zq'

// ── the logprobs adapter ─────────────────────────────────────────────────────

const logprobsModel = (base: string, extra: Partial<IDecisionModelSpec> = {}) =>
  resolveDecisionModel({
    providerType: 'openai-compatible',
    model: 'local-small',
    baseURL: base,
    allowPrivateNetwork: true,
    ...extra,
  }) as IDecisionModel

test('decision logprobs: one lettered question, one token, the letters renormalised over the options', async () => {
  const api = await startDecisionServer(() => ({
    body: logprobsAnswer([
      ['A', 0.6],
      [' A', 0.1],
      ['B', 0.2],
      ['Hello', 0.1],
    ]),
  }))
  try {
    const model = logprobsModel(api.base['openai-compatible'], { apiKey: KEY })
    assert.equal(model.name, 'openai-compatible:local-small')
    const outcome = await askDecisionModel(model, replanQuestion, { confidenceThreshold: 0.75 })
    assert.equal(outcome.accepted, true)
    assert.equal(outcome.choice, 'continue', 'A is the first option')
    // 'A' + ' A' = 0.7 of the 0.9 that fell on option letters ('Hello' is not one).
    assert.ok(Math.abs((outcome.confidence ?? 0) - 0.7 / 0.9) < 1e-9, String(outcome.confidence))
    assert.deepEqual(outcome.usage, { inputTokens: 120, outputTokens: 1 })

    assert.equal(api.requests.length, 1)
    const req = api.requests[0]
    assert.equal(req.method, 'POST')
    assert.equal(req.path, DECISION_PATHS['openai-compatible'])
    assert.equal(req.headers.authorization, `Bearer ${KEY}`)
    assert.equal(req.body.model, 'local-small')
    assert.equal(req.body.max_tokens, 1, 'constrained to one token')
    assert.equal(req.body.temperature, 0)
    assert.equal(req.body.logprobs, true)
    assert.equal(req.body.top_logprobs, 20)
    const messages = req.body.messages as { role: string; content: string }[]
    assert.equal(messages[1].content, logprobsDecisionPrompt(replanQuestion))
    assert.match(messages[1].content, /A\. continue: carry on\nB\. finish: stop now\nC\. revise\n/)
    assert.match(messages[1].content, /<context>\nthe plan and the results\n<\/context>/)
    assert.doesNotMatch(JSON.stringify(outcome), new RegExp(KEY))
  } finally {
    await api.close()
  }
})

test('decision logprobs: no key = no Authorization header; the legacy completions shape is read too', async () => {
  const api = await startDecisionServer(() => ({
    body: {
      choices: [{ logprobs: { top_logprobs: [{ B: Math.log(0.9), A: Math.log(0.05) }] } }],
    },
  }))
  try {
    const outcome = await askDecisionModel(
      logprobsModel(api.base['openai-compatible']),
      replanQuestion,
    )
    assert.equal(outcome.accepted, true)
    assert.equal(outcome.choice, 'finish')
    assert.ok(Math.abs((outcome.confidence ?? 0) - 0.9 / 0.95) < 1e-9)
    assert.equal(api.requests[0].headers.authorization, undefined)
  } finally {
    await api.close()
  }
})

test('decision logprobs: below the threshold the ordinary model call runs', async () => {
  const api = await startDecisionServer(() => ({
    body: logprobsAnswer([
      ['A', 0.5],
      ['B', 0.4],
      ['C', 0.1],
    ]),
  }))
  try {
    const outcome = await askDecisionModel(
      logprobsModel(api.base['openai-compatible']),
      replanQuestion,
      {
        confidenceThreshold: 0.8,
      },
    )
    assert.equal(outcome.accepted, false)
    assert.equal(outcome.reason, 'low-confidence')
    assert.equal(outcome.choice, 'continue')
    assert.equal(outcome.confidence, 0.5)
  } finally {
    await api.close()
  }
})

test('decision logprobs: a server error, no option letter and too many options are fallbacks', async () => {
  const api = await startDecisionServer((req) =>
    (req.body.messages as { content: string }[])[1].content.includes('thinks')
      ? { body: logprobsAnswer([['<think>', 0.99]]) }
      : { status: 500, body: { error: { message: 'model crashed' } } },
  )
  try {
    const model = logprobsModel(api.base['openai-compatible'])
    const failed = await askDecisionModel(model, replanQuestion)
    assert.equal(failed.reason, 'error')
    assert.match(failed.error ?? '', /answered 500: model crashed/)

    const thinking = await askDecisionModel(model, { ...replanQuestion, prompt: 'thinks?' })
    assert.equal(thinking.reason, 'error')
    assert.match(thinking.error ?? '', /none of the most likely tokens is an option letter/)

    const before = api.requests.length
    const many = await askDecisionModel(model, {
      ...replanQuestion,
      options: Array.from({ length: 27 }, (_, i) => ({ id: `o${i}` })),
    })
    assert.equal(many.reason, 'error')
    assert.match(many.error ?? '', /2 to 26 options/)
    assert.equal(api.requests.length, before, 'not asked')
  } finally {
    await api.close()
  }
})

test('decision logprobs: a server without logprobs is said so clearly, and never asked again', async () => {
  const api = await startDecisionServer(() => ({ body: plainAnswer('A') }))
  try {
    const model = logprobsModel(api.base['openai-compatible'])
    const first = await askDecisionModel(model, replanQuestion)
    assert.equal(first.accepted, false)
    assert.equal(first.reason, 'error')
    assert.match(first.error ?? '', /answered without logprobs, so it cannot be a decision model/)
    // The text 'A' was never read as an answer.
    assert.equal(first.choice, undefined)
    const second = await askDecisionModel(model, replanQuestion)
    assert.match(second.error ?? '', /without logprobs/)
    assert.equal(api.requests.length, 1, 'the second question made no request')
  } finally {
    await api.close()
  }
})

test('decision logprobs: the adapter on its own takes any fetch (the cores pass their guarded one)', async () => {
  const seen: string[] = []
  const model = logprobsDecisionModel({
    baseURL: 'https://llm.example/v1/',
    model: 'm',
    fetch: async (url) => {
      seen.push(url)
      return new Response(
        JSON.stringify(
          logprobsAnswer([
            ['B', 0.97],
            ['A', 0.03],
          ]),
        ),
      )
    },
  })
  const answer = await model.decide(replanQuestion, {})
  assert.deepEqual(seen, ['https://llm.example/v1/chat/completions'])
  assert.equal(answer.choice, 'finish')
})

// ── the cloud decision APIs ──────────────────────────────────────────────────

const VENDOR_MODEL: Record<DecisionVendor, string> = {
  google: 'gemini-decision-1',
  openai: 'gpt-6-luna',
  openrouter: 'typesafe/jev-1.13',
  typesafe: 'jev-latest',
}

const vendorSpec = (vendor: DecisionVendor, base: string): IDecisionModelSpec => ({
  providerType: vendor,
  model: VENDOR_MODEL[vendor],
  apiKey: KEY,
  baseURL: base,
  allowPrivateNetwork: true,
})

for (const vendor of ['google', 'openai', 'openrouter', 'typesafe'] as const) {
  test(`decision ${vendor}: the documented request, the answer's probability, the key to that host only`, async () => {
    const api = await startDecisionServer(() => ({
      body: vendorAnswer(vendor, { continue: 0.91, finish: 0.06, revise: 0.03 }),
    }))
    try {
      const model = resolveDecisionModel(vendorSpec(vendor, api.base[vendor])) as IDecisionModel
      assert.equal(model.name, `${vendor}:${VENDOR_MODEL[vendor]}`)
      const outcome = await askDecisionModel(model, replanQuestion)
      assert.equal(outcome.accepted, true, JSON.stringify(outcome))
      assert.equal(outcome.choice, 'continue')
      assert.equal(outcome.confidence, 0.91)
      assert.equal(outcome.usage?.inputTokens, 100)

      assert.equal(api.requests.length, 1, 'one request, no retry')
      const req = api.requests[0]
      assert.equal(req.method, 'POST')
      assert.equal(req.path, DECISION_PATHS[vendor])
      assert.equal(req.body.model, VENDOR_MODEL[vendor])
      const auth = vendor === 'google' ? req.headers['x-goog-api-key'] : req.headers.authorization
      assert.equal(auth, vendor === 'google' ? KEY : `Bearer ${KEY}`)
      assert.match(JSON.stringify(req.body), /the plan and the results/)
      assert.match(JSON.stringify(req.body), /carry on/)
      assert.doesNotMatch(JSON.stringify(outcome), new RegExp(KEY))
    } finally {
      await api.close()
    }
  })

  test(`decision ${vendor}: unsure, an API error, and an unknown option fall back`, async () => {
    const replies: IReply[] = [
      { body: vendorAnswer(vendor, { continue: 0.55, finish: 0.4, revise: 0.05 }) },
      { status: 429, body: { error: { code: 429, message: 'quota' } } },
      { body: vendorAnswer(vendor, { 'publish-anyway': 0.99, continue: 0.01 }) },
    ]
    const expected = ['low-confidence', 'error', undefined]
    for (const [i, reply] of replies.entries()) {
      const api = await startDecisionServer(() => reply)
      try {
        const model = resolveDecisionModel(vendorSpec(vendor, api.base[vendor])) as IDecisionModel
        const outcome = await askDecisionModel(model, replanQuestion)
        assert.equal(outcome.accepted, false, `${vendor} #${i}`)
        if (expected[i]) assert.equal(outcome.reason, expected[i], `${vendor} #${i}`)
        else assert.ok(['error', 'invalid-choice'].includes(outcome.reason ?? ''), outcome.reason)
        assert.equal(api.requests.length, 1, `${vendor} #${i}: one request, no retry`)
        assert.doesNotMatch(JSON.stringify(outcome), new RegExp(KEY))
      } finally {
        await api.close()
      }
    }
  })
}

// ── the egress guard ─────────────────────────────────────────────────────────

test('decision egress: each API by its exact host, scheme and port, POST only, no redirect', () => {
  const policy = (providerType: IDecisionModelSpec['providerType'], baseURL?: string) =>
    decisionEgressPolicy({ providerType, model: 'm', apiKey: KEY, ...(baseURL ? { baseURL } : {}) })
  const expect = (host: string) => ({
    allow: [host],
    protocols: ['https'],
    ports: [443],
    methods: ['POST'],
    allowPrivateNetwork: false,
    maxRedirects: 0,
    maxResponseBytes: 1_000_000,
    timeoutMs: 15_000,
  })
  assert.deepEqual(policy('google'), expect('generativelanguage.googleapis.com'))
  assert.deepEqual(policy('openai'), expect('api.openai.com'))
  assert.deepEqual(policy('openrouter'), expect('openrouter.ai'))
  assert.deepEqual(policy('typesafe'), expect('api.typesafe.ai'))
  assert.deepEqual(policy('openai-compatible', 'http://10.0.0.5:8080/v1'), {
    ...expect('10.0.0.5'),
    protocols: ['http'],
    ports: [8080],
  })
})

test('decision egress: a redirect is never followed, and a private address needs the switch', async () => {
  const elsewhere = await startDecisionServer(() => ({ body: logprobsAnswer([['A', 1]]) }))
  const api = await startDecisionServer(() => ({
    status: 307,
    headers: { location: `${elsewhere.origin}/v1/chat/completions` },
  }))
  try {
    for (const vendor of ['openai-compatible', 'openai'] as const) {
      const spec =
        vendor === 'openai'
          ? vendorSpec('openai', api.base.openai)
          : {
              providerType: vendor,
              model: 'm',
              baseURL: api.base[vendor],
              allowPrivateNetwork: true,
            }
      const outcome = await askDecisionModel(
        resolveDecisionModel(spec) as IDecisionModel,
        replanQuestion,
      )
      assert.equal(outcome.reason, 'error', vendor)
    }
    assert.equal(elsewhere.requests.length, 0, 'the redirect target was never requested')

    // Loopback without allowPrivateNetwork: refused before anything is sent.
    const before = api.requests.length
    for (const spec of [
      { providerType: 'openai-compatible', model: 'm', baseURL: api.base['openai-compatible'] },
      { ...vendorSpec('openrouter', api.base.openrouter), allowPrivateNetwork: false },
    ] as IDecisionModelSpec[]) {
      const outcome = await askDecisionModel(
        resolveDecisionModel(spec) as IDecisionModel,
        replanQuestion,
      )
      assert.equal(outcome.reason, 'error')
      assert.match(outcome.error ?? '', /egress denied/)
    }
    assert.equal(api.requests.length, before, 'nothing reached the server')
  } finally {
    await api.close()
    await elsewhere.close()
  }
})

test('decision egress: an answer bigger than an answer is refused', async () => {
  const api = await startDecisionServer(() => ({
    body: { ...(logprobsAnswer([['A', 1]]) as object), padding: 'x'.repeat(1_100_000) },
  }))
  try {
    const outcome = await askDecisionModel(
      logprobsModel(api.base['openai-compatible']),
      replanQuestion,
    )
    assert.equal(outcome.reason, 'error')
  } finally {
    await api.close()
  }
})

// ── the spec's checks ────────────────────────────────────────────────────────

test('decision spec: a spec that cannot work is refused at createAgent', async () => {
  const throws = (spec: unknown, re: RegExp) =>
    assert.throws(() => resolveDecisionModel(spec as IDecisionModelSpec), re)
  throws({ providerType: 'anthropic', model: 'claude-haiku-4-5', apiKey: KEY }, /unknown provider/)
  throws({ providerType: 'openai', model: '', apiKey: KEY }, /`model` is required/)
  throws({ providerType: 'openai-compatible', model: 'm' }, /needs a baseURL/)
  throws({ providerType: 'google', model: 'gemini-decision-1' }, /needs an apiKey/)
  throws({ providerType: 'openai', model: 'm', apiKey: KEY, baseURL: 'ftp://x' }, /http\(s\)/)
  throws({ providerType: 'openai', model: 'm', apiKey: KEY, baseURL: 'nope' }, /not a URL/)
  throws({ answer: 42 }, /expected an object with `decide`/)
  assert.equal(resolveDecisionModel(undefined), undefined)
  const mine: IDecisionModel = { decide: async () => ({ choice: 'a', confidence: 1 }) }
  assert.equal(resolveDecisionModel(mine), mine)
  // The same spec object is one model.
  const spec: IDecisionModelSpec = { providerType: 'openai', model: 'm', apiKey: KEY }
  assert.equal(resolveDecisionModel(spec), resolveDecisionModel(spec))
  await assert.rejects(
    createAgent({
      clientName: 'decision',
      providerType: 'openai-compatible',
      baseURL: 'http://127.0.0.1:9/v1',
      apiKey: 'x',
      model: 'scripted',
      mcpServers: {},
      logLevel: 'none',
      maxIterations: 2,
      maxStepsPerTask: 2,
      decisionModel: { providerType: 'openai-compatible', model: 'm' },
    } as IAgentConfig),
    /needs a baseURL/,
  )
})

// ── through the agent ────────────────────────────────────────────────────────

const stageOf = (req: IChatRequest): string => {
  const system = systemOf(req)
  if (system.includes('You are the Planner')) return 'planner'
  if (system.includes('You are the Replanner')) return 'replanner'
  if (system.includes('You are the Executor')) return 'executor'
  return 'other'
}

const runAgentWith = async (decisionReply: () => IReply) => {
  const plan = JSON.stringify({
    thought: 'Three steps.',
    steps: ['s1', 's2', 's3'].map((id) => ({
      id,
      description: `Step ${id}`,
      expectedOutcome: `${id} done`,
      suggestedTools: [],
    })),
  })
  const llm = await startLocalOpenAI((req) => {
    switch (stageOf(req)) {
      case 'planner':
        return { text: plan }
      case 'replanner':
        return { text: JSON.stringify({ mode: 'continue', reason: 'on track' }) }
      case 'executor':
        return { text: 'did it' }
      default:
        return { text: 'All done.' }
    }
  })
  const decisions = await startDecisionServer(decisionReply)
  let agent: IAgent | undefined
  try {
    const config: IAgentConfig = {
      clientName: 'decision',
      providerType: 'openai-compatible',
      baseURL: llm.baseURL,
      apiKey: 'not-a-real-key',
      model: 'scripted',
      mcpServers: {},
      maxIterations: 6,
      maxStepsPerTask: 3,
      replanAfter: 'always',
      llmMaxRetries: 0,
      logLevel: 'none',
      decisionModel: {
        providerType: 'openai-compatible',
        model: 'local-small',
        baseURL: decisions.base['openai-compatible'],
        allowPrivateNetwork: true,
      },
    }
    agent = await createAgent(config)
    const events: AgentEvent[] = []
    const result = await agent.run({ input: 'Do three things', onEvent: (e) => events.push(e) })
    const replanner = llm.requests.filter((r) => stageOf(r) === 'replanner').length
    return { events, result, replanner, decisionRequests: decisions.requests.length }
  } finally {
    await agent?.close().catch(() => {})
    await llm.close()
    await decisions.close()
  }
}

test('decision spec through the agent: a confident server replaces the replanner, an unsure one does not', async () => {
  const sure = await runAgentWith(() => ({
    body: logprobsAnswer([
      ['A', 0.97],
      ['B', 0.03],
    ]),
  }))
  const decided = sure.events.filter((e) => e.type === 'decision')
  assert.equal(decided.length, 2)
  assert.ok(
    decided.every(
      (d) => d.type === 'decision' && d.accepted && d.model === 'openai-compatible:local-small',
    ),
  )
  assert.equal(sure.replanner, 0, 'the replanner was never called')
  assert.equal(sure.result.usage.decisionCalls, 2)

  const unsure = await runAgentWith(() => ({
    body: logprobsAnswer([
      ['A', 0.5],
      ['B', 0.5],
    ]),
  }))
  const fell = unsure.events.filter((e) => e.type === 'decision')
  assert.ok(
    fell.every((d) => d.type === 'decision' && !d.accepted && d.reason === 'low-confidence'),
  )
  assert.equal(unsure.replanner, 2, 'the replanner ran as without a decision model')
})

test('decision spec in one line: <provider>:<model>, and your own server by URL#model', () => {
  assert.deepEqual(parseDecisionModelSpec('google:gemini-decision-1'), {
    providerType: 'google',
    model: 'gemini-decision-1',
  })
  assert.deepEqual(parseDecisionModelSpec(' openrouter:typesafe/jev-1.13 '), {
    providerType: 'openrouter',
    model: 'typesafe/jev-1.13',
  })
  assert.deepEqual(parseDecisionModelSpec('typesafe:jev-latest'), {
    providerType: 'typesafe',
    model: 'jev-latest',
  })
  assert.deepEqual(
    parseDecisionModelSpec('openai-compatible:http://127.0.0.1:8080/v1#qwen3-0.6b'),
    {
      providerType: 'openai-compatible',
      model: 'qwen3-0.6b',
      baseURL: 'http://127.0.0.1:8080/v1',
    },
  )
  for (const bad of [
    'gemini-decision-1',
    'anthropic:claude-haiku-4-5',
    'openai:',
    'openai-compatible:http://127.0.0.1:8080/v1',
    'openai-compatible:#m',
    'openai-compatible:ftp://x#m',
  ]) {
    assert.throws(() => parseDecisionModelSpec(bad), /decision model|http\(s\)/, bad)
  }
})
