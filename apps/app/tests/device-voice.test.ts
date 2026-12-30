import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, describe, test } from 'node:test'
import {
  DeviceModelError,
  resetDeviceModelsForTests,
  runningJobsForTests,
  speakOnDevice,
} from '../src/device-models/client.ts'
import {
  CLIP_SECONDS,
  DEVICE_MODELS,
  DEVICE_CLONE_MODELS,
  DEVICE_SPEECH_MODEL,
  deviceCloneModelOf,
  SPEAK_MAX_CHARS,
  SPEECH_RATE,
  cloneSpeaks,
  deviceFit,
  modelBytes,
  speakBoundMs,
  type DeviceAbility,
} from '../src/device-models/models.ts'
import { MAX_SPEECH_SAMPLES, readRequest, readResponse } from '../src/device-models/protocol.ts'
import { byCloneLanguage, piecesOf, synthesizeOnDeviceWith, wavOf } from '../src/agent/voice.ts'
import { MAX_DEVICE_VOICES, parseDeviceVoices, parseSettings } from '../src/state/settings.ts'
import { deviceClip } from '../src/voice-clone/device-voices.ts'

/**
 * A voice of your own ON THIS DEVICE (Chatterbox on the graphics chip, read aloud). Each guard
 * has a mutation check (the pull request lists them).
 */

const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
const desktop: DeviceAbility = {
  webAssembly: true,
  simd: true,
  worker: true,
  caches: true,
  ios: false,
  webgpu: true,
}

describe('the catalogue entry', () => {
  test('Chatterbox: a pinned commit, MIT, its four parts with their weights beside them, 1.4 GB, the graphics chip only', () => {
    const m = DEVICE_MODELS[DEVICE_SPEECH_MODEL]
    assert.equal(m.kind, 'speech')
    assert.equal(m.repo, 'onnx-community/chatterbox-ONNX')
    assert.equal(m.revision, '3cab09af388d3f02bba43443fce88c1f4525ac43')
    assert.equal(m.license, 'MIT')
    assert.equal(m.device, 'webgpu')
    assert.equal(modelBytes(DEVICE_SPEECH_MODEL), 1_548_314_008)
    for (const part of [
      'embed_tokens',
      'speech_encoder',
      'language_model_q4',
      'conditional_decoder',
    ]) {
      assert.ok(
        m.files.some((f) => f.path === `onnx/${part}.onnx`),
        part,
      )
      assert.ok(
        m.files.some((f) => f.path === `onnx/${part}.onnx_data`),
        part,
      )
    }
    // No phonemizer of any kind is downloaded or run (eSpeak NG is GPL-3.0): the text tokenizer is
    // its own character BPE.
    assert.ok(!m.files.some((f) => /espeak|phonem/i.test(f.path)))
    assert.equal(deviceFit(DEVICE_SPEECH_MODEL, { ...desktop, webgpu: false }), 'no-webgpu')
    assert.equal(deviceFit(DEVICE_SPEECH_MODEL, { ...desktop, ios: true }), 'too-big')
  })
  test('it speaks English only; anything else is the device’s voice', () => {
    assert.equal(cloneSpeaks('en'), true)
    assert.equal(cloneSpeaks('en-GB'), true)
    assert.equal(cloneSpeaks('ru'), false)
    assert.equal(cloneSpeaks('de'), false)
  })
  test('a bound, not a measurement: three minutes and five seconds a character', () => {
    assert.equal(speakBoundMs(0), 180_000)
    assert.equal(speakBoundMs(100), 680_000)
  })
})

