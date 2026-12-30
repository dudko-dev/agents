import assert from 'node:assert/strict'
import { createAppRuns } from '../src/agent/runs.ts'
import { describe, test } from 'node:test'
import type { SpeakText, SpeechPlayback } from '@dudko.dev/agent-web-react'
import { VoiceServerUnreached, isServerUnreached, withReadFallback } from '../src/agent/voice.ts'
import { canSpeak, providerVoice, resolveVoiceProvider, voiceModels } from '../src/models/voice.ts'
import { ProviderError } from '../src/providers/errors.ts'
import { parseLocalModels } from '../src/providers/list/local.ts'
import { LOCAL_SPEECH_ID, local } from '../src/providers/local.ts'
import { CLIP_LIMITS, MAX_OWN_VOICES, parseOwnVoices } from '../src/voice-clone/own.ts'
import {
  VoiceInputRefused,
  createServerVoice,
  deleteServerVoice,
} from '../src/voice-clone/server.ts'
import { PersonClips, isAudioType } from '../src/voice-clone/person-clips.ts'
import {
  MAKE_VOICE_TOOL,
  createVoiceTools,
  madeVoiceOf,
  type VoiceToolDeps,
} from '../src/voice-clone/tool.ts'
import type { OwnVoice } from '../src/voice-clone/own.ts'

/**
 * "A voice of your own" (Settings → Voice, or `make_voice` in the chat): a voice made on the
 * person's OWN server from their clip, read aloud with. The chat's guard (only a recording the
 * person sent in this chat, unchanged), where the clip goes (that one server only - the
 * key only to the server itself), the two server shapes (vLLM-Omni, Chatterbox TTS API), the
 * speech model of the listing, the voices a reading may use, and the fallback to the device's
 * voice when the server does not answer.
 */

const BASE = 'http://localhost:8000/v1'
const KEY = 'sk-voice-test-key'
const clip = (bytes = 2048, type = 'audio/webm') => new Blob([new Uint8Array(bytes)], { type })

/** A fetch that records every request and answers 200 (or what `answer` says). */
const recorder = (
  answer: (url: string, init?: RequestInit) => Response = () => Response.json({}),
) => {
  const calls: { url: string; init?: RequestInit }[] = []
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url
    calls.push({ url, init })
    return answer(url, init)
  }
  return { calls, fetchImpl }
}
const authOf = (init?: RequestInit) => new Headers(init?.headers).get('authorization')
const formOf = (init?: RequestInit) => init?.body as FormData

/** A tool result's call: `make_voice`'s execute, with the deps given. */
const makeVoice = (deps: Partial<VoiceToolDeps> & Pick<VoiceToolDeps, 'clips'>) => {
  const tools = createVoiceTools({
    chatOf: createAppRuns().chatOf,
    read: async () => undefined,
    server: async () => ({ id: 'main', credential: { baseUrl: BASE } }),
    api: () => 'vllm',
    voices: () => [],
    add: () => {},
    ...deps,
  }) as Record<string, { execute: (input: unknown, options: unknown) => Promise<unknown> }>
  // `chat`: the session of the run that calls (null: a call of no run).
  return (input: { path: string; name: string }, chat: string | null = 'chat-1') =>
    tools[MAKE_VOICE_TOOL].execute(input, {
      toolCallId: 't',
      messages: [],
      ...(chat === null ? {} : { agentRun: { sessionId: chat } }),
    })
}

