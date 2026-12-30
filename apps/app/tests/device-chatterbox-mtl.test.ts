import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import {
  CBM,
  CBM_LANGUAGES,
  cbmMaxTokens,
  cbmPositions,
  cbmPrompt,
  cbmSample,
  chatterboxPunc,
  externalTable,
  loadChatterboxMtl,
} from '../src/device-models/chatterbox-mtl.ts'
import { isModelFileUrl } from '../src/device-models/download.ts'
import {
  DEVICE_CLONE_MODELS,
  DEVICE_MODELS,
  cloneLanguagesOf,
  cloneSpeaksIn,
  deviceCloneModelOf,
  modelBytes,
  modelFileUrl,
} from '../src/device-models/models.ts'
import type { Ort, OrtSession, OrtTensor } from '../src/device-models/nemo.ts'
import { readRequest } from '../src/device-models/protocol.ts'
import { byCloneLanguage, synthesizeOnDeviceWith } from '../src/agent/voice.ts'

const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

/**
 * Chatterbox Multilingual V3: your voice on this device in 20 languages, by the app's own loop
 * (`chatterbox-mtl.ts`) on onnxruntime-web itself. Here on fake sessions. The same loop ran on the
 * pinned weights in Node (onnxruntime-node, its CPU, 4 threads) on 2026-12-07 with the
 * repository's own reference clip: English, German, Russian and Spanish sentences, and Whisper base
 * transcribed English, German and Russian back word for word (Spanish and French with one or two
 * words misheard) - the PR says what.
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
const H = CBM.hidden
const MTL = 'chatterbox-mtl'

/** A protobuf varint and a length-delimited field, to write a tiny ONNX graph by hand. */
const varint = (n: number): number[] => {
  const out: number[] = []
  do {
    let b = n % 128
    n = Math.floor(n / 128)
    if (n > 0) b |= 128
    out.push(b)
  } while (n > 0)
  return out
}
const field = (num: number, bytes: number[]) => [
  ...varint(num * 8 + 2),
  ...varint(bytes.length),
  ...bytes,
]
const str = (s: string) => [...new TextEncoder().encode(s)]
const graphWith = (name: string, dims: number[], offset: number, length: number) => {
  const entry = (k: string, v: string) => field(13, [...field(1, str(k)), ...field(2, str(v))])
  const tensor = [
    ...dims.flatMap((d) => [...varint(8), ...varint(d)]),
    ...field(8, str(name)),
    ...entry('location', 'x.onnx_data'),
    ...entry('offset', String(offset)),
    ...entry('length', String(length)),
  ]
  const other = [...field(8, str('other')), ...entry('offset', '0')]
  return new Uint8Array(field(7, [...field(5, other), ...field(5, tensor)]))
}

