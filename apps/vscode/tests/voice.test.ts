// Voice in the chat: the native audio module's loader and bridge (`src/native-audio.ts`) with a
// stand-in addon, speech to text (`src/transcribe.ts`) with a provider that answers from here, the
// messages (`protocol.ts`), who hears and who reads (`setup-names.ts`), the self-test
// (`src/audio-self-test.ts`) and the settings. No sound device, no network, no key.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import {
  FRAME_BYTES,
  OPEN_LIMIT_MS,
  POSITION_MS,
  QUEUE_MAX_MS,
  audioProblem,
  carriesNativeAudio,
  createVoiceAudio,
  loadNativeAudio,
  type NativeAudioAddon,
  type NativeAudioEvent,
  type NativeEngineOptions,
  type VoiceAudioState,
} from '../src/native-audio.ts'
import { reportOf, runAudioSelfTest, testSignal, wavOf } from '../src/audio-self-test.ts'
import { hostMessageOf, type ClosedQuestion } from '../src/protocol.ts'
import { voiceBargeInOf, voiceProvidersOf, voiceRecognitionOf } from '../src/setup-names.ts'
import {
  TRANSCRIBE_MAX_BYTES,
  TRANSCRIBE_PER_MINUTE,
  TranscribeError,
  createTranscriber,
  transcriptionModels,
  type TranscribeDeps,
} from '../src/transcribe.ts'

/**
 * A stand-in for the addon: records what it was asked, and lets the test speak into it.
 * `failStart`: `start` throws; `failAtOnce`: it tells a failure of that kind before it returns.
 */
const fakeAddon = (o: { failStart?: string; failAtOnce?: string } = {}) => {
  const log: string[] = []
  const engines: {
    options: NativeEngineOptions
    frame: (f: Uint8Array) => void
    event: (e: NativeAudioEvent) => void
    played: number
    queued: number
    stopped: boolean
  }[] = []
  const addon: NativeAudioAddon = {
    listDevices: () => [],
    AudioEngine: class {
      me = engines.length
      start(
        options: NativeEngineOptions,
        frame: (f: Uint8Array) => void,
        event: (e: NativeAudioEvent) => void,
      ) {
        if (o.failStart) throw new Error(o.failStart)
        engines.push({ options, frame, event, played: 0, queued: 0, stopped: false })
        log.push('start')
        if (o.failAtOnce) event({ type: 'failed', kind: o.failAtOnce, message: 'raw text' })
      }
      play(pcm: Uint8Array, rate: number) {
        engines[this.me]!.queued += (pcm.byteLength / 2 / rate) * 1000
        log.push(`play ${pcm.byteLength}@${rate}`)
      }
      playedMs() {
        return engines[this.me]!.played
      }
      queuedMs() {
        return engines[this.me]!.queued
      }
      silence() {
        engines[this.me]!.queued = 0
        engines[this.me]!.played = 0
        log.push('silence')
      }
      fadeOut(ms: number) {
        engines[this.me]!.queued = 0
        log.push(`fade ${ms}`)
      }
      stop() {
        engines[this.me]!.stopped = true
        log.push('stop')
        return true
      }
    },
  }
  return { addon, log, engines }
}

const sinkOf = () => {
  const frames: Uint8Array[] = []
  const states: VoiceAudioState[] = []
  const positions: [number, number, number][] = []
  return {
    frames,
    states,
    positions,
    sink: {
      frame: (f: Uint8Array) => void frames.push(f),
      state: (s: VoiceAudioState) => void states.push(s),
      position: (c: number, p: number, q: number) => void positions.push([c, p, q]),
    },
  }
}

/** Timers the test fires by hand. */
const timers = () => {
  const runs = new Map<number, () => void>()
  let n = 0
  return {
    setInterval: (run: () => void, ms: number) => {
      assert.equal(ms, POSITION_MS)
      runs.set((n += 1), run)
      return n
    },
    clearInterval: (h: unknown) => void runs.delete(h as number),
    tick: () => runs.forEach((run) => run()),
    live: () => runs.size,
  }
}

const loader = (over: Partial<Parameters<typeof loadNativeAudio>[0]> = {}) => ({
  dir: '/ext/dist/native',
  platform: 'linux',
  arch: 'x64',
  require: (): unknown => fakeAddon().addon,
  ...over,
})

test('the addon is loaded by platform from the extension folder', () => {
  const asked: string[] = []
  const loaded = loadNativeAudio(
    loader({
      platform: 'darwin',
      arch: 'arm64',
      require: (file) => {
        asked.push(file)
        return fakeAddon().addon
      },
    }),
  )
  assert.ok('addon' in loaded)
  assert.deepEqual(asked, ['/ext/dist/native/darwin-arm64/audio.node'])
})

