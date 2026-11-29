import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { transcribeWith } from '../src/agent/voice.ts'
import { watchTranscriptionModel } from '../src/models/watch.ts'
import {
  canSpeak,
  canTranscribe,
  pickVoiceModel,
  resolveVoiceProvider,
  voiceModels,
} from '../src/models/voice.ts'
import { parseOpenRouterModels } from '../src/providers/list/openrouter.ts'
import {
  OPENROUTER_MAX_AUDIO_BYTES,
  OPENROUTER_MAX_AUDIO_SECONDS,
  TRANSCRIBE_INSTRUCTIONS,
  chatTranscriptionModel,
  encodeWav,
  maxTranscriptChars,
  transcriptOf,
} from '../src/providers/openrouter-voice.ts'
import { PROVIDERS } from '../src/providers/registry.ts'
import type { Credential, ProviderId } from '../src/providers/types.ts'
import { toUserError } from '../src/providers/user-error.ts'
import { VoiceInputError } from '../src/providers/voice-error.ts'

/**
 * Speech to text through an OpenRouter key: a chat model the listing says takes audio, asked for
 * the words alone (`providers/openrouter-voice.ts`). The listing and the answer are shapes
 * (`fixtures/voice/openrouter-*.json`), `fetch` and the browser's audio decoder are the test's -
 * nothing reaches openrouter.ai. Each guard has a test here (and a mutation check, in the PR).
 */

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))
const listed = parseOpenRouterModels(fixture('voice/openrouter-models-audio.json'))

const KEY = 'sk-or-not-a-real-key-0000000000000000'
const credential = async (p: ProviderId): Promise<Credential | undefined> =>
  p === 'openrouter' ? { apiKey: KEY } : undefined
const t = (key: string, params?: Record<string, unknown>) =>
  params ? `${key}(${Object.values(params).join('|')})` : key

interface Sent {
  url: string
  method: string
  headers: Record<string, string>
  body: string
  redirect?: RequestRedirect
}
const realFetch = globalThis.fetch
const stubFetch = (answer: (req: Sent) => Response): Sent[] => {
  const sent: Sent[] = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers: Record<string, string> = {}
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v))
    const req = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers,
      body: typeof init?.body === 'string' ? init.body : '',
      redirect: init?.redirect,
    }
    sent.push(req)
    return answer(req)
  }) as typeof fetch
  return sent
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const answerWith = (content: string, finish = 'stop') =>
  json({
    id: 'gen-test',
    model: 'mistralai/voxtral-small-25',
    object: 'chat.completion',
    created: 1,
    choices: [{ index: 0, finish_reason: finish, message: { role: 'assistant', content } }],
    usage: { prompt_tokens: 50, completion_tokens: 10, total_tokens: 60 },
  })

/**
 * The browser's `OfflineAudioContext`, stood in for: "decodes" any bytes to `seconds` of a
 * two-channel signal at the context's rate (or refuses, like a browser that cannot read them),
 * and counts the calls.
 */
const decoder = {
  seconds: 1.2,
  refuse: false,
  calls: 0,
  hold: undefined as Promise<void> | undefined,
}
class FakeOfflineAudioContext {
  readonly sampleRate: number
  constructor(_channels: number, _length: number, sampleRate: number) {
    this.sampleRate = sampleRate
  }
  async decodeAudioData(_data: ArrayBuffer) {
    decoder.calls++
    if (decoder.hold) await decoder.hold
    if (decoder.refuse) throw new DOMException('Unable to decode audio data', 'EncodingError')
    const length = Math.round(decoder.seconds * this.sampleRate)
    const left = new Float32Array(length).fill(0.5)
    const right = new Float32Array(length).fill(-0.25)
    return {
      length,
      numberOfChannels: 2,
      sampleRate: this.sampleRate,
      getChannelData: (c: number) => (c === 0 ? left : right),
    }
  }
}
const g = globalThis as { OfflineAudioContext?: unknown }
beforeEach(() => {
  Object.assign(decoder, { seconds: 1.2, refuse: false, calls: 0, hold: undefined })
  g.OfflineAudioContext = FakeOfflineAudioContext
})
afterEach(() => {
  globalThis.fetch = realFetch
  delete g.OfflineAudioContext
})

