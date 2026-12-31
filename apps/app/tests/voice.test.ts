import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, describe, test } from 'node:test'
import { synthesizeWith, transcribeWith, type SpeechChoice } from '../src/agent/voice.ts'
import { watchTranscriptionModel } from '../src/models/watch.ts'
import {
  canSpeak,
  canTranscribe,
  pickVoiceModel,
  providerVoice,
  resolveVoiceProvider,
  voiceModels,
} from '../src/models/voice.ts'
import { parseGoogleModels } from '../src/providers/list/google.ts'
import { parseOpenAIModels } from '../src/providers/list/openai.ts'
import { PROVIDERS, PROVIDER_ORDER as KINDS } from '../src/providers/registry.ts'
import type { ProviderId as Id } from '../src/providers/types.ts'

/** The picker's order, the person's server as one of them (`local:main`). */
const PROVIDER_ORDER = KINDS.map((k) => (k === 'local' ? 'local:main' : k)) as Id[]
import type { Credential, ProviderId } from '../src/providers/types.ts'
import { DEFAULT_SETTINGS, parseSettings } from '../src/state/settings.ts'

/**
 * Voice: which providers transcribe and speak here, the picks from their own listings, the
 * requests on recorded-shape answers (no key, no real call: `fetch` is the test's), and the
 * guards - a key only to its own provider, in a header, never in an error or a URL; off reads as
 * off; the CSP's media-src.
 */

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))
const openaiModels = parseOpenAIModels(fixture('openai-models.json'))
const googleModels = parseGoogleModels(fixture('google-models.json'))

const KEYS: Record<string, string> = {
  google: 'AIza-google-test-key-0000000000000',
  openai: 'sk-openai-test-key-000000000000000',
}
const credential = async (p: ProviderId): Promise<Credential | undefined> =>
  KEYS[p] ? { apiKey: KEYS[p] } : undefined
/** A translator that shows the key and its parameters: what the person would read, as data. */
const t = (key: string, params?: Record<string, unknown>) =>
  params ? `${key}(${Object.values(params).join('|')})` : key

interface Sent {
  url: string
  method: string
  headers: Record<string, string>
  body: string
  redirect?: RequestRedirect
}

/** The page's `fetch`, replaced: every request kept, answered by `answer`. */
const stubFetch = (answer: (req: Sent) => Response): Sent[] => {
  const sent: Sent[] = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers: Record<string, string> = {}
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v))
    const body =
      init?.body instanceof FormData
        ? [...init.body.entries()]
            .map(([k, v]) => `${k}=${typeof v === 'string' ? v : `[file ${v.type} ${v.size}]`}`)
            .join('&')
        : typeof init?.body === 'string'
          ? init.body
          : ''
    const req = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers,
      body,
      redirect: init?.redirect,
    }
    sent.push(req)
    return answer(req)
  }) as typeof fetch
  return sent
}
const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** A recording as the React package hands it over (WebM / Opus from Chrome). */
const recording = () => ({
  blob: new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 1, 2, 3])], {
    type: 'audio/webm',
  }),
  mediaType: 'audio/webm',
  durationMs: 1200,
})

/** Every request: its own provider's host, its own key in a header, no other key anywhere. */
const assertOwnKeyOnly = (sent: Sent[], provider: 'google' | 'openai', host: string) => {
  assert.ok(sent.length > 0)
  for (const req of sent) {
    assert.equal(new URL(req.url).host, host)
    assert.equal(req.redirect, 'error', 'a redirect is never followed with a key on it')
    const all = JSON.stringify(req)
    for (const [other, key] of Object.entries(KEYS)) {
      if (other === provider) continue
      assert.equal(all.includes(key), false, `${other}'s key went to ${host}`)
    }
    assert.equal(req.url.includes(KEYS[provider]), false, 'the key is not in the URL')
    assert.equal(req.body.includes(KEYS[provider]), false, 'the key is not in the body')
    const header = provider === 'google' ? req.headers['x-goog-api-key'] : req.headers.authorization
    assert.equal(header, provider === 'google' ? KEYS.google : `Bearer ${KEYS.openai}`)
  }
}

