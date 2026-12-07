import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import {
  DEVICE_MODELS,
  DEVICE_TTS_MODELS,
  KOKORO_G2P_BYTES,
  RUNTIME_BYTES,
  runtimeBytesOf,
  ttsSpeaks,
} from '../src/device-models/models.ts'
import {
  KOKORO_RATE,
  KOKORO_STYLE,
  kokoroAccent,
  kokoroStyle,
  loadSayer,
  type Runtime,
} from '../src/device-models/tts.ts'
import {
  g2pModelAmong,
  installList,
  planFileTypeOk,
  runtimeFilesOf,
  type ShellPlan,
} from '../src/pwa/sw-core.ts'

/**
 * Kokoro-82M, English, on this device: its phonemes from misaki-js (Apache-2.0, no eSpeak) - and
 * THE GUARD that no eSpeak NG (GPL) ever comes in: not the npm `phonemizer` (eSpeak NG compiled to
 * WebAssembly - GPL-3.0, whatever npm says), not `kokoro-js` or `kitten-tts-webgpu` (which depend on
 * it), nothing named espeak - in the lockfile, the app's dependencies, its sources or its build.
 * The adapter ran on the real runtime in Node on 2026-12-06 (pinned weights, misaki-js 0.2.0):
 * af_heart and bm_george read "Hello there. This answer is read aloud on this device, in 2026.",
 * and Moonshine base transcribed both back word for word.
 */

const root = new URL('..', import.meta.url).pathname
const lockfile = () => readFileSync(join(root, '../../pnpm-lock.yaml'), 'utf8')

/** Package names that are, or carry, eSpeak NG (GPL): never in this app. */
const GPL_SPEECH =
  /^(phonemizer|espeak[\w.-]*|@[\w.-]+\/espeak[\w.-]*|kokoro-js|kitten-tts-webgpu|espeakng[\w.-]*|[\w.-]*espeak-ng[\w.-]*)$/i

/** What of eSpeak NG would show in a build: its names, its data, its library. */
const GPL_SPEECH_IN_CODE = /espeak[-_]?ng|libespeak|espeak-ng-data|\bphonemizer\b/i

/** Every package name the lockfile resolves (its `packages:` keys). */
const lockedPackages = (text: string): string[] =>
  [...text.matchAll(/^ {2}'?((?:@[^/\s'@]+\/)?[^@\s'/]+)@[^:\s]+'?:/gm)].map((m) => m[1]!)

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })

describe('no eSpeak NG (GPL), ever', () => {
  test('the lockfile resolves none of its packages (and does resolve misaki-js)', () => {
    const names = lockedPackages(lockfile())
    assert.ok(names.length > 500, `${names.length} packages read`)
    assert.ok(names.includes('misaki-js'))
    assert.deepEqual(
      names.filter((n) => GPL_SPEECH.test(n)),
      [],
    )
    // Nor any mention of one, as a dependency of something else.
    assert.doesNotMatch(lockfile(), /^\s+(phonemizer|kokoro-js|kitten-tts-webgpu|espeak[\w-]*):/im)
  })
  test('the app depends on misaki-js exactly, and on nothing of eSpeak', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
    const deps = { ...pkg.dependencies, ...pkg.devDependencies }
    assert.equal(deps['misaki-js'], '0.2.0')
    assert.deepEqual(
      Object.keys(deps).filter((n) => GPL_SPEECH.test(n)),
      [],
    )
  })
  test('no source imports one', () => {
    for (const file of walk(join(root, 'src')).filter((f) => /\.(ts|tsx)$/.test(f))) {
      const text = readFileSync(file, 'utf8')
      for (const m of text.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g))
        assert.ok(!GPL_SPEECH.test(m[1]!.split('/')[0]!), `${file}: ${m[1]}`)
    }
  })
  test('the build carries none of it (read when built: the test target runs after the build)', (t) => {
    const dist = join(root, 'dist')
    if (!existsSync(dist)) return t.skip('no build here')
    const hits = walk(dist)
      .filter((f) => /\.(js|json|html|wasm|bin)$/.test(f))
      .filter((f) => GPL_SPEECH_IN_CODE.test(readFileSync(f, 'latin1')))
    assert.deepEqual(hits, [])
  })
  test('the patterns find what they are for, and not the words around them', () => {
    for (const n of [
      'phonemizer',
      'espeak-ng',
      'espeak',
      '@x/espeak-ng-wasm',
      'kokoro-js',
      'kitten-tts-webgpu',
    ])
      assert.ok(GPL_SPEECH.test(n), n)
    for (const n of ['misaki-js', 'phonemizer-free', 'bespeak', 'kokoro'])
      assert.ok(!GPL_SPEECH.test(n), n)
    for (const s of ['espeak-ng', 'ESPEAK_NG', 'libespeak-ng.so', 'require("phonemizer")'])
      assert.ok(GPL_SPEECH_IN_CODE.test(s), s)
    // misaki's lexicon has "bespeak"; the app has `googleSpeaks` / `cloneSpeaks`.
    for (const s of ['"bespeak": "bəspˈik"', 'googleSpeaks', 'cloneSpeaks'])
      assert.ok(!GPL_SPEECH_IN_CODE.test(s), s)
  })
})

