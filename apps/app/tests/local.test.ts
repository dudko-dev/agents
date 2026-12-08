import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { helperConfig } from '../src/agent/helpers.ts'
import { TIERS } from '../src/models/families.ts'
import { RANK_DATA, acrossPicks, classesOf, providerPicks } from '../src/models/rank.ts'
import { resolveRoles, runFacts } from '../src/models/roles.ts'
import { pickTiers } from '../src/models/tiers.ts'
import { ProviderError } from '../src/providers/errors.ts'
import { providerFetch } from '../src/providers/http.ts'
import { parseAnthropicModels } from '../src/providers/list/anthropic.ts'
import { parseGoogleModels } from '../src/providers/list/google.ts'
import { listLocal, parseLocalModels } from '../src/providers/list/local.ts'
import {
  LOCAL_DEFAULT_WINDOW,
  LOCAL_IMAGE_ID,
  corsFixFor,
  guardedFetch,
  imageFetch,
  local,
  localAuthHeaders,
  localBaseUrlOf,
  localFactsOf,
  localNetworkDenied,
  unreachableError,
} from '../src/providers/local.ts'
import {
  addressSpaceOf,
  checkLocalUrl,
  isLoopbackUrl,
  isUnderBase,
} from '../src/providers/local-url.ts'
import { PROVIDERS } from '../src/providers/registry.ts'
import { providerMarker, toUserError } from '../src/providers/user-error.ts'
import {
  canMakeImages,
  imagesTakeReferences,
  pickImageModel,
  resolveImageProvider,
} from '../src/models/image.ts'
import { eligibleModels } from '../src/models/tiers.ts'
import type { ModelInfo } from '../src/providers/types.ts'

/** One of the person's servers (`local:<id>`): every guard holds for each of them. */
const S = 'local:main' as const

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
      // An endpoint that was the whole path: the root the person gave, never /v1 in its place.
      ['http://localhost:11434/models', 'http://localhost:11434'],
      ['https://llm.example.org/chat/completions', 'https://llm.example.org'],
      ['https://llm.example.org/api/models/', 'https://llm.example.org/api'],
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
      // `name:digits` reads as a host and a port - but these are schemes, and said as such.
      ['javascript:1', 'scheme'],
      ['JAVASCRIPT:alert(1)', 'scheme'],
      ['data:1', 'scheme'],
      ['file:1', 'scheme'],
      ['data:text/plain,hi', 'scheme'],
      ['blob:https://agent.dudko.dev/x', 'scheme'],
      // http(s) without `//`: a mistyped address, not another scheme.
      ['https:evil.example', 'invalid'],
      ['http:localhost:11434', 'invalid'],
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
    // By the host, not the scheme: https://localhost is this device too.
    assert.equal(isLoopbackUrl('https://localhost:1/v1'), true)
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

