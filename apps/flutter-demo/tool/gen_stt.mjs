// Writes what holds the demo's speech to text ON THIS DEVICE to the app's (transformers.js, which
// the app runs - from apps/app's node_modules):
//
// - test/fixtures/stt_mel.json: Whisper's log-mel features (WhisperFeatureExtractor: 80 slaney
//   mel bins, n_fft 400, hop 160, a periodic Hann window, reflect padding, log10 with the max - 8
//   floor) of synthetic signals built by a formula the test repeats - the filters and the features
//   at fixed points, each row's mean and the maximum;
// - with `--model <dir>` (a folder in the store's layout - huggingface.co/<repo>/resolve/<commit>/
//   - holding onnx-community/whisper-base and onnx-community/moonshine-base-ONNX at the app's pinned
//   revisions, every file checked by SHA-256 first): test/fixtures/stt_decode.json - the APP's
//   tokenizers on token sequences (Whisper's byte-level BPE and its chunk merging `_decode_asr`,
//   Moonshine's byte fallback), and, with `--audio <16 kHz mono 16-bit WAV>` too,
//   test/fixtures/stt_runs.json - the app's pipelines' tokens and text for that recording and for
//   it three times over (Whisper's 30-second windows with their 5-second strides), which the
//   real-model test holds the demo's to.
//
// `--check` fails when a file is stale. The model's fixtures are checked only with `--model`.
//
//   node apps/flutter-demo/tool/gen_stt.mjs [--check] [--model <dir> [--audio <wav>]] [--app <dir>]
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
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const CHECK = process.argv.includes('--check')
const arg = (name) => {
  const at = process.argv.indexOf(name)
  return at > 0 ? process.argv[at + 1] : null
}
const MODEL_DIR = arg('--model')
const AUDIO = arg('--audio')
const APP_DIR = arg('--app')
const here = (p) => fileURLToPath(new URL(p, import.meta.url))

const require = createRequire(join(APP_DIR ?? here('../../app/'), 'package.json'))
const tf = await import(require.resolve('@huggingface/transformers'))
tf.env.allowRemoteModels = false

const out = {}
const write = (file, value) => {
  const text = JSON.stringify(value, null, 1) + '\n'
  const path = here(`../test/fixtures/${file}`)
  if (CHECK) {
    if (!existsSync(path) || readFileSync(path, 'utf8') !== text) {
      console.error(`tool/gen_stt.mjs: test/fixtures/${file} is stale: run the tool`)
      process.exitCode = 1
    }
  } else {
    writeFileSync(path, text)
  }
  out[file] = text.length
}
const round = (x) => Number(x.toPrecision(9))

// ── the features ──