describe("make_voice: only the person's own recording of this chat, at their request", () => {
  const RECORDING = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])
  const files = new Map<string, { bytes: Uint8Array; mimeType: string }>([
    ['/attachments/voice-1.webm', { bytes: RECORDING, mimeType: 'audio/webm' }],
    ['/media/speech.mp3', { bytes: RECORDING, mimeType: 'audio/mpeg' }],
    ['/attachments/fetched.webm', { bytes: RECORDING, mimeType: 'audio/webm' }],
  ])
  const read = async (path: string) => files.get(path)
  test('the person sent it in this chat: made on their server, the record in the result, the voice added', async () => {
    const clips = new PersonClips()
    await clips.note('chat-1', '/attachments/voice-1.webm', RECORDING)
    const made: unknown[] = []
    const added: OwnVoice[] = []
    const out = await makeVoice({
      clips,
      read,
      add: (v) => added.push(v),
      create: async (input) => void made.push(input),
    })({ path: '/attachments/voice-1.webm', name: 'Me' })
    assert.deepEqual(out, {
      made: true,
      voice: 'Me',
      server: BASE,
      from: '/attachments/voice-1.webm',
      record: `Made voice Me from your recording on ${BASE}`,
    })
    assert.equal(made.length, 1)
    assert.equal((made[0] as { origin: string }).origin, 'chat')
    assert.equal((made[0] as { api: string }).api, 'vllm')
    assert.equal(added[0].name, 'Me')
    assert.equal(added[0].cloned, true)
    assert.equal(added[0].kept, false)
    assert.deepEqual(madeVoiceOf(out), out)
  })
  test('guard: a background task has the recordings of its own chat, and of no other', async () => {
    const clips = new PersonClips()
    await clips.note('chat-1', '/attachments/voice-1.webm', RECORDING)
    const runs = createAppRuns()
    const start = (runId: string, sessionId: string) =>
      runs.observe({ type: 'run.start', goal: 'x', runId } as never, { runId, sessionId }, () => [])
    start('one', 'chat-1')
    start('two', 'chat-2')
    let made = 0
    const tools = createVoiceTools({
      chatOf: runs.chatOf,
      clips,
      read,
      server: async () => ({ id: 'main', credential: { baseUrl: BASE } }),
      api: () => 'vllm',
      voices: () => [],
      add: () => {},
      create: async () => void made++,
    }) as Record<string, { execute: (input: unknown, options: unknown) => Promise<unknown> }>
    // A task runs in a session of its own.
    const call = (runId: string) =>
      tools[MAKE_VOICE_TOOL].execute(
        { path: '/attachments/voice-1.webm', name: 'Me' },
        { toolCallId: 't', messages: [], agentRun: { runId, sessionId: `task-${runId}` } },
      )
    await assert.rejects(call('two'), /only a voice message or an audio file the user/)
    await assert.rejects(call('unknown'), /only a voice message or an audio file the user/)
    assert.equal(made, 0)
    await call('one')
    assert.equal(made, 1)
  })
  test("anything else is refused before anything is sent: a tool's file, another chat's, a changed one", async () => {
    const clips = new PersonClips()
    await clips.note('chat-1', '/attachments/voice-1.webm', RECORDING)
    await clips.note('chat-2', '/attachments/fetched.webm', RECORDING)
    let sent = 0
    const create = async () => void sent++
    const cases: [string, Partial<VoiceToolDeps>, RegExp, (string | null)?][] = [
      // Audio a tool wrote (generate_speech, a page, an MCP server): never the person's.
      ['/media/speech.mp3', {}, /only a voice message or an audio file the user attached/],
      // The person's clip, but of ANOTHER chat.
      ['/attachments/fetched.webm', {}, /only a voice message or an audio file the user attached/],
      // A path the person never sent, even under /attachments/.
      ['/attachments/other.webm', {}, /only a voice message or an audio file the user attached/],
      // A call of no run: no chat.
      ['/attachments/voice-1.webm', {}, /only a voice message/, null],
      // The person's file, written over since it was sent.
      [
        '/attachments/voice-1.webm',
        { read: async () => ({ bytes: new Uint8Array([9, 9]), mimeType: 'audio/webm' }) },
        /changed after the user sent it/,
      ],
      // Not audio any more.
      [
        '/attachments/voice-1.webm',
        { read: async () => ({ bytes: RECORDING, mimeType: 'text/html' }) },
        /not audio/,
      ],
    ]
    for (const [path, deps, said, chat] of cases)
      await assert.rejects(
        makeVoice({ clips, read, create, ...deps })({ path, name: 'Me' }, chat),
        said,
        path,
      )
    assert.equal(sent, 0)
  })
  test("two runs at once: each run's recording is its own chat's", async () => {
    const clips = new PersonClips()
    await clips.note('chat-a', '/attachments/a.webm', RECORDING)
    await clips.note('chat-b', '/attachments/b.webm', RECORDING)
    let sent = 0
    const create = async () => void sent++
    const recording = async () => ({ bytes: RECORDING, mimeType: 'audio/webm' })
    const make = makeVoice({ clips, read: recording, create })
    const refused = /only a voice message or an audio file the user attached/
    await assert.rejects(make({ path: '/attachments/a.webm', name: 'Me' }, 'chat-b'), refused)
    await assert.rejects(make({ path: '/attachments/b.webm', name: 'Me' }, 'chat-a'), refused)
    assert.equal(sent, 0)
    await make({ path: '/attachments/a.webm', name: 'Me' }, 'chat-a')
    await make({ path: '/attachments/b.webm', name: 'Me' }, 'chat-b')
    assert.equal(sent, 2)
  })
  test('a name taken, a bad name, a server that only names voices, no server: refused, nothing sent', async () => {
    const clips = new PersonClips()
    await clips.note('chat-1', '/attachments/voice-1.webm', RECORDING)
    let sent = 0
    const create = async () => void sent++
    const ok = { path: '/attachments/voice-1.webm', name: 'Me' }
    const taken: OwnVoice = { name: 'Me', api: 'vllm', cloned: true, kept: false, createdAt: 1 }
    await assert.rejects(makeVoice({ clips, read, create, voices: () => [taken] })(ok), /already/)
    await assert.rejects(makeVoice({ clips, read, create })({ ...ok, name: '../x' }), /the name/)
    await assert.rejects(
      makeVoice({ clips, read, create, api: () => 'named' })(ok),
      /takes no recordings/,
    )
    await assert.rejects(
      makeVoice({ clips, read, create, server: async () => undefined })(ok),
      /none of the user's own servers/,
    )
    assert.equal(sent, 0)
  })
  test("the clip goes to the person's own server only - through the real request, under its address", async () => {
    const clips = new PersonClips()
    await clips.note('chat-1', '/attachments/voice-1.webm', RECORDING)
    const { calls, fetchImpl } = recorder()
    const added: OwnVoice[] = []
    // The server that speaks (`ownVoiceServer`): the clip goes there, the record names it.
    await makeVoice({
      clips,
      read,
      server: async () => ({ id: 'voice', credential: { baseUrl: 'http://127.0.0.1:8004' } }),
      api: () => 'chatterbox',
      add: (v) => added.push(v),
      create: (input) => createServerVoice({ ...input, fetchImpl }),
    })({ path: '/attachments/voice-1.webm', name: 'Me' })
    assert.deepEqual(
      calls.map((c) => c.url),
      ['http://127.0.0.1:8004/v1/voices'],
    )
    assert.equal(added[0]?.server, 'voice')
  })
  test('the registry: a clip by its chat, its path and its bytes', async () => {
    const clips = new PersonClips()
    await clips.note('a', '/attachments/x.webm', RECORDING)
    assert.equal(await clips.holds('a', '/attachments/x.webm', RECORDING), true)
    assert.equal(await clips.holds('b', '/attachments/x.webm', RECORDING), false)
    assert.equal(await clips.holds('a', '/attachments/x.webm', new Uint8Array([1])), false)
    assert.equal(await clips.holds(undefined, '/attachments/x.webm', RECORDING), false)
    assert.equal(isAudioType('audio/webm;codecs=opus'), true)
    assert.equal(isAudioType('video/webm'), false)
  })
  test('its card reads the result back field by field', () => {
    assert.equal(madeVoiceOf({ made: true, voice: '../x', server: BASE, from: '/a' }), undefined)
    assert.equal(madeVoiceOf({ made: false }), undefined)
    assert.equal(madeVoiceOf('junk'), undefined)
  })
})

