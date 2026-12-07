import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import {
  clearOtherRevisions,
  downloadModel,
  DownloadRefused,
  isModelFileUrl,
  type ModelCache,
} from '../src/device-models/download.ts'
import {
  DEVICE_MODELS,
  DEVICE_TTS_MODELS,
  MODEL_HOST,
  deviceFit,
  modelBytes,
  modelFileUrl,
  modelPrefixes,
  modelSources,
  modelUrls,
  ttsSpeaks,
  type DeviceModel,
} from '../src/device-models/models.ts'
import type { Ort, OrtSession, OrtTensor } from '../src/device-models/nemo.ts'
import {
  QWEN_DECODE_CHUNK,
  QWEN_DECODE_CONTEXT,
  QWEN_LANGUAGES,
  QWEN_MAX_FRAMES,
  QWEN_SPEAKERS,
  QWEN_SPEAKER_LANGUAGE,
  QWEN_TTS,
  codebookId,
  decodeFrames,
  loadQwenTts,
  qwenCodecPrefix,
  qwenPrompt,
  sampleTopK,
} from '../src/device-models/qwen-tts.ts'

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

/**
 * Qwen3-TTS 0.6B CustomVoice: a model transformers.js 4.3.2 has no class for, run by the app's own
 * loop (`qwen-tts.ts`) on onnxruntime-web itself. Here on fake sessions. The same loop ran on the
 * pinned weights on 2026-12-07 with onnxruntime-node's WebGPU backend on SwiftShader (its CPU
 * refuses the talker's fused Q/K norm): the reference's prompt, sampling and decoder, and Whisper
 * base transcribed what it read back word for word (Moonshine base did not; the PR says what).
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
const H = QWEN_TTS.hidden
const q = QWEN_TTS
const QWEN = 'qwen3-tts-0.6b'

const ids = (t: unknown) => [...((t as T).data as BigInt64Array)].map(Number)

/** An embedding table: an id's row is the id in its first number, zero elsewhere. */
const table = (calls: number[][] = []): OrtSession => ({
  run: async (feeds) => {
    const list = ids(feeds.ids)
    calls.push(list)
    const out = new Float32Array(list.length * H)
    list.forEach((id, r) => (out[r * H] = id))
    return { embeds: new T('float32', out, [1, list.length, H]) }
  },
})

interface DecoderCall {
  rows: number
  past: number
  mask: number
  first: number
}

/** A decoder with a cache: `pick(call)` is the id it favours (its logits' one high column). */
const cached = (layers: number, width: number, pick: (call: number) => number) => {
  const calls: DecoderCall[] = []
  const session: OrtSession = {
    run: async (feeds) => {
      const e = feeds.inputs_embeds as T
      const rows = e.dims[1]
      const past = (feeds['past_key_values.0.key'] as T).dims[2]
      for (let l = 0; l < layers; l++)
        assert.equal((feeds[`past_key_values.${l}.value`] as T).dims[2], past)
      const mask = (feeds.attention_mask as T).dims[1]
      calls.push({ rows, past, mask, first: (e.data as Float32Array)[(rows - 1) * H] })
      const logits = new Float32Array(rows * width)
      logits[(rows - 1) * width + pick(calls.length - 1)] = 50
      const present = (n: number) => new T('float32', new Float32Array(0), [1, 8, n, 128])
      const out: Record<string, OrtTensor> = {
        logits: new T('float32', logits, [1, rows, width]),
        hidden_states: new T('float32', new Float32Array(rows * H).fill(calls.length), [
          1,
          rows,
          H,
        ]),
      }
      for (let l = 0; l < layers; l++) {
        out[`present.${l}.key`] = present(past + rows)
        out[`present.${l}.value`] = present(past + rows)
      }
      return out
    },
  }
  return { session, calls }
}

