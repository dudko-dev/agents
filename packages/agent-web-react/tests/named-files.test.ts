import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { VirtualFileSystem } from '@dudko.dev/agent-web'
import {
  FileChips,
  MessageList,
  NAMED_FILES_MAX,
  NAMED_FILES_SCAN_MAX,
  NAMED_FILES_TEXT_MAX,
  NamedFileChips,
  defaultLabels,
  namedFilesOf,
  pathsNamedIn,
  workspacePathOf,
  type ChatMessage,
} from '../dist/index.js'

// The workspace files an answer NAMES (`<MessageList showNamedFiles>`): which forms are read, in
// which order, and the guards - only a file of the workspace's listing, never a path outside it,
// at most NAMED_FILES_MAX. The live chips (viewer, download, a file deleted later) are in the
// app's e2e/named-files.spec.ts.

const html = (node: Parameters<typeof renderToStaticMarkup>[0]): string =>
  renderToStaticMarkup(node)

// ── the scan: the forms ──────────────────────────────────────────────────────

test('an inline code span that is a path, with one or two backticks', () => {
  assert.deepEqual(pathsNamedIn('Found `/attachments/IMG_1756_1_.png` and ``/media/a`b.jpg``.'), [
    '/attachments/IMG_1756_1_.png',
    '/media/a`b.jpg',
  ])
  // One space inside each end is the span's, not the path's.
  assert.deepEqual(pathsNamedIn('`` /notes/a.md ``'), ['/notes/a.md'])
  // A name with spaces in it, as the whole span.
  assert.deepEqual(pathsNamedIn('`/notes/My notes.md`'), ['/notes/My notes.md'])
})

test('a Markdown link or image destination, bare, in <…>, with a title, percent-decoded', () => {
  assert.deepEqual(
    pathsNamedIn(
      [
        'See [the photo](/attachments/photo.jpg) and ![made](/media/image-1.jpg "the picture").',
        'Also [notes](</notes/my notes.md>) and [report](/reports/q%203.csv).',
      ].join('\n'),
    ),
    ['/attachments/photo.jpg', '/media/image-1.jpg', '/notes/my notes.md', '/reports/q 3.csv'],
  )
})

test('in the order named, each once', () => {
  assert.deepEqual(pathsNamedIn('[b](/b.png) then `/a.png`, `/b.png` again and [a](/a.png)'), [
    '/b.png',
    '/a.png',
  ])
})

test('not read: plain words, URLs, fenced code blocks, a link inside a code span', () => {
  assert.deepEqual(pathsNamedIn('see /notes.md or https://x.test/a.png'), [])
  assert.deepEqual(pathsNamedIn('[x](https://x.test/a.png) [y](//host/a.png) [z](a.png)'), [])
  assert.deepEqual(
    pathsNamedIn(
      [
        'Run this:',
        '```sh',
        'cat `/etc/passwd`',
        '[x](/in-fence.md)',
        '```',
        '~~~',
        '`/tilde.md`',
        '~~~',
        'and `/after.md`',
      ].join('\n'),
    ),
    ['/after.md'],
  )
  // A fence that is never closed hides the rest (as Markdown draws it: all code).
  assert.deepEqual(pathsNamedIn('```\n`/a.md`'), [])
  // A link written inside a code span is code.
  assert.deepEqual(pathsNamedIn('`[a](/a.md)`'), [])
})

test('a path is absolute, one line, no empty / . / .. segment, no backslash, not a folder', () => {
  assert.equal(workspacePathOf('/a/b.png'), '/a/b.png')
  for (const bad of [
    'a/b.png',
    '//host/a.png',
    '/',
    '/a/../etc/passwd',
    '/../a',
    '/a/./b',
    '/a//b',
    '/a/b/',
    '/a\\b',
    '/a\nb',
    '/a\u0000b',
    '/a /b',
    `/${'x'.repeat(512)}`,
  ]) {
    assert.equal(workspacePathOf(bad), undefined, JSON.stringify(bad))
  }
  // Never normalised into another path: what is looked up is what was written.
  assert.deepEqual(pathsNamedIn('`/a/../b.md` [x](/a/./b.md) `/a//b.md`'), [])
})

test('the scan reads at most NAMED_FILES_SCAN_MAX distinct paths', () => {
  const text = Array.from({ length: NAMED_FILES_SCAN_MAX + 50 }, (_, i) => `\`/f${i}.md\``).join(
    ' ',
  )
  const paths = pathsNamedIn(text)
  assert.equal(paths.length, NAMED_FILES_SCAN_MAX)
  assert.equal(paths[0], '/f0.md')
})

