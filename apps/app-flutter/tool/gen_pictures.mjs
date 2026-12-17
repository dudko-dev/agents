// Writes what holds SANA-Sprint's Gemma tokenizer in Dart (`lib/pictures/gemma_tokenizer.dart`)
// to the web app's: transformers.js' `PreTrainedTokenizer` (from apps/app's node_modules, as the
// app's worker builds it) on a set of texts - the pipeline's instruction with prompts among them -,
// with the part of the real `tokenizer.json` those texts can reach (every piece and merge that is
// a substring of a text as the normalizer leaves it, the byte tokens, every added token), so that
// the Dart test runs without the 34 MB file:
//
//   node apps/app-flutter/tool/gen_pictures.mjs --model <tokenizer.json> [--app <dir>]
//
// The file is the one SANA-Sprint pins (Efficient-Large-Model/Sana_Sprint_0.6B_1024px_diffusers at
// the catalogue's commit), checked by SHA-256 first. `--check` (CI's `flutter:gen-check`) fails
// when test/fixtures/sana_tokens.json is missing or was written for other texts or another file.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const CHECK = process.argv.includes('--check')
const modelAt = process.argv.indexOf('--model')
const MODEL = modelAt > 0 ? process.argv[modelAt + 1] : null
const appAt = process.argv.indexOf('--app')
const APP_DIR =
  appAt > 0 ? process.argv[appAt + 1] : fileURLToPath(new URL('../../app', import.meta.url))
const here = (p) => fileURLToPath(new URL(p, import.meta.url))
const OUT = here('../test/fixtures/sana_tokens.json')

// The pinned file (lib/pictures/picture_catalog.dart, `sanaSprint`).
const SHA256 = '5f7eee611703c5ce5d1eee32d9cdcfe465647b8aff0c1dfb3bed7ad7dbb05060'

// The pipeline's instruction (lib/pictures/sana.dart's `sanaInstruction`, the app's
// `SANA_INSTRUCTION`), read from the app's source so that a change there makes this stale.
const sanaTs = readFileSync(join(APP_DIR, 'src/device-models/sana.ts'), 'utf8')
const instruction = (() => {
  const m = sanaTs.match(/SANA_INSTRUCTION\s*=\s*\[([\s\S]*?)\]\.join\('\\n'\)/)
  if (!m) throw new Error('SANA_INSTRUCTION not found in sana.ts')
  return eval(`[${m[1]}]`).join('\n')
})()
const PROMPTS = [
  'a red fox sitting in the snow, watercolor painting',
  'A Photo of an ASTRONAUT riding a horse on Mars!!!',
  '  tabs\tand\nnew   lines\n\n\nand   many    spaces  ',
  'Café naïve Straße, Привет мир, 東京 タワー',
  'emoji 😀🎉🦊 and rare 𓀀 ᚠᚢ',
  '<bos> inside <eos> and <start_of_turn> text <unk>',
  'numbers 1234 3.14 and 50% off; code: x = y**2 # comment',
  '',
]
const TEXTS = [instruction, ...PROMPTS.map((p) => instruction + p.toLowerCase().trim()), ...PROMPTS]

const fingerprint = createHash('sha256').update(JSON.stringify({ SHA256, TEXTS })).digest('hex')

if (CHECK) {
  if (!existsSync(OUT)) {
    console.error(
      'test/fixtures/sana_tokens.json is missing: run tool/gen_pictures.mjs --model <tokenizer.json>',
    )
    process.exit(1)
  }
  const got = JSON.parse(readFileSync(OUT, 'utf8'))
  if (got.fingerprint !== fingerprint) {
    console.error(
      'test/fixtures/sana_tokens.json is stale: run tool/gen_pictures.mjs --model <tokenizer.json>',
    )
    process.exit(1)
  }
  console.log("Up to date: SANA-Sprint's tokenizer cases.")
  process.exit(0)
}
if (!MODEL) {
  console.error('usage: gen_pictures.mjs --model <tokenizer.json> | --check')
  process.exit(2)
}
const raw = readFileSync(MODEL)
const sha = createHash('sha256').update(raw).digest('hex')
if (sha !== SHA256) throw new Error(`${MODEL}: SHA-256 ${sha}, the app pins ${SHA256}`)
const json = JSON.parse(raw.toString('utf8'))

const req = createRequire(join(APP_DIR, 'package.json'))
const tf = await import(req.resolve('@huggingface/transformers'))
const tokenizer = new tf.PreTrainedTokenizer(json, {})
const cases = TEXTS.map((t) => [
  t,
  [...tokenizer.encode(t, { add_special_tokens: false })].map(Number),
])

// What the texts can reach: Gemma's normalizer turns every space into ▁; a piece or a merge used
// on a text is a substring of it.
const normal = TEXTS.map((t) => t.replaceAll(' ', '\u2581'))
const reach = (s) => normal.some((t) => t.includes(s))
const BYTE = /^<0x[0-9A-F]{2}>$/
const vocab = Object.fromEntries(
  Object.entries(json.model.vocab).filter(
    ([p]) => BYTE.test(p) || p === json.model.unk_token || reach(p),
  ),
)
const merges = json.model.merges.filter((m) => {
  const [a, b] = Array.isArray(m) ? m : m.split(' ')
  return reach(a + b)
})
const reduced = {
  normalizer: json.normalizer,
  pre_tokenizer: json.pre_tokenizer,
  added_tokens: json.added_tokens.map(({ id, content }) => ({ id, content })),
  model: {
    type: json.model.type,
    byte_fallback: json.model.byte_fallback,
    unk_token: json.model.unk_token,
    vocab,
    merges,
  },
}
writeFileSync(OUT, JSON.stringify({ fingerprint, tokenizer: reduced, cases }) + '\n')
console.log(
  `Written: ${cases.length} texts, ${Object.keys(vocab).length} pieces, ${merges.length} merges.`,
)