describe('Chatterbox Multilingual: the prompt, the guidance, the table (chatterbox-mtl.ts)', () => {
  test("the reference's punctuation: a capital, single spaces, plain marks, an end mark", () => {
    assert.equal(chatterboxPunc('hello   there'), 'Hello there.')
    assert.equal(chatterboxPunc('Wait… what: no; yes — fine'), 'Wait,  what, no,  yes - fine.')
    assert.equal(chatterboxPunc('“Quoted” ‘text’!'), '"Quoted" \'text\'!')
    assert.equal(chatterboxPunc('Привет'), 'Привет.')
  })

  test('the prompt around the text: exaggeration, <s>, the text, </s>, two starts of speech; positions as the graph counts them', () => {
    const ids = cbmPrompt([708, 284])
    assert.deepEqual(ids, [6_563, 255, 708, 284, 0, 6_561, 6_561])
    assert.deepEqual(cbmPositions(ids), [0, 0, 1, 2, 3, 0, 0])
  })

  test('a table read out of the external data by its name in the graph', () => {
    const data = new Uint8Array(8 + 24)
    new Float32Array(data.buffer, 8, 6).set([1, 2, 3, 4, 5, 6])
    const t = externalTable(graphWith('pos', [2, 3], 8, 24), data, 'pos')
    assert.deepEqual([t.rows, t.width], [2, 3])
    assert.deepEqual([...t.row(1)], [4, 5, 6])
    assert.throws(() => t.row(2), /out of the table/)
    assert.throws(() => externalTable(graphWith('pos', [2, 3], 8, 24), data, 'nope'), /no table/)
    assert.throws(
      () => externalTable(graphWith('pos', [2, 3], 16, 24), data, 'pos'),
      /out of its data/,
    )
    assert.throws(
      () => externalTable(graphWith('pos', [2, 3], 8, 20), data, 'pos'),
      /out of its data/,
    )
  })

  test('the next token: guidance, the penalty on what was written, min-p; a token ruled out never drawn', () => {
    const o = { cfg: 0.5, penalty: 2, temperature: 1, minP: 0.05 }
    // Guidance: cond + 0.5 (cond - uncond) - the unconditional row pushes token 1 above token 0.
    assert.equal(
      cbmSample([3, 2.5], [3, -20], new Set(), () => 0, o),
      1,
    )
    // The penalty: token 0 written before, 30 / 2 < 20 (a draw of 0 takes the first token kept).
    assert.equal(
      cbmSample([30, 20], [30, 20], new Set([0]), () => 0, o),
      1,
    )
    // A negative one multiplied: -10 × 2 < -14.
    assert.equal(
      cbmSample([-10, -14], [-10, -14], new Set([0]), () => 0, o),
      1,
    )
    // min-p: under 5 % of the best's probability, never drawn - even for a draw near 1.
    assert.equal(
      cbmSample([10, 0], [10, 0], new Set(), () => 0.999_999, o),
      0,
    )
    // -Infinity in both rows (NaN in the guidance) is left out.
    assert.equal(
      cbmSample([-Infinity, 1], [-Infinity, 1], new Set(), () => 0, o),
      1,
    )
    // NaN in the guidance is never drawn, and does not spoil the draw of the others.
    assert.equal(
      cbmSample([NaN, 1, 1], [NaN, 1, 1], new Set(), () => 0.99, o),
      2,
    )
    assert.throws(() => cbmSample([NaN], [NaN], new Set(), () => 0, o), /nothing to sample/)
  })

  test('its settings: guidance 0.5, temperature 0.8, min-p 0.05, the penalty the ONNX card validated (1.2)', () => {
    assert.deepEqual([CBM.cfg, CBM.temperature, CBM.minP, CBM.penalty], [0.5, 0.8, 0.05, 1.2])
    assert.equal(cbmMaxTokens(0), 60)
    assert.equal(cbmMaxTokens(100), 460)
    assert.equal(cbmMaxTokens(10_000), 1_000)
  })
})

