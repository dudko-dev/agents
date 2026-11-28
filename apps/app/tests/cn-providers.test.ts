import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { APICallError, generateText } from 'ai'
import { classify, isChatModel } from '../src/models/classify.ts'
import { qwenFacts } from '../src/models/families.ts'
import { pickTiers, runWindow } from '../src/models/tiers.ts'
import { readsImages } from '../src/models/image.ts'
import { watchModel } from '../src/models/watch.ts'
import { regionBaseUrl } from '../src/providers/def.ts'
import { KIMI_REGIONS } from '../src/providers/kimi.ts'
import {
  listModels,
  parseDeepSeekModels,
  parseKimiModels,
  parseQwenModels,
  type Fetch,
} from '../src/providers/listing.ts'
import { QWEN_REGIONS, qwenRequestBody } from '../src/providers/qwen.ts'
import { PROVIDERS } from '../src/providers/registry.ts'
import { codeOfAnswer, isOutOfBalance, toUserError } from '../src/providers/user-error.ts'

/**
 * DeepSeek, Qwen (Alibaba Cloud Model Studio) and Kimi (Moonshot AI): their listings on
 * recorded-shape fixtures, where a request goes for each region, the tiers picked, and their
 * documented errors in words. No test calls an API.
 */

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))

const deepseek = parseDeepSeekModels(fixture('deepseek-models.json'))
const qwen = parseQwenModels(fixture('qwen-models.json'))
const kimi = parseKimiModels(fixture('kimi-models.json'))

const fakeFetch = (body: unknown) => {
  const calls: { url: URL; init?: RequestInit }[] = []
  const fetch: Fetch = async (input, init) => {
    calls.push({ url: new URL(input), init })
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }
  return { fetch, calls }
}

const ids = (picks: ReturnType<typeof pickTiers>) =>
  picks && [picks.smart.model.id, picks.medium.model.id, picks.cheap.model.id]

describe('listings', () => {
  test('DeepSeek: names, windows and image input from the listing; a legacy name is not offered', () => {
    const flash = deepseek.find((m) => m.id === 'deepseek-flash')!
    assert.deepEqual(flash, {
      id: 'deepseek-flash',
      label: 'DeepSeek-V4.1-Flash',
      contextWindow: 1_048_576,
      tools: true,
      vision: true,
    })
    assert.equal(deepseek.find((m) => m.id === 'deepseek-v4-pro')?.vision, false)
    assert.equal(
      isChatModel(
        'deepseek',
        deepseek.find((m) => m.id === 'deepseek-v4-flash')!,
      ),
      false,
    )
    // A model that writes no text is not a chat model.
    assert.deepEqual(
      parseDeepSeekModels({ data: [{ id: 'deepseek-tts', output_modalities: ['audio'] }] }),
      [],
    )
  })

  test('Qwen: the listing has ids only - tools, windows and image input come from the family data', () => {
    const of = (id: string) => qwen.find((m) => m.id === id)!
    assert.deepEqual(of('qwen4-max'), {
      id: 'qwen4-max',
      label: 'qwen4-max',
      tools: true,
      contextWindow: 1_000_000,
      vision: true,
    })
    assert.equal(of('qwen-max').contextWindow, 128_000)
    assert.equal(of('qwen3.5-27b').contextWindow, 256_000)
    assert.equal(of('MiniMax-M2.5').contextWindow, 200_000)
    // No image input the docs name: unknown, not "no".
    assert.equal(of('qwen3.6-plus').vision, undefined)
    assert.equal(of('qwen3.7-plus').vision, true)
    // A model that cannot call tools is never one of the agent's.
    for (const id of [
      'qwen-mt-plus',
      'qwen-mt-flash',
      'qwen-long',
      'qwen-plus-character',
      'qwen3.8-omni-flash',
      'qwen3.5-omni-plus',
      'qwen-image-3.0-pro',
      'wan3.0-video',
      'text-embedding-v4',
      'qwen3.7-text-embedding',
      'qwen3-rerank',
      'qwen-audio-3.1-tts-plus',
      'decision-model',
    ]) {
      assert.equal(of(id).tools, false, id)
      assert.equal(isChatModel('qwen', of(id)), false, id)
    }
    for (const id of ['qwen3-coder-flash', 'deepseek-v4-pro-0813', 'glm-5.3', 'kimi-k3'])
      assert.equal(isChatModel('qwen', of(id)), true, id)
    assert.equal(qwenFacts('some-new-model').tools, false)
  })

  test('Kimi: the window and image input from the listing; the retiring K2 models are not offered', () => {
    assert.deepEqual(
      kimi.find((m) => m.id === 'kimi-k3.1-pro'),
      {
        id: 'kimi-k3.1-pro',
        label: 'kimi-k3.1-pro',
        contextWindow: 1_048_576,
        created: 123_000,
        tools: true,
        vision: true,
      },
    )
    assert.equal(kimi.find((m) => m.id === 'kimi-k2.7-code')?.vision, false)
    for (const id of ['kimi-k2.6', 'kimi-k2.7-code', 'moonshot-v1-8k', 'kimi-latest'])
      assert.equal(isChatModel('kimi', { id, label: id, tools: true }), false, id)
  })
})