describe('the server shapes', () => {
  test('vLLM-Omni: POST {base}/audio/voices, multipart audio_sample + name + consent; the key to the server itself', async () => {
    const { calls, fetchImpl } = recorder()
    await createServerVoice({
      credential: { baseUrl: BASE, apiKey: KEY },
      api: 'vllm',
      name: 'My voice',
      clip: clip(4096, 'audio/wav'),
      origin: 'settings',
      now: Date.UTC(2026, 11, 6),
      fetchImpl,
    })
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, `${BASE}/audio/voices`)
    assert.equal(calls[0].init?.method, 'POST')
    assert.equal(calls[0].init?.redirect, 'error')
    assert.equal(calls[0].init?.credentials, 'omit')
    assert.equal(authOf(calls[0].init), `Bearer ${KEY}`)
    const form = formOf(calls[0].init)
    assert.equal(form.get('name'), 'My voice')
    assert.equal(form.get('consent'), 'made-in-app-settings:2026-12-06')
    const sample = form.get('audio_sample') as File
    assert.equal(sample.size, 4096)
    assert.equal(sample.name, 'clip.wav')
  })
  test('Chatterbox TTS API: POST {base}/voices, multipart voice_file + voice_name; no key, no header', async () => {
    const { calls, fetchImpl } = recorder()
    await createServerVoice({
      credential: { baseUrl: BASE },
      api: 'chatterbox',
      name: 'me',
      clip: clip(),
      origin: 'settings',
      fetchImpl,
    })
    assert.equal(calls[0].url, `${BASE}/voices`)
    assert.equal(authOf(calls[0].init), null)
    const form = formOf(calls[0].init)
    assert.equal(form.get('voice_name'), 'me')
    assert.equal((form.get('voice_file') as File).name, 'clip.webm')
  })
  test('a voice the server already has: nothing is sent to make it or to delete it', async () => {
    const { calls, fetchImpl } = recorder()
    await createServerVoice({
      credential: { baseUrl: BASE },
      api: 'named',
      name: 'xtts-me',
      clip: undefined,
      origin: 'settings',
      fetchImpl,
    })
    assert.equal(
      await deleteServerVoice({
        credential: { baseUrl: BASE },
        api: 'named',
        name: 'xtts-me',
        fetchImpl,
      }),
      'kept',
    )
    assert.equal(calls.length, 0)
  })
  test('delete: DELETE of that voice, its name as one path segment; 404 is "already gone"', async () => {
    const { calls, fetchImpl } = recorder((url) =>
      url.endsWith('/gone')
        ? new Response('{}', { status: 404 })
        : Response.json({ success: true }),
    )
    const credential = { baseUrl: BASE, apiKey: KEY }
    assert.equal(
      await deleteServerVoice({ credential, api: 'vllm', name: 'My voice', fetchImpl }),
      'deleted',
    )
    assert.equal(
      await deleteServerVoice({ credential, api: 'chatterbox', name: 'gone', fetchImpl }),
      'deleted',
    )
    assert.deepEqual(
      calls.map((c) => [c.init?.method, c.url, authOf(c.init)]),
      [
        ['DELETE', `${BASE}/audio/voices/My%20voice`, `Bearer ${KEY}`],
        ['DELETE', `${BASE}/voices/gone`, `Bearer ${KEY}`],
      ],
    )
    const failing = recorder(() => new Response('{}', { status: 500 }))
    await assert.rejects(
      deleteServerVoice({ credential, api: 'vllm', name: 'x', fetchImpl: failing.fetchImpl }),
      (e) => e instanceof ProviderError && e.status === 500,
    )
  })
  test('a status is said as one; a server that refuses the clip makes no voice', async () => {
    const { fetchImpl } = recorder(() => new Response('{}', { status: 400 }))
    await assert.rejects(
      createServerVoice({
        credential: { baseUrl: BASE },
        api: 'vllm',
        name: 'me',
        clip: clip(),
        origin: 'settings',
        fetchImpl,
      }),
      (e) => e instanceof ProviderError && e.status === 400,
    )
  })
})