test('guard: a destination is percent-decoded BEFORE the path rules - no encoded trick is a path', () => {
  const tricks = [
    '[a](/a/%2e%2e/b.png)', // `..`
    '[b](/a/%2E%2E/b.png)',
    '[c](/a/.%2e/b.png)',
    '[d](/%2F%2Fhost/a.png)', // `//host` after the first slash
    '[e](%2F%2Fhost/a.png)', // `//host`
    '[f](/%2Fetc/passwd)', // an empty segment
    '[g](/a%5Cb.png)', // a backslash
    '[h](/a%5C..%5Cb.png)',
    '[i](/a%00b.png)', // a control character
    '[j](/a%0Ab.png)', // a line break
    '[k](/a/b%2F)', // a folder
    '[l](javascript:alert(1))',
    '[m](javascript:%2F%2F%0Aalert(1))',
    '[n](data:text/html,%3Cscript%3Ealert(1)%3C/script%3E)',
    '[o](data:image/png;base64,iVBORw0KGgo=)',
    '![p](/%2e%2e/p.png)',
    '[q](</a/%2e%2e/b.png>)',
  ]
  for (const t of tricks) assert.deepEqual(pathsNamedIn(t), [], t)
  // A listing that held those names as they decode would still not be asked.
  const asked: string[] = []
  namedFilesOf(pathsNamedIn(tricks.join(' ')), (p) => (asked.push(p), true))
  assert.deepEqual(asked, [])
  // The same encodings of ordinary characters are read (decoded, then checked).
  assert.deepEqual(pathsNamedIn('[r](/reports/q%203.csv) [s](/a/%C3%A9t%C3%A9.png)'), [
    '/reports/q 3.csv',
    '/a/été.png',
  ])
})

// ── the scan's cost ──────────────────────────────────────────────────────────

/** The fastest of up to three runs (one is enough when it is far over or well under `bound`). */
const fastest = (run: () => void, bound: number): number => {
  let best = Infinity
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now()
    run()
    best = Math.min(best, performance.now() - t0)
    if (best < bound / 5 || best > bound * 10) break
  }
  return best
}

/** A text of `n` characters: a path first (so it is scanned), `s`, then plain words. */
const padded = (s: string, n = NAMED_FILES_TEXT_MAX): string => {
  const head = `\`/a.md\` ${s}`
  return (head + ' x'.repeat(Math.ceil((n - head.length) / 2))).slice(0, n)
}

test('the scan is linear: texts built to make a backtracking scan crawl finish in well under 50 ms', () => {
  // Measured here: under 2 ms each; the regexes this replaced took 0.7 s to 5.6 s on the same.
  const BOUND = 50
  const texts: Record<string, string> = {
    'a run of 100 backticks that nothing closes': padded('`'.repeat(100)),
    'runs of every length 1-20, none closed': padded(
      Array.from({ length: 20 }, (_, i) => '`'.repeat(i + 1)).join(' w '),
    ),
    'runs of every length 1-440, none closed': padded(
      Array.from({ length: 440 }, (_, i) => '`'.repeat(i + 1)).join(' w '),
    ),
    'one line of [': `/${'['.repeat(NAMED_FILES_TEXT_MAX - 1)}`,
    'a link opened 25,000 times, never closed': `/${'[a]('.repeat(25_000)}`,
    'titles never closed': '[a](/x "'.repeat(12_500),
    'all of it at once': ("[a](/x '" + '[b](<' + '` ' + '``` ').repeat(7_000),
    'a million characters (the scan reads the first 100,000)': padded('`'.repeat(100), 1_000_000),
  }
  for (const [name, text] of Object.entries(texts)) {
    let paths: string[] = []
    const ms = fastest(() => (paths = pathsNamedIn(text)), BOUND)
    assert.ok(ms < BOUND, `${name}: ${ms.toFixed(1)} ms`)
    assert.ok(paths.length <= 1, name)
  }
})

