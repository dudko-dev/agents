import assert from 'node:assert/strict'
import test from 'node:test'
import {
  askDecisionModel,
  decisionEgressPolicy,
  DECISION_PROVIDERS,
  MemoryCredentialStore,
  resolveDecisionModel,
  type IDecisionModel,
  type IDecisionModelSpec,
  type IDecisionQuestion,
} from '../dist/index.js'
import {
  DECISION_PATHS,
  logprobsAnswer,
  plainAnswer,
  startDecisionServer,
  vendorAnswer,
  type IReply,
} from './helpers/decision-servers.ts'

// The decision-model specs a page can use: Google's, OpenAI's and OpenRouter's Decisions APIs
// (each answers a browser's preflight) and an OpenAI-compatible server of yours read through
// token logprobs. Each against a local imitation of its documented answer
// (`tests/helpers/decision-servers.ts`, the same file as the Node package's), the key from the
// CredentialStore, the request through the guarded fetch pinned to the API's host. The logprobs
// adapter itself (`src/decision-logprobs.ts`, a byte-for-byte copy) is tested case by case in
// packages/agent/tests/decision-provider.test.ts. No real API, no key.

const KEY = 'zq-decision-providers-test-key-zq'
const REF = 'decision-key'
const vault = () => new MemoryCredentialStore({ [REF]: KEY })

const question: IDecisionQuestion = {
  id: 'replan',
  prompt: 'What next?',
  options: [{ id: 'continue', description: 'carry on' }, { id: 'finish' }, { id: 'revise' }],
  context: 'the plan and the results',
}

const MODEL = {
  google: 'gemini-decision-1',
  openai: 'gpt-6-luna',
  openrouter: 'typesafe/jev-1.13',
} as const

type Cloud = keyof typeof MODEL

const spec = (vendor: Cloud, baseURL: string, extra: Partial<IDecisionModelSpec> = {}) =>
  ({
    providerType: vendor,
    model: MODEL[vendor],
    credentialRef: REF,
    baseURL,
    allowPrivateNetwork: true,
    ...extra,
  }) as IDecisionModelSpec

test('decision providers: the four a page can call; TypeSafe and Anthropic are not among them', () => {
  assert.deepEqual([...DECISION_PROVIDERS], ['google', 'openai', 'openrouter', 'openai-compatible'])
})

for (const vendor of ['google', 'openai', 'openrouter'] as const) {
  test(`decision ${vendor}: the documented request with the key from the vault, and its fallbacks`, async () => {
    const replies: [string, IReply, string | undefined][] = [
      [
        'sure',
        { body: vendorAnswer(vendor, { continue: 0.93, finish: 0.05, revise: 0.02 }) },
        undefined,
      ],
      [
        'unsure',
        { body: vendorAnswer(vendor, { continue: 0.5, finish: 0.45, revise: 0.05 }) },
        'low-confidence',
      ],
      ['an error', { status: 500, body: { error: { message: 'down' } } }, 'error'],
    ]
    for (const [name, reply, reason] of replies) {
      const api = await startDecisionServer(() => reply)
      try {
        const model = (await resolveDecisionModel(
          spec(vendor, api.base[vendor]),
          vault(),
        )) as IDecisionModel
        assert.equal(model.name, `${vendor}:${MODEL[vendor]}`)
        const outcome = await askDecisionModel(model, question)
        assert.equal(outcome.accepted, reason === undefined, `${vendor} ${name}`)
        if (reason) assert.equal(outcome.reason, reason, `${vendor} ${name}`)
        else assert.equal(outcome.confidence, 0.93)
        assert.equal(api.requests.length, 1, 'one request, no retry')
        const req = api.requests[0]
        assert.equal(req.path, DECISION_PATHS[vendor])
        assert.equal(req.method, 'POST')
        assert.equal(
          vendor === 'google' ? req.headers['x-goog-api-key'] : req.headers.authorization,
          vendor === 'google' ? KEY : `Bearer ${KEY}`,
        )
        assert.equal(req.headers.cookie, undefined)
        assert.doesNotMatch(JSON.stringify(outcome), new RegExp(KEY))
      } finally {
        await api.close()
      }
    }
  })
}