describe('the worker’s messages for speech', () => {
  const clip = new Float32Array(SPEECH_RATE)
  test('a request: a piece within the bound, a clip within ten seconds, the voice named', () => {
    const ok = { rid: 1, op: 'speak', model: 'chatterbox', text: 'Hello', clip, voice: 'Me' }
    assert.equal(readRequest(ok)?.op, 'speak')
    assert.equal(readRequest({ ...ok, text: ' ' }), undefined)
    assert.equal(readRequest({ ...ok, text: 'x'.repeat(SPEAK_MAX_CHARS + 1) }), undefined)
    assert.equal(readRequest({ ...ok, clip: new Float32Array(0) }), undefined)
    assert.equal(
      readRequest({ ...ok, clip: new Float32Array(SPEECH_RATE * CLIP_SECONDS + 1) }),
      undefined,
    )
    assert.equal(readRequest({ ...ok, clip: Array.from(clip) }), undefined)
    assert.equal(readRequest({ ...ok, voice: '' }), undefined)
  })
  test('an answer: the speech only as samples, within two minutes', () => {
    const audio = new Float32Array(10)
    assert.deepEqual(readResponse({ rid: 2, op: 'ok', audio }), { rid: 2, op: 'ok', audio })
    assert.deepEqual(readResponse({ rid: 2, op: 'ok', audio: [0, 1] }), { rid: 2, op: 'ok' })
    assert.deepEqual(
      readResponse({ rid: 2, op: 'ok', audio: new Float32Array(MAX_SPEECH_SAMPLES + 1) }),
      { rid: 2, op: 'ok' },
    )
  })
  test('the worker reads the clip once per voice, only for a kept model of speech, on its own device', () => {
    const worker = src('device-models/worker-main.ts')
    const speaker = worker.slice(
      worker.indexOf('const speakerOf'),
      worker.indexOf('/** Speech tokens'),
    )
    assert.match(
      speaker,
      /if \(m\.kind !== 'speech' \|\| m\.tts \|\| m\.clone\) throw new Missing\(\)/,
    )
    assert.match(
      speaker,
      /if \(!\(await modelKept\(m, await openCache\(\)\)\)\) throw new Missing\(\)/,
    )
    assert.match(speaker, /const tf = await loadRuntime\(m\.device\)/)
    assert.match(speaker, /device: sessionDevices\(m\)/)
    assert.match(worker, /if \(speaker\.voice\?\.key !== req\.voice\)/)
    assert.match(worker, /max_new_tokens: MAX_SPEECH_TOKENS/)
  })
})

describe('the page’s side: Stop, the bound', () => {
  class FakeWorker {
    static made: FakeWorker[] = []
    posted: Record<string, unknown>[] = []
    terminated = false
    onmessage: ((e: { data: unknown }) => void) | null = null
    onerror: (() => void) | null = null
    device: string
    constructor(device: string) {
      this.device = device
      FakeWorker.made.push(this)
    }
    postMessage(m: Record<string, unknown>) {
      this.posted.push(m)
    }
    terminate() {
      this.terminated = true
    }
    reply(data: Record<string, unknown>) {
      this.onmessage?.({ data })
    }
  }
  const use = () => {
    FakeWorker.made = []
    resetDeviceModelsForTests({
      makeWorker: (device) => new FakeWorker(device) as unknown as Worker,
      ability: () => desktop,
    })
  }
  const tick = () => new Promise((r) => setImmediate(r))
  const voice = () => ({ name: 'Me', clip: new Float32Array(100) })
  afterEach(() => resetDeviceModelsForTests())

  test('the GPU worker reads it; the samples come back', async () => {
    use()
    const running = speakOnDevice('chatterbox', 'Hello', voice(), undefined, 60_000)
    await tick()
    const w = FakeWorker.made[0]
    assert.equal(w.device, 'webgpu')
    assert.equal(w.posted[0].op, 'speak')
    assert.equal(w.posted[0].voice, 'Me')
    const audio = new Float32Array([0.1, 0.2])
    w.reply({ rid: w.posted[0].rid, op: 'ok', audio })
    assert.deepEqual(await running, audio)
  })
  test('Stop TERMINATES its worker at once', async () => {
    use()
    const ctl = new AbortController()
    const running = speakOnDevice('chatterbox', 'Hello', voice(), ctl.signal, 60_000)
    await tick()
    ctl.abort()
    await assert.rejects(running, (e: unknown) => (e as Error).name === 'AbortError')
    assert.equal(FakeWorker.made[0].terminated, true)
    assert.deepEqual(runningJobsForTests(), [])
  })
  test('over its bound: stopped, its worker terminated, `timeout`', async () => {
    use()
    const running = speakOnDevice('chatterbox', 'Hello', voice(), undefined, 20)
    await Promise.all([
      assert.rejects(
        running,
        (e: unknown) => e instanceof DeviceModelError && e.kind === 'timeout',
      ),
      new Promise((r) => setTimeout(r, 60)),
    ])
    assert.equal(FakeWorker.made[0].terminated, true)
  })
  test('an answer with no speech is a failure, never silence', async () => {
    use()
    const running = speakOnDevice('chatterbox', 'Hello', voice(), undefined, 60_000)
    await tick()
    const w = FakeWorker.made[0]
    w.reply({ rid: w.posted[0].rid, op: 'ok' })
    await assert.rejects(
      running,
      (e: unknown) => e instanceof DeviceModelError && e.kind === 'failed',
    )
  })
})

