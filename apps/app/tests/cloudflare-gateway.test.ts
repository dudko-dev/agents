import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { generateImage, generateSpeech, transcribe } from 'ai'
import { restoreBackup } from '../src/backup/restore.ts'
import { checkKeys, openBackup } from '../src/backup/read.ts'
import { decryptKeys } from '../src/backup/keys.ts'
import { makeBackup } from '../src/backup/write.ts'
import { imageModels, pickImageModel } from '../src/models/image.ts'
import { modelUseOf, modelsInUse } from '../src/models/in-use.ts'
import { pickVoiceModel, voiceModels } from '../src/models/voice.ts'
import {
  GATEWAY_PICTURE_MODELS,
  cloudflareGateway,
  gatewayFetch,
  gatewayHeadersOf,
  gatewayModelGated,
  gatewayModelGone,
  gatewayModelUrl,
  gatewayRequestBody,
  workersModelOf,
} from '../src/providers/cloudflare-gateway.ts'
import {
  GatewayError,
  gatewayImageModel,
  gatewaySpeechModel,
  gatewayTranscriptionModel,
  pictureOf,
  toBase64,
  type NativeModel,
} from '../src/providers/cloudflare-gateway-media.ts'
import { ProviderError } from '../src/providers/errors.ts'
import { listGateway, parseGatewayModels } from '../src/providers/list/cloudflare-gateway.ts'
import { checkGatewayUrl } from '../src/providers/local-url.ts'
import { toUserError, providerMarker } from '../src/providers/user-error.ts'
import { failedCallOf, isModelUnavailable } from '../src/providers/unavailable.ts'
import { GATEWAY_PROVIDERS, isGatewayProvider, isOwnEndpoint } from '../src/providers/types.ts'
import type { Credential } from '../src/providers/types.ts'
import { DEFAULT_SETTINGS, parseSettings } from '../src/state/settings.ts'
import { World, bytesOf, fullWorld } from './helpers/backup.ts'

/**
 * "Cloudflare AI Gateway" (`providers/cloudflare-gateway.ts`): the address, the two routes under
 * it, the headers, the listing and the native adapters - on a fake `fetch` that answers as the
 * gateway does (the shapes measured on one, ids and texts placeholders). No key, no real call.
 */

const BASE = 'https://gateway.example'
const TOKEN = 'cf-test-gateway-token'
const ACCESS = { accessClientId: 'test-id.access', accessClientSecret: 'test-access-secret' }
const FLUX = 'workers-ai/@cf/black-forest-labs/flux-1-schnell'
const AURA = 'workers-ai/@cf/deepgram/aura-2-en'
const WHISPER = 'workers-ai/@cf/openai/whisper-large-v3-turbo'

const LISTING = JSON.parse(
  readFileSync(new URL('./fixtures/gateway-models.json', import.meta.url), 'utf8'),
)

/** A 1×1 PNG and the start of a JPEG: what the sniffing reads. */
const PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpa9gAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
)
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1])
const MP3 = new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0])

interface Call {
  url: string
  method: string
  headers: Headers
  body: unknown
}

/** A `fetch` that records each call and answers with `answer`. */
const fake = (answer: (call: Call) => Response) => {
  const calls: Call[] = []
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = input instanceof Request ? input : undefined
    const call: Call = {
      url: req?.url ?? String(input),
      method: init?.method ?? req?.method ?? 'GET',
      headers: new Headers(init?.headers ?? req?.headers),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body,
    }
    calls.push(call)
    return answer(call)
  }) as typeof fetch
  return { calls, fetchImpl }
}

/** A Workers AI model at `url`, answered by `fetch`. */
const native = (modelId: string, url: string, fetch: typeof globalThis.fetch): NativeModel => ({
  modelId,
  url,
  fetch,
})

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
const binary = (bytes: Uint8Array, type: string) =>
  new Response(bytes as Uint8Array<ArrayBuffer>, { status: 200, headers: { 'content-type': type } })

