import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { APICallError, RetryError, generateText } from 'ai'
import {
  describeUnavailable,
  noteRun,
  notesOfChat,
  runNotes,
  type ModelFailure,
} from '../src/agent/use-unavailable.ts'
import { createAppRuns, type EndedRun } from '../src/agent/runs.ts'
import type { AgentEvent } from '@dudko.dev/agent-web'
import { ProviderError } from '../src/providers/errors.ts'
import { requestJson } from '../src/providers/http.ts'
import { providerMarker, toUserError } from '../src/providers/user-error.ts'
import { ModelUnavailableError, watchModel, withSuccessor } from '../src/models/watch.ts'
import { providerPicks } from '../src/models/rank.ts'
import { describeFailure, failedCallOf, isModelUnavailable } from '../src/providers/unavailable.ts'
import {
  PROVIDER_IDS,
  isOnDeviceProvider,
  type ModelInfo,
  type ProviderId,
} from '../src/providers/types.ts'

/**
 * "This model is not available to this key": the provider's error shapes (the documented ones,
 * `fixtures/model-errors.json`) that say so, the ones that must not (a rate limit with a limit, a
 * wrong key, an overloaded provider, a network failure), and what the app does with it.
 */

interface Shape {
  provider: ProviderId
  case: string
  statusCode: number
  body: unknown
}
const SHAPES = JSON.parse(
  readFileSync(new URL('./fixtures/model-errors.json', import.meta.url), 'utf8'),
) as { unavailable: Shape[]; other: Shape[] }

/** The error the AI SDK throws for that answer (its own class, as a provider package builds it). */
const apiError = (s: Shape) =>
  new APICallError({
    message: 'failed',
    url: 'https://provider.example/v1/x',
    requestBodyValues: {},
    statusCode: s.statusCode,
    responseHeaders: {},
    responseBody: JSON.stringify(s.body),
    data: s.body,
  })

describe('the classifier', () => {
  for (const s of SHAPES.unavailable) {
    test(`${s.provider}: ${s.case} → not available to this key`, () => {
      assert.equal(isModelUnavailable(s.provider, apiError(s)), true)
    })
  }
  for (const s of SHAPES.other) {
    test(`${s.provider}: ${s.case} → something else`, () => {
      assert.equal(isModelUnavailable(s.provider, apiError(s)), false)
    })
  }

  test('a model on this device is never "not available to this key"', () => {
    for (const s of SHAPES.unavailable)
      assert.equal(isModelUnavailable('webllm', apiError({ ...s, provider: 'webllm' })), false)
  })
  test('every provider has shapes on both sides', () => {
    // A local provider makes no call a key could be refused on: nothing is "not available to this
    // key" there (`providers/webllm.ts`: `isUnavailable` is always false - pinned below).
    for (const p of PROVIDER_IDS.filter((id) => !isOnDeviceProvider(id))) {
      assert.ok(
        SHAPES.unavailable.some((s) => s.provider === p),
        `${p} positive`,
      )
      assert.ok(
        SHAPES.other.some((s) => s.provider === p),
        `${p} negative`,
      )
    }
  })

  test('a network failure (no answer) is never "unavailable", for any provider', () => {
    const network = new APICallError({
      message: 'Cannot connect to API: Failed to fetch',
      url: 'https://provider.example/v1/x',
      requestBodyValues: {},
      cause: new TypeError('Failed to fetch'),
      isRetryable: true,
    })
    for (const p of PROVIDER_IDS) {
      assert.equal(isModelUnavailable(p, network), false, p)
      assert.equal(isModelUnavailable(p, new TypeError('Failed to fetch')), false, p)
    }
  })

  test('a 401 is a wrong key on every provider, whatever its body says', () => {
    const body = {
      error: { type: 'not_found_error', code: 'model_not_found', status: 'NOT_FOUND' },
    }
    for (const p of PROVIDER_IDS) {
      assert.equal(
        isModelUnavailable(p, apiError({ provider: p, case: '', statusCode: 401, body })),
        false,
        p,
      )
    }
  })

  test("found inside the SDK's RetryError and in a cause", () => {
    const zero = SHAPES.unavailable[0]
    const retry = new RetryError({
      message: 'Failed after 3 attempts',
      reason: 'maxRetriesExceeded',
      errors: [apiError(zero)],
    })
    assert.equal(isModelUnavailable('google', retry), true)
    assert.equal(isModelUnavailable('google', new Error('x', { cause: apiError(zero) })), true)
    assert.equal(failedCallOf(new Error('no call')), undefined)
  })

  test("the description is the status and the provider's code word, never its message", () => {
    const zero = SHAPES.unavailable[0]
    assert.equal(describeFailure(apiError(zero)), '429 RESOURCE_EXHAUSTED')
    // Google's messages can quote the key: none of the text goes into the error.
    const quoting = {
      ...zero,
      body: {
        error: {
          code: 403,
          message: "Consumer 'api_key:AIza-placeholder'",
          status: 'PERMISSION_DENIED',
        },
      },
      statusCode: 403,
    }
    assert.doesNotMatch(describeFailure(apiError(quoting)), /AIza/)
    // Even a message that is one word (a bare key, say) never stands in for the code word.
    const bare = {
      ...quoting,
      body: { error: { code: 403, message: 'AIza-placeholder', status: 'PERMISSION_DENIED' } },
    }
    assert.equal(describeFailure(apiError(bare)), '403 PERMISSION_DENIED')
  })
})