describe('read aloud in the person’s voice', () => {
  const t = ((key: string, p?: Record<string, unknown>) =>
    p?.reason ? `${key}(${String(p.reason)})` : key) as never
  test('the clip kept on this device, in pieces the model takes, as one WAV - nothing else asked', async () => {
    const asked: string[] = []
    const synth = synthesizeOnDeviceWith('Me', {
      t,
      clip: async (name) => (name === 'Me' ? new Float32Array(10) : undefined),
      speak: async (text, v) => {
        asked.push(`${v.name}:${text.length}`)
        return new Float32Array(4)
      },
    })
    const long = `${'A sentence here. '.repeat(60)}`.trim()
    const blob = await synth(long, { signal: new AbortController().signal, lang: 'en' } as never)
    assert.equal(blob.type, 'audio/wav')
    assert.ok(asked.length > 1)
    for (const a of asked) assert.ok(Number(a.split(':')[1]) <= SPEAK_MAX_CHARS, a)
    assert.equal(blob.size, 44 + asked.length * 4 * 2)
  })
  test('no clip on this device: a failure in words, nothing read', async () => {
    let spoke = false
    const synth = synthesizeOnDeviceWith('Gone', {
      t,
      clip: async () => undefined,
      speak: async () => {
        spoke = true
        return new Float32Array(1)
      },
    })
    await assert.rejects(
      synth('Hi', { signal: new AbortController().signal } as never),
      /voice\.readFailed\(od\.cloneFailed\)/,
    )
    assert.equal(spoke, false)
  })
  test('English in the cloned voice; any other language in the device’s, said once', () => {
    const used: string[] = []
    let said = 0
    const speaker = (who: string) => () => {
      used.push(who)
      return { pause() {}, resume() {}, stop() {}, done: Promise.resolve() }
    }
    const read = byCloneLanguage(speaker('clone'), speaker('device'), 'en', () => said++)
    read('Hello there.', { onState() {} })
    read('Привет, как дела?', { onState() {} })
    assert.deepEqual(used, ['clone', 'device'])
    assert.equal(said, 1)
    const german = byCloneLanguage(speaker('clone'), speaker('device'), 'de', () => said++)
    german('Guten Tag.', { onState() {} })
    assert.deepEqual(used, ['clone', 'device', 'device'])
  })
  test('pieces end at a sentence where they can; a WAV of 16-bit samples', () => {
    const pieces = piecesOf('One. Two three. Four five six.', 12)
    for (const p of pieces) assert.ok(p.length <= 12, p)
    assert.equal(pieces.join(' '), 'One. Two three. Four five six.')
    const wav = wavOf([new Float32Array([0, 1, -1, 2])], 24_000)
    assert.equal(wav.size, 44 + 8)
  })
  test('the clip: the kept one under `device:<name>` (apart from the server voices’), 24 kHz, ten seconds at most', async () => {
    const keys: string[] = []
    const clip = await deviceClip(
      'Me',
      async (_bytes, rate) => ({ samples: new Float32Array(rate * 30), sampleRate: rate }),
      async (key) => {
        keys.push(key)
        return new Blob([new Uint8Array(4)], { type: 'audio/webm' })
      },
    )
    assert.deepEqual(keys, ['device:Me'])
    assert.equal(clip?.length, SPEECH_RATE * CLIP_SECONDS)
    assert.equal(await deviceClip('Me', undefined, async () => undefined), undefined)
  })
})