const workersError = (status: number, code: number, message: string) =>
  json({ result: null, success: false, errors: [{ code, message }], messages: [] }, status)
const gatewayErrorBody = (code: number, message: string) => ({
  success: false,
  result: [],
  messages: [],
  error: [{ code, message }],
  name: 'AiGatewayError',
  internalCode: code,
})

const code = (expected: string) => (err: unknown) => {
  assert.ok(err instanceof ProviderError, String(err))
  assert.equal(err.code, expected)
  return true
}

describe('the gateway address', () => {
  test('the base, however it was pasted: no /v1 added, the endpoints cut off', () => {
    const cases: [string, string][] = [
      ['https://gateway.example', BASE],
      ['https://gateway.example/', BASE],
      ['gateway.example', BASE],
      ['gateway.example/compat', BASE],
      ['https://gateway.example/compat/', BASE],
      ['https://gateway.example/compat/chat/completions', BASE],
      ['https://gateway.example/compat/models', BASE],
      ['https://gateway.example/workers-ai/@cf/black-forest-labs/flux-1-schnell', BASE],
      ['https://gateway.example/workers-ai', BASE],
      ['https://gateway.example//', BASE],
      [
        'https://gateway.ai.cloudflare.com/v1/acct/gw/compat',
        'https://gateway.ai.cloudflare.com/v1/acct/gw',
      ],
      // An address that does not end with /compat is the base as it is.
      ['https://gateway.example/ai/v1', 'https://gateway.example/ai/v1'],
      ['https://gateway.example/compatible', 'https://gateway.example/compatible'],
      ['localhost:8787', 'http://localhost:8787'],
      ['http://127.0.0.1:8787/compat', 'http://127.0.0.1:8787'],
    ]
    for (const [typed, url] of cases)
      assert.deepEqual(checkGatewayUrl(typed), { ok: true, url }, typed)
  })

  test('refused by the rules of a server’s address', () => {
    const cases: [string, string][] = [
      ['', 'invalid'],
      ['http://gateway.example', 'insecure-host'],
      ['https://user:pass@gateway.example', 'userinfo'],
      ['https://gateway.example/?k=1', 'query'],
      ['ftp://gateway.example', 'scheme'],
    ]
    for (const [typed, problem] of cases)
      assert.deepEqual(checkGatewayUrl(typed), { ok: false, problem }, typed)
  })
})

describe('the native route', () => {
  test('a listed id and a typed one give one URL: the @ and the slashes as they are', () => {
    const url = `${BASE}/workers-ai/@cf/black-forest-labs/flux-1-schnell`
    for (const id of [FLUX, '@cf/black-forest-labs/flux-1-schnell'])
      assert.equal(gatewayModelUrl({ baseUrl: `${BASE}/compat/` }, id), url, id)
    assert.equal(workersModelOf('@hf/org/model-1.5'), '@hf/org/model-1.5')
  })
  test('anything else is no Workers AI id: no request leaves the route', () => {
    for (const id of [
      'openai/gpt-image-1',
      '@cf/../secret',
      '@cf/a/..',
      '@cf/a/b/c',
      '@cf/a',
      '@cf/a/b?x=1',
      '@cf/a/b#y',
      '@cf/a/%2e%2e',
    ]) {
      assert.equal(workersModelOf(id), undefined, id)
      assert.throws(() => gatewayModelUrl({ baseUrl: BASE }, id), code('cf-model'), id)
    }
  })
})

