import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { APICallError, generateImage } from 'ai'
import type { MediaImageModel } from '@dudko.dev/agent-web'
import {
  canMakeImages,
  imageModels,
  imagesTakeReferences,
  pickImageModel,
  readsImages,
  resolveImageProvider,
} from '../src/models/image.ts'
import { LISTING_SCHEMA, isOutdated } from '../src/models/tiers.ts'
import { SYSTEM_INSTRUCTION } from '../src/agent/instructions.ts'
import {
  ImageRefusedError,
  imageRefusalReason,
  isPolicyRefusal,
  watchImageModel,
} from '../src/models/watch.ts'
import { versionOfId } from '../src/providers/def.ts'
import { parseGoogleModels } from '../src/providers/list/google.ts'
import { parseOpenAIModels } from '../src/providers/list/openai.ts'
import { parseOpenRouterModels } from '../src/providers/list/openrouter.ts'
import { PROVIDERS } from '../src/providers/registry.ts'
import { PROVIDER_IDS, type ModelInfo } from '../src/providers/types.ts'
import { toUserError } from '../src/providers/user-error.ts'
import { labels as english } from '@dudko.dev/agent-web-ui/locales/en'
import { agentLabelsOf } from '../src/i18n/agent-labels.ts'

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))
const google = parseGoogleModels(fixture('google-models.json'))
const openai = parseOpenAIModels(fixture('openai-models.json'))
const openrouter = parseOpenRouterModels(fixture('openrouter-models.json'))
const model = (id: string, extra: Partial<ModelInfo> = {}): ModelInfo => ({
  id,
  label: id,
  tools: false,
  ...extra,
})

describe('which providers make images', () => {
  test('where the AI SDK package has an image model: Google, OpenAI, OpenRouter - not Anthropic', () => {
    assert.deepEqual(
      PROVIDER_IDS.filter((id) => canMakeImages(id)),
      ['google', 'openai', 'openrouter'],
    )
    for (const id of PROVIDER_IDS)
      assert.equal(
        PROVIDERS[id].capabilities.imageGeneration === true,
        PROVIDERS[id].image !== undefined,
        `${id}: the capability and the factory go together`,
      )
  })
  test('the provider in use: off; the choice; else the chat’s provider; else the first that can', () => {
    const of = (over: Partial<Parameters<typeof resolveImageProvider>[0]>) =>
      resolveImageProvider({
        enabled: true,
        chosen: undefined,
        operator: 'anthropic',
        connected: ['anthropic', 'openai', 'google'],
        ...over,
      })
    assert.equal(of({}), 'openai')
    assert.equal(of({ operator: 'google' }), 'google')
    assert.equal(of({ chosen: 'google' }), 'google')
    assert.equal(of({ chosen: 'openrouter' }), 'openai', 'a choice that is not connected')
    assert.equal(of({ chosen: 'anthropic' }), 'openai', 'a choice that cannot')
    assert.equal(of({ enabled: false, chosen: 'google' }), undefined)
    assert.equal(of({ connected: ['anthropic', 'deepseek'] }), undefined)
  })
})

