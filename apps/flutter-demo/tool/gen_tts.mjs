// Writes what holds the demo's reading aloud ON THIS DEVICE to the app's (the app's own code and
// packages - from apps/app's node_modules: misaki-js 0.2.0, transformers.js, and the app's
// adapters `src/device-models/{tts,kitten,phonon}.ts` - Supertonic and Kokoro through `tts.ts`):
//
// - assets/g2p/spacy-tokenizer.json.gz and assets/g2p/tagger.json.gz: misaki-js' tokenizer rules
//   (spaCy's, MIT) and tagger (Apache-2.0), gzipped - the part of the phonemes no Hugging Face
//   repository has, so the demo carries it (each checked by its SHA-256 here);
// - test/fixtures/tts_g2p.json: misaki-js on a corpus of English, in both accents - the text after
//   its normalizer, the tokens, the tags and the phonemes;
// - test/fixtures/tts_phonon_text.json: Phonon's normalizer (the rules of its tokenizer.json, which
//   are copied into the fixture) - each rule's regular expression as the tokenizers library
//   rewrites it for JavaScript, and the text after it for the corpus;
// - with `--model <dir>` (a folder in the store's layout - huggingface.co/<repo>/resolve/<commit>/
//   - holding the four models at the app's pinned revisions, each file used checked by SHA-256):
//   test/fixtures/tts_tokens.json (Kokoro's and Kitten's ids of the corpus's phonemes with their
//   vocabularies, Phonon's ids of the corpus, Supertonic's tokenizer and its ids of the corpus and
//   of texts in other languages, each in its tag) and test/fixtures/tts_runs.json - the APP's
//   adapters on onnxruntime-node for a few sentences and voices (Phonon with a seeded random,
//   Supertonic with transformers.js' own random seeded before each piece): each
//   output's length, its RMS and samples at fixed points, which the real-model test holds the
//   demo's to.
//
// `--check` fails when a file is stale. The model's fixtures are checked only with `--model`.
//
//   node --experimental-strip-types apps/flutter-demo/tool/gen_tts.mjs [--check] [--model <dir>]
//     [--app <dir>]
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'

const CHECK = process.argv.includes('--check')
const arg = (name) => {
  const at = process.argv.indexOf(name)
  return at > 0 ? process.argv[at + 1] : null
}
const MODEL_DIR = arg('--model')
const APP_DIR = arg('--app') ?? fileURLToPath(new URL('../../app/', import.meta.url))
const here = (p) => fileURLToPath(new URL(p, import.meta.url))
const sha = (b) => createHash('sha256').update(b).digest('hex')

const require = createRequire(join(APP_DIR, 'package.json'))
const misakiDir = dirname(require.resolve('misaki-js/data/tagger.json'))
const { createEnglishG2P, createTokenizer, createTagger, normalize } = await import(
  pathToFileURL(require.resolve('misaki-js')).href
)

const stale = (what) => {
  console.error(`tool/gen_tts.mjs: ${what} is stale: run the tool`)
  process.exitCode = 1
}
const write = (file, value) => {
  const text = JSON.stringify(value, null, 1) + '\n'
  const path = here(`../test/fixtures/${file}`)
  if (CHECK) {
    if (!existsSync(path) || readFileSync(path, 'utf8') !== text) stale(`test/fixtures/${file}`)
  } else writeFileSync(path, text)
}

// ── the assets ──

const ASSETS = {
  'spacy-tokenizer.json': '2ed8a35dddb44f4916b3c53aea3410f993de2514a8948036914bb0c4dcbc0c9f',
  'tagger.json': '5b5731f10f02da860d4d61e2d965450d6c6f619ce1d56190af85c2e301ecd310',
}
for (const [name, want] of Object.entries(ASSETS)) {
  const src = readFileSync(join(misakiDir, name))
  if (sha(src) !== want) throw new Error(`misaki-js' ${name} is not the pinned one`)
  const path = here(`../assets/g2p/${name}.gz`)
  if (CHECK) {
    // What is checked is what it holds: gzip's bytes may differ between zlib versions.
    if (!existsSync(path) || sha(gunzipSync(readFileSync(path))) !== want) stale(`assets/g2p/${name}.gz`)
  } else {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, gzipSync(src, { level: 9 }))
  }
}