describe('the headers', () => {
  test('the token as cf-aig-authorization, the Access pair as its two headers, nothing else', () => {
    assert.deepEqual(gatewayHeadersOf({ baseUrl: BASE }), {}, 'no token works')
    assert.deepEqual(gatewayHeadersOf({ apiKey: TOKEN }), {
      'cf-aig-authorization': `Bearer ${TOKEN}`,
    })
    assert.deepEqual(gatewayHeadersOf({ apiKey: `Bearer ${TOKEN}` }), {
      'cf-aig-authorization': `Bearer ${TOKEN}`,
    })
    assert.deepEqual(gatewayHeadersOf(ACCESS), {
      'CF-Access-Client-Id': ACCESS.accessClientId,
      'CF-Access-Client-Secret': ACCESS.accessClientSecret,
    })
  })
  test('one half of the Access pair is refused, and a value a header cannot carry', () => {
    for (const half of [{ accessClientId: 'a' }, { accessClientSecret: 'b' }] as Credential[])
      assert.throws(() => gatewayHeadersOf(half), code('cf-access-pair'))
    assert.throws(() => gatewayHeadersOf({ apiKey: 'a\nb' }), code('local-header'))
  })
  test('to the gateway only, and out of what it answers with', async () => {
    const { calls, fetchImpl } = fake((call) =>
      json({ error: { message: `no: ${call.headers.get('cf-aig-authorization')}` } }, 401),
    )
    const guarded = gatewayFetch({ baseUrl: BASE, apiKey: TOKEN, ...ACCESS }, fetchImpl)
    const res = await guarded(`${BASE}/compat/chat/completions`, { method: 'POST', body: '{}' })
    assert.equal(calls[0].headers.get('cf-aig-authorization'), `Bearer ${TOKEN}`)
    assert.equal(calls[0].headers.get('CF-Access-Client-Secret'), ACCESS.accessClientSecret)
    assert.equal(calls[0].headers.get('authorization'), null)
    assert.ok(!(await res.text()).includes(TOKEN))
    for (const url of [
      'https://other.example/compat/models',
      'https://gateway.example.other.example/x',
    ])
      await assert.rejects(async () => guarded(url), code('local-url-outside'), url)
    assert.equal(calls.length, 1, 'nothing left for another origin')
  })
})

