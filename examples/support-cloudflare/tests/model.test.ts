// model.ts: one provider, through AI Gateway when it is set; the key only where it belongs.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { generateText } from 'ai'
import { supportConfig } from '../src/config.ts'
import { buildModels, gatewayFetch, type IAiBinding } from '../src/model.ts'

const BASE = {
  SUPPORT_AGENT_TURNSTILE_SECRET: 's',
  SUPPORT_AGENT_AUTHOR_EMAIL: 'author@owner.dev',
  SUPPORT_AGENT_EMAIL_FROM: 'support@owner.dev',
}

interface ISeen {
  url: string
  headers: Headers
  body: Record<string, unknown>
}

const ANTHROPIC_REPLY = {
  id: 'msg_1',
  type: 'message',
  role: 'assistant',
  model: 'claude-haiku-5-5',
  content: [{ type: 'text', text: 'hello' }],
  stop_reason: 'end_turn',
  usage: { input_tokens: 3, output_tokens: 1 },
}
const GOOGLE_REPLY = {
  candidates: [{ content: { role: 'model', parts: [{ text: 'hello' }] }, finishReason: 'STOP' }],
  usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 1, totalTokenCount: 4 },
}

const recorder = (reply: unknown) => {
  const seen: ISeen[] = []
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    seen.push({ url, headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) })
    return Response.json(reply)
  }) as typeof globalThis.fetch
  return { seen, fetch }
}

const ai = (urls: Record<string, string>, asked: string[] = []): IAiBinding => ({
  gateway: (id) => ({
    getUrl: async (provider) => {
      asked.push(`${id}:${provider}`)
      return urls[provider ?? '']!
    },
  }),
})

test('anthropic direct: the key in x-api-key, the model, no sampling parameter', async () => {
  const { seen, fetch } = recorder(ANTHROPIC_REPLY)
  const cfg = supportConfig({ ...BASE, SUPPORT_AGENT_ANTHROPIC_API_KEY: 'not-a-real-key' })
  const { model } = buildModels(cfg, undefined, { fetch })
  assert.equal((await generateText({ model, prompt: 'hi' })).text, 'hello')
  assert.equal(seen[0]!.url, 'https://api.anthropic.com/v1/messages')
  assert.equal(seen[0]!.headers.get('x-api-key'), 'not-a-real-key')
  assert.equal(seen[0]!.body.model, 'claude-haiku-5-5')
  for (const k of ['temperature', 'top_p', 'top_k']) assert.equal(seen[0]!.body[k], undefined)
})

test('guard: anthropic through AI Gateway, BYOK - the gateway URL from the binding, NO key sent, the gateway token sent', async () => {
  const { seen, fetch } = recorder(ANTHROPIC_REPLY)
  const asked: string[] = []
  const cfg = supportConfig({
    ...BASE,
    SUPPORT_AGENT_AI_GATEWAY_ID: 'support',
    SUPPORT_AGENT_AI_GATEWAY_TOKEN: 'gw-token',
  })
  const binding = ai(
    { anthropic: 'https://gateway.ai.cloudflare.com/v1/acct/support/anthropic/' },
    asked,
  )
  const { model, classifier } = buildModels(cfg, binding, { fetch })
  await generateText({ model, prompt: 'hi' })
  await generateText({ model: classifier, prompt: 'hi' })
  assert.equal(
    seen[0]!.url,
    'https://gateway.ai.cloudflare.com/v1/acct/support/anthropic/v1/messages',
  )
  assert.equal(seen[0]!.headers.get('x-api-key'), null)
  assert.equal(seen[0]!.headers.get('cf-aig-authorization'), 'Bearer gw-token')
  // The URL asked once per model's fetch, of the configured gateway.
  assert.ok(asked.every((a) => a === 'support:anthropic'))
})

test('anthropic through AI Gateway with its own key: the key goes too', async () => {
  const { seen, fetch } = recorder(ANTHROPIC_REPLY)
  const cfg = supportConfig({
    ...BASE,
    SUPPORT_AGENT_AI_GATEWAY_ID: 'support',
    SUPPORT_AGENT_ANTHROPIC_API_KEY: 'not-a-real-key',
  })
  const { model } = buildModels(cfg, ai({ anthropic: 'https://gw.example/anthropic' }), { fetch })
  await generateText({ model, prompt: 'hi' })
  assert.equal(seen[0]!.url, 'https://gw.example/anthropic/v1/messages')
  assert.equal(seen[0]!.headers.get('x-api-key'), 'not-a-real-key')
  assert.equal(seen[0]!.headers.get('cf-aig-authorization'), null)
})

test('guard: google through AI Gateway, BYOK - google-ai-studio, NO key sent', async () => {
  const { seen, fetch } = recorder(GOOGLE_REPLY)
  const cfg = supportConfig({
    ...BASE,
    SUPPORT_AGENT_PROVIDER: 'google',
    SUPPORT_AGENT_MODEL: 'gemini-3-flash',
    SUPPORT_AGENT_AI_GATEWAY_ID: 'support',
  })
  const { model } = buildModels(
    cfg,
    ai({ 'google-ai-studio': 'https://gw.example/google-ai-studio' }),
    { fetch },
  )
  assert.equal((await generateText({ model, prompt: 'hi' })).text, 'hello')
  assert.equal(
    seen[0]!.url,
    'https://gw.example/google-ai-studio/v1beta/models/gemini-3-flash:generateContent',
  )
  assert.equal(seen[0]!.headers.get('x-goog-api-key'), null)
})

test('guard: a gateway without the AI binding fails the call with a ConfigError, sending nothing', async () => {
  const { seen, fetch } = recorder(ANTHROPIC_REPLY)
  const cfg = supportConfig({ ...BASE, SUPPORT_AGENT_AI_GATEWAY_ID: 'support' })
  const { model } = buildModels(cfg, undefined, { fetch })
  await assert.rejects(generateText({ model, prompt: 'hi', maxRetries: 0 }), /AI binding/)
  assert.equal(seen.length, 0)
})

test('guard: the gateway fetch takes only the provider API (a request elsewhere is refused)', async () => {
  const f = gatewayFetch({
    ai: ai({ anthropic: 'https://gw.example/a' }),
    gatewayId: 'g',
    provider: 'anthropic',
    fetch: (async () => new Response('x')) as never,
  })
  await assert.rejects(f('https://evil.example/steal'), /outside the provider API/)
})

test('cloudflare: Workers AI over the binding (with the gateway id); without the binding a ConfigError', () => {
  const cfg = supportConfig({
    ...BASE,
    SUPPORT_AGENT_PROVIDER: 'cloudflare',
    SUPPORT_AGENT_MODEL: '@cf/meta/llama-4-scout-17b-16e-instruct',
  })
  assert.throws(() => buildModels(cfg, undefined), /AI binding/)
  const m = buildModels(cfg, {
    run: async () => ({}),
    gateway: () => ({ getUrl: async () => '' }),
  } as never)
  assert.equal((m.model as { modelId: string }).modelId, '@cf/meta/llama-4-scout-17b-16e-instruct')
})
