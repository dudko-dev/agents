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
  CANARY_MAX_TOKENS,
  NEMOTRON,
  TDT_DURATIONS,
  TDT_MAX_SYMBOLS,
  loadCanary,
  loadNemotron,
  loadTdt,
  melFilters,
  nemoFeatures,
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
    // An id past the bound is left out.
    assert.deepEqual(nemoVocab('▁a 2000000\n▁b 0'), ['▁b'])
    // One token a line (sherpa-onnx's): its id is its line.
    assert.deepEqual(nemoVocab('<unk>\n<bg-BG>\n▁\n<blank>\n'), [
      '<unk>',
      '<bg-BG>',
      '▁',
      '<blank>',
    ])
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

describe('Canary 1B v2: the features made here, the decoder loop (nemo.ts)', () => {
  test("nemoFeatures: the numbers of onnx-asr's nemo128.onnx (recorded), edges included", () => {
    const fx = JSON.parse(
      readFileSync(new URL('./fixtures/device-nemo/nemo128.json', import.meta.url), 'utf8'),
    ) as { frames: number; at: number[]; values: number[] }
    const n = 8000
    const x = new Float32Array(n)
    let seed = 12345
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648 - 0.5
    for (let i = 0; i < n; i++)
      x[i] =
        0.3 * Math.sin((2 * Math.PI * 440 * i) / 16000) +
        0.2 * Math.sin((2 * Math.PI * 1830 * i) / 16000) * (i / n) +
        0.05 * rnd()
    const f = nemoFeatures(x)
    assert.equal(f.frames, fx.frames)
    let k = 0
    let worst = 0
    for (let b = 0; b < 128; b++)
      for (const t of fx.at)
        worst = Math.max(worst, Math.abs(f.data[b * f.frames + t]! - fx.values[k++]!))
    assert.ok(worst < 2e-3, `worst ${worst}`)
  })

  test('the mel filters: 128 Slaney bands over 257 bins, each a triangle', () => {
    const bank = melFilters()
    assert.equal(bank.length, 128)
    assert.equal(bank[0]!.length, 257)
    for (const f of bank) assert.ok(f.some((v) => v > 0))
  })

  const vocab = [
    '<unk>',
    '<|endoftext|>',
    '<|startofcontext|>',
    '<|startoftranscript|>',
    '<|emo:undefined|>',
    '<|en|>',
    '<|ru|>',
    '<|pnc|>',
    '<|noitn|>',
    '<|notimestamp|>',
    '<|nodiarize|>',
    '▁hi',
    '▁there',
  ]
  const canary = (answers: number[], frames = 3) => {
    const calls: Record<string, T>[] = []
    let n = 0
    const tr = loadCanary(
      ort,
      {
        encoder: {
          run: async () => ({
            encoder_embeddings: new T('float32', new Float32Array(frames * 1024), [
              1,
              frames,
              1024,
            ]),
            encoder_mask: new T('int64', new BigInt64Array(frames).fill(1n), [1, frames]),
          }),
        } as OrtSession,
        decoder: {
          run: async (f: Record<string, unknown>) => {
            calls.push(f as Record<string, T>)
            const ids = f.input_ids as T
            const len = ids.dims[1]!
            const logits = new Float32Array(len * vocab.length)
            logits[(len - 1) * vocab.length + (answers[n++] ?? 1)] = 1
            const mems = (f.decoder_mems as T).dims[2]!
            return {
              logits: new T('float32', logits, [1, len, vocab.length]),
              decoder_hidden_states: new T('float32', new Float32Array(10 * (mems + len) * 1024), [
                10,
                1,
                mems + len,
                1024,
              ]),
            }
          },
        } as OrtSession,
      },
      vocab,
    )
    return { tr, calls }
  }

  test("the prompt in the language given (Canary 2's), then one token at a time on its memories, until the end", async () => {
    const { tr, calls } = canary([11, 12, 1])
    assert.equal(await tr.run(new Float32Array(16_000), 'ru'), 'hi there')
    assert.deepEqual(
      [...(calls[0]!.input_ids!.data as BigInt64Array)].map(Number),
      [2, 3, 4, 6, 6, 7, 8, 9, 10],
    )
    assert.deepEqual(calls[0]!.decoder_mems!.dims, [10, 1, 0, 1024])
    assert.deepEqual([...(calls[1]!.input_ids!.data as BigInt64Array)].map(Number), [11])
    assert.deepEqual(calls[1]!.decoder_mems!.dims, [10, 1, 9, 1024])
    assert.deepEqual(calls[2]!.decoder_mems!.dims, [10, 1, 10, 1024])
    assert.equal(calls.length, 3)
  })

  test('no language: English; a language it lacks in its vocabulary is refused', async () => {
    const { tr, calls } = canary([1])
    await tr.run(new Float32Array(16_000))
    assert.equal(Number((calls[0]!.input_ids!.data as BigInt64Array)[3]), 5)
    await assert.rejects(canary([1]).tr.run(new Float32Array(16_000), 'xx'), /no <\|xx\|>/)
  })

  test(`at most ${CANARY_MAX_TOKENS} tokens a piece`, async () => {
    const { tr, calls } = canary(Array.from({ length: 5000 }, () => 11))
    await tr.run(new Float32Array(16_000), 'en')
    assert.equal(calls.length, CANARY_MAX_TOKENS)
  })

  test('the catalogue: pinned, CC-BY with its attribution, 8-bit on WebAssembly, told the language', () => {
    const m = DEVICE_MODELS['canary-1b-v2']
    assert.equal(m.repo, 'istupakov/canary-1b-v2-onnx')
    assert.match(m.revision, /^[0-9a-f]{40}$/)
    assert.equal(m.license, 'CC-BY-4.0')
    assert.match(m.attribution ?? '', /Canary 1B v2 by NVIDIA, CC-BY-4.0.*istupakov/)
    assert.equal(m.device, 'wasm')
    assert.equal(m.arch, 'canary')
    for (const f of m.files) assert.match(f.sha256, /^[0-9a-f]{64}$/, f.path)
    assert.equal(modelBytes(m), 1_029_326_602)
    assert.deepEqual(NEMO_ARCHS, ['parakeet-tdt', 'canary', 'nemotron'])
    for (const path of Object.values(m.nemoParts ?? {}))
      assert.ok(
        m.files.some((f) => f.path === path),
        path,
      )
    assert.equal(m.languages?.length, 25)
    assert.deepEqual(sttHears(m.id, 'ru'), { kind: 'given', language: 'ru' })
    assert.deepEqual(sttHears(m.id, 'ja'), { kind: 'given', language: 'en' })
    assert.equal(sttLanguage(m.id, 'pt-BR'), 'pt')
    assert.match(
      src('device-models/worker-main.ts'),
      /if \(m\.arch === 'canary'\)\s+return loadCanary\(/,
    )
  })
})

describe('Nemotron 3.5 ASR: chunk by chunk with its caches, greedy RNN-T (nemo.ts)', () => {
  const vocab = ['<unk>', '<ru-RU>', '▁hi', '▁there', '<blank>']
  const nemotron = (joints: number[], frames = 2) => {
    const calls: { part: string; feeds: Record<string, T> }[] = []
    let j = 0
    let chunk = 0
    const run =
      (part: string, answer: (f: Record<string, T>) => Record<string, OrtTensor>) =>
      async (feeds: Record<string, unknown>) => {
        calls.push({ part, feeds: feeds as Record<string, T> })
        return answer(feeds as Record<string, T>)
      }
    const tr = loadNemotron(
      ort,
      {
        encoder: {
          run: run('encoder', () => {
            chunk++
            const out = new Float32Array(frames * 1024).fill(chunk)
            return {
              outputs: new T('float32', out, [1, frames, 1024]),
              encoded_lengths: new T('int64', BigInt64Array.of(BigInt(frames)), [1]),
              cache_last_channel_next: new T(
                'float32',
                new Float32Array(24 * 56 * 1024).fill(chunk),
                [1, 24, 56, 1024],
              ),
              cache_last_time_next: new T(
                'float32',
                new Float32Array(24 * 1024 * 8),
                [1, 24, 1024, 8],
              ),
              cache_last_channel_len_next: new T(
                'int64',
                BigInt64Array.of(BigInt(10 * chunk)),
                [1],
              ),
            }
          }),
        } as OrtSession,
        decoder: {
          run: run('decoder', (f) => ({
            decoder_output: new T(
              'float32',
              new Float32Array(640).fill(Number(f.targets!.data[0])),
              [1, 640, 1],
            ),
            h_out: new T('float32', new Float32Array(1280), [2, 1, 640]),
            c_out: new T('float32', new Float32Array(1280), [2, 1, 640]),
          })),
        } as OrtSession,
        joint: {
          run: run('joint', () => {
            const o = new Float32Array(vocab.length)
            o[joints[j++] ?? 4] = 1
            return { joint_output: new T('float32', o, [1, 1, 1, vocab.length]) }
          }),
        } as OrtSession,
      },
      vocab,
    )
    return { tr, calls }
  }

  test('the first state from the blank; per frame tokens until the blank; the language tag left out of the text', async () => {
    // Frame 0: <ru-RU>, ▁hi, blank; frame 1: ▁there, blank.
    const { tr, calls } = nemotron([1, 2, 4, 3, 4])
    assert.equal(await tr.run(new Float32Array(16_000)), 'hi there')
    const dec = calls.filter((c) => c.part === 'decoder')
    assert.deepEqual(
      dec.map((c) => Number(c.feeds.targets!.data[0])),
      [4, 1, 2, 3],
    )
    // Each joint gets the decoder's output of the last token written.
    const joints = calls.filter((c) => c.part === 'joint')
    assert.deepEqual(
      joints.map((c) => c.feeds.decoder_output!.data[0]),
      [4, 1, 2, 2, 3],
    )
    assert.deepEqual(joints[0]!.feeds.encoder_output!.dims, [1, 1, 1024])
  })

  test(`at most ${NEMOTRON.maxSymbols} tokens a frame`, async () => {
    const { tr, calls } = nemotron(
      Array.from({ length: 100 }, () => 2),
      1,
    )
    await tr.run(new Float32Array(1_600))
    assert.equal(calls.filter((c) => c.part === 'joint').length, NEMOTRON.maxSymbols)
  })

  test('the encoder: the context then the chunk, time first, its caches carried, the language found by itself', async () => {
    const { tr, calls } = nemotron([], 1)
    // 2.5 s: 251 frames → 3 chunks of 112.
    await tr.run(new Float32Array(40_000))
    const enc = calls.filter((c) => c.part === 'encoder').map((c) => c.feeds)
    assert.equal(enc.length, 3)
    const window = NEMOTRON.cache + NEMOTRON.chunk
    assert.deepEqual(enc[0]!.audio_signal!.dims, [1, window, 128])
    assert.deepEqual(
      enc.map((e) => Number(e.length!.data[0])),
      [9 + 112, 9 + 112, 9 + 27],
    )
    // Zeros before the start: the first chunk's context.
    assert.ok([...enc[0]!.audio_signal!.data.slice(0, 9 * 128)].every((v) => v === 0))
    assert.ok([...enc[1]!.audio_signal!.data.slice(0, 9 * 128)].some((v) => v !== 0))
    assert.equal(enc[0]!.cache_last_channel!.data[0], 0)
    assert.equal(enc[1]!.cache_last_channel!.data[0], 1)
    assert.equal(enc[2]!.cache_last_channel!.data[0], 2)
    assert.deepEqual(
      enc.map((e) => Number(e.cache_last_channel_len!.data[0])),
      [0, 10, 20],
    )
    for (const e of enc) assert.equal(Number(e.lang_id!.data[0]), NEMOTRON.auto)
  })

  test('its features are not normalised (its preprocessor), with its log guard', () => {
    const x = new Float32Array(1_600).fill(0)
    const raw = nemoFeatures(x, { normalize: false, logGuard: NEMOTRON.logGuard })
    assert.ok(Math.abs(raw.data[0]! - Math.log(1e-10)) < 1e-3)
    const normal = nemoFeatures(x)
    assert.equal(normal.data[0], 0)
  })

  test('the catalogue and the worker: pinned, OpenMDW-1.1, external data by name, 35 languages found by itself', () => {
    const m = DEVICE_MODELS['nemotron-3.5-asr']
    assert.equal(m.repo, 'jeffpeng3/nemotron-3.5-asr-streaming-0.6b-onnx-int4-dynamic')
    assert.match(m.revision, /^[0-9a-f]{40}$/)
    assert.equal(m.license, 'OpenMDW-1.1')
    assert.equal(m.device, 'wasm')
    assert.equal(m.arch, 'nemotron')
    assert.equal(modelBytes(m), 863_736_515)
    for (const path of Object.values(m.nemoParts ?? {}))
      assert.ok(
        m.files.some((f) => f.path === path),
        path,
      )
    for (const part of ['encoder', 'decoder', 'joint'])
      assert.ok(
        m.files.some((f) => f.path === `${m.nemoParts?.[part]}.data`),
        part,
      )
    assert.equal(m.languages?.length, 35)
    assert.deepEqual(sttHears(m.id, 'ru'), { kind: 'auto' })
    const w = src('device-models/worker-main.ts')
    assert.match(
      w,
      /const data = \[`\$\{path\}\.data`, `\$\{path\}_data`\]\.find\(\(d\) => m\.files\.some\(\(f\) => f\.path === d\)\)/,
    )
    assert.match(w, /const external = data\s+\?/)
    assert.match(w, /\[\{ path: data\.split\('\/'\)\.pop\(\), data: await bytes\(data\) \}\]/)
    assert.match(w, /\.\.\.\(external \? \{ externalData: external \} : \{\}\)/)
    assert.match(w, /if \(m\.arch === 'nemotron'\)\s+return loadNemotron\(/)
  })
})