/** A language model that answers with `fail` (a provider's HTTP error) and counts its calls. */
const failing = (fail: () => unknown) => {
  const model = {
    specificationVersion: 'v4' as const,
    provider: 'google.generative-ai',
    modelId: 'gemini-3.1-pro-preview',
    supportedUrls: {},
    calls: 0,
    async doGenerate(): Promise<never> {
      model.calls++
      throw fail()
    },
    async doStream(): Promise<never> {
      model.calls++
      throw fail()
    },
  }
  return model
}

describe('the watched model', () => {
  test('"not available" is reported once and not retried by the SDK (it would only be refused again)', async () => {
    const zero = SHAPES.unavailable[0]
    const inner = failing(() => apiError(zero))
    const seen: string[] = []
    const model = watchModel(inner as never, 'google', 'gemini-3.1-pro-preview', (id) =>
      seen.push(id),
    )
    await assert.rejects(
      generateText({ model, prompt: 'hi', maxRetries: 2 }),
      (err: unknown) =>
        err instanceof ModelUnavailableError &&
        err.modelId === 'gemini-3.1-pro-preview' &&
        /not available with this key \[provider google 429 RESOURCE_EXHAUSTED\]/.test(err.message),
    )
    assert.equal(inner.calls, 1)
    assert.deepEqual(seen, ['gemini-3.1-pro-preview'])
  })

  test('an ordinary rate limit passes through untouched: the SDK retries it as before', async () => {
    const limited = SHAPES.other.find((s) => s.provider === 'google' && s.statusCode === 429)!
    const inner = failing(() => apiError(limited))
    const seen: string[] = []
    const model = watchModel(inner as never, 'google', 'gemini-3.8-flash', (id) => seen.push(id))
    await assert.rejects(
      generateText({ model, prompt: 'hi', maxRetries: 1 }),
      (err: unknown) => !(err instanceof ModelUnavailableError),
    )
    assert.equal(inner.calls, 2)
    assert.deepEqual(seen, [])
  })
})

