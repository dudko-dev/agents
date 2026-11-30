import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  defaultLabels,
  excerptNote,
  inputCounterShown,
  insertionFits,
  longTextName,
  longTextRoute,
  textExcerpt,
  withAttachments,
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
