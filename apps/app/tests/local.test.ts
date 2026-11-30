import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { TIERS } from '../src/models/families.ts'
import { RANK_DATA, acrossPicks, classesOf, providerPicks } from '../src/models/rank.ts'
import { runFacts } from '../src/models/roles.ts'
import { pickTiers } from '../src/models/tiers.ts'
import { ProviderError } from '../src/providers/errors.ts'
import { providerFetch } from '../src/providers/http.ts'
import { parseGoogleModels } from '../src/providers/list/google.ts'
import { listLocal, parseLocalModels } from '../src/providers/list/local.ts'
import {
  LOCAL_DEFAULT_WINDOW,
  corsFixFor,
  guardedFetch,
  local,
  localAuthHeaders,
  localBaseUrlOf,
  localFactsOf,
  unreachableError,
} from '../src/providers/local.ts'
import { checkLocalUrl, isLoopbackUrl, isUnderBase } from '../src/providers/local-url.ts'
import { PROVIDERS } from '../src/providers/registry.ts'
import { toUserError } from '../src/providers/user-error.ts'
import type { ModelInfo } from '../src/providers/types.ts'

/**
 * "Local server" (`providers/local.ts`, `local-url.ts`, `list/local.ts`): the person's own
 * OpenAI-compatible server. The address rules (each refusal), the listing variants of Ollama,
 * vLLM, llama.cpp and LM Studio (`tests/fixtures/local-models.json`, recorded shapes, no real
 * server), what the person says of the models, the key only to the base URL, why a request got no
 * answer, and how its models rank against the cloud's.
 */

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))
const LOCAL = fixture('local-models.json')
const KEY = 'sk-local-test-key'
const BASE = 'http://localhost:11434/v1'