/** A recording as the React package hands it over (WebM / Opus from Chrome). */
const recording = (bytes = 11) => ({
  blob: new Blob([new Uint8Array(bytes).fill(7)], { type: 'audio/webm' }),
  mediaType: 'audio/webm',
  durationMs: 1200,
})
const dictate = (modelId = 'mistralai/voxtral-small-25') =>
  transcribeWith({ provider: 'openrouter', modelId, credentialVersion: 1 }, { credential, t })
const live = () => new AbortController().signal

describe('OpenRouter: which models transcribe, by the listing', () => {
  test('OpenRouter transcribes (a chat model with audio input) but does not speak: no speech model in its package', () => {
    assert.equal(canTranscribe('openrouter'), true)
    assert.equal(canSpeak('openrouter'), false)
    assert.equal(PROVIDERS.openrouter.capabilities.transcription, true)
    assert.equal(PROVIDERS.openrouter.capabilities.speech, undefined)
    assert.equal(PROVIDERS.openrouter.speech, undefined)
  })

  test('the models whose input_modalities have audio and whose output has text - with or without tools; never a speech-only one', () => {
    const ids = voiceModels('transcription', 'openrouter', listed).map((m) => m.id)
    assert.deepEqual(ids.sort(), [
      'acme/omni-ember',
      'google/gemini-3.5-flash-lite',
      'google/gemini-3.8-flash',
      'google/gemini-3.8-flash:free',
      'mistralai/voxtral-small-25',
      'openai/gpt-audio-mini',
    ])
    // Not kept at all: a model that only speaks, one that answers audio with audio.
    assert.equal(
      listed.some((m) => m.id === 'acme/speak-only' || m.id === 'acme/echo-audio'),
      false,
    )
    // A model kept for its audio input alone is never a chat model of a tier.
    const voxtral = listed.find((m) => m.id === 'mistralai/voxtral-small-25')!
    assert.equal(voxtral.audio, true)
    assert.equal(PROVIDERS.openrouter.isChat(voxtral), false)
    // A text-only model does not transcribe.
    const claude = listed.find((m) => m.id === 'anthropic/claude-sonnet-5.5')!
    assert.equal(claude.audio, undefined)
    assert.equal(PROVIDERS.openrouter.transcription!.is(claude), false)
  })

  test('the default: a model that bills audio, the cheapest audio; then priced before free; the person’s choice on top', () => {
    // By the AUDIO price (Gemini 3.5 Flash Lite 0.3 / M), not the text price: Voxtral's text is the
    // cheapest (0.1 / M), its audio the dearest (100 / M).
    assert.equal(
      pickVoiceModel('transcription', 'openrouter', listed)?.model.id,
      'google/gemini-3.5-flash-lite',
    )
    assert.equal(listed.find((m) => m.id === 'google/gemini-3.5-flash-lite')?.audioPrice, 0.3)
    assert.equal(listed.find((m) => m.id === 'mistralai/voxtral-small-25')?.audioPrice, 100)
    const next = listed.filter((m) => m.id !== 'google/gemini-3.5-flash-lite')
    assert.equal(
      pickVoiceModel('transcription', 'openrouter', next)?.model.id,
      'openai/gpt-audio-mini',
    )
    // Only models that bill no audio: priced before free, by their text price.
    const unbilled = listed.filter((m) => m.audioPrice === undefined)
    assert.equal(
      pickVoiceModel('transcription', 'openrouter', unbilled)?.model.id,
      'acme/omni-ember',
    )
    const freeOnly = listed.filter((m) => m.id.endsWith(':free') || !m.audio)
    assert.equal(
      pickVoiceModel('transcription', 'openrouter', freeOnly)?.model.id,
      'google/gemini-3.8-flash:free',
    )
    const chosen = pickVoiceModel('transcription', 'openrouter', listed, 'google/gemini-3.8-flash')
    assert.deepEqual([chosen?.model.id, chosen?.chosen], ['google/gemini-3.8-flash', true])
    // A choice the listing no longer has falls back to the default.
    assert.equal(pickVoiceModel('transcription', 'openrouter', listed, 'gone/model')?.chosen, false)
    // A listing without audio models: nothing to pick (no mic).
    assert.equal(pickVoiceModel('transcription', 'openrouter', [claude()]), undefined)
  })

  test('a model that takes audio by its modalities but bills none is never the default over one that bills it (one heard nothing when tried)', () => {
    const ember = listed.find((m) => m.id === 'acme/omni-ember')!
    assert.equal(ember.audio, true)
    assert.equal(ember.audioPrice, undefined)
    // The cheapest priced model by its text price…
    const priced = listed.filter((m) => m.audio && m.price && m.price.input > 0)
    assert.ok(priced.every((m) => m.price!.input >= ember.price!.input))
    // …and still not the default.
    assert.notEqual(pickVoiceModel('transcription', 'openrouter', listed)?.model.id, ember.id)
  })

  test('a `:batch` variant is never kept (404 on chat/completions); a router is never a voice or image default', () => {
    assert.equal(
      listed.some((m) => m.id.endsWith(':batch')),
      false,
    )
    const router = listed.find((m) => m.id === 'openrouter/auto')!
    assert.equal(router.price, undefined, 'no fixed price (-1)')
    assert.equal(PROVIDERS.openrouter.transcription!.is(router), false)
    assert.equal(PROVIDERS.openrouter.image!.is(router), false)
    assert.ok(!voiceModels('transcription', 'openrouter', listed).some((m) => m.id === router.id))
  })

  test('only OpenRouter connected: it is the speech-to-text provider; read aloud has no provider (the device’s voices)', () => {
    const connected = ['openrouter'] as const
    assert.equal(
      resolveVoiceProvider({
        kind: 'transcription',
        chosen: undefined,
        operator: 'openrouter',
        connected,
      }),
      'openrouter',
    )
    assert.equal(
      resolveVoiceProvider({
        kind: 'speech',
        chosen: undefined,
        operator: 'openrouter',
        connected,
      }),
      undefined,
    )
  })
})

