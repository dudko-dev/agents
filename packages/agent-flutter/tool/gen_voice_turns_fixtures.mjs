// The pure parts of voice turn by turn: FIXTURES for Flutter, generated from the TypeScript (never
// typed by hand): test/generated/voice_turns_cases.json - where a reading is taken up again, what
// of an answer was heard, where its text is cut (`read-position.ts`), whether words heard over a
// reading are the reading itself (strict and tolerant) and the question about an utterance after it
// (`turns.ts`) - on seeded random inputs; and test/generated/voice_echo_gate_cases.json - the
// echo gate's verdicts (`echo-gate.ts`) on synthetic sound in its speech bands, and the bands of a
// few samples. `test/voice_turns_fixtures_test.dart` and `test/voice_echo_gate_test.dart` run the
// Dart port on the same and compare, and the first runs `--check`.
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

// ── the echo gate ──
const G = await load('voice', 'echo-gate.ts')
const S = await import(pathToFileURL(join(ui, 'tests', 'helpers', 'echo.ts')).href)
const SECONDS = 10
/** Six digits: both sides are given the very numbers written down. */
const short = (bands) => bands.map((v) => Number(v.toPrecision(6)))
/**
 * `does`: before which frame what is done to the gate - `gap` (ms that are missing), `newReading`,
 * `probe` (the fade, ms), `unknown` (frames of which the reference cannot be told, from there to
 * `known`).
 */
const heard = (name, ref, mic, { options = {}, voiced, does = {} } = {}) => {
  const refs = G.bandFrames(ref, S.RATE).map(short)
  const frames = G.bandFrames(mic, S.RATE).map((bands, i) => [short(bands), refs[i]])
  const gate = G.createEchoGate(options)
  let verdicts = ''
  let louder = ''
  let sure = ''
  let probing = ''
  let probed = ''
  let at = 0
  let unknown = false
  for (const [i, [bands, played]] of frames.entries()) {
    const act = does[i]
    if (act?.gap) at += act.gap
    if (act?.newReading) gate.newReading()
    if (act?.probe !== undefined) gate.probe(act.probe)
    if (act?.unknown) unknown = true
    if (act?.known) unknown = false
    at += G.ECHO_GATE_FRAME_MS
    const verdict = gate.push({
      ms: G.ECHO_GATE_FRAME_MS,
      at,
      mic: bands,
      ref: played,
      voiced,
      unknown,
    })
    verdicts += verdict[0]
    louder += gate.louder ? '1' : '0'
    sure += gate.sure ? '1' : '0'
    probing += gate.probing ? '1' : '0'
    probed += gate.probed?.[0] ?? '-'
  }
  return {
    name,
    options,
    voiced: voiced ?? null,
    does,
    frames,
    verdicts,
    louder,
    sure,
    probing,
    probed,
    lagMs: gate.lagMs ?? null,
    tailMs: gate.tailMs,
  }
}
const reading = (seed, pauses) => S.speech(SECONDS, seed, -18, pauses)
const room = (seed) => S.noise(SECONDS, 1000 + seed, -62)
const echoed = (ref, delayMs, gainDb, seed) =>
  S.mix(S.echoOf(ref, delayMs, gainDb), room(seed))