describe('the base URL', () => {
  test('accepted: loopback http, any https; a missing path is /v1, a pasted endpoint its base', () => {
    const cases: [string, string][] = [
      ['http://localhost:11434/v1', 'http://localhost:11434/v1'],
      ['http://localhost:11434', 'http://localhost:11434/v1'],
      ['http://localhost:11434/', 'http://localhost:11434/v1'],
      ['localhost:1234', 'http://localhost:1234/v1'],
      ['127.0.0.1:8080/v1/', 'http://127.0.0.1:8080/v1'],
      ['http://127.0.0.1:8000/v1/models', 'http://127.0.0.1:8000/v1'],
      ['http://127.0.0.1:8000/v1/chat/completions', 'http://127.0.0.1:8000/v1'],
      ['HTTP://LOCALHOST:11434/v1', 'http://localhost:11434/v1'],
      ['http://localhost/v1', 'http://localhost/v1'],
      ['https://llm.example.org/openai/v1', 'https://llm.example.org/openai/v1'],
      ['https://192.168.1.20:8443', 'https://192.168.1.20:8443/v1'],
      ['  http://localhost:11434/v1  ', 'http://localhost:11434/v1'],
    ]
    for (const [raw, url] of cases) assert.deepEqual(checkLocalUrl(raw), { ok: true, url }, raw)
  })

  test('refused, each with its reason', () => {
    const cases: [string, string][] = [
      ['', 'invalid'],
      ['   ', 'invalid'],
      ['not a url', 'invalid'],
      ['http://', 'invalid'],
      [`http://localhost/${'a'.repeat(600)}`, 'invalid'],
      ['file:///etc/passwd', 'scheme'],
      ['ftp://localhost/v1', 'scheme'],
      ['ws://localhost:11434/v1', 'scheme'],
      ['javascript:alert(1)', 'scheme'],
      ['data:text/plain,hi', 'scheme'],
      ['blob:https://agent.dudko.dev/x', 'scheme'],
      // Plain http anywhere but the two loopback names the CSP lists.
      ['http://192.168.1.20:11434/v1', 'insecure-host'],
      ['http://10.0.0.5:8000', 'insecure-host'],
      ['http://my-pc.local:11434', 'insecure-host'],
      ['http://[::1]:11434/v1', 'insecure-host'],
      ['http://0.0.0.0:11434', 'insecure-host'],
      ['http://localhost.evil.example/v1', 'insecure-host'],
      ['http://127.0.0.1.nip.io/v1', 'insecure-host'],
      ['http://evil.example/v1', 'insecure-host'],
      ['http://user:pass@localhost:11434/v1', 'userinfo'],
      ['https://key@llm.example.org/v1', 'userinfo'],
      ['http://localhost:11434/v1?key=x', 'query'],
      ['http://localhost:11434/v1#x', 'query'],
    ]
    for (const [raw, problem] of cases)
      assert.deepEqual(checkLocalUrl(raw), { ok: false, problem }, raw)
  })

  test('where the URL is made: a stored value that breaks a rule throws its own code', () => {
    assert.equal(localBaseUrlOf({ baseUrl: 'localhost:11434' }), BASE)
    const codes: [string, string][] = [
      ['', 'local-url-invalid'],
      ['file:///x', 'local-url-scheme'],
      ['http://192.168.0.2:11434', 'local-url-insecure'],
      ['http://a:b@localhost', 'local-url-userinfo'],
      ['http://localhost?x', 'local-url-query'],
    ]
    for (const [baseUrl, code] of codes)
      assert.throws(
        () => localBaseUrlOf({ baseUrl }),
        (e) => e instanceof ProviderError && e.code === code,
        baseUrl,
      )
    assert.throws(() => localBaseUrlOf({}), /local-url-invalid/)
  })

  test('each refusal is a sentence of its own', () => {
    for (const code of [
      'local-url-invalid',
      'local-url-scheme',
      'local-url-insecure',
      'local-url-userinfo',
      'local-url-query',
      'local-window',
      'local-no-models',
      'local-unreachable',
      'local-cors',
      'local-blocked',
    ] as const)
      assert.match(toUserError(new ProviderError(code)).key, /^err\.local/, code)
  })

  test('loopback, and what is under a base', () => {
    assert.equal(isLoopbackUrl('http://localhost:1/v1'), true)
    assert.equal(isLoopbackUrl('http://127.0.0.1:1/v1'), true)
    assert.equal(isLoopbackUrl('https://localhost:1/v1'), false)
    assert.equal(isLoopbackUrl('http://192.168.0.1/v1'), false)
    assert.equal(isUnderBase(`${BASE}/chat/completions`, BASE), true)
    assert.equal(isUnderBase(`${BASE}/models`, BASE), true)
    assert.equal(isUnderBase(BASE, BASE), true)
    assert.equal(isUnderBase('http://localhost:11434/v10/models', BASE), false)
    assert.equal(isUnderBase('http://localhost:11435/v1/models', BASE), false)
    assert.equal(isUnderBase('https://localhost:11434/v1/models', BASE), false)
    assert.equal(isUnderBase('https://api.openai.com/v1/chat/completions', BASE), false)
    assert.equal(isUnderBase('http://x@localhost:11434/v1/models', BASE), false)
    assert.equal(isUnderBase('not a url', BASE), false)
  })
})

