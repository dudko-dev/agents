// What a voice conversation says and listens for: FIXTURES for Flutter, generated from the
// TypeScript (never typed by hand): test/generated/voice_words_cases.json - phrases (accents,
// scripts without spaces, "please"), options said, a call said short and in full, the words of
// several real catalogs (`src/locales/voice/<tag>.ts`), and the opening of a conversation - on
// seeded random inputs. `test/voice_words_fixtures_test.dart` runs the Dart port
// (lib/src/voice/session/) on the same and compares, and runs `--check`.
//
//   node tool/gen_voice_words_fixtures.mjs           # write them (the sources, not a build)
//   node tool/gen_voice_words_fixtures.mjs --check   # fail when they are stale
//
// `VOICE_UI_DIR` names another agent-web-ui. Where its sources have no voice catalogs, `--check`
// has nothing to compare with and says so.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const pkg = join(dirname(fileURLToPath(import.meta.url)), '..')
const ui = resolve(process.env.VOICE_UI_DIR || join(pkg, '..', 'agent-web-ui'))
const CHECK = process.argv.includes('--check')

if (!existsSync(join(ui, 'src', 'locales', 'voice', 'build.ts'))) {
  console.log(`no voice catalogs in ${ui}: nothing to compare with`)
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
const P = await load('voice', 'phrases.ts')
const { DEFAULT_VOICE_CHAT_WORDS: defaults } = await load('voice', 'chat-words.ts')
const { createOpeningGuard, createLead, OPENING_GUARD_MS } = await load('voice', 'opening.ts')

const TAGS = 'en ru uk de fr es pt-BR pl tr el sr hu fi sq'.split(' ')
const catalogs = {}
const words = { '': defaults }
for (const tag of TAGS) {
  const of = await load('locales', 'voice', `${tag}.ts`)
  catalogs[tag] = of.catalog
  words[tag] = of.words
}

// A seeded generator (mulberry32): the same cases on every run.
let seed = 0x51f3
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

// ── phrases ──
const plain = (text) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]+/g, '')
    .normalize('NFC')
const ways = [
  (p) => p,
  plain,
  (p) => p.toUpperCase(),
  (p) => p.normalize('NFD'),
  (p) => `${p}!`,
  (p) => ` "${p}" ...`,
  (p) => p.replaceAll(' ', '-'),
  (p) => p.slice(0, -1),
  (p) => `${p}s`,
  (p) => p.replaceAll('е', 'ё'),
  (p) => p.replaceAll('ё', 'е'),
  (p) => p.replace('i', 'İ'),
]
const LISTS = ['stopPhrases', 'takeBackPhrases', 'autopilotOffPhrases', 'allowPhrases']
for (let i = 0; i < 700; i++) {
  const tag = pick(TAGS)
  const key = pick(LISTS)
  const said = many(1, 3, () => pick(ways)(pick(words[tag][chance(0.8) ? key : pick(LISTS)])))
    .slice(0, chance(0.7) ? 1 : 3)
    .join(pick([' ', ', ', '. ']))
  const text = chance(0.2) ? `${pick(['please', 'да', 'mir', 'é'])} ${said}` : said
  for (const fn of ['isVoicePhrase', 'hasVoicePhrase', 'isMadeOfVoicePhrases'])
    add(fn, [text, tag, key], P[fn](text, words[tag][key]))
}
const LETTERS = [
  ...['schön', 'schon', 'annule', 'annulé', 'мой', 'мои', 'ещё', 'еще', 'всё', 'все', 'Ничего'],
  ...['Avó', 'Avô', 'avo', 'Dùng', 'Dừng', 'dung', 'Läs', 'Lås', 'las', 'ł', 'l', 'løs', 'los'],
  ...['はい', 'どうぞ', 'はい、どうぞ', '自動運転をオフ', 'オフ', '是', '不是', '取消', '不取消'],
  ...[
    '가',
    '각',
    'कि',
    'क',
    'หยุด',
    'หยุดเลย',
    'ΣΤΟΠ',
    'στοπ',
    'ΟΔΟΣ',
    'οδος',
    'İstop',
    'istop',
    'ısı',
  ],
  ...[
    'stop',
    'nonstop',
    'STOP',
    'ｓｔｏｐ',
    '',
    ' ',
    '...',
    '😀',
    "don't",
    'don’t',
    'dont',
    'e\u0301',
  ],
]
for (let i = 0; i < 450; i++) {
  const text = many(1, 3, () => pick(LETTERS)).join(pick([' ', ', ', '']))
  const list = many(1, 3, () => many(1, 2, () => pick(LETTERS)).join(' '))
  for (const fn of ['isVoicePhrase', 'hasVoicePhrase', 'isMadeOfVoicePhrases'])
    add(`${fn}Of`, [text, list], P[fn](text, list))
  const commands = many(0, 2, () => pick(LETTERS))
  const options = list.map((label) => ({ label }))
  add(
    'optionsSaid',
    [text, list, commands],
    P.optionsSaid(text, options, commands).map(({ label }) => label),
  )
}

