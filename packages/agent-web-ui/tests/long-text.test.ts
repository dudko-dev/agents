import assert from 'node:assert/strict'
import { test } from 'node:test'
import { VirtualFileSystem, createFileTools } from '@dudko.dev/agent-web'
import {
  boxLength,
  dataUrlParts,
  defaultLabels,
  excerptNote,
  freeAttachmentPath,
  inputCounterShown,
  insertionFits,
  isOneCharacter,
  lineCountOf,
  longTextName,
  longTextRoute,
  overflowOf,
  saveAttachments,
  textExcerpt,
  withAttachments,
  type AttachmentFiles,
  type ComposerAttachment,
} from '../dist/index.js'

// The message box's limit (`<AgentComposer longText>`): what fits, what becomes an attachment,
// and what the model gets for a long text. The component's side is `e2e/long-text.spec.ts`.

const MAX = 4000

test('the limit: exactly at it fits, one over does not', () => {
  assert.equal(insertionFits('', 0, 0, 'a'.repeat(MAX), MAX), true)
  assert.equal(insertionFits('', 0, 0, 'a'.repeat(MAX + 1), MAX), false)
  // With text in the box: what is there counts.
  const there = 'b'.repeat(1000)
  assert.equal(insertionFits(there, 1000, 1000, 'a'.repeat(MAX - 1000), MAX), true)
  assert.equal(insertionFits(there, 1000, 1000, 'a'.repeat(MAX - 999), MAX), false)
  // A selection is replaced: its characters are freed.
  assert.equal(insertionFits(there, 0, 1000, 'a'.repeat(MAX), MAX), true)
  assert.equal(insertionFits(there, 0, 999, 'a'.repeat(MAX), MAX), false)
})

test('a paste that fits is inserted; one character over is attached whole; off is today', () => {
  const there = 'x'.repeat(3000)
  const route = (inserted: string, max: number | undefined, attachments = true) =>
    longTextRoute({ current: there, start: 3000, end: 3000, inserted, max, attachments })
  assert.equal(route('y'.repeat(1000), MAX), 'insert')
  assert.equal(route('y'.repeat(1001), MAX), 'attach')
  // Attachments off: refused in words, never cut.
  assert.equal(route('y'.repeat(1001), MAX, false), 'refuse')
  // No limit: everything goes into the box, as before.
  assert.equal(route('y'.repeat(1_000_000), undefined), 'insert')
})

test('the counter shows from 90% of the limit', () => {
  assert.equal(inputCounterShown(3599, MAX), false)
  assert.equal(inputCounterShown(3600, MAX), true)
  assert.equal(inputCounterShown(MAX, MAX), true)
  assert.equal(defaultLabels.inputCount(3650, MAX), '3,650 / 4,000')
  assert.equal(defaultLabels.pastedText(12345), 'Pasted text · 12,345 characters')
  assert.equal(defaultLabels.pastedText(1), 'Pasted text · 1 character')
})

test('naming: pasted-<local date-time>.txt, one name per file of a message', () => {
  const at = new Date(2026, 10, 30, 14, 5, 9)
  assert.equal(longTextName(at), 'pasted-2026-11-30-140509.txt')
  assert.equal(longTextName(at, 'dictation'), 'dictation-2026-11-30-140509.txt')
  const taken = ['pasted-2026-11-30-140509.txt', 'pasted-2026-11-30-140509-2.txt']
  assert.equal(longTextName(at, 'pasted', taken), 'pasted-2026-11-30-140509-3.txt')
  // One safe path segment: what the composer's `safeName` keeps as it is.
  assert.match(longTextName(at), /^[\w.-]+$/)
})

const lines = (n: number, width = 49) =>
  Array.from(
    { length: n },
    (_, i) => `${String(i + 1).padStart(4, '0')} ${'w'.repeat(width - 5)}`,
  ).join('\n')

