import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { APICallError, RetryError, generateText } from 'ai'
import { describeUnavailable } from '../src/agent/use-unavailable.ts'
import { ProviderError } from '../src/providers/errors.ts'
import { providerMarker, toUserError } from '../src/providers/user-error.ts'
import { ModelUnavailableError, watchModel } from '../src/models/watch.ts'
import { pickTiers } from '../src/models/tiers.ts'
import { describeFailure, failedCallOf, isModelUnavailable } from '../src/providers/unavailable.ts'
import type { ModelInfo, ProviderId } from '../src/providers/types.ts'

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

  test('every provider has shapes on both sides', () => {
    for (const p of ['google', 'openai', 'anthropic', 'openrouter', 'cloudflare'] as const) {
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
    for (const p of ['google', 'openai', 'anthropic', 'openrouter', 'cloudflare'] as const) {
      assert.equal(isModelUnavailable(p, network), false, p)
      assert.equal(isModelUnavailable(p, new TypeError('Failed to fetch')), false, p)
    }
  })

  test('a 401 is a wrong key on every provider, whatever its body says', () => {
    const body = {
      error: { type: 'not_found_error', code: 'model_not_found', status: 'NOT_FOUND' },
    }
    for (const p of ['google', 'openai', 'anthropic', 'openrouter', 'cloudflare'] as const) {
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

describe('what the chat says', () => {
  const models: ModelInfo[] = [
    { id: 'pro', label: 'Gemini Pro', tools: true },
    { id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro Preview', tools: true },
    { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', tools: true },
    { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite', tools: true },
  ]
  const picks = pickTiers('google', models)!

  test('the model by its label, with the tiers it plays', () => {
    assert.equal(picks.smart.model.id, 'gemini-3.1-pro-preview')
    assert.deepEqual(describeUnavailable(['gemini-3.1-pro-preview'], picks), [
      { id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro Preview', tiers: ['smart'] },
    ])
  })

  test('each model once; an id the picks do not know keeps its id', () => {
    assert.deepEqual(describeUnavailable(['x', 'x'], picks), [{ id: 'x', label: 'x', tiers: [] }])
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
    assert.equal(toUserError('[provider cloudflare no-answer]').key, 'err.cloudflare')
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
