// The composer's FIXTURES for Flutter, generated from the TypeScript (never typed by hand):
// test/generated/composer_cases.json - agent-web-ui's `composer.ts` (slash commands, Enter while
// the agent works or starts, attachments and their bounds, the long-text rule, the menus' keys),
// `image-resize.ts`'s `imageSizeOf` on crafted headers, and the app's model search
// (`apps/app/src/models/model-search.ts`: the picker's rows, pins and recents) run on fixed and
// seeded random inputs - each case the function's name, its arguments and what the TypeScript
// answered. `test/composer_logic_test.dart` runs the Dart port (lib/src/composer/) on the same
// arguments and compares, and runs `--check`.
//
//   node tool/gen_composer_fixtures.mjs           # write them (needs agent-web-ui built: dist/)
//   node tool/gen_composer_fixtures.mjs --check   # fail when they are stale
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const pkg = join(here, '..')
const dist = join(pkg, '..', 'agent-web-ui', 'dist')
const CHECK = process.argv.includes('--check')
const OUT = join(pkg, 'test', 'generated', 'composer_cases.json')

if (!existsSync(join(dist, 'index.js'))) {
  console.error('agent-web-ui is not built: pnpm nx build @dudko.dev/agent-web-ui')
  process.exit(2)
}
const U = await import(pathToFileURL(join(dist, 'index.js')).href)
const S = await import(
  pathToFileURL(join(pkg, '..', '..', 'apps', 'app', 'src', 'models', 'model-search.ts')).href
)

// A seeded generator (mulberry32): the same cases on every run.
let seed = 0xc0de
const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = seed
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const int = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1))
const pick = (xs) => xs[int(0, xs.length - 1)]
const ALPHABET = ['a', 'b', 'c', ' ', '\n', 'é', '😀', 'ж', '`', '-', 'x', 'y', '\r\n', '👍🏽']
const str = (lo, hi) => Array.from({ length: int(lo, hi) }, () => pick(ALPHABET)).join('')

const cases = []
const add = (fn, args, out) => cases.push({ fn, args, out: out === undefined ? null : out })

// ── slash commands ────────────────────────────────────────────────────────────
for (const t of [
  '/compact',
  '  /Orchestrate  build a site\nwith pages',
  '/',
  '/ask-all',
  'hello /x',
  '/think high',
  '/a_b-c d',
  '/név',
  '',
])
  add('parseSlash', [t], U.parseSlash(t) ?? null)

for (const busy of [false, true])
  for (const steering of [false, true])
    for (const raw of ['', 'go on', '/stop'])
      for (const hasAttachments of [false, true])
        add(
          'steerIntent',
          [{ raw, busy, steering, hasAttachments }],
          U.steerIntent({ raw, busy, steering, hasAttachments }),
        )

for (const status of ['idle', 'initializing', 'ready', 'running', 'error'])
  for (const ready of [false, true])
    for (const disabled of [false, true]) {
      for (const hasContent of [false, true])
        add(
          'notReadyIntent',
          [{ status, ready, disabled, hasContent }],
          U.notReadyIntent({ status, ready, disabled, hasContent }),
        )
      add('notReadyReason', [{ status, disabled }], U.notReadyReason({ status, disabled }))
      add(
        'waitingSendStep',
        [{ status, ready, disabled }],
        U.waitingSendStep({ status, ready, disabled }),
      )
    }

for (const kind of [undefined, 'action', 'prefix'])
  for (const args of [undefined, 'optional', 'required']) {
    const cmd = { ...(kind ? { kind } : {}), ...(args ? { args } : {}) }
    add('commandNeedsText', [cmd], U.commandNeedsText(cmd))
    add('commandPickAction', [cmd], U.commandPickAction(cmd))
    for (const a of ['', 'x'])
      for (const hasAttachments of [false, true])
        add(
          'commandSubmitIntent',
          [{ command: cmd, args: a, hasAttachments }],
          U.commandSubmitIntent({ command: cmd, args: a, hasAttachments }),
        )
  }