const claude = () => listed.find((m) => m.id === 'anthropic/claude-sonnet-5.5')!

describe('the WAV and the transcript', () => {
  test('16-bit PCM mono WAV: the RIFF header says what follows, samples clipped to the range', () => {
    const wav = encodeWav({ samples: new Float32Array([0, 1, -1, 2, -2, 0.5]), sampleRate: 16_000 })
    const v = new DataView(wav.buffer)
    const ascii = (at: number, n: number) => String.fromCharCode(...wav.slice(at, at + n))
    assert.equal(ascii(0, 4), 'RIFF')
    assert.equal(ascii(8, 4), 'WAVE')
    assert.equal(v.getUint16(20, true), 1, 'PCM')
    assert.equal(v.getUint16(22, true), 1, 'mono')
    assert.equal(v.getUint32(24, true), 16_000)
    assert.equal(v.getUint16(34, true), 16)
    assert.equal(v.getUint32(40, true), 12)
    assert.equal(wav.length, 44 + 12)
    assert.deepEqual(
      [0, 1, 2, 3, 4, 5].map((i) => v.getInt16(44 + i * 2, true)),
      [0, 32767, -32768, 32767, -32768, 16383],
    )
  })

  test('the transcript is what is between the tags - trimmed, one line of words; empty speech is empty', () => {
    assert.equal(
      transcriptOf('<transcript>  Book a table\n for two. </transcript>', 'stop', 3),
      'Book a table for two.',
    )
    assert.equal(
      transcriptOf('Sure! <transcript>Hello.</transcript> Anything else?', 'stop', 3),
      'Hello.',
    )
    assert.equal(transcriptOf('<transcript></transcript>', 'stop', 3), '')
  })

  test('guard: an answer without the tags is not a transcript (the model answered instead of writing down)', () => {
    for (const answer of [
      'A table for two at seven, booked!',
      '<transcript>Book a table',
      'Book a table</transcript>',
      '</transcript>x<transcript>',
      '',
    ])
      assert.throws(
        () => transcriptOf(answer, 'stop', 3),
        (e: unknown) => e instanceof VoiceInputError && e.reason === 'no-transcript',
        JSON.stringify(answer),
      )
  })

  test('guard: an answer cut off at its token limit is not a transcript', () => {
    assert.throws(
      () => transcriptOf('<transcript>Book a table</transcript>', 'length', 3),
      (e: unknown) => e instanceof VoiceInputError && e.reason === 'no-transcript',
    )
  })

  test('guard: a "transcript" longer than speech of that length can be is not one', () => {
    const limit = maxTranscriptChars(2)
    assert.equal(
      transcriptOf(`<transcript>${'a'.repeat(limit)}</transcript>`, 'stop', 2).length,
      limit,
    )
    assert.throws(
      () => transcriptOf(`<transcript>${'a'.repeat(limit + 1)}</transcript>`, 'stop', 2),
      (e: unknown) => e instanceof VoiceInputError && e.reason === 'no-transcript',
    )
  })
})

