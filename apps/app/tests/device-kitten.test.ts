import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { consentHolds, isModelFileUrl } from '../src/device-models/download.ts'
import {
  DEVICE_MODELS,
  DEVICE_TTS_MODELS,
  KOKORO_G2P_BYTES,
  RUNTIME_BYTES,
  deviceFit,
  modelBytes,
  modelUrls,
  runtimeBytesOf,
  ttsSpeaks,
  usesMisaki,
} from '../src/device-models/models.ts'
import type { Ort, OrtSession, OrtTensor } from '../src/device-models/nemo.ts'
import {
  KITTEN,
  KITTEN_VOICES,
  kittenStyle,
  kittenTokens,
  kittenTrim,
  loadKitten,
  readVoicePacks,
} from '../src/device-models/kitten.ts'

const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

/**
 * Kitten TTS 2 Mini, English: the app's own adapter (`kitten.ts`) on a fake session, and its guards.
 * Ran FOR REAL in Node on the pinned files (onnxruntime-node, misaki-js 0.2.0, 2026-12-07): Eleanor
 * and Otis read "Hello there. This answer is read aloud on this device, in 2026." (4.7 / 4.9 s of
 * speech in 1.4 / 1.3 s on 4 cores), and Whisper base transcribed both back word for word.
 */

class T implements OrtTensor {
  readonly type: string
  readonly data: Float32Array | BigInt64Array | Int32Array
  readonly dims: readonly number[]
  constructor(
    type: string,
    data: Float32Array | BigInt64Array | Int32Array,
    dims: readonly number[],
  ) {
    this.type = type
    this.data = data
    this.dims = dims
  }
}
const ort = { Tensor: T } as unknown as Ort
const LISTING = '0f4a9c3816839ebbd1516ad51ac39dafe5017ad6e153b3371696ce1082e619f2'

/** An `.npy` of float32 `shape`, as numpy writes it (version 1, the header padded to 64). */
const npy = (values: Float32Array, shape = '(510, 256)', descr = '<f4'): Uint8Array => {
  let header = `{'descr': '${descr}', 'fortran_order': False, 'shape': ${shape}, }`
  header += ' '.repeat(63 - ((10 + header.length) % 64)) + '\n'
  const out = new Uint8Array(10 + header.length + values.byteLength)
  out.set([0x93, ...new TextEncoder().encode('NUMPY'), 1, 0])
  new DataView(out.buffer).setUint16(8, header.length, true)
  out.set(new TextEncoder().encode(header), 10)
  out.set(new Uint8Array(values.buffer), 10 + header.length)
  return out
}
/** A stored ZIP of these entries (local headers only, as `readVoicePacks` reads them). */
const zip = (entries: [string, Uint8Array][], method = 0): Uint8Array => {
  const parts: Uint8Array[] = []
  for (const [name, data] of entries) {
    const n = new TextEncoder().encode(name)
    const h = new Uint8Array(30 + n.length)
    const v = new DataView(h.buffer)
    v.setUint32(0, 0x04034b50, true)
    v.setUint16(8, method, true)
    v.setUint32(18, data.length, true)
    v.setUint32(22, data.length, true)
    v.setUint16(26, n.length, true)
    h.set(n, 30)
    parts.push(h, data)
  }
  parts.push(Uint8Array.of(0x50, 0x4b, 0x01, 0x02))
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}
const pack = (fill: (row: number) => number) =>
  Float32Array.from({ length: 510 * 256 }, (_, i) => fill(Math.floor(i / 256)))