test('guard: a load that fails is a reason in words, never a throw', () => {
  const missing = Object.assign(new Error("Cannot find module '/x/audio.node'"), {
    code: 'MODULE_NOT_FOUND',
  })
  const cases: [Partial<Parameters<typeof loadNativeAudio>[0]>, RegExp][] = [
    [{ platform: 'freebsd' }, /not built for this system \(freebsd-x64\)/],
    [{ arch: 'ia32' }, /not built for this system/],
    [{ remote: true }, /remote machine/],
    [
      {
        require: () => {
          throw missing
        },
      },
      /no audio module for this system \(linux-x64\)/,
    ],
    [
      {
        require: () => {
          throw new Error('libasound.so.2: cannot open shared object file')
        },
      },
      /ALSA/,
    ],
    [
      {
        require: () => {
          throw new Error('/home/me/secret/path: invalid ELF header')
        },
      },
      /could not be loaded/,
    ],
    [{ require: () => ({ nothing: true }) }, /cannot be used/],
  ]
  for (const [over, words] of cases) {
    const loaded = loadNativeAudio(loader(over))
    assert.ok('reason' in loaded, JSON.stringify(over))
    assert.match(loaded.reason, words)
    // The system's own text (a path) is never shown.
    assert.doesNotMatch(loaded.reason, /secret/)
  }
  // A remote window never even tries the file.
  let tried = false
  loadNativeAudio(
    loader({
      remote: true,
      require: () => {
        tried = true
        return {}
      },
    }),
  )
  assert.equal(tried, false)
})

test('the addon is loaded at the first use, once', () => {
  let loads = 0
  const fake = fakeAddon()
  const audio = createVoiceAudio({
    load: () => {
      loads += 1
      return { addon: fake.addon }
    },
  })
  assert.equal(loads, 0)
  // Asking why there is none loads nothing.
  assert.equal(audio.problem(), undefined)
  assert.equal(loads, 0)
  audio.open(sinkOf().sink).close()
  audio.open(sinkOf().sink).close()
  assert.equal(audio.problem(), undefined)
  assert.equal(loads, 1)
})

test('frames in, frames out, start and stop', () => {
  const fake = fakeAddon()
  const t = timers()
  const audio = createVoiceAudio({ load: () => ({ addon: fake.addon }), ...t })
  const s = sinkOf()
  const session = audio.open(s.sink)
  assert.equal(audio.active(), true)
  assert.deepEqual(fake.engines[0]!.options, { echoCancellation: true, noiseSuppression: true })
  fake.engines[0]!.event({ type: 'started', input: 'Mic', output: 'Speakers' })
  assert.deepEqual(s.states, [{ state: 'started', input: 'Mic', output: 'Speakers' }])

  const frame = new Uint8Array(FRAME_BYTES).fill(7)
  fake.engines[0]!.frame(frame)
  assert.equal(s.frames.length, 1)
  assert.equal(s.frames[0]!.byteLength, FRAME_BYTES)

  // A clip in two pieces: the first ends what sounded before, the second only adds.
  assert.equal(session.play(1, new Uint8Array(48_000), 24_000), true)
  assert.equal(session.play(1, new Uint8Array(24_000), 24_000), true)
  assert.deepEqual(fake.log, ['start', 'silence', 'play 48000@24000', 'play 24000@24000'])
  fake.engines[0]!.played = 400
  t.tick()
  assert.deepEqual(s.positions, [[1, 400, 1500]])
  // The next clip starts the count again.
  session.play(2, new Uint8Array(4800), 24_000)
  assert.equal(fake.log.at(-2), 'silence')
  t.tick()
  assert.deepEqual(s.positions.at(-1), [2, 0, 100])

  session.silence(80)
  assert.equal(fake.log.at(-1), 'fade 80')
  session.silence()
  assert.equal(fake.log.at(-1), 'silence')
  // Nothing plays: no position is told.
  const told = s.positions.length
  t.tick()
  assert.equal(s.positions.length, told)

  session.close()
  assert.equal(fake.engines[0]!.stopped, true)
  assert.equal(audio.active(), false)
  assert.equal(t.live(), 0)
  assert.deepEqual(s.states.at(-1), { state: 'stopped' })
  // After the end: nothing reaches the page, nothing is played, a second close says nothing.
  fake.engines[0]!.frame(frame)
  fake.engines[0]!.event({ type: 'device-changed' })
  assert.equal(session.play(3, new Uint8Array(10), 24_000), false)
  session.silence()
  session.close()
  assert.equal(s.frames.length, 1)
  assert.equal(s.states.filter((x) => x.state === 'stopped').length, 1)
  assert.equal(fake.log.filter((l) => l === 'stop').length, 1)
})

test('guard: the microphone is let go on close, on dispose and when another session opens', () => {
  const fake = fakeAddon()
  const audio = createVoiceAudio({ load: () => ({ addon: fake.addon }), ...timers() })
  const first = sinkOf()
  audio.open(first.sink)
  const second = sinkOf()
  audio.open(second.sink)
  assert.equal(fake.engines[0]!.stopped, true)
  assert.deepEqual(first.states.at(-1), { state: 'stopped' })
  assert.equal(fake.engines[1]!.stopped, false)
  audio.dispose()
  assert.equal(fake.engines[1]!.stopped, true)
  assert.equal(audio.active(), false)
})

test('a device change is told; a lost device ends the session in words', () => {
  const fake = fakeAddon()
  const audio = createVoiceAudio({ load: () => ({ addon: fake.addon }), ...timers() })
  const s = sinkOf()
  audio.open(s.sink)
  fake.engines[0]!.event({ type: 'device-changed', input: 'Headset', output: 'Headset' })
  assert.deepEqual(s.states.at(-1), {
    state: 'device-changed',
    input: 'Headset',
    output: 'Headset',
  })
  fake.engines[0]!.event({ type: 'failed', kind: 'no-device', message: 'snd_pcm_open: -19' })
  const last = s.states.at(-1)!
  assert.equal(last.state, 'failed')
  assert.ok(last.state === 'failed' && last.kind === 'no-device')
  assert.ok(last.state === 'failed' && !/snd_pcm/.test(last.error))
  assert.equal(fake.engines[0]!.stopped, true)
  assert.equal(audio.active(), false)
})