describe('dictation through OpenRouter: one chat completion, its own key', () => {
  test('the recording as WAV audio input of the chosen model, the fixed instruction, temperature 0; the words back', async () => {
    const sent = stubFetch(() => json(fixture('voice/openrouter-transcription.json')))
    const text = await dictate()(recording(), { lang: 'en', signal: live() })
    assert.equal(text, 'Book a table for two at seven.')
    assert.equal(sent.length, 1)
    const [req] = sent
    assert.equal(req.url, 'https://openrouter.ai/api/v1/chat/completions')
    assert.equal(req.method, 'POST')
    assert.equal(req.redirect, 'error', 'a redirect is never followed with the key on it')
    assert.equal(req.headers.authorization, `Bearer ${KEY}`)
    assert.equal(req.url.includes(KEY) || req.body.includes(KEY), false)
    const body = JSON.parse(req.body)
    assert.equal(body.model, 'mistralai/voxtral-small-25')
    assert.equal(body.temperature, 0)
    assert.notEqual(body.stream, true)
    assert.ok(body.max_tokens > 0 && body.max_tokens <= 16_384)
    assert.equal(body.tools, undefined, 'no tools: the model can only write')
    const system = body.messages.find((m: { role: string }) => m.role === 'system')
    assert.match(JSON.stringify(system.content), /speech-to-text engine/)
    assert.equal(
      JSON.stringify(system.content).includes(TRANSCRIBE_INSTRUCTIONS.slice(0, 60)),
      true,
    )
    const user = body.messages.find((m: { role: string }) => m.role === 'user')
    const audio = user.content.find((p: { type: string }) => p.type === 'input_audio')
    assert.equal(audio.input_audio.format, 'wav')
    const wav = Buffer.from(audio.input_audio.data, 'base64')
    assert.equal(wav.subarray(0, 4).toString('latin1'), 'RIFF')
    // 1.2 s at 16 kHz, 16-bit mono; the two channels mixed down: (0.5 - 0.25) / 2.
    assert.equal(wav.length, 44 + Math.round(1.2 * 16_000) * 2)
    assert.equal(wav.readInt16LE(44), Math.trunc(0.125 * 0x7fff))
    assert.equal(decoder.calls, 1)
  })

  test("guard: an answer that is not a transcript is said in the catalog's words and never pasted", async () => {
    stubFetch(() => answerWith('Sure, I booked a table for two at seven!'))
    await assert.rejects(dictate()(recording(), { lang: 'en', signal: live() }), (err: Error) => {
      assert.equal(err.message, 'voice.failed(voice.notTranscript)')
      return true
    })
  })

  test('guard: a recording longer than 5 minutes is refused before anything is sent', async () => {
    const sent = stubFetch(() => answerWith('<transcript>x</transcript>'))
    decoder.seconds = OPENROUTER_MAX_AUDIO_SECONDS + 1
    await assert.rejects(dictate()(recording(), { lang: 'en', signal: live() }), (err: Error) => {
      assert.equal(err.message, 'voice.failed(voice.tooLong)')
      return true
    })
    assert.equal(sent.length, 0)
    // Exactly the limit goes.
    decoder.seconds = OPENROUTER_MAX_AUDIO_SECONDS
    assert.equal(await dictate()(recording(), { lang: 'en', signal: live() }), 'x')
    assert.equal(sent.length, 1)
  })

  test('guard: more bytes than the bound are refused unread - not decoded, nothing sent', async () => {
    const sent = stubFetch(() => answerWith('<transcript>x</transcript>'))
    await assert.rejects(
      dictate()(recording(OPENROUTER_MAX_AUDIO_BYTES + 1), { lang: 'en', signal: live() }),
      (err: Error) => err.message === 'voice.failed(voice.tooLong)',
    )
    assert.equal(decoder.calls, 0)
    assert.equal(sent.length, 0)
  })

  test('guard: a recording the browser cannot decode is said so, and nothing is sent', async () => {
    const sent = stubFetch(() => answerWith('<transcript>x</transcript>'))
    decoder.refuse = true
    await assert.rejects(
      dictate()(recording(), { lang: 'en', signal: live() }),
      (err: Error) => err.message === 'voice.failed(voice.unreadable)',
    )
    delete g.OfflineAudioContext
    decoder.refuse = false
    await assert.rejects(
      dictate()(recording(), { lang: 'en', signal: live() }),
      (err: Error) => err.message === 'voice.failed(voice.unreadable)',
    )
    assert.equal(sent.length, 0)
  })

  test('guard: stopped before or while the audio is decoded - nothing is sent, and it is an abort, not a failure', async () => {
    const sent = stubFetch(() => answerWith('<transcript>x</transcript>'))
    const before = new AbortController()
    before.abort()
    await assert.rejects(
      dictate()(recording(), { lang: 'en', signal: before.signal }),
      (err: Error) => !err.message.startsWith('voice.failed'),
    )
    let release: () => void = () => {}
    decoder.hold = new Promise<void>((r) => (release = r))
    const during = new AbortController()
    const going = dictate()(recording(), { lang: 'en', signal: during.signal })
    while (decoder.calls === 0) await new Promise((r) => setImmediate(r))
    during.abort()
    release()
    await assert.rejects(going, (err: Error) => !err.message.startsWith('voice.failed'))
    assert.equal(sent.length, 0)
  })

  test("guard: a refused call is said in the catalog's words - never OpenRouter's text", async () => {
    stubFetch(() =>
      json({ error: { code: 401, message: `No auth credentials found for ${KEY}` } }, 401),
    )
    await assert.rejects(dictate()(recording(), { lang: 'en', signal: live() }), (err: Error) => {
      assert.equal(err.message, 'voice.failed(err.unauthorized(401))')
      assert.equal(err.message.includes(KEY), false)
      return true
    })
  })
})