test('only the first NAMED_FILES_TEXT_MAX characters are scanned', () => {
  assert.equal(NAMED_FILES_TEXT_MAX, 100_000)
  const before = '`/first.md` '
  // `/edge.md`'s span is cut by the limit (its closing backtick is past it), `/after.md` is past it.
  const text =
    before + 'x'.repeat(NAMED_FILES_TEXT_MAX - before.length - 5) + '`/edge.md` `/after.md`'
  assert.deepEqual(pathsNamedIn(text), ['/first.md'])
  assert.deepEqual(pathsNamedIn(text.slice(0, NAMED_FILES_TEXT_MAX + 5)), ['/first.md'])
  // A text with its only slash past the limit is not scanned at all.
  assert.deepEqual(pathsNamedIn(`${'y'.repeat(NAMED_FILES_TEXT_MAX)} \`/late.md\``), [])
})

/**
 * The regexes the scan had before it was made linear - kept here, frozen, as the reference: on
 * ordinary Markdown (every code span closed) the scan finds exactly what they found.
 */
const regexScan = (text: string): string[] => {
  const CODE_SPAN = /(`+)([\s\S]*?[^`])\1(?!`)/g
  const LINK =
    /!?\[[^\]\n]*\]\(\s*(<[^<>\n]+>|[^\s()<>]+)(?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?\s*\)/g
  const lines = text.split('\n')
  let fence: { char: string; size: number } | undefined
  for (let i = 0; i < lines.length; i++) {
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(lines[i])
    if (!fence) {
      if (open && !(open[1][0] === '`' && lines[i].slice(open[0].length).includes('`'))) {
        fence = { char: open[1][0], size: open[1].length }
        lines[i] = ' '.repeat(lines[i].length)
      }
      continue
    }
    const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(lines[i])
    if (close && close[1][0] === fence.char && close[1].length >= fence.size) fence = undefined
    lines[i] = ' '.repeat(lines[i].length)
  }
  let masked = lines.join('\n')
  const found: { at: number; path: string }[] = []
  for (const m of masked.matchAll(CODE_SPAN)) {
    let inner = m[2]
    if (inner.length > 2 && inner.startsWith(' ') && inner.endsWith(' ')) inner = inner.slice(1, -1)
    const path = workspacePathOf(inner)
    if (path) found.push({ at: m.index, path })
  }
  masked = masked.replace(CODE_SPAN, (span) => ' '.repeat(span.length))
  for (const m of masked.matchAll(LINK)) {
    const dest = m[1].startsWith('<') ? m[1].slice(1, -1) : m[1]
    let d = dest
    try {
      d = dest.includes('%') ? decodeURIComponent(dest) : dest
    } catch {
      /* as written */
    }
    const path = workspacePathOf(d)
    if (path) found.push({ at: m.index, path })
  }
  found.sort((a, b) => a.at - b.at)
  return [...new Set(found.map((f) => f.path))].slice(0, NAMED_FILES_SCAN_MAX)
}

test('the same paths as the regexes it replaced, on ordinary Markdown', () => {
  const answers = [
    'Found `/attachments/IMG_1756_1_.png` and ``/media/a`b.jpg``.',
    '`` /notes/a.md `` and ``` /notes/b.md ``` and `code` and `/c.md`',
    'See [the photo](/attachments/photo.jpg) and ![made](/media/image-1.jpg "the picture").\n' +
      "Also [notes](</notes/my notes.md>), [report](/reports/q%203.csv) and ![p](/p.png 't').",
    '[b](/b.png) then `/a.png`, `/b.png` again and [a](/a.png) and [q](/q.md (title))',
    'Run this:\n```sh\ncat `/etc/passwd`\n[x](/in-fence.md)\n```\n~~~\n`/t.md`\n~~~\nand `/after.md`',
    '`[a](/a.md)` is code; [z](/z.md) is a link; [w](https://x.test/w.png) and [v](//h/v.png) are not',
    '# Report\n\n| file | size |\n| --- | --- |\n| `/data/a.csv` | 2 kB |\n| [b](/data/b.csv) | 1 kB |\n',
    '- `/one.md`\n- `/two.md`\n  - [three](/three.md)\n\n> quoted `/four.md`\n\n    indented `/five.md`',
    (
      'Here is `/attachments/a.png` and [b](/media/b.jpg "t"). Some `code`, ``a`b``, ' +
      '[c](</n/my n.md>), `x` and `y`.\n'
    ).repeat(900),
  ]
  for (const text of answers) {
    assert.deepEqual(pathsNamedIn(text), regexScan(text), text.slice(0, 60))
  }
  const many = Array.from({ length: 300 }, (_, i) => `\`/f${i}.md\` [l${i}](/l${i}.md)`).join(' ')
  assert.deepEqual(pathsNamedIn(many), regexScan(many))
})