describe('the listing', () => {
  test('a workers-ai id without the @ is left out: the route has no such model', () => {
    const listed: string[] = LISTING.data.map((m: { id: string }) => m.id)
    const dead = listed.filter((id) => /^workers-ai\/(?!@)/.test(id))
    assert.ok(dead.length >= 3, 'the fixture has ids of both forms')
    const ids = parseGatewayModels(LISTING).map((m) => m.id)
    for (const id of dead) assert.ok(!ids.includes(id), id)
    for (const id of ids.filter((i) => i.startsWith('workers-ai/')))
      assert.ok(id.startsWith('workers-ai/@'), id)
    // Counted out: what is listed is what the app says the gateway lists.
    const others = listed.filter((id) => !dead.includes(id))
    for (const id of others) assert.ok(ids.includes(id), id)
    assert.equal(ids.length, new Set([...others, ...ids]).size)
    // Another provider's ids, with no @ anywhere, stay.
    assert.ok(ids.includes('openai/gpt-6-luna'))
    // A listing of dead ids only is an empty one.
    assert.deepEqual(parseGatewayModels({ data: [{ id: 'workers-ai/neurons' }] }), [])
  })

  test('what the app calls natively is marked; the pictures it names none of are added', () => {
    const models = parseGatewayModels(LISTING)
    const of = (id: string) => models.find((m) => m.id === id)
    assert.equal(of(AURA)?.speech, true)
    assert.equal(of(WHISPER)?.audio, true)
    assert.equal(of('workers-ai/@cf/openai/whisper')?.audio, undefined, 'raw body only')
    assert.equal(of('workers-ai/@cf/deepgram/nova-3')?.audio, undefined, 'raw body only')
    assert.equal(of('workers-ai/@cf/myshell-ai/melotts')?.speech, undefined, 'deprecated')
    assert.equal(of('workers-ai/@cf/baai/bge-m3')?.embedding, true)
    assert.equal(of('openai/text-embedding-3-small')?.embedding, true)
    assert.equal(of('workers-ai/@cf/baai/bge-reranker-base')?.listedNonChat, true)
    assert.deepEqual(
      models.filter((m) => m.image).map((m) => m.id),
      GATEWAY_PICTURE_MODELS.map((m) => `workers-ai/${m}`),
    )
    assert.ok(
      models.filter((m) => m.image).every((m) => m.named && !m.preferred && m.tools === false),
    )
    assert.equal(models.find((m) => m.id === 'openai/gpt-6-astra')?.contextWindow, undefined)
  })

  test('the pictures: flux-1-schnell first; a typed one before the built-in ones', () => {
    const models = parseGatewayModels(LISTING)
    assert.equal(pickImageModel('cloudflare-gateway', models)?.model.id, FLUX)
    for (const typed of ['@cf/example/my-painter', 'workers-ai/@cf/leonardo/phoenix-1.0']) {
      const own = parseGatewayModels(LISTING, { imageModel: typed })
      const id = `workers-ai/${workersModelOf(typed)}`
      assert.equal(pickImageModel('cloudflare-gateway', own)?.model.id, id, typed)
      assert.equal(own.filter((m) => m.id === id).length, 1)
      assert.equal(imageModels('cloudflare-gateway', own)[0].id, id)
    }
    assert.throws(
      () => parseGatewayModels(LISTING, { imageModel: 'openai/dall-e-3' }),
      code('cf-model'),
    )
    assert.deepEqual(parseGatewayModels({ object: 'list', data: [] }), [], 'no list: nothing added')
  })

  test('speech and speech to text are picked among what the route serves', () => {
    const models = parseGatewayModels(LISTING)
    assert.equal(pickVoiceModel('speech', 'cloudflare-gateway', models)?.model.id, AURA)
    assert.deepEqual(
      voiceModels('transcription', 'cloudflare-gateway', models).map((m) => m.id),
      [WHISPER],
    )
  })

  test('which models are used is the person’s choice, the app’s own always among them', () => {
    const models = parseGatewayModels(LISTING)
    const record = { provider: 'cloudflare-gateway' as const, listing: { models } }
    const settings = {
      ...DEFAULT_SETTINGS,
      modelUse: {
        'cloudflare-gateway': {
          use: 'selected' as const,
          groups: [],
          models: ['openai/gpt-6-astra'],
          except: [],
        },
      },
    }
    assert.equal(modelUseOf(settings, 'cloudflare-gateway')?.use, 'selected')
    assert.deepEqual(
      modelsInUse(settings, record)
        .map((m) => m.id)
        .sort(),
      [
        'openai/gpt-6-astra',
        AURA,
        'workers-ai/@cf/deepgram/aura-1',
        'workers-ai/@cf/deepgram/aura-2-es',
        WHISPER,
        ...GATEWAY_PICTURE_MODELS.map((m) => `workers-ai/${m}`),
      ].sort(),
    )
    assert.equal(modelUseOf(settings, 'openai'), undefined)
  })

  test('GET <base>/compat/models with the gateway’s headers', async () => {
    const { calls, fetchImpl } = fake(() => json(LISTING))
    const listing = await listGateway(
      { baseUrl: `${BASE}/compat`, apiKey: TOKEN, ...ACCESS },
      fetchImpl,
      7,
    )
    assert.equal(listing.provider, 'cloudflare-gateway')
    assert.equal(listing.fetchedAt, 7)
    assert.equal(calls[0].url, `${BASE}/compat/models`)
    assert.equal(calls[0].headers.get('cf-aig-authorization'), `Bearer ${TOKEN}`)
    assert.equal(calls[0].headers.get('CF-Access-Client-Id'), ACCESS.accessClientId)
    assert.equal(calls[0].headers.get('authorization'), null)
  })

  test('why it was not read, in words; a half of the Access pair sends nothing', async () => {
    const refused = fake(() => json(gatewayErrorBody(2009, 'Unauthorized'), 401))
    await assert.rejects(listGateway({ baseUrl: BASE }, refused.fetchImpl), code('cf-refused'))
    const half = fake(() => json(LISTING))
    await assert.rejects(
      listGateway({ baseUrl: BASE, accessClientId: 'x' }, half.fetchImpl),
      code('cf-access-pair'),
    )
    assert.equal(half.calls.length, 0)
    const empty = fake(() => json({ object: 'list', data: [] }))
    await assert.rejects(listGateway({ baseUrl: BASE }, empty.fetchImpl), code('no-models'))

    // No answer (a preflight refused is that to a page): Cloudflare's own host is named for what
    // it is; on another, a `no-cors` probe tells a refused page from nothing at the address.
    const answerless = (probe: boolean) =>
      (async (_input: unknown, init?: RequestInit) => {
        if (probe && init?.mode === 'no-cors') return new Response(null)
        throw new TypeError('Failed to fetch')
      }) as typeof fetch
    await assert.rejects(
      listGateway(
        { baseUrl: 'https://gateway.ai.cloudflare.com/v1/acct/gw/compat' },
        answerless(true),
      ),
      code('cf-host'),
    )
    await assert.rejects(listGateway({ baseUrl: BASE }, answerless(true)), code('cf-cors'))
    await assert.rejects(listGateway({ baseUrl: BASE }, answerless(false)), code('cf-unreachable'))
  })
})