describe('who can: transcription and speech where the AI SDK has the model and a browser is answered', () => {
  test('Google and OpenAI transcribe and speak, OpenRouter and the gateway transcribe; the others do not (no audio API, or none a page may call)', () => {
    const able = PROVIDER_ORDER.filter((p) => canTranscribe(p))
    assert.deepEqual(able, ['google', 'openai', 'openrouter', 'cloudflare-gateway'])
    assert.deepEqual(
      PROVIDER_ORDER.filter((p) => canSpeak(p)),
      ['google', 'openai'],
      'the local server and the gateway only with a listed speech model',
    )
    for (const p of ['anthropic', 'deepseek', 'kimi', 'qwen'] as const) {
      assert.equal(PROVIDERS[p].capabilities.transcription, undefined, p)
      assert.equal(PROVIDERS[p].transcription, undefined, p)
      assert.equal(PROVIDERS[p].speech, undefined, p)
    }
  })

  test("OpenAI's listing: the transcribe models and whisper-1, the tts models - never a chat or realtime one", () => {
    const stt = voiceModels('transcription', 'openai', openaiModels).map((m) => m.id)
    assert.ok(stt.includes('gpt-transcribe') && stt.includes('whisper-1'), stt.join(','))
    assert.ok(stt.includes('gpt-4o-transcribe'), stt.join(','))
    assert.ok(
      stt.every((id) => /transcribe|whisper/.test(id) && !/realtime|diarize|live/.test(id)),
      stt.join(','),
    )
    const tts = voiceModels('speech', 'openai', openaiModels).map((m) => m.id)
    assert.ok(tts.includes('gpt-4o-mini-tts') && tts.includes('tts-1'), tts.join(','))
    assert.ok(tts.every((id) => /tts/.test(id) && !/realtime|audio-preview/.test(id)))
    assert.equal(
      pickVoiceModel('transcription', 'openai', openaiModels)?.model.id,
      'gpt-transcribe',
    )
    assert.equal(pickVoiceModel('speech', 'openai', openaiModels)?.model.id, 'gpt-4o-mini-tts')
    // Without it, a mini transcriber comes first (the cheapest of the others).
    const older = [
      ...openaiModels.filter((m) => m.id !== 'gpt-transcribe'),
      { id: 'gpt-4o-mini-transcribe', label: 'x', tools: true },
    ]
    assert.equal(
      pickVoiceModel('transcription', 'openai', older)?.model.id,
      'gpt-4o-mini-transcribe',
    )
  })

  test("Google's listing: gemini-3.5-transcribe (not the -live one), the TTS models with Flash-Lite first", () => {
    const stt = voiceModels('transcription', 'google', googleModels).map((m) => m.id)
    assert.deepEqual(stt, ['gemini-3.5-transcribe'])
    const tts = voiceModels('speech', 'google', googleModels).map((m) => m.id)
    assert.ok(
      tts.includes('gemini-3.8-flash-lite-tts') && tts.includes('gemini-2.5-pro-preview-tts'),
    )
    assert.ok(tts.every((id) => /tts/.test(id)))
    assert.equal(
      pickVoiceModel('speech', 'google', googleModels)?.model.id,
      'gemini-3.8-flash-lite-tts',
    )
    // The person's choice wins while the listing has it; one it lost falls back to the pick.
    assert.deepEqual(pickVoiceModel('speech', 'google', googleModels, 'gemini-3.8-flash-tts'), {
      model: googleModels.find((m) => m.id === 'gemini-3.8-flash-tts')!,
      chosen: true,
    })
    assert.equal(pickVoiceModel('speech', 'google', googleModels, 'gone')?.chosen, false)
  })

  test("the provider: the person's while it can, else the chat's, else the first that can - only connected ones", () => {
    const r = (chosen: ProviderId | undefined, operator: ProviderId, connected: ProviderId[]) =>
      resolveVoiceProvider({ kind: 'transcription', chosen, operator, connected })
    assert.equal(r(undefined, 'anthropic', ['anthropic']), undefined)
    assert.equal(r(undefined, 'anthropic', ['anthropic', 'openai']), 'openai')
    assert.equal(r(undefined, 'openai', ['google', 'openai']), 'openai')
    assert.equal(r('google', 'openai', ['google', 'openai']), 'google')
    // A choice that is not connected (or cannot) is not used.
    assert.equal(r('google', 'openai', ['openai']), 'openai')
    assert.equal(r('anthropic', 'openai', ['anthropic', 'openai']), 'openai')
    assert.equal(providerVoice('openai', 'nova'), 'nova')
    assert.equal(providerVoice('openai', 'Kore'), 'alloy', "another provider's voice is not used")
    assert.equal(providerVoice('google', undefined), 'Kore')
  })
})