test('the excerpt: at most the bound, at a line end, never inside a surrogate pair', () => {
  const text = lines(400) // 400 lines of 49 characters + the breaks: 19,999
  const e = textExcerpt(text, MAX)
  assert.ok(e.text.length <= MAX)
  assert.ok(text.startsWith(e.text))
  assert.equal(e.lineWhole, true)
  assert.equal(e.lastLine, 80) // 80 lines of 50 = 4,000 with the last break dropped
  assert.equal(e.totalLines, 400)
  // A text that fits is whole.
  assert.deepEqual(textExcerpt('short', MAX), {
    text: 'short',
    lastLine: 1,
    lineWhole: true,
    totalLines: 1,
  })
  // One long line: cut inside it, and said so.
  const one = textExcerpt('z'.repeat(10_000), MAX)
  assert.equal(one.text.length, MAX)
  assert.equal(one.lineWhole, false)
  assert.match(excerptNote(one, 10_000), /line 1 cut\)\..*from line 1 /)
  // An emoji across the bound is left out whole, not split.
  const emoji = textExcerpt('a'.repeat(MAX - 1) + '😀' + 'b'.repeat(100), MAX)
  assert.equal(emoji.text, 'a'.repeat(MAX - 1))
})

const attachment = (over: Partial<ComposerAttachment> = {}): ComposerAttachment => ({
  id: 'a1',
  name: 'pasted-2026-11-30-140509.txt',
  kind: 'text',
  mediaType: 'text/plain',
  text: lines(400) + '\nTHE-END-MARKER',
  bytes: 20_000,
  path: '/attachments/pasted-2026-11-30-140509.txt',
  ...over,
})

test('what the model gets: the beginning, the note and the path - never the whole text', () => {
  const a = attachment()
  const goal = withAttachments('Summarise this', [a], { excerptChars: MAX })
  assert.ok(!goal.includes('THE-END-MARKER'), 'the end of the text is not in the goal')
  assert.ok(goal.includes('0001 '), 'its beginning is')
  assert.ok(!goal.includes('0081 '), 'nothing past the bound')
  assert.match(
    goal,
    /\(its beginning; the whole text: \/attachments\/pasted-2026-11-30-140509\.txt\)/,
  )
  assert.match(goal, /the first 3999 of 20014 characters \(lines 1-80 of 401\)/)
  assert.match(goal, /read on with fs_read from line 81/)
  // The path once (a host that renames a placed file rewrites each mention it counts).
  assert.equal(goal.split(a.path as string).length - 1, 1)
  // The excerpt part of the goal is bounded: the bound + the note + the heading.
  assert.ok(goal.length < MAX + 800, `goal is ${goal.length}`)
})

test('the excerpt needs the saved copy; a converted text is the host’s; off = whole', () => {
  const whole = (a: ComposerAttachment, excerptChars?: number) =>
    withAttachments('x', [a], excerptChars === undefined ? {} : { excerptChars }).includes(
      'THE-END-MARKER',
    )
  // Not saved (no files, or the copy failed): the text is nowhere else - it goes whole.
  assert.equal(whole(attachment({ path: undefined }), MAX), true)
  // Converted by the host (a PDF's Markdown with its own note): as the host made it.
  assert.equal(whole(attachment({ converted: true }), MAX), true)
  // No option: today's behaviour.
  assert.equal(whole(attachment()), true)
  // A text exactly at the bound goes whole; one over is cut.
  const at = attachment({ text: 'q'.repeat(MAX) })
  assert.equal(withAttachments('x', [at], { excerptChars: MAX }).includes('q'.repeat(MAX)), true)
  const over = attachment({ text: 'q'.repeat(MAX + 1) })
  assert.equal(
    withAttachments('x', [over], { excerptChars: MAX }).includes('q'.repeat(MAX + 1)),
    false,
  )
  // Today's form for a short one.
  assert.equal(
    withAttachments('x', [attachment({ text: 'hello' })], { excerptChars: MAX }),
    'x\n\nAttached file(s):\n### pasted-2026-11-30-140509.txt (also saved as /attachments/pasted-2026-11-30-140509.txt)\n```\nhello\n```',
  )
})

// ── the limit without `maxLength`: what the composer decides itself ──────────