for (const a of ['', 'x'])
  add(
    'commandSubmitIntent',
    [{ command: null, args: a, hasAttachments: false }],
    U.commandSubmitIntent({ command: undefined, args: a, hasAttachments: false }),
  )

const needsText = (name) => `Type your text after /${name}, then press Enter.`
for (const cmd of [
  { name: 'orchestrate', description: 'Run as a graph', argsHint: 'Describe the task.' },
  { name: 'x', description: 'Desc' },
  { name: 'y', description: '  ', argsHint: '   ' },
])
  add(
    'commandNeedsTextNotice',
    [cmd],
    U.commandNeedsTextNotice(cmd, { commandNeedsText: needsText }),
  )

for (const e of [
  'Plan a trip:\nday 1…',
  '  A short one  ',
  'Ends with a colon：',
  'x'.repeat(79),
  'y'.repeat(80),
  'z'.repeat(81),
  `${'word '.repeat(30)}\nmore`,
  '',
  'one\r\ntwo',
]) {
  add('commandExampleTitle', [e], U.commandExampleTitle(e))
  add('commandWithExample', ['go', e], U.commandWithExample({ name: 'go' }, e))
}

const cmds = [
  { name: 'compact', description: 'Summarise the conversation' },
  { name: 'new', description: 'Clear this conversation' },
  { name: 'ask', description: 'Ask before tools' },
  { name: 'ask-all', description: 'Ask before every tool call' },
  { name: 'Chess-Coach', description: 'Coach a game of chess' },
  { name: 'stop', description: 'Stop the current answer' },
]
for (const q of ['', 'a', 'ASK', 'c', 'chess', 'tool', 'zzz', 'st'])
  add(
    'filterCommands',
    [cmds, q],
    U.filterCommands(cmds, q).map((c) => c.name),
  )

// ── attachments ──────────────────────────────────────────────────────────────
for (const [mt, name] of [
  ['image/png', 'a.png'],
  ['application/pdf', 'a.bin'],
  ['application/octet-stream', 'Report.PDF'],
  ['text/plain', 'x'],
  ['application/json', 'x'],
  ['application/vnd.ms-excel', 'data.CSV'],
  ['application/x-sh', 'run'],
  ['application/zip', 'a.zip'],
  ['', 'notes.MD'],
  ['', 'component.tsx'],
  ['', 'x.yml'],
  ['', 'Dockerfile'],
])
  add('attachmentKindOf', [mt, name], U.attachmentKindOf(mt, name))

for (let i = 0; i < 40; i++) {
  const text = str(0, 60)
  add('lineCountOf', [text], U.lineCountOf(text))
  const max = int(0, 70)
  const ex = U.textExcerpt(text, max)
  add('textExcerpt', [text, max], ex)
  add('excerptNote', [ex, text.length, pick(['fs_read', 'files_read'])], null)
  cases[cases.length - 1].out = U.excerptNote(ex, text.length, cases[cases.length - 1].args[2])
}

for (const [t, max] of [
  ['ab😀cd', 3],
  ['😀😀😀', 5],
  ['line one\nline two😀x', 19],
])
  add('textExcerpt', [t, max], U.textExcerpt(t, max))