// ── the corpus ──

const CORPUS = [
  'Hello, world!',
  'The quick brown fox jumps over the lazy dog.',
  "I can't believe it's already 3:45 pm - we're late.",
  'She read the book yesterday, and now I read it too.',
  'It costs $12.50, or about £10 in 2024.',
  'On March 3rd, 1999, 1,234 people arrived at 10 Downing St.',
  'Dr. Smith lives at 221B Baker Street.',
  'He scored 98.6% on the test; the ratio was 3:2.',
  'The 21st century began in 2001, not 2000.',
  "Don't worry, you'll be fine - it's only a small cut.",
  'NASA and the FBI work with the U.S. government.',
  'Supercalifragilisticexpialidocious is a long word.',
  'Zxqvbn florbination glimmerstrand.',
  'She sells sea-shells by the sea-shore.',
  'Running, jumped, cats, wanted, fixes, loving.',
  'Is this the real life? Is this just fantasy?',
  'Wow... that was "amazing" (really).',
  'I have 2 cats, 3 dogs and 1,000,000 ideas.',
  'The meeting is at 9am on 12/25.',
  'Mr. and Mrs. Jones bought 1/2 a cake for $3.',
  "The children's toys were in the teachers' room.",
  'Our record shows we record every call.',
  'A minute ago she said the part was minute.',
  'Use your API key with care: never share it.',
  'Kokoro reads English in American and British voices.',
  'Lead pipes can lead to trouble.',
  'They live near the live music venue.',
  'The year 1066 and the year 2025 are far apart.',
  'Version 2.0.1 was released on the 4th of July.',
  'Call me at five past six; or at half past seven.',
  'An honest hour, a unique user, an X-ray.',
  'Colour, favourite, centre, theatre and organise.',
  'The temperature was -5 degrees, then 0, then +3.',
  'Email me at hello@example.com tomorrow.',
  "It's the 1990s' best song - the 80s were good too.",
  'Wait — what? Really… okay.',
  'One, two, three, four, five, six, seven, eight, nine, ten.',
  'The co-op opened its doors at 7:30.',
  'Please, read aloud: "To be or not to be."',
  'Café, naïve, résumé and façade.',
]

const files = {
  json: async (name) => JSON.parse(readFileSync(join(misakiDir, name), 'utf8')),
  binary: async (name) => {
    const b = readFileSync(join(misakiDir, name))
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
  },
}
const g2p = createEnglishG2P(files)
const us = await g2p('us')
const gb = await g2p('gb')
const tokenize = createTokenizer(await files.json('spacy-tokenizer.json'))
const tag = createTagger(await files.json('tagger.json'))
const g2pCases = CORPUS.map((text) => {
  const normalized = normalize(text)
  const tokens = tokenize(normalized)
  return {
    text,
    normalized,
    tokens: tokens.map((t) => [t.text, t.whitespace]),
    tags: tag(tokens.map((t) => t.text)),
    us: us(text),
    gb: gb(text),
  }
})
write('tts_g2p.json', { source: 'misaki-js 0.2.0', cases: g2pCases })

// ── the models ──