test('a start that fails, and a build without the addon, are said in words', () => {
  const denied = createVoiceAudio({
    load: () => ({ addon: fakeAddon({ failStart: 'permission-denied: TCC says no' }).addon }),
  })
  const s = sinkOf()
  const session = denied.open(s.sink)
  assert.equal(s.states.length, 1)
  const state = s.states[0]!
  assert.ok(state.state === 'failed' && state.kind === 'permission-denied')
  assert.ok(state.state === 'failed' && /privacy settings/.test(state.error))
  assert.equal(session.play(1, new Uint8Array(2), 24_000), false)
  assert.equal(denied.active(), false)

  const none = createVoiceAudio({ load: () => ({ reason: 'No module here.' }) })
  const t = sinkOf()
  none.open(t.sink)
  assert.equal(none.problem(), 'No module here.')
  assert.deepEqual(t.states, [{ state: 'failed', kind: 'unavailable', error: 'No module here.' }])

  for (const kind of ['no-device', 'no-host', 'busy', 'unsupported']) {
    assert.equal(audioProblem(new Error(`${kind}: raw text`)).kind, kind)
    assert.doesNotMatch(audioProblem(new Error(`${kind}: raw text`)).message, /raw text/)
  }
  assert.equal(audioProblem(new Error('something odd')).kind, 'failed')
})

test('guard: a system that never answers is given up, and the devices with it', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const fake = fakeAddon()
  const audio = createVoiceAudio({ load: () => ({ addon: fake.addon }), ...timers() })
  const s = sinkOf()
  audio.open(s.sink)
  t.mock.timers.tick(OPEN_LIMIT_MS - 1)
  assert.equal(s.states.length, 0)
  t.mock.timers.tick(1)
  assert.equal(s.states[0]?.state, 'failed')
  assert.equal(fake.engines[0]!.stopped, true)
  assert.equal(audio.active(), false)
  // One that opened in time goes on.
  const late = sinkOf()
  audio.open(late.sink)
  fake.engines[1]!.event({ type: 'started' })
  t.mock.timers.tick(OPEN_LIMIT_MS * 2)
  assert.deepEqual(late.states, [{ state: 'started' }])
})

test('whether this build carries the module is told by the file, which is not loaded', () => {
  const asked: string[] = []
  const place = {
    dir: '/ext/dist/native',
    platform: 'linux',
    arch: 'x64',
    exists: (file: string) => {
      asked.push(file)
      return true
    },
  }
  assert.equal(carriesNativeAudio(place), true)
  assert.deepEqual(asked, ['/ext/dist/native/linux-x64/audio.node'])
  assert.equal(carriesNativeAudio({ ...place, exists: () => false }), false)
  assert.equal(carriesNativeAudio({ ...place, remote: true }), false)
  assert.equal(carriesNativeAudio({ ...place, arch: 'riscv64' }), false)
  assert.equal(asked.length, 1)
})

test('guard: a page cannot queue sound without end', () => {
  const fake = fakeAddon()
  const audio = createVoiceAudio({ load: () => ({ addon: fake.addon }), ...timers() })
  const session = audio.open(sinkOf().sink)
  session.play(1, new Uint8Array(2), 24_000)
  fake.engines[0]!.queued = QUEUE_MAX_MS + 1
  const before = fake.log.length
  session.play(1, new Uint8Array(48_000), 24_000)
  assert.equal(fake.log.length, before)
})

// ---- Speech to text.

const LISTING = ['acme-chat-4', 'acme-4-transcribe', 'acme-4-mini-transcribe', 'whisper-1'].map(
  (id) => ({ id, label: id }),
)

const transcriberOf = (over: Partial<TranscribeDeps> = {}, status = 200) => {
  const asked: { url: string; headers: Headers; redirect?: string; body: unknown }[] = []
  const fetcher: typeof fetch = async (input, init) => {
    asked.push({
      url: String(input),
      headers: new Headers(init?.headers),
      ...(init?.redirect ? { redirect: init.redirect } : {}),
      body: init?.body,
    })
    return status === 200
      ? Response.json({ text: '  hello there  ' })
      : Response.json({ error: { message: 'provider says: sk-secret is bad' } }, { status })
  }
  const lists: string[] = []
  const transcriber = createTranscriber({
    provider: async () => 'openai',
    key: async () => 'sk-test',
    baseUrlOf: () => undefined,
    list: async (provider, _key, baseURL) => {
      lists.push(`${provider} ${baseURL ?? ''}`)
      return LISTING
    },
    fetch: fetcher,
    ...over,
  })
  return { transcriber, asked, lists }
}
const WAV = wavOf(new Uint8Array(3200), 16_000)
const signal = () => new AbortController().signal