describe('the image model, from the listing', () => {
  test('Google: the released Flash image model, the newest - not a preview, not Pro, not Lite', () => {
    assert.deepEqual(
      imageModels('google', google)
        .map((m) => m.id)
        .sort(),
      [
        'gemini-2.5-flash-image',
        'gemini-3-pro-image',
        'gemini-3-pro-image-preview',
        'gemini-3.1-flash-image',
        'gemini-3.1-flash-image-preview',
        'gemini-3.1-flash-lite-image',
      ],
    )
    assert.deepEqual(pickImageModel('google', google), {
      model: google.find((m) => m.id === 'gemini-3.1-flash-image'),
      chosen: false,
    })
    // Only previews: the newest of them.
    const previews = [model('gemini-3-pro-image-preview'), model('gemini-3.1-flash-image-preview')]
    assert.equal(pickImageModel('google', previews)?.model.id, 'gemini-3.1-flash-image-preview')
  })
  test('OpenAI: GPT Image before DALL·E, the full model before its mini, the newest', () => {
    assert.equal(pickImageModel('openai', openai)?.model.id, 'gpt-image-1')
    const more = [
      'dall-e-3',
      'gpt-image-1-mini',
      'gpt-image-1',
      'gpt-image-1.5',
      'dall-e-2',
      'gpt-5',
    ]
    assert.equal(
      pickImageModel(
        'openai',
        more.map((id) => model(id)),
      )?.model.id,
      'gpt-image-1.5',
    )
    assert.equal(
      pickImageModel('openai', [model('dall-e-2'), model('dall-e-3')])?.model.id,
      'dall-e-3',
    )
    assert.deepEqual(versionOfId('gpt-image-1.5'), [1, 5])
    assert.deepEqual(versionOfId('google/gemini-3.1-flash-image'), [3, 1])
  })
  test('OpenRouter: what its listing says makes images, the most recent', () => {
    assert.deepEqual(
      imageModels('openrouter', openrouter).map((m) => m.id),
      ['google/gemini-3.1-flash-image'],
    )
    const priced = { input: 1, output: 1 }
    const two = [
      model('a/old', { image: true, created: 1, price: priced }),
      model('b/new', { image: true, created: 2, price: priced }),
    ]
    assert.equal(pickImageModel('openrouter', two)?.model.id, 'b/new')
    // A router (no fixed price: the listing's -1) is never the image model, however new.
    const router = model('openrouter/auto', { image: true, created: 3 })
    assert.equal(pickImageModel('openrouter', [...two, router])?.model.id, 'b/new')
  })
  test('the person’s choice wins while the listing has it; pure', () => {
    assert.deepEqual(pickImageModel('google', google, 'gemini-3-pro-image'), {
      model: google.find((m) => m.id === 'gemini-3-pro-image'),
      chosen: true,
    })
    assert.equal(pickImageModel('google', google, 'gone-model')?.chosen, false)
    assert.equal(
      pickImageModel('google', google, 'gemini-3.8-flash')?.chosen,
      false,
      'not an image model',
    )
    assert.deepEqual(
      pickImageModel('google', google),
      pickImageModel('google', [...google].reverse()),
    )
  })
  test('no image model in the listing, or a provider that makes none: nothing', () => {
    assert.equal(pickImageModel('google', [model('gemini-3.8-flash')]), undefined)
    assert.equal(pickImageModel('anthropic', [model('claude-image-9')]), undefined)
  })
  test('an image model is never a chat model of a tier', () => {
    for (const [id, models] of [
      ['google', google],
      ['openai', openai],
      ['openrouter', openrouter],
    ] as const)
      for (const m of imageModels(id, models)) assert.equal(PROVIDERS[id].isChat(m), false, m.id)
  })
  test('a listing stored before image models were kept is read again', () => {
    assert.equal(isOutdated({}), true)
    assert.equal(isOutdated({ schema: 1 }), true)
    assert.equal(isOutdated({ schema: LISTING_SCHEMA }), false)
  })
  test('whether the chat models read images, when the listing says', () => {
    const v = (vision?: boolean) => model('m', vision === undefined ? {} : { vision })
    assert.equal(readsImages([v(true), v(true), v(true)]), true)
    assert.equal(readsImages([v(true), v(false), v(true)]), false)
    assert.equal(readsImages([v(true), v(), v(true)]), undefined)
    assert.equal(readsImages([]), undefined)
    const gemini = openrouter.find((m) => m.id === 'google/gemini-3.8-flash')
    assert.equal(gemini?.vision, true)
  })
})