describe('the chat request', () => {
  const ask = (model: string, messages: unknown[]) =>
    gatewayRequestBody({ model, stream: true, messages }) as { messages: unknown[] }
  const text = (t: string) => ({ type: 'text', text: t })

  test('parts that are text only go as one string; a picture stays a part', () => {
    const picture = [text('What is this?'), { type: 'image_url', image_url: { url: 'data:,' } }]
    const { messages } = ask('anthropic/claude-haiku-4.5', [
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: [text('One.'), text('Two.')] },
      { role: 'user', content: picture },
    ])
    assert.deepEqual(messages, [
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: 'One.\n\nTwo.' },
      { role: 'user', content: picture },
    ])
    assert.deepEqual(gatewayRequestBody({ model: 'x' }), { model: 'x' })
  })

  test('the null of a tool call is an empty string on a Workers AI model only', () => {
    const call = { role: 'assistant', content: null, tool_calls: [{ id: 'a' }] }
    assert.deepEqual(ask(`workers-ai/@cf/meta/llama-x`, [call]).messages, [
      { ...call, content: '' },
    ])
    assert.deepEqual(ask('openai/gpt-6-luna', [call]).messages, [call])
  })
})

describe('a model that is gone', () => {
  const ai = (internalCode: number) => ({ name: 'AiError', internalCode, message: 'AiError: x' })
  test('retired or no such model, on either route; other refusals are not', () => {
    assert.ok(gatewayModelGone({ statusCode: 400, body: ai(5007) }))
    assert.ok(gatewayModelGone({ statusCode: 410, body: ai(5028) }))
    assert.ok(gatewayModelGone({ statusCode: 410, body: undefined }))
    assert.ok(gatewayModelGone({ statusCode: 400, body: { errors: [{ code: 5007 }] } }))
    for (const [statusCode, body] of [
      [400, ai(8001)],
      [400, { name: 'AiGatewayError', internalCode: 2008, error: [{ code: 2008 }] }],
      [401, { name: 'AiGatewayError', internalCode: 2049, error: [{ code: 2049 }] }],
      [404, { error: { code: 'model_not_found' } }],
      [429, 'slow down'],
    ] as const)
      assert.equal(gatewayModelGone({ statusCode, body }), false, JSON.stringify(body))
  })

  test('a licence not accepted: 5016, or its words on a 403, never a bare 403', () => {
    const words = 'AiError: Model Agreement: Prior to using this model, you must submit'
    for (const [statusCode, body] of [
      [403, { name: 'AiError', internalCode: 5016, httpCode: 403, message: words }],
      [403, { errors: [{ code: 5016, message: words }] }],
      [403, { errors: [{ message: words }] }],
    ] as const) {
      assert.ok(gatewayModelGated({ statusCode, body }), JSON.stringify(body))
      assert.equal(gatewayModelGone({ statusCode, body }), false, JSON.stringify(body))
    }
    for (const [statusCode, body] of [
      [403, 'Forbidden by Cloudflare Access'],
      [403, undefined],
      [403, { name: 'AiGatewayError', internalCode: 2009, error: [{ code: 2009 }] }],
      [401, { name: 'AiGatewayError', internalCode: 2049, error: [{ code: 2049 }] }],
      [400, { errors: [{ code: 8001, message: words }] }],
      [410, { name: 'AiError', internalCode: 5028 }],
    ] as const)
      assert.equal(gatewayModelGated({ statusCode, body }), false, JSON.stringify(body))
  })
})