// ── a call ──
const TEXTS = [
  ...['bob@files.example', '/notes/a\u202e.md', 'https://a.example/x?y=1', 'News\nof the day', ''],
  ...['x'.repeat(300), '😀'.repeat(90), '  two  words ', 'say "hi"', '{code}', 'Отчёт', '\u0000'],
]
const value = () =>
  pick([
    () => pick(TEXTS),
    () => pick(TEXTS),
    () => int(0, 9999),
    () => chance(0.5),
    () => null,
    () => many(0, 4, () => pick(TEXTS)),
    () => ({ name: pick(TEXTS), n: int(0, 5) }),
    () => [int(0, 9), { a: 1 }],
  ])()
const ARGS = [
  ...['to', 'recipient', 'path', 'filePath', 'file_name', 'url', 'title', 'subject', 'query'],
  ...['body', 'content', 'max', 'name', 'id', 'text', 'cc', 'To', 'method'],
]
const input = () => Object.fromEntries(many(0, 4, () => [pick(ARGS), value()]))
const side = (of) => ({ value: pick(of), ...(chance(0.3) ? { text: pick(TEXTS) } : {}) })
const change = () =>
  chance(0.5)
    ? {
        kind: 'setting',
        id: 's',
        label: pick(TEXTS),
        ...(chance(0.8) ? { from: side([true, false, 3, 'a', '']) } : {}),
        ...(chance(0.8) ? { to: side([true, false, 0.5, 'b', 'x'.repeat(200)]) } : {}),
        ...(chance(0.4) ? { note: pick(TEXTS) } : {}),
      }
    : {
        kind: 'action',
        id: 'a',
        label: pick(TEXTS),
        lines: many(0, 3, () => ({ label: pick(['Name', 'Для']), value: pick(TEXTS) })),
        ...(chance(0.5) ? { url: 'https://example.com/mcp' } : {}),
        ...(chance(0.4) ? { note: pick(TEXTS) } : {}),
      }
const call = () => ({
  id: 'a',
  name: pick([
    'mail__send',
    'fs_write',
    'fs_delete',
    'web_fetch',
    'run_js',
    'docs__read__all',
    'x',
  ]),
  readOnly: false,
  input: chance(0.08) ? pick([undefined, 'text', 5, ['a', 'b'], 'y'.repeat(400)]) : input(),
  ...(chance(0.2) ? { summary: pick(TEXTS) } : {}),
  ...(chance(0.15) ? { change: change() } : {}),
  ...(chance(0.1) ? { skill: { name: pick(TEXTS), server: 'docs' } } : {}),
  ...(chance(0.12)
    ? {
        siteWrite: {
          method: 'POST',
          url: pick(['https://api.example/v1', `https://api.example/${'z'.repeat(300)}`]),
          host: 'api.example',
          headers: [],
          ...(chance(0.6) ? { body: '{}' } : {}),
        },
      }
    : {}),
})
for (let i = 0; i < 450; i++) {
  const tag = chance(0.4) ? '' : pick(TAGS)
  const of = call()
  const title = chance(0.3) ? pick(['Send an e-mail', ...TEXTS]) : undefined
  for (const full of [false, true])
    add('describe', [tag, of, title ?? null, full], words[tag].describe(of, { title, full }))
}