describe('the settings', () => {
  test('dictation and read aloud are on; the browser and a provider voice only when chosen', () => {
    assert.equal(DEFAULT_SETTINGS.dictation, true)
    assert.equal(DEFAULT_SETTINGS.dictationEngine, 'provider')
    assert.equal(DEFAULT_SETTINGS.readAloud, true)
    assert.equal(DEFAULT_SETTINGS.readAloudEngine, 'device')
    const off = parseSettings(
      JSON.stringify({ dictation: false, voiceMessages: false, readAloud: false }),
    )
    assert.equal(off.dictation, false)
    assert.equal(off.readAloud, false)
    // The switch of the voice messages the composer recorded is read past: a stored record or a
    // backup that has it still restores, and it is gone from what is kept.
    assert.equal('voiceMessages' in off, false)
    // Anything but the exact word is the default: the third party is never picked by accident.
    assert.equal(parseSettings('{"dictationEngine":"Browser"}').dictationEngine, 'provider')
    assert.equal(parseSettings('{"dictationEngine":"browser"}').dictationEngine, 'browser')
    assert.equal(parseSettings('{"readAloudEngine":1}').readAloudEngine, 'device')
    assert.equal(parseSettings(`{"deviceVoice":"${'x'.repeat(400)}"}`).deviceVoice, undefined)
    assert.deepEqual(
      parseSettings('{"transcriptionModel":{"provider":"openai","id":"whisper-1"}}')
        .transcriptionModel,
      { provider: 'openai', id: 'whisper-1' },
    )
    assert.equal(
      parseSettings('{"speechModel":{"provider":"evil","id":"x"}}').speechModel,
      undefined,
    )
  })
})