describe('the pieces', () => {
  test('the voice packs: each `<name>.npy` of float32 (510, 256) in a stored ZIP', () => {
    const packs = readVoicePacks(
      zip([
        ['eleanor.npy', npy(pack((r) => r))],
        ['otis.npy', npy(pack(() => 2))],
      ]),
    )
    assert.deepEqual([...packs.keys()], ['eleanor', 'otis'])
    assert.equal(packs.get('eleanor')!.length, 510 * 256)
    assert.equal(packs.get('eleanor')![256 * 7], 7)
    assert.equal(packs.get('otis')![0], 2)
  })

  test('the voice packs: compressed, another shape or type, another name, or nothing - refused', () => {
    const ok = npy(pack(() => 1))
    assert.throws(() => readVoicePacks(zip([['a.npy', ok]], 8)), /not its voices/)
    assert.throws(
      () => readVoicePacks(zip([['a.npy', npy(new Float32Array(256), '(1, 256)')]])),
      /not its voices/,
    )
    // The same number of floats in another shape (transposed): refused by its header.
    assert.throws(
      () =>
        readVoicePacks(
          zip([
            [
              'a.npy',
              npy(
                pack(() => 1),
                '(256, 510)',
              ),
            ],
          ]),
        ),
      /not its voices/,
    )
    assert.throws(
      () =>
        readVoicePacks(
          zip([
            [
              'a.npy',
              npy(
                pack(() => 1),
                '(510, 256)',
                '<f8',
              ),
            ],
          ]),
        ),
      /not its voices/,
    )
    assert.throws(() => readVoicePacks(zip([['../a.npy', ok]])), /not its voices/)
    assert.throws(() => readVoicePacks(zip([['a.bin', ok]])), /not its voices/)
    assert.throws(() => readVoicePacks(new Uint8Array(10)), /not its voices/)
    // Cut short: an entry past the end.
    const cut = zip([['a.npy', ok]])
    assert.throws(() => readVoicePacks(cut.subarray(0, cut.length - 1000)), /not its voices/)
  })

  test('the tokens: [0] + its symbols + [10, 0]; ( ) as a comma; g as ɡ; ʉ and unknown dropped', () => {
    const vocab = { ',': 3, h: 50, ə: 83, ɡ: 92, ʉ: 29 }
    assert.deepEqual(kittenTokens('hə', vocab), [0, 50, 83, 10, 0])
    assert.deepEqual(kittenTokens('(h)', vocab), [0, 3, 50, 3, 10, 0])
    assert.deepEqual(kittenTokens('g', vocab), [0, 92, 10, 0])
    assert.deepEqual(kittenTokens('ʉ☃h', vocab), [0, 50, 10, 0])
  })

  test('the style: the pack’s row for the piece’s token count less one, at most row 509', () => {
    const p = pack((r) => r)
    assert.equal(kittenStyle(p, 12)[0], 11)
    assert.equal(kittenStyle(p, 12).length, 256)
    assert.equal(kittenStyle(p, 0)[0], 0)
    assert.equal(kittenStyle(p, 9999)[0], 509)
  })

  test('the waveform: clipped, the end token’s frames cut, 5 ms fades', () => {
    // 4 tokens, durations 2 + 3 + 2 + 3 = 10 frames over 1,000 samples: 100 a frame; the last
    // token's 3 frames less one = 200 samples cut.
    const wave = new Float32Array(1000).fill(0.5)
    wave[500] = 3
    const out = kittenTrim(wave, [2, 3, 2, 3])
    assert.equal(out.length, 800)
    assert.equal(out[500], 1)
    assert.equal(out[0], 0)
    assert.equal(out[799], 0)
    assert.equal(out[400], 0.5)
    assert.equal(KITTEN.fade, 120)
    assert.ok(out[60]! > 0 && out[60]! < 0.5)
  })
})

describe('the sayer (a fake session)', () => {
  const vocab = { ',': 3, '.': 4, ' ': 16, h: 50, i: 51, ɡ: 92 }
  const packs = new Map([['eleanor', pack((r) => r)]])
  test('a piece: misaki’s American phonemes, the ids, the voice’s row, speed 1 → 24 kHz', async () => {
    const fed: Record<string, T>[] = []
    const session: OrtSession = {
      run: async (feeds) => {
        fed.push(feeds as Record<string, T>)
        return {
          waveform: new T('float32', new Float32Array(600).fill(0.25), [600]),
          durations: new T('int64', BigInt64Array.of(1n, 2n, 1n, 1n, 1n), [5]),
        }
      },
    }
    const accents: string[] = []
    const sayer = loadKitten(ort, session, vocab, packs, async (accent) => {
      accents.push(accent)
      return (text) => (text === 'Hi.' ? 'hi.' : 'x')
    })
    const { audio, rate } = await sayer.say('Hi.', new Float32Array(0), 'en', 'eleanor')
    assert.deepEqual(accents, ['us'])
    assert.equal(rate, 24_000)
    assert.deepEqual(
      [...(fed[0]!.input_ids.data as BigInt64Array)].map(Number),
      [0, 50, 51, 4, 10, 0],
    )
    assert.deepEqual(fed[0]!.input_ids.dims, [1, 6])
    assert.equal((fed[0]!.style.data as Float32Array)[0], 5)
    assert.deepEqual(fed[0]!.style.dims, [1, 256])
    assert.equal((fed[0]!.speed.data as Float32Array)[0], 1)
    assert.equal(audio.length, 600)
  })

  test('a voice it has not, nothing sayable, or a long text', async () => {
    const lengths: number[] = []
    const session: OrtSession = {
      run: async (feeds) => {
        lengths.push((feeds.input_ids as T).dims[1]!)
        return {
          waveform: new T('float32', new Float32Array(10), [10]),
          durations: new T('int64', BigInt64Array.of(1n), [1]),
        }
      },
    }
    const sayer = loadKitten(ort, session, vocab, packs, async () => (t) => t)
    await assert.rejects(sayer.say('hi', new Float32Array(0), 'en', 'otis'), /not its voice/)
    await assert.rejects(sayer.say('hi', new Float32Array(0), 'en'), /not its voice/)
    assert.equal((await sayer.say('☃', new Float32Array(0), 'en', 'eleanor')).audio.length, 0)
    await sayer.say('h'.repeat(1000), new Float32Array(0), 'en', 'eleanor')
    assert.deepEqual(lengths, [KITTEN.maxPhonemes + 3])
  })
})

