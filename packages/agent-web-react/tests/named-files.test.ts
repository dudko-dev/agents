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
