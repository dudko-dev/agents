import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import {
  errorMessageKey,
  errorOfFailedRequest,
  errorOfStatus,
  ProviderError,
} from '../src/providers/errors.ts'
import { listModels, parseGoogleModels, type Fetch } from '../src/providers/listing.ts'
import { MAX_LISTING_BYTES } from '../src/providers/http.ts'
import {
  EMBEDDINGS_LISTING_TIMEOUT_MS,
  OPENROUTER_EMBEDDINGS_LISTING,
  listOpenRouter,
  parseOpenRouterModels,
} from '../src/providers/list/openrouter.ts'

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

describe('parsers', () => {
  test('Google: generateContent models and the embedding ones, ids without "models/", windows from the listing', () => {
    const models = parseGoogleModels(fixture('google-models.json'))
    const flash = models.find((m) => m.id === 'gemini-3.8-flash')!
    assert.equal(flash.contextWindow, 1_048_576)
    assert.equal(flash.label, 'Gemini 3.8 Flash')
    // The embedding models are kept (for "Search by meaning"), never as chat models.
    const embedding = models.filter((m) => m.id.startsWith('gemini-embedding'))
    assert.deepEqual(embedding.map((m) => m.id).sort(), [
      'gemini-embedding-001',
      'gemini-embedding-2',
      'gemini-embedding-2-preview',
    ])
    for (const m of embedding) assert.deepEqual([m.embedding, m.tools], [true, false])
    assert.equal(flash.embedding, undefined)
    assert.ok(!models.some((m) => m.id === 'aqa'))
    assert.equal(models.find((m) => m.id.startsWith('gemma'))?.tools, false)
  })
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
    assert.equal(listing.fetchedAt, 42)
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
        : url.searchParams.get('output_modalities') === 'embeddings'
          ? json(fixture('openrouter-embeddings.json'))
          : json(fixture('openrouter-models.json')),
    )
    const listing = await listModels('openrouter', { apiKey: 'sk-or-test' }, fetch)
    // The key first; then the chat models and the embedding models side by side - the latter on
    // the endpoint a browser can read (`/api/v1/embeddings/models` it cannot: no CORS).
    assert.equal(calls[0].url.pathname, '/api/v1/key')
    assert.deepEqual(
      calls
        .slice(1)
        .map((c) => c.url.href)
        .sort(),
      [
        'https://openrouter.ai/api/v1/models',
        'https://openrouter.ai/api/v1/models?output_modalities=embeddings',
      ],
    )
    assert.ok(!calls.some((c) => c.url.pathname === '/api/v1/embeddings/models'))
    for (const c of calls) assert.equal(header(c.init, 'authorization'), 'Bearer sk-or-test')
    // The embedding models are kept beside the chat ones: the 42 listed but the two `:batch`
    // ones, none a chat model; the listing says they were read.
    const embeds = listing.models.filter((m) => m.embedding)
    assert.equal(embeds.length, 40)
    assert.ok(embeds.every((m) => !m.tools && !m.id.endsWith(':batch')))
    assert.equal(listing.embeddingsUnread, undefined)
    const bad = fakeFetch((url) =>
      url.pathname === '/api/v1/key' ? json({}, 401) : json({ data: [] }),
    )
    await assert.rejects(listModels('openrouter', { apiKey: 'wrong' }, bad.fetch), {
      code: 'unauthorized',
    })
    assert.equal(bad.calls.length, 1, 'no listing after a refused key')
  })
  test('OpenRouter: its embedding models not read never fail the listing - the chat models come, "unread" said', async () => {
    const chatModels = parseOpenRouterModels(fixture('openrouter-models.json')).length
    const withEmbeddings = (answer: () => Response | Promise<Response>) =>
      fakeFetch((url) =>
        url.pathname === '/api/v1/key'
          ? json({ data: { label: 'x' } })
          : url.searchParams.get('output_modalities') === 'embeddings'
            ? answer()
            : json(fixture('openrouter-models.json')),
      )
    for (const [why, answer] of [
      ['a 503', () => json({ error: 'x' }, 503)],
      ['a 404', () => json({ error: 'x' }, 404)],
      ['no answer (a refused preflight looks the same)', () => Promise.reject(new TypeError('x'))],
      ['not JSON', () => new Response('<html>', { status: 200 })],
      ['not a listing', () => json({ data: 'x' })],
      ['a 200 with none', () => json({ data: [] })],
      ['a 200 without data', () => json({})],
      // The query ignored - the whole chat listing: no model outputs embeddings, none is kept.
      ['the chat listing instead', () => json(fixture('openrouter-models.json'))],
    ] as const) {
      const { fetch } = withEmbeddings(answer)
      const listing = await listModels('openrouter', { apiKey: 'sk-or-test' }, fetch)
      assert.equal(listing.embeddingsUnread, true, why)
      assert.equal(listing.models.filter((m) => m.embedding).length, 0, why)
      assert.equal(listing.models.length, chatModels, why)
    }
    // Slow: given up after the timeout (and aborted) - the chat models do not wait longer.
    let aborted = false
    const slow = fakeFetch((url, init) =>
      url.pathname === '/api/v1/key'
        ? json({ data: { label: 'x' } })
        : url.searchParams.get('output_modalities') === 'embeddings'
          ? new Promise<Response>((_, reject) =>
              init?.signal?.addEventListener('abort', () => {
                aborted = true
                reject(new DOMException('aborted', 'AbortError'))
              }),
            )
          : json(fixture('openrouter-models.json')),
    )
    const started = Date.now()
    const listing = await listOpenRouter({ apiKey: 'sk-or-test' }, slow.fetch, 1, {
      embeddingsTimeoutMs: 30,
    })
    assert.ok(Date.now() - started < 5_000)
    assert.equal(listing.embeddingsUnread, true)
    assert.equal(listing.models.length, chatModels)
    assert.ok(aborted, 'the slow request is aborted')
    // A fetch that never answers and ignores the abort: given up all the same.
    const deaf = fakeFetch((url) =>
      url.pathname === '/api/v1/key'
        ? json({ data: { label: 'x' } })
        : url.searchParams.get('output_modalities') === 'embeddings'
          ? new Promise<Response>(() => {})
          : json(fixture('openrouter-models.json')),
    )
    const given = await listOpenRouter({ apiKey: 'sk-or-test' }, deaf.fetch, 1, {
      embeddingsTimeoutMs: 30,
    })
    assert.equal(given.embeddingsUnread, true)
    assert.ok(EMBEDDINGS_LISTING_TIMEOUT_MS > 0 && EMBEDDINGS_LISTING_TIMEOUT_MS <= 15_000)
    assert.equal(
      OPENROUTER_EMBEDDINGS_LISTING,
      'https://openrouter.ai/api/v1/models?output_modalities=embeddings',
    )
    // The chat listing failing still fails it, as before.
    const down = fakeFetch((url) =>
      url.pathname === '/api/v1/key'
        ? json({ data: { label: 'x' } })
        : url.searchParams.get('output_modalities') === 'embeddings'
          ? json(fixture('openrouter-embeddings.json'))
          : json({ error: 'x' }, 503),
    )
    await assert.rejects(listModels('openrouter', { apiKey: 'sk-or-test' }, down.fetch), {
      code: 'server',
    })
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
    assert.equal(errorOfFailedRequest(false).code, 'offline')
    assert.equal(errorOfFailedRequest(true).code, 'network')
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