describe('the catalogue and the guards', () => {
  const M = DEVICE_MODELS['kitten-tts-2-mini-en']
  const base = { webAssembly: true, simd: true, worker: true, caches: true, ios: false }
  test('Kitten TTS 2 Mini: Apache-2.0, English only, its eleven voices, every file pinned, on WebAssembly', () => {
    assert.ok(DEVICE_TTS_MODELS.includes('kitten-tts-2-mini-en'))
    assert.equal(M.repo, 'KittenML/kitten-tts-2-mini')
    assert.equal(M.revision, '8e89ae2a718ee4bb893c67d67657e520e6112faf')
    assert.equal(M.license, 'Apache-2.0')
    assert.equal(M.tts, 'kitten')
    assert.equal(M.device, 'wasm')
    assert.deepEqual(M.languages, ['en'])
    assert.ok(ttsSpeaks('kitten-tts-2-mini-en', 'en-GB'))
    assert.ok(!ttsSpeaks('kitten-tts-2-mini-en', 'de'))
    assert.deepEqual(M.voices, [...KITTEN_VOICES])
    for (const v of M.voices ?? []) assert.match(v, /^[A-Za-z0-9_]{1,32}$/)
    assert.equal(modelBytes(M), 88_460_038)
    for (const path of Object.values(M.nemoParts ?? {}))
      assert.ok(
        M.files.some((f) => f.path === path),
        path,
      )
    // Only the English voices and the one graph: no other language's pack, no PyTorch weights.
    assert.ok(!M.files.some((f) => /voices_(?!en)|safetensors|g2p\//.test(f.path)))
    assert.equal(
      createHash('sha256')
        .update(M.files.map((f) => `${f.path} ${f.bytes} ${f.sha256}`).join('\n'))
        .digest('hex'),
      LISTING,
    )
    assert.equal(deviceFit('kitten-tts-2-mini-en', { ...base, memoryGb: 8 }), 'ok')
  })

  test('its phonemes are misaki-js’s: the phoneme data in its consent’s runtime and kept offline with it', () => {
    assert.equal(usesMisaki(M), true)
    assert.equal(usesMisaki(DEVICE_MODELS['kokoro-82m-en']), true)
    assert.equal(usesMisaki(DEVICE_MODELS['supertonic-3']), false)
    assert.equal(runtimeBytesOf(M), RUNTIME_BYTES + KOKORO_G2P_BYTES)
    const w = src('device-models/worker-main.ts')
    assert.match(
      w,
      /if \(m\.tts === 'kitten'\) \{[\s\S]{0,400}\(await import\('\.\/kokoro-g2p\.ts'\)\)\.kokoroG2p\(\(url\) => scope\.fetch\(url\), assets\)/,
    )
    // Its voices are read from its own pack by name, never a file the page names.
    assert.match(w, /if \(m\.tts === 'kitten'\) return new Float32Array\(0\)/)
  })

  test('only its pinned addresses, and only after a yes at its size', () => {
    for (const url of modelUrls(M)) {
      assert.ok(
        url.startsWith(
          'https://huggingface.co/KittenML/kitten-tts-2-mini/resolve/8e89ae2a718ee4bb893c67d67657e520e6112faf/',
        ),
        url,
      )
      assert.ok(isModelFileUrl(M, url), url)
      assert.ok(!isModelFileUrl(M, url.replace(M.revision, 'main')), url)
    }
    assert.ok(!isModelFileUrl(M, modelUrls(M)[1]!.replace('voices_en', 'voices_de')))
    const bytes = modelBytes(M)
    assert.ok(consentHolds(M, { model: 'kitten-tts-2-mini-en', bytes }))
    assert.ok(!consentHolds(M, { model: 'kokoro-82m-en', bytes }))
    assert.ok(!consentHolds(M, { model: 'kitten-tts-2-mini-en', bytes: bytes - 1 }))
  })

  test('Settings names a voice by its name and American English', () => {
    const ui = src('ui/settings/DeviceModel.tsx')
    assert.match(
      ui,
      /if \(tts === 'kitten'\)\s+return `\$\{voice\.charAt\(0\)\.toUpperCase\(\)\}\$\{voice\.slice\(1\)\} · \$\{languageName\(locale, 'en-US'\)\}`/,
    )
  })
})