describe('a picture', () => {
  const at = `${BASE}/workers-ai/@cf/black-forest-labs/flux-1-schnell`

  test('FLUX.1 schnell: { prompt, steps: 4 }; the base64 of result.image, typed by its bytes', async () => {
    const { calls, fetchImpl } = fake(() =>
      json({ result: { image: toBase64(JPEG), usage: {} }, success: true, errors: [] }),
    )
    const { image } = await generateImage({
      model: gatewayImageModel(native(FLUX, at, fetchImpl)),
      prompt: 'a red fox',
    })
    assert.equal(calls[0].url, at)
    assert.deepEqual(calls[0].body, { prompt: 'a red fox', steps: 4 })
    assert.equal(calls[0].headers.get('content-type'), 'application/json')
    assert.equal(image.mediaType, 'image/jpeg')
    assert.deepEqual(image.uint8Array, JPEG)
  })

  test('a model that answers with the picture itself: asked with the prompt alone', async () => {
    const { calls, fetchImpl } = fake(() => binary(PNG, 'application/octet-stream'))
    const { image } = await generateImage({
      model: gatewayImageModel(native('workers-ai/@cf/leonardo/phoenix-1.0', at, fetchImpl)),
      prompt: 'a red fox',
    })
    assert.deepEqual(calls[0].body, { prompt: 'a red fox' })
    assert.equal(image.mediaType, 'image/png')
    assert.deepEqual(image.uint8Array, PNG)
  })

  test('bytes that are no picture are none; success:false is a refusal', () => {
    const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))
    const none = native(FLUX, at, fake(() => json({})).fetchImpl)
    assert.equal(pictureOf(none, 200, bytes({ result: {}, success: true })), undefined)
    assert.equal(
      pictureOf(none, 200, bytes({ result: { image: 'bm90IGEgcGljdHVyZQ==' } })),
      undefined,
    )
    assert.equal(pictureOf(none, 200, new Uint8Array([1, 2, 3])), undefined)
    assert.throws(
      () => pictureOf(none, 200, bytes({ success: false, errors: [{ message: 'no' }] })),
      GatewayError,
    )
  })

  test('a 410 is said in the server’s own words, and the model is not available', async () => {
    const { fetchImpl } = fake(() =>
      workersError(410, 5028, 'AiError: Model has been deprecated: flux-1-schnell'),
    )
    let failure: unknown
    try {
      await generateImage({
        model: gatewayImageModel(native(FLUX, at, fetchImpl)),
        prompt: 'x',
        maxRetries: 0,
      })
    } catch (err) {
      failure = err
    }
    assert.ok(failure, 'refused')
    assert.equal(failedCallOf(failure)?.statusCode, 410)
    assert.equal(isModelUnavailable('cloudflare-gateway', failure), true)
    const marker = providerMarker('cloudflare-gateway', failure)
    assert.match(marker, /^\[provider cloudflare-gateway 410\] \[said "AiError: Model has been/)
    const { key, params } = toUserError(new Error(marker))
    assert.equal(key, 'err.serverSaid')
    assert.equal(params?.server, 'Cloudflare AI Gateway')
    assert.equal(params?.message, 'AiError: Model has been deprecated: flux-1-schnell')
  })

  test('the error says the gateway’s sentence, never a secret it echoed', async () => {
    const credential = { baseUrl: BASE, apiKey: TOKEN, ...ACCESS }
    for (const status of [403, 200]) {
      const { fetchImpl } = fake(() =>
        json(
          { success: false, errors: [{ message: `no access for ${ACCESS.accessClientSecret}` }] },
          status,
        ),
      )
      const model = gatewayImageModel({
        ...native(FLUX, at, gatewayFetch(credential, fetchImpl)),
        hide: (text) => text.split(ACCESS.accessClientSecret).join('***'),
      })
      await assert.rejects(generateImage({ model, prompt: 'x', maxRetries: 0 }), (err: unknown) => {
        assert.match(String((err as Error).message), /no access for \*\*\*/, String(status))
        assert.ok(!String((err as GatewayError).responseBody).includes(ACCESS.accessClientSecret))
        return true
      })
    }
  })

  test('the gateway’s own error shape is read the same way', async () => {
    const { fetchImpl } = fake(() =>
      json(
        gatewayErrorBody(2019, 'Compatibility endpoint: images/generations is not supported.'),
        400,
      ),
    )
    await assert.rejects(
      generateImage({
        model: gatewayImageModel(native(FLUX, at, fetchImpl)),
        prompt: 'x',
        maxRetries: 0,
      }),
      (err: unknown) => {
        assert.match(
          providerMarker('cloudflare-gateway', err),
          /\[said "Compatibility endpoint: images\/generations is not supported\."\]/,
        )
        assert.equal(isModelUnavailable('cloudflare-gateway', err), false)
        return true
      },
    )
  })
})