const MODELS = {
  kokoro: { repo: 'onnx-community/Kokoro-82M-v1.0-ONNX', revision: '1939ad2a8e416c0acfeecc08a694d14ef25f2231' },
  kitten: { repo: 'KittenML/kitten-tts-2-mini', revision: '8e89ae2a718ee4bb893c67d67657e520e6112faf' },
  phonon: { repo: 'onnx-community/phonon-31m-en-ONNX', revision: '4f0cda7c60dddb4862d0e68ff9ff60c32ffdc9f4' },
  supertonic: { repo: 'open-world-group/Supertonic-3-ONNX', revision: '0642207fc25f1a390cde0d7a4536de477d372b4a' },
}
// The files used here, as the demo's catalogue pins them (lib/tts/tts_catalog.dart).
const PINS = {
  'kokoro/tokenizer.json': '77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34',
  'kitten/vocab.json': 'b007200ac2a7973ac25c509f8346815076b9d9f33758cb0bfe4de99e2f58f851',
  'phonon/tokenizer.json': '401de2690406fccc33f139921ba2d4fc22784b5c32f52c7b6db33ff0f635bf4a',
  'supertonic/tokenizer.json': 'd79d9c9d2d6f20c7aa24c90ed813cacb4ec357f9c2f205937c09c2a1daf0924a',
  'supertonic/tokenizer_config.json': '3cc9ab497121c40a8e96de13b6e1182286e0718c9d7fb4741478843a25de3639',
  'supertonic/config.json': 'c3a83525979fc6bd9364806c776dbe7b794d89f607a0583d2daaa82cf05e6f98',
}
// Supertonic's languages (the app's list) and texts beyond the English corpus.
const SUPERTONIC_LANGUAGES = ['en', 'ko', 'ja', 'ar', 'bg', 'cs', 'da', 'de', 'el', 'es', 'et', 'fi', 'fr', 'hi', 'hr', 'hu', 'id', 'it', 'lt', 'lv', 'nl', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'sv', 'tr', 'uk', 'vi']
const SUPERTONIC_TEXTS = [
  ['ru', 'Привет! Это голос на вашем устройстве — без сети.'],
  ['de', 'Größe, Übermaß und Äpfel: „Grüße“ an alle…'],
  ['ja', 'こんにちは、世界。ｶﾀｶﾅ と ① も。'],
  ['ko', '안녕하세요. 오늘 날씨가 좋네요!'],
  ['fr', 'Ça coûte 12,50 € — d’accord ? «Oui».'],
  ['vi', 'Tiếng Việt có dấu: ở đây, ngữ điệu.'],
  ['en', 'Tags <fr>inside</fr> and a/b path, e.g., this; i.e., that @ noon #1 [x] | y → z.'],
  ['en', "Emoji 🙂👍 and ♥ symbols ☆ © and \\ backslash ``quotes'' \"\"double\"\" ."],
  ['xx', 'An unknown language reads as na.'],
  ['en', '   spaced    out   text   '],
  ['en', ''],
]
const modelPath = (m, path) => join(MODEL_DIR, 'huggingface.co', MODELS[m].repo, 'resolve', MODELS[m].revision, path)
const modelFile = (m, path) => {
  const b = readFileSync(modelPath(m, path))
  const want = PINS[`${m}/${path}`]
  if (want && sha(b) !== want) throw new Error(`${m}/${path} is not the pinned file`)
  return b
}

// Phonon's normalizer: its rules are in the fixture, so the test needs no model.
const PHONON_NORMALIZER = here('../test/fixtures/tts_phonon_text.json')
let phononNormalizer
if (MODEL_DIR) {
  phononNormalizer = JSON.parse(modelFile('phonon', 'tokenizer.json').toString('utf8')).normalizer
} else if (existsSync(PHONON_NORMALIZER)) {
  phononNormalizer = JSON.parse(readFileSync(PHONON_NORMALIZER, 'utf8')).normalizer
}
if (phononNormalizer) {
  const tf = await import(require.resolve('@huggingface/transformers'))
  tf.env.allowRemoteModels = false
  const tokSrc = readFileSync(
    join(dirname(createRequire(require.resolve('@huggingface/transformers')).resolve('@huggingface/tokenizers')), 'tokenizers.mjs'),
    'utf8',
  )
  const lib = await import(
    'data:text/javascript;base64,' + Buffer.from(tokSrc + '\nexport { create_pattern as __cp };').toString('base64')
  )
  const tok = new tf.PreTrainedTokenizer(
    {
      normalizer: phononNormalizer,
      pre_tokenizer: { type: 'Metaspace', replacement: '▁', prepend_scheme: 'always', split: true },
      model: { type: 'Unigram', unk_id: 0, vocab: [['<unk>', 0]] },
      decoder: null,
      post_processor: null,
      added_tokens: [],
    },
    {},
  )
  write('tts_phonon_text.json', {
    normalizer: phononNormalizer,
    patterns: phononNormalizer.normalizers
      .filter((n) => n.type === 'Replace' && n.pattern.Regex !== undefined)
      .map((n) => [n.pattern.Regex, lib.__cp(n.pattern).source]),
    cases: CORPUS.map((text) => [text, tok._tokenizer.normalizer.normalize(text)]),
  })
}

