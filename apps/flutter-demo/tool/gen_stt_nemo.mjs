// Writes what holds the demo's NVIDIA speech models ON THIS DEVICE to the app's own code - the
// app's `src/device-models/nemo.ts` (imported as it is: Node strips its types) and transformers.js
// (from apps/app's node_modules), which the app runs:
//
// - test/fixtures/stt_nemo.json: NeMo's 128-band log-mel features as the app makes them for
//   Canary (normalised) and Nemotron (not normalised, its own log guard) - `nemoFeatures` - and
//   Parakeet CTC's (transformers.js' `ParakeetFeatureExtractor` with that model's
//   preprocessor_config.json) of the synthetic signals `tool/gen_stt.mjs` builds (the test builds
//   the same): each band's mean and the values at fixed points;
// - with `--model <dir>` (a folder in the store's layout - huggingface.co/<repo>/resolve/<commit>/ -
//   holding the four models at the app's pinned revisions, every small file checked by SHA-256
//   against the demo's catalogue first): test/fixtures/stt_nemo_decode.json - the app's `nemoText`
//   on Parakeet TDT's, Canary's and Nemotron's `vocab.txt` and transformers.js' tokenizer on
//   Parakeet CTC's `tokenizer.json`, on token sequences (each vocabulary cut to what they reach);
//   and, with `--audio <16 kHz mono 16-bit WAV>` too, test/fixtures/stt_nemo_runs.json - the app's
//   transcribers' text for that recording and for it three times over (30-second pieces), the
//   graphs run by onnxruntime-node (the app's onnxruntime-web's native sibling), which the
//   real-model test holds the demo's to.
//
// `--check` fails when a file is stale. The model's fixtures are checked only with `--model`.
//
//   node --experimental-strip-types apps/flutter-demo/tool/gen_stt_nemo.mjs [--check]
//     [--model <dir> [--audio <wav>]] [--app <dir>]
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const CHECK = process.argv.includes('--check')
const arg = (name) => {
  const at = process.argv.indexOf(name)
  return at > 0 ? process.argv[at + 1] : null
}
const MODEL_DIR = arg('--model')
const AUDIO = arg('--audio')
const APP_DIR = arg('--app') ?? fileURLToPath(new URL('../../app/', import.meta.url))
const here = (p) => fileURLToPath(new URL(p, import.meta.url))

// The app's own code: its NeMo module (from this tree) and its transformers.js.
const nemo = await import(pathToFileURL(here('../../app/src/device-models/nemo.ts')).href)
const require = createRequire(join(APP_DIR, 'package.json'))
const tf = await import(require.resolve('@huggingface/transformers'))
tf.env.allowRemoteModels = false

const out = {}
const write = (file, value) => {
  const text = JSON.stringify(value, null, 1) + '\n'
  const path = here(`../test/fixtures/${file}`)
  if (CHECK) {
    if (!existsSync(path) || readFileSync(path, 'utf8') !== text) {
      console.error(`tool/gen_stt_nemo.mjs: test/fixtures/${file} is stale: run the tool`)
      process.exitCode = 1
    }
  } else {
    writeFileSync(path, text)
  }
  out[file] = text.length
}
const round = (x) => Number(x.toPrecision(7))

// ── the features ──

// The synthetic signals of tool/gen_stt.mjs (the tests build the same, as Float32 samples).
const signal = (n, kind) => {
  const s = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const t = i / 16000
    s[i] =
      kind === 'tones'
        ? 0.3 * Math.sin(2 * Math.PI * 440 * t) + 0.2 * Math.sin(2 * Math.PI * (300 + 900 * t) * t)
        : kind === 'pulse'
          ? (i % 4000 < 40 ? 0.8 : 0) + 0.05 * Math.sin(2 * Math.PI * 3000 * t)
          : 0
  }
  return s
}

const SIGNALS = [
  ['tones', 16000 * 3],
  ['pulse', 16000 * 5 + 77],
  ['silence', 16000],
]

