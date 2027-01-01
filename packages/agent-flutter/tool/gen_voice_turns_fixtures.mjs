// The pure parts of voice turn by turn: FIXTURES for Flutter, generated from the TypeScript (never
// typed by hand): test/generated/voice_turns_cases.json - where a reading is taken up again, what
// of an answer was heard, where its text is cut (`read-position.ts`), whether words heard over a
// reading are the reading itself (strict and tolerant) and the question about an utterance after it
// (`turns.ts`) - on
// seeded random inputs. `test/voice_turns_fixtures_test.dart` runs the Dart port on the same and
// compares, and runs `--check`.
//
//   node tool/gen_voice_turns_fixtures.mjs           # write them (the sources, not a build)
//   node tool/gen_voice_turns_fixtures.mjs --check   # fail when they are stale
//
// `VOICE_UI_DIR` names another agent-web-ui. Where it has no voice turn by turn, `--check` has
// nothing to compare with and says so.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const pkg = join(dirname(fileURLToPath(import.meta.url)), '..')
const ui = resolve(process.env.VOICE_UI_DIR || join(pkg, '..', 'agent-web-ui'))
const CHECK = process.argv.includes('--check')

if (!existsSync(join(ui, 'src', 'voice', 'turns.ts'))) {
  console.log(`no voice turn by turn in ${ui}: nothing to compare with`)
  process.exit(CHECK ? 0 : 2)
}
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context)
    } catch (err) {
      if (!specifier.endsWith('.js')) throw err
      return next(`${specifier.slice(0, -3)}.ts`, context)
    }
  },
})
const load = (...path) => import(pathToFileURL(join(ui, 'src', ...path)).href)
const R = await load('voice', 'read-position.ts')
const T = await load('voice', 'turns.ts')

// A seeded generator (mulberry32): the same cases on every run.
let seed = 0x7a31
const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = seed
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const int = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1))
const pick = (xs) => xs[int(0, xs.length - 1)]
const chance = (p) => rnd() < p
const many = (lo, hi, of) => Array.from({ length: int(lo, hi) }, of)

const cases = []
const add = (fn, args, out) => cases.push({ fn, args, out: out === undefined ? null : out })

// ── answers ──
const SENTENCES = [
  ...['The north sold the most.', 'Here is the plan.', 'No. 5 is ready!', 'Is it done?'],
  ...['См. рис. 2 ниже.', 'Это всё…', 'それは終わりです。', 'Mr. Smith came at 5 p.m. today.'],
  ...['A very long sentence, with clauses; and: more of them - and then more — to the end', 'Ok'],
  ...['1.5 is more than 1.4.', '"Quoted." (Bracketed.)', '**Bold** and `code` here.'],
  ...['See [the file](/notes/a.md).', 'https://example.com/a?b=1', '🙂 Done.', ''],
]
const BLOCKS = [
  () => many(1, 4, () => pick(SENTENCES)).join(pick([' ', '  ', ' '])),
  () => many(1, 3, () => `- ${pick(SENTENCES)}`).join('\n'),
  () => many(1, 3, (_, i) => `${int(1, 9)}${pick(['.', ')'])} ${pick(SENTENCES)}`).join('\n'),
  () => `## ${pick(SENTENCES)}`,
  () => `> ${pick(SENTENCES)}\n> ${pick(SENTENCES)}`,
  () => `| Region | Sum |\n|---|---|\n| North | ${int(1, 99)} |\n| South | ${int(1, 99)} |`,
  () => `${pick(['```js', '~~~', '````'])}\nconst a = ${int(0, 9)}\n\nreturn a\n${pick(['```', '~~~', '````'])}`,
  () => `  \t${pick(SENTENCES)}`,
  () => pick(SENTENCES),
]
const answer = () =>
  many(1, 4, () => pick(BLOCKS)()).join(pick(['\n\n', '\n\n', '\n', '\n \n\n']))

for (let i = 0; i < 500; i++) {
  const text = answer()
  const at = chance(0.1) ? pick([-3, 0, text.length, text.length + 9]) : int(0, text.length)
  add('resumeOffset', [text, at], R.resumeOffset(text, at))
  add('splitAtHeard', [text, at], R.splitAtHeard(text, at))
  const max = pick([undefined, 10, 40, 200])
  add('heardTail', [text, at, max ?? null], R.heardTail(text, at, max))
}

// ── its own voice ──
const WORDS = [
  ...['the', 'north', 'sold', 'most', 'and', 'here', 'is', 'plan', 'for', 'your', 'trip'],
  ...['1500', '15000', 'schön', 'schon', 'сделано', 'сделал', 'ещё', 'еще', 'plans', 'planned'],
]
const speech = (lo, hi) => many(lo, hi, () => pick(WORDS))
for (let i = 0; i < 600; i++) {
  const read = speech(0, 30)
  let said
  if (chance(0.6) && read.length > 3) {
    const from = int(0, read.length - 3)
    said = read.slice(from, from + int(3, 10))
    // Misheard, left out or added.
    said = said.filter(() => !chance(0.08)).map((w) => (chance(0.08) ? pick(WORDS) : w))
    if (chance(0.3)) said.splice(int(0, said.length), 0, pick(WORDS))
  } else said = speech(0, 8)
  const args = [said.join(pick([' ', ', '])), read.join(pick([' ', '. ']))]
  add('isOwnReading', args, T.isOwnReading(...args))
  add('isReadingEcho', args, T.isReadingEcho(...args))
}

// A request with one word of the sentence being read is the person's.
for (const said of ['what was next', 'the next station', 'Алло, я Сергей.', 'go to the bank'])
  for (const read of ['After that reserve the hotel next to the station.', 'я прочитал. Оно от Сергея.'])
    add('isReadingEcho', [said, read], T.isReadingEcho(said, read))

// ── the question after a reading ──
for (const words of ['go on', 'Stop "it"', 'дальше\n\u2028', 'and </script>', '\t\u0001', '🙂'])
  add('turnIntentQuestion', [words], T.turnIntentQuestion(words))

const out = join(pkg, 'test', 'generated', 'voice_turns_cases.json')
const json = `{"countdownMs":${T.VOICE_TURNS_COUNTDOWN_MS},\n"cases":[\n${cases.map((x) => JSON.stringify(x)).join(',\n')}\n]}\n`
if (!CHECK) {
  writeFileSync(out, json)
  console.log(`wrote ${cases.length} to ${out}`)
} else if (!existsSync(out) || readFileSync(out, 'utf8') !== json) {
  console.error(`${out} is stale: node tool/gen_voice_turns_fixtures.mjs`)
  process.exit(1)
} else console.log(`voice_turns_cases.json is up to date (${cases.length})`)