test('the box counts a line break as one, as a textarea holds it (CRLF and CR become LF)', () => {
  assert.equal(boxLength('a\r\nb\rc\nd'), 7)
  // An emoji is two code units - what `value.length` and the counter count, in every browser.
  assert.equal(boxLength('😀'), 2)
  const there = 'x'.repeat(MAX - 4)
  // Four lines of a CRLF paste fit in four places; counted with the CRs they would not.
  assert.equal(insertionFits(there, there.length, there.length, 'a\r\nb\r\n', MAX), true)
  assert.equal(insertionFits(there, there.length, there.length, 'a\r\nb\r\nc', MAX), false)
})

test('one character as typed: a letter, an emoji with its modifiers, a line break - not two', () => {
  for (const one of ['a', '\n', '😀', '👍🏽', '👩‍👩‍👧', 'e\u0301', '🇺🇦'])
    assert.equal(isOneCharacter(one), true, JSON.stringify(one))
  for (const more of ['', 'ab', '😀a', 'a\n', 'ok '])
    assert.equal(isOneCharacter(more), false, JSON.stringify(more))
})

test('a full box: one typed character stops; anything longer - however it came - is attached', () => {
  const full = 'f'.repeat(MAX)
  const at = (inserted: string, fromBox: boolean, attachments = true) =>
    longTextRoute({
      current: full,
      start: MAX,
      end: MAX,
      inserted,
      max: MAX,
      attachments,
      fromBox,
    })
  assert.equal(at('x', true), 'stop')
  assert.equal(at('😀', true), 'stop')
  // A keyboard's clipboard chip, a suggested word, the phone's dictation: `insertText` of more.
  assert.equal(at('hello', true), 'attach')
  assert.equal(at('hello', true, false), 'refuse')
  // The mic's dictation and a draft are never dropped, not even one character.
  assert.equal(at('x', false), 'attach')
  // A selection it replaces makes room: one character over a selection of one fits.
  assert.equal(
    longTextRoute({
      current: full,
      start: 0,
      end: 1,
      inserted: 'x',
      max: MAX,
      attachments: true,
      fromBox: true,
    }),
    'insert',
  )
})

test('what an edit nobody could stop put in: the part between the common start and end', () => {
  const prev = 'a'.repeat(MAX - 2) + 'END'
  // An IME's commit in the middle of the box.
  const next = 'a'.repeat(10) + '日本語のテキスト' + 'a'.repeat(MAX - 12) + 'END'
  assert.deepEqual(overflowOf(prev, next, MAX), { inserted: '日本語のテキスト' })
  // At the end; over a selection it replaced (what it replaced is not "inserted").
  assert.deepEqual(overflowOf('abc', 'abcdef', 5), { inserted: 'def' })
  assert.deepEqual(overflowOf('abXc', 'abYYYYc', 6), { inserted: 'YYYY' })
  // Repeated letters: the inserted part is still as long as what grew.
  assert.equal(overflowOf('aaaa', 'aaaaaaa', 5)?.inserted, 'aaa')
  // Never half an emoji: the pair stays whole on both sides.
  assert.deepEqual(overflowOf('x😀y', 'x😀😁😀y', 5), { inserted: '😁😀' })
  assert.deepEqual(overflowOf('😀', '😀😀😀', 5), { inserted: '😀😀' })
  for (const [p, n] of [['\ud83d\ude00b', '\ud83d\ude01\ud83d\ude00b']] as const) {
    const inserted = overflowOf(p, n, 3)?.inserted ?? ''
    assert.ok(n.includes(inserted) && !/^[\udc00-\udfff]|[\ud800-\udbff]$/.test(inserted), inserted)
  }
  // Within the limit, or a deletion: the edit stands.
  assert.equal(overflowOf('abc', 'abcd', 5), undefined)
  assert.equal(overflowOf('a'.repeat(MAX + 9), 'a'.repeat(MAX + 2), MAX), undefined)
})

test('lines are counted as the core’s fs_read counts them (a last line break starts none)', async () => {
  assert.equal(lineCountOf('a\nb'), 2)
  assert.equal(lineCountOf('a\nb\n'), 2)
  assert.equal(lineCountOf(''), 1)
  assert.equal(lineCountOf('\n'), 1)
  const text = lines(400) + '\n'
  const e = textExcerpt(text, MAX)
  assert.equal(e.totalLines, 400)
  // The core itself, over the same text.
  const vfs = new VirtualFileSystem({ memory: true })
  await vfs.write('/t.txt', text)
  const read = (await createFileTools(vfs).fs_read.execute?.(
    { path: '/t.txt', startLine: 399 },
    { toolCallId: 't', messages: [] },
  )) as string
  assert.match(read, /lines 399-400 of 400\]/)
  assert.match(excerptNote(e, text.length), /\(lines 1-80 of 400\)/)
})