describe('Kokoro-82M (English)', () => {
  const M = DEVICE_MODELS['kokoro-82m-en']
  test('the catalogue: Apache-2.0, English voices only (American a*, British b*), 8-bit on WebAssembly', () => {
    assert.deepEqual(DEVICE_TTS_MODELS, [
      'supertonic-3',
      'kokoro-82m-en',
      'qwen3-tts-0.6b',
      'voxcpm2',
      'kitten-tts-2-mini-en',
      'phonon-31m-en',
    ])
    assert.equal(M.license, 'Apache-2.0')
    assert.equal(M.tts, 'kokoro')
    assert.deepEqual(M.languages, ['en'])
    assert.equal(M.device, 'wasm')
    assert.equal(M.dtype, 'q8')
    assert.equal(M.voices?.[0], 'af_heart')
    for (const v of M.voices ?? []) {
      assert.match(v, /^[ab][fm]_[a-z]+$/, v)
      assert.ok(
        M.files.some((f) => f.path === `voices/${v}.bin`),
        v,
      )
    }
    // Every voice file of the repository the catalogue takes is an English one.
    assert.deepEqual(
      M.files.filter((f) => f.path.startsWith('voices/') && !/^voices\/[ab][fm]_/.test(f.path)),
      [],
    )
    assert.equal(ttsSpeaks('kokoro-82m-en', 'en-GB'), true)
    assert.equal(ttsSpeaks('kokoro-82m-en', 'fr'), false)
    // Its consent says the phoneme data on top of the runtime.
    assert.equal(runtimeBytesOf('kokoro-82m-en'), RUNTIME_BYTES + KOKORO_G2P_BYTES)
    assert.equal(runtimeBytesOf('supertonic-3'), RUNTIME_BYTES)
  })
  test('the accent by the voice; the style row by the length', () => {
    assert.equal(kokoroAccent('af_heart'), 'us')
    assert.equal(kokoroAccent('bm_george'), 'gb')
    assert.equal(kokoroAccent('ff_siwis'), undefined)
    const voice = Float32Array.from({ length: 510 * KOKORO_STYLE }, (_, i) =>
      Math.floor(i / KOKORO_STYLE),
    )
    assert.deepEqual([...kokoroStyle(voice, 7)], new Array(KOKORO_STYLE).fill(7))
    assert.equal(kokoroStyle(voice, 9_999)[0], 509)
    assert.equal(kokoroStyle(voice, -1)[0], 0)
  })
  test('the adapter: misaki for the voice’s accent, the ids and the style row to the model, 24 kHz', async () => {
    const calls: unknown[][] = []
    const tf = {
      AutoTokenizer: {
        from_pretrained: async () => (text: string, options: unknown) => {
          calls.push(['tokenizer', text, options])
          return { input_ids: { dims: [1, 12] } }
        },
      },
      StyleTextToSpeech2Model: {
        from_pretrained: async () => async (inputs: Record<string, unknown>) => {
          calls.push(['model', inputs])
          return { waveform: { data: new Float32Array([0.5]) } }
        },
      },
      Tensor: class {
        type: string
        data: unknown
        dims: number[]
        constructor(type: string, data: unknown, dims: number[]) {
          this.type = type
          this.data = data
          this.dims = dims
        }
      },
    } as unknown as Runtime
    const accents: string[] = []
    const sayer = await loadSayer(
      tf,
      M,
      {},
      {},
      {
        g2p: async (accent) => {
          accents.push(accent)
          return (text) => `/${text}/`
        },
      },
    )
    const voice = Float32Array.from({ length: 20 * KOKORO_STYLE }, (_, i) =>
      Math.floor(i / KOKORO_STYLE),
    )
    const out = await sayer.say('Hi.', voice, 'en', 'bf_emma')
    assert.deepEqual(accents, ['gb'])
    assert.equal(out.rate, KOKORO_RATE)
    assert.deepEqual(calls[0], ['tokenizer', '/Hi./', { truncation: true }])
    const inputs = calls[1]![1] as Record<string, { data: Float32Array; dims: number[] }>
    // 12 ids = 10 tokens and the two ends: the voice's row 10.
    assert.equal(inputs.style!.data[0], 10)
    assert.deepEqual(inputs.style!.dims, [1, KOKORO_STYLE])
    assert.deepEqual([...inputs.speed!.data], [1])
    // A voice that is not English's, or none named: refused, never read in another accent.
    await assert.rejects(sayer.say('x', voice, 'en', 'ff_siwis'), /not a voice of English/)
    await assert.rejects(sayer.say('x', voice, 'en'), /not a voice of English/)
  })
  test('no phonemes, no Kokoro', async () => {
    await assert.rejects(loadSayer({} as Runtime, M, {}, {}), /no phonemes/)
  })
})