test('the transcription model comes from the listing, never a written id', () => {
  assert.deepEqual(
    transcriptionModels(LISTING).map((m) => m.id),
    ['acme-4-mini-transcribe', 'acme-4-transcribe', 'whisper-1'],
  )
  assert.deepEqual(transcriptionModels([{ id: 'acme-chat-4', label: 'x' }]), [])
  const withOthers = transcriptionModels(
    ['acme-4-transcribe-diarize', 'acme-5-transcribe-preview', 'acme-4-transcribe'].map((id) => ({
      id,
      label: id,
    })),
  )
  assert.equal(withOthers[0]!.id, 'acme-4-transcribe')
  assert.equal(withOthers.at(-1)!.id, 'acme-4-transcribe-diarize')
})

test('an utterance goes to the provider with the key, and its words come back', async () => {
  const { transcriber, asked, lists } = transcriberOf()
  const text = await transcriber.transcribe(WAV, { lang: 'en-US', signal: signal() })
  assert.equal(text, 'hello there')
  assert.equal(asked.length, 1)
  assert.equal(asked[0]!.url, 'https://api.openai.com/v1/audio/transcriptions')
  assert.equal(asked[0]!.headers.get('authorization'), 'Bearer sk-test')
  // A redirect would carry the key to another host.
  assert.equal(asked[0]!.redirect, 'error')
  const form = asked[0]!.body as FormData
  assert.equal(form.get('model'), 'acme-4-mini-transcribe')
  assert.equal(form.get('language'), 'en')
  // The listing is kept for a while.
  await transcriber.transcribe(WAV, { signal: signal() })
  assert.deepEqual(lists, ['openai '])
})

test('the key goes to the address the person set for that provider', async () => {
  const { transcriber, asked } = transcriberOf({ baseUrlOf: () => 'https://proxy.example/v1' })
  await transcriber.transcribe(WAV, { signal: signal() })
  assert.equal(asked[0]!.url, 'https://proxy.example/v1/audio/transcriptions')
})

test('guard: nothing is sent without a provider, a key, a model or one address', async () => {
  const cases: [Partial<TranscribeDeps>, RegExp][] = [
    [{ provider: async () => undefined }, /needs an OpenAI or a Google key/],
    [{ key: async () => undefined }, /No OpenAI key is saved/],
    [{ list: async () => [{ id: 'acme-chat-4', label: 'x' }] }, /no speech-to-text model/],
    [
      {
        list: async () => {
          throw new Error('boom sk-secret')
        },
      },
      /Could not list/,
    ],
    [
      {
        baseUrlOf: () => {
          throw new Error('Two base URLs are set for OpenAI.')
        },
      },
      /Two base URLs/,
    ],
  ]
  for (const [over, words] of cases) {
    const { transcriber, asked } = transcriberOf(over)
    await assert.rejects(
      transcriber.transcribe(WAV, { signal: signal() }),
      (err: unknown) => err instanceof TranscribeError && words.test(err.message),
    )
    assert.equal(asked.length, 0)
  }
})

test('guard: a recording is bounded in size and in number', async () => {
  const { transcriber, asked } = transcriberOf()
  for (const audio of [new Uint8Array(0), new Uint8Array(TRANSCRIBE_MAX_BYTES + 1)]) {
    await assert.rejects(transcriber.transcribe(audio, { signal: signal() }), TranscribeError)
  }
  assert.equal(asked.length, 0)
  let now = 1_000_000
  const limited = transcriberOf({ now: () => now })
  for (let i = 0; i < TRANSCRIBE_PER_MINUTE; i++) {
    await limited.transcriber.transcribe(WAV, { signal: signal() })
  }
  await assert.rejects(
    limited.transcriber.transcribe(WAV, { signal: signal() }),
    /more speech than can be sent in a minute/,
  )
  assert.equal(limited.asked.length, TRANSCRIBE_PER_MINUTE)
  now += 61_000
  await limited.transcriber.transcribe(WAV, { signal: signal() })
})

test("a provider's refusal is said in words, never its own text", async () => {
  for (const [status, words] of [
    [401, /refused the key/],
    [429, /over its limit/],
    [500, /\(500\)/],
  ] as const) {
    const { transcriber } = transcriberOf({}, status)
    await assert.rejects(transcriber.transcribe(WAV, { signal: signal() }), (err: unknown) => {
      assert.ok(err instanceof TranscribeError)
      assert.match(err.message, words)
      assert.doesNotMatch(err.message, /sk-secret/)
      return true
    })
  }
})

test('an aborted call sends nothing', async () => {
  const { transcriber, asked } = transcriberOf()
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(transcriber.transcribe(WAV, { signal: controller.signal }))
  assert.equal(asked.length, 0)
})

// ---- Who hears, who reads; the settings.

test('who hears and who reads', () => {
  const both = { openai: true, google: true }
  assert.deepEqual(voiceProvidersOf({ recognition: 'auto', readAloud: 'device', keys: both }), {
    stt: 'openai',
    tts: 'openai',
  })
  assert.deepEqual(
    voiceProvidersOf({ recognition: 'auto', readAloud: 'device', keys: { google: true } }),
    { stt: 'google', tts: 'google' },
  )
  // The Listen button's provider reads when it has a key.
  assert.deepEqual(voiceProvidersOf({ recognition: 'openai', readAloud: 'google', keys: both }), {
    stt: 'openai',
    tts: 'google',
  })
  assert.deepEqual(
    voiceProvidersOf({ recognition: 'openai', readAloud: 'google', keys: { openai: true } }),
    { stt: 'openai', tts: 'openai' },
  )
  // No key for the one that hears, or off: no voice.
  assert.deepEqual(
    voiceProvidersOf({ recognition: 'google', readAloud: 'device', keys: { openai: true } }),
    {},
  )
  assert.deepEqual(voiceProvidersOf({ recognition: 'auto', readAloud: 'device', keys: {} }), {})
  assert.deepEqual(voiceProvidersOf({ recognition: 'off', readAloud: 'openai', keys: both }), {})
})

