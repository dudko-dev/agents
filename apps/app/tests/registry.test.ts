import assert from 'node:assert/strict'
import { afterEach, describe, test } from 'node:test'
import { buildModel } from '../src/providers/registry.ts'
import type { ProviderId } from '../src/providers/types.ts'

/**
 * The chat models the agent runs on, built from a credential: where each call goes and which
 * headers it carries. `fetch` is replaced for the test; the answer is not parsed (it does not
 * matter here), only the request is recorded.
 */

interface Seen {
  redirect?: RequestRedirect
  url: string
  headers: Record<string, string>
  body: Record<string, unknown>
}

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

const firstCall = async (
  provider: ProviderId,
  modelId: string,
  credential: Record<string, string>,
  options: Record<string, unknown> = {},
): Promise<Seen> => {
  let seen: Seen | undefined
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers: Record<string, string> = {}
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v))
    seen ??= {
      redirect: init?.redirect,
      url: String(input instanceof Request ? input.url : input),
      headers,
      body: JSON.parse(String(init?.body ?? '{}')),
    }
    return new Response('{}', { status: 500, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  const model = await buildModel(provider, modelId, credential)
  assert.equal(typeof model, 'object')
  await (
    model as unknown as {
      doGenerate: (o: unknown) => Promise<unknown>
    }
  )
    .doGenerate({
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      maxRetries: 0,
      ...options,
    })
    .catch(() => undefined)
  assert.ok(seen, `${provider} made a request`)
  // Every model call refuses redirects (the key travels in a header; a 3xx must not carry it on).
  assert.equal(seen!.redirect, 'error', `${provider}: redirect`)
  return seen!
}

describe('the model builders', () => {
  test('Anthropic: the key in x-api-key and the browser opt-in header on every chat call', async () => {
    const seen = await firstCall('anthropic', 'claude-sonnet-5-5', { apiKey: 'sk-ant-test' })
    assert.match(seen.url, /^https:\/\/api\.anthropic\.com\/v1\/messages$/)
    assert.equal(seen.headers['x-api-key'], 'sk-ant-test')
    assert.equal(seen.headers['anthropic-dangerous-direct-browser-access'], 'true')
    assert.equal(seen.body.model, 'claude-sonnet-5-5')
  })

  test('Google: the key in a header, never in the URL', async () => {
    const seen = await firstCall('google', 'gemini-3.8-flash', { apiKey: 'AIza-test' })
    assert.match(seen.url, /^https:\/\/generativelanguage\.googleapis\.com\/.*gemini-3\.8-flash/)
    assert.doesNotMatch(seen.url, /AIza-test/)
    assert.equal(seen.headers['x-goog-api-key'], 'AIza-test')
  })

  test('OpenAI and OpenRouter: a Bearer key to their own hosts', async () => {
    const openai = await firstCall('openai', 'gpt-6-sol', { apiKey: 'sk-test' })
    assert.match(openai.url, /^https:\/\/api\.openai\.com\/v1\//)
    assert.equal(openai.headers.authorization, 'Bearer sk-test')
    const or = await firstCall('openrouter', 'google/gemini-3.8-flash', { apiKey: 'sk-or-test' })
    assert.match(or.url, /^https:\/\/openrouter\.ai\/api\/v1\/chat\/completions$/)
    assert.equal(or.headers.authorization, 'Bearer sk-or-test')
  })

  test('Cloudflare: straight to AI Gateway (no relay), workers-ai/ model ids, the gateway token when given', async () => {
    const account = '0123456789abcdef0123456789abcdef'
    const seen = await firstCall('cloudflare', '@cf/zai-org/glm-5.3', {
      accountId: account,
      gatewayId: 'my-gw',
      apiToken: 'cf-token',
      gatewayToken: 'gw-token',
    })
    assert.equal(
      seen.url,
      `https://gateway.ai.cloudflare.com/v1/${account}/my-gw/compat/chat/completions`,
    )
    assert.equal(seen.headers.authorization, 'Bearer cf-token')
    assert.equal(seen.headers['cf-aig-authorization'], 'Bearer gw-token')
    assert.equal(seen.body.model, 'workers-ai/@cf/zai-org/glm-5.3')
    const open = await firstCall('cloudflare', '@cf/zai-org/glm-5.3', {
      accountId: account,
      gatewayId: '',
      apiToken: 'cf-token',
    })
    assert.match(open.url, /\/v1\/0123456789abcdef0123456789abcdef\/default\/compat\//)
    assert.equal(open.headers['cf-aig-authorization'], undefined)
  })

  test('DeepSeek: a Bearer key to api.deepseek.com', async () => {
    const seen = await firstCall('deepseek', 'deepseek-flash', { apiKey: 'sk-ds-test' })
    assert.equal(seen.url, 'https://api.deepseek.com/chat/completions')
    assert.equal(seen.headers.authorization, 'Bearer sk-ds-test')
    assert.equal(seen.body.model, 'deepseek-flash')
    assert.doesNotMatch(seen.url + JSON.stringify(seen.body), /sk-ds-test/)
  })

  test('Qwen: the region is the host - Singapore by default, Beijing when chosen; never another', async () => {
    const intl = await firstCall('qwen', 'qwen3.7-plus', { apiKey: 'sk-qw-test' })
    assert.equal(
      intl.url,
      'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions',
    )
    assert.equal(intl.headers.authorization, 'Bearer sk-qw-test')
    const explicit = await firstCall('qwen', 'qwen3.7-plus', { apiKey: 'k', region: 'intl' })
    assert.equal(explicit.url, intl.url)
    const cn = await firstCall('qwen', 'qwen3.7-plus', { apiKey: 'sk-qw-test', region: 'cn' })
    assert.equal(cn.url, 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions')
    assert.equal(cn.headers.authorization, 'Bearer sk-qw-test')
    assert.doesNotMatch(cn.url + JSON.stringify(cn.body), /sk-qw-test/)
    // Model Studio's JSON mode needs the word "JSON" in the messages: the request says it.
    const json = await firstCall(
      'qwen',
      'qwen3.7-plus',
      { apiKey: 'k' },
      { responseFormat: { type: 'json' } },
    )
    assert.deepEqual(json.body.response_format, { type: 'json_object' })
    assert.match(JSON.stringify(json.body.messages), /JSON/)
    assert.equal((intl.body.messages as unknown[]).length, 1)
    // A stored region that is not one of the two never becomes a host.
    for (const region of ['us', 'evil.example', '', 'https://evil.example/v1', '__proto__'])
      await assert.rejects(buildModel('qwen', 'qwen3.7-plus', { apiKey: 'k', region }), {
        code: 'invalid-credential',
      })
  })

  test('Kimi: the platform is the host - api.moonshot.ai by default, api.moonshot.cn for China', async () => {
    const intl = await firstCall('kimi', 'kimi-k3', { apiKey: 'sk-km-test' })
    assert.equal(intl.url, 'https://api.moonshot.ai/v1/chat/completions')
    assert.equal(intl.headers.authorization, 'Bearer sk-km-test')
    // K3 fixes its sampling parameters: none is sent.
    assert.equal('temperature' in intl.body, false)
    const cn = await firstCall('kimi', 'kimi-k3', { apiKey: 'sk-km-test', region: 'cn' })
    assert.equal(cn.url, 'https://api.moonshot.cn/v1/chat/completions')
    assert.equal(cn.headers.authorization, 'Bearer sk-km-test')
    await assert.rejects(buildModel('kimi', 'kimi-k3', { apiKey: 'k', region: 'us' }), {
      code: 'invalid-credential',
    })
  })
})