/** The decoder: each frame's 1920 samples are its code 0 / 10,000. */
const decoder = (calls: number[][] = []): OrtSession => ({
  run: async (feeds) => {
    const c = feeds.codes as T
    const n = c.dims[2]
    const codes = ids(c)
    calls.push([n])
    const out = new Float32Array(n * q.samplesPerFrame)
    for (let t = 0; t < n; t++) out.fill(codes[t] / 10_000, t * 1920, (t + 1) * 1920)
    return { audio: new T('float32', out, [1, 1, out.length]) }
  },
})

/** The tokenizer as the model's: the role (3 ids), the text's ids, the 5 of the end. */
const tokenize = (text: string) => {
  const body = text.replace('<|im_start|>assistant\n', '').replace(/<\|im_end\|>[\s\S]*$/, '')
  return [
    q.imStart,
    q.assistant,
    198,
    ...[...body].map((c) => 1_000 + c.charCodeAt(0)),
    q.imEnd,
    198,
    q.imStart,
    q.assistant,
    198,
  ]
}

describe('Qwen3-TTS: the prompt and the sampling (qwen-tts.ts)', () => {
  test("the codec prefix: think, think-bos, the language, think-eos, the speaker, pad, bos - 'auto' without a language", () => {
    assert.deepEqual(qwenCodecPrefix('ryan', 'en'), [
      q.think,
      q.thinkBos,
      QWEN_LANGUAGES.en,
      q.thinkEos,
      QWEN_SPEAKERS.ryan,
      q.codecPad,
      q.codecBos,
    ])
    assert.deepEqual(qwenCodecPrefix('ryan', undefined), [
      q.nothink,
      q.thinkBos,
      q.thinkEos,
      QWEN_SPEAKERS.ryan,
      q.codecPad,
      q.codecBos,
    ])
    // A dialect speaker reading Chinese (or a language not given) takes its dialect's id.
    assert.equal(qwenCodecPrefix('dylan', 'zh')[2], 2_074)
    assert.equal(qwenCodecPrefix('eric', undefined)[2], 2_062)
    assert.equal(qwenCodecPrefix('eric', 'en')[2], QWEN_LANGUAGES.en)
    assert.throws(() => qwenCodecPrefix('nobody', 'en'), /not a speaker/)
  })

  test("the prompt as the reference's non-streaming one: role, prefix over tts-pad / tts-bos, the text over codec pad, tts-pad over bos", () => {
    const prefix = qwenCodecPrefix('ryan', 'en')
    const rows = qwenPrompt([1, 2, 3], [10, 11], prefix)
    assert.deepEqual(rows, [
      [1, -1],
      [2, -1],
      [3, -1],
      [q.ttsPad, q.think],
      [q.ttsPad, q.thinkBos],
      [q.ttsPad, QWEN_LANGUAGES.en],
      [q.ttsPad, q.thinkEos],
      [q.ttsPad, QWEN_SPEAKERS.ryan],
      [q.ttsBos, q.codecPad],
      [10, q.codecPad],
      [11, q.codecPad],
      [q.ttsEos, q.codecPad],
      [q.ttsPad, q.codecBos],
    ])
  })

  test('the code predictor codebooks in the stacked table: 3072 + (j - 1) × 2048 + code', () => {
    assert.equal(codebookId(1, 0), 3_072)
    assert.equal(codebookId(1, 5), 3_077)
    assert.equal(codebookId(15, 2_047), 3_072 + 14 * 2_048 + 2_047)
  })

  test('sampling: masked ids never, the penalty on ids seen, then the top k', () => {
    const logits = Float32Array.from([1, 5, 4, -2, 0])
    // Masked: the best is not taken.
    assert.equal(
      sampleTopK(logits, 0, 5, { temperature: 1, topK: 1, masked: (id) => id === 1 }, () => 0),
      2,
    )
    // A positive logit divided by the penalty: 5 / 2 < 4.
    assert.equal(
      sampleTopK(
        logits,
        0,
        5,
        { temperature: 1, topK: 1, penalty: 2, seen: new Set([1]) },
        () => 0,
      ),
      2,
    )
    // A negative one multiplied: -2 × 3 = -6, under 0.
    assert.equal(
      sampleTopK(
        Float32Array.from([-2, -1]),
        0,
        2,
        { temperature: 1, topK: 1, penalty: 3, seen: new Set([1]) },
        () => 0,
      ),
      0,
    )
    // Only the k best are drawn from, by their softmax: the last of them for a draw near 1.
    assert.equal(
      sampleTopK(logits, 0, 5, { temperature: 1, topK: 2 }, () => 0.999999),
      2,
    )
    assert.equal(
      sampleTopK(logits, 0, 5, { temperature: 1, topK: 2 }, () => 0),
      1,
    )
    // A window of the logits: ids counted from its start.
    assert.equal(
      sampleTopK(logits, 2, 5, { temperature: 1, topK: 1 }, () => 0),
      0,
    )
    // A low temperature sharpens: near 1 the draw stays on the best.
    assert.equal(
      sampleTopK(logits, 0, 5, { temperature: 0.05, topK: 5 }, () => 0.99),
      1,
    )
    assert.throws(
      () => sampleTopK(logits, 0, 5, { temperature: 1, topK: 5, masked: () => true }, () => 0),
      /nothing to sample/,
    )
  })
})