describe('where the clip goes: that server only', () => {
  test("another of the person's servers: every request there, never the first one's key", async () => {
    // Speech on another address is another server (`local:<id>`) with a credential of its own:
    // the first server's key is nowhere in it.
    const credential = { baseUrl: 'http://127.0.0.1:8004' }
    const { calls, fetchImpl } = recorder()
    await createServerVoice({
      credential,
      api: 'chatterbox',
      name: 'me',
      clip: clip(),
      origin: 'settings',
      fetchImpl,
    })
    await deleteServerVoice({ credential, api: 'chatterbox', name: 'me', fetchImpl })
    assert.deepEqual(
      calls.map((c) => c.url),
      ['http://127.0.0.1:8004/v1/voices', 'http://127.0.0.1:8004/v1/voices/me'],
    )
    for (const c of calls) {
      assert.equal(authOf(c.init), null)
      assert.ok(!JSON.stringify([...new Headers(c.init?.headers)]).includes(KEY))
    }
  })
  test("the server's address by the same rules: a LAN http address is refused, nothing sent", async () => {
    const { calls, fetchImpl } = recorder()
    for (const baseUrl of ['http://192.168.1.2:8000', 'ftp://localhost', 'http://u:p@localhost:1'])
      await assert.rejects(
        createServerVoice({
          credential: { baseUrl },
          api: 'vllm',
          name: 'me',
          clip: clip(),
          origin: 'settings',
          fetchImpl,
        }),
        (e) => e instanceof ProviderError && e.code.startsWith('local-url-'),
        baseUrl,
      )
    assert.equal(calls.length, 0)
  })
  test('the clip and the name are checked before anything is sent', async () => {
    const { calls, fetchImpl } = recorder()
    const base = {
      credential: { baseUrl: BASE },
      api: 'vllm' as const,
      origin: 'settings' as const,
      fetchImpl,
    }
    for (const [name, c, problem] of [
      ['../etc', clip(), 'name'],
      ['', clip(), 'name'],
      ['x'.repeat(41), clip(), 'name'],
      ['me', undefined, 'empty'],
      ['me', clip(0), 'empty'],
      ['me', clip(CLIP_LIMITS.maxBytes + 1), 'too-big'],
      ['me', clip(10, 'text/html'), 'not-audio'],
    ] as const)
      await assert.rejects(
        createServerVoice({ ...base, name, clip: c }),
        (e) => e instanceof VoiceInputRefused && e.problem === problem,
        `${name} ${problem}`,
      )
    assert.equal(calls.length, 0)
  })
})