test("guard: the voice settings are the person's own, and barge-in is off by default", async () => {
  assert.equal(voiceBargeInOf(undefined), 'off')
  assert.equal(voiceBargeInOf('always'), 'off')
  assert.equal(voiceBargeInOf('confirmed'), 'confirmed')
  assert.equal(voiceRecognitionOf('elsewhere'), 'auto')
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as {
    extensionKind?: string[]
    capabilities: { untrustedWorkspaces: { restrictedConfigurations: string[] } }
    contributes: {
      commands: { command: string }[]
      configuration: { properties: Record<string, { scope?: string; default?: unknown }> }[]
    }
  }
  const props = Object.assign(
    {},
    ...pkg.contributes.configuration.map((c) => c.properties),
  ) as Record<string, { scope?: string; default?: unknown }>
  for (const key of ['dudkoAgent.voice.recognition', 'dudkoAgent.voice.bargeIn']) {
    assert.equal(props[key]?.scope, 'application', key)
    assert.ok(pkg.capabilities.untrustedWorkspaces.restrictedConfigurations.includes(key), key)
  }
  assert.equal(props['dudkoAgent.voice.bargeIn']!.default, 'off')
  assert.equal(props['dudkoAgent.voice.recognition']!.default, 'auto')
  assert.ok(pkg.contributes.commands.some((c) => c.command === 'dudkoAgent.audioSelfTest'))
})

// ---- The messages.

// ---- The self-test.

test('the self-test signal: a tone, a pause, a voice-like sound; a WAV is a WAV', () => {
  const signal = testSignal()
  assert.equal(signal.length, 5 * 24_000)
  const peak = (from: number, to: number) =>
    Math.max(...Array.from(signal.subarray(from * 24, to * 24), Math.abs))
  assert.ok(peak(100, 1400) > 8000, 'the tone')
  assert.equal(peak(1510, 1790), 0, 'the pause')
  assert.ok(peak(2000, 5000) > 3000, 'the voice-like sound')
  assert.ok(peak(0, 5000) < 32767, 'not clipped')
  const wav = wavOf(new Uint8Array(8), 16_000)
  assert.equal(wav.byteLength, 52)
  assert.equal(Buffer.from(wav.subarray(0, 4)).toString(), 'RIFF')
  assert.equal(new DataView(wav.buffer).getUint32(24, true), 16_000)
  assert.equal(new DataView(wav.buffer).getUint32(40, true), 8)
})

test('the self-test records three signals, measures, and lets the devices go', async () => {
  const fake = fakeAddon()
  // The microphone hears the played sound at -6 dB; the canceller leaves it at -40 dB.
  const frameOf = (raw: number, processed: number) => {
    const frame = new Uint8Array(FRAME_BYTES * 3)
    const view = new DataView(frame.buffer)
    for (let i = 0; i < FRAME_BYTES / 2; i++) {
      const sign = i % 2 ? 1 : -1
      view.setInt16(i * 2, sign * processed, true)
      view.setInt16(FRAME_BYTES + i * 2, sign * raw, true)
      view.setInt16(FRAME_BYTES * 2 + i * 2, sign * 20_000, true)
    }
    return frame
  }
  const result = await runAudioSelfTest({
    addon: fake.addon,
    sleep: async (ms) => {
      const engine = fake.engines[0]!
      if (ms === 50) return engine.event({ type: 'started', input: 'Mic', output: 'Speakers' })
      for (let i = 0; i < ms / 20; i++) engine.frame(frameOf(16_384, 328))
      // A frame of another size (no tap) is not taken.
      engine.frame(new Uint8Array(FRAME_BYTES))
    },
  })
  assert.deepEqual(
    result.files.map((f) => f.name),
    ['raw.wav', 'reference.wav', 'processed.wav', 'README.txt'],
  )
  assert.ok(Math.abs(result.rawDb - -6) < 0.1, String(result.rawDb))
  assert.ok(Math.abs(result.attenuationDb - 34) < 0.2, String(result.attenuationDb))
  assert.equal(result.input, 'Mic')
  assert.match(result.report, /quieter by: +34\.0 dB/)
  assert.match(result.report, /Microphone: Mic/)
  // (15 + 275) frames of 20 ms, each file.
  assert.equal(result.files[0]!.bytes.byteLength, 44 + 290 * FRAME_BYTES)
  assert.deepEqual(fake.engines[0]!.options, {
    echoCancellation: true,
    noiseSuppression: true,
    tap: true,
  })
  assert.ok(fake.log.includes(`play ${5 * 24_000 * 2}@24000`))
  assert.equal(fake.engines[0]!.stopped, true)
})