describe('where a key check goes', () => {
  test('DeepSeek: GET api.deepseek.com/models with a Bearer key', async () => {
    const { fetch, calls } = fakeFetch(fixture('deepseek-models.json'))
    const listing = await listModels('deepseek', { apiKey: 'sk-ds' }, fetch, 1)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url.href, 'https://api.deepseek.com/models')
    assert.equal(new Headers(calls[0].init?.headers).get('authorization'), 'Bearer sk-ds')
    assert.equal(calls[0].init?.redirect, 'error')
    assert.equal(listing.models.length, 3)
  })

  test('Qwen and Kimi: the region picks the host; the key goes to that host only', async () => {
    for (const [provider, region, url] of [
      ['qwen', undefined, 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/models'],
      ['qwen', 'intl', 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/models'],
      ['qwen', 'cn', 'https://dashscope.aliyuncs.com/compatible-mode/v1/models'],
      ['kimi', undefined, 'https://api.moonshot.ai/v1/models'],
      ['kimi', 'intl', 'https://api.moonshot.ai/v1/models'],
      ['kimi', 'cn', 'https://api.moonshot.cn/v1/models'],
    ] as const) {
      const { fetch, calls } = fakeFetch({ data: [] })
      await listModels(provider, { apiKey: 'sk-x', ...(region ? { region } : {}) }, fetch)
      assert.deepEqual(
        calls.map((c) => c.url.href),
        [url],
        `${provider} ${region}`,
      )
      assert.equal(new Headers(calls[0].init?.headers).get('authorization'), 'Bearer sk-x')
      assert.equal(calls[0].init?.redirect, 'error')
    }
  })

  test('a region that is not one of the provider’s is refused where the URL is made: nothing is sent', async () => {
    for (const provider of ['qwen', 'kimi'] as const) {
      for (const region of ['us', 'CN', 'evil.example/v1', '//evil.example', 'constructor', '']) {
        const { fetch, calls } = fakeFetch({ data: [] })
        await assert.rejects(listModels(provider, { apiKey: 'sk-x', region }, fetch), {
          code: 'invalid-credential',
        })
        assert.equal(calls.length, 0, `${provider} ${region}`)
      }
    }
    assert.throws(() => regionBaseUrl(QWEN_REGIONS, { region: 'us' }), {
      code: 'invalid-credential',
    })
  })

  test('only hosts a browser may call are offered: no US region for Qwen, every base is https', () => {
    assert.deepEqual(
      QWEN_REGIONS.map((r) => r.value),
      ['intl', 'cn'],
    )
    for (const r of [...QWEN_REGIONS, ...KIMI_REGIONS]) {
      const url = new URL(r.baseUrl)
      assert.equal(url.protocol, 'https:')
      assert.match(
        url.host,
        /^(dashscope-intl\.aliyuncs\.com|dashscope\.aliyuncs\.com|api\.moonshot\.ai|api\.moonshot\.cn)$/,
      )
    }
    // The key form's choice is the same list, the international one first.
    for (const p of ['qwen', 'kimi'] as const) {
      const field = PROVIDERS[p].fields.find((f) => f.name === 'region')!
      assert.equal(field.secret, false)
      assert.equal(field.defaultValue, 'intl')
      assert.deepEqual(
        field.options?.map((o) => o.value),
        ['intl', 'cn'],
      )
    }
  })
})

describe('the Content-Security-Policy of /app/*', () => {
  test('connect-src names exactly the hosts these providers call, and no wildcard', () => {
    const headers = readFileSync(new URL('../../site/public/_headers', import.meta.url), 'utf8')
    const connect = /connect-src ([^;]+);/.exec(headers)![1].split(' ')
    const origins = [
      'https://api.deepseek.com',
      ...[...QWEN_REGIONS, ...KIMI_REGIONS].map((r) => new URL(r.baseUrl).origin),
    ]
    for (const origin of origins) assert.ok(connect.includes(origin), origin)
    assert.equal(connect.filter((s) => /aliyuncs|moonshot|deepseek/.test(s)).length, origins.length)
    assert.ok(!connect.some((s) => s.includes('*')))
  })
})

describe('tiers (recorded-shape listings)', () => {
  test('DeepSeek: Pro plans and answers; Flash does the steps, the simple ones too', () => {
    const picks = pickTiers('deepseek', deepseek)!
    assert.deepEqual(ids(picks), ['deepseek-v4-pro', 'deepseek-flash', 'deepseek-flash'])
    assert.deepEqual(picks.smart.reason, { code: 'newest', family: 'DeepSeek Pro', preview: false })
    assert.deepEqual(picks.cheap.reason, { code: 'reused', of: 'medium' })
    assert.equal(picks.distinct, 2)
    assert.equal(runWindow(picks), 1_048_576)
    // Pro reads no images: a run cannot take one.
    assert.equal(readsImages([picks.smart.model, picks.medium.model, picks.cheap.model]), false)
  })

  test('Qwen: the newest Max, Plus and Flash - never an alias, a tool-less or another vendor’s model', () => {
    const picks = pickTiers('qwen', qwen)!
    assert.deepEqual(ids(picks), ['qwen4-max', 'qwen3.7-plus', 'qwen3.8-flash'])
    assert.equal(picks.distinct, 3)
    assert.equal(readsImages([picks.smart.model, picks.medium.model, picks.cheap.model]), true)
    // The same in any order of the listing.
    assert.deepEqual(ids(pickTiers('qwen', [...qwen].reverse())), ids(picks))
    // Snapshots and aliases of a family: the versioned model first, then the newest snapshot.
    const c = (id: string) => classify('qwen', { id, label: id, tools: true })
    assert.equal(c('qwen-plus-2025-07-28').date, 20250728)
    assert.equal(c('qwen-plus-latest').kind, 'medium')
    assert.equal(c('qwen4-max-preview').preview, true)
    assert.equal(c('qwen3-coder-flash').kind, undefined)
    assert.equal(c('qwen3.8-omni-flash').kind, undefined)
  })

  test('Kimi: K3.1 Pro and K3; the high-speed variant and the retiring K2 are never picked', () => {
    const picks = pickTiers('kimi', kimi)!
    assert.deepEqual(ids(picks), ['kimi-k3.1-pro', 'kimi-k3', 'kimi-k3'])
    assert.deepEqual(picks.cheap.reason, { code: 'reused', of: 'medium' })
    assert.equal(
      classify(
        'kimi',
        kimi.find((m) => m.id === 'kimi-k3.1-pro-highspeed')!,
      ).kind,
      'premium',
    )
    assert.equal(readsImages([picks.smart.model, picks.medium.model]), true)
  })
})

describe('Qwen: JSON mode', () => {
  test('a JSON-object request whose messages never say "JSON" gets the word; any other is untouched', () => {
    const plain = { model: 'm', messages: [{ role: 'user', content: 'Plan it' }] }
    assert.equal(qwenRequestBody(plain), plain)
    const asked = { ...plain, response_format: { type: 'json_object' } }
    const out = qwenRequestBody(asked)
    assert.deepEqual(out.messages, [
      { role: 'system', content: 'Reply in JSON.' },
      { role: 'user', content: 'Plan it' },
    ])
    const said = {
      ...asked,
      messages: [{ role: 'system', content: 'Answer as json' }, ...plain.messages],
    }
    assert.equal(qwenRequestBody(said), said)
    const schema = { ...plain, response_format: { type: 'json_schema' } }
    assert.equal(qwenRequestBody(schema), schema)
  })
})

const apiError = (statusCode: number, body: unknown) =>
  new APICallError({
    message: 'failed',
    url: 'https://provider.example/v1/x',
    requestBodyValues: {},
    statusCode,
    responseHeaders: {},
    responseBody: JSON.stringify(body),
    data: body,
    isRetryable: statusCode === 429 || statusCode >= 500,
  })

const ARREARS = {
  error: {
    message: 'Access denied, please make sure your account is in good standing. sk-secret-key',
    type: 'Arrearage',
    param: null,
    code: 'Arrearage',
  },
}
const KIMI_QUOTA = {
  error: {
    type: 'exceeded_current_quota_error',
    message: 'Account balance is insufficient or the account has been disabled',
  },
}

describe('documented errors, in words', () => {
  test('an empty balance: DeepSeek 402, Qwen 400 Arrearage, Kimi 429 exceeded_current_quota_error', () => {
    assert.equal(codeOfAnswer('deepseek', 402, 'unknown_error'), 'no-balance')
    assert.equal(codeOfAnswer('deepseek', 402, undefined), 'no-balance')
    assert.equal(codeOfAnswer('qwen', 400, 'Arrearage'), 'no-balance')
    assert.equal(codeOfAnswer('kimi', 429, 'exceeded_current_quota_error'), 'no-balance')
    assert.deepEqual(toUserError('Error: [provider deepseek 402 unknown_error]'), {
      key: 'err.noBalance',
      params: { status: 402 },
    })
    assert.deepEqual(toUserError('[provider qwen 400 Arrearage]'), {
      key: 'err.noBalance',
      params: { status: 400 },
    })
    assert.deepEqual(toUserError('[provider kimi 429 exceeded_current_quota_error]'), {
      key: 'err.noBalance',
      params: { status: 429 },
    })
  })

  test('the same statuses with another code word stay what the status says', () => {
    assert.equal(codeOfAnswer('qwen', 400, 'invalid_parameter_error'), 'server')
    assert.equal(codeOfAnswer('qwen', 400, undefined), 'server')
    assert.equal(codeOfAnswer('qwen', 429, 'insufficient_quota'), 'rate-limited')
    assert.equal(codeOfAnswer('qwen', 403, 'Arrearage'), 'forbidden')
    assert.equal(codeOfAnswer('kimi', 429, 'rate_limit_reached_error'), 'rate-limited')
    assert.equal(codeOfAnswer('kimi', 429, 'engine_overloaded_error'), 'rate-limited')
    assert.equal(codeOfAnswer('kimi', 400, 'exceeded_current_quota_error'), 'server')
    assert.equal(codeOfAnswer('deepseek', 429, 'rate_limit_error'), 'rate-limited')
    assert.equal(codeOfAnswer('deepseek', 401, 'authentication_error'), 'unauthorized')
    // A provider's reading is its own: another provider's word means nothing elsewhere.
    assert.equal(codeOfAnswer('openai', 400, 'Arrearage'), 'server')
    assert.equal(codeOfAnswer('openai', 402, undefined), 'server')
    assert.equal(codeOfAnswer('nobody', 429, 'exceeded_current_quota_error'), 'rate-limited')
  })

  test('a content filter: Qwen 400 data_inspection_failed, Kimi 400 content_filter', () => {
    assert.equal(toUserError('[provider qwen 400 data_inspection_failed]').key, 'err.contentFilter')
    assert.equal(toUserError('[provider qwen 400 DataInspectionFailed]').key, 'err.contentFilter')
    assert.equal(toUserError('[provider kimi 400 content_filter]').key, 'err.contentFilter')
    assert.equal(toUserError('[provider deepseek 400 content_filter]').key, 'err.server')
  })

  test('the watched model: the marker carries the code word, never the text; an empty balance is not asked again', async () => {
    const failing = (fail: () => unknown) => {
      const model = {
        specificationVersion: 'v4' as const,
        provider: 'x',
        modelId: 'm',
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
    const arrears = failing(() => apiError(400, ARREARS))
    await assert.rejects(
      generateText({
        model: watchModel(arrears as never, 'qwen', 'qwen4-max', () => assert.fail('unavailable')),
        prompt: 'hi',
        maxRetries: 0,
      }),
      (err: unknown) => {
        assert.ok(APICallError.isInstance(err))
        assert.equal(err.message, '[provider qwen 400 Arrearage]')
        assert.doesNotMatch(JSON.stringify({ ...err, message: err.message }), /sk-secret|standing/)
        assert.equal(toUserError(err).key, 'err.noBalance')
        return true
      },
    )
    // Kimi's empty balance is a 429, which the SDK retries: here it is final.
    assert.equal(isOutOfBalance('kimi', apiError(429, KIMI_QUOTA)), true)
    const quota = failing(() => apiError(429, KIMI_QUOTA))
    await assert.rejects(
      generateText({
        model: watchModel(quota as never, 'kimi', 'kimi-k3', () => {}),
        prompt: 'hi',
        maxRetries: 2,
      }),
    )
    assert.equal(quota.calls, 1)
    // An ordinary rate limit is retried as before.
    const busy = failing(() =>
      apiError(429, { error: { type: 'rate_limit_reached_error', message: 'RPM' } }),
    )
    await assert.rejects(
      generateText({
        model: watchModel(busy as never, 'kimi', 'kimi-k3', () => {}),
        prompt: 'hi',
        maxRetries: 1,
      }),
    )
    assert.equal(busy.calls, 2)
    assert.equal(isOutOfBalance('kimi', new TypeError('Failed to fetch')), false)
  })
})