describe('the speech model and the voices', () => {
  const LISTED = {
    data: ['llama3.1:70b', 'tts-1-hd', 'Qwen/Qwen3-TTS-12Hz-1.7B-Base'].map((id) => ({ id })),
  }
  test('found by its id - never a chat model; named in the form: that one only, added when not listed', () => {
    for (const id of [
      'tts-1',
      'tts-1-hd',
      'Qwen/Qwen3-TTS-12Hz-1.7B-Base',
      'openbmb/VoxCPM2',
      'chatterbox',
      'kokoro',
      'FunAudioLLM/CosyVoice2-0.5B',
      'xtts-v2',
    ])
      assert.ok(LOCAL_SPEECH_ID.test(id), id)
    for (const id of [
      'llama3.1:70b',
      'qwen2.5:7b',
      'mistral-small3.2',
      'gemma3:12b',
      'x/z-image-turbo',
    ])
      assert.ok(!LOCAL_SPEECH_ID.test(id), id)
    const models = parseLocalModels(LISTED)
    assert.deepEqual(
      voiceModels('speech', 'local:main', models).map((m) => m.id),
      ['tts-1-hd', 'Qwen/Qwen3-TTS-12Hz-1.7B-Base'],
    )
    for (const m of models.filter((x) => x.speech)) assert.equal(local.isChat(m), false, m.id)
    const named = parseLocalModels(LISTED, { speechModel: 'chatterbox-v2' })
    assert.deepEqual(
      voiceModels('speech', 'local:main', named).map((m) => m.id),
      ['chatterbox-v2'],
    )
  })
  test('it reads aloud only with a listed speech model - then under Auto as any provider', () => {
    const chatOnly = parseLocalModels({ data: [{ id: 'llama3.1:70b' }] })
    const speaks = parseLocalModels(LISTED)
    assert.equal(canSpeak('local:main'), false)
    assert.equal(canSpeak('local:main', [{ provider: 'local:main', models: chatOnly }]), false)
    assert.equal(canSpeak('local:main', [{ provider: 'local:main', models: speaks }]), true)
    const of = (models: typeof speaks) =>
      resolveVoiceProvider({
        kind: 'speech',
        chosen: undefined,
        operator: 'local:main',
        connected: ['local:main', 'openai'],
        listings: [{ provider: 'local:main', models }],
      })
    assert.equal(of(speaks), 'local:main')
    assert.equal(of(chatOnly), 'openai')
  })
  test("the voices: the person's own on one of their servers only; another provider never takes them", () => {
    assert.equal(providerVoice('local:main', 'My voice', ['My voice']), 'My voice')
    assert.equal(providerVoice('local:main', 'nova'), 'nova')
    assert.equal(providerVoice('local:main', 'stranger', ['My voice']), 'alloy')
    assert.equal(providerVoice('openai', 'My voice', ['My voice']), 'alloy')
  })
  test("read aloud: POST {server}/audio/speech with the voice; each server's key only to itself", async () => {
    const seen: { url: string; auth: string | null; body: Record<string, unknown> }[] = []
    const realFetch = globalThis.fetch
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      seen.push({
        url,
        auth: new Headers(init?.headers).get('authorization'),
        body: JSON.parse(String(init?.body)),
      })
      return new Response(new Uint8Array([0xff, 0xf3, 0x44, 0xc4]), {
        headers: { 'content-type': 'audio/mpeg' },
      })
    }) as typeof fetch
    try {
      const { generateSpeech } = await import('ai')
      const same = await local.speech!.build('tts-1-hd', { baseUrl: BASE, apiKey: KEY })
      await generateSpeech({ model: same, text: 'Hello', voice: 'My voice', outputFormat: 'mp3' })
      // Another of the person's servers, without a key: its own address, no key at all.
      const apart = await local.speech!.build('tts-1-hd', { baseUrl: 'http://127.0.0.1:8004' })
      await generateSpeech({ model: apart, text: 'Hello', voice: 'My voice', outputFormat: 'mp3' })
      const open = await local.speech!.build('tts-1', { baseUrl: BASE })
      await generateSpeech({ model: open, text: 'Hi', voice: 'alloy' })
      assert.deepEqual(
        seen.map((s) => [s.url, s.auth, s.body.voice, s.body.model]),
        [
          [`${BASE}/audio/speech`, `Bearer ${KEY}`, 'My voice', 'tts-1-hd'],
          ['http://127.0.0.1:8004/v1/audio/speech', null, 'My voice', 'tts-1-hd'],
          [`${BASE}/audio/speech`, null, 'alloy', 'tts-1'],
        ],
      )
      // Its fetch is the guarded one: nothing outside that server leaves.
      const config = (apart as unknown as { config: { fetch: typeof fetch } }).config
      seen.length = 0
      await assert.rejects(
        config.fetch(`${BASE}/audio/speech`, { method: 'POST' }),
        /local-url-outside/,
      )
      assert.equal(seen.length, 0)
    } finally {
      globalThis.fetch = realFetch
    }
  })
})