// Channels first ([bands][frames]) or time first ([frames][bands]): each band's mean over
// `valid` frames, and every 997th value.
const summary = (data, bands, frames, timeFirst, valid = frames) => {
  const at = (b, t) => (timeFirst ? data[t * bands + b] : data[b * frames + t])
  const means = []
  for (let b = 0; b < bands; b++) {
    let s = 0
    for (let t = 0; t < valid; t++) s += at(b, t)
    means.push(round(s / Math.max(1, valid)))
  }
  const points = []
  for (let i = 0; i < data.length; i += 997) points.push([i, round(data[i])])
  return { frames, means, points }
}

// Parakeet CTC's preprocessor_config.json at the app's pinned revision (checked against the file
// with --model).
const CTC_CONFIG = {
  feature_extractor_type: 'ParakeetFeatureExtractor',
  feature_size: 80,
  hop_length: 160,
  n_fft: 512,
  padding_side: 'right',
  padding_value: 0.0,
  preemphasis: 0.97,
  processor_class: 'ParakeetProcessor',
  return_attention_mask: true,
  sampling_rate: 16000,
  win_length: 400,
}
// A copy: the extractor adds its mel filters to the object it is given.
const ctc = new tf.ParakeetFeatureExtractor({ ...CTC_CONFIG })

const features = []
for (const [kind, n] of SIGNALS) {
  const s = signal(n, kind)
  const canary = nemo.nemoFeatures(s)
  const nemotron = nemo.nemoFeatures(s, { normalize: false, logGuard: nemo.NEMOTRON.logGuard })
  const { input_features, attention_mask } = await ctc(s)
  const [, frames, bands] = input_features.dims
  const valid = Array.from(attention_mask.data).filter((x) => Number(x) === 1).length
  features.push({
    kind,
    samples: n,
    canary: summary(canary.data, 128, canary.frames, false),
    nemotron: summary(nemotron.data, 128, nemotron.frames, false),
    ctc: { valid, ...summary(input_features.data, bands, frames, true, valid) },
  })
}
write('stt_nemo.json', { features })

// ── the vocabularies and the runs (with the models) ──

// The four models, at the app's pinned revisions (their files and hashes: the demo's catalogue,
// lib/speech/stt_catalog.dart, which every small file read here must match).
const MODELS = {
  'parakeet-ctc-0.6b': {
    repo: 'onnx-community/parakeet-ctc-0.6b-ONNX',
    revision: '7df2cab7aed886b8b7f80d68a8214007e4847601',
    texts: ['preprocessor_config.json', 'tokenizer.json'],
  },
  'parakeet-tdt-0.6b-v3': {
    repo: 'istupakov/parakeet-tdt-0.6b-v3-onnx',
    revision: '8f23f0c03c8761650bdb5b40aaf3e40d2c15f1ce',
    texts: ['vocab.txt'],
    parts: {
      preprocessor: 'nemo128.onnx',
      encoder: 'encoder-model.int8.onnx',
      decoder_joint: 'decoder_joint-model.int8.onnx',
    },
  },
  'canary-1b-v2': {
    repo: 'istupakov/canary-1b-v2-onnx',
    revision: '5ebc1520cef7b6b318b3526ad17adbfe00bc1bfc',
    texts: ['vocab.txt'],
    parts: { encoder: 'encoder-model.int8.onnx', decoder: 'decoder-model.int8.onnx' },
  },
  'nemotron-3.5-asr': {
    repo: 'jeffpeng3/nemotron-3.5-asr-streaming-0.6b-onnx-int4-dynamic',
    revision: '7382e961eed43484294a5479e6e341d6ae8ce386',
    texts: ['vocab.txt'],
    parts: { encoder: 'encoder.onnx', decoder: 'decoder.onnx', joint: 'joint.onnx' },
  },
}