describe('a model that is gone, with a successor', () => {
  const retired = SHAPES.unavailable.find((s) => s.case.startsWith('Workers AI 5028 on /compat'))!
  /** A model that answers its own name. */
  const answering = (modelId: string) => ({
    specificationVersion: 'v4' as const,
    provider: 'cloudflare-gateway.chat',
    modelId,
    supportedUrls: {},
    calls: 0,
    async doGenerate() {
      this.calls++
      return {
        content: [{ type: 'text' as const, text: modelId }],
        finishReason: { unified: 'stop' as const, raw: 'stop' },
        usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
        warnings: [],
      }
    },
  })
  const watched = (inner: unknown, seen: [string, boolean][]) =>
    watchModel(inner as never, 'cloudflare-gateway', 'old', (id, gone) => seen.push([id, gone]))

  test('the call goes on with the next model, and so does every later one', async () => {
    const inner = failing(() => apiError(retired))
    const next = answering('new')
    const seen: [string, boolean][] = []
    let asked = 0
    const model = withSuccessor(watched(inner, seen), async () => {
      asked++
      return next as never
    })
    assert.equal((await generateText({ model, prompt: 'hi' })).text, 'new')
    assert.equal((await generateText({ model, prompt: 'again' })).text, 'new')
    assert.deepEqual([inner.calls, next.calls, asked], [1, 2, 1])
    assert.deepEqual(seen, [['old', true]])
  })

  test('with no successor the failure stands; another failure never asks for one', async () => {
    const seen: [string, boolean][] = []
    const none = withSuccessor(
      watched(
        failing(() => apiError(retired)),
        seen,
      ),
      async () => {
        return undefined
      },
    )
    await assert.rejects(
      generateText({ model: none, prompt: 'hi' }),
      (err: unknown) => err instanceof ModelUnavailableError && err.gone,
    )
    const unknown = SHAPES.unavailable.find((s) => s.case.startsWith('AiGatewayError 2008'))!
    let asked = 0
    const other = withSuccessor(
      watched(
        failing(() => apiError(unknown)),
        seen,
      ),
      async () => {
        asked++
        return answering('new') as never
      },
    )
    await assert.rejects(
      generateText({ model: other, prompt: 'hi' }),
      (err: unknown) => err instanceof ModelUnavailableError && !err.gone,
    )
    assert.equal(asked, 0)
  })

  const gated = {
    provider: 'cloudflare-gateway' as const,
    case: '',
    statusCode: 403,
    body: {
      name: 'AiError',
      internalCode: 5016,
      httpCode: 403,
      message:
        "AiError: Model Agreement: Prior to using this model, you must submit the prompt 'agree'.",
    },
  }
  /** As a model Auto picked, or one the person did, with what it reports. */
  const run = async (
    auto: boolean,
    next: () => Promise<never | undefined>,
    body: unknown = gated.body,
  ) => {
    const seen: [string, boolean][] = []
    const refused: string[] = []
    const one = watchModel(
      failing(() => apiError({ ...gated, body })) as never,
      'cloudflare-gateway',
      'old',
      (id, gone) => seen.push([id, gone]),
      (r) => refused.push(r),
      auto,
    )
    const model = auto ? withSuccessor(one, next) : one
    const result = await generateText({ model, prompt: 'hi', maxRetries: 0 }).then(
      (r) => r.text,
      (err: unknown) => err,
    )
    return { result, seen, refused }
  }

  test('a licence not accepted (5016): Auto goes on with the next, as with a gone one', async () => {
    const next = answering('new')
    const { result, seen, refused } = await run(true, async () => next as never)
    assert.equal(result, 'new')
    assert.deepEqual([seen, refused], [[['old', true]], []])
  })

  test('with none to go on with, or picked by hand, it is refused in the gateway’s words', async () => {
    for (const auto of [true, false]) {
      const { result, seen, refused } = await run(auto, async () => undefined)
      assert.ok(APICallError.isInstance(result), String(auto))
      assert.equal(result.statusCode, 403)
      assert.match(result.message, /^\[provider cloudflare-gateway 403\] \[said "AiError: Model Ag/)
      // By hand: nothing marked, the key's refusal reported as before.
      assert.deepEqual(seen, auto ? [['old', true]] : [])
      assert.deepEqual(refused, auto ? [] : ['refused'])
    }
  })

  test('a 403 without the code or the words is the key’s refusal: nothing is replaced', async () => {
    let asked = 0
    const { result, seen, refused } = await run(
      true,
      async () => {
        asked++
        return answering('new') as never
      },
      { error: [{ code: 2009, message: 'Unauthorized' }], name: 'AiGatewayError' },
    )
    assert.ok(APICallError.isInstance(result))
    assert.deepEqual([asked, seen, refused], [0, [], ['refused']])
  })
})

describe('what the chat says', () => {
  const models: ModelInfo[] = [
    { id: 'pro', label: 'Gemini Pro', tools: true },
    { id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro Preview', tools: true },
    { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', tools: true },
    { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite', tools: true },
  ]
  const picks = providerPicks('google', models)!

  test('the model by its label, with the roles it plays, on its provider, and why', () => {
    assert.equal(picks.smart.model.id, 'gemini-3.1-pro-preview')
    assert.deepEqual(
      describeUnavailable(
        [{ provider: 'google', id: 'gemini-3.1-pro-preview', kind: 'unavailable' }],
        picks,
      ),
      [
        {
          provider: 'google',
          id: 'gemini-3.1-pro-preview',
          label: 'Gemini 3.1 Pro Preview',
          kind: 'unavailable',
          tiers: ['smart'],
          helpers: [],
        },
      ],
    )
  })

  test('each model once per kind; an id the picks do not know keeps its id', () => {
    const x = { provider: 'google' as const, id: 'x', kind: 'unavailable' as const }
    assert.deepEqual(describeUnavailable([x, x], picks), [
      { provider: 'google', id: 'x', label: 'x', kind: 'unavailable', tiers: [], helpers: [] },
    ])
  })

  test("a role is matched by provider AND id: the same id on another provider is not that role's", () => {
    const [failure] = describeUnavailable(
      [{ provider: 'qwen', id: 'gemini-3.1-pro-preview', kind: 'no-balance' }],
      picks,
    )
    assert.deepEqual(failure.tiers, [])
    assert.equal(failure.kind, 'no-balance')
  })

  test("a helper's model that plays no role is named by its profile", () => {
    const [failure] = describeUnavailable(
      [{ provider: 'anthropic', id: 'claude-opus-5-5', kind: 'refused' }],
      picks,
      [
        {
          name: 'claude',
          provider: 'anthropic',
          model: { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
        },
      ],
    )
    assert.deepEqual(
      [failure.label, failure.helpers, failure.tiers],
      ['Claude Opus 5.5', ['claude'], []],
    )
  })
})

describe('a refusal of the balance or the key is reported, per model, and goes on as before', () => {
  const run = async (provider: ProviderId, statusCode: number, body: unknown) => {
    const inner = failing(() => apiError({ provider, case: '', statusCode, body }))
    const refused: string[] = []
    const unavailable: string[] = []
    const model = watchModel(
      inner as never,
      provider,
      'm',
      (id) => unavailable.push(id),
      (r) => refused.push(r),
    )
    const err = await generateText({ model, prompt: 'hi', maxRetries: 0 }).catch((e) => e)
    return { err, refused, unavailable }
  }
  test('DeepSeek 402, Qwen 400 Arrearage, Kimi 429 quota: no-balance', async () => {
    for (const [provider, status, body] of [
      ['deepseek', 402, { error: { message: 'Insufficient Balance', type: 'unknown_error' } }],
      ['qwen', 400, { error: { code: 'Arrearage', message: 'Access denied' } }],
      [
        'kimi',
        429,
        { error: { type: 'exceeded_current_quota_error', message: 'Your account is suspended' } },
      ],
    ] as const) {
      const { err, refused, unavailable } = await run(provider, status, body)
      assert.deepEqual(refused, ['no-balance'], provider)
      assert.deepEqual(unavailable, [], provider)
      assert.ok(APICallError.isInstance(err), provider)
    }
  })
  test('401 / 403: the key refused; a 429 rate limit and a 503 are not reported', async () => {
    const google401 = await run('google', 401, { error: { code: 401, status: 'UNAUTHENTICATED' } })
    assert.deepEqual(google401.refused, ['refused'])
    const openai403 = await run('openai', 403, { error: { message: 'no', type: 'x' } })
    assert.deepEqual(openai403.refused, ['refused'])
    const limited = await run('google', 429, {
      error: { code: 429, status: 'RESOURCE_EXHAUSTED' },
    })
    assert.deepEqual(limited.refused, [])
    const busy = await run('google', 503, { error: { code: 503, status: 'UNAVAILABLE' } })
    assert.deepEqual(busy.refused, [])
  })
})

describe("errors in words, never the provider's text", () => {
  const quoting = {
    provider: 'google' as const,
    case: '',
    statusCode: 401,
    body: {
      error: {
        code: 401,
        message: 'API key not valid. Please pass a valid API key. AIza-placeholder-key',
        status: 'UNAUTHENTICATED',
      },
    },
  }

  test('a model call that fails is rethrown with the marker: status and retryability kept, the text gone', async () => {
    const inner = failing(() => apiError(quoting))
    const model = watchModel(inner as never, 'google', 'gemini-3.8-flash', () => {})
    await assert.rejects(generateText({ model, prompt: 'hi', maxRetries: 0 }), (err: unknown) => {
      assert.ok(APICallError.isInstance(err))
      assert.equal(err.statusCode, 401)
      assert.equal(err.message, '[provider google 401 UNAUTHENTICATED]')
      assert.equal(err.responseBody, undefined)
      assert.doesNotMatch(JSON.stringify({ ...err, message: err.message }), /AIza|not valid/)
      return true
    })
    // A 503 stays retryable: the SDK retries it as before.
    const busy = failing(() =>
      apiError({
        ...quoting,
        statusCode: 503,
        body: { error: { code: 503, status: 'UNAVAILABLE' } },
      }),
    )
    await assert.rejects(
      generateText({
        model: watchModel(busy as never, 'google', 'x', () => {}),
        prompt: 'hi',
        maxRetries: 1,
      }),
    )
    assert.equal(busy.calls, 2)
  })

  test('toUserError: a marker by its status, no answer as the provider says it, anything else as the generic sentence', () => {
    assert.deepEqual(toUserError(`Error: ${providerMarker('google', apiError(quoting))}`), {
      key: 'err.unauthorized',
      params: { status: 401 },
    })
    assert.deepEqual(
      toUserError('Failed after 3 attempts. Last error: [provider openai 429 rate_limit_exceeded]'),
      {
        key: 'err.rateLimited',
        params: { status: 429 },
      },
    )
    // A chat saved while the app still offered Cloudflare: its marker is read as any no-answer.
    assert.equal(toUserError('[provider cloudflare no-answer]').key, 'err.network')
    assert.equal(toUserError('[provider google no-answer]').key, 'err.network')
    assert.equal(toUserError('Error: API key not valid. AIza-placeholder-key').key, 'err.run')
    assert.equal(toUserError(new Error('anything')).key, 'err.run')
    // Nothing of the input travels on, not even as a parameter the sentence does not use.
    for (const input of [
      'Error: API key not valid. AIza-placeholder-key',
      '[provider google 401 UNAUTHENTICATED] AIza-placeholder-key',
      new Error('AIza-placeholder-key'),
    ])
      assert.doesNotMatch(JSON.stringify(toUserError(input)), /AIza|not valid/)
    assert.deepEqual(toUserError(new ProviderError('forbidden', 403)), {
      key: 'err.forbidden',
      params: { status: 403 },
    })
  })
})

describe('a key the provider does not know, said by a 400', () => {
  const ask = (status: number, body: string) =>
    requestJson(
      async () => new Response(body, { status }),
      'https://provider.test/models',
      {},
    ).then(
      () => undefined,
      (err: unknown) => err as ProviderError,
    )
  test('Google and xAI: the key, not "try again later"', async () => {
    const google = SHAPES.other.find((s) => s.case.includes('API_KEY_INVALID'))!
    assert.equal((await ask(400, JSON.stringify(google.body)))?.code, 'unauthorized')
    const xai = { code: 'invalid-argument', error: 'Incorrect API key provided: x***y.' }
    assert.equal((await ask(400, JSON.stringify(xai)))?.code, 'unauthorized')
  })
  test('any other 400, or a body that is not JSON, stays what it was', async () => {
    assert.equal((await ask(400, '{"error":{"message":"bad page token"}}'))?.code, 'server')
    assert.equal((await ask(400, '<html>'))?.code, 'server')
    assert.equal((await ask(401, '{}'))?.code, 'unauthorized')
  })
})

const turn = (runId: string) => [
  { id: 'msg-1', role: 'user', runId },
  { id: 'msg-2', role: 'assistant', runId },
]

test('the notes under answers are one chat’s: message ids repeat from chat to chat', () => {
  const all = { 'a|run-1': [1], 'b|run-2': [2], 'ab|run-1': [3] }
  assert.deepEqual(notesOfChat(all, 'a', turn('run-1')), { 'msg-2': [1] })
  assert.deepEqual(notesOfChat(all, 'b', turn('run-1')), {})
  assert.deepEqual(notesOfChat(all, 'c', turn('run-1')), {})
})

describe('several runs at once: each failure goes to the chat whose run had it', () => {
  const a = { runId: 'run-a', sessionId: 'chat-a' }
  const b = { runId: 'run-b', sessionId: 'chat-b' }
  const event = (e: Record<string, unknown>) => e as unknown as AgentEvent
  const started = () => {
    const runs = createAppRuns()
    const ended: EndedRun[] = []
    runs.subscribe((e) => ended.push(e))
    for (const run of [a, b])
      runs.observe(event({ type: 'run.start', goal: 'go', runId: run.runId }), run)
    return { runs, ended }
  }
  const gone = (id: string): ModelFailure => ({ provider: 'google', id, kind: 'unavailable' })
  const search = { provider: 'openai' as const, model: 'm', kind: 'quota' as const }

  test('a failed model: the run whose error names it has it, the one that ended first not', () => {
    const { runs, ended } = started()
    const error = new ModelUnavailableError('google', 'gemini-b', 'http 404', true).message
    runs.report({ of: 'model', failure: gone('gemini-b') }, error)
    runs.observe(event({ type: 'error', phase: 'plan', error }), b)
    runs.end(a)
    runs.end(b)
    assert.deepEqual(
      ended.map((e) => [e.sessionId, e.unavailable.map((f) => f.id)]),
      [
        ['chat-a', []],
        ['chat-b', ['gemini-b']],
      ],
    )
  })

  test('a search and a picture that failed in one run’s tool or helper are that run’s', () => {
    const { runs, ended } = started()
    runs.report({ of: 'search', failure: search }, 'the search failed: quota')
    runs.report({ of: 'image', marker: '[provider google 400]' }, '[provider google 400]')
    runs.observe(
      event({
        type: 'step.tool-result',
        name: 'web_search',
        output: new Error('the search failed: quota'),
        ok: false,
      }),
      b,
    )
    // A helper of B's run.
    runs.observe(
      event({
        type: 'subagent.event',
        id: 's1',
        name: 'painter',
        event: {
          type: 'step.tool-result',
          name: 'generate_image',
          output: 'generate_image failed [provider google 400].',
          ok: false,
        },
      }),
      b,
    )
    runs.end(a)
    runs.end(b)
    assert.deepEqual(
      ended.map((e) => [e.searchFailures.length, e.imageRefusals]),
      [
        [0, []],
        [1, ['[provider google 400]']],
      ],
    )
  })

  test('a search whose error the core words itself goes to the run whose web_search failed', () => {
    const { runs, ended } = started()
    runs.report({ of: 'search', failure: search })
    const failed = { type: 'step.tool-result', name: 'web_search', output: 'x', ok: false }
    runs.observe(event(failed), a)
    runs.end(b)
    runs.end(a)
    assert.deepEqual(
      ended.map((e) => [e.sessionId, e.searchFailures.length]),
      [
        ['chat-b', 0],
        ['chat-a', 1],
      ],
    )
  })

  test('a failure no run’s error names stays with every run that was going', () => {
    const { runs, ended } = started()
    runs.report({ of: 'model', failure: gone('quiet') }, 'recovered from')
    runs.end(a)
    runs.report({ of: 'model', failure: gone('later') }, 'after A was over')
    runs.end(b)
    assert.deepEqual(
      ended.map((e) => e.unavailable.map((f) => f.id)),
      [['quiet'], ['quiet', 'later']],
    )
  })

  test('the notes: written for the run’s chat, under that run’s answer, whatever is shown', () => {
    const { runs } = started()
    runs.subscribe((e) => noteRun(e, undefined))
    const error = 'gemini-b is gone'
    runs.report({ of: 'model', failure: gone('gemini-b') }, error)
    runs.observe(event({ type: 'error', phase: 'plan', error }), b)
    runs.end(a)
    runs.end(b)
    const all = runNotes().unavailable
    assert.deepEqual(notesOfChat(all, 'chat-a', turn('run-a')), {})
    assert.deepEqual(
      notesOfChat(all, 'chat-b', turn('run-b'))['msg-2'].map((m) => m.id),
      ['gemini-b'],
    )
  })
})