test('the note names the read tool the host gives (another prefix of createFileTools)', () => {
  const a = attachment()
  const goal = withAttachments('x', [a], { excerptChars: MAX, readTool: 'ws_read' })
  assert.match(goal, /read on with ws_read from line 81/)
  assert.doesNotMatch(goal, /fs_read/)
  assert.match(
    withAttachments('x', [a], { excerptChars: MAX }),
    /read on with fs_read from line 81/,
  )
})

// ── the files a message writes (`<AgentComposer files>`) ──────────────────────

/** A workspace that holds `existing`, records every write and delete, and fails where told. */
const store = (existing: string[] = [], failOn?: (path: string) => boolean) => {
  const files = new Map<string, string>(existing.map((p) => [p, 'old']))
  const log: string[] = []
  const vfs: AttachmentFiles = {
    read: async (path) => files.get(path),
    write: async (path, content) => {
      if (failOn?.(path)) throw new Error('QuotaExceededError')
      log.push(`write ${path}`)
      files.set(path, content)
    },
    writeDataUrl: async (path, dataUrl) => {
      if (failOn?.(path)) throw new Error('QuotaExceededError')
      log.push(`write ${path}`)
      files.set(path, dataUrl)
    },
    delete: async (path) => {
      log.push(`delete ${path}`)
      return files.delete(path)
    },
  }
  return { vfs, files, log }
}

const textFile = (name: string, text = 'hello'): ComposerAttachment => ({
  id: name,
  name,
  kind: 'text',
  mediaType: 'text/plain',
  text,
  bytes: text.length,
})

test('never over another file: a name taken in the workspace or by this message gets -2, -3…', async () => {
  const taken = new Set(['/attachments/notes.md', '/attachments/notes-2.md'])
  assert.equal(
    await freeAttachmentPath('notes.md', async (p) => taken.has(p)),
    '/attachments/notes-3.md',
  )
  assert.equal(await freeAttachmentPath('a b.txt', async () => false), '/attachments/a_b.txt')
  assert.equal(
    await freeAttachmentPath('README', async (p) => p === '/attachments/README'),
    '/attachments/README-2',
  )
  assert.equal(
    await freeAttachmentPath('.env', async (p) => p === '/attachments/.env'),
    '/attachments/.env-2',
  )

  const { vfs, files } = store(['/attachments/notes.md'])
  const one = textFile('notes.md', 'first')
  const two = textFile('notes.md', 'second')
  const picture: ComposerAttachment = {
    id: 'p',
    name: 'notes.md',
    kind: 'image',
    mediaType: 'image/png',
    dataUrl: 'data:image/png;base64,AA==',
    bytes: 1,
  }
  const made: string[] = []
  assert.deepEqual(await saveAttachments(vfs, [one, two, picture], made), { saved: true })
  assert.deepEqual(made, [
    '/attachments/notes-2.md',
    '/attachments/notes-3.md',
    '/attachments/notes-4.md',
  ])
  assert.equal(files.get('/attachments/notes.md'), 'old', 'the earlier file is untouched')
  assert.equal(one.path, '/attachments/notes-2.md')
  assert.equal(two.path, '/attachments/notes-3.md')
  assert.equal(picture.path, '/attachments/notes-4.md')
  assert.equal(files.get('/attachments/notes-2.md'), 'first')
  assert.equal(files.get('/attachments/notes-3.md'), 'second')
})

test('a write that fails: nothing of the message is kept, no path is set, its name comes back', async () => {
  const { vfs, files, log } = store([], (p) => p.endsWith('big.txt'))
  const a = textFile('a.txt')
  const big = textFile('big.txt', 'x'.repeat(100))
  const c = textFile('c.txt')
  assert.deepEqual(await saveAttachments(vfs, [a, big, c]), { saved: false, failed: ['big.txt'] })
  assert.deepEqual(log, ['write /attachments/a.txt', 'delete /attachments/a.txt'])
  assert.equal(files.size, 0)
  for (const x of [a, big, c]) assert.equal(x.path, undefined, x.name)
  // So the goal could only ever be built from the excerpt rule with a path: without one the text
  // would go whole - which is why the composer does not send at all.
  assert.ok(withAttachments('x', [big], { excerptChars: 10 }).includes('x'.repeat(100)))
})