test('guard: a self-test that fails still lets the devices go, and says why in words', async () => {
  await assert.rejects(
    runAudioSelfTest({ addon: fakeAddon({ failStart: 'busy: EBUSY hw:0' }).addon }),
    (err: Error) => /held by another program/.test(err.message) && !/EBUSY/.test(err.message),
  )
  const silent = fakeAddon()
  await assert.rejects(
    runAudioSelfTest({
      addon: silent.addon,
      sleep: async () => silent.engines[0]!.event({ type: 'started' }),
    }),
    /gave no sound/,
  )
  assert.equal(silent.engines[0]!.stopped, true)
  const lost = fakeAddon()
  await assert.rejects(
    runAudioSelfTest({
      addon: lost.addon,
      sleep: async () => lost.engines[0]!.event({ type: 'failed', kind: 'no-device' }),
    }),
    /No microphone/,
  )
  assert.equal(lost.engines[0]!.stopped, true)
  assert.match(reportOf({ rawDb: -20, processedDb: -50, attenuationDb: 30 }), /system default/)
})

// ---- The view channel's half.

const channelOf = async (
  over: {
    provider?: 'openai' | 'google'
    addon?: Parameters<typeof fakeAddon>[0]
    noModule?: string
  } = {},
) => {
  const { createViewChannel, TRANSCRIBING_MAX } = await import('../src/view-channel.ts')
  const posted: import('../src/protocol.ts').HostMessage[] = []
  const fake = fakeAddon(over.addon)
  const audio = createVoiceAudio({
    load: () => (over.noModule ? { reason: over.noModule } : { addon: fake.addon }),
    ...timers(),
  })
  const may: { refused?: string } = {}
  const asked: { question: ClosedQuestion; signal: AbortSignal; done: (c?: string) => void }[] = []
  const heard: {
    audio: Uint8Array
    lang?: string
    signal: AbortSignal
    done: (t: string) => void
  }[] = []
  const spoken: { text: string; as?: string }[] = []
  const channel = createViewChannel({
    handler: async () => new Response('{}'),
    post: (m) => void posted.push(m),
    lang: () => 'en',
    session: () => undefined,
    setSession: () => {},
    onCommand: () => {},
    speech: {
      speak: async (text, _signal, as) => {
        spoken.push({ text, ...(as ? { as } : {}) })
        return { audio: new Uint8Array([1, 2]), mediaType: 'audio/mpeg' }
      },
    },
    voice: {
      audio,
      transcriber: {
        transcribe: (bytes, o) =>
          new Promise<string>((resolve) => {
            heard.push({
              audio: bytes,
              signal: o.signal,
              done: resolve,
              ...(o.lang ? { lang: o.lang } : {}),
            })
          }),
      },
      info: async () => ({
        available: true,
        recognition: 'OpenAI',
        speech: 'OpenAI',
        bargeIn: 'off',
      }),
      speechProvider: async () => over.provider,
      refused: () => may.refused,
      decide: (question, signal) =>
        new Promise((done) => void asked.push({ question, signal, done })),
    },
  })
  const settle = () => new Promise((r) => setTimeout(r, 5))
  return { channel, posted, fake, audio, heard, spoken, settle, may, asked, TRANSCRIBING_MAX }
}

test('the view: the microphone opens on voice-open only, frames and positions reach the page', async () => {
  const c = await channelOf()
  c.channel.receive({ type: 'ready' })
  await c.settle()
  assert.ok(c.posted.some((m) => m.type === 'voice' && m.available))
  assert.equal(c.fake.engines.length, 0, 'nothing opens before the page asks')
  // Sound for a session that is not open goes nowhere.
  c.channel.receive({ type: 'voice-play', session: 'v1', clip: 1, rate: 24_000, pcm: 'AAAA' })
  assert.equal(c.fake.engines.length, 0)

  c.channel.receive({ type: 'voice-open', session: 'v1' })
  assert.equal(c.fake.engines.length, 1)
  c.fake.engines[0]!.event({ type: 'started' })
  c.fake.engines[0]!.frame(new Uint8Array(FRAME_BYTES).fill(1))
  const frame = c.posted.find((m) => m.type === 'voice-frame')
  assert.ok(frame && frame.type === 'voice-frame')
  assert.equal(Buffer.from(frame.pcm, 'base64').byteLength, FRAME_BYTES)
  // What the channel posts passes the page's own check.
  for (const m of c.posted) assert.ok(hostMessageOf(m), m.type)

  c.channel.receive({
    type: 'voice-play',
    session: 'v1',
    clip: 1,
    rate: 24_000,
    pcm: Buffer.alloc(480).toString('base64'),
  })
  assert.equal(c.fake.log.at(-1), 'play 480@24000')
  c.channel.receive({ type: 'voice-silence', session: 'v1', fadeMs: 80 })
  assert.equal(c.fake.log.at(-1), 'fade 80')
  c.channel.receive({ type: 'voice-close', session: 'v1' })
  assert.equal(c.fake.engines[0]!.stopped, true)
  assert.deepEqual(c.posted.at(-1), { type: 'voice-state', session: 'v1', state: 'stopped' })
})

test('guard: the microphone is let go when the view goes, and when its page loads again', async () => {
  const gone = await channelOf()
  gone.channel.receive({ type: 'voice-open', session: 'v1' })
  gone.channel.dispose()
  assert.equal(gone.fake.engines[0]!.stopped, true)
  assert.equal(gone.audio.active(), false)

  const again = await channelOf()
  again.channel.receive({ type: 'voice-open', session: 'v1' })
  again.channel.receive({ type: 'ready' })
  assert.equal(again.fake.engines[0]!.stopped, true)
})