describe('its phoneme data: served by this site, loaded for Kokoro only, kept offline with it', () => {
  const src = (p: string) => readFileSync(join(root, 'src', p), 'utf8')
  test('the worker loads misaki-js only for Kokoro, through its gated fetch', () => {
    const worker = src('device-models/worker-main.ts')
    assert.match(
      worker,
      /m\.tts === 'kokoro'\s+\? \(await import\('\.\/kokoro-g2p\.ts'\)\)\.kokoroG2p\(\(url\) => scope\.fetch\(url\), assets\)/,
    )
    assert.doesNotMatch(worker, /^import .*misaki-js/m)
    const g2p = src('device-models/kokoro-g2p.ts')
    // Every data file an asset of the app's own (`?url`, never inlined), and only those names.
    assert.equal(g2p.match(/from 'misaki-js\/data\/[\w.-]+\?url&no-inline'/g)?.length, 10)
    assert.match(g2p, /if \(!url\) throw new Error/)
    assert.doesNotMatch(g2p, /fromUrl|cdn|jsdelivr|unpkg/)
  })
  test('the service worker keeps it only while Kokoro is on the device', () => {
    const plan: ShellPlan = {
      version: '1',
      scope: '/app/',
      precache: ['/app/'],
      ondevice: ['/app/assets/device-models.worker-1.js'],
      ondeviceGpu: [],
      gpuModels: [],
      ondeviceG2p: ['/app/assets/us_gold-1.json', '/app/assets/bart-us-1.bin'],
      g2pModels: ['https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/'],
      deviceChat: [],
    }
    const kokoro =
      'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/abc/config.json'
    const e5 = 'https://huggingface.co/Xenova/multilingual-e5-small/resolve/abc/config.json'
    assert.equal(g2pModelAmong(plan, [e5]), false)
    assert.equal(g2pModelAmong(plan, [e5, kokoro]), true)
    assert.deepEqual(runtimeFilesOf(plan, false), plan.ondevice)
    assert.deepEqual(runtimeFilesOf(plan, false, true), [...plan.ondevice, ...plan.ondeviceG2p])
    assert.deepEqual(installList(plan, true, false, false, false), [
      ...plan.precache,
      ...plan.ondevice,
    ])
    assert.deepEqual(installList(plan, true, false, false, true), [
      ...plan.precache,
      ...plan.ondevice,
      ...plan.ondeviceG2p,
    ])
    // Its JSON and bytes are kept - only these files; any other asset by its usual types.
    assert.equal(planFileTypeOk(plan, '/app/assets/us_gold-1.json', 'application/json'), true)
    assert.equal(
      planFileTypeOk(plan, '/app/assets/bart-us-1.bin', 'application/octet-stream'),
      true,
    )
    assert.equal(planFileTypeOk(plan, '/app/assets/other-1.json', 'application/json'), false)
    assert.equal(planFileTypeOk(plan, '/app/assets/us_gold-1.json', 'text/html'), false)
    const sw = src('pwa/sw.ts')
    assert.match(sw, /g2p: g2pModelAmong\(plan, keys\)/)
    assert.match(
      sw,
      /installList\(plan, models\.any, await deviceChatKept\(\), models\.gpu, models\.g2p\)/,
    )
    assert.match(sw, /planFileTypeOk\(plan, url, res\.headers\.get\('content-type'\)\)/)
  })
  test('the build names the data and holds its size to what the consent says', () => {
    const vite = readFileSync(join(root, 'vite.config.ts'), 'utf8')
    assert.match(vite, /if \(Math\.abs\(g2p - KOKORO_G2P_BYTES\) > KOKORO_G2P_BYTES \/ 100\)/)
    assert.match(vite, /\.filter\(\(m\) => usesMisaki\(m\)\)/)
    // misaki-js's data/ as installed: what the constant says, each file under 25 MiB.
    const data = join(root, 'node_modules/misaki-js/data')
    const files = readdirSync(data).map((n) => statSync(join(data, n)).size)
    assert.equal(
      files.reduce((n, b) => n + b, 0),
      KOKORO_G2P_BYTES,
    )
    assert.ok(files.every((b) => b < 25 * 1024 * 1024))
  })
})