describe('speech and speech to text', () => {
  test('aura: { text }, a speaker only when one is named; the body is the MP3', async () => {
    const at = `${BASE}/workers-ai/@cf/deepgram/aura-2-en`
    const { calls, fetchImpl } = fake(() => binary(MP3, 'audio/mpeg'))
    const model = gatewaySpeechModel(native(AURA, at, fetchImpl))
    const { audio } = await generateSpeech({ model, text: 'Hello.' })
    await generateSpeech({ model, text: 'Hello.', voice: 'luna' })
    assert.deepEqual(calls[0].body, { text: 'Hello.' })
    assert.deepEqual(calls[1].body, { text: 'Hello.', speaker: 'luna' })
    assert.equal(calls[0].url, at)
    assert.deepEqual(audio.uint8Array, MP3)
  })

  test('a JSON answer where audio is due is a refusal', async () => {
    const { fetchImpl } = fake(() => json({ result: null, success: false, errors: [] }))
    await assert.rejects(
      generateSpeech({
        model: gatewaySpeechModel(native(AURA, `${BASE}/x`, fetchImpl)),
        text: 'x',
        maxRetries: 0,
      }),
      GatewayError,
    )
  })

  test('whisper: the recording as base64 inside JSON, never a raw body', async () => {
    const at = `${BASE}/workers-ai/@cf/openai/whisper-large-v3-turbo`
    const recording = Uint8Array.from({ length: 70_000 }, (_, i) => i % 251)
    const { calls, fetchImpl } = fake(() =>
      json({
        result: {
          text: ' Hello, this is a short test. ',
          transcription_info: { language: 'en', duration: 1.5 },
          word_count: 6,
          segments: [{ start: 0, end: 1.5, text: 'Hello, this is a short test.' }],
        },
        success: true,
        errors: [],
        messages: [],
      }),
    )
    const out = await transcribe({
      model: gatewayTranscriptionModel(native(WHISPER, at, fetchImpl)),
      audio: recording,
    })
    assert.equal(calls[0].url, at)
    assert.equal(calls[0].headers.get('content-type'), 'application/json')
    assert.deepEqual(Object.keys(calls[0].body as object), ['audio'])
    assert.equal(
      (calls[0].body as { audio: string }).audio,
      Buffer.from(recording).toString('base64'),
    )
    assert.equal(out.text, 'Hello, this is a short test.')
    assert.equal(out.language, 'en')
    assert.equal(out.durationInSeconds, 1.5)
    assert.equal(out.segments.length, 1)
  })

  test('an answer without a transcript is a refusal', async () => {
    const { fetchImpl } = fake(() => json({ result: {}, success: true }))
    await assert.rejects(
      transcribe({
        model: gatewayTranscriptionModel(native(WHISPER, `${BASE}/x`, fetchImpl)),
        audio: MP3,
        maxRetries: 0,
      }),
      GatewayError,
    )
  })
})

