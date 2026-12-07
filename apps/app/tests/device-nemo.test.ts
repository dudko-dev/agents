import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import {
  DEVICE_MODELS,
  DEVICE_STT_MODELS,
  NEMO_ARCHS,
  modelBytes,
  sttHears,
  sttLanguage,
} from '../src/device-models/models.ts'
import {
  TDT_DURATIONS,
  TDT_MAX_SYMBOLS,
  loadTdt,
  nemoText,
  nemoVocab,
  tdtGreedy,
  type Joint,
  type Ort,
  type OrtSession,
  type OrtTensor,
} from '../src/device-models/nemo.ts'

const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

/**
 * Parakeet TDT 0.6B v3: a model transformers.js 4.3.2 has no class for, run by the app's own
 * adapter (`nemo.ts`) on onnxruntime-web itself. Here on fake sessions; the same adapter ran on
 * onnxruntime-node against the pinned weights on 2026-12-07: the JFK clip (11 s) came back as
 * "And so, my fellow Americans, ask not what your country can do for you. Ask what you can do for
 * your country." in 1.5 s on one thread, and a Russian sentence word for word.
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

/** A joint that answers per call from a script: [token, duration index]. */
const scripted = (steps: [number, number][], vocab: number) => {
  const seen: { token: number; first: number; state: number }[] = []
  let n = 0
  const joint: Joint = async (frame, token, state) => {
    seen.push({ token, first: frame[0]!, state: state[0][0]! })
    const [tok, dur] = steps[n++] ?? [vocab - 1, 1]
    const out = new Float32Array(vocab + TDT_DURATIONS.length)
    out[tok] = 5
    out[vocab + dur] = 5
    return { out, state: [new Float32Array([n]), new Float32Array([n])] }
  }
  return { joint, seen }
}

describe('Parakeet TDT: the adapter (nemo.ts)', () => {
  test('the vocabulary as vocab.txt lists it; the text without the special tokens', () => {
    const vocab = nemoVocab('<unk> 0\n▁And 1\n▁so 2\n, 3\n<|nospeech|> 4\nʼ 5\n▁ 6\n<blk> 7\n')
    assert.equal(vocab.length, 8)
    assert.equal(vocab[7], '<blk>')
    assert.equal(nemoText(vocab, [1, 2, 3, 4, 0, 6, 1]), 'And so, And')
    // A line without an id, or an id past the bound, is left out.
    assert.deepEqual(nemoVocab('x\n▁a 2000000\n▁b 0'), ['▁b'])
  })

  test('greedy TDT: a token moves the prediction network on, a duration moves the frame on, the blank one frame', async () => {
    const V = 8 // 7 tokens + the blank (7)
    const { joint, seen } = scripted(
      [
        [1, 0], // t0: token 1, stay
        [2, 2], // t0: token 2, skip 2 → t2
        [7, 0], // t2: blank, no duration → t3
        [3, 1], // t3: token 3 → t4
      ],
      V,
    )
    const frames = (t: number) => new Float32Array([t])
    const ids = await tdtGreedy(frames, 4, V, TDT_DURATIONS, joint)
    assert.deepEqual(ids, [1, 2, 3])
    assert.deepEqual(
      seen.map((s) => s.first),
      [0, 0, 2, 3],
    )
    // The last token written is fed back; the first call has the blank.
    assert.deepEqual(
      seen.map((s) => s.token),
      [7, 1, 2, 2],
    )
    // The state moves on only with a token: after the blank at t2 it is the state of call 2.
    assert.deepEqual(
      seen.map((s) => s.state),
      [0, 1, 2, 2],
    )
  })

  test(`at most ${TDT_MAX_SYMBOLS} tokens on one frame, then it moves on`, async () => {
    const V = 4
    const { joint, seen } = scripted(
      Array.from({ length: 30 }, () => [1, 0] as [number, number]),
      V,
    )
    const ids = await tdtGreedy((t) => new Float32Array([t]), 2, V, TDT_DURATIONS, joint)
    assert.equal(ids.length, 2 * TDT_MAX_SYMBOLS)
    assert.equal(seen.filter((s) => s.first === 0).length, TDT_MAX_SYMBOLS)
  })

  test('the sessions fed as the model wants: features, the encoder, the frame channels first, int32 targets', async () => {
    const vocab = ['<unk>', '▁hi', '▁there', '<blk>']
    const feeds: Record<string, Record<string, unknown>>[] = []
    const session = (
      name: string,
      answer: (f: Record<string, unknown>) => Record<string, OrtTensor>,
    ) =>
      ({
        run: async (f: Record<string, unknown>) => {
          feeds.push({ [name]: f })
          return answer(f)
        },
        release: async () => void feeds.push({ [`${name}:released`]: {} }),
      }) as OrtSession
    // Encoder output: depth 2, 3 frames, but only 2 of them real (encoded_lengths).
    const enc = new Float32Array([10, 11, 12, 20, 21, 22])
    let call = 0
    const out = (tok: number, dur: number) => {
      const o = new Float32Array(4 + 5)
      o[tok] = 1
      o[4 + dur] = 1
      return new T('float32', o, [1, 1, 1, 9])
    }
    const steps = [out(1, 1), out(2, 1), out(3, 1)]
    const tr = loadTdt(
      ort,
      {
        preprocessor: session('pre', () => ({
          features: new T('float32', new Float32Array(128 * 5), [1, 128, 5]),
          features_lens: new T('int64', BigInt64Array.of(5n), [1]),
        })),
        encoder: session('enc', () => ({
          outputs: new T('float32', enc, [1, 2, 3]),
          encoded_lengths: new T('int64', BigInt64Array.of(2n), [1]),
        })),
        decoder_joint: session('joint', () => ({
          outputs: steps[call++]!,
          output_states_1: new T('float32', new Float32Array(1280), [2, 1, 640]),
          output_states_2: new T('float32', new Float32Array(1280), [2, 1, 640]),
        })),
      },
      vocab,
    )
    assert.equal(await tr.run(new Float32Array(16_000)), 'hi there')
    const pre = feeds[0]!.pre!
    assert.deepEqual((pre.waveforms as T).dims, [1, 16_000])
    assert.equal((pre.waveforms_lens as T).type, 'int64')
    const joints = feeds.filter((f) => f.joint).map((f) => f.joint!)
    // Two frames only (the encoded length), each its channels: [10, 20] then [11, 21].
    assert.equal(joints.length, 2)
    assert.deepEqual([...(joints[0]!.encoder_outputs as T).data], [10, 20])
    assert.deepEqual([...(joints[1]!.encoder_outputs as T).data], [11, 21])
    assert.deepEqual((joints[0]!.encoder_outputs as T).dims, [1, 2, 1])
    assert.equal((joints[0]!.targets as T).type, 'int32')
    assert.deepEqual([...(joints[0]!.targets as T).data], [3])
    assert.deepEqual([...(joints[1]!.targets as T).data], [1])
    assert.deepEqual((joints[0]!.input_states_1 as T).dims, [2, 1, 640])
    await tr.dispose?.()
    assert.equal(feeds.filter((f) => Object.keys(f)[0]!.endsWith(':released')).length, 3)
  })

  test('a vocabulary without its blank last is refused', () => {
    assert.throws(() => loadTdt(ort, {} as never, ['a', 'b']), /no blank/)
  })

  test('long audio in 30-second pieces, their texts joined', async () => {
    let pieces = 0
    const empty = new T('float32', new Float32Array(0), [1, 2, 0])
    const s = (answer: () => Record<string, OrtTensor>) =>
      ({ run: async () => answer() }) as OrtSession
    const tr = loadTdt(
      ort,
      {
        preprocessor: s(() => {
          pieces++
          return {
            features: new T('float32', new Float32Array(128), [1, 128, 1]),
            features_lens: new T('int64', BigInt64Array.of(1n), [1]),
          }
        }),
        encoder: s(() => ({
          outputs: empty,
          encoded_lengths: new T('int64', BigInt64Array.of(0n), [1]),
        })),
        decoder_joint: s(() => ({}) as Record<string, OrtTensor>),
      },
      ['<blk>'],
    )
    await tr.run(new Float32Array(16_000 * 70))
    assert.equal(pieces, 3)
  })
})