describe('where a host is (the browser permission that applies to it)', () => {
  test('loopback, the local network, public - by the name or address, never the scheme', () => {
    const cases: [string, string][] = [
      ['http://localhost:11434/v1', 'loopback'],
      ['https://localhost:8443/v1', 'loopback'],
      ['https://ollama.localhost/v1', 'loopback'],
      ['http://127.0.0.1:8080/v1', 'loopback'],
      ['https://127.9.9.9/v1', 'loopback'],
      ['https://[::1]:8443/v1', 'loopback'],
      ['https://[::ffff:127.0.0.1]/v1', 'loopback'],
      ['https://192.168.1.20:8443/v1', 'local'],
      ['https://10.0.0.5/v1', 'local'],
      ['https://172.16.0.1/v1', 'local'],
      ['https://172.31.255.1/v1', 'local'],
      ['https://169.254.1.1/v1', 'local'],
      ['https://[fd12:3456::1]/v1', 'local'],
      ['https://[fe80::1]/v1', 'local'],
      ['https://my-pc.local/v1', 'local'],
      ['https://172.32.0.1/v1', 'public'],
      ['https://11.0.0.1/v1', 'public'],
      ['https://llm.example.org/v1', 'public'],
      ['https://localhost.example.org/v1', 'public'],
      ['https://[2001:db8::1]/v1', 'public'],
      ['not a url', 'public'],
    ]
    for (const [url, space] of cases) assert.equal(addressSpaceOf(url), space, url)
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
    // `meta` (llama-server's) documents no window the server runs with: nothing read from it.
    assert.equal(
      parseLocalModels({ data: [{ id: 'c', meta: { n_ctx: 16384, n_ctx_train: 131072 } }] })[0]
        .contextWindow,
      LOCAL_DEFAULT_WINDOW,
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

  test('no more than 5,000 models are kept (a gateway lists thousands)', () => {
    const data = Array.from({ length: 6000 }, (_, i) => ({ id: `m${i}` }))
    assert.equal(parseLocalModels({ data }).length, 5000)
  })
})

describe('what the person says of the models', () => {
  test('defaults: prompted tools, no pictures, the listing’s window else 4,096 (Ollama’s own)', () => {
    assert.equal(LOCAL_DEFAULT_WINDOW, 4096)
    assert.deepEqual(localFactsOf({}), {
      tools: false,
      vision: false,
      window: undefined,
      defaultWindow: LOCAL_DEFAULT_WINDOW,
      imageModel: undefined,
      imageEdits: false,
      speechModel: undefined,
    })
  })
  test('native tools, pictures, a window - the person’s window wins over the listing’s', () => {
    const credential = { tools: 'native', images: 'yes', window: '32 768' }
    assert.deepEqual(localFactsOf(credential), {
      tools: true,
      vision: true,
      window: 32768,
      defaultWindow: LOCAL_DEFAULT_WINDOW,
      imageModel: undefined,
      imageEdits: false,
      speechModel: undefined,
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
  test('the capabilities: chat, images and read aloud (each only with a listed model) - no search, speech to text or embeddings', () => {
    assert.deepEqual(
      Object.entries(local.capabilities).filter(([, v]) => v),
      [
        ['chat', true],
        ['imageGeneration', true],
        ['speech', true],
      ],
    )
    assert.equal(local.image?.onlyListed, true)
    assert.equal(local.speech?.onlyListed, true)
    for (const k of ['search', 'transcription', 'embeddings'] as const)
      assert.equal(local[k], undefined, k)
  })
})

/** A fetch that records every request and answers from `answer`. */
const recorder = (answer: (url: string, init?: RequestInit) => Response | Promise<Response>) => {
  const calls: { url: string; init?: RequestInit; input: RequestInfo | URL }[] = []
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url
    calls.push({ url, init, input })
    return answer(url, init)
  }
  return { calls, fetchImpl }
}
const headersOf = (init?: RequestInit): Record<string, string> =>
  Object.fromEntries(new Headers(init?.headers).entries())

/** The browser's `navigator.permissions`, answered by `state` for each name queried. */
const stubPermissions = (state: (name: string) => PermissionState): (() => void) => {
  const real = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      onLine: true,
      permissions: {
        query: async ({ name }: { name: string }) => ({ state: state(name) }),
      },
    },
  })
  return () => {
    if (real) Object.defineProperty(globalThis, 'navigator', real)
    else delete (globalThis as { navigator?: unknown }).navigator
  }
}

describe('the key goes only to the base URL', () => {
  test('the listing: one GET to {base}/models, the key in a header, no redirect followed', async () => {
    const { calls, fetchImpl } = recorder(() => Response.json(LOCAL.ollama))
    const listing = await listLocal(S, { baseUrl: BASE, apiKey: KEY }, fetchImpl, 5)
    assert.equal(listing.provider, S)
    assert.equal(listing.fetchedAt, 5)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, `${BASE}/models`)
    assert.equal(calls[0].init?.redirect, 'error')
    assert.equal(headersOf(calls[0].init).authorization, `Bearer ${KEY}`)
    assert.ok(!calls[0].url.includes(KEY))
  })
  test('no key: no Authorization header at all', async () => {
    const { calls, fetchImpl } = recorder(() => Response.json(LOCAL.ollama))
    await listLocal(S, { baseUrl: BASE }, fetchImpl)
    assert.equal(headersOf(calls[0].init).authorization, undefined)
    assert.deepEqual(localAuthHeaders({ apiKey: '' }), {})
  })
  test('a refused address never reaches fetch', async () => {
    const { calls, fetchImpl } = recorder(() => Response.json(LOCAL.ollama))
    await assert.rejects(
      listLocal(S, { baseUrl: 'http://192.168.1.2:11434', apiKey: KEY }, fetchImpl),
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
      await assert.rejects(
        guarded(url, { method: 'POST' }),
        (e) =>
          e instanceof ProviderError && e.code === 'local-url-outside' && e.detail?.base === BASE,
        url,
      )
    await assert.rejects(guarded(new URL('https://evil.example/v1')), /local-url-outside/)
    await assert.rejects(guarded(new Request('https://evil.example/v1')), /local-url-outside/)
    assert.deepEqual(
      calls.map((c) => c.url),
      [`${BASE}/chat/completions`],
    )
    // Said as what it is: a request outside the server's address, not "not a server address".
    const said = toUserError(new ProviderError('local-url-outside', undefined, { base: BASE }))
    assert.equal(said.key, 'err.localUrlOutside')
    assert.equal(said.params?.base, BASE)
  })
  test('a Request object goes on whole - its headers and body kept', async () => {
    const { calls, fetchImpl } = recorder(() => new Response('{}'))
    const request = new Request(`${BASE}/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' },
      body: '{"model":"m"}',
    })
    await guardedFetch(BASE, fetchImpl)(request)
    assert.equal(calls.length, 1)
    const sent = calls[0].input as Request
    assert.ok(sent instanceof Request)
    assert.equal(sent.headers.get('authorization'), `Bearer ${KEY}`)
    assert.equal(await sent.text(), '{"model":"m"}')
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
        /local-url-outside/,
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
  test('redirects are errors - but for a no-cors request without a key or a cookie (the probe)', async () => {
    const seen: (RequestRedirect | undefined)[] = []
    const realFetch = globalThis.fetch
    globalThis.fetch = (async (_: RequestInfo | URL, init?: RequestInit) => {
      seen.push(init?.redirect)
      return new Response(null)
    }) as typeof fetch
    try {
      await providerFetch(BASE, { headers: { authorization: `Bearer ${KEY}` } })
      await providerFetch(BASE, { mode: 'cors' })
      await providerFetch(BASE, { mode: 'no-cors', credentials: 'omit', redirect: 'follow' })
      await providerFetch(BASE, {
        mode: 'no-cors',
        credentials: 'omit',
        headers: { authorization: `Bearer ${KEY}` },
      })
      // A no-cors request that may carry a cookie (any credentials but `omit`): not followed.
      await providerFetch(BASE, { mode: 'no-cors', redirect: 'follow' })
      await providerFetch(BASE, { mode: 'no-cors', credentials: 'include' })
      await providerFetch(BASE, { mode: 'no-cors', credentials: 'same-origin' })
      assert.deepEqual(seen, ['error', 'error', 'follow', 'error', 'error', 'error', 'error'])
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
    await assert.rejects(listLocal(S, { baseUrl: BASE, apiKey: KEY }, fetchImpl), (e) => {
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
  test('the browser permission: asked by the host, never the legacy name; none for a public host', async () => {
    const asked: string[] = []
    let state: PermissionState = 'prompt'
    const restore = stubPermissions((name) => {
      asked.push(name)
      return state
    })
    try {
      const cases: [string, string[]][] = [
        ['http://localhost:11434/v1', ['loopback-network']],
        ['http://127.0.0.1:8080/v1', ['loopback-network']],
        ['https://localhost:8443/v1', ['loopback-network']],
        ['https://192.168.1.20:8443/v1', ['local-network']],
        ['https://my-pc.local/v1', ['local-network']],
        ['https://llm.example.org/v1', []],
      ]
      for (const [base, names] of cases) {
        asked.length = 0
        assert.equal(await localNetworkDenied(base), false, base)
        assert.deepEqual(asked, names, base)
      }
      state = 'denied'
      for (const [base, names] of cases) {
        asked.length = 0
        assert.equal(await localNetworkDenied(base), names.length > 0, base)
      }
      // Whatever was asked: never the legacy name, whose query crashes older Chrome's renderer.
      assert.ok(!asked.includes('local-network-access'))
    } finally {
      restore()
    }
  })
  test('the permission refused: said as that - before any probe; a public host never is', async () => {
    const restore = stubPermissions(() => 'denied')
    try {
      const { calls, fetchImpl } = recorder(() => {
        throw new TypeError('Failed to fetch')
      })
      await assert.rejects(listLocal(S, { baseUrl: BASE }, fetchImpl), (e) => {
        assert.ok(e instanceof ProviderError)
        assert.equal(e.code, 'local-blocked')
        assert.equal(e.detail?.url, BASE)
        return true
      })
      // The listing's request, and no probe after it: the permission already says why.
      assert.equal(calls.length, 1)
      assert.equal(calls[0].init?.mode, undefined)
      const { key, params } = toUserError(await unreachableError(BASE, fetchImpl))
      assert.equal(key, 'err.localBlocked')
      assert.equal(params?.url, BASE)
      // A public https server that does not answer: nothing listens there - never "blocked".
      const remote = 'https://llm.example.org/v1'
      await assert.rejects(listLocal(S, { baseUrl: remote }, fetchImpl), /local-unreachable/)
    } finally {
      restore()
    }
  })
  test('nothing answers at all: not running (or another address)', async () => {
    const { fetchImpl } = recorder(() => {
      throw new TypeError('Failed to fetch')
    })
    await assert.rejects(listLocal(S, { baseUrl: BASE }, fetchImpl), /local-unreachable/)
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
    await assert.rejects(listLocal(S, { baseUrl: BASE, apiKey: KEY }, fetchImpl), /unauthorized/)
  })
  test('a server with no chat model: said as that', async () => {
    const { fetchImpl } = recorder(() =>
      Response.json({ data: [{ id: 'nomic-embed-text:latest' }] }),
    )
    await assert.rejects(listLocal(S, { baseUrl: BASE }, fetchImpl), /local-no-models/)
  })
  test('a run’s call that got no answer: the local server’s own sentence', () => {
    assert.equal(toUserError('[provider local:main no-answer]').key, 'err.localRun')
    assert.equal(toUserError('[provider qwen no-answer]').key, 'err.network')
  })
})

describe('how its models rank', () => {
  const google = parseGoogleModels(fixture('google-models.json'))
  const localModels = parseLocalModels(LOCAL.ollama)
  test('its own three: the biggest is Smart, the smallest Fast; never the embedding model', () => {
    const picks = pickTiers(S, localModels)!
    assert.deepEqual(
      TIERS.map((t) => picks[t].model.id),
      ['llama3.1:70b', 'qwen2.5:7b', 'llama3.2:3b'],
    )
  })
  test('free and of unknown quality', () => {
    assert.deepEqual(classesOf(S, localModels[0]), {
      quality: RANK_DATA.own.quality,
      cost: 0,
    })
  })
  test('alone: Auto across is its own three', () => {
    const across = acrossPicks([{ provider: S, models: localModels }])!
    const own = providerPicks(S, localModels)!
    for (const t of TIERS) assert.equal(across[t].model.id, own[t].model.id)
  })
  test('with a cloud provider: Smart is never local - even with a big window', () => {
    const big = localModels.map((m) => ({ ...m, contextWindow: 1_000_000 }))
    for (const models of [localModels, big]) {
      const across = acrossPicks([
        { provider: S, models },
        { provider: 'google', models: google },
      ])!
      assert.equal(across.smart.provider, 'google')
    }
  })
  test('Smart stays on the cloud even where the local model would win every other fact', () => {
    // A cloud listing of one light model (quality 2, like the local class) and local models that
    // read pictures, call tools natively and have a window that fits: equal quality, and the local
    // one is cheaper.
    const lite = google.filter((m) => /flash-lite/.test(m.id) && local.isChat(m)).slice(0, 1)
    assert.equal(lite.length, 1)
    const strong = localModels.map((m) => ({
      ...m,
      contextWindow: 1_000_000,
      vision: true,
      tools: true,
    }))
    const across = acrossPicks([
      { provider: S, models: strong },
      { provider: 'google', models: lite },
    ])!
    assert.equal(across.smart.provider, 'google')
    assert.equal(across.cheap.provider, S)
  })
  test('with a cloud provider and the default window: nothing local (the window does not fit)', () => {
    const across = acrossPicks([
      { provider: S, models: localModels },
      { provider: 'google', models: google },
    ])!
    for (const t of TIERS) assert.equal(across[t].provider, 'google', t)
  })
  test('with a window that fits and native tool calls, the free model may be Fast', () => {
    const big = localModels.map((m) => ({ ...m, contextWindow: 200_000, tools: true }))
    const across = acrossPicks([
      { provider: S, models: big },
      { provider: 'google', models: google },
    ])!
    assert.equal(across.cheap.provider, S)
    assert.equal(across.smart.provider, 'google')
    assert.equal(runFacts(across).prompted, false)
  })
  test('prompted tool calls (the default): no Auto role while a native model is connected', () => {
    // vLLM's listing says its window (131,072 - it fits); its tool calls are left prompted.
    const vllm = parseLocalModels(LOCAL.vllm)
    assert.equal(vllm[0].contextWindow, 131072)
    assert.equal(vllm[0].tools, false)
    const anthropic: ModelInfo[] = fixture('anthropic-models.json').pages.flatMap((p: unknown) =>
      parseAnthropicModels(p),
    )
    const big = localModels.map((m) => ({ ...m, contextWindow: 1_000_000 }))
    for (const [cloud, models, own] of [
      ['anthropic', anthropic, vllm],
      ['google', google, vllm],
      ['google', google, big],
    ] as const) {
      const across = acrossPicks([
        { provider: S, models: own },
        { provider: cloud, models },
      ])!
      for (const t of TIERS) assert.equal(across[t].provider, cloud, `${cloud} ${t}`)
      // So the run keeps the cloud's native tool calls.
      assert.equal(runFacts(across).prompted, false, cloud)
    }
  })
  test('one cloud model: it takes every role again - never the prompted local model, unused', () => {
    const lite = google.filter((m) => /flash-lite/.test(m.id) && local.isChat(m)).slice(0, 1)
    const big = localModels.map((m) => ({ ...m, contextWindow: 1_000_000 }))
    const across = acrossPicks([
      { provider: S, models: big },
      { provider: 'google', models: lite },
    ])!
    for (const t of TIERS) assert.equal(across[t].model.id, lite[0].id, t)
    assert.equal(runFacts(across).prompted, false)
  })
  test('only the local server connected: it takes every role, prompted', () => {
    const vllm = parseLocalModels(LOCAL.vllm)
    for (const models of [localModels, vllm]) {
      const { picks } = resolveRoles({
        operator: S,
        connected: [S],
        listings: [{ provider: S, models }],
        choices: {},
        across: true,
      })
      for (const t of TIERS) assert.equal(picks![t].provider, S, t)
      assert.equal(runFacts(picks!).prompted, true)
    }
  })
  test('"Auto across providers" off - the person’s choice: the chat provider’s own three', () => {
    // With the local server answering in the chat, all three are its own, Smart too (README:
    // "Roles"); with the switch on - the default with two providers - Smart is the cloud's.
    const input = {
      operator: S,
      connected: [S, 'google'] as const,
      listings: [
        { provider: S, models: localModels },
        { provider: 'google' as const, models: google },
      ],
      choices: {},
    }
    const off = resolveRoles({ ...input, across: false }).picks!
    for (const t of TIERS) assert.equal(off[t].provider, S, t)
    const on = resolveRoles({ ...input, across: true }).picks!
    assert.equal(on.smart.provider, 'google')
  })
  test('a run with a model without native tools is prompted; the window is the smallest', () => {
    const picks = providerPicks(S, localModels)!
    assert.deepEqual(runFacts(picks), {
      window: LOCAL_DEFAULT_WINDOW,
      images: false,
      prompted: true,
    })
    const native: ModelInfo[] = localModels.map((m) => ({ ...m, tools: true }))
    assert.equal(runFacts(providerPicks(S, native)!).prompted, false)
    assert.equal(runFacts(providerPicks('google', google)!).prompted, false)
  })
  test('the helpers: a model without native tool calls runs its loop prompted', () => {
    const model = {} as Parameters<typeof helperConfig>[0]
    assert.equal(helperConfig(model, 32_000, true).toolMode, 'prompted')
    assert.equal(helperConfig(model, 32_000).toolMode, undefined)
    assert.equal(helperConfig(model, 32_000, false).toolMode, undefined)
  })
  test('the registry: last on the start screen', () => {
    assert.equal(PROVIDERS.local, local)
  })
})

/** A tiny PNG (the signature and an IHDR are enough for what is checked here). */
const PNG = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82])
const PNG64 = Buffer.from(PNG).toString('base64')

describe('pictures through the server (POST /images/generations)', () => {
  const OLLAMA = { object: 'list', data: ['llama3.2:3b', 'x/z-image-turbo'].map((id) => ({ id })) }
  test('an image model found by its id - never a chat model, never a role', () => {
    for (const id of [
      'x/z-image-turbo',
      'x/flux2-klein',
      'stablediffusion',
      'sd-1.5-ggml',
      'sdxl-turbo',
      'flux.1-dev',
      'dreamshaper',
      'Qwen/Qwen-Image',
      'tencent/HunyuanImage-2.1',
      'dall-e-3',
      'gpt-image-1',
    ])
      assert.ok(LOCAL_IMAGE_ID.test(id), id)
    for (const id of [
      'llama3.2:3b',
      'qwen2.5:7b',
      'gemma3:12b',
      'llava:13b',
      'qwen2.5-vl:7b',
      'mistral-small3.2',
      'nomic-embed-text',
      'phi4-mini',
      'deepseek-r1:14b',
    ])
      assert.ok(!LOCAL_IMAGE_ID.test(id), id)
    const models = parseLocalModels(OLLAMA)
    const image = models.find((m) => m.id === 'x/z-image-turbo')!
    assert.equal(image.image, true)
    assert.equal(image.imageEdits, undefined, 'reference pictures only on the person’s word')
    assert.equal(local.isChat(image), false)
    assert.deepEqual(
      eligibleModels(S, models).map((m) => m.id),
      ['llama3.2:3b'],
    )
    assert.ok(!JSON.stringify(pickTiers(S, models)).includes('z-image'), 'no role')
  })
  test('named in the form: that model only (added when the listing lacks it), with edits on the person’s word', () => {
    const named = parseLocalModels(OLLAMA, { imageModel: ' sdxl ' })
    assert.deepEqual(
      named.filter((m) => m.image).map((m) => m.id),
      ['sdxl'],
      'the guess gives way to the person’s word',
    )
    assert.equal(named.find((m) => m.id === 'x/z-image-turbo')!.image, undefined)
    const edits = parseLocalModels(OLLAMA, { imageEdits: 'yes' })
    const m = edits.find((x) => x.image)!
    assert.equal(m.imageEdits, true)
    assert.equal(imagesTakeReferences(S, m), true)
    assert.equal(
      imagesTakeReferences(
        S,
        parseLocalModels(OLLAMA).find((x) => x.image),
      ),
      false,
    )
    // Anything else than "yes" is the safe value.
    assert.equal(localFactsOf({ imageEdits: 'true' }).imageEdits, false)
    assert.equal(localFactsOf({ imageModel: '   ' }).imageModel, undefined)
  })
  test("a server of pictures (or speech) only is one of the person's servers: listed, no role", async () => {
    const pictures = recorder(() => Response.json({ data: [{ id: 'stablediffusion' }] }))
    const listing = await listLocal(S, { baseUrl: BASE }, pictures.fetchImpl)
    assert.equal(listing.provider, S)
    assert.deepEqual(
      listing.models.map((m) => [m.id, m.image === true]),
      [['stablediffusion', true]],
    )
    assert.equal(pickTiers(S, listing.models), undefined, 'never a chat role')
    const speech = recorder(() => Response.json({ data: [{ id: 'tts-1-hd' }] }))
    assert.equal((await listLocal(S, { baseUrl: BASE }, speech.fetchImpl)).models[0]?.speech, true)
    // Nothing it could do at all (an embedding model only): said as that.
    const none = recorder(() => Response.json({ data: [{ id: 'nomic-embed-text' }] }))
    await assert.rejects(listLocal(S, { baseUrl: BASE }, none.fetchImpl), /local-no-models/)
  })
  test('it makes pictures only with an image model in its listing - then under Auto as any provider', () => {
    const chatOnly = parseLocalModels({ data: [{ id: 'llama3.2:3b' }] })
    const withImage = parseLocalModels(OLLAMA)
    assert.equal(canMakeImages(S), false, 'no listing read: not yet')
    assert.equal(canMakeImages(S, [{ provider: S, models: chatOnly }]), false)
    assert.equal(canMakeImages(S, [{ provider: S, models: withImage }]), true)
    assert.equal(canMakeImages('openai', []), true, 'a cloud provider: as before')
    const of = (
      models: ModelInfo[],
      over: Partial<Parameters<typeof resolveImageProvider>[0]> = {},
    ) =>
      resolveImageProvider({
        enabled: true,
        chosen: undefined,
        operator: S,
        connected: [S, 'openai'],
        listings: [{ provider: S, models }],
        ...over,
      })
    assert.equal(of(withImage), S, 'the chat’s provider makes them')
    assert.equal(of(chatOnly), 'openai', 'no image model on the server: the next that can')
    assert.equal(of(withImage, { operator: 'openai' }), 'openai')
    assert.equal(of(withImage, { operator: 'openai', chosen: S }), S, 'the person’s choice')
    assert.equal(of(chatOnly, { connected: [S] }), undefined)
    assert.equal(pickImageModel(S, withImage)?.model.id, 'x/z-image-turbo')
    assert.equal(pickImageModel(S, chatOnly), undefined)
  })
  test('its fetch: the base with the key; a picture URL of the server’s own origin without it; nothing elsewhere', async () => {
    const { calls, fetchImpl } = recorder(() => new Response('{}'))
    const f = imageFetch(BASE, fetchImpl)
    await f(`${BASE}/images/generations`, {
      method: 'POST',
      headers: { authorization: `Bearer ${KEY}` },
      body: '{}',
    })
    await f('http://localhost:11434/generated-images/a.png', {
      headers: { authorization: `Bearer ${KEY}`, accept: 'image/*' },
    })
    assert.deepEqual(
      calls.map((c) => [c.url, headersOf(c.init).authorization]),
      [
        [`${BASE}/images/generations`, `Bearer ${KEY}`],
        ['http://localhost:11434/generated-images/a.png', undefined],
      ],
    )
    assert.equal(calls[1].init?.method, 'GET')
    for (const [url, init] of [
      ['https://cdn.example/a.png', {}],
      ['http://localhost:11435/generated-images/a.png', {}],
      ['http://127.0.0.1:11434/generated-images/a.png', {}],
      ['http://localhost:11434/generated-images/a.png', { method: 'POST', body: 'x' }],
    ] as const)
      await assert.rejects(
        f(url, init),
        (e) => e instanceof ProviderError && e.code === 'local-image-elsewhere',
        url,
      )
    await assert.rejects(f(new Request('http://localhost:11434/x.png')), /local-image-elsewhere/)
    assert.equal(calls.length, 2)
    // In words: the app's own refusal, not "the server did not answer".
    const marker = providerMarker(S, new ProviderError('local-image-elsewhere'))
    assert.equal(marker, '[provider local:main elsewhere]')
    assert.equal(toUserError(`Image failed ${marker}`).key, 'err.localImageElsewhere')
    assert.equal(toUserError('[provider local:main no-answer]').key, 'err.localRun')
  })
  test('the image model: b64_json and url answers, the key to the base only, edits as multipart', async () => {
    const seen: { url: string; method: string; auth: string | null; body: unknown }[] = []
    let answer: (url: string) => Response = () => Response.json({ data: [{ b64_json: PNG64 }] })
    const realFetch = globalThis.fetch
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      seen.push({
        url,
        method: init?.method ?? 'GET',
        auth: new Headers(init?.headers).get('authorization'),
        body: init?.body,
      })
      return answer(url)
    }) as typeof fetch
    try {
      const { generateImage } = await import('ai')
      const model = await local.image!.build('x/z-image-turbo', { baseUrl: BASE, apiKey: KEY })
      const one = await generateImage({ model, prompt: 'a fox', n: 1 })
      assert.deepEqual([...one.image.uint8Array], [...PNG])
      assert.equal(seen.length, 1)
      assert.equal(seen[0].url, `${BASE}/images/generations`)
      assert.equal(seen[0].auth, `Bearer ${KEY}`)
      const sent = JSON.parse(String(seen[0].body))
      assert.equal(sent.model, 'x/z-image-turbo')
      assert.equal(sent.prompt, 'a fox')
      // No `response_format`: LocalAI refuses the string form; the server's default is read.
      assert.equal(sent.response_format, undefined)
      // The url form (LocalAI's default): read from the server's own origin, without the key.
      seen.length = 0
      answer = (url) =>
        url.endsWith('/images/generations')
          ? Response.json({ data: [{ url: 'http://localhost:11434/generated-images/b.png' }] })
          : new Response(PNG, { headers: { 'content-type': 'image/png' } })
      const two = await generateImage({ model, prompt: 'a fox', n: 1 })
      assert.deepEqual([...two.image.uint8Array], [...PNG])
      assert.deepEqual(
        seen.map((s) => [s.url, s.auth]),
        [
          [`${BASE}/images/generations`, `Bearer ${KEY}`],
          ['http://localhost:11434/generated-images/b.png', null],
        ],
      )
      // A url on another host: refused before it leaves.
      seen.length = 0
      answer = () => Response.json({ data: [{ url: 'https://elsewhere.example/c.png' }] })
      await assert.rejects(generateImage({ model, prompt: 'a fox', n: 1 }), /local-image-elsewhere/)
      assert.deepEqual(
        seen.map((s) => s.url),
        [`${BASE}/images/generations`],
      )
      // Reference pictures: POST /images/edits, multipart, the picture as `image`.
      seen.length = 0
      answer = () => Response.json({ data: [{ b64_json: PNG64 }] })
      await generateImage({
        model,
        prompt: { text: 'like this', images: [PNG] },
        n: 1,
      })
      assert.equal(seen[0].url, `${BASE}/images/edits`)
      assert.equal(seen[0].auth, `Bearer ${KEY}`)
      assert.ok(seen[0].body instanceof FormData)
      assert.ok((seen[0].body as FormData).get('image') instanceof Blob)
      // No key: no Authorization header.
      seen.length = 0
      const open = await local.image!.build('x/z-image-turbo', { baseUrl: BASE })
      await generateImage({ model: open, prompt: 'a fox', n: 1 })
      assert.equal(seen[0].auth, null)
      // A stored address that breaks a rule: no model at all.
      await assert.rejects(local.image!.build('m', { baseUrl: 'http://10.0.0.1:1' }), /insecure/)
    } finally {
      globalThis.fetch = realFetch
    }
  })
})
