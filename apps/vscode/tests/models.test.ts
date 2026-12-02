// The providers' model listings and the model picked by default (`src/models.ts`): what is asked
// where with which header, what of an answer is kept, and that the pick is the newest middle-tier
// chat model of the listing - never an id written in the code. Listings here are made up in each
// provider's shape (no network).
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ListingError,
  chatModels,
  listModels,
  parseAnthropic,
  parseGoogle,
  parseOpenAI,
  pickDefaultModel,
  versionOf,
  type ListFetch,
  type ListedModel,
} from '../src/models.ts'

const ids = (...list: string[]): ListedModel[] => list.map((id) => ({ id, label: id }))

/** A fetch that answers from a table and records what it was asked. */
const fakeFetch = (answer: (url: string) => { status?: number; body: unknown }) => {
  const asked: { url: string; headers: Record<string, string> }[] = []
  const fetch: ListFetch = async (url, init) => {
    asked.push({ url, headers: { ...(init.headers as Record<string, string>) } })
    const a = answer(url)
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200 })
  }
  return { fetch, asked }
}

test('each provider is asked at its own address with its own header, the key only there', async () => {
  const cases = [
    ['anthropic', 'https://api.anthropic.com/v1/models?limit=1000', 'x-api-key'],
    ['openai', 'https://api.openai.com/v1/models', 'authorization'],
    [
      'google',
      'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000',
      'x-goog-api-key',
    ],
    ['deepseek', 'https://api.deepseek.com/models', 'authorization'],
    ['xai', 'https://api.x.ai/v1/models', 'authorization'],
  ] as const
  for (const [provider, url, header] of cases) {
    const f = fakeFetch(() => ({ body: provider === 'google' ? { models: [] } : { data: [] } }))
    await listModels(provider, 'sk-test', { fetch: f.fetch })
    assert.equal(f.asked[0]!.url, url, provider)
    const value = f.asked[0]!.headers[header]!
    assert.ok(value === 'sk-test' || value === 'Bearer sk-test', `${provider}: ${value}`)
  }
  // An OpenAI-compatible server: at its own address; without one, refused.
  const f = fakeFetch(() => ({ body: { data: [{ id: 'llama3.1:8b' }] } }))
  const local = await listModels('openai-compatible', undefined, {
    baseURL: 'http://localhost:11434/v1',
    fetch: f.fetch,
  })
  assert.equal(f.asked[0]!.url, 'http://localhost:11434/v1/models')
  assert.equal(f.asked[0]!.headers.authorization, undefined, 'no key, no header')
  assert.deepEqual(
    local.map((m) => m.id),
    ['llama3.1:8b'],
  )
  await assert.rejects(listModels('openai-compatible', undefined, { fetch: f.fetch }), ListingError)
})

test('guard: the listing goes only where the chat may go - https, or http on this machine', async () => {
  const f = fakeFetch(() => ({ body: { data: [] } }))
  for (const baseURL of ['http://example.com/v1', 'https://user:pw@example.com', 'file:///etc']) {
    await assert.rejects(listModels('openai', 'sk', { baseURL, fetch: f.fetch }), baseURL)
  }
  assert.equal(f.asked.length, 0, 'nothing was sent')
})

test('a refused key, an error and a strange answer are said in words', async () => {
  const refused = fakeFetch(() => ({ status: 401, body: { error: 'no' } }))
  await assert.rejects(listModels('openai', 'bad', { fetch: refused.fetch }), /refused the key/)
  const down = fakeFetch(() => ({ status: 503, body: {} }))
  await assert.rejects(listModels('openai', 'k', { fetch: down.fetch }), /answered 503/)
  const odd = fakeFetch(() => ({ body: ['not', 'a', 'listing'] }))
  await assert.rejects(listModels('openai', 'k', { fetch: odd.fetch }), /something else/)
})

test('Anthropic and Google listings are followed page by page (bounded)', async () => {
  const anthropic = fakeFetch((url) =>
    url.includes('after_id')
      ? { body: { data: [{ id: 'claude-b' }], has_more: false } }
      : { body: { data: [{ id: 'claude-a' }], has_more: true, last_id: 'claude-a' } },
  )
  assert.deepEqual(
    (await listModels('anthropic', 'k', { fetch: anthropic.fetch })).map((m) => m.id),
    ['claude-a', 'claude-b'],
  )
  // A cursor that never ends stops at the page limit.
  let n = 0
  const endless = fakeFetch(() => ({
    body: { data: [{ id: `m${++n}` }], has_more: true, last_id: `m${n}` },
  }))
  await listModels('anthropic', 'k', { fetch: endless.fetch })
  assert.ok(endless.asked.length <= 10)
})