describe('Chatterbox Multilingual: the loop on fake sessions', () => {
  const run = async (script: number[], language = 'fr', text = 'Salut') => {
    const lmCalls: { rows: number; batch: number; past: number; mask: number; e: Float32Array }[] =
      []
    const embedCalls: { ids: number[]; pos: number[] }[] = []
    let decoderTokens: number[] = []
    const V = CBM.vocab
    const s = {
      speech: {
        run: async () => ({
          audio_features: new T('float32', new Float32Array(2 * H).fill(9), [1, 2, H]),
          audio_tokens: new T('int64', BigInt64Array.of(11n, 12n), [1, 2]),
          speaker_embeddings: new T('float32', new Float32Array(192), [1, 192]),
          speaker_features: new T('float32', new Float32Array(80), [1, 1, 80]),
        }),
      } as OrtSession,
      embed: {
        run: async (f: Record<string, unknown>) => {
          const ids = [...((f.input_ids as T).data as BigInt64Array)].map(Number)
          const pos = [...((f.position_ids as T).data as BigInt64Array)].map(Number)
          embedCalls.push({ ids, pos })
          const out = new Float32Array(ids.length * H)
          ids.forEach((id, r) => out.fill(id, r * H, (r + 1) * H))
          return { inputs_embeds: new T('float32', out, [...(f.input_ids as T).dims, H]) }
        },
      } as OrtSession,
      lm: {
        run: async (f: Record<string, unknown>) => {
          const e = f.inputs_embeds as T
          const [batch, rows] = e.dims
          lmCalls.push({
            rows,
            batch,
            past: (f['past_key_values.0.key'] as T).dims[2],
            mask: (f.attention_mask as T).dims[1],
            e: e.data as Float32Array,
          })
          const logits = new Float32Array(batch * rows * V)
          const want = script[lmCalls.length - 1] ?? CBM.stopSpeech
          for (let b = 0; b < batch; b++) logits[(b * rows + rows - 1) * V + want] = 50
          const out: Record<string, OrtTensor> = {
            logits: new T('float32', logits, [batch, rows, V]),
          }
          for (let l = 0; l < CBM.layers; l++)
            for (const kv of ['key', 'value'])
              out[`present.${l}.${kv}`] = new T('float32', new Float32Array(0), [2, 16, 0, 64])
          return out
        },
      } as OrtSession,
      decoder: {
        run: async (f: Record<string, unknown>) => {
          decoderTokens = [...((f.speech_tokens as T).data as BigInt64Array)].map(Number)
          return {
            waveform: new T('float32', new Float32Array(decoderTokens.length * 960).fill(0.5), [
              1,
              decoderTokens.length * 960,
            ]),
          }
        },
      } as OrtSession,
    }
    const m = loadChatterboxMtl(
      ort,
      s,
      (t) => [...t].map((c) => c.charCodeAt(0) % 200),
      (p) => new Float32Array(H).fill(-p - 1),
      () => 0,
    )
    const voice = await m.voice(new Float32Array(24_000))
    const audio = await m.speak(text, language, voice)
    return { audio, lmCalls, embedCalls, decoderTokens }
  }

  test('one batch of two rows - the conditional and the unconditional, whose text is zero but for its positions; tokens until the stop', async () => {
    const { audio, lmCalls, embedCalls, decoderTokens } = await run([100, 200])
    const ids = embedCalls[0].ids
    assert.deepEqual(ids.slice(0, 2), [CBM.exaggerationToken, CBM.bos])
    assert.deepEqual(ids.slice(-3), [CBM.eos, CBM.startSpeech, CBM.startSpeech])
    const prefill = lmCalls[0]
    assert.equal(prefill.batch, 2)
    const len = 2 + ids.length
    assert.equal(prefill.rows, len)
    // Row 0: the clip's conditioning, then the prompt's embeddings; row 1 the same conditioning,
    // the text as its positions only, the exaggeration and the starts of speech as they are.
    const at = (b: number, r: number) => prefill.e[(b * len + r) * H]
    assert.equal(at(0, 0), 9)
    assert.equal(at(1, 1), 9)
    const pos = cbmPositions(ids)
    ids.forEach((id, k) => {
      assert.equal(at(0, 2 + k), id)
      assert.equal(at(1, 2 + k), id >= CBM.startSpeech ? id : -pos[k] - 1, `${k}`)
    })
    // Then one token a step, both rows, its position after the starts of speech, the cache carried.
    assert.deepEqual(
      embedCalls.slice(1).map((c) => [c.ids, c.pos]),
      [
        [
          [100, 100],
          [1, 1],
        ],
        [
          [200, 200],
          [2, 2],
        ],
      ],
    )
    assert.deepEqual(
      lmCalls.slice(1).map((c) => [c.rows, c.batch, c.mask]),
      [
        [1, 2, len + 1],
        [1, 2, len + 2],
      ],
    )
    // The decoder: the clip's tokens, then the new ones; the last token's samples dropped.
    assert.deepEqual(decoderTokens, [11, 12, 100, 200])
    assert.equal(audio.length, 3 * 960)
  })

  test(`at most ${cbmMaxTokens(5)} tokens for five characters`, async () => {
    const { decoderTokens } = await run(Array.from({ length: 500 }, () => 7))
    assert.equal(decoderTokens.length, 2 + cbmMaxTokens(5))
  })

  test('a language it does not read is refused; no speech at all is a failure', async () => {
    await assert.rejects(run([1], 'he'), /not a language/)
    await assert.rejects(run([1], 'zh'), /not a language/)
    await assert.rejects(run([], 'fr'), /no speech/)
  })
})