// The synthetic signals (the test builds the same, as Float32 samples).
export const signal = (n, kind) => {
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

const { WhisperFeatureExtractor } = tf
const fe = new WhisperFeatureExtractor({
  chunk_length: 30,
  feature_size: 80,
  hop_length: 160,
  n_fft: 400,
  n_samples: 480000,
  nb_max_frames: 3000,
  padding_side: 'right',
  padding_value: 0,
  return_attention_mask: false,
  sampling_rate: 16000,
})
const filters = fe.config.mel_filters
const filterPoints = []
for (let m = 0; m < 80; m += 7) for (let f = 0; f < 201; f += 5) filterPoints.push([m, f, round(filters[m][f])])
const signals = []
for (const [kind, n] of [
  ['tones', 16000 * 3],
  ['pulse', 16000 * 31],
  ['silence', 16000],
]) {
  const { input_features } = await fe(signal(n, kind))
  const data = input_features.data
  const [, rows, cols] = input_features.dims
  const means = []
  for (let r = 0; r < rows; r++) {
    let s = 0
    for (let c = 0; c < cols; c++) s += data[r * cols + c]
    means.push(round(s / cols))
  }
  const points = []
  for (let i = 0; i < data.length; i += 997) points.push([i, round(data[i])])
  let max = -Infinity
  for (const x of data) max = Math.max(max, x)
  signals.push({ kind, samples: n, dims: input_features.dims, max: round(max), means, points })
}
write('stt_mel.json', { filters: filterPoints, signals })

// ── the tokenizers and the runs (with the model) ──

// The two models, at the app's pinned revisions (their files and hashes: the demo's catalogue,
// lib/speech/stt_catalog.dart, which every file read here must match).
const MODELS = {
  whisper: { repo: 'onnx-community/whisper-base', revision: '27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c' },
  moonshine: { repo: 'onnx-community/moonshine-base-ONNX', revision: 'b1e9b6aae3c3c7298f10c3798393fdf38e8fbbad' },
}

if (MODEL_DIR) {
  const root = join(MODEL_DIR, 'huggingface.co')
  // Every file as the demo's catalogue pins it: the path and the SHA-256 on one entry.
  const catalog = readFileSync(here('../lib/speech/stt_catalog.dart'), 'utf8').replace(/\s+/g, ' ')
  for (const m of Object.values(MODELS)) {
    const dir = join(root, m.repo, 'resolve', m.revision)
    for (const path of ['config.json', 'generation_config.json', 'tokenizer.json']) {
      const got = createHash('sha256').update(readFileSync(join(dir, path))).digest('hex')
      if (!catalog.includes(`'${path}', `) || !catalog.includes(`'${got}'`)) {
        throw new Error(`${m.repo}/${path} is not the pinned file (${got})`)
      }
    }
  }
  // transformers.js reads <localModelPath>/<repo>/<file>: a temporary folder of links to each
  // revision's folder.
  const links = mkdtempSync(join(tmpdir(), 'gen-stt-'))
  process.on('exit', () => rmSync(links, { recursive: true, force: true }))
  tf.env.localModelPath = join(links, '/')
  const load = async (m) => {
    const link = join(links, m.repo)
    if (!existsSync(link)) {
      mkdirSync(dirname(link), { recursive: true })
      symlinkSync(join(root, m.repo, 'resolve', m.revision), link)
    }
    return { tokenizer: await tf.AutoTokenizer.from_pretrained(m.repo), local: m.repo }
  }
  const whisper = await load(MODELS.whisper)
  const moonshine = await load(MODELS.moonshine)
  const wt = whisper.tokenizer
  const enc = (t, s) => Array.from(t.encode(s, { add_special_tokens: false }))
  const wCases = []
  for (const text of [
    ' And so my fellow Americans, ask not what your country can do for you.',
    ' Привет, как дела? Всё хорошо.',
    " It's a test , isn't it ? Yes !",
    ' 日本語のテキストと emoji 🙂 together.',
    ' Ünïcödé — dashes – and “quotes”.',
  ]) {
    const ids = enc(wt, text)
    wCases.push({ ids, text: wt.decode(ids) })
    wCases.push({ ids: [50258, 50259, 50359, 50363, ...ids, 50257], text: wt.decode([50258, 50259, 50359, 50363, ...ids, 50257]) })
  }
  // A token cut in the middle of a character: what byte-level decoding makes of it.
  const cut = enc(wt, ' 🙂').slice(0, 1)
  wCases.push({ ids: cut, text: wt.decode(cut) })
  // The chunk merging (`_decode_asr`, no timestamps): overlapping windows, an empty one, one alone.
  const pre = [50258, 50259, 50359, 50363]
  const seqA = enc(wt, ' one two three four five six seven eight')
  const seqB = enc(wt, ' six seven eight nine ten eleven twelve')
  const seqC = enc(wt, ' eleven twelve thirteen fourteen')
  const asr = (chunks) =>
    wt._decode_asr(
      chunks.map(([tokens, stride]) => ({ tokens: [...pre, ...tokens, 50257], stride })),
      { time_precision: 0.02, return_timestamps: false, force_full_sequences: false },
    )[0]
  const merges = []
  for (const chunks of [
    [[seqA, [30, 0, 5]], [seqB, [30, 5, 5]], [seqC, [12, 5, 0]]],
    [[seqA, [30, 0, 5]], [[], [30, 5, 5]], [seqC, [12, 5, 0]]],
    [[[], [30, 0, 5]], [[], [12, 5, 0]]],
    [[seqA, [20, 0, 0]]],
    [[seqA, [30, 0, 5]], [enc(wt, ' completely different words here'), [12, 5, 0]]],
  ]) {
    merges.push({ chunks: chunks.map(([t, s]) => ({ tokens: [...pre, ...t, 50257], stride: s })), text: asr(chunks) })
  }
  const mt = moonshine.tokenizer
  const mCases = []
  for (const text of [
    'And so my fellow Americans ask not what your country can do for you',
    'Привет, мир — ünïcödé 🙂',
    '  leading spaces and trailing  ',
  ]) {
    const ids = enc(mt, text)
    mCases.push({ ids, text: mt.decode(ids, { skip_special_tokens: true }) })
    mCases.push({ ids: [1, ...ids, 2], text: mt.decode([1, ...ids, 2], { skip_special_tokens: true }) })
  }
  // Byte tokens that are not one whole character, and an added token in the middle.
  const bytes = mt.encode('🙂', { add_special_tokens: false })
  mCases.push({ ids: Array.from(bytes).slice(0, 2), text: mt.decode(Array.from(bytes).slice(0, 2), { skip_special_tokens: true }) })
  mCases.push({ ids: [1, 100, 32005, 200, 2], text: mt.decode([1, 100, 32005, 200, 2], { skip_special_tokens: true }) })
  // Each tokenizer.json cut to what the cases reach: the pieces of their ids, and the added tokens
  // among them (Whisper's specials and its first timestamp whole: the merging needs them).
  const cutTokenizer = (dir, ids, keep) => {
    const json = JSON.parse(readFileSync(join(dir, 'tokenizer.json'), 'utf8'))
    const vocab = {}
    for (const [piece, id] of Object.entries(json.model.vocab)) if (ids.has(id)) vocab[piece] = id
    return {
      model: { vocab },
      added_tokens: json.added_tokens
        .filter((t) => ids.has(t.id) || keep(t))
        .map(({ id, content, special }) => ({ id, content, special })),
    }
  }
  const idsOf = (cases) => new Set(cases.flatMap((c) => c.ids ?? c.chunks.flatMap((k) => k.tokens)))
  const dirOf = (m) => join(root, m.repo, 'resolve', m.revision)
  const tokenizers = {
    whisper: cutTokenizer(dirOf(MODELS.whisper), idsOf([...wCases, ...merges]), (t) => t.special || t.content === '<|0.00|>'),
    moonshine: cutTokenizer(dirOf(MODELS.moonshine), idsOf(mCases), () => false),
  }
  write('stt_decode.json', { tokenizers, whisper: wCases, merges, moonshine: mCases })

  if (AUDIO) {
    const wav = readFileSync(AUDIO)
    // Its samples from its `data` chunk (a header may carry other chunks first: ffmpeg's LIST).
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
    for (const [name, m, opts] of [
      ['whisper-base', MODELS.whisper, { task: 'transcribe', language: 'en', chunk_length_s: 30, stride_length_s: 5 }],
      ['moonshine-base', MODELS.moonshine, {}],
    ]) {
      const { local } = await load(m)
      const pipe = await tf.pipeline('automatic-speech-recognition', local, { dtype: 'q8', device: 'cpu' })
      const piece = async (samples) => {
        if (name.startsWith('moonshine')) {
          // The app gives Moonshine the recording in 30-second pieces (`piecesOf`), joined.
          const parts = []
          for (let at = 0; at < samples.length; at += 480000) {
            parts.push((await pipe(samples.subarray(at, at + 480000), opts)).text.trim())
          }
          return parts.filter(Boolean).join(' ')
        }
        return (await pipe(samples, opts)).text.trim()
      }
      runs[name] = { once: await piece(once), thrice: await piece(thrice) }
      await pipe.dispose()
    }
    write('stt_runs.json', runs)
  }
}

if (!CHECK) for (const [f, n] of Object.entries(out)) console.log(`test/fixtures/${f}: ${n} bytes`)