describe('the listing', () => {
  test('Ollama: ids only - the window is the default, the embedding model is not a chat model', () => {
    const models = parseLocalModels(LOCAL.ollama)
    assert.deepEqual(
      models.map((m) => m.id),
      ['llama3.1:70b', 'qwen2.5:7b', 'llama3.2:3b', 'nomic-embed-text:latest'],
    )
    for (const m of models) {
      assert.equal(m.contextWindow, LOCAL_DEFAULT_WINDOW)
      assert.equal(m.tools, false, 'prompted by default')
      assert.equal(m.vision, false, 'no pictures by default')
    }
    assert.equal(models[0].created, 1764000000 * 1000)
    assert.equal(local.isChat(models[3]), false)
    assert.equal(local.isChat(models[0]), true)
  })

  test('vLLM: max_model_len is the window', () => {
    const [m] = parseLocalModels(LOCAL.vllm)
    assert.equal(m.id, 'meta-llama/Llama-3.3-70B-Instruct')
    assert.equal(m.contextWindow, 131072)
  })

  test('llama.cpp: data wins over models[]; n_ctx_train is NOT the window; meta null is fine', () => {
    const models = parseLocalModels(LOCAL.llamacpp)
    assert.deepEqual(
      models.map((m) => m.id),
      ['gemma-3-12b-it-Q4_K_M.gguf'],
    )
    assert.equal(models[0].contextWindow, LOCAL_DEFAULT_WINDOW)
    assert.deepEqual(
      parseLocalModels(LOCAL.llamacppLoading).map((m) => m.id),
      ['model.gguf'],
    )
  })

  test('LM Studio: ids; its embedding model listed, never a role', () => {
    const models = parseLocalModels(LOCAL.lmstudio)
    assert.deepEqual(
      models.filter((m) => local.isChat(m)).map((m) => m.id),
      ['qwen/qwen3-14b'],
    )
  })

  test('other variants: a bare array, models[] alone, other window fields; junk left out', () => {
    assert.deepEqual(
      parseLocalModels([{ id: 'a' }, { id: 'b', context_length: 32768 }]).map((m) => [
        m.id,
        m.contextWindow,
      ]),
      [
        ['a', LOCAL_DEFAULT_WINDOW],
        ['b', 32768],
      ],
    )
    assert.deepEqual(
      parseLocalModels({ models: [{ name: 'phi4:14b', model: 'phi4:14b' }] }).map((m) => m.id),
      ['phi4:14b'],
    )
    assert.equal(
      parseLocalModels({ data: [{ id: 'c', max_context_length: 65536 }] })[0].contextWindow,
      65536,
    )
    assert.equal(
      parseLocalModels({ data: [{ id: 'c', meta: { n_ctx: 16384 } }] })[0].contextWindow,
      16384,
    )
    // Not a model: no id, a number for an id, a negative window, the same id twice.
    const models = parseLocalModels({
      data: [{}, { id: 7 }, { id: 'd', max_model_len: -1 }, { id: 'e' }, { id: 'e' }, 'x', null],
    })
    assert.deepEqual(
      models.map((m) => m.id),
      ['e'],
    )
  })

  test('not a listing at all: bad-response', () => {
    for (const body of [null, 'text', 42, {}, { data: 'x' }])
      assert.throws(
        () => parseLocalModels(body),
        (e) => e instanceof ProviderError && e.code === 'bad-response',
        JSON.stringify(body),
      )
  })

  test('no more than 500 models are kept', () => {
    const data = Array.from({ length: 900 }, (_, i) => ({ id: `m${i}` }))
    assert.equal(parseLocalModels({ data }).length, 500)
  })
})

describe('what the person says of the models', () => {
  test('defaults: prompted tools, no pictures, the listing’s window else 8,192', () => {
    assert.deepEqual(localFactsOf({}), {
      tools: false,
      vision: false,
      window: undefined,
      defaultWindow: LOCAL_DEFAULT_WINDOW,
    })
  })
  test('native tools, pictures, a window - the person’s window wins over the listing’s', () => {
    const credential = { tools: 'native', images: 'yes', window: '32 768' }
    assert.deepEqual(localFactsOf(credential), {
      tools: true,
      vision: true,
      window: 32768,
      defaultWindow: LOCAL_DEFAULT_WINDOW,
    })
    const [m] = parseLocalModels(LOCAL.vllm, credential)
    assert.equal(m.contextWindow, 32768)
    assert.equal(m.tools, true)
    assert.equal(m.vision, true)
  })
  test('a window that is not a number of tokens in range is refused', () => {
    for (const window of ['abc', '-5', '100', '2047', '99999999999', '1e6', '8k'])
      assert.throws(
        () => localFactsOf({ window }),
        (e) => e instanceof ProviderError && e.code === 'local-window',
        window,
      )
    assert.equal(localFactsOf({ window: '2048' }).window, 2048)
  })
  test('anything else than "native" / "yes" is the safe value', () => {
    assert.equal(localFactsOf({ tools: 'NATIVE', images: 'true' }).tools, false)
    assert.equal(localFactsOf({ tools: 'NATIVE', images: 'true' }).vision, false)
  })
  test('the capabilities: chat only - no images made, no search, no voice, no embeddings', () => {
    assert.deepEqual(
      Object.entries(local.capabilities).filter(([, v]) => v),
      [['chat', true]],
    )
    for (const k of ['image', 'search', 'transcription', 'speech', 'embeddings'] as const)
      assert.equal(local[k], undefined, k)
  })
})