describe('which image models take reference pictures (the person’s photo, "like this")', () => {
  test('every provider that makes images says it per model', () => {
    for (const id of PROVIDER_IDS.filter((id) => PROVIDERS[id].image))
      assert.equal(typeof PROVIDERS[id].image!.references, 'function', id)
  })
  test('Google: every Gemini image model of the listing', () => {
    const ids = imageModels('google', google).map((m) => m.id)
    assert.ok(ids.length >= 5)
    for (const m of imageModels('google', google))
      assert.equal(imagesTakeReferences('google', m), true, m.id)
    assert.ok(ids.includes('gemini-3.1-flash-image'), 'the released id the SDK does not know')
  })
  test('OpenAI: GPT Image (the edits endpoint) - not DALL·E', () => {
    const take = (id: string) => imagesTakeReferences('openai', model(id))
    assert.equal(take('gpt-image-1'), true)
    assert.equal(take('gpt-image-2.6-sunburst'), true)
    assert.equal(take('dall-e-3'), false)
    assert.equal(take('dall-e-2'), false)
    assert.deepEqual(
      imageModels('openai', openai).map((m) => [m.id, imagesTakeReferences('openai', m)]),
      [
        ['gpt-image-1', true],
        ['dall-e-3', false],
      ],
    )
  })
  test('OpenRouter: where its listing says the model reads images', () => {
    const listed = imageModels('openrouter', openrouter)
    assert.deepEqual(
      listed.map((m) => [m.id, imagesTakeReferences('openrouter', m)]),
      [['google/gemini-3.1-flash-image', true]],
    )
    assert.equal(
      imagesTakeReferences('openrouter', model('x/img', { image: true, vision: false })),
      false,
    )
    assert.equal(imagesTakeReferences('openrouter', model('x/img', { image: true })), false)
  })
  test('nothing without a model, for a model that makes no images, or for a provider that makes none', () => {
    assert.equal(imagesTakeReferences(undefined, model('gemini-3.1-flash-image')), false)
    assert.equal(imagesTakeReferences('google', undefined), false)
    assert.equal(imagesTakeReferences('google', model('gemini-3.8-flash')), false)
    assert.equal(imagesTakeReferences('anthropic', model('claude-image-9')), false)
  })
  test('the agent tells the core (media.imageInputs) - the SDK’s own word would be "unknown" for a released Gemini id', async () => {
    const source = readFileSync(new URL('../src/agent/use-app-agent.ts', import.meta.url), 'utf8')
    assert.match(
      source,
      /imageInputs:\s*features\.workspace && !isDeviceImage\(image\) && Boolean\(image\?\.references\)/,
    )
    const built = await PROVIDERS.google.image!.build('gemini-3.1-flash-image', { apiKey: 'k' })
    assert.equal(await (built as { supportsFileInputs?: unknown }).supportsFileInputs, undefined)
  })
  test('a reference picture over the bounds goes as a smaller copy made in a Web Worker (media.fitReference), on by default', () => {
    const source = readFileSync(new URL('../src/agent/use-app-agent.ts', import.meta.url), 'utf8')
    assert.match(source, /fitReference: FIT_REFERENCE,/)
    assert.match(
      source,
      /export const FIT_REFERENCE = fitReferenceInWorker\(\s*\(\) => new Worker\(new URL\('\.\.\/fit-reference\.worker\.ts', import\.meta\.url\), \{ type: 'module' \}\),?\s*\)/,
    )
    const worker = readFileSync(new URL('../src/fit-reference.worker.ts', import.meta.url), 'utf8')
    assert.match(worker, /^import '@dudko\.dev\/agent-web\/fit-reference-worker'$/m)
  })
  test('each factory’s model sends the picture with the prompt, as its API takes it', async (t) => {
    const realFetch = globalThis.fetch
    const seen: { url: string; body: string }[] = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = init?.body
      seen.push({
        url: String(input instanceof Request ? input.url : input),
        body:
          body instanceof FormData
            ? [...body.entries()]
                .map(([k, v]) => `${k}=${typeof v === 'string' ? v : `<${v.type} ${v.size}>`}`)
                .join('&')
            : String(body ?? ''),
      })
      return new Response(JSON.stringify({ error: { message: 'no', code: 'x' } }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch
    t.after(() => {
      globalThis.fetch = realFetch
    })
    // A PNG header is enough: nothing here decodes it.
    const photo = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
    const b64 = Buffer.from(photo).toString('base64')
    const send = async (id: 'google' | 'openai' | 'openrouter', modelId: string) => {
      const built = await PROVIDERS[id].image!.build(modelId, { apiKey: 'k' })
      await generateImage({
        model: built,
        prompt: { text: 'me, riding a dinosaur', images: [photo] },
        maxRetries: 0,
      }).catch(() => {})
      return seen.pop()!
    }
    const g = await send('google', 'gemini-3.1-flash-image')
    assert.match(g.url, /models\/gemini-3\.1-flash-image:generateContent/)
    assert.ok(g.body.includes(`"inlineData":{"mimeType":"image/png","data":"${b64}"}`), g.body)
    assert.ok(g.body.includes('me, riding a dinosaur'))
    const o = await send('openai', 'gpt-image-1')
    assert.match(o.url, /\/v1\/images\/edits$/)
    assert.match(o.body, /image=<image\/png 12>/)
    assert.match(o.body, /prompt=me, riding a dinosaur/)
    const r = await send('openrouter', 'google/gemini-3.1-flash-image')
    assert.match(r.url, /openrouter\.ai\/api\/v1\/images$/)
    assert.ok(
      r.body.includes(
        `"input_references":[{"type":"image_url","image_url":{"url":"data:image/png;base64,${b64}"}}]`,
      ),
      r.body,
    )
  })
})

describe('an image the provider refuses', () => {
  const failing = (calls: { n: number }, err: unknown) => ({
    specificationVersion: 'v4' as const,
    provider: 'google.generative-ai',
    modelId: 'gemini-3.1-flash-image',
    maxImagesPerCall: 1,
    doGenerate: async () => {
      calls.n++
      throw err
    },
  })
  const quota = new APICallError({
    message: 'Quota exceeded for key AIza-SECRET-KEY: limit: 0',
    url: 'https://generativelanguage.googleapis.com/x?key=AIza-SECRET-KEY',
    requestBodyValues: {},
    statusCode: 429,
    responseBody:
      '{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"AIza-SECRET-KEY"}}',
    isRetryable: true,
  })
  test('is reported once, with a marker and never the provider’s text; one request, no retry', async () => {
    const calls = { n: 0 }
    const seen: string[] = []
    const watched = watchImageModel(
      failing(calls, quota) as unknown as MediaImageModel,
      'google',
      (m) => seen.push(m),
    )
    const err = await generateImage({ model: watched, prompt: 'a cat', maxRetries: 0 }).then(
      () => undefined,
      (e: unknown) => e,
    )
    assert.ok(err instanceof ImageRefusedError)
    assert.equal(calls.n, 1)
    assert.equal(seen.length, 1)
    assert.match(seen[0], /^\[provider google 429/)
    for (const text of [err.message, seen[0], JSON.stringify(err)])
      assert.doesNotMatch(text, /SECRET|Quota exceeded|googleapis/)
    assert.match(err.message, /Do not call generate_image again/)
    // The chat model is told the reason in a stable form and what to do instead: draw it.
    assert.match(err.message, /^generate_image failed - no quota \[provider google 429/)
    assert.doesNotMatch(err.message, /ONCE more/, 'no quota is not retried')
    assert.match(err.message, /draw the picture yourself as an SVG file in \/media/)
    // The chat says it in the catalog's words.
    assert.deepEqual(toUserError(seen[0]), { key: 'err.rateLimited', params: { status: 429 } })
  })
  test('the watched model is the model: its id, provider and limits', () => {
    const watched = watchImageModel(
      failing({ n: 0 }, quota) as unknown as MediaImageModel,
      'google',
      () => {},
    )
    assert.deepEqual(
      [watched.specificationVersion, watched.provider, watched.modelId, watched.maxImagesPerCall],
      ['v4', 'google.generative-ai', 'gemini-3.1-flash-image', 1],
    )
  })
  test('a request that got no answer has its own marker; a stop by the user is not a refusal', async () => {
    const seen: string[] = []
    const net = watchImageModel(
      failing({ n: 0 }, new TypeError('Failed to fetch')) as unknown as MediaImageModel,
      'openai',
      (m) => seen.push(m),
    )
    await assert.rejects(Promise.resolve(net.doGenerate({} as never)), ImageRefusedError)
    assert.deepEqual(seen, ['[provider openai no-answer]'])
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' })
    const stopped = watchImageModel(
      failing({ n: 0 }, abort) as unknown as MediaImageModel,
      'openai',
      (m) => seen.push(m),
    )
    await assert.rejects(Promise.resolve(stopped.doGenerate({} as never)), { name: 'AbortError' })
    assert.equal(seen.length, 1)
  })
  // Seen in production (Google AI): the API answered 200 with no image in it, the AI SDK threw
  // "No image generated." after the model's call - past the watch - and the chat could only
  // say "a technical error of the image service".
  const empty = (providerMetadata?: Record<string, unknown>) => ({
    specificationVersion: 'v4' as const,
    provider: 'google.generative-ai',
    modelId: 'gemini-3.1-flash-image',
    maxImagesPerCall: 1,
    doGenerate: async () => ({
      images: [],
      warnings: [],
      response: { timestamp: new Date(), modelId: 'gemini-3.1-flash-image', headers: {} },
      ...(providerMetadata ? { providerMetadata } : {}),
    }),
  })
  test('an answer with no image is a refusal with the provider’s reason: the content policy', async () => {
    const seen: string[] = []
    const watched = watchImageModel(
      empty({ google: { finishReason: 'IMAGE_SAFETY', images: [] } }) as unknown as MediaImageModel,
      'google',
      (m) => seen.push(m),
    )
    const err = await generateImage({ model: watched, prompt: 'x', maxRetries: 0 }).then(
      () => undefined,
      (e: unknown) => e,
    )
    assert.ok(err instanceof ImageRefusedError, 'not the SDK’s bare "No image generated"')
    assert.deepEqual(seen, ['[provider google no-image IMAGE_SAFETY]'])
    // A policy refusal names the code and allows ONE reworded attempt - no other failure does.
    assert.match(err.message, /^generate_image failed - refused: content policy \(IMAGE_SAFETY\) /)
    assert.match(err.message, /ONCE more in this task, with the prompt reworded/)
    assert.match(err.message, /without names of real people, brands or franchise characters/)
    assert.match(
      err.message,
      /If this already was the reworded attempt, do not call generate_image again/,
    )
    assert.deepEqual(toUserError(seen[0]), { key: 'err.contentFilter', params: { status: 200 } })
    // A prompt blocked before any candidate says so in `promptFeedback`.
    const blocked = watchImageModel(
      empty({
        google: { promptFeedback: { blockReason: 'PROHIBITED_CONTENT' }, finishReason: null },
      }) as unknown as MediaImageModel,
      'google',
      (m) => seen.push(m),
    )
    await assert.rejects(Promise.resolve(blocked.doGenerate({} as never)), ImageRefusedError)
    assert.equal(seen[1], '[provider google no-image PROHIBITED_CONTENT]')
    assert.equal(toUserError(seen[1]).key, 'err.contentFilter')
  })
  test('an answer with no image and no policy reason is "an answer the app did not expect"', async () => {
    const seen: string[] = []
    for (const metadata of [
      { google: { finishReason: 'NO_IMAGE' } },
      { google: { finishReason: 'STOP' } },
      // A reason that is not one word (a provider's sentence) never reaches the marker.
      { google: { finishReason: 'the key AIza-SECRET was refused' } },
      undefined,
    ]) {
      const watched = watchImageModel(
        empty(metadata) as unknown as MediaImageModel,
        'google',
        (m) => seen.push(m),
      )
      await assert.rejects(Promise.resolve(watched.doGenerate({} as never)), ImageRefusedError)
    }
    assert.deepEqual(seen, [
      '[provider google no-image NO_IMAGE]',
      '[provider google no-image STOP]',
      '[provider google no-image]',
      '[provider google no-image]',
    ])
    for (const marker of seen) assert.deepEqual(toUserError(marker), { key: 'err.badResponse' })
  })
  test('an image that is made passes through untouched', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const ok = {
      specificationVersion: 'v4' as const,
      provider: 'openai.image',
      modelId: 'gpt-image-1',
      maxImagesPerCall: 1,
      doGenerate: async () => ({
        images: [png],
        warnings: [],
        response: { timestamp: new Date(), modelId: 'gpt-image-1', headers: {} },
      }),
    }
    const seen: string[] = []
    const out = await generateImage({
      model: watchImageModel(ok as unknown as MediaImageModel, 'openai', (m) => seen.push(m)),
      prompt: 'a cat',
    })
    assert.deepEqual([...out.image.uint8Array], [...png])
    assert.deepEqual(seen, [])
  })
})

describe('the image factories', () => {
  const realFetch = globalThis.fetch
  test('each builds its SDK’s image model for the id, the key in a header only', async (t) => {
    const seen: { url: string; headers: Record<string, string> }[] = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({
        url: String(input instanceof Request ? input.url : input),
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
      })
      return new Response(JSON.stringify({ error: { message: 'no', code: 'x' } }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch
    t.after(() => {
      globalThis.fetch = realFetch
    })
    const cases = [
      ['google', 'gemini-3.1-flash-image', 'generativelanguage.googleapis.com'],
      ['openai', 'gpt-image-1', 'api.openai.com'],
      ['openrouter', 'google/gemini-3.1-flash-image', 'openrouter.ai'],
    ] as const
    for (const [id, modelId, host] of cases) {
      const built = await PROVIDERS[id].image!.build(modelId, { apiKey: 'KEY-123' })
      assert.equal(built.modelId, modelId)
      await generateImage({ model: built, prompt: 'x', maxRetries: 0 }).catch(() => {})
      const call = seen.pop()!
      assert.equal(new URL(call.url).host, host, id)
      assert.doesNotMatch(call.url, /KEY-123/, `${id}: the key is not in the address`)
      assert.match(JSON.stringify(call.headers), /KEY-123/, `${id}: the key travels in a header`)
    }
  })
})

describe('"Pictures made" in the usage line', () => {
  // Seen in production: the only generate_image call failed and the header read "Pictures made: 1"
  // - the label was given the number of CALLS to the image model (failed ones included).
  const labels = agentLabelsOf((key) => key, english)
  const made = (imagesGenerated: number) => ({
    imagesGenerated,
    speechCharacters: 0,
    transcriptionSeconds: 0,
  })
  test('counts the pictures, not the calls: a failed generation makes none, and says nothing', () => {
    assert.equal(labels.usageMedia?.(1, made(0)), '')
    assert.equal(labels.usageMedia?.(1, made(1)), 'Pictures made: 1')
    assert.equal(labels.usageMedia?.(3, made(2)), 'Pictures made: 2')
  })
})

describe('what the chat model is told when a picture cannot be generated', () => {
  test('the reason has a stable form, by the marker - a code may show, the provider’s text never', () => {
    const reasons = [
      [
        '[provider google no-image PROHIBITED_CONTENT]',
        'refused: content policy (PROHIBITED_CONTENT)',
      ],
      ['[provider google no-image IMAGE_SAFETY]', 'refused: content policy (IMAGE_SAFETY)'],
      ['[provider google no-image NO_IMAGE]', 'no image returned'],
      ['[provider google no-image]', 'no image returned'],
      ['[provider google 429 RESOURCE_EXHAUSTED]', 'no quota'],
      ['[provider openai 403]', 'not allowed'],
      ['[provider openai no-answer]', 'no answer'],
      ['[provider openai 500]', 'error'],
    ]
    for (const [marker, reason] of reasons) assert.equal(imageRefusalReason(marker), reason)
    // Every block / finish reason the Google provider can surface for a refused picture.
    for (const code of [
      'SAFETY',
      'PROHIBITED_CONTENT',
      'IMAGE_SAFETY',
      'RECITATION',
      'BLOCKLIST',
      'SPII',
    ])
      assert.equal(isPolicyRefusal(`[provider google no-image ${code}]`), true, code)
    for (const marker of [
      '[provider google no-image OTHER]',
      '[provider google 429 RESOURCE_EXHAUSTED]',
    ])
      assert.equal(isPolicyRefusal(marker), false, marker)
    assert.match(
      new ImageRefusedError('[provider google 429 x]').message,
      /Do not call generate_image again in this task/,
    )
  })
  test('the system instruction: say why in a sentence, then draw an SVG - unless a photo was asked for', () => {
    assert.match(SYSTEM_INSTRUCTION, /no generate_image, or generate_image failed for good/)
    assert.match(SYSTEM_INSTRUCTION, /try ONCE more with the prompt reworded/)
    assert.match(SYSTEM_INSTRUCTION, /Never retry any other failure/)
    assert.match(SYSTEM_INSTRUCTION, /an SVG file written with fs_write into \/media/)
    assert.match(SYSTEM_INSTRUCTION, /xmlns attribute, a viewBox, every tag closed/)
    assert.match(
      SYSTEM_INSTRUCTION,
      /not a generated image, and that you have not seen it rendered/,
    )
    assert.match(SYSTEM_INSTRUCTION, /a photo or a generated image and nothing else, do not draw/)
    assert.match(SYSTEM_INSTRUCTION, /never make a third attempt/)
  })
})