// Lines on a card: each way of ending one, blank ones around, beside other arguments. Fixed cases:
// they take nothing from the random ones.
for (const input of [
  { code: '// a\r\n  b()\rc\u2028d\u2029\te' },
  { text: '\n \n  one  \n\n', url: 'https://a.example' },
  { subject: 'a\nb', to: 'x\u0085y\u000bz' },
  ' a\u202e\nb ',
])
  for (const full of [false, true])
    for (const [name, summary] of [
      ['mail__send', undefined],
      ['fs_write', 'Type\nhere'],
    ]) {
      const of = { id: 'a', name, readOnly: false, input, ...(summary ? { summary } : {}) }
      add('describe', ['', of, null, full], words[''].describe(of, { full }))
    }

// ── the catalogs ──
const SAMPLES = ['Notes', 'say "hi"', '{title}', '$1', 'Отчёт']
const task = (states) => ({
  title: pick(SAMPLES),
  state: pick(states),
  answer: pick(['', 'It is {code}.']),
  text: pick(['', 'All of it.']),
  trouble: chance(0.4),
})
for (const tag of ['', ...TAGS]) {
  const w = words[tag]
  for (const [key, of] of Object.entries(w))
    if (typeof of !== 'function') add('value', [tag, key], of)
  const say = (key, ...args) => add('say', [tag, key, args], w[key](...args))
  say('announce', 'A{code}')
  say('mayI', '{code}')
  say('mayI', 'A', '42')
  say('question', 'Q?', [])
  say('question', 'Q {options}?', ['X', 'Y'])
  say('chooseOption', ['X', 'Y'])
  say('actionOfTask', 'A', '{action}')
  say('questionOfTask', 'Q?', 'X')
  say('gaveUp', true)
  say('gaveUp', false)
  for (const key of ['tasksOnScreen', 'onIt', 'startedOnly', 'tasksGoOn'])
    say(
      key,
      many(1, 3, () => pick(SAMPLES)),
    )
  for (let i = 0; i < 8; i++)
    say(
      'tasksOver',
      many(1, 4, () => task(['done', 'failed', 'stopped', 'unfinished'])),
    )
  for (let i = 0; i < 8; i++)
    say('taskMessage', task(['done', 'failed', 'stopped', 'unfinished']))
}

// ── the opening ──
for (let i = 0; i < 20; i++) {
  const steps = many(5, 60, () => [pick([20, 40, 85.3, 400]), chance(0.6)])
  const max = pick([OPENING_GUARD_MS, 0, 500])
  const guard = createOpeningGuard(max)
  add(
    'guard',
    [max, steps],
    steps.map(([ms, sounding]) => guard.covers(ms, sounding)),
  )
  const lead = createLead()
  let [now, next] = [0, 0]
  const pieces = many(5, 30, () => [pick([0.01, 0.1, 0.5, 1.2, 5]), pick([0.1, 0.5]), chance(0.1)])
  add(
    'lead',
    [pieces],
    pieces.map(([after, length, silenced]) => {
      now += after
      if (silenced) next = 0
      const at = lead(next, now)
      next = at + length
      return Number(at.toFixed(6))
    }),
  )
}

const out = join(pkg, 'test', 'generated', 'voice_words_cases.json')
const json = `{"catalogs":${JSON.stringify(catalogs)},\n"cases":[\n${cases.map((x) => JSON.stringify(x)).join(',\n')}\n]}\n`
if (!CHECK) {
  writeFileSync(out, json)
  console.log(`wrote ${cases.length} to ${out}`)
} else if (!existsSync(out) || readFileSync(out, 'utf8') !== json) {
  console.error(`${out} is stale: node tool/gen_voice_words_fixtures.mjs`)
  process.exit(1)
} else console.log(`voice_words_cases.json is up to date (${cases.length})`)