describe('Qwen3-TTS: the loop on fake sessions', () => {
  /** The talker favours `frames[i]` at its i-th call (the stop code after them). */
  const run = async (codes0: number[], name = 'ryan', language: string | undefined = 'en') => {
    const textCalls: number[][] = []
    const codecCalls: number[][] = []
    const decodeCalls: number[][] = []
    const talker = cached(q.talkerLayers, q.talkerVocab, (i) => codes0[i] ?? q.codecEos)
    // The predictor favours code 7 + j for codebook j.
    let step = 0
    const predictor = cached(q.predictorLayers, 15 * q.codes, (call) => {
      void call
      const j = step++ % 15
      return j * q.codes + 7 + j
    })
    const sayer = loadQwenTts(
      ort,
      {
        text: table(textCalls),
        codec: table(codecCalls),
        talker: talker.session,
        predictor: predictor.session,
        decoder: decoder(decodeCalls),
      },
      tokenize,
      () => 0,
    )
    const out = await sayer.say('Hi', new Float32Array(0), language, name)
    return { out, talker, predictor, textCalls, codecCalls, decodeCalls }
  }

  test('the prompt once, then per frame: code 0 from the talker, codes 1-15 from a fresh predictor, the sum of their embeddings and tts-pad back in', async () => {
    const { out, talker, predictor, codecCalls, decodeCalls } = await run([100, 200])
    assert.equal(out.rate, 24_000)
    // Two frames, then the stop code: 2 × 1920 samples.
    assert.equal(out.audio.length, 2 * q.samplesPerFrame)
    assert.ok(Math.abs(out.audio[0] - 0.01) < 1e-6)
    assert.ok(Math.abs(out.audio[1920] - 0.02) < 1e-6)
    // The talker: the prompt's 3 + 6 + 2 + 1 + 1 rows, then one row a frame, its cache carried.
    assert.deepEqual(
      talker.calls.map((c) => [c.rows, c.past, c.mask]),
      [
        [13, 0, 13],
        [1, 13, 14],
        [1, 14, 15],
      ],
    )
    // The predictor: a fresh cache each frame - 2 rows (the hidden state, code 0), then 14 of one.
    assert.equal(predictor.calls.length, 2 * 15)
    for (let f = 0; f < 2; f++) {
      const calls = predictor.calls.slice(f * 15, (f + 1) * 15)
      assert.deepEqual(
        calls.map((c) => [c.rows, c.past]),
        [[2, 0], ...Array.from({ length: 14 }, (_, i) => [1, i + 2])],
      )
      // Its second row is code 0's embedding; the next inputs codebook j's (the stacked ids).
      assert.equal(calls[0].first, f === 0 ? 100 : 200)
      for (let j = 1; j < 15; j++) assert.equal(calls[j].first, codebookId(j, 7 + j - 1))
    }
    // The next talker input: tts-pad + code 0 + every codebook's embedding.
    const sum =
      q.ttsPad +
      100 +
      Array.from({ length: 15 }, (_, j) => codebookId(j + 1, 7 + j)).reduce((a, b) => a + b, 0)
    assert.equal(talker.calls[1].first, sum)
    // The 16 ids of a frame looked up together.
    assert.ok(codecCalls.some((c) => c.length === 16 && c[0] === 100 && c[1] === codebookId(1, 7)))
    assert.deepEqual(decodeCalls, [[2]])
  })

  test('no stop in the first two frames: the stop code is masked, the next best taken', async () => {
    // The talker favours the stop code at once: masked twice, so two frames of the best other id.
    const { out, talker } = await run([q.codecEos, q.codecEos])
    assert.equal(out.audio.length, 2 * q.samplesPerFrame)
    assert.equal(talker.calls.length, 3)
  })

  test('the control ids (2048 and up) are never a code', async () => {
    const { out } = await run([2_100, 300])
    // 2100 masked: the frame's code 0 is the best of 0-2047 (all 0 here: the first, 0).
    assert.equal(out.audio[0], 0)
  })

  test(`at most ${QWEN_MAX_FRAMES} frames a piece`, async () => {
    const { out } = await run(Array.from({ length: QWEN_MAX_FRAMES + 50 }, () => 5))
    assert.equal(out.audio.length, QWEN_MAX_FRAMES * q.samplesPerFrame)
  })

  test('a language it lacks: "auto" (no language id); a speaker it lacks: refused', async () => {
    const { codecCalls } = await run([1], 'ryan', 'sv')
    assert.deepEqual(codecCalls[0].slice(0, 3), [q.nothink, q.thinkBos, q.thinkEos])
    await assert.rejects(run([1], 'nobody'), /not a speaker/)
  })

  test('the role, the text and the end as the reference slices them', async () => {
    const { textCalls } = await run([1])
    // Role (3), tts-pad × 5, tts-bos, the text's 2 ids, tts-eos, tts-pad.
    assert.deepEqual(textCalls[0], [
      q.imStart,
      q.assistant,
      198,
      ...Array(5).fill(q.ttsPad),
      q.ttsBos,
      1_000 + 72,
      1_000 + 105,
      q.ttsEos,
      q.ttsPad,
    ])
  })

  test('the decoder in chunks of 300 frames, each after the first with 25 frames of context dropped', async () => {
    const calls: number[][] = []
    const frames = Array.from({ length: 650 }, (_, t) => Array.from({ length: 16 }, () => t))
    const audio = await decodeFrames(ort, decoder(calls), frames)
    assert.deepEqual(calls, [[QWEN_DECODE_CHUNK], [QWEN_DECODE_CHUNK + QWEN_DECODE_CONTEXT], [75]])
    assert.equal(audio.length, 650 * 1920)
    for (const t of [0, 299, 300, 301, 599, 600, 649])
      assert.ok(Math.abs(audio[t * 1920 + 5] - t / 10_000) < 1e-7, `frame ${t}`)
  })
})