/** A fetch that records every request and answers from `answer`. */
const recorder = (answer: (url: string, init?: RequestInit) => Response | Promise<Response>) => {
  const calls: { url: string; init?: RequestInit }[] = []
  const fetchImpl = async (input: string, init?: RequestInit) => {
    calls.push({ url: input, init })
    return answer(input, init)
  }
  return { calls, fetchImpl }
}
const headersOf = (init?: RequestInit): Record<string, string> =>
  Object.fromEntries(new Headers(init?.headers).entries())

describe('the key goes only to the base URL', () => {
  test('the listing: one GET to {base}/models, the key in a header, no redirect followed', async () => {
    const { calls, fetchImpl } = recorder(() => Response.json(LOCAL.ollama))
    const listing = await listLocal({ baseUrl: BASE, apiKey: KEY }, fetchImpl, 5)
    assert.equal(listing.provider, 'local')
    assert.equal(listing.fetchedAt, 5)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, `${BASE}/models`)
    assert.equal(calls[0].init?.redirect, 'error')
    assert.equal(headersOf(calls[0].init).authorization, `Bearer ${KEY}`)
    assert.ok(!calls[0].url.includes(KEY))
  })
  test('no key: no Authorization header at all', async () => {
    const { calls, fetchImpl } = recorder(() => Response.json(LOCAL.ollama))
    await listLocal({ baseUrl: BASE }, fetchImpl)
    assert.equal(headersOf(calls[0].init).authorization, undefined)
    assert.deepEqual(localAuthHeaders({ apiKey: '' }), {})
  })
  test('a refused address never reaches fetch', async () => {
    const { calls, fetchImpl } = recorder(() => Response.json(LOCAL.ollama))
    await assert.rejects(
      listLocal({ baseUrl: 'http://192.168.1.2:11434', apiKey: KEY }, fetchImpl),
      /local-url-insecure/,
    )
    assert.equal(calls.length, 0)
  })
  test('the chat model’s fetch refuses any URL outside the base, before it leaves', async () => {
    const { calls, fetchImpl } = recorder(() => new Response('{}'))
    const guarded = guardedFetch(BASE, fetchImpl)
    await guarded(`${BASE}/chat/completions`, { method: 'POST' })
    for (const url of [
      'https://api.openai.com/v1/chat/completions',
      'http://localhost:11435/v1/chat/completions',
      'http://localhost:11434/other',
      'http://evil.example/v1/chat/completions',
    ])
      await assert.rejects(guarded(url, { method: 'POST' }), /local-url-invalid/, url)
    await assert.rejects(guarded(new URL('https://evil.example/v1')), /local-url-invalid/)
    assert.deepEqual(
      calls.map((c) => c.url),
      [`${BASE}/chat/completions`],
    )
  })
  test('the chat model: the SDK sends to the base with the key; nothing elsewhere', async () => {
    const seen: { url: string; auth: string | null }[] = []
    const realFetch = globalThis.fetch
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      seen.push({ url, auth: new Headers(init?.headers).get('authorization') })
      return new Response(
        JSON.stringify({
          id: 'x',
          object: 'chat.completion',
          created: 1,
          model: 'llama3.2:3b',
          choices: [
            { index: 0, message: { role: 'assistant', content: 'hi' }, finish_reason: 'stop' },
          ],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }),
        { headers: { 'content-type': 'application/json' } },
      )
    }) as typeof fetch
    try {
      const model = await local.chat('llama3.2:3b', { baseUrl: BASE, apiKey: KEY })
      const { generateText } = await import('ai')
      const out = await generateText({ model, prompt: 'hello' })
      assert.equal(out.text, 'hi')
      assert.deepEqual(seen, [{ url: `${BASE}/chat/completions`, auth: `Bearer ${KEY}` }])
      // No key: no Authorization header.
      seen.length = 0
      await generateText({ model: await local.chat('m', { baseUrl: BASE }), prompt: 'x' })
      assert.equal(seen[0].auth, null)
      // The model's own fetch is the guarded one: a URL outside the base never leaves.
      const config = (model as unknown as { config: { fetch: typeof fetch } }).config
      seen.length = 0
      await assert.rejects(
        config.fetch('https://api.openai.com/v1/chat/completions', { method: 'POST' }),
        /local-url-invalid/,
      )
      assert.equal(seen.length, 0)
      // A stored address that breaks a rule: no model at all.
      await assert.rejects(local.chat('m', { baseUrl: 'http://10.0.0.1:1' }), /insecure/)
    } finally {
      globalThis.fetch = realFetch
    }
  })
})

