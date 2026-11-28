import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { CLOUDFLARE_MODELS } from '../src/providers/cloudflare-models.ts'
import {
  errorMessageKey,
  errorOfFailedRequest,
  errorOfStatus,
  ProviderError,
} from '../src/providers/errors.ts'
import {
  cloudflareBaseUrl,
  listModels,
  parseCloudflareModels,
  parseGoogleModels,
  type Fetch,
} from '../src/providers/listing.ts'
import { MAX_LISTING_BYTES } from '../src/providers/http.ts'
import { isCloudflareAccountId, isCloudflareGatewayId } from '../src/providers/registry.ts'

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** A fetch that records requests and answers from `route`. */
const fakeFetch = (route: (url: URL, init?: RequestInit) => Response | Promise<Response>) => {
  const calls: { url: URL; init?: RequestInit }[] = []
  const fetch: Fetch = async (input, init) => {
    const url = new URL(input)
    calls.push({ url, init })
    return route(url, init)
  }
  return { fetch, calls }
}

const header = (init: RequestInit | undefined, name: string) =>
  new Headers(init?.headers).get(name) ?? undefined

const CF = {
  accountId: '0123456789abcdef0123456789abcdef',
  gatewayId: 'my-gw',
  apiToken: 'cf-token',
}

describe('parsers', () => {
  test('Google: generateContent models, ids without "models/", windows from the listing', () => {
    const models = parseGoogleModels(fixture('google-models.json'))
    const flash = models.find((m) => m.id === 'gemini-3.8-flash')!
    assert.equal(flash.contextWindow, 1_048_576)
    assert.equal(flash.label, 'Gemini 3.8 Flash')
    assert.ok(!models.some((m) => m.id.startsWith('gemini-embedding')), 'embedContent only')
    assert.ok(!models.some((m) => m.id === 'aqa'))
    assert.equal(models.find((m) => m.id.startsWith('gemma'))?.tools, false)
  })
  test("Cloudflare: the gateway's workers-ai models, matched to the built-in list", () => {
    const models = parseCloudflareModels({
      data: [
        { id: 'workers-ai/@cf/zai-org/glm-5.3' },
        { id: 'openai/gpt-5' },
        { id: 'workers-ai/@cf/x/new-9b' },
      ],
    })
    assert.deepEqual(
      models.map((m) => m.id),
      ['@cf/zai-org/glm-5.3', '@cf/x/new-9b'],
    )
    assert.equal(models[0].contextWindow, 1_048_576)
  })
})