if (MODEL_DIR) {
  const root = join(MODEL_DIR, 'huggingface.co')
  const dirOf = (m) => join(root, m.repo, 'resolve', m.revision)
  const catalog = readFileSync(here('../lib/speech/stt_catalog.dart'), 'utf8').replace(/\s+/g, ' ')
  for (const m of Object.values(MODELS)) {
    if (!catalog.includes(`'${m.repo}'`) || !catalog.includes(`'${m.revision}'`)) {
      throw new Error(`${m.repo} at ${m.revision} is not in the catalogue`)
    }
    for (const path of m.texts) {
      const got = createHash('sha256').update(readFileSync(join(dirOf(m), path))).digest('hex')
      if (!catalog.includes(`'${got}'`)) throw new Error(`${m.repo}/${path} is not the pinned file`)
    }
  }
  const ctcModel = MODELS['parakeet-ctc-0.6b']
  const ctcDir = dirOf(ctcModel)
  // transformers.js reads <localModelPath>/<repo>/<file>: a temporary folder with a link to the
  // revision's folder.
  const links = mkdtempSync(join(tmpdir(), 'gen-stt-nemo-'))
  process.on('exit', () => rmSync(links, { recursive: true, force: true }))
  tf.env.localModelPath = join(links, '/')
  mkdirSync(dirname(join(links, ctcModel.repo)), { recursive: true })
  symlinkSync(ctcDir, join(links, ctcModel.repo))
  const config = JSON.parse(readFileSync(join(ctcDir, 'preprocessor_config.json'), 'utf8'))
  if (JSON.stringify(config) !== JSON.stringify(CTC_CONFIG)) throw new Error('CTC_CONFIG differs')

  // The NeMo vocabularies: each case's ids through the app's nemoText, the vocabulary cut to them
  // (the other ids empty - what nemoText reads of them is their absence).
  const vocabs = {}
  const nemoCases = {}
  for (const id of ['parakeet-tdt-0.6b-v3', 'canary-1b-v2', 'nemotron-3.5-asr']) {
    const text = readFileSync(join(dirOf(MODELS[id]), 'vocab.txt'), 'utf8')
    const vocab = nemo.nemoVocab(text)
    const ids = (pieces) => pieces.map((p) => vocab.indexOf(p)).filter((i) => i >= 0)
    const sample = (from, n) => Array.from({ length: n }, (_, k) => (from + k * 37) % vocab.length)
    const cases = [
      sample(5, 12),
      sample(900, 20),
      sample(vocab.length - 30, 25),
      [...sample(40, 6), vocab.length - 1, ...sample(77, 6)],
      ids(['▁And', '▁so', ',', '▁my', '▁fellow', '▁Americans']),
      ids(['<|en|>', '▁ask', '▁not', '<|endoftext|>', '<en-US>', '▁what']),
    ].map((c) => ({ ids: c, text: nemo.nemoText(vocab, c) }))
    const used = new Set(cases.flatMap((c) => c.ids))
    vocabs[id] = { size: vocab.length, pieces: Object.fromEntries([...used].map((i) => [i, vocab[i]])) }
    nemoCases[id] = cases
  }

  // Parakeet CTC's tokenizer as the pipeline decodes (`skip_special_tokens: true`, trimmed by the
  // pipeline - the test trims too): per-frame argmax ids, repeats and the pad (= blank) as they come.
  const tjson = JSON.parse(readFileSync(join(ctcDir, 'tokenizer.json'), 'utf8'))
  const tokenizer = await tf.AutoTokenizer.from_pretrained(ctcModel.repo)
  const enc = (s) => Array.from(tokenizer.encode(s, { add_special_tokens: false }))
  const ctcCases = []
  for (const s of [
    'and so my fellow americans ask not what your country can do for you',
    'Hello, World! 123 — ünïcödé',
    '  spaces  around  ',
  ]) {
    const ids = enc(s)
    ctcCases.push({ ids, text: tokenizer.decode(ids, { skip_special_tokens: true }) })
    // As frames: each id twice, the pad between words.
    const frames = ids.flatMap((i) => [i, i, 1024])
    ctcCases.push({ ids: frames, text: tokenizer.decode(frames, { skip_special_tokens: true }) })
  }
  ctcCases.push({ ids: [0, 5, 1024, 0, 9], text: tokenizer.decode([0, 5, 1024, 0, 9], { skip_special_tokens: true }) })
  const ctcUsed = new Set(ctcCases.flatMap((c) => c.ids))
  const ctcTokenizer = {
    model: {
      ...tjson.model,
      vocab: Object.fromEntries(Object.entries(tjson.model.vocab).filter(([, i]) => ctcUsed.has(i))),
      merges: [],
    },
    added_tokens: tjson.added_tokens,
    decoder: tjson.decoder,
  }
  write('stt_nemo_decode.json', { vocabs, nemo: nemoCases, ctcTokenizer, ctc: ctcCases })

  if (AUDIO) {
    const wav = readFileSync(AUDIO)
    let at = 12
    while (at + 8 <= wav.length && wav.toString('latin1', at, at + 4) !== 'data') {
      at += 8 + wav.readUInt32LE(at + 4)
    }
    if (wav.readUInt16LE(20) !== 1 || wav.readUInt16LE(22) !== 1 || wav.readUInt32LE(24) !== 16000 || wav.readUInt16LE(34) !== 16) {
      throw new Error('--audio must be 16 kHz mono 16-bit PCM')
    }
    const length = Math.min(wav.readUInt32LE(at + 4), wav.length - at - 8)
    const pcm = new Int16Array(wav.buffer.slice(wav.byteOffset + at + 8, wav.byteOffset + at + 8 + (length & ~1)))
    const once = Float32Array.from(pcm, (v) => v / 32768)
    const thrice = new Float32Array(once.length * 3)
    for (let k = 0; k < 3; k++) thrice.set(once, k * once.length)
    const runs = { audio: { bytes: wav.length, sha256: createHash('sha256').update(wav).digest('hex') } }

    // Parakeet CTC: the app's pipeline (transformers.js), given 30-second pieces, joined.
    {
      const pipe = await tf.pipeline('automatic-speech-recognition', ctcModel.repo, {
        dtype: 'q8',
        device: 'cpu',
      })
      const piece = async (samples) => {
        const parts = []
        for (let at = 0; at < samples.length; at += 480000) {
          parts.push((await pipe(samples.subarray(at, at + 480000))).text.trim())
        }
        return parts.filter(Boolean).join(' ')
      }
      runs['parakeet-ctc-0.6b'] = { once: await piece(once), thrice: await piece(thrice) }
      await pipe.dispose()
    }

    // The others: the app's loaders over onnxruntime-node sessions of the pinned graphs.
    // onnxruntime-node: transformers.js' own (the app's dependency's), the same native runtime its
    // pipeline ran above.
    const ort = await import(
      createRequire(require.resolve('@huggingface/transformers')).resolve('onnxruntime-node')
    )
    const sessionsOf = async (m) => {
      const s = {}
      for (const [part, path] of Object.entries(m.parts)) {
        s[part] = await ort.InferenceSession.create(join(dirOf(m), path), { intraOpNumThreads: 4 })
      }
      return s
    }
    for (const [id, load] of [
      ['parakeet-tdt-0.6b-v3', nemo.loadTdt],
      ['canary-1b-v2', nemo.loadCanary],
      ['nemotron-3.5-asr', nemo.loadNemotron],
    ]) {
      const m = MODELS[id]
      const vocab = nemo.nemoVocab(readFileSync(join(dirOf(m), 'vocab.txt'), 'utf8'))
      const t = load(ort, await sessionsOf(m), vocab)
      runs[id] = { once: await t.run(once, 'en'), thrice: await t.run(thrice, 'en') }
      await t.dispose()
    }
    write('stt_nemo_runs.json', runs)
  }
}

if (!CHECK) for (const [f, n] of Object.entries(out)) console.log(`test/fixtures/${f}: ${n} bytes`)