describe('Chatterbox Multilingual: the catalogue, the choice, the worker, the page', () => {
  const m = DEVICE_MODELS[MTL]

  test('pinned, every file with its size and SHA-256, MIT, on WebGPU without 16-bit math; a third choice of your voice', () => {
    assert.ok(DEVICE_CLONE_MODELS.includes(MTL))
    assert.equal(deviceCloneModelOf(MTL), MTL)
    assert.equal(m.kind, 'speech')
    assert.equal(m.clone, 'mtl')
    assert.equal(m.tts, undefined)
    assert.equal(m.license, 'MIT')
    assert.equal(m.device, 'webgpu')
    assert.equal(m.f16, undefined)
    assert.equal(modelBytes(MTL), 1_555_570_932)
    for (const f of m.files) {
      assert.match(f.sha256, /^[0-9a-f]{64}$/)
      assert.equal(isModelFileUrl(m, modelFileUrl(m, f.path)), true, f.path)
      assert.ok(f.bytes < 1024 ** 3, f.path)
    }
    for (const [part, path] of Object.entries(m.nemoParts ?? {})) {
      assert.ok(
        m.files.some((f) => f.path === path),
        path,
      )
      if (part !== 'tokenizer')
        assert.ok(
          m.files.some((f) => f.path === `${path}_data`),
          part,
        )
    }
  })

  test('its languages: the twenty that need no front-end - never Hebrew, Chinese or Japanese', () => {
    assert.deepEqual([...(m.languages ?? [])], [...CBM_LANGUAGES])
    for (const no of ['he', 'zh', 'ja']) assert.ok(!m.languages?.includes(no), no)
    assert.deepEqual(cloneLanguagesOf('chatterbox'), ['en'])
    assert.equal(cloneSpeaksIn(MTL, 'fr-CA'), true)
    assert.equal(cloneSpeaksIn(MTL, 'he'), false)
    assert.equal(cloneSpeaksIn('chatterbox-turbo', 'fr'), false)
  })

  test('the worker: its own loop from its parts in the cache, only when kept; the text positions from its graph; transformers.js’ speaker refuses it', () => {
    const w = src('device-models/worker-main.ts')
    const mtl = w.slice(w.indexOf('const mtlOf'), w.indexOf('const sayers'))
    assert.match(mtl, /if \(m\.kind !== 'speech' \|\| m\.clone !== 'mtl'\) throw new Missing\(\)/)
    assert.ok(mtl.indexOf('modelKept') < mtl.indexOf('loadRuntime'))
    assert.match(mtl, /'text_pos_emb\.weight'/)
    assert.match(w, /if \(m\.kind !== 'speech' \|\| m\.tts \|\| m\.clone\) throw new Missing\(\)/)
    assert.match(w, /if \(req\.op === 'speak' && DEVICE_MODELS\[req\.model\]\.clone === 'mtl'\)/)
    assert.match(w, /\[`\$\{path\}\.data`, `\$\{path\}_data`\]/)
  })

  test('a request names the piece’s language only as two letters', () => {
    const ok = {
      rid: 1,
      op: 'speak',
      model: MTL,
      text: 'Salut',
      clip: new Float32Array(10),
      voice: 'Me',
    }
    assert.equal((readRequest({ ...ok, language: 'fr' }) as { language?: string }).language, 'fr')
    assert.equal(
      (readRequest({ ...ok, language: 'fr-CA' }) as { language?: string }).language,
      undefined,
    )
    assert.equal((readRequest({ ...ok, language: 7 }) as { language?: string }).language, undefined)
  })

  test('the page: the cloned voice reads what its model speaks, told the language; the rest the device’s voice', async () => {
    const used: string[] = []
    let said = 0
    const speaker = (who: string) => () => {
      used.push(who)
      return { pause() {}, resume() {}, stop() {}, done: Promise.resolve() }
    }
    const read = byCloneLanguage(
      speaker('clone'),
      speaker('device'),
      'en',
      () => said++,
      (l) => cloneSpeaksIn(MTL, l),
    )
    read('Guten Tag, wie geht es dir heute?', { onState() {} })
    read('שלום, מה שלומך היום?', { onState() {} })
    assert.deepEqual(used, ['clone', 'device'])
    assert.equal(said, 1)
    const langs: (string | undefined)[] = []
    const synth = synthesizeOnDeviceWith('Me', {
      t: ((k: string) => k) as never,
      clip: async () => new Float32Array(10),
      language: () => 'de',
      speak: async (_t, _v, _s, language) => {
        langs.push(language)
        return new Float32Array(4)
      },
    })
    await synth('Guten Tag.', { signal: new AbortController().signal } as never)
    assert.deepEqual(langs, ['de'])
    assert.match(src('ui/ChatScreen.tsx'), /deviceSpeakerOf\(reading, \{/)
    const speakers = src('agent/speaker.ts')
    assert.match(speakers, /\(lang\) => cloneSpeaksIn\(reading\.model, lang\)/)
    assert.match(speakers, /speakBoundMs\(text\.length\),\s+language,/)
  })

  test('Settings: its consent and lead name no single language', () => {
    const ui = src('ui/settings/DeviceModel.tsx')
    assert.match(ui, /m\.clone === 'mtl'\s+\? 'od\.consentSpeechMany'/)
    assert.match(ui, /model\.kind === 'transcription' \|\| model\.tts \|\| model\.clone/)
    assert.match(
      src('ui/settings/DeviceVoices.tsx'),
      /DEVICE_MODELS\[model\]\.clone \? 'dv\.leadMany' : 'dv\.lead'/,
    )
  })
})
