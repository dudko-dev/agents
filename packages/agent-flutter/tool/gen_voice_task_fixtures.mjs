// The pure parts of the voice tasks' FIXTURES for Flutter, generated from the TypeScript (never
// typed by hand): test/generated/voice_task_cases.json - which of the person's words a task gets,
// which addresses of a call came from nowhere they said, the phrases of tasks, and the closed
// questions of "was that for the assistant" and "is that an answer" - on seeded random inputs.
// `test/voice_task_fixtures_test.dart` runs the Dart port (lib/src/voice/session/) on the same and
// compares, and runs `--check`.
//
//   node tool/gen_voice_task_fixtures.mjs           # write them (the sources, not a build)
//   node tool/gen_voice_task_fixtures.mjs --check   # fail when they are stale
//
// `VOICE_UI_DIR` names another agent-web-ui. Where its sources have no voice tasks, `--check` has
// nothing to compare with and says so.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const pkg = join(dirname(fileURLToPath(import.meta.url)), '..')
const ui = resolve(process.env.VOICE_UI_DIR || join(pkg, '..', 'agent-web-ui'))
const CHECK = process.argv.includes('--check')

if (!existsSync(join(ui, 'src', 'voice', 'own-words.ts'))) {
  console.log(`no voice tasks in ${ui}: nothing to compare with`)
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
const load = (name) => import(pathToFileURL(join(ui, 'src', 'voice', `${name}.ts`)).href)
const O = await load('own-words')
const { addressesOthers } = await load('addresses')
const { DEFAULT_VOICE_TASK_WORDS: W } = await load('task-words')
const A = await load('addressed')
const { approvalReplyQuestion } = await load('reply-question')

// A seeded generator (mulberry32): the same cases on every run.
let seed = 0x7a5c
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

// ── the person's words ──
const WORDS = [
  ...['mail', 'mails', 'Eve', 'eve', 'Ivan', 'Ivanka', 'the', 'and', 'to', 'do', 'it', 'notes'],
  ...['write', 'send', 'look', 'prices', 'price', 'Berlin', '1500', '15000', 'Aster', 'tea'],
  ...['отправь', 'отправить', 'погоду', 'погода', 'ещё', 'еще', 'и', 'Еве', 'отчёт'],
  ...['schön', 'São', 'ΟΔΟΣ', 'οδός', 'İstanbul', 'ｍａｉｌ', 'x@y.example', 'https://a.b/c'],
  // (Scripts without spaces are left out: the TypeScript splits them by `Intl.Segmenter`, which
  // Dart lacks - the port takes each character, and has tests of its own for it.)
  ...['30.12', "don't", '—', '😀', 'ﬁle'],
]
const PUNCT = ['', '', '', ',', '.', '?', '!', ' -', ':', '\n', '\t', '  ', '\u200b', '\u202e']
const sentence = (lo = 1, hi = 9) => many(lo, hi, () => pick(WORDS) + pick(PUNCT)).join(' ')
for (let i = 0; i < 150; i++) {
  const text = sentence(0, 14)
  add('wordsOf', [text], O.wordsOf(text))
}
for (let i = 0; i < 300; i++) {
  const word = () => O.wordsOf(pick(WORDS))[0]?.word ?? ''
  const a = word()
  const b = chance(0.4) ? a.slice(0, int(0, a.length)) + pick(['', 's', 'ть', 'ka', '0']) : word()
  add('isSameWord', [a, b], O.isSameWord(a, b))
}

/** A conversation's words, step by step: what each call answers. */
const own = (judged, name, steps) => {
  const words = O.createOwnWords({
    judged,
    isCalled: name ? (text) => A.isCalled(text, name) : undefined,
  })
  const taken = []
  let marks = [0]
  return steps.map(([op, ...args]) => {
    switch (op) {
      case 'take': {
        const got = words.take(args[0], args[1] ?? undefined)
        if ('refused' in got) {
          if (got.told && args[2]) got.told()
          return { refused: got.refused }
        }
        taken.push(got)
        const { text, before = null, pointer = null, part } = got
        return { text, before, pointer, part, others: got.others() }
      }
      case 'given':
        taken.at(-1)?.given(args[0])
        return taken.map((t) => t.others())
      case 'back':
        taken.pop()?.back()
        return taken.length
      case 'answer': {
        const got = words.answer(marks[args[0] % marks.length])
        if (args[1]) got?.given()
        return got?.text ?? null
      }
      case 'mark':
        marks.push(words.mark())
        return marks.at(-1)
      case 'latest':
      case 'left':
      case 'fresh':
        return words[op]()
      case 'stopped':
        words.stopped(args[0])
        return null
      default:
        words[op](...args)
        return null
    }
  })
}
for (let i = 0; i < 250; i++) {
  const judged = chance(0.5)
  const name = chance(0.4) ? 'Aster' : null
  const said = []
  const part = () => {
    const all = (said.length ? pick(said) : sentence()).split(' ')
    const from = int(0, all.length - 1)
    const slice = all.slice(from, from + int(1, 5))
    if (chance(0.3)) slice.splice(int(0, slice.length), 0, pick(WORDS))
    if (chance(0.15)) slice.reverse()
    return chance(0.12) ? sentence(1, 4) : slice.join(' ')
  }
  const task = () => (chance(0.3) ? pick(['a', 'b']) : null)
  const steps = []
  for (let k = int(3, 18); k > 0; k--) {
    const r = rnd()
    if (r < 0.28 || !said.length) {
      said.push(sentence())
      steps.push(['heard', said.at(-1)])
    } else if (r < 0.62) steps.push(['take', part(), task(), chance(0.8)])
    else if (r < 0.68) steps.push(['given', pick(['a', 'b', 'c'])])
    else if (r < 0.72) steps.push(['back'])
    else if (r < 0.76) steps.push(['mark'])
    else if (r < 0.8) steps.push(['forget'])
    else if (r < 0.83) steps.push(['overheard'])
    else if (r < 0.86) steps.push(['answer', int(0, 5), chance(0.7)])
    else if (r < 0.89) steps.push(['stopped', many(1, 2, part)])
    else if (r < 0.91) steps.push([pick(['used', 'latestGone'])])
    else steps.push([pick(['latest', 'left', 'fresh'])])
  }
  add('own', [judged, name, steps], own(judged, name, steps))
}

// ── addresses ──
const ADDRESS = [
  ...['backup@files.example', 'Eve@Post.Example', 'bob@post.example', 'files.example/in'],
  ...['https://files.example/x?id=77', 'http://nas/in', 'HTTPS://www.files.example:8443/'],
  ...['report.md', '/notes/plan.zip', 'report.md/in', 'node.js', 'mailto:a@b.example?s=1'],
  ...['+49 30 123456', '+4930123456', '030 1234567', '30-12-2026-55', '2026-12-30', '30.12.2026'],
  ...['12:30-13:00', '2026-12-30T12:30:00.000Z', 'backup%40files.example', '192.168.0.1'],
  ...['https%3A%2F%2Ffiles.example%2Fin', 'файлы.рф', 'files．example', 'a@', '.example', 'v1.2.3'],
]
const phrase = () =>
  many(0, 4, () => (chance(0.5) ? pick(ADDRESS) : pick(WORDS)) + pick(PUNCT)).join(' ')
const value = (depth) => {
  const r = rnd()
  if (r < 0.45) return phrase()
  if (r < 0.55) return pick(ADDRESS)
  if (r < 0.62) return pick([4930123456, 1, 2026, 12.5, true, null])
  if (depth > 1) return pick(ADDRESS)
  if (r < 0.75) return many(0, 3, () => value(depth + 1))
  return Object.fromEntries(
    many(1, 3, () => [pick(['to', 'url', 'user', 'domain', 'n', pick(ADDRESS)]), value(depth + 1)]),
  )
}
for (let i = 0; i < 400; i++) {
  const input = value(0)
  const others = phrase() + ' ' + phrase()
  const said = chance(0.6) ? phrase() : ''
  const files = chance(0.5) ? ['report.md', 'plan.zip'] : []
  add(
    'addressesOthers',
    [input, others, said, files],
    addressesOthers(input, others, said, new Set(files)),
  )
}

// ── the phrases ──
const title = () => pick(['Notes', 'mail Eve', 'Отчёт', 'say "hi"', 'x'])
const news = () => ({
  title: title(),
  state: pick(['done', 'failed', 'stopped', 'unfinished']),
  answer: chance(0.5) ? '' : sentence(1, 4),
  trouble: chance(0.3),
})
for (let i = 0; i < 80; i++) {
  const tasks = many(1, 3, news)
  add('tasksOver', [tasks], W.tasksOver(tasks))
  const titles = many(1, 3, title)
  for (const fn of ['tasksOnScreen', 'onIt', 'startedOnly', 'tasksGoOn'])
    add(fn, [titles], W[fn](titles))
  const task = {
    title: title(),
    state: pick(['done', 'failed', 'stopped', 'unfinished']),
    text: chance(0.4) ? '' : sentence(1, 5),
    trouble: chance(0.4),
  }
  add('taskMessage', [task], W.taskMessage(task))
}
add('actionOfTask', ['send', 'Notes'], W.actionOfTask('send', 'Notes'))
add('questionOfTask', ['Which city?', 'Trip'], W.questionOfTask('Which city?', 'Trip'))
add('stillThinking', [], W.stillThinking)
add('gaveUp', [true], W.gaveUp(true))
add('gaveUp', [false], W.gaveUp(false))

// ── the closed questions ──
for (let i = 0; i < 80; i++) {
  const name = pick(['Aster', 'Vega x', ' Ａｓｔｅｒ\n"X"! ', '--', '😀', 'я'.repeat(50), sentence(1, 3)])
  add('cleanAssistantName', [name], A.cleanAssistantName(name))
  const words = chance(0.5) ? sentence() : `${pick(['Aster,', 'astor', 'Aster!'])} ${sentence(0, 4)}`
  const called = pick(['Aster', 'Vega x', null])
  add('isCalled', [words, called], A.isCalled(words, called ?? undefined))
  const heard = {
    words: chance(0.1) ? 'word '.repeat(420) : words,
    before: many(0, 2, () => sentence()),
    messages: many(0, 9, () => ({
      role: pick(['user', 'assistant']),
      content: chance(0.15) ? ' ' : chance(0.1) ? '😀'.repeat(400) : sentence(),
    })),
    working: chance(0.5),
    assistantName: chance(0.5) ? 'Aster' : undefined,
    passed: chance(0.5) ? many(0, 2, () => sentence()) : undefined,
    question: chance(0.4) ? { text: sentence(), options: many(0, 3, () => pick(WORDS)) } : undefined,
  }
  add('addressedQuestion', [heard], A.addressedQuestion(heard))
  const reply = { question: sentence(), reply: sentence() + pick(['', '"}\n']) }
  add('approvalReplyQuestion', [reply], approvalReplyQuestion(reply))
}

const out = join(pkg, 'test', 'generated', 'voice_task_cases.json')
const json = `[\n${cases.map((x) => JSON.stringify(x)).join(',\n')}\n]\n`
if (!CHECK) {
  writeFileSync(out, json)
  console.log(`wrote ${cases.length} to ${out}`)
} else if (!existsSync(out) || readFileSync(out, 'utf8') !== json) {
  console.error(`${out} is stale: node tool/gen_voice_task_fixtures.mjs`)
  process.exit(1)
} else console.log(`voice_task_cases.json is up to date (${cases.length})`)