test('decision openai-compatible: logprobs from your server, a server without them said once', async () => {
  let withLogprobs = true
  const api = await startDecisionServer(() => ({
    body: withLogprobs
      ? logprobsAnswer([
          ['B', 0.9],
          ['A', 0.1],
        ])
      : plainAnswer('B'),
  }))
  try {
    const model = (await resolveDecisionModel({
      providerType: 'openai-compatible',
      model: 'local-small',
      baseURL: api.base['openai-compatible'],
      allowPrivateNetwork: true,
    })) as IDecisionModel
    const outcome = await askDecisionModel(model, question)
    assert.equal(outcome.accepted, true)
    assert.equal(outcome.choice, 'finish')
    assert.equal(api.requests[0].path, DECISION_PATHS['openai-compatible'])
    assert.equal(api.requests[0].headers.authorization, undefined, 'a local server is sent no key')

    withLogprobs = false
    const none = await askDecisionModel(model, question)
    assert.equal(none.reason, 'error')
    assert.match(none.error ?? '', /without logprobs/)
    await askDecisionModel(model, question)
    assert.equal(api.requests.length, 2, 'not asked again')

    // With a key in the vault (a hosted OpenAI-compatible API).
    withLogprobs = true
    const keyed = (await resolveDecisionModel(
      {
        providerType: 'openai-compatible',
        model: 'm',
        baseURL: api.base['openai-compatible'],
        credentialRef: REF,
        allowPrivateNetwork: true,
      },
      vault(),
    )) as IDecisionModel
    await askDecisionModel(keyed, question)
    assert.equal(api.requests.at(-1)?.headers.authorization, `Bearer ${KEY}`)
  } finally {
    await api.close()
  }
})

test('decision egress: each API by its exact host, POST only, no redirect, loopback only on request', async () => {
  const policy = (providerType: IDecisionModelSpec['providerType'], baseURL?: string) =>
    decisionEgressPolicy({
      providerType,
      model: 'm',
      credentialRef: REF,
      ...(baseURL ? { baseURL } : {}),
    })
  const expect = (host: string) => ({
    allow: [host],
    protocols: ['https'],
    ports: [443],
    methods: ['POST'],
    allowPrivateNetwork: false,
    followRedirects: false,
    maxResponseBytes: 1_000_000,
    timeoutMs: 15_000,
  })
  assert.deepEqual(policy('google'), expect('generativelanguage.googleapis.com'))
  assert.deepEqual(policy('openai'), expect('api.openai.com'))
  assert.deepEqual(policy('openrouter'), expect('openrouter.ai'))
  assert.deepEqual(policy('openai-compatible', 'http://127.0.0.1:8080/v1'), {
    ...expect('127.0.0.1'),
    protocols: ['http'],
    ports: [8080],
  })

  const elsewhere = await startDecisionServer(() => ({ body: logprobsAnswer([['A', 1]]) }))
  const api = await startDecisionServer(() => ({
    status: 307,
    headers: { location: `${elsewhere.origin}/v1/chat/completions` },
  }))
  try {
    for (const s of [
      spec('openrouter', api.base.openrouter),
      {
        providerType: 'openai-compatible',
        model: 'm',
        baseURL: api.base.openai,
        allowPrivateNetwork: true,
      },
    ] as IDecisionModelSpec[]) {
      const outcome = await askDecisionModel(
        (await resolveDecisionModel(s, vault())) as IDecisionModel,
        question,
      )
      assert.equal(outcome.reason, 'error')
    }
    assert.equal(elsewhere.requests.length, 0, 'the redirect target was never requested')
    const before = api.requests.length
    for (const s of [
      spec('openai', api.base.openai, { allowPrivateNetwork: false }),
      {
        providerType: 'openai-compatible',
        model: 'm',
        baseURL: api.base.openai,
      } as IDecisionModelSpec,
    ]) {
      const outcome = await askDecisionModel(
        (await resolveDecisionModel(s, vault())) as IDecisionModel,
        question,
      )
      assert.equal(outcome.reason, 'error')
    }
    assert.equal(api.requests.length, before, 'loopback refused before anything was sent')
  } finally {
    await api.close()
    await elsewhere.close()
  }
})

test('decision spec: what cannot work is refused early', async () => {
  const rejects = (s: unknown, re: RegExp) =>
    assert.rejects(resolveDecisionModel(s as IDecisionModelSpec, vault()), re)
  await rejects({ providerType: 'openai-compatible', model: 'm' }, /needs a baseURL/)
  await rejects({ providerType: 'openai', model: 'gpt-6-luna' }, /needs a credentialRef/)
  await rejects(
    { providerType: 'openrouter', model: 'x', credentialRef: 'missing' },
    /no API key found/,
  )
  await rejects({ providerType: 'anthropic', model: 'x', credentialRef: REF }, /unknown provider/)
  await rejects(
    { providerType: 'typesafe', model: 'jev-latest', credentialRef: REF },
    /unknown provider/,
  )
  await rejects(
    { providerType: 'openai', model: 'm', apiKey: KEY },
    /never written into the config/,
  )
})