test('a start that fails at once is told to the page, whatever the reason', async () => {
  const cases: [Parameters<typeof channelOf>[0], string][] = [
    ...['permission-denied', 'no-device', 'busy'].flatMap(
      (kind): [Parameters<typeof channelOf>[0], string][] => [
        // Told before `start` returns, and thrown by it.
        [{ addon: { failAtOnce: kind } }, kind],
        [{ addon: { failStart: `${kind}: raw text` } }, kind],
      ],
    ),
    [{ noModule: 'No module here.' }, 'unavailable'],
  ]
  for (const [over, kind] of cases) {
    const c = await channelOf(over)
    c.channel.receive({ type: 'voice-open', session: 'v1' })
    await c.settle()
    const states = c.posted.filter((m) => m.type === 'voice-state')
    assert.equal(states.length, 1, kind)
    const [state] = states
    assert.ok(state?.type === 'voice-state' && state.state === 'failed')
    assert.equal(state.session, 'v1')
    assert.equal(state.kind, kind)
    assert.ok(state.error && !/raw text/.test(state.error))
    assert.equal(c.audio.active(), false)
    // And the next try is a new one.
    c.channel.receive({ type: 'voice-open', session: 'v2' })
    assert.equal(c.posted.filter((m) => m.type === 'voice-state').length, 2)
    c.channel.dispose()
  }
})

test('guard: the host refuses the microphone itself, and takes it back', async () => {
  const c = await channelOf()
  c.may.refused = 'Voice is switched off in the settings.'
  c.channel.receive({ type: 'voice-open', session: 'v1' })
  assert.equal(c.fake.engines.length, 0)
  assert.deepEqual(c.posted.at(-1), {
    type: 'voice-state',
    session: 'v1',
    state: 'failed',
    kind: 'unavailable',
    error: 'Voice is switched off in the settings.',
  })
  delete c.may.refused
  c.channel.receive({ type: 'voice-open', session: 'v2' })
  c.channel.refreshSetup()
  assert.equal(c.fake.engines[0]!.stopped, false)
  // Switched off while it runs.
  c.may.refused = 'Voice is switched off in the settings.'
  c.channel.refreshSetup()
  assert.equal(c.fake.engines[0]!.stopped, true)
})

test('guard: the microphone is let go when the view is hidden or its page stops answering', async (t) => {
  const { VOICE_SILENT_GRACE_MS, VOICE_SILENT_PAGE_MS, bindView } =
    await import('../src/view-channel.ts')
  const c = await channelOf()
  let hide = () => {}
  let gone = () => {}
  let say = (_: unknown) => {}
  let left = 0
  let ended = 0
  const sub = { dispose: () => void (left += 1) }
  const view = {
    visible: true,
    onDidChangeVisibility: (run: () => void) => ((hide = run), sub),
    onDidDispose: (run: () => void) => void (gone = run),
    webview: { onDidReceiveMessage: (run: (raw: unknown) => void) => ((say = run), sub) },
  }
  bindView(view, c.channel, () => void (ended += 1))
  say({ type: 'voice-open', session: 'v1' })
  hide()
  assert.equal(c.fake.engines[0]!.stopped, false, 'shown')
  view.visible = false
  hide()
  assert.equal(c.fake.engines[0]!.stopped, true, 'hidden')
  view.visible = true

  t.mock.timers.enable({ apis: ['setTimeout'] })
  say({ type: 'voice-open', session: 'v2' })
  c.fake.engines[1]!.event({ type: 'started' })
  for (let i = 0; i < 20; i++) {
    t.mock.timers.tick(VOICE_SILENT_PAGE_MS - 100)
    say({ type: 'voice-alive', session: 'v2' })
  }
  assert.equal(c.fake.engines[1]!.stopped, false, 'alive')
  // The extension host stood still: the time is up, and the page's word is read only after that.
  t.mock.timers.tick(VOICE_SILENT_PAGE_MS)
  say({ type: 'voice-alive', session: 'v2' })
  t.mock.timers.tick(VOICE_SILENT_GRACE_MS)
  assert.equal(c.fake.engines[1]!.stopped, false, 'a word that waited')
  // Another session's word keeps nothing open.
  t.mock.timers.tick(VOICE_SILENT_PAGE_MS - VOICE_SILENT_GRACE_MS - 100)
  say({ type: 'voice-alive', session: 'v1' })
  t.mock.timers.tick(100)
  t.mock.timers.tick(VOICE_SILENT_GRACE_MS)
  assert.equal(c.fake.engines[1]!.stopped, true, 'silent')
  // A page that never says a word after it asked.
  say({ type: 'voice-open', session: 'v2b' })
  t.mock.timers.tick(VOICE_SILENT_PAGE_MS)
  t.mock.timers.tick(VOICE_SILENT_GRACE_MS)
  assert.equal(c.fake.engines[2]!.stopped, true, 'never a word')
  t.mock.timers.reset()

  say({ type: 'voice-open', session: 'v3' })
  gone()
  assert.equal(c.fake.engines[3]!.stopped, true, 'gone')
  assert.equal(left, 2)
  assert.equal(ended, 1)
})

