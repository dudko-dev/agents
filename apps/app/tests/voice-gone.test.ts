import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, describe, test } from 'node:test'
import * as speech from '../src/agent/voice.ts'
import { modelsStore, voiceModelsOf } from '../src/models/store.ts'
import * as picks from '../src/models/voice.ts'
import { parseOpenAIModels } from '../src/providers/list/openai.ts'
import type { Credential, ModelInfo, ProviderId } from '../src/providers/types.ts'
import { getModels } from '../src/state/models-db.ts'

/**
 * A provider retires voice models: what is picked is what its list has, and what it answers a
 * call with decides - the next listed model, then another voice. No key, no real call.
 */

const openaiModels = parseOpenAIModels(
  JSON.parse(readFileSync(new URL('./fixtures/openai-models.json', import.meta.url), 'utf8')),
)
const listed = (...ids: string[]): ModelInfo[] => ids.map((id) => ({ id, label: id, tools: true }))
const pick = (kind: 'transcription' | 'speech', models: ModelInfo[], override?: string) =>
  picks.pickVoiceModel(kind, 'openai', models, override)?.model.id

const t = (key: string, params?: Record<string, unknown>) =>
  params ? `${key}(${Object.values(params).join('|')})` : key
const credential = async (): Promise<Credential> => ({ apiKey: 'sk-openai-test-key-00000000' })
const signal = new AbortController().signal

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

/** `fetch` that answers by the model asked for; what was asked, in order. */
const answering = (answer: (model: string) => Response): string[] => {
  const asked: string[] = []
  globalThis.fetch = (async (_: RequestInfo | URL, init?: RequestInit) => {
    const model =
      init?.body instanceof FormData
        ? String(init.body.get('model'))
        : (JSON.parse(String(init?.body)) as { model: string }).model
    asked.push(model)
    return answer(model)
  }) as typeof fetch
  return asked
}

const refusal = (status: number, error: Record<string, unknown>) =>
  new Response(JSON.stringify({ error }), {
    status,
    headers: { 'content-type': 'application/json' },
  })
const gone = (model: string) =>
  refusal(404, {
    message: `The model \`${model}\` has been deprecated`,
    type: 'invalid_request_error',
    code: 'model_not_found',
  })
const audio = () => new Response(new Uint8Array([0xff, 0xfb, 0x90, 0x00, 1, 2]), { status: 200 })
const transcript = () =>
  new Response(JSON.stringify({ text: 'hello there' }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })

/** The lists as a voice call sees them, and what it was told was refused. */
const lists = (others: string[]) => {
  const refused: string[] = []
  return {
    refused,
    models: {
      others: () => others,
      refused: (_: ProviderId, ids: readonly string[]) => void refused.push(...ids),
    },
  }
}

const ttsChoice = (modelId: string, provider: ProviderId = 'openai') => ({
  provider,
  modelId,
  voice: 'alloy',
  credentialVersion: 0,
})
const say = (choice: ReturnType<typeof ttsChoice>, models?: unknown) =>
  speech.synthesizeWith(choice, { credential, t, ...(models ? { models } : {}) } as never)
const recording = () => ({
  blob: new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3])], { type: 'audio/webm' }),
  mediaType: 'audio/webm',
  durationMs: 900,
})
const dictate = (modelId: string, models?: unknown) =>
  speech.transcribeWith({ provider: 'openai', modelId, credentialVersion: 0 }, {
    credential,
    t,
    ...(models ? { models } : {}),
  } as never)(recording() as never, { signal, lang: 'en' })

describe('speech to text: gpt-transcribe first, the others while the list has them', () => {
  test('the pick', () => {
    assert.equal(pick('transcription', openaiModels), 'gpt-transcribe')
    const all = listed(
      'whisper-1',
      'gpt-4o-mini-transcribe',
      'gpt-4o-transcribe',
      'gpt-transcribe-2026-03-05',
      'gpt-transcribe',
    )
    assert.equal(pick('transcription', all), 'gpt-transcribe')
    assert.equal(pick('transcription', all.slice(0, 3)), 'gpt-4o-mini-transcribe')
    assert.equal(pick('transcription', listed('whisper-1')), 'whisper-1')
  })

  test('never a live or realtime model: the file endpoint does not serve it', () => {
    const left = listed('gpt-live-transcribe', 'gpt-realtime-transcribe', 'gpt-transcribe')
    assert.deepEqual(
      picks.voiceModels('transcription', 'openai', left).map((m) => m.id),
      ['gpt-transcribe'],
    )
    assert.equal(pick('transcription', listed('gpt-live-transcribe')), undefined)
    assert.ok(
      !picks.voiceModels('transcription', 'openai', openaiModels).some((m) => /live/.test(m.id)),
    )
  })

  test('the request for gpt-transcribe: the file and the model, nothing it does not take', async () => {
    let form: FormData | undefined
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      assert.equal(String(input), 'https://api.openai.com/v1/audio/transcriptions')
      form = init?.body as FormData
      return transcript()
    }) as typeof fetch
    assert.equal(await dictate('gpt-transcribe'), 'hello there')
    assert.deepEqual([...form!.keys()].sort(), ['file', 'model'])
  })
})