const person = (at, seconds, seed, db) => S.from(at, SECONDS, S.speech(seconds, seed, db))
const first = reading(1)
const paused = reading(2, [[5, 7]])
const gates = [
  heard('echo alone', first, echoed(first, () => 120, -12, 1)),
  heard(
    'the person over it',
    first,
    S.mix(echoed(first, () => 120, -12, 1), person(5, 4, 101, -14)),
  ),
  heard(
    'a voice in its pause',
    paused,
    S.mix(echoed(paused, () => 250, -12, 2), person(5.4, 1.4, 202, -36)),
  ),
  heard('the delay moves', first, echoed(first, (t) => (t < 5 ? 80 : 320), -10, 3)),
  heard('no voice in it', first, S.mix(echoed(first, () => 120, -12, 1), S.noise(SECONDS, 4, -30)), {
    voiced: false,
  }),
  heard('options', first, S.mix(echoed(first, () => 40, 0, 1), person(5, 4, 101, -14)), {
    options: { marginDb: 3, sustainMs: 100, louderBands: 1 },
  }),
]
// Shorter ones, of what the gate does besides: late echo, headphones, a second reading, missing and
// unknown frames, a reading turned down.
const SHORT = 8
const cut = (sound, from = 0, to = SHORT) => sound.subarray(from * S.RATE, to * S.RATE)
const brief = reading(3).subarray(0, SHORT * S.RATE)
const air = room(3).subarray(0, SHORT * S.RATE)
const over = (at, seconds, seed, db) => cut(person(at, seconds, seed, db))
const back = (delayMs, played = brief) => S.mix(S.echoOf(played, () => delayMs, -12), air)
/** The reading turned down to a quarter over 150 ms from the first `voice`, and what follows. */
const turned = (name, ref, echo, rest) => {
  const first = heard(name, ref, S.mix(echo(ref), rest)).verdicts.indexOf('v')
  if (first < 0) throw new Error(`${name}: nothing is taken for a voice`)
  const start = (first + 1) * G.ECHO_GATE_FRAME_MS * (S.RATE / 1000)
  const played = ref.map((x, i) =>
    i < start ? x : x * Math.max(0.25, 1 - (0.75 * (i - start)) / (S.RATE * 0.15)),
  )
  return heard(name, played, S.mix(echo(played), rest), { does: { [first + 1]: { probe: 150 } } })
}
const headphonesLater = S.mix(S.echoOf(brief, () => 120, -12), air)
headphonesLater.set(air.subarray(3 * S.RATE), 3 * S.RATE)
const appears = (played) => {
  const echo = S.echoOf(played, () => 120, -12)
  echo.fill(0, 0, 4 * S.RATE)
  return echo
}
// A reading and a room in which the echo that appears is taken for a voice at first.
const LOUD = 2
const loud = S.speech(SHORT, LOUD, -18)
const quiet = S.silence(SHORT)
quiet.set(brief.subarray(0, 3 * S.RATE), 0)
gates.push(
  heard('later than it takes', brief, back(800)),
  heard('headphones', brief, S.mix(air, over(5, 2, 103, -24))),
  heard('headphones, then the loudspeaker', brief, back(120), {
    does: { 250: { newReading: true } },
  }),
  heard('frames missing', brief, back(300), { does: { 150: { gap: 200 }, 300: { gap: 200 } } }),
  heard('unknown for a while', brief, S.mix(back(120), over(5, 2, 103, -12)), {
    does: { 100: { unknown: true }, 130: { known: true } },
  }),
  turned('turned down, the person', brief, (r) => S.echoOf(r, () => 120, -12), S.mix(air, over(5, 2, 103, -12))),
  turned('turned down, the echo', loud, appears, S.noise(SHORT, 40 + LOUD, -62)),
  // A short loud start and quiet after: the proof needs half a second of loud reference.
  heard('proof after little of it', quiet, S.mix(air, over(5, 2, 104, -24))),
  heard('a loudspeaker, then headphones', brief, S.mix(headphonesLater, over(6, 2, 105, -24))),
)
const samples = Array.from(S.speech(0.2, 9, -10), (v) => Number(v.toPrecision(6)))
const meters = [8000, 16000, 24000, 48000].map((rate) => ({
  rate,
  frames: G.bandFrames(samples, rate),
}))

const write = (name, json, count) => {
  const out = join(pkg, 'test', 'generated', name)
  if (!CHECK) {
    writeFileSync(out, json)
    console.log(`wrote ${count} to ${out}`)
  } else if (!existsSync(out) || readFileSync(out, 'utf8') !== json) {
    console.error(`${out} is stale: node tool/gen_voice_turns_fixtures.mjs`)
    process.exit(1)
  } else console.log(`${name} is up to date (${count})`)
}
write(
  'voice_turns_cases.json',
  `{"countdownMs":${T.VOICE_TURNS_COUNTDOWN_MS},\n"cases":[\n${cases.map((x) => JSON.stringify(x)).join(',\n')}\n]}\n`,
  cases.length,
)
write(
  'voice_echo_gate_cases.json',
  `{"samples":${JSON.stringify(samples)},\n"meters":${JSON.stringify(meters)},\n"gates":[\n${gates.map((x) => JSON.stringify(x)).join(',\n')}\n]}\n`,
  gates.length,
)
