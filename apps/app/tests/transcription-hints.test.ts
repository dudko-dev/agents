import assert from 'node:assert/strict'
import { afterEach, describe, test } from 'node:test'
import { transcribe } from 'ai'
import { transcribeWith } from '../src/agent/voice.ts'
import { transcribeOnDeviceWith } from '../src/device-models/adapters.ts'
import { gatewayTranscriptionModel } from '../src/providers/cloudflare-gateway-media.ts'
import { chatTranscriptionModel } from '../src/providers/openrouter-voice.ts'
import { TRANSCRIBE_INSTRUCTIONS } from '../src/providers/openrouter-voice.ts'
import { transcriptionHints, withContext } from '../src/providers/transcription-hints.ts'
import type { Credential, ProviderId } from '../src/providers/types.ts'

/**
 * "а завтра" - two words, too short to tell a language by: every recogniser of a voice mode is
 * told the chat's, in its own request. Dictation is told what it was before.
 */

const clip = () => ({
  blob: new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 1, 2, 3])], {
    type: 'audio/webm',
  }),
  mediaType: 'audio/webm',
  durationMs: 600,
})
const credential = async (p: ProviderId): Promise<Credential> => ({ apiKey: `test-key-of-${p}` })
const t = (key: string) => key
const signal = () => new AbortController().signal

const realFetch = globalThis.fetch
afterEach(() => void (globalThis.fetch = realFetch))