describe('providerFetch', () => {
  test('redirects are errors - but for a no-cors request without a key (the probe)', async () => {
    const seen: (RequestRedirect | undefined)[] = []
    const realFetch = globalThis.fetch
    globalThis.fetch = (async (_: RequestInfo | URL, init?: RequestInit) => {
      seen.push(init?.redirect)
      return new Response(null)
    }) as typeof fetch
    try {
      await providerFetch(BASE, { headers: { authorization: `Bearer ${KEY}` } })
      await providerFetch(BASE, { mode: 'cors' })
      await providerFetch(BASE, { mode: 'no-cors', redirect: 'follow' })
      await providerFetch(BASE, { mode: 'no-cors', headers: { authorization: `Bearer ${KEY}` } })
      assert.deepEqual(seen, ['error', 'error', 'follow', 'error'])
    } finally {
      globalThis.fetch = realFetch
    }
  })
})

describe('why there was no answer', () => {
  test('the server answers a plain request: CORS refused, with the setting to change', async () => {
    const { calls, fetchImpl } = recorder((_url, init) => {
      if (init?.mode === 'no-cors') return new Response(null, { status: 200 })
      throw new TypeError('Failed to fetch')
    })
    await assert.rejects(listLocal({ baseUrl: BASE, apiKey: KEY }, fetchImpl), (e) => {
      assert.ok(e instanceof ProviderError)
      assert.equal(e.code, 'local-cors')
      assert.equal(e.detail?.url, BASE)
      assert.match(e.detail?.fix ?? '', /^Ollama: OLLAMA_ORIGINS=/)
      return true
    })
    // The probe: no key, no credentials, no referrer (a no-cors request must follow redirects).
    const probe = calls.find((c) => c.init?.mode === 'no-cors')!
    assert.equal(probe.url, `${BASE}/models`)
    assert.equal(headersOf(probe.init).authorization, undefined)
    assert.equal(probe.init?.credentials, 'omit')
    assert.equal(probe.init?.referrerPolicy, 'no-referrer')
    assert.equal(probe.init?.redirect, 'follow')
    const { key, params } = toUserError(
      await unreachableError(BASE, async () => new Response(null)),
    )
    assert.equal(key, 'err.localCors')
    assert.equal(params?.url, BASE)
  })
  test('nothing answers at all: not running (or another address)', async () => {
    const { fetchImpl } = recorder(() => {
      throw new TypeError('Failed to fetch')
    })
    await assert.rejects(listLocal({ baseUrl: BASE }, fetchImpl), /local-unreachable/)
  })
  test('the setting by the usual port, else every server’s', () => {
    const o = 'https://agent.dudko.dev'
    assert.equal(corsFixFor('http://localhost:11434/v1', o), `Ollama: OLLAMA_ORIGINS=${o}`)
    assert.match(corsFixFor('http://localhost:1234/v1', o), /^LM Studio: .*--cors/)
    assert.match(corsFixFor('http://localhost:8080/v1', o), /^llama\.cpp: .*--cors-origins/)
    assert.match(corsFixFor('http://localhost:9931/v1', o), /^llama\.cpp: /)
    assert.match(corsFixFor('http://localhost:8000/v1', o), /^vLLM: .*--allowed-origins/)
    const all = corsFixFor('http://localhost:5000/v1', o)
    for (const name of ['Ollama', 'LM Studio', 'llama.cpp', 'vLLM']) assert.ok(all.includes(name))
  })
  test('a status is said as a status (401: the key), not as unreachable', async () => {
    const { fetchImpl } = recorder(() => new Response('{}', { status: 401 }))
    await assert.rejects(listLocal({ baseUrl: BASE, apiKey: KEY }, fetchImpl), /unauthorized/)
  })
  test('a server with no chat model: said as that', async () => {
    const { fetchImpl } = recorder(() =>
      Response.json({ data: [{ id: 'nomic-embed-text:latest' }] }),
    )
    await assert.rejects(listLocal({ baseUrl: BASE }, fetchImpl), /local-no-models/)
  })
  test('a run’s call that got no answer: the local server’s own sentence', () => {
    assert.equal(toUserError('[provider local no-answer]').key, 'err.localRun')
    assert.equal(toUserError('[provider qwen no-answer]').key, 'err.network')
  })
})