describe('the choice', () => {
  test('settings: the voices made here (names only, checked, at most five) and which reads', () => {
    const s = parseSettings(
      JSON.stringify({
        readAloudEngine: 'clone',
        cloneVoice: 'Me',
        deviceVoices: [{ name: 'Me', createdAt: 1 }, { name: '../x' }, { name: 'Me' }],
      }),
    )
    assert.equal(s.readAloudEngine, 'clone')
    assert.equal(s.cloneVoice, 'Me')
    assert.deepEqual(s.deviceVoices, [{ name: 'Me', createdAt: 1 }])
    assert.equal(parseSettings('{"readAloudEngine":"cloud"}').readAloudEngine, 'device')
    assert.equal(
      parseDeviceVoices(Array.from({ length: 9 }, (_, i) => ({ name: `v${i}` }))).length,
      MAX_DEVICE_VOICES,
    )
  })
  test('the cloned voice reads only while its model is here and the voice is listed - else the device’s voice, never a provider', () => {
    const voice = src('state/use-voice.ts')
    assert.match(
      voice,
      /readEngine === 'clone' && cloneReady && cloneVoice\s+\? \{ engine: 'clone', model: cloneModel, voice: cloneVoice, deviceVoice \}\s+: readEngine === 'model' && readModel && readModelVoice\s+\? \{ engine: 'model', model: readModel, voice: readModelVoice, deviceVoice \}\s+: \{ engine: 'device', voice: deviceVoice \}/,
    )
    assert.match(
      voice,
      /const cloneModel = deviceCloneModelOf\(settings\.cloneModel\)\s+const cloneReady = useDeviceModel\(cloneModel\)\.state === 'ready'/,
    )
  })
  test('the clip is the person’s own, recorded or chosen in Settings under the one instruction, kept here and never sent', () => {
    const ui = src('ui/settings/DeviceVoices.tsx')
    assert.match(ui, /\{t\('own\.consent'\)\}/)
    assert.match(ui, /const kept = await keepDeviceClip\(trimmed, clip\)/)
    assert.doesNotMatch(ui, /fetch\(|createServerVoice|getCredential/)
    assert.match(ui, /if \(webgpu !== true\) return null/)
  })
})

describe('Chatterbox-Turbo: a second model of your voice on this device', () => {
  const turbo = DEVICE_MODELS['chatterbox-turbo']
  test('Resemble’s own ONNX, pinned, every part at 4 bits on the graphics chip, MIT, English', () => {
    assert.equal(turbo.repo, 'ResembleAI/chatterbox-turbo-ONNX')
    assert.match(turbo.revision, /^[0-9a-f]{40}$/)
    assert.equal(turbo.license, 'MIT')
    assert.equal(turbo.kind, 'speech')
    assert.equal(turbo.tts, undefined)
    assert.equal(turbo.device, 'webgpu')
    assert.deepEqual(turbo.languages, ['en'])
    assert.deepEqual(turbo.dtype, {
      embed_tokens: 'q4',
      speech_encoder: 'q4',
      language_model: 'q4',
      conditional_decoder: 'q4',
    })
    for (const f of turbo.files.filter((f) => f.path.startsWith('onnx/')))
      assert.match(f.path, /_q4\.onnx(_data)?$/, f.path)
    for (const f of turbo.files) assert.match(f.sha256, /^[0-9a-f]{64}$/, f.path)
    assert.equal(modelBytes(turbo), 724_921_295)
  })
  test('each a separate choice, Chatterbox the default; the setting keeps only one of them', () => {
    assert.deepEqual(DEVICE_CLONE_MODELS, ['chatterbox', 'chatterbox-turbo', 'chatterbox-mtl'])
    assert.equal(deviceCloneModelOf(undefined), 'chatterbox')
    assert.equal(deviceCloneModelOf('chatterbox-turbo'), 'chatterbox-turbo')
    assert.equal(deviceCloneModelOf('supertonic-3'), 'chatterbox')
    assert.equal(
      parseSettings(JSON.stringify({ cloneModel: 'chatterbox-turbo' })).cloneModel,
      'chatterbox-turbo',
    )
    for (const bad of ['kokoro-82m-en', 'turbo', 3])
      assert.equal(parseSettings(JSON.stringify({ cloneModel: bad })).cloneModel, undefined)
  })
  test('the chosen model reads (the chat speaks with it) and Settings shows and downloads it', () => {
    assert.match(src('ui/ChatScreen.tsx'), /deviceSpeakerOf\(reading, \{/)
    assert.match(src('agent/speaker.ts'), /speakOnDevice\(\s*reading\.model,/)
    const ui = src('ui/settings/DeviceVoices.tsx')
    assert.match(ui, /const ready = useDeviceModel\(model\)\.state === 'ready'/)
    assert.match(ui, /<DeviceModel key=\{model\} id=\{model\} \/>/)
    assert.match(ui, /onChange=\{\(e\) => voice\.onCloneModel\(/)
    assert.match(
      src('state/use-voice.ts'),
      /onCloneModel: \(id\) => set\(\{ cloneModel: deviceCloneModelOf\(id\) \}\)/,
    )
  })
  test('the worker runs it as Chatterbox: a model without preset voices, through ChatterboxModel', () => {
    const worker = src('device-models/worker-main.ts')
    assert.match(
      worker,
      /if \(m\.kind !== 'speech' \|\| m\.tts \|\| m\.clone\) throw new Missing\(\)/,
    )
    assert.match(worker, /tf\.ChatterboxModel\.from_pretrained\(m\.repo,/)
  })
})