describe('requests', () => {
  test('Google: the key in x-goog-api-key, pages followed by pageToken', async () => {
    const all = fixture('google-models.json').models
    const { fetch, calls } = fakeFetch((url) =>
      url.searchParams.get('pageToken') === 'p2'
        ? json({ models: all.slice(30) })
        : json({ models: all.slice(0, 30), nextPageToken: 'p2' }),
    )
    const listing = await listModels('google', { apiKey: 'AIza-test' }, fetch, 42)
    assert.equal(calls.length, 2)
    assert.equal(header(calls[0].init, 'x-goog-api-key'), 'AIza-test')
    assert.equal(
      calls[0].url.origin + calls[0].url.pathname,
      'https://generativelanguage.googleapis.com/v1beta/models',
    )
    assert.equal(listing.models.length, parseGoogleModels({ models: all }).length)
    assert.deepEqual([listing.source, listing.fetchedAt], ['live', 42])
  })
  test('Google: a cursor that repeats ends the listing', async () => {
    const { fetch, calls } = fakeFetch(() => json({ models: [], nextPageToken: 'same' }))
    await listModels('google', { apiKey: 'k' }, fetch)
    assert.equal(calls.length, 2)
  })
  test('Anthropic: x-api-key, the version and the browser opt-in; pages by after_id', async () => {
    const pages = fixture('anthropic-models.json').pages
    const { fetch, calls } = fakeFetch((url) =>
      json(url.searchParams.get('after_id') ? pages[1] : pages[0]),
    )
    const listing = await listModels('anthropic', { apiKey: 'sk-ant-test' }, fetch)
    assert.equal(calls.length, 2)
    assert.equal(calls[1].url.searchParams.get('after_id'), 'claude-opus-4-5-20251101')
    assert.equal(header(calls[0].init, 'x-api-key'), 'sk-ant-test')
    assert.equal(header(calls[0].init, 'anthropic-version'), '2023-06-01')
    assert.equal(header(calls[0].init, 'anthropic-dangerous-direct-browser-access'), 'true')
    assert.equal(listing.models.length, 8)
  })
  test('OpenAI: a Bearer key', async () => {
    const { fetch, calls } = fakeFetch(() => json(fixture('openai-models.json')))
    await listModels('openai', { apiKey: 'sk-test' }, fetch)
    assert.equal(header(calls[0].init, 'authorization'), 'Bearer sk-test')
  })
  test('OpenRouter: the key is checked on /key before the (public) model list is read', async () => {
    const { fetch, calls } = fakeFetch((url) =>
      url.pathname === '/api/v1/key'
        ? json({ data: { label: 'x' } })
        : json(fixture('openrouter-models.json')),
    )
    await listModels('openrouter', { apiKey: 'sk-or-test' }, fetch)
    assert.deepEqual(
      calls.map((c) => c.url.pathname),
      ['/api/v1/key', '/api/v1/models'],
    )
    const bad = fakeFetch((url) =>
      url.pathname === '/api/v1/key' ? json({}, 401) : json({ data: [] }),
    )
    await assert.rejects(listModels('openrouter', { apiKey: 'wrong' }, bad.fetch), {
      code: 'unauthorized',
    })
    assert.equal(bad.calls.length, 1, 'no listing after a refused key')
  })
  test('Cloudflare: one completion of one token through AI Gateway, then the built-in list when the gateway lists nothing', async () => {
    const { fetch, calls } = fakeFetch((url) =>
      url.pathname.endsWith('/chat/completions') ? json({ choices: [] }) : json({}, 404),
    )
    const listing = await listModels('cloudflare', { ...CF, gatewayToken: 'gw-token' }, fetch)
    assert.equal(
      calls[0].url.href,
      'https://gateway.ai.cloudflare.com/v1/0123456789abcdef0123456789abcdef/my-gw/compat/chat/completions',
    )
    assert.equal(calls[0].init?.method, 'POST')
    assert.equal(header(calls[0].init, 'authorization'), 'Bearer cf-token')
    assert.equal(header(calls[0].init, 'cf-aig-authorization'), 'Bearer gw-token')
    const body = JSON.parse(String(calls[0].init?.body))
    assert.equal(body.max_tokens, 1)
    assert.match(body.model, /^workers-ai\/@cf\//)
    assert.equal(listing.source, 'static')
    assert.deepEqual(listing.models, CLOUDFLARE_MODELS)
  })
  test('Cloudflare: no gateway token, no cf-aig-authorization header; the default gateway', async () => {
    const { fetch, calls } = fakeFetch(() => json({}, 404))
    await assert.rejects(listModels('cloudflare', { ...CF, gatewayId: '' }, fetch), {
      code: 'not-found',
    })
    assert.equal(header(calls[0].init, 'cf-aig-authorization'), undefined)
    assert.equal(
      cloudflareBaseUrl({ ...CF, gatewayId: '' }),
      'https://gateway.ai.cloudflare.com/v1/0123456789abcdef0123456789abcdef/default/compat',
    )
  })
  test('Cloudflare: a request the browser could not make is said as Cloudflare refusing the browser', async () => {
    const { fetch } = fakeFetch(() => Promise.reject(new TypeError('Failed to fetch')))
    await assert.rejects(listModels('cloudflare', CF, fetch), { code: 'cloudflare' })
  })
  test('statuses and failures become words', async () => {
    for (const [status, code] of [
      [401, 'unauthorized'],
      [403, 'forbidden'],
      [429, 'rate-limited'],
      [404, 'not-found'],
      [500, 'server'],
    ] as const) {
      const { fetch } = fakeFetch(() => json({ error: 'x' }, status))
      await assert.rejects(listModels('openai', { apiKey: 'k' }, fetch), (err: ProviderError) => {
        assert.equal(err.code, code)
        assert.equal(err.status, status)
        return true
      })
    }
    const offline = fakeFetch(() => Promise.reject(new TypeError('x')))
    await assert.rejects(listModels('google', { apiKey: 'k' }, offline.fetch), { code: 'network' })
    const notJson = fakeFetch(() => new Response('<html>', { status: 200 }))
    await assert.rejects(listModels('openai', { apiKey: 'k' }, notJson.fetch), {
      code: 'bad-response',
    })
    assert.equal(errorOfFailedRequest('network', false).code, 'offline')
    assert.equal(errorOfFailedRequest('cloudflare', true).code, 'cloudflare')
    assert.equal(errorOfStatus(402).code, 'server')
    assert.equal(errorMessageKey('rate-limited'), 'err.rateLimited')
  })
  test('the key never appears in a URL', async () => {
    for (const provider of [
      'google',
      'anthropic',
      'openai',
      'openrouter',
      'deepseek',
      'qwen',
      'kimi',
    ] as const) {
      const { fetch, calls } = fakeFetch(() => json({ data: [], models: [] }))
      await listModels(provider, { apiKey: 'SECRET-KEY' }, fetch)
      for (const c of calls) assert.ok(!c.url.href.includes('SECRET-KEY'), provider)
    }
  })
  test('a Cloudflare account ID is 32 hex characters', () => {
    assert.equal(isCloudflareAccountId(CF.accountId), true)
    assert.equal(isCloudflareAccountId('0123'), false)
    assert.equal(isCloudflareAccountId('../../etc/passwd/0123456789abcdef'), false)
  })
  test('every listing request refuses redirects, whatever fetch it is given', async () => {
    for (const provider of [
      'google',
      'anthropic',
      'openai',
      'openrouter',
      'deepseek',
      'qwen',
      'kimi',
    ] as const) {
      const { fetch, calls } = fakeFetch(() => json({ data: [], models: [] }))
      await listModels(provider, { apiKey: 'k' }, fetch)
      assert.ok(calls.length > 0)
      for (const c of calls) assert.equal(c.init?.redirect, 'error', provider)
    }
    const cf = fakeFetch(() => json({}))
    await listModels('cloudflare', CF, cf.fetch)
    for (const c of cf.calls) assert.equal(c.init?.redirect, 'error', 'cloudflare')
  })
  test('Cloudflare ids are checked where the URL is made, not only in the form', async () => {
    for (const bad of [
      { ...CF, accountId: '../../x' },
      { ...CF, accountId: '0123456789abcdef0123456789abcdef/../y' },
      { ...CF, gatewayId: 'gw/../../evil' },
      { ...CF, gatewayId: 'gw?x=1' },
      { ...CF, gatewayId: 'a'.repeat(65) },
    ]) {
      assert.throws(() => cloudflareBaseUrl(bad), { code: 'invalid-credential' })
      const { fetch, calls } = fakeFetch(() => json({}))
      await assert.rejects(listModels('cloudflare', bad, fetch), { code: 'invalid-credential' })
      assert.equal(calls.length, 0, 'nothing was sent')
    }
    assert.equal(isCloudflareGatewayId('my-gw_2'), true)
  })
  test('a listing is checked: a model whose name is not a string is left out; a page that is not a listing is refused', () => {
    const models = parseGoogleModels({
      models: [
        { name: 'models/ok', displayName: 'OK', supportedGenerationMethods: ['generateContent'] },
        { name: { toString: 'x' }, supportedGenerationMethods: ['generateContent'] },
        {
          name: 'models/bad',
          displayName: { $$typeof: 'react.element' },
          supportedGenerationMethods: ['generateContent'],
        },
      ],
    })
    assert.deepEqual(
      models.map((m) => [m.id, m.label]),
      [['ok', 'OK']],
    )
    for (const m of models) assert.equal(typeof m.label, 'string')
    assert.throws(() => parseGoogleModels({ models: 'nope' }), { code: 'bad-response' })
    assert.throws(() => parseGoogleModels('a string'), { code: 'bad-response' })
  })
  test('a listing larger than the cap is refused, as it arrives', async () => {
    const big = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(1024 * 1024).fill(32))
      },
    })
    const { fetch } = fakeFetch(() => new Response(big, { status: 200 }))
    await assert.rejects(listModels('openai', { apiKey: 'k' }, fetch), { code: 'bad-response' })
    const declared = fakeFetch(
      () =>
        new Response('{}', {
          status: 200,
          headers: { 'content-length': String(MAX_LISTING_BYTES + 1) },
        }),
    )
    await assert.rejects(listModels('openai', { apiKey: 'k' }, declared.fetch), {
      code: 'bad-response',
    })
  })
})