test('guard: only checked ids and names are kept', () => {
  assert.deepEqual(
    parseOpenAI({
      data: [
        { id: 'gpt-good', created: 10 },
        { id: 'has space' },
        { id: 42 },
        { id: 'x'.repeat(201) },
        'junk',
      ],
    }),
    [{ id: 'gpt-good', label: 'gpt-good', created: 10_000 }],
  )
  assert.deepEqual(
    parseAnthropic({
      data: [{ id: 'claude-x', display_name: 'Claude X', created_at: '2026-01-01T00:00:00Z' }],
    }),
    [{ id: 'claude-x', label: 'Claude X', created: Date.parse('2026-01-01T00:00:00Z') }],
  )
  // Google: only what generates content, `models/` taken off.
  assert.deepEqual(
    parseGoogle({
      models: [
        { name: 'models/gemini-x-flash', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/text-embedding', supportedGenerationMethods: ['embedContent'] },
      ],
    }).map((m) => m.id),
    ['gemini-x-flash'],
  )
})

test('the default pick: the newest middle-tier chat model, by the family names the listing has', () => {
  // Anthropic: the newest Sonnet, never Opus / Haiku / Fable on its own.
  assert.equal(
    pickDefaultModel(
      'anthropic',
      ids('claude-opus-9-1', 'claude-sonnet-8-5', 'claude-sonnet-9-0', 'claude-haiku-9-0'),
    )?.id,
    'claude-sonnet-9-0',
  )
  // OpenAI: a mini / middle variant of the newest GPT; images, audio, embeddings never.
  assert.equal(
    pickDefaultModel(
      'openai',
      ids('gpt-9', 'gpt-9-mini', 'gpt-8-mini', 'gpt-9-nano', 'gpt-image-9', 'text-embedding-9'),
    )?.id,
    'gpt-9-mini',
  )
  // Google: Flash, not Flash-Lite; a preview passed over when a stable one is there.
  assert.equal(
    pickDefaultModel(
      'google',
      ids('gemini-7-pro', 'gemini-7-flash-lite', 'gemini-7-flash', 'gemini-8-flash-preview'),
    )?.id,
    'gemini-7-flash',
  )
  assert.equal(
    pickDefaultModel('google', ids('gemini-8-flash-preview'))?.id,
    'gemini-8-flash-preview',
  )
  // A family the code does not know: the newest that is not the vendor's dearest.
  assert.equal(
    pickDefaultModel('anthropic', ids('claude-opus-9', 'claude-newname-9', 'claude-newname-8'))?.id,
    'claude-newname-9',
  )
  // Only the dearest: still something to start with.
  assert.equal(pickDefaultModel('anthropic', ids('claude-opus-9'))?.id, 'claude-opus-9')
  // An OpenAI-compatible server: its first model; nothing listed: nothing picked.
  assert.equal(pickDefaultModel('openai-compatible', ids('llama:8b', 'qwen:32b'))?.id, 'llama:8b')
  assert.equal(pickDefaultModel('openai', []), undefined)
  assert.equal(pickDefaultModel('openai', ids('whisper-1', 'tts-1')), undefined)
})

test('versions are read from the id; a snapshot date is not one', () => {
  assert.deepEqual(versionOf('claude-sonnet-5-5'), [5, 5])
  assert.deepEqual(versionOf('gemini-2.5-flash'), [2, 5])
  assert.deepEqual(versionOf('claude-sonnet-4-20250514'), [4])
  assert.deepEqual(
    chatModels('openai', ids('gpt-x', 'dall-e-3')).map((m) => m.id),
    ['gpt-x'],
  )
})

test('no model id is written in the code (a default that would rot)', async () => {
  const { readFile } = await import('node:fs/promises')
  for (const file of [
    '../src/models.ts',
    '../src/setup.ts',
    '../src/setup-names.ts',
    '../src/providers.ts',
  ]) {
    const text = await readFile(new URL(file, import.meta.url), 'utf8')
    assert.doesNotMatch(text, /claude-(?:opus|sonnet|haiku)-\d|gpt-\d+(?:\.\d+)?-|gemini-\d/, file)
  }
  const pkg = await readFile(new URL('../package.json', import.meta.url), 'utf8')
  assert.doesNotMatch(pkg, /claude-(?:opus|sonnet|haiku)-\d|gpt-\d|gemini-\d/, 'package.json')
})

test("a local server's listing: embedding, reranking and speech models are not offered for the chat", () => {
  const listing = ids(
    'bge-m3:latest',
    'nomic-embed-text:latest',
    'mxbai-embed-large',
    'text-embedding-nomic-embed-text-v1.5',
    'snowflake-arctic-embed:110m',
    'jina-reranker-v2',
    'all-minilm:l6-v2',
    'e5-large-v2',
    'whisper-large-v3',
    'qwen3:8b',
    'llama3.1:8b-instruct-q4_K_M',
    'gpt-oss:20b',
    'mistral-small3.2',
    'gemma3:12b',
    'deepseek-r1:14b',
    'phi4-mini',
  )
  assert.deepEqual(
    chatModels('openai-compatible', listing).map((m) => m.id),
    [
      'qwen3:8b',
      'llama3.1:8b-instruct-q4_K_M',
      'gpt-oss:20b',
      'mistral-small3.2',
      'gemma3:12b',
      'deepseek-r1:14b',
      'phi4-mini',
    ],
  )
  // The default is a chat model, not the embedder listed first.
  assert.equal(pickDefaultModel('openai-compatible', listing)?.id, 'qwen3:8b')
})

test("guard: a local server's chat models whose names merely contain a kind's letters stay", () => {
  const keep = ids(
    'cliptest:7b',
    'gtel-chat',
    'opencoder:8b',
    'deepseek-coder-v2:16b-lite-instruct-q5_K_M',
    'openai/gpt-x',
    'bgechat',
  )
  assert.equal(chatModels('openai-compatible', keep).length, keep.length)
  for (const drop of ['llama-guard3:8b', 'shieldgemma:2b', 'kokoro-82m', 'outetts-0.3'])
    assert.equal(chatModels('openai-compatible', ids(drop)).length, 0, drop)
})