test('a workspace that names attachments itself (saveAttachment): asked once, its path named, nothing written twice', async () => {
  const asked: string[] = []
  const log: string[] = []
  const held = new Map<string, string>([['/attachments/plan.md', '# the same plan']])
  const vfs: AttachmentFiles = {
    read: async (path) => held.get(path),
    write: async (path) => void log.push(`write ${path}`),
    writeDataUrl: async (path) => void log.push(`writeDataUrl ${path}`),
    delete: async (path) => void log.push(`delete ${path}`),
    // The host's policy: the very same bytes ARE the file; anything else goes beside it.
    saveAttachment: async (path, content, opts) => {
      asked.push(`${path} ${opts.encoding} ${opts.mimeType}`)
      for (const [p, c] of held) if (c === content) return { path: p, created: false }
      let free = path
      for (let n = 2; held.has(free); n += 1) free = path.replace(/(\.\w+)?$/, `-${n}$1`)
      held.set(free, content)
      return { path: free, created: true }
    },
  }
  const same = textFile('plan.md', '# the same plan')
  const other = textFile('plan.md', '# another plan')
  const picture: ComposerAttachment = {
    id: 'p',
    name: 'me.png',
    kind: 'image',
    mediaType: 'image/png',
    dataUrl: 'data:image/png;base64,iVBORw0=',
    bytes: 5,
  }
  const made: string[] = []
  assert.deepEqual(await saveAttachments(vfs, [same, other, picture], made), { saved: true })
  // (What was there before is not told as made: a message taken back deletes only these.)
  assert.deepEqual(made, ['/attachments/plan-2.md', '/attachments/me.png'])
  // Asked for the plain name every time: the host names it, the library does not number it.
  assert.deepEqual(asked, [
    '/attachments/plan.md utf8 text/plain',
    '/attachments/plan.md utf8 text/plain',
    '/attachments/me.png base64 image/png',
  ])
  assert.deepEqual(log, [], 'never written by the library as well')
  assert.equal(same.path, '/attachments/plan.md')
  assert.equal(other.path, '/attachments/plan-2.md')
  assert.equal(picture.path, '/attachments/me.png')
  assert.equal(held.get('/attachments/me.png'), 'iVBORw0=')
  assert.ok(withAttachments('x', [other]).includes('(also saved as /attachments/plan-2.md)'))
})

test('a host-named save that fails: what it created is deleted, the very file it reused never', async () => {
  const log: string[] = []
  const vfs: AttachmentFiles = {
    read: async () => undefined,
    write: async () => undefined,
    writeDataUrl: async () => undefined,
    delete: async (path) => void log.push(`delete ${path}`),
    saveAttachment: async (path, content) => {
      if (content === 'boom') throw new Error('QuotaExceededError')
      return content === 'old'
        ? { path: '/attachments/old.txt', created: false }
        : { path, created: true }
    },
  }
  const items = [
    textFile('old.txt', 'old'),
    textFile('new.txt', 'new'),
    textFile('big.txt', 'boom'),
  ]
  assert.deepEqual(await saveAttachments(vfs, items), { saved: false, failed: ['big.txt'] })
  assert.deepEqual(log, ['delete /attachments/new.txt'])
  for (const a of items) assert.equal(a.path, undefined, a.name)
})

test('a data URL in parts, as the core’s writeDataUrl reads it', () => {
  assert.deepEqual(dataUrlParts('data:image/png;base64,AAAA'), {
    content: 'AAAA',
    encoding: 'base64',
    mimeType: 'image/png',
  })
  assert.deepEqual(dataUrlParts('data:text/plain,a%20b'), {
    content: 'a b',
    encoding: 'utf8',
    mimeType: 'text/plain',
  })
  assert.throws(() => dataUrlParts('nope'))
})