describe('a list with no speech model: another voice, and never one that cannot work', () => {
  const listings = [
    { provider: 'openai' as const, models: listed('gpt-transcribe', 'gpt-realtime-2.1-mini') },
    { provider: 'google' as const, models: listed('gemini-3.8-flash-tts') },
  ]
  const reads = (connected: ProviderId[], ls = listings) =>
    picks.resolveVoiceProvider({
      kind: 'speech',
      chosen: 'openai',
      operator: 'openai',
      connected,
      listings: ls,
    })

  test('OpenAI is not offered; the next provider, else the device', () => {
    assert.equal(picks.canSpeak('openai', listings), false)
    assert.equal(reads(['openai', 'google']), 'google')
    assert.equal(reads(['openai']), undefined)
  })

  test('a list not read yet leaves it open', () => {
    assert.equal(picks.canSpeak('openai', []), true)
    assert.equal(reads(['openai'], []), 'openai')
  })

  test('the person is told only of a provider they chose whose list has no voice', () => {
    assert.equal(picks.voicelessProvider('openai', ['openai', 'google'], listings), 'openai')
    assert.equal(picks.voicelessProvider('google', ['openai', 'google'], listings), undefined)
    assert.equal(picks.voicelessProvider(undefined, ['openai'], listings), undefined)
    assert.equal(picks.voicelessProvider('openai', ['google'], listings), undefined)
    assert.equal(picks.voicelessProvider('openai', ['openai'], []), undefined)
    // The gateway reads only with a listed model, yet an unread list is nothing to tell.
    assert.equal(
      picks.voicelessProvider('cloudflare-gateway', ['cloudflare-gateway'], []),
      undefined,
    )
    // The person's gateway is theirs, as their server is: nothing is said for it.
    const gateway = [{ provider: 'cloudflare-gateway' as const, models: listed('gpt-5') }]
    assert.equal(
      picks.voicelessProvider('cloudflare-gateway', ['cloudflare-gateway'], gateway),
      undefined,
    )
  })

  test("the person's own server is as before", () => {
    const own = [{ provider: 'local:main' as const, models: listed('llama') }]
    assert.equal(picks.voicelessProvider('local:main', ['local:main'], own), undefined)
    assert.equal(picks.canSpeak('local:main', own), false)
    assert.equal(picks.canSpeak('local:main'), false)
  })

  test('speech to text likewise: a list without a model is not used', () => {
    const none = [{ provider: 'openai' as const, models: listed('gpt-live-transcribe') }]
    assert.equal(
      picks.resolveVoiceProvider({
        kind: 'transcription',
        chosen: 'openai',
        operator: 'openai',
        connected: ['openai', 'google'],
        listings: [...none, { provider: 'google', models: listed('gemini-3.5-transcribe') }],
      }),
      'google',
    )
  })

  test('a model found gone is not picked again, even when the person saved it', () => {
    const models = listed('gpt-4o-mini-tts', 'tts-1')
    models[0] = { ...models[0]!, gone: true }
    assert.equal(pick('speech', models, 'gpt-4o-mini-tts'), 'tts-1')
    models[1] = { ...models[1]!, gone: true }
    assert.equal(pick('speech', models), undefined)
    assert.equal(picks.canSpeak('openai', [{ provider: 'openai', models }]), false)
  })
})