describe('voice messages through OpenRouter: the core gets the same model, watched', () => {
  test("guard: an answer that is not a transcript ends the run with the marker, said in the catalog's words", async () => {
    stubFetch(() => answerWith('I would be happy to help with your booking.'))
    const chat = (await import('@openrouter/ai-sdk-provider'))
      .createOpenRouter({ apiKey: KEY })
      .chat('openai/gpt-audio-mini')
    const watched = watchTranscriptionModel(
      chatTranscriptionModel('openai/gpt-audio-mini', chat as never),
      'openrouter',
    )
    await assert.rejects(
      (watched as unknown as { doGenerate: (o: unknown) => Promise<unknown> }).doGenerate({
        audio: new Uint8Array(32).fill(1),
        mediaType: 'audio/webm',
      }),
      (err: Error) => {
        assert.match(err.message, /\[provider openrouter voice no-transcript\]/)
        assert.equal(toUserError(err).key, 'voice.notTranscript')
        return true
      },
    )
    assert.equal(watched.modelId, 'openai/gpt-audio-mini')
  })

  test('the transcript and the length of the audio, as the core counts them', async () => {
    stubFetch(() => answerWith('<transcript>Two at seven.</transcript>'))
    const chat = (await import('@openrouter/ai-sdk-provider'))
      .createOpenRouter({ apiKey: KEY })
      .chat('x/y')
    const model = chatTranscriptionModel('x/y', chat as never) as unknown as {
      doGenerate: (o: unknown) => Promise<{ text: string; durationInSeconds: number }>
    }
    const r = await model.doGenerate({ audio: new Uint8Array(32).fill(1), mediaType: 'audio/webm' })
    assert.equal(r.text, 'Two at seven.')
    assert.equal(r.durationInSeconds, 1.2)
  })
})

describe('the bundle', () => {
  test('guard: the module imports nothing of `ai` at run time (a static import moved the package into a chunk the entry loads, before zod-config: a CSP violation)', () => {
    const source = readFileSync(
      new URL('../src/providers/openrouter-voice.ts', import.meta.url),
      'utf8',
    )
    const imports = source.match(/^import [^\n]*$/gm) ?? []
    for (const line of imports.filter((l) => /from 'ai'|from "ai"|import\('ai'\)/.test(l)))
      assert.match(line, /^import type /, line)
    assert.equal(/import\(\s*['"]ai['"]\s*\)/.test(source), false)
  })
})