if (MODEL_DIR) {
  const tf = await import(require.resolve('@huggingface/transformers'))
  tf.env.allowRemoteModels = false
  const ort = createRequire(require.resolve('@huggingface/transformers'))('onnxruntime-node')
  const app = (p) => import(pathToFileURL(join(APP_DIR, 'src/device-models', p)).href)
  const { loadSayer, supertonicText, supertonicTag } = await app('tts.ts')
  const { loadKitten, readVoicePacks, kittenTokens } = await app('kitten.ts')
  const { loadPhonon, withByteFallback } = await app('phonon.ts')

  // ids: Kokoro's tokenizer as the app runs it (transformers.js), Kitten's the app's function.
  const kokoroJson = JSON.parse(modelFile('kokoro', 'tokenizer.json').toString('utf8'))
  const kokoroTok = new tf.PreTrainedTokenizer(kokoroJson, JSON.parse(modelFile('kokoro', 'tokenizer_config.json')))
  const kittenVocab = JSON.parse(modelFile('kitten', 'vocab.json').toString('utf8'))
  const phononJson = JSON.parse(modelFile('phonon', 'tokenizer.json').toString('utf8'))
  const phononTok = new tf.PreTrainedTokenizer(phononJson, {})
  withByteFallback(phononTok._tokenizer.model)
  const supertonicTok = new tf.PreTrainedTokenizer(
    JSON.parse(modelFile('supertonic', 'tokenizer.json').toString('utf8')),
    JSON.parse(modelFile('supertonic', 'tokenizer_config.json').toString('utf8')),
  )
  modelFile('supertonic', 'config.json')
  const long = g2pCases.map((c) => c.us).join(' ')
  write('tts_tokens.json', {
    kokoroTokenizer: kokoroJson,
    kittenVocab,
    kokoro: [...g2pCases.flatMap((c) => [c.us, c.gb]), long + ' ' + long].map((p) => [
      p,
      Array.from(kokoroTok(p, { truncation: true }).input_ids.data, Number),
    ]),
    kitten: g2pCases.map((c) => [c.us, kittenTokens(c.us, kittenVocab)]),
    phonon: [...CORPUS, 'Ünïcödé ✓ 日本 🙂 and\ttabs\nnewlines'].map((t) => [
      t,
      phononTok.encode(t, { add_special_tokens: false }),
    ]),
    supertonicTokenizer: JSON.parse(modelFile('supertonic', 'tokenizer.json').toString('utf8')),
    supertonicTokenizerConfig: JSON.parse(modelFile('supertonic', 'tokenizer_config.json').toString('utf8')),
    supertonic: [
      ...CORPUS.map((t) => ['en', t]),
      ...SUPERTONIC_TEXTS,
      ['en', CORPUS.join(' ').repeat(2)],
    ].map(([lang, t]) => {
      const wrapped = supertonicText(t, supertonicTag(SUPERTONIC_LANGUAGES, lang))
      return [
        lang,
        t,
        wrapped,
        Array.from(supertonicTok(wrapped, { padding: true, truncation: true }).input_ids.data, Number),
      ]
    }),
  })

  // A seeded random both sides share (mulberry32).
  const seeded = (seed) => () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const summary = (audio) => {
    let s = 0
    for (const x of audio) s += x * x
    const points = Array.from({ length: 64 }, (_, i) => Math.floor(((i + 0.5) * audio.length) / 64))
    return {
      length: audio.length,
      rms: Number(Math.sqrt(s / Math.max(audio.length, 1)).toPrecision(6)),
      points,
      samples: points.map((p) => Number(audio[p].toPrecision(6))),
    }
  }
  const TEXTS = [
    'Hello! This is a voice on your own device.',
    'It costs $12.50, and the meeting is at 3:45 pm.',
  ]
  const runs = {}

  // Kokoro through transformers.js (the app's adapter), the files by their repository's layout.
  const tmp = mkdtempSync(join(tmpdir(), 'gen-tts-'))
  try {
    const repo = MODELS.kokoro.repo
    mkdirSync(join(tmp, dirname(repo)), { recursive: true })
    symlinkSync(join(MODEL_DIR, 'huggingface.co', repo, 'resolve', MODELS.kokoro.revision), join(tmp, repo))
    tf.env.localModelPath = tmp + '/'
    tf.env.allowLocalModels = true
    const say = await loadSayer(
      tf,
      { repo, tts: 'kokoro', languages: ['en'] },
      { local_files_only: true },
      { dtype: 'q8', device: 'cpu', local_files_only: true },
      { g2p },
    )
    for (const voice of ['af_heart', 'bf_emma']) {
      const b = readFileSync(modelPath('kokoro', `voices/${voice}.bin`))
      const v = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
      const out = []
      for (const t of TEXTS) out.push({ text: t, ...summary((await say.say(t, v, 'en', voice)).audio) })
      runs[`kokoro/${voice}`] = out
    }
    // Supertonic through transformers.js too (the app's adapter), its noise from the library's
    // random seeded with 17 before each piece (the Dart test draws the same: Python's MT19937).
    const strepo = MODELS.supertonic.repo
    mkdirSync(join(tmp, dirname(strepo)), { recursive: true })
    symlinkSync(join(MODEL_DIR, 'huggingface.co', strepo, 'resolve', MODELS.supertonic.revision), join(tmp, strepo))
    const st = await loadSayer(
      tf,
      { repo: strepo, tts: 'supertonic', languages: SUPERTONIC_LANGUAGES },
      { local_files_only: true },
      {
        dtype: { text_encoder: 'fp32', latent_denoiser: 'q8', voice_decoder: 'fp32' },
        device: 'cpu',
        local_files_only: true,
      },
    )
    for (const [voice, lang, texts] of [
      ['F1', 'en', TEXTS],
      ['M2', 'de', ['Guten Tag! Das ist eine Stimme auf Ihrem Gerät.']],
    ]) {
      const b = readFileSync(modelPath('supertonic', `voices/${voice}.bin`))
      const v = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
      const out = []
      for (const t of texts) {
        tf.random.seed(17)
        out.push({ text: t, language: lang, seed: 17, ...summary((await st.say(t, v, lang)).audio) })
      }
      runs[`supertonic/${voice}`] = out
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
  // Kitten and Phonon on onnxruntime itself (the app's adapters).
  const opts = { executionProviders: ['cpu'], graphOptimizationLevel: 'all', intraOpNumThreads: 1 }
  const kitten = loadKitten(
    ort,
    await ort.InferenceSession.create(modelPath('kitten', 'kitten_tts_2_mini.onnx'), opts),
    kittenVocab,
    readVoicePacks(new Uint8Array(readFileSync(modelPath('kitten', 'voices_en.npz')))),
    g2p,
  )
  for (const voice of ['eleanor', 'otis']) {
    const out = []
    for (const t of TEXTS) out.push({ text: t, ...summary((await kitten.say(t, new Float32Array(0), 'en', voice)).audio) })
    runs[`kitten/${voice}`] = out
  }
  const pieces = phononJson.model.vocab.map((p) => p[0])
  const flow = await ort.InferenceSession.create(modelPath('phonon', 'onnx/flow_lm.onnx'), opts)
  const mimi = await ort.InferenceSession.create(modelPath('phonon', 'onnx/mimi_decoder.onnx'), opts)
  for (const [voice, file] of [['Zoey', 'NbpkqMVS3CJeq2j8'], ['Elodie_Rose', 'y9bQqIDnyxwqK01t']]) {
    const b = readFileSync(modelPath('phonon', `voices/${file}.bin`))
    const v = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
    const out = []
    for (const t of TEXTS) {
      const phonon = loadPhonon(
        ort,
        { flow, mimi },
        (text) => phononTok.encode(text, { add_special_tokens: false }),
        (id) => pieces[id]?.startsWith('▁') === true,
        seeded(17),
      )
      out.push({ text: t, seed: 17, ...summary((await phonon.say(t, v)).audio) })
    }
    runs[`phonon/${voice}`] = out
  }
  write('tts_runs.json', { runtime: `onnxruntime-node ${ort.env?.versions?.common ?? ''}`.trim(), runs })
}