describe('the call answers that the model is gone', () => {
  test('speech: the next listed model reads, the refused one is told once, later pieces go straight', async () => {
    const asked = answering((model) => (model === 'tts-1' ? audio() : gone(model)))
    const { models, refused } = lists(['gpt-4o-mini-tts', 'tts-1'])
    const synthesize = say(ttsChoice('gpt-4o-mini-tts'), models)
    assert.ok(await synthesize('One.', { signal }))
    assert.ok(await synthesize('Two.', { signal }))
    assert.deepEqual(asked, ['gpt-4o-mini-tts', 'tts-1', 'tts-1'])
    assert.deepEqual(refused, ['gpt-4o-mini-tts'])
  })

  test('speech: every way a model is refused', async () => {
    for (const answer of [
      refusal(404, { message: 'gone', code: 'model_not_found' }),
      refusal(400, { message: 'gone', code: 'model_deprecated' }),
      refusal(410, { message: 'gone', code: 'model_decommissioned' }),
      refusal(400, { message: 'invalid model ID', param: 'model' }),
      refusal(403, { message: 'Project does not have access to model `tts-1`' }),
    ]) {
      const asked = answering((model) => (model === 'tts-1' ? answer.clone() : audio()))
      const { models } = lists(['tts-1', 'tts-1-hd'])
      await say(ttsChoice('tts-1'), models)('Hi.', { signal })
      assert.deepEqual(asked, ['tts-1', 'tts-1-hd'], await answer.clone().text())
    }
  })

  test('speech: any other failure is said, with one request and nothing marked', async () => {
    for (const answer of [
      refusal(401, { message: 'bad key', code: 'invalid_api_key' }),
      refusal(429, { message: 'slow down', code: 'rate_limit_exceeded' }),
      refusal(500, { message: 'the model is overloaded' }),
      refusal(400, { message: 'bad voice for this model', param: 'voice' }),
    ]) {
      const asked = answering(() => answer.clone())
      const { models, refused } = lists(['tts-1', 'tts-1-hd'])
      await assert.rejects(say(ttsChoice('tts-1'), models)('Hi.', { signal }), (err: Error) => {
        assert.match(err.message, /^voice\.readFailed/)
        return !(speech.VoiceModelRefused && err instanceof speech.VoiceModelRefused)
      })
      assert.deepEqual(asked, ['tts-1'])
      assert.deepEqual(refused, [])
    }
  })

  test("speech: every model refused - the device's voice reads, and it is said why", async () => {
    const asked = answering(gone)
    const { models, refused } = lists(['gpt-4o-mini-tts', 'tts-1'])
    const read: string[] = []
    const why: unknown[] = []
    const player = (text: string) => {
      read.push(text)
      return { pause() {}, resume() {}, stop() {}, done: Promise.resolve() }
    }
    const cloud = async (text: string) =>
      void (await say(ttsChoice('tts-1'), models)(text, { signal }))
    const speak = speech.withReadFallback(
      (text) => ({ pause() {}, resume() {}, stop() {}, done: cloud(text) }),
      player,
      ((err: unknown) => void why.push(err)) as never,
    )
    await speak('Hi.', { onState: () => {} }).done
    assert.deepEqual(asked, ['tts-1', 'gpt-4o-mini-tts'])
    assert.deepEqual(refused, ['tts-1', 'gpt-4o-mini-tts'])
    assert.deepEqual(read, ['Hi.'])
    assert.ok(why[0] instanceof speech.VoiceModelRefused)
  })

  test("speech: the person's own server keeps tts-1 and its answer", async () => {
    const asked = answering(gone)
    const { models, refused } = lists(['tts-1-hd'])
    const synthesize = speech.synthesizeWith(ttsChoice('tts-1', 'local:main'), {
      credential: async () => ({ apiKey: 'k', baseUrl: 'http://localhost:8000/v1' }),
      t,
      models,
    } as never)
    await assert.rejects(synthesize('Hi.', { signal }), (err: Error) => {
      return !(speech.VoiceModelRefused && err instanceof speech.VoiceModelRefused)
    })
    assert.deepEqual(asked, ['tts-1'])
    assert.deepEqual(refused, [])
  })

  test("speech: the person's gateway is asked for the chosen model, and its words are shown", async () => {
    const asked: string[] = []
    globalThis.fetch = (async (url: RequestInfo | URL) => {
      asked.push(String(url))
      return refusal(410, { message: 'gone', code: 'model_decommissioned' })
    }) as typeof fetch
    const { models, refused } = lists(['@cf/deepgram/aura-1'])
    const synthesize = speech.synthesizeWith(
      ttsChoice('@cf/deepgram/aura-2-en', 'cloudflare-gateway'),
      {
        credential: async () => ({
          apiKey: 'cf-test-token-0000000000',
          baseUrl: 'https://gateway.ai.cloudflare.com/v1/acct/gw',
        }),
        t,
        models,
      } as never,
    )
    await assert.rejects(synthesize('Hi.', { signal }), (err: Error) => {
      return !(err instanceof speech.VoiceModelRefused)
    })
    assert.equal(asked.length, 1)
    assert.match(asked[0]!, /aura-2-en$/)
    assert.deepEqual(refused, [])
  })

  test('dictation: the recording goes to the next listed model, nothing is lost', async () => {
    const asked = answering((model) => (model === 'whisper-1' ? transcript() : gone(model)))
    const { models, refused } = lists(['gpt-transcribe', 'whisper-1'])
    assert.equal(await dictate('gpt-4o-mini-transcribe', models), 'hello there')
    assert.deepEqual(asked, ['gpt-4o-mini-transcribe', 'gpt-transcribe', 'whisper-1'])
    assert.deepEqual(refused, ['gpt-4o-mini-transcribe', 'gpt-transcribe'])
  })

  test('dictation: with no model left, the failure is said, and each model is told once', async () => {
    answering(gone)
    const { models, refused } = lists(['whisper-1'])
    const transcriber = speech.transcribeWith(
      { provider: 'openai', modelId: 'whisper-1', credentialVersion: 0 },
      { credential, t, models } as never,
    )
    for (let press = 0; press < 2; press++)
      await assert.rejects(
        transcriber(recording() as never, { signal, lang: 'en' }),
        /^Error: voice\.failed/,
      )
    assert.deepEqual(refused, ['whisper-1'])
  })

  test("voice messages: the core's model moves on the same way", async () => {
    const asked: string[] = []
    const model = (id: string) => ({
      specificationVersion: 'v4' as const,
      provider: 'openai.transcription',
      modelId: id,
      doGenerate: async () => {
        asked.push(id)
        if (id !== 'gpt-transcribe')
          throw Object.assign(new Error('gone'), {
            statusCode: 404,
            data: { error: { code: 'model_not_found' } },
          })
        return { text: id }
      },
    })
    const { models, refused } = lists(['gpt-transcribe'])
    const served = speech.servedTranscriptionModel(
      model('whisper-1') as never,
      { provider: 'openai', modelId: 'whisper-1' },
      async (id) => model(id) as never,
      models,
    ) as unknown as ReturnType<typeof model>
    assert.equal((await served.doGenerate()).text, 'gpt-transcribe')
    assert.equal(served.modelId, 'whisper-1')
    assert.deepEqual(asked, ['whisper-1', 'gpt-transcribe'])
    assert.deepEqual(refused, ['whisper-1'])
  })
})