describe("the stored list of one's own voices", () => {
  test('checked when read: a bad name, an unknown way, a twin left out; a named voice is never "cloned" nor kept', () => {
    const list = parseOwnVoices([
      { name: 'me', api: 'vllm', cloned: false, kept: true, createdAt: 5 },
      { name: 'me', api: 'chatterbox' },
      { name: '../x', api: 'vllm' },
      { name: 'other', api: 'elevenlabs' },
      { name: 'xtts', api: 'named', cloned: true, kept: true },
      'junk',
    ])
    assert.deepEqual(list, [
      { name: 'me', api: 'vllm', cloned: true, kept: true, createdAt: 5 },
      { name: 'xtts', api: 'named', cloned: false, kept: false, createdAt: 0 },
    ])
    assert.deepEqual(parseOwnVoices('nope'), [])
    const many = Array.from({ length: 30 }, (_, i) => ({ name: `v${i}`, api: 'vllm' }))
    assert.equal(parseOwnVoices(many).length, MAX_OWN_VOICES)
  })
})

/** A speaker that ends as told: `fail` rejects `done`; `play` says 'playing' first. */
const scripted =
  (outcome: { fail?: Error; play?: boolean }, log: string[], who: string): SpeakText =>
  (text, { onState }) => {
    log.push(`${who}:${text}`)
    let reject!: (e: Error) => void
    let resolve!: () => void
    const done = new Promise<void>((ok, ko) => {
      resolve = ok
      reject = ko
    })
    queueMicrotask(() => {
      if (outcome.play) onState('playing')
      if (outcome.fail) reject(outcome.fail)
      else resolve()
    })
    const playback: SpeechPlayback = {
      pause: () => log.push(`${who}:pause`),
      resume: () => log.push(`${who}:resume`),
      stop: () => log.push(`${who}:stop`),
      done,
    }
    return playback
  }