describe('Parakeet TDT 0.6B v3: the catalogue and the worker', () => {
  const m = DEVICE_MODELS['parakeet-tdt-0.6b-v3']
  test('pinned, every file with its size and SHA-256, CC-BY with its attribution, 8-bit on WebAssembly', () => {
    assert.equal(m.repo, 'istupakov/parakeet-tdt-0.6b-v3-onnx')
    assert.match(m.revision, /^[0-9a-f]{40}$/)
    assert.equal(m.license, 'CC-BY-4.0')
    assert.match(m.attribution ?? '', /NVIDIA, CC-BY-4.0.*istupakov/)
    assert.equal(m.device, 'wasm')
    assert.equal(m.arch, 'parakeet-tdt')
    for (const f of m.files) assert.match(f.sha256, /^[0-9a-f]{64}$/, f.path)
    assert.equal(modelBytes(m), 670_619_803)
    assert.ok(DEVICE_STT_MODELS.includes(m.id))
    assert.deepEqual(NEMO_ARCHS, ['parakeet-tdt'])
    // Every part names one of its pinned files.
    for (const path of Object.values(m.nemoParts ?? {}))
      assert.ok(
        m.files.some((f) => f.path === path),
        path,
      )
    assert.deepEqual(Object.keys(m.nemoParts ?? {}).sort(), [
      'decoder_joint',
      'encoder',
      'preprocessor',
      'vocab',
    ])
  })
  test('25 languages, detected: no language given, the row lists them', () => {
    assert.equal(m.languages?.length, 25)
    assert.deepEqual(sttHears(m.id, 'ru'), { kind: 'auto' })
    assert.equal(sttLanguage(m.id, 'de'), undefined)
  })
  test('the worker: its parts read from the cache at their pinned addresses only, sessions on its own device, never a request', () => {
    const w = src('device-models/worker-main.ts')
    assert.match(w, /if \(!m\.files\.some\(\(f\) => f\.path === path\)\) throw new Missing\(\)/)
    assert.match(
      w,
      /const hit = await cache\.match\(modelFileUrl\(m, path\)\)\s+if \(!hit\) throw new Missing\(\)/,
    )
    assert.match(w, /executionProviders: \[m\.device\]/)
    assert.match(
      w,
      /NEMO_ARCHS\.includes\(m\.arch \?\? 'whisper'\)\s+\? await nemoTranscriber\(m\)/,
    )
    // The runtime set up first (its WebAssembly the app's own): the NeMo path comes after it.
    const at = w.indexOf('const tf = await loadRuntime(m.device)')
    assert.ok(at > 0 && at < w.indexOf('await nemoTranscriber(m)'))
    // onnxruntime-web, the module transformers.js uses in each worker build.
    assert.match(
      src('device-models/device-models.worker.ts'),
      /ort: \(\) => import\('onnxruntime-web\/wasm'\)/,
    )
    assert.match(
      src('device-models/device-models-gpu.worker.ts'),
      /ort: \(\) => import\('onnxruntime-web\/webgpu'\)/,
    )
    assert.doesNotMatch(src('device-models/nemo.ts'), /fetch\(|import\(/)
  })
})