const att = (o) => ({ id: o.name, mediaType: 'text/plain', bytes: 1, ...o })
const sets = [
  [],
  [att({ name: 'a.txt', kind: 'text', text: 'hello' })],
  [att({ name: 'b.md', kind: 'text', text: 'has ```fence``` inside', path: '/attachments/b.md' })],
  [
    att({
      name: 'long.txt',
      kind: 'text',
      text: Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n'),
      path: '/attachments/long.txt',
    }),
    att({ name: 'conv.md', kind: 'text', text: 'x'.repeat(200), path: '/a/conv.md', converted: true }),
    att({ name: 'nopath.txt', kind: 'text', text: 'y'.repeat(200) }),
  ],
  [
    att({ name: 'photo  "one".jpg', kind: 'image', mediaType: 'image/jpeg', path: '/attachments/p.jpg' }),
    att({ name: 'r.pdf', kind: 'pdf', mediaType: 'application/pdf', path: '/attachments/r.pdf' }),
    att({ name: 'z.zip', kind: 'file', mediaType: 'application/zip', path: '/attachments/z.zip' }),
    att({ name: 'nopath.png', kind: 'image', mediaType: 'image/png' }),
  ],
]
for (const files of sets)
  for (const opts of [{}, { excerptChars: 50 }, { excerptChars: 120, readTool: 'ws_read' }])
    add('withAttachments', ['Look at these', files, opts], U.withAttachments('Look at these', files, opts))

for (const kind of ['text', 'image', 'pdf', 'file'])
  for (const mediaType of ['image/png', 'image/gif', 'image/svg+xml', 'application/pdf'])
    for (const imageMaxDimension of [1568, false])
      for (const converts of [false, true])
        add(
          'attachmentTransformOf',
          [{ kind, mediaType, imageMaxDimension, converts }],
          U.attachmentTransformOf({ kind, mediaType, imageMaxDimension, converts }),
        )

const B = U.ATTACHMENT_BOUNDS
const small = { ...B, maxBytes: 100, maxSourceBytes: 50, imageMaxSourcePixels: 1000, maxImages: 2, maxTotalBytes: 300 }
for (const bounds of [B, small])
  for (const bytes of [10, 60, 101, 25 * 1024 * 1024, 60 * 1024 * 1024])
    for (const pixels of [undefined, 999, 1001, 300_000_000])
      for (const stage of ['original', 'sent'])
        for (const transform of ['none', 'downscale', 'convert'])
          add(
            'attachmentOverLimit',
            [{ bytes, ...(pixels !== undefined ? { pixels } : {}) }, stage, transform, bounds],
            U.attachmentOverLimit({ bytes, pixels }, stage, transform, bounds) ?? null,
          )

for (let i = 0; i < 30; i++) {
  const inMessage = Array.from({ length: int(0, 4) }, () => ({
    kind: pick(['image', 'text', 'pdf']),
    bytes: int(0, 150),
  }))
  const next = { kind: pick(['image', 'text', 'file']), bytes: int(0, 150) }
  add('messageOverLimit', [inMessage, next, small], U.messageOverLimit(inMessage, next, small) ?? null)
}

for (const files of [[], ['a.png'], ['a.png', 'b c.pdf']])
  add(
    'attachmentLabel',
    ['Hi', files],
    U.attachmentLabel(
      'Hi',
      files.map((name) => ({ name })),
    ),
  )

for (const kind of ['text', 'image', 'pdf', 'file'])
  for (const caps of [
    null,
    { images: false, pdf: false, files: false },
    { images: true, pdf: true, files: true },
    {},
  ])
    for (const canConvertPdf of [false, true])
      add(
        'attachmentRefusal',
        [kind, caps, canConvertPdf],
        U.attachmentRefusal(kind, caps ?? undefined, canConvertPdf) ?? null,
      )

// ── menus, clocks, the long-text rule ────────────────────────────────────────
for (const opts of [
  [],
  [{ id: 'a' }, { id: 'b' }],
  [{ id: 'a', section: 'X' }, { id: 'b', section: 'X' }, { id: 'c' }, { id: 'd', section: 'X' }],
  [{ id: 'a', section: '' }, { id: 'b', section: 'Y' }],
])
  add(
    'menuSections',
    [opts],
    U.menuSections(opts).map((s) => ({ section: s.section ?? null, ids: s.options.map((o) => o.id) })),
  )
for (const key of ['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter'])
  for (const index of [-1, 0, 2, 4])
    for (const count of [0, 1, 5])
      add('menuKeyTarget', [key, index, count], U.menuKeyTarget(key, index, count) ?? null)