/** The page's `fetch`: every request's body kept (a form as its fields), `answer` sent back. */
const stubFetch = (answer: unknown): Record<string, unknown>[] => {
  const sent: Record<string, unknown>[] = []
  globalThis.fetch = (async (_: RequestInfo | URL, init?: RequestInit) => {
    const body = init?.body
    sent.push(
      body instanceof FormData
        ? Object.fromEntries([...body.entries()].filter(([, v]) => typeof v === 'string'))
        : (JSON.parse(String(body)) as Record<string, unknown>),
    )
    return new Response(JSON.stringify(answer), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch
  return sent
}

const openai = async (modelId: string, lang: string, context?: string, told = true) => {
  const sent = stubFetch({ text: 'а завтра' })
  const go = transcribeWith(
    { provider: 'openai', modelId, credentialVersion: 1 },
    { credential, t },
    told ? { context: () => context } : undefined,
  )
  assert.equal(await go(clip(), { lang, signal: signal() }), 'а завтра')
  return sent[0]!
}

describe('the chat’s language goes with the sound', () => {
  test('OpenAI: `language`, `languages` for gpt-transcribe, and what was heard as the prompt', async () => {
    const mini = await openai('gpt-4o-mini-transcribe', 'ru-RU', 'что у нас сегодня')
    assert.equal(mini.language, 'ru')
    assert.equal(mini.prompt, 'что у нас сегодня')
    // whisper-1 carries on from a prompt where the sound says nothing: the language alone.
    const whisper = await openai('whisper-1', 'ru-RU', 'что у нас сегодня')
    assert.equal(whisper.language, 'ru')
    assert.equal('prompt' in whisper, false)
    const transcribeModel = await openai('gpt-transcribe', 'ru-RU')
    assert.equal(transcribeModel['languages[]'], 'ru')
    assert.equal('language' in transcribeModel, false)
    // Norwegian Bokmal is `no` to it.
    assert.equal((await openai('whisper-1', 'nb-NO')).language, 'no')
  })

  test('Google: `languageCodes`', async () => {
    const sent = stubFetch({
      status: 'completed',
      steps: [{ type: 'model_output', content: [{ type: 'text', text: 'а завтра' }] }],
    })
    const go = transcribeWith(
      { provider: 'google', modelId: 'gemini-3.5-transcribe', credentialVersion: 1 },
      { credential, t },
      { context: () => undefined },
    )
    await go(clip(), { lang: 'ru-RU', signal: signal() })
    assert.match(JSON.stringify(sent[0]), /"language_?[cC]odes":\["ru-RU"\]/)
  })

  test('OpenRouter: the language in the instructions, none of what was heard', async () => {
    let system = ''
    const chat = {
      doGenerate: async (o: { prompt: { role: string; content: unknown }[] }) => {
        system = String(o.prompt[0]!.content)
        return {
          content: [{ type: 'text', text: '<transcript>а завтра</transcript>' }],
          finishReason: { unified: 'stop' },
        }
      },
    }
    const model = chatTranscriptionModel('x/audio', chat as never, async () => ({
      samples: new Float32Array(16_000),
      sampleRate: 16_000,
    }))
    const providerOptions = transcriptionHints('openrouter', 'x/audio', 'ru-RU', 'что сегодня')!
    await transcribe({ model, audio: new Uint8Array([1, 2, 3]), providerOptions })
    assert.ok(system.startsWith(TRANSCRIBE_INSTRUCTIONS))
    assert.match(system, /ru-RU/)
    assert.doesNotMatch(system, /что сегодня/)
    await transcribe({ model, audio: new Uint8Array([1, 2, 3]) })
    assert.equal(system, TRANSCRIBE_INSTRUCTIONS)
  })

  test('Cloudflare Workers AI whisper: `language` beside the audio', async () => {
    const bodies: Record<string, unknown>[] = []
    const model = gatewayTranscriptionModel({
      modelId: 'workers-ai/@cf/openai/whisper-large-v3-turbo',
      url: 'https://gateway.example/whisper',
      fetch: (async (_: unknown, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
        return new Response(JSON.stringify({ result: { text: 'а завтра' }, success: true }), {
          headers: { 'content-type': 'application/json' },
        })
      }) as typeof fetch,
    })
    const providerOptions = transcriptionHints('cloudflare-gateway', 'whisper', 'ru-RU', 'что')!
    await transcribe({ model, audio: new Uint8Array([1, 2, 3]), providerOptions })
    assert.deepEqual(Object.keys(bodies[0]!), ['audio', 'language'])
    assert.equal(bodies[0]!.language, 'ru')
  })

  test('on this device: the model is run with the chat’s language, the app’s where none is said', async () => {
    const ran: (string | undefined)[] = []
    const go = transcribeOnDeviceWith(
      'whisper-base',
      'en',
      t as never,
      async () => ({ samples: new Float32Array(16_000), sampleRate: 16_000 }),
      (async (_: unknown, __: unknown, language: string | undefined) => {
        ran.push(language)
        return 'а завтра'
      }) as never,
    )
    await go(clip(), { lang: 'ru-RU', signal: signal() })
    await go(clip(), { lang: '', signal: signal() })
    assert.deepEqual(ran, ['ru', 'en'])
  })

  test('a tag that is none, and dictation, are told nothing new', async () => {
    assert.equal(transcriptionHints('openai', 'whisper-1', 'ru"; rm', undefined), undefined)
    assert.equal(transcriptionHints('openai', 'whisper-1', undefined, undefined), undefined)
    const dictated = await openai('gpt-4o-mini-transcribe', 'ru-RU', 'что', false)
    assert.deepEqual(Object.keys(dictated), ['model'])
  })
})

describe('what was heard before, for a model that takes context', () => {
  test('the last three phrases of this conversation; its own context read back is nothing', async () => {
    const replies = ['один', 'два', 'три', 'четыре', 'два три четыре', 'пять']
    const told: (string | undefined)[] = []
    const go = withContext((context) => async () => {
      told.push(context())
      return replies[told.length - 1]!
    })
    const heard = []
    for (let i = 0; i < replies.length; i++)
      heard.push(await go(clip(), { lang: 'ru-RU', signal: signal() }))
    assert.deepEqual(told, [
      undefined,
      'один',
      'один два',
      'один два три',
      'два три четыре',
      'два три четыре',
    ])
    assert.deepEqual(heard, ['один', 'два', 'три', 'четыре', '', 'пять'])
    const long = withContext((context) => async () => {
      told.push(context())
      return 'x'.repeat(200)
    })
    for (let i = 0; i < 3; i++) await long(clip(), { lang: 'ru-RU', signal: signal() })
    assert.equal(told.at(-1)!.length, 300)
  })
})
