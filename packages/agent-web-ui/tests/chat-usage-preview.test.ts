import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mergeChatRecord, plainText, previewValue, type ChatRecord } from '../dist/index.js'

type Message = ChatRecord['messages'][number]
type Usage = NonNullable<Message['usage']>

const usage = (tokens: number, more: Partial<Usage> = {}): Usage => ({
  inputTokens: tokens,
  outputTokens: tokens,
  totalTokens: 2 * tokens,
  reasoningTokens: 0,
  cachedInputTokens: 0,
  cacheWriteTokens: 0,
  ...more,
})
const said = (
  id: string,
  runId: string,
  content: string,
  more: Partial<Message> = {},
): Message => ({
  id,
  role: 'assistant',
  content,
  pending: false,
  runId,
  ...more,
})
const record = (messages: Message[], totalUsage: Usage, updatedAt: number): ChatRecord => ({
  id: 'c',
  title: 'c',
  createdAt: 1,
  updatedAt,
  messages,
  totalUsage,
})

test('a merged turn’s media and decision calls are in the chat’s total', () => {
  const theirs = said('msg-0', 'r1', 'one', { usage: usage(1, { mediaCalls: 1 }) })
  const own = said('msg-0', 'r2', 'two', {
    usage: usage(10, { mediaCalls: 2, imagesGenerated: 3, decisionCalls: 4 }),
  })
  const stored = record([theirs], usage(1, { mediaCalls: 1, speechCharacters: 20 }), 100)
  const view = record([own], usage(10), 200)
  const out = mergeChatRecord(view, stored, { known: new Set(), updatedAt: 50 })
  assert.equal(out.merged, true)
  assert.deepEqual(
    out.record.totalUsage,
    usage(11, { mediaCalls: 3, imagesGenerated: 3, decisionCalls: 4, speechCharacters: 20 }),
  )
})

test('a draft’s counters are taken out of the total before the finished turn’s are added', () => {
  const draft = said('msg-0', 'r1', 'half', { usage: usage(5, { imagesGenerated: 1 }) })
  const done = said('msg-0', 'r1', 'whole', {
    usage: usage(7, { transcriptionSeconds: 2 }),
  })
  const stored = record([draft], usage(5, { imagesGenerated: 1 }), 100)
  const out = mergeChatRecord(record([done], usage(7), 200), stored, {
    known: new Set(),
    updatedAt: 100,
    drafts: new Map([['msg-0', 'msg-0']]),
  })
  // (Merged: another window wrote since - here the stored time says so.)
  const merged = mergeChatRecord(record([done], usage(7), 200), stored, {
    known: new Set(),
    updatedAt: 99,
    drafts: new Map([['msg-0', 'msg-0']]),
  })
  assert.equal(out.merged, false)
  assert.equal(merged.merged, true)
  // The image the draft counted and the turn did not make is gone, and its field with it.
  assert.deepEqual(merged.record.totalUsage, usage(7, { transcriptionSeconds: 2 }))
})

test('a total without media calls has the six token counts and nothing else', () => {
  const stored = record([said('msg-0', 'r1', 'one', { usage: usage(1) })], usage(1), 100)
  const view = record([said('msg-0', 'r2', 'two', { usage: usage(2) })], usage(2), 200)
  const out = mergeChatRecord(view, stored, { known: new Set(), updatedAt: 50 })
  assert.deepEqual(out.record.totalUsage, usage(3))
})

test('previewValue: the same preview whether or not it reads all of a long text', () => {
  /** What it did before: all of the text collapsed, then cut. */
  const whole = (text: string, max: number) => {
    const out = text.replace(/\s+/g, ' ').trim()
    return out.length > max ? `${out.slice(0, max - 1)}…` : out
  }
  const texts = [
    '',
    'short',
    '  padded  ',
    'x'.repeat(140),
    'x'.repeat(141),
    `${'y'.repeat(140)}${' '.repeat(5000)}`,
    `${' '.repeat(5000)}after a long run of spaces`,
    `a${'\n'.repeat(5000)}b`,
    'word \n\t'.repeat(3000),
    `${'z '.repeat(69)}${' '.repeat(400)}tail`,
    '😀'.repeat(400),
    'x'.repeat(100_000),
  ]
  for (const text of texts) {
    for (const max of [0, 1, 2, 48, 140, 300]) {
      assert.equal(previewValue(text, max), whole(text, max), `${text.slice(0, 20)}… ${max}`)
    }
    assert.equal(previewValue({ text }), whole(JSON.stringify({ text }), 140))
  }
  assert.equal(previewValue(undefined), '')
  assert.equal(previewValue(null), 'null')
})

test('plainText: a line of preview reads as words, not as Markdown', () => {
  assert.equal(
    plainText('**Вода** кипит при *100 °C* на `уровне моря`'),
    'Вода кипит при 100 °C на уровне моря',
  )
  assert.equal(
    plainText(
      '## Итог\n\n> см. [статью](https://example.org/a_(b)) и ![схему](x.png)\n- раз\n- ~~два~~',
    ),
    'Итог\n\nсм. статью и схему\n• раз\n• два',
  )
  // Code keeps what it holds; arithmetic, snake_case and a lone star are not emphasis.
  assert.equal(
    plainText('`a**b` 2**10, snake_case_name, 3 * 4 * 5'),
    'a**b 2**10, snake_case_name, 3 * 4 * 5',
  )
  assert.equal(plainText('```js\nconst a = 1 // **x**\n```'), 'const a = 1 // **x**\n')
  // A text cut short (or still streaming) keeps no orphan mark.
  assert.equal(plainText('Ответ: **Вода кип'), 'Ответ: Вода кип')
})