test('guard: what is about another session is not taken', async () => {
  const c = await channelOf()
  c.channel.receive({ type: 'voice-open', session: 'v1' })
  c.channel.receive({ type: 'voice-open', session: 'v2' })
  assert.equal(c.fake.engines[0]!.stopped, true)
  assert.deepEqual(c.posted.at(-1), { type: 'voice-state', session: 'v1', state: 'stopped' })
  const before = c.fake.log.length
  c.channel.receive({ type: 'voice-play', session: 'v1', clip: 1, rate: 24_000, pcm: 'AAAA' })
  c.channel.receive({ type: 'voice-silence', session: 'v1' })
  c.channel.receive({ type: 'voice-close', session: 'v1' })
  assert.equal(c.fake.log.length, before)
  assert.equal(c.fake.engines[1]!.stopped, false)
  c.fake.engines[1]!.event({ type: 'started' })
  assert.deepEqual(c.posted.at(-1), { type: 'voice-state', session: 'v2', state: 'started' })
  c.channel.dispose()
})

test('guard: a closed question is answered only while the microphone is open, and bounded', async () => {
  const { DECIDING_MAX, DECIDING_PER_MINUTE } = await import('../src/view-channel.ts')
  const c = await channelOf()
  const ask = (id: string) =>
    c.channel.receive({
      type: 'voice-decide',
      id,
      question: 'Said to the assistant?',
      options: [{ id: 'addressed' }, { id: 'not' }],
      context: '"hello"',
    })
  ask('d0')
  assert.equal(c.asked.length, 0)
  assert.deepEqual(c.posted.at(-1), { type: 'voice-decided', id: 'd0' })

  c.channel.receive({ type: 'voice-open', session: 'v1' })
  ask('d1')
  c.asked[0]!.done('addressed')
  await c.settle()
  assert.deepEqual(c.posted.at(-1), { type: 'voice-decided', id: 'd1', choice: 'addressed' })
  // An answer that is no option is none.
  ask('d2')
  c.asked[1]!.done('run')
  await c.settle()
  assert.deepEqual(c.posted.at(-1), { type: 'voice-decided', id: 'd2' })
  // Given up: nothing is told.
  ask('d3')
  c.channel.receive({ type: 'voice-decide-cancel', id: 'd3' })
  assert.equal(c.asked[2]!.signal.aborted, true)
  const told = c.posted.length
  c.asked[2]!.done('not')
  await c.settle()
  assert.equal(c.posted.length, told)

  for (let i = 0; i < DECIDING_MAX + 1; i++) ask(`m${i}`)
  assert.equal(c.asked.length, 3 + DECIDING_MAX)
  for (let i = 0; i < DECIDING_PER_MINUTE + 5; i++) {
    c.asked.at(-1)!.done()
    await c.settle()
    ask(`n${i}`)
  }
  assert.equal(c.asked.length, DECIDING_PER_MINUTE)
  c.channel.dispose()
  assert.equal(c.asked[3]!.signal.aborted, true)
})

test('the view: an utterance is written down by the host, bounded and cancellable', async () => {
  const c = await channelOf()
  const audio = Buffer.from('RIFFdata').toString('base64')
  c.channel.receive({ type: 'transcribe', id: 'h1', audio, lang: 'de' })
  assert.equal(c.heard.length, 1)
  assert.equal(Buffer.from(c.heard[0]!.audio).toString(), 'RIFFdata')
  assert.equal(c.heard[0]!.lang, 'de')
  c.heard[0]!.done('guten Tag')
  await c.settle()
  assert.deepEqual(c.posted.at(-1), { type: 'transcript', id: 'h1', text: 'guten Tag' })

  for (let i = 0; i < c.TRANSCRIBING_MAX; i++) {
    c.channel.receive({ type: 'transcribe', id: `b${i}`, audio })
  }
  c.channel.receive({ type: 'transcribe', id: 'over', audio })
  assert.equal(c.heard.length, 1 + c.TRANSCRIBING_MAX)
  const refused = c.posted.at(-1)!
  assert.ok(refused.type === 'transcript' && refused.id === 'over' && refused.error)

  c.channel.receive({ type: 'transcribe-cancel', id: 'b0' })
  assert.equal(c.heard[1]!.signal.aborted, true)
  const before = c.posted.length
  c.heard[1]!.done('late')
  await c.settle()
  assert.equal(c.posted.length, before, 'a cancelled utterance posts nothing')
  c.channel.dispose()
  assert.equal(c.heard[2]!.signal.aborted, true)
})

test('guard: in voice mode the HOST names who reads, never the page', async () => {
  const c = await channelOf({ provider: 'google' })
  c.channel.receive({ type: 'speak', id: 's1', text: 'hello', voice: true })
  c.channel.receive({ type: 'speak', id: 's2', text: 'plain' })
  await c.settle()
  assert.deepEqual(
    c.spoken.sort((a, b) => a.text.localeCompare(b.text)),
    [{ text: 'hello', as: 'google' }, { text: 'plain' }],
  )
  const none = await channelOf()
  none.channel.receive({ type: 'speak', id: 's1', text: 'hello', voice: true })
  await none.settle()
  assert.equal(none.spoken.length, 0)
  const answer = none.posted.find((m) => m.type === 'speech')
  assert.ok(answer && answer.type === 'speech' && answer.error && !answer.audio)
})