for (const ms of [-5, 0, 950, 59_999, 61_000, 3_599_000, 3_725_000, 90_061_000]) {
  add('formatElapsed', [ms], U.formatElapsed(ms))
  add('formatClock', [ms], U.formatClock(ms))
}

for (const [count, max] of [
  [0, 10],
  [8, 10],
  [9, 10],
  [3599, 4000],
  [3600, 4000],
  [5, 7],
  [6, 7],
])
  add('inputCounterShown', [count, max], U.inputCounterShown(count, max))

for (const t of ['a', '😀', '👍🏽', 'é', 'é', '\r\n', 'ab', '🇺🇦', '👨‍👩‍👧', '', 'x\r\ny\rz'])
  add('isOneCharacter', [t], U.isOneCharacter(t)), add('boxLength', [t], U.boxLength(t))

for (let i = 0; i < 60; i++) {
  const current = str(0, 12)
  const start = int(0, current.length)
  const end = int(start, current.length)
  const inserted = pick([str(0, 6), pick(['a', '😀', '👍🏽', '\r\n'])])
  const max = pick([undefined, 5, 10, 14])
  const attachments = rnd() < 0.5
  const fromBox = rnd() < 0.5
  const input = { current, start, end, inserted, max, attachments, fromBox }
  add('insertionFits', [current, start, end, inserted, max ?? 10], U.insertionFits(current, start, end, inserted, max ?? 10))
  add('longTextRoute', [{ ...input, max: max ?? null }], U.longTextRoute(input))
}

for (let i = 0; i < 60; i++) {
  const prev = str(0, 10)
  const at = int(0, prev.length)
  const removed = int(0, Math.min(3, prev.length - at))
  const ins = str(0, 8)
  const next = prev.slice(0, at) + ins + prev.slice(at + removed)
  const max = int(0, 14)
  add('overflowOf', [prev, next, max], U.overflowOf(prev, next, max)?.inserted ?? null)
}
add('overflowOf', ['a😀b', 'a😀😀b', 3], U.overflowOf('a😀b', 'a😀😀b', 3)?.inserted ?? null)
add('overflowOf', ['😀', '😀😀', 1], U.overflowOf('😀', '😀😀', 1)?.inserted ?? null)

{
  const at = new Date(2026, 10, 30, 14, 5, 9)
  const stamp = [2026, 11, 30, 14, 5, 9]
  for (const [kind, taken] of [
    ['pasted', []],
    ['dictation', []],
    ['pasted', ['pasted-2026-11-30-140509.txt', 'pasted-2026-11-30-140509-2.txt']],
  ])
    add('longTextName', [stamp, kind, taken], U.longTextName(at, kind, taken))
}

for (const d of [
  'data:image/png;base64,iVBORw0KGgo=',
  'data:,Hello%2C%20World',
  'data:text/plain;charset=utf-8,x',
  'data:text/plain,line1\nline2',
])
  add('dataUrlParts', [d], (() => {
    try {
      return U.dataUrlParts(d)
    } catch {
      return { throws: true }
    }
  })())
for (const n of ['a b.txt', 'отчёт.pdf', '', '..', `${'x'.repeat(100)}.md`, 'ok-name_1.tar.gz', '😀'])
  add('attachmentFileName', [n], U.attachmentFileName(n))
{
  const takenSets = [
    [],
    ['/attachments/a.txt'],
    ['/attachments/a.txt', '/attachments/a-2.txt'],
    ['/attachments/noext', '/attachments/noext-2'],
  ]
  for (const name of ['a.txt', 'noext', '.hidden'])
    for (const taken of takenSets)
      add(
        'freeAttachmentPath',
        [name, taken],
        await U.freeAttachmentPath(name, async (p) => taken.includes(p)),
      )
}