// ── namedFilesOf: the guards ─────────────────────────────────────────────────

test('guard: only a path that exists in the workspace listing is kept', () => {
  const listing = new Set(['/attachments/a.png', '/media/b.jpg'])
  const named = pathsNamedIn('`/attachments/a.png` `/missing.png` [b](/media/b.jpg) `/etc/passwd`')
  assert.deepEqual(
    namedFilesOf(named, (p) => listing.has(p)),
    ['/attachments/a.png', '/media/b.jpg'],
  )
  assert.deepEqual(
    namedFilesOf(named, () => false),
    [],
  )
})

test('guard: what the answer wrote (exclude) is left out, the order kept, each once', () => {
  assert.deepEqual(
    namedFilesOf(['/c.md', '/a.md', '/b.md', '/a.md'], () => true, { exclude: ['/b.md'] }),
    ['/c.md', '/a.md'],
  )
})

test('guard: at most NAMED_FILES_MAX, counted among the files that exist', () => {
  assert.equal(NAMED_FILES_MAX, 12)
  const named = Array.from({ length: 40 }, (_, i) => `/f${i}.md`)
  // Every other one is missing: they do not take a place.
  const kept = namedFilesOf(named, (p) => Number(p.slice(2, -3)) % 2 === 0)
  assert.equal(kept.length, NAMED_FILES_MAX)
  assert.equal(kept[0], '/f0.md')
  assert.equal(kept[11], '/f22.md')
  assert.equal(namedFilesOf(named, () => true, { max: 3 }).length, 3)
})

// ── markup ───────────────────────────────────────────────────────────────────

test('the label reads "n files in this answer"', () => {
  assert.equal(defaultLabels.filesNamed(1), '1 file in this answer')
  assert.equal(defaultLabels.filesNamed(2), '2 files in this answer')
})

test('FileChips takes a heading of its own in place of "written in this turn"', () => {
  const out = html(
    createElement(FileChips, {
      written: [{ path: '/a.md', mediaType: 'text/markdown', bytes: 3, writes: 0 }],
      heading: 'Named here',
    }),
  )
  assert.match(out, /Named here/)
  assert.doesNotMatch(out, /written in this turn/)
})

test('NamedFileChips: nothing without a workspace, nothing for a text that names no path', () => {
  const vfs = new VirtualFileSystem({ memory: true })
  assert.equal(html(createElement(NamedFileChips, { text: '`/a.md`' })), '')
  assert.equal(html(createElement(NamedFileChips, { text: 'no paths here', files: vfs })), '')
})

test('MessageList: no named chips for a running answer or for the person`s own message', () => {
  const vfs = new VirtualFileSystem({ memory: true })
  const msgs: ChatMessage[] = [
    { id: 'u', role: 'user', content: 'show `/a.md`' },
    { id: 'a', role: 'assistant', content: 'Here: `/a.md`', pending: true },
  ]
  const out = html(createElement(MessageList, { messages: msgs, files: vfs }))
  assert.doesNotMatch(out, /awr-msg__files--named/)
  assert.doesNotMatch(out, /in this answer/)
})

// ── a link in the answer: WorkspaceFileLink ──────────────────────────────────

test('WorkspaceFileLink: without a workspace, the words as plain text - no button, no link', async () => {
  const { WorkspaceFileLink } = await import('../dist/index.js')
  const out = html(
    createElement(WorkspaceFileLink, { path: '/media/a.png', text: 'the picture' }, 'the picture'),
  )
  assert.equal(out, 'the picture')
})

test('WorkspaceFileLink: while the listing is not known, the words as plain text', async () => {
  const { WorkspaceFileLink } = await import('../dist/index.js')
  const files = new VirtualFileSystem({ memory: true })
  await files.write('/media/a.png', 'x')
  // The first render (the listing still loading) is what a server render shows.
  const out = html(
    createElement(
      WorkspaceFileLink,
      { path: '/media/a.png', files },
      createElement('b', null, 'a'),
    ),
  )
  assert.equal(out, '<b>a</b>')
  assert.doesNotMatch(out, /<a |<button/)
})

test('fileLinkOpen: the words and the name; the name once when they are the same', () => {
  assert.equal(defaultLabels.fileLinkOpen('the picture', 'a.png'), 'the picture - open a.png')
  assert.equal(defaultLabels.fileLinkOpen('a.png', 'a.png'), 'Open a.png')
})