describe('Qwen3-TTS 0.6B: the catalogue, a second repository, the worker', () => {
  const m = DEVICE_MODELS[QWEN]

  test('pinned, every file with its size and SHA-256, Apache-2.0, on WebGPU without shader-f16, a voice model', () => {
    assert.ok(DEVICE_TTS_MODELS.includes(QWEN))
    assert.equal(m.kind, 'speech')
    assert.equal(m.tts, 'qwen3')
    assert.equal(m.license, 'Apache-2.0')
    assert.equal(m.device, 'webgpu')
    assert.equal(m.f16, undefined)
    assert.equal(m.useRestrictions, undefined)
    assert.match(m.revision, /^[0-9a-f]{40}$/)
    assert.equal(modelBytes(QWEN), 689_921_163)
    for (const f of m.files) {
      assert.match(f.sha256, /^[0-9a-f]{64}$/)
      assert.equal(isModelFileUrl(m, modelFileUrl(m, f.path)), true, f.path)
    }
    // Every part one of its files.
    for (const path of Object.values(m.nemoParts ?? {}))
      assert.ok(
        m.files.some((f) => f.path === path),
        path,
      )
    for (const part of ['talker', 'predictor'])
      assert.ok(
        m.files.some((f) => f.path === `${m.nemoParts?.[part]}.data`),
        part,
      )
    // No buffer near WebGPU's or an ArrayBuffer's 2 GiB.
    assert.ok(Math.max(...m.files.map((f) => f.bytes)) < 512 * 1024 ** 2)
  })

  test('its voices are its speakers, its languages the ones it has ids for; the rest is not offered', () => {
    assert.deepEqual([...(m.voices ?? [])].sort(), Object.keys(QWEN_SPEAKERS).sort())
    assert.deepEqual([...(m.languages ?? [])].sort(), Object.keys(QWEN_LANGUAGES).sort())
    for (const v of m.voices ?? []) assert.ok(QWEN_SPEAKER_LANGUAGE[v], v)
    assert.equal(ttsSpeaks(QWEN, 'ru-RU'), true)
    assert.equal(ttsSpeaks(QWEN, 'he'), false)
  })

  test('shown only where WebGPU gives an adapter', () => {
    const base = { webAssembly: true, simd: true, worker: true, caches: true, ios: false }
    assert.equal(deviceFit(QWEN, { ...base, memoryGb: 8 }), 'no-webgpu')
    const gpu = { ...base, webgpu: true, f16: false, gpuBuffer: 4 * 1024 ** 3 }
    assert.equal(deviceFit(QWEN, { ...gpu, memoryGb: 8 }), 'ok')
    // Its graphics memory (1 GB) judged as a chat model's: not on a device of 1 GB.
    assert.equal(deviceFit(QWEN, { ...gpu, memoryGb: 1 }), 'too-big')
  })

  test('the speech decoder comes from the codec’s own repository, pinned and held to the same shape', () => {
    const dec = m.files.find((f) => f.path === 'tok_decoder_q4.onnx')
    assert.ok(dec?.from)
    assert.equal(dec.from.repo, 'danyalmalik/Qwen3-TTS-Tokenizer-12Hz-ONNX-WebGPU')
    assert.match(dec.from.revision, /^[0-9a-f]{40}$/)
    assert.equal(
      modelFileUrl(m, dec.path),
      `${MODEL_HOST}/${dec.from.repo}/resolve/${dec.from.revision}/tok_decoder_q4.onnx`,
    )
    assert.deepEqual(
      modelSources(m).map((s) => s.repo),
      [m.repo, dec.from.repo],
    )
    assert.deepEqual(modelPrefixes(m), [
      `${MODEL_HOST}/${m.repo}/resolve/`,
      `${MODEL_HOST}/${dec.from.repo}/resolve/`,
    ])
    // The file under the MODEL's repository is not its address.
    assert.equal(
      isModelFileUrl(m, `${MODEL_HOST}/${m.repo}/resolve/${m.revision}/tok_decoder_q4.onnx`),
      false,
    )
    // Another repository's file at a branch, or of a malformed name, is refused before a request.
    for (const from of [
      { repo: dec.from.repo, revision: 'main' },
      { repo: 'a/../b', revision: dec.from.revision },
      { repo: 'no-owner', revision: dec.from.revision },
    ]) {
      const bad: DeviceModel = {
        ...m,
        files: m.files.map((f) => (f.path === dec.path ? { ...f, from } : f)),
      }
      assert.equal(isModelFileUrl(bad, modelFileUrl(bad, dec.path)), false, from.repo)
    }
  })

  test('a download asks both repositories at their pinned commits only, and clears both of other revisions', async () => {
    const tiny: DeviceModel = {
      ...m,
      files: [
        { path: 'a.onnx', bytes: 3, sha256: sha(new Uint8Array([1, 2, 3])) },
        {
          path: 'b.onnx',
          bytes: 2,
          sha256: sha(new Uint8Array([4, 5])),
          from: { repo: 'other/codec', revision: 'b'.repeat(40) },
        },
      ],
    }
    const bodies = new Map([
      [modelFileUrl(tiny, 'a.onnx'), new Uint8Array([1, 2, 3])],
      [modelFileUrl(tiny, 'b.onnx'), new Uint8Array([4, 5])],
    ])
    const asked: string[] = []
    const kept = new Map<string, Response>([
      [`${MODEL_HOST}/${m.repo}/resolve/${'c'.repeat(40)}/a.onnx`, new Response('old')],
      [`${MODEL_HOST}/other/codec/resolve/${'d'.repeat(40)}/b.onnx`, new Response('old')],
      [`${MODEL_HOST}/someone/else/resolve/${'d'.repeat(40)}/x`, new Response('theirs')],
    ])
    const cache: ModelCache = {
      match: async (u) => kept.get(u)?.clone(),
      put: async (u, r) => void kept.set(u, new Response(await r.arrayBuffer())),
      keys: async () => [...kept.keys()],
      delete: async (u) => kept.delete(u),
    }
    await downloadModel(tiny, {
      consent: { model: tiny.id, bytes: 5 },
      fetch: async (url) => {
        asked.push(url)
        const r = new Response(bodies.get(url))
        Object.defineProperty(r, 'url', { value: url })
        return r
      },
      cache,
      signal: new AbortController().signal,
    })
    assert.deepEqual(asked, modelUrls(tiny))
    assert.deepEqual(
      [...kept.keys()].sort(),
      [...modelUrls(tiny), `${MODEL_HOST}/someone/else/resolve/${'d'.repeat(40)}/x`].sort(),
    )
    // Alone, the clearing too.
    kept.set(`${MODEL_HOST}/other/codec/resolve/${'e'.repeat(40)}/b.onnx`, new Response('old'))
    await clearOtherRevisions(tiny, cache)
    assert.equal(kept.size, 3)
    // A wrong byte from the second repository is refused like one from the first.
    kept.clear()
    await assert.rejects(
      downloadModel(tiny, {
        consent: { model: tiny.id, bytes: 5 },
        fetch: async (url) => {
          const r = new Response(
            url.includes('other/codec') ? new Uint8Array([4, 6]) : bodies.get(url),
          )
          Object.defineProperty(r, 'url', { value: url })
          return r
        },
        cache,
        signal: new AbortController().signal,
      }),
      (e: unknown) => e instanceof DownloadRefused && e.reason === 'hash',
    )
  })

  test("the worker: Qwen3-TTS's parts from the cache through the same builder as NeMo's, its tokenizer from its own file, its speakers in the model (no voice file)", () => {
    const w = src('device-models/worker-main.ts')
    assert.match(
      w,
      /if \(m\.tts === 'qwen3'\) \{\s+const \{ parts, bytes, ort, session \} = await ortPartsOf\(m\)/,
    )
    assert.match(w, /new tf\.PreTrainedTokenizer\(json, \{\}\)/)
    assert.match(
      w,
      /if \(!m\.voices\?\.includes\(voice\)\) throw new Missing\(\)\s+\/\/[^\n]*\n[^\n]*\n?\s*if \(m\.tts === 'qwen3'\) return new Float32Array\(0\)/,
    )
    // The client deletes every repository of a model.
    assert.match(src('device-models/client.ts'), /const prefixes = modelPrefixes\(id\)/)
  })
})