describe('how its models rank', () => {
  const google = parseGoogleModels(fixture('google-models.json'))
  const localModels = parseLocalModels(LOCAL.ollama)
  test('its own three: the biggest is Smart, the smallest Fast; never the embedding model', () => {
    const picks = pickTiers('local', localModels)!
    assert.deepEqual(
      TIERS.map((t) => picks[t].model.id),
      ['llama3.1:70b', 'qwen2.5:7b', 'llama3.2:3b'],
    )
  })
  test('free and of unknown quality', () => {
    assert.deepEqual(classesOf('local', localModels[0]), {
      quality: RANK_DATA.own.quality,
      cost: 0,
    })
  })
  test('alone: Auto across is its own three', () => {
    const across = acrossPicks([{ provider: 'local', models: localModels }])!
    const own = providerPicks('local', localModels)!
    for (const t of TIERS) assert.equal(across[t].model.id, own[t].model.id)
  })
  test('with a cloud provider: Smart is never local - even with a big window', () => {
    const big = localModels.map((m) => ({ ...m, contextWindow: 1_000_000 }))
    for (const models of [localModels, big]) {
      const across = acrossPicks([
        { provider: 'local', models },
        { provider: 'google', models: google },
      ])!
      assert.equal(across.smart.provider, 'google')
    }
  })
  test('Smart stays on the cloud even where the local model would win every other fact', () => {
    // A cloud listing of one light model (quality 2, like the local class) and local models that
    // read pictures with a window that fits: equal quality, and the local one is cheaper.
    const lite = google.filter((m) => /flash-lite/.test(m.id) && local.isChat(m)).slice(0, 1)
    assert.equal(lite.length, 1)
    const strong = localModels.map((m) => ({ ...m, contextWindow: 1_000_000, vision: true }))
    const across = acrossPicks([
      { provider: 'local', models: strong },
      { provider: 'google', models: lite },
    ])!
    assert.equal(across.smart.provider, 'google')
    assert.equal(across.cheap.provider, 'local')
  })
  test('with a cloud provider and the default window: nothing local (the window does not fit)', () => {
    const across = acrossPicks([
      { provider: 'local', models: localModels },
      { provider: 'google', models: google },
    ])!
    for (const t of TIERS) assert.equal(across[t].provider, 'google', t)
  })
  test('with a window that fits, the free model may be Fast', () => {
    const big = localModels.map((m) => ({ ...m, contextWindow: 200_000 }))
    const across = acrossPicks([
      { provider: 'local', models: big },
      { provider: 'google', models: google },
    ])!
    assert.equal(across.cheap.provider, 'local')
    assert.equal(across.smart.provider, 'google')
  })
  test('a run with a model without native tools is prompted; the window is the smallest', () => {
    const picks = providerPicks('local', localModels)!
    assert.deepEqual(runFacts(picks), {
      window: LOCAL_DEFAULT_WINDOW,
      images: false,
      prompted: true,
    })
    const native: ModelInfo[] = localModels.map((m) => ({ ...m, tools: true }))
    assert.equal(runFacts(providerPicks('local', native)!).prompted, false)
    assert.equal(runFacts(providerPicks('google', google)!).prompted, false)
  })
  test('the registry: last on the start screen', () => {
    assert.equal(PROVIDERS.local, local)
  })
})