// ── image headers (imageSizeOf) and the downscaled size ─────────────────────
const bytes = (...xs) => Uint8Array.from(xs.flat())
const be32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
const be16 = (n) => [(n >>> 8) & 255, n & 255]
const le16 = (n) => [n & 255, (n >>> 8) & 255]
const le24 = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255]
const ascii = (s) => [...s].map((c) => c.charCodeAt(0))
const png = (w, h) =>
  bytes([0x89], ascii('PNG\r\n\x1a\n'), be32(13), ascii('IHDR'), be32(w), be32(h), [8, 6, 0, 0, 0], new Array(8).fill(0))
const webpX = (w, h) =>
  bytes(ascii('RIFF'), be32(0), ascii('WEBP'), ascii('VP8X'), be32(10), [0, 0, 0, 0], le24(w - 1), le24(h - 1), [0, 0])
const webpL = (w, h) => {
  const bits = ((w - 1) & 0x3fff) | (((h - 1) & 0x3fff) << 14)
  return bytes(ascii('RIFF'), be32(0), ascii('WEBP'), ascii('VP8L'), be32(0), [0x2f], le16(bits & 0xffff), le16(bits >>> 16), [0, 0, 0, 0, 0])
}
const webpLossy = (w, h) =>
  bytes(ascii('RIFF'), be32(0), ascii('WEBP'), ascii('VP8 '), be32(0), [0, 0, 0], [0x9d, 0x01, 0x2a], le16(w), le16(h), [0, 0])
const jpeg = (w, h, extra = []) =>
  bytes([0xff, 0xd8], extra, [0xff, 0xe0], be16(16), new Array(14).fill(0), [0xff, 0xff], [0xff, 0xc2], be16(17), [8], be16(h), be16(w), new Array(12).fill(0))
const headers = {
  png: png(4000, 3000),
  pngZero: png(0, 10),
  webpX: webpX(16320, 12240),
  webpL: webpL(800, 600),
  webpLBad: (() => {
    const b = webpL(800, 600)
    b[20] = 0x2e
    return b
  })(),
  webpLossy: webpLossy(1920, 1080),
  jpeg: jpeg(640, 480),
  jpegExif: jpeg(6000, 4000, [[0xff, 0xe1], be16(2000), new Array(1998).fill(7)].flat()),
  jpegScan: bytes([0xff, 0xd8, 0xff, 0xda, 0, 4, 0, 0], new Array(30).fill(0)),
  gif: bytes(ascii('GIF89a'), new Array(30).fill(0)),
  short: bytes([0x89, 0x50]),
}
for (const [name, b] of Object.entries(headers))
  add('imageSizeOf', [name, Buffer.from(b).toString('base64')], (await U.imageSizeOf(new Blob([b]))) ?? null)

// What `downscaleImage` draws a picture at: the TypeScript's own formula.
const target = (width, height, maxDimension = 1568, maxPixels = 1_150_000) => {
  const scale = Math.min(1, maxDimension / Math.max(width, height), Math.sqrt(maxPixels / Math.max(1, width * height)))
  if (scale >= 1) return null
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}
for (const [w, h, d, p] of [
  [4000, 3000],
  [1568, 700],
  [1000, 1000],
  [1200, 1000],
  [30000, 1],
  [1, 30000],
  [16320, 12240, 800, 500000],
  [3, 2, 1, 1],
])
  add('downscaleSize', [w, h, d ?? 1568, p ?? 1_150_000], target(w, h, d, p))