describe("read aloud when the server does not answer: the device's voice", () => {
  test('no answer at all, before anything was heard: the device reads it, and it is said once', async () => {
    const log: string[] = []
    let said = 0
    const speak = withReadFallback(
      scripted({ fail: new VoiceServerUnreached('down') }, log, 'server'),
      scripted({}, log, 'device'),
      () => said++,
    )
    await speak('Hello', { onState: () => {} }).done
    assert.deepEqual(log, ['server:Hello', 'device:Hello'])
    assert.equal(said, 1)
  })
  test('any other failure is said as it is - never another voice', async () => {
    const log: string[] = []
    const speak = withReadFallback(
      scripted({ fail: new Error('the voice is not there (404)') }, log, 'server'),
      scripted({}, log, 'device'),
      () => assert.fail('no fallback'),
    )
    await assert.rejects(speak('Hello', { onState: () => {} }).done, /404/)
    assert.deepEqual(log, ['server:Hello'])
  })
  test('after it was heard, or once stopped: no second reading', async () => {
    const log: string[] = []
    const heard = withReadFallback(
      scripted({ play: true, fail: new VoiceServerUnreached('down') }, log, 'server'),
      scripted({}, log, 'device'),
      () => assert.fail('no fallback'),
    )
    await assert.rejects(heard('Hi', { onState: () => {} }).done, VoiceServerUnreached)
    const stopped = withReadFallback(
      scripted({ fail: new VoiceServerUnreached('down') }, log, 'server'),
      scripted({}, log, 'device'),
      () => assert.fail('no fallback'),
    )
    const playing = stopped('Yo', { onState: () => {} })
    playing.stop()
    await assert.rejects(playing.done, VoiceServerUnreached)
    assert.deepEqual(log, ['server:Hi', 'server:Yo', 'server:stop'])
  })
  test('"did not answer" is the local server\'s no-answer marker only', () => {
    assert.equal(isServerUnreached('local:main', new TypeError('Failed to fetch')), true)
    assert.equal(isServerUnreached('openai', new TypeError('Failed to fetch')), false)
    const status = Object.assign(new Error('x'), {
      name: 'AI_APICallError',
      statusCode: 404,
      url: `${BASE}/audio/speech`,
      responseBody: '{}',
      requestBodyValues: {},
      isRetryable: false,
    })
    assert.equal(isServerUnreached('local:main', status), false)
  })
})