describe('dictation: one request to the provider, with its own key', () => {
  test('OpenAI: the recording as a multipart upload to /v1/audio/transcriptions, the text back', async () => {
    const sent = stubFetch(() => json(fixture('voice/openai-transcription.json')))
    const go = transcribeWith(
      { provider: 'openai', modelId: 'gpt-4o-mini-transcribe', credentialVersion: 1 },
      { credential, t },
    )
    const text = await go(recording(), { lang: 'en', signal: new AbortController().signal })
    assert.equal(text, 'Book a table for two at seven.')
    assert.equal(sent.length, 1)
    assert.equal(sent[0].url, 'https://api.openai.com/v1/audio/transcriptions')
    assert.equal(sent[0].method, 'POST')
    assert.match(sent[0].body, /model=gpt-4o-mini-transcribe/)
    assert.match(sent[0].body, /file=\[file audio\/webm 11\]/)
    assertOwnKeyOnly(sent, 'openai', 'api.openai.com')
  })

  test('Google: the recording to the Interactions API (gemini-3.5-transcribe), the recorded answer read', async () => {
    const sent = stubFetch(() => json(fixture('voice/google-interactions.json')))
    const go = transcribeWith(
      { provider: 'google', modelId: 'gemini-3.5-transcribe', credentialVersion: 1 },
      { credential, t },
    )
    const text = await go(recording(), { lang: 'en', signal: new AbortController().signal })
    assert.equal(text, 'Book a table for two at seven.')
    assert.equal(sent[0].url, 'https://generativelanguage.googleapis.com/v1beta/interactions')
    const body = JSON.parse(sent[0].body)
    assert.equal(body.model, 'gemini-3.5-transcribe')
    assert.equal(body.input[0].type, 'audio')
    assert.equal(body.input[0].mime_type, 'audio/webm')
    assertOwnKeyOnly(sent, 'google', 'generativelanguage.googleapis.com')
  })

  test("guard: a refused call is said in the catalog's words - never the provider's text, which quotes the key", async () => {
    stubFetch(() =>
      json(
        {
          error: { message: `Incorrect API key provided: ${KEYS.openai}`, code: 'invalid_api_key' },
        },
        401,
      ),
    )
    const go = transcribeWith(
      { provider: 'openai', modelId: 'whisper-1', credentialVersion: 1 },
      { credential, t },
    )
    await assert.rejects(
      go(recording(), { lang: 'en', signal: new AbortController().signal }),
      (err: Error) => {
        assert.equal(err.message, 'voice.failed(err.unauthorized(401))')
        assert.equal(err.message.includes(KEYS.openai), false)
        return true
      },
    )
  })

  test('no credential: nothing is sent', async () => {
    const sent = stubFetch(() => json({}))
    const go = transcribeWith(
      { provider: 'openai', modelId: 'whisper-1', credentialVersion: 1 },
      { credential: async () => undefined, t },
    )
    await assert.rejects(go(recording(), { lang: 'en', signal: new AbortController().signal }))
    assert.equal(sent.length, 0)
  })

  test('a cancelled dictation is passed on as an abort, not said as a failure', async () => {
    stubFetch((req) => {
      throw Object.assign(new Error(`aborted ${req.url}`), { name: 'AbortError' })
    })
    const stop = new AbortController()
    stop.abort()
    const go = transcribeWith(
      { provider: 'google', modelId: 'gemini-3.5-transcribe', credentialVersion: 1 },
      { credential, t },
    )
    await assert.rejects(
      go(recording(), { lang: 'en', signal: stop.signal }),
      (err: Error) => !err.message.startsWith('voice.failed'),
    )
  })
})

describe('read aloud with a provider voice: one request per piece, its own key', () => {
  const choice = (provider: 'google' | 'openai', modelId: string, voice: string): SpeechChoice => ({
    provider,
    modelId,
    voice,
    credentialVersion: 1,
  })

  test('OpenAI: /v1/audio/speech with the text, the voice and mp3; the audio back as a typed Blob', async () => {
    const mp3 = new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0])
    const sent = stubFetch(
      () => new Response(mp3, { status: 200, headers: { 'content-type': 'audio/mpeg' } }),
    )
    const blob = await synthesizeWith(choice('openai', 'gpt-4o-mini-tts', 'nova'), {
      credential,
      t,
    })('Hello there.', { signal: new AbortController().signal })
    assert.equal(blob.type, 'audio/mpeg')
    assert.equal(blob.size, mp3.length)
    assert.equal(sent[0].url, 'https://api.openai.com/v1/audio/speech')
    const body = JSON.parse(sent[0].body)
    assert.deepEqual(
      { model: body.model, input: body.input, voice: body.voice, format: body.response_format },
      { model: 'gpt-4o-mini-tts', input: 'Hello there.', voice: 'nova', format: 'mp3' },
    )
    assertOwnKeyOnly(sent, 'openai', 'api.openai.com')
  })

  test('Google: generateContent with audio out and the prebuilt voice; the recorded WAV answer', async () => {
    const sent = stubFetch(() => json(fixture('voice/google-tts.json')))
    const blob = await synthesizeWith(choice('google', 'gemini-3.8-flash-lite-tts', 'Puck'), {
      credential,
      t,
    })('Hello there.', { signal: new AbortController().signal })
    assert.equal(blob.type, 'audio/wav')
    const head = new Uint8Array(await blob.arrayBuffer()).slice(0, 4)
    assert.equal(String.fromCharCode(...head), 'RIFF')
    assert.equal(
      sent[0].url,
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash-lite-tts:generateContent',
    )
    const body = JSON.parse(sent[0].body)
    assert.deepEqual(body.generationConfig.responseModalities, ['AUDIO'])
    assert.equal(
      body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName,
      'Puck',
    )
    // 3.8 takes a transcript: the text as it is, no style added.
    assert.equal(body.contents[0].parts[0].text, 'Hello there.')
    assert.equal(body.contents[0].parts[0].speechMetadata, undefined)
    assertOwnKeyOnly(sent, 'google', 'generativelanguage.googleapis.com')
  })

  test('guard: an older Gemini TTS (a prompt, not a transcript) is told to READ the text, not answer it', async () => {
    const sent = stubFetch(() => json(fixture('voice/google-tts.json')))
    await synthesizeWith(choice('google', 'gemini-2.5-flash-preview-tts', 'Kore'), {
      credential,
      t,
    })('If something is wrong, tell me and I will fix the prompt.', {
      signal: new AbortController().signal,
    })
    const said: string = JSON.parse(sent[0].body).contents[0].parts[0].text
    assert.match(said, /^Read the following text aloud exactly as written, word for word/)
    assert.ok(said.endsWith(': If something is wrong, tell me and I will fix the prompt.'), said)
  })

  test("guard: a failed reading is said in the catalog's words, without the provider's text", async () => {
    stubFetch(() =>
      json(
        { error: { code: 429, message: `quota for ${KEYS.google}`, status: 'RESOURCE_EXHAUSTED' } },
        429,
      ),
    )
    await assert.rejects(
      synthesizeWith(choice('google', 'gemini-3.8-flash-lite-tts', 'Kore'), { credential, t })(
        'Hi.',
        { signal: new AbortController().signal },
      ),
      (err: Error) => err.message === 'voice.readFailed(err.rateLimited(429))',
    )
  })
})

