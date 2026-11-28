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
})