describe('the provider', () => {
  test('a provider of its own: not one of the person’s servers', () => {
    assert.deepEqual(GATEWAY_PROVIDERS, ['cloudflare-gateway'])
    assert.equal(isGatewayProvider('cloudflare-gateway'), true)
    assert.equal(isGatewayProvider('local:main'), false)
    assert.equal(isOwnEndpoint('local:main'), true)
    assert.equal(isOwnEndpoint('openai'), false)
    assert.deepEqual(
      cloudflareGateway.fields.map((f) => [f.name, f.required, f.secret]),
      [
        ['baseUrl', true, false],
        ['apiKey', false, true],
        ['accessClientId', false, true],
        ['accessClientSecret', false, true],
        ['imageModel', false, false],
      ],
    )
  })

  test('the choice of models survives the settings; another provider’s is not kept', () => {
    const use = { use: 'selected', groups: ['openai'], models: [], except: ['openai/tts-1'] }
    const stored = parseSettings(
      JSON.stringify({
        ...DEFAULT_SETTINGS,
        modelUse: { 'cloudflare-gateway': use, openai: use, nonsense: 1 },
      }),
    )
    assert.deepEqual(stored.modelUse, { 'cloudflare-gateway': use })
    assert.equal('modelUse' in parseSettings(JSON.stringify(DEFAULT_SETTINGS)), false)
  })

  test('a backup carries the connection and the choice, and gives both back', async () => {
    const credential = {
      baseUrl: BASE,
      apiKey: TOKEN,
      ...ACCESS,
      imageModel: '@cf/black-forest-labs/flux-1-schnell',
    }
    const use = {
      use: 'selected' as const,
      groups: [],
      models: ['openai/gpt-6-astra'],
      except: [],
    }
    const from = fullWorld()
    from.credentials.set('cloudflare-gateway', credential)
    from.settings = { ...from.settings, modelUse: { 'cloudflare-gateway': use } }
    const PASS = 'violet-anchor-ninety-glass'
    const made = await makeBackup(from.source(), {
      includeFiles: false,
      appVersion: 'test',
      now: new Date(2026, 11, 26),
      passphrase: PASS,
    })
    const archive = await bytesOf(made.parts)
    for (const secret of [TOKEN, ACCESS.accessClientId, ACCESS.accessClientSecret])
      assert.ok(!Buffer.from(archive).toString('latin1').includes(secret))
    const opened = await openBackup(archive, { builtinSkills: [] })
    assert.ok(opened.keys?.ok && opened.mcp?.ok)
    const keys = checkKeys(
      await decryptKeys(opened.keys.value, PASS, opened.manifest.id),
      opened.mcp.value,
    )
    assert.deepEqual(keys.providers['cloudflare-gateway'], credential)
    const to = new World()
    await restoreBackup(
      opened,
      {
        chats: false,
        settings: true,
        models: false,
        skills: false,
        mcp: false,
        facts: false,
        lessons: false,
        files: false,
        replaceSkills: false,
        keys,
      },
      to.target(),
    )
    assert.deepEqual(to.credentials.get('cloudflare-gateway'), credential)
    assert.deepEqual(to.settings.modelUse, { 'cloudflare-gateway': use })
  })
})