describe('what a reading finds is applied once nothing is being read', () => {
  const reading = () => {
    let end!: () => void
    const done = new Promise<void>((resolve) => (end = resolve))
    return { end, playback: { pause() {}, resume() {}, stop: () => end(), done } }
  }
  const settled = () => new Promise((resolve) => setImmediate(resolve))

  test('at once when nothing is read; else after the last reading', async () => {
    const queue = speech.readingQueue()
    const done: string[] = []
    queue.later(() => done.push('idle'))
    assert.deepEqual(done, ['idle'])

    const all = [reading(), reading()]
    let n = 0
    const speak = queue.track(() => all[n++]!.playback)
    const first = speak('a', { onState: () => {} })
    queue.later(() => done.push('found'))
    // Another answer is read: the first stops and the second starts in the same turn.
    first.stop()
    speak('b', { onState: () => {} })
    await settled()
    assert.deepEqual(done, ['idle'])
    all[1]!.end()
    await settled()
    assert.deepEqual(done, ['idle', 'found'])
  })
})

describe('the lists: what a call was refused is left out while the page is open', () => {
  const put = () =>
    modelsStore.putListing('openai', {
      provider: 'openai',
      models: listed('gpt-transcribe', 'whisper-1'),
      fetchedAt: Date.now(),
    })
  const others = () => voiceModelsOf(() => {}).others('transcription', 'openai')

  test('left out, never stored, and asked again after the key is removed', async () => {
    await put()
    assert.deepEqual(others(), ['gpt-transcribe', 'whisper-1'])
    // No key here: the read of the list that follows fails; what was refused stays left out.
    await assert.rejects(modelsStore.refused('openai', ['gpt-transcribe']))
    assert.deepEqual(others(), ['whisper-1'])
    assert.equal((await getModels('openai'))?.gone, undefined)
    // A list read again still names it: still left out.
    await put()
    assert.deepEqual(others(), ['whisper-1'])
    await modelsStore.forget('openai')
    await put()
    assert.deepEqual(others(), ['gpt-transcribe', 'whisper-1'])
  })
})