describe('voice messages: the core transcribes them with a watched model', () => {
  test("guard: a failed transcription throws the call's marker, never the provider's text", async () => {
    const leaking = {
      specificationVersion: 'v4',
      provider: 'openai.transcription',
      modelId: 'whisper-1',
      doGenerate: async () => {
        const err = Object.assign(new Error(`Incorrect API key provided: ${KEYS.openai}`), {
          name: 'AI_APICallError',
          statusCode: 401,
          responseBody: JSON.stringify({ error: { message: KEYS.openai } }),
          isRetryable: false,
        })
        throw err
      },
    }
    const watched = watchTranscriptionModel(
      leaking as unknown as Parameters<typeof watchTranscriptionModel>[0],
      'openai',
    )
    await assert.rejects(
      (watched as unknown as { doGenerate: (o: unknown) => Promise<unknown> }).doGenerate({}),
      (err: Error) => {
        assert.match(err.message, /\[provider openai 401/)
        assert.equal(err.message.includes(KEYS.openai), false)
        return true
      },
    )
    assert.equal(watched.modelId, 'whisper-1')
  })
})

describe('the page: media from blob: only, the microphone not blocked', () => {
  const headers = readFileSync(new URL('../../site/public/_headers', import.meta.url), 'utf8')
  /** The `/app/*` rule's header lines (read in each test: a header added before it is no reason to miss it). */
  const appRule = () => /^\/app\/\*\n((?:[ \t]+\S.*(?:\n|$))+)/m.exec(headers)?.[1] ?? ''
  test("guard: media-src is exactly blob: - the app's own object URLs, no host, no data:", () => {
    const policy = /Content-Security-Policy: (.*)/.exec(appRule())?.[1] ?? ''
    const media = policy
      .split(';')
      .map((d) => d.trim())
      .filter((d) => d.startsWith('media-src'))
    assert.deepEqual(media, ['media-src blob:'])
  })
  test('guard: no Permissions-Policy keeps the microphone from the app (the headers, the page)', () => {
    assert.ok(appRule().includes('Content-Security-Policy'))
    // `microphone=()` (none) or a list without `self` would switch dictation off.
    assert.doesNotMatch(headers, /Permissions-Policy:[^\n]*microphone=\((?!self)/)
    const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
    assert.doesNotMatch(page, /Permissions-Policy|allow=/i)
  })
})