// ── the model picker (the app's model-search.ts) ─────────────────────────────
const models = [
  ['openrouter', 'OpenRouter', 'anthropic/claude-sonnet-4.5', 'Claude Sonnet 4.5'],
  ['openrouter', 'OpenRouter', 'openai/gpt-5', 'GPT-5'],
  ['openrouter', 'OpenRouter', 'openai/gpt-5-mini', 'GPT-5 mini'],
  ['openrouter', 'OpenRouter', 'google/gemini-3-pro', 'Gemini 3 Pro'],
  ['openrouter', 'OpenRouter', 'x-ai/grok-4', 'Grok 4'],
  ['openrouter', 'OpenRouter', 'workers-ai/@cf/meta/llama-4', 'Llama 4 (Workers AI)'],
  ['google', 'Google', 'gemini-3-flash', 'Gemini 3 Flash'],
  ['google', 'Google', 'gemini-3-pro', 'Gemini 3 Pro'],
  ['openai', 'OpenAI', 'gpt-5', 'GPT-5'],
  ['openai', 'OpenAI', 'o4-mini', 'o4 mini'],
  ['anthropic', 'Anthropic', 'claude-haiku-4-5', 'Claude Haiku 4.5'],
  ['ollama', 'Your server', 'qwen3:8b', 'qwen3:8b'],
  ['zed', 'zeta', 'Zeta/x', 'Upper vendor'],
].map(([provider, providerLabel, id, label]) => ({ provider, providerLabel, model: { id, label } }))
const flat = (m) => ({ provider: m.provider, providerLabel: m.providerLabel, id: m.model.id, label: m.model.label })
const rowOut = (r) =>
  r.kind === 'head'
    ? { head: true, key: r.key, label: r.label, special: r.special ?? null }
    : { head: false, key: r.key, id: r.item.model.id, provider: r.item.provider, group: r.group }
const pins = [
  { provider: 'openai', id: 'gpt-5' },
  { provider: 'nowhere', id: 'gone' },
]
const recents = [
  { provider: 'google', id: 'gemini-3-flash' },
  { provider: 'openai', id: 'gpt-5' },
  { provider: 'openrouter', id: 'x-ai/grok-4' },
]
for (const q of ['', 'gpt5', 'GPT-5', 'gemini pro', 'claude', 'open', 'llama', 'qwen3 8', 'zzz', 'x ai'])
  for (const [pinned, recent] of [
    [[], []],
    [pins, recents],
  ])
    add(
      'pickerRows',
      [models.map(flat), q, pinned, recent],
      S.pickerRows(models, { query: q, pinned, recent }).map(rowOut),
    )
for (const q of ['', '  GPT-5  turbo ', 'a.b:c/d@e_f', '-'])
  add('queryWords', [q], S.queryWords(q))
for (const [t, w] of [
  ['GPT-5 mini', 'gpt5'],
  ['claude-sonnet-4.5', 'sonnet45'],
  ['Gemini 3 Pro', 'pro'],
  ['x', ''],
  ['abc', 'zz'],
])
  add('findIn', [t, w], S.findIn(t, w) ?? null)
for (const [label, q] of [
  ['GPT-5 mini', 'mini gpt'],
  ['Claude Sonnet 4.5', 'son 4 cla'],
  ['aaa', 'a a'],
])
  add('highlightsOf', [label, S.queryWords(q)], S.highlightsOf(label, S.queryWords(q)))
{
  const rows = S.pickerRows(models, { query: '', pinned: pins, recent: recents })
  for (const i of [0, 1, 3, 7, 40]) add('headingAt', [models.map(flat), pins, recents, i], S.headingAt(rows, i)?.key ?? null)
}
{
  const a = { provider: 'a', id: '1' }
  const b = { provider: 'b', id: '2' }
  const c = { provider: 'c', id: '3' }
  for (const [list, choice, max] of [
    [[], a, 3],
    [[a, b], a, 3],
    [[a, b], c, 2],
    [[b, c], a, 3],
  ]) {
    add('togglePin', [list, choice, max], S.togglePin(list, choice, max))
    add('withRecent', [list, choice, max], S.withRecent(list, choice, max))
  }
}

const json = `${JSON.stringify(cases, null, 1)}\n`
if (CHECK) {
  const now = existsSync(OUT) ? readFileSync(OUT, 'utf8') : ''
  if (now !== json) {
    console.error(`${OUT} is stale: node tool/gen_composer_fixtures.mjs`)
    process.exit(1)
  }
  console.log(`composer fixtures up to date (${cases.length} cases)`)
} else {
  writeFileSync(OUT, json)
  console.log(`wrote ${cases.length} cases to ${OUT}`)
}
