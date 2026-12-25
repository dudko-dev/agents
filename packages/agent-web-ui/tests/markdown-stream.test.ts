import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  parseMarkdownInline,
  parseMarkdown,
  type MarkdownBlock,
  type MarkdownInline,
  emptyMarkdownStream,
  parseMarkdownStreaming,
  markdownSettled,
} from '../dist/markdown.js'
import { LONG_ANSWER } from './helpers/long-answer.ts'

/**
 * An answer's Markdown while it is written (src/markdown/stream.ts): what is already drawn
 * does not change its kind, lose text or show its markers when the rest arrives - each of those
 * is a jump on the screen.
 */

const stream = (text: string): MarkdownBlock[] =>
  parseMarkdownStreaming(emptyMarkdownStream(), text).blocks
const kinds = (blocks: MarkdownBlock[]) => blocks.map((b) => (b.t === 'h' ? `h${b.level}` : b.t))

/** The text a reader sees in inline runs, code apart (markers showing there are raw Markdown). */
const prose = (runs: MarkdownInline[]): string =>
  runs
    .map((r) => (r.t === 'text' ? r.v : r.t === 'br' ? '\n' : r.t === 'code' ? '' : prose(r.c)))
    .join('')
const proseOf = (b: MarkdownBlock): string => {
  switch (b.t) {
    case 'p':
    case 'h':
      return prose(b.c)
    case 'list':
      return b.items.map((it) => prose(it.c) + (it.sub ? proseOf(it.sub) : '')).join('\n')
    case 'quote':
      return b.c.map(proseOf).join('\n')
    case 'table':
      return [b.head, ...b.rows].map((row) => row.map(prose).join(' ')).join('\n')
    default:
      return ''
  }
}
/** How much of a block is on the screen: its characters, code included. */
const all = (runs: MarkdownInline[]): number =>
  runs.reduce(
    (n, r) => n + (r.t === 'text' || r.t === 'code' ? r.v.length : r.t === 'br' ? 1 : all(r.c)),
    0,
  )
const shown = (b: MarkdownBlock): number => {
  switch (b.t) {
    case 'p':
    case 'h':
      return all(b.c)
    case 'code':
      return b.v.length
    case 'list':
      return b.items.reduce((n, it) => n + all(it.c) + (it.sub ? shown(it.sub) : 0), 0)
    case 'quote':
      return b.c.reduce((n, c) => n + shown(c), 0)
    case 'table':
      return [b.head, ...b.rows].reduce((n, row) => n + row.reduce((m, c) => m + all(c), 0), 0)
    default:
      return 1
  }
}

describe('the last line, while it cannot be told what it is', () => {
  test('a line of marker characters waits: heading, list, quote, fence, rule, table', () => {
    for (const marker of [
      '#',
      '##',
      '-',
      '*',
      '+',
      '1',
      '12.',
      '>',
      '`',
      '``',
      '--',
      '***',
      '|',
      '  -',
    ]) {
      assert.equal(markdownSettled(`Text.\n\n${marker}`), 'Text.\n\n', `"${marker}" is held`)
      assert.deepEqual(kinds(stream(`Text.\n\n${marker}`)), ['p'], `"${marker}" draws nothing`)
    }
    // ...and is drawn as what it is once it can be told.
    assert.deepEqual(kinds(stream('Text.\n\n## T')), ['p', 'h2'])
    assert.deepEqual(kinds(stream('Text.\n\n- a')), ['p', 'list'])
    assert.deepEqual(kinds(stream('Text.\n\n```ts')), ['p', 'code'])
    assert.deepEqual(kinds(stream('Text.\n\n---\n')), ['p', 'hr'])
  })

  test('words are never held', () => {
    for (const text of ['Hello', 'Text.\n\nA', 'a\nb', '- item\n  more', 'Total: 42 items'])
      assert.equal(markdownSettled(text), text)
  })

  test('a closing fence being written is not a line of code', () => {
    const open = '```sql\nSELECT 1;\n'
    for (const part of ['`', '``', '```']) {
      assert.equal(markdownSettled(open + part), open)
      assert.deepEqual(stream(open + part), [{ t: 'code', lang: 'sql', v: 'SELECT 1;' }])
    }
    // A tilde fence waits for tildes; a backtick in it is code.
    assert.equal(markdownSettled('~~~\nx\n~'), '~~~\nx\n')
    assert.equal(markdownSettled('~~~\nx\n`'), '~~~\nx\n`')
    // Inside a code block nothing else is held: a `#` or a `|` there is code.
    assert.deepEqual(stream('```sh\n# comment\n|'), [{ t: 'code', lang: 'sh', v: '# comment\n|' }])
  })

  test('a table is drawn when its rule line is whole - never as a line of pipes first', () => {
    const head = '| Table | Rows |'
    for (let n = 1; n <= head.length; n++)
      assert.deepEqual(kinds(stream(`Text.\n\n${head.slice(0, n)}`)), ['p'], head.slice(0, n))
    const rule = '| :-- | --: |'
    for (let n = 0; n <= rule.length; n++)
      assert.deepEqual(
        kinds(stream(`Text.\n\n${head}\n${rule.slice(0, n)}`)),
        ['p'],
        rule.slice(0, n),
      )
    assert.deepEqual(kinds(stream(`Text.\n\n${head}\n${rule}\n`)), ['p', 'table'])
    // Its rows arrive as rows, the one being written included.
    const [, table] = stream(`Text.\n\n${head}\n${rule}\n| orders | 48\n| ref`)
    assert.equal(table.t === 'table' && table.rows.length, 2)
    // The same for a header that does not start with `|`: its rule is not one until it has as
    // many cells, and must not be drawn as text or as a line across on the way.
    const rules = '---------------- | ---'
    for (let n = 1; n < '---------------- | -'.length; n++)
      assert.deepEqual(
        kinds(stream(`Text.\n\nTable | Rows of it\n${rules.slice(0, n)}`)),
        ['p', 'p'],
        rules.slice(0, n),
      )
    assert.deepEqual(kinds(stream(`Text.\n\nTable | Rows of it\n${rules}\n`)), ['p', 'table'])
    // A line of pipes that is not a table's header is text as soon as the next line says so.
    assert.deepEqual(kinds(stream('| not a table |\nnext line')), ['p'])
    assert.equal(markdownSettled('| not a table |\nnext line'), '| not a table |\nnext line')
  })
})

describe('inline constructs open where the text ends', () => {
  const tail = (text: string) => parseMarkdownInline(text, 0, true)

  test('emphasis is emphasis at once, and its markers never show', () => {
    assert.deepEqual(tail('the **full pl'), [
      { t: 'text', v: 'the ' },
      { t: 'strong', c: [{ t: 'text', v: 'full pl' }] },
    ])
    assert.deepEqual(tail('an *old'), [
      { t: 'text', v: 'an ' },
      { t: 'em', c: [{ t: 'text', v: 'old' }] },
    ])
    assert.deepEqual(tail('a ~~hard'), [
      { t: 'text', v: 'a ' },
      { t: 'del', c: [{ t: 'text', v: 'hard' }] },
    ])
    // Nested, the innermost closes first.
    assert.deepEqual(tail('**bold and *both'), [
      {
        t: 'strong',
        c: [
          { t: 'text', v: 'bold and ' },
          { t: 'em', c: [{ t: 'text', v: 'both' }] },
        ],
      },
    ])
  })

  test('a run of markers at the very end waits (half of `**`, an opener or a closer)', () => {
    assert.deepEqual(tail('the *'), [{ t: 'text', v: 'the ' }])
    assert.deepEqual(tail('the **'), [{ t: 'text', v: 'the ' }])
    assert.deepEqual(tail('the **full plan*'), tail('the **full plan'))
    assert.deepEqual(tail('the **full plan**'), parseMarkdownInline('the **full plan**'))
    assert.deepEqual(tail('the `orders`'), parseMarkdownInline('the `orders`'))
    assert.deepEqual(tail('the `'), [{ t: 'text', v: 'the ' }])
  })

  test('2*3 and snake_case are not emphasis waiting to close', () => {
    assert.deepEqual(tail('2*3 = 6 and so on'), parseMarkdownInline('2*3 = 6 and so on'))
    assert.deepEqual(tail('the last_id of it'), parseMarkdownInline('the last_id of it'))
  })

  test('code is code at once', () => {
    assert.deepEqual(tail('the `ord'), [
      { t: 'text', v: 'the ' },
      { t: 'code', v: 'ord' },
    ])
    assert.deepEqual(tail('use `` a`b'), [
      { t: 'text', v: 'use ' },
      { t: 'code', v: 'a`b' },
    ])
  })

  test('a link is its text until its address is whole', () => {
    const text = [
      { t: 'text', v: 'the ' },
      { t: 'text', v: 'dual-write window' },
    ]
    const flat = (runs: MarkdownInline[]) => prose(runs)
    for (const address of ['', 'h', 'https://example.com/docs/dual'])
      assert.equal(flat(tail(`the [dual-write window](${address}`)), flat(text as MarkdownInline[]))
    assert.deepEqual(tail('the [dual-write window](https://example.com/x) is'), [
      { t: 'text', v: 'the ' },
      { t: 'link', href: 'https://example.com/x', c: [{ t: 'text', v: 'dual-write window' }] },
      { t: 'text', v: ' is' },
    ])
    // Its text is drawn without the brackets from the start, so nothing is taken away later...
    assert.equal(flat(tail('the [dual-wr')), 'the dual-wr')
    assert.equal(flat(tail('the [dual-write window]')), 'the dual-write window')
    // ...and what turns out not to be a link gets its brackets when that is known.
    assert.equal(flat(tail('see [1] and')), 'see [1] and')
    assert.equal(flat(tail('see [a](b c')), 'see [a](b c')
  })

  test('without `tail` nothing of this applies: a finished text is read as written', () => {
    assert.deepEqual(parseMarkdownInline('the **full pl'), [{ t: 'text', v: 'the **full pl' }])
    assert.deepEqual(parseMarkdownInline('the `ord'), [{ t: 'text', v: 'the `ord' }])
    assert.deepEqual(parseMarkdownInline('the [a](https://e'), [
      { t: 'text', v: 'the [a](' },
      { t: 'link', href: 'https://e', c: [{ t: 'text', v: 'https://e' }] },
    ])
  })
})

describe('a whole answer, written piece by piece', () => {
  const MARKERS = /\*\*|`|~~|\]\(|^\s*\||^#{1,6}(\s|$)/m

  for (const size of [1, 4, 9, 37]) {
    test(`pieces of ${size}: no block changes its kind, shrinks or shows its markers`, () => {
      let parse = emptyMarkdownStream()
      let before: MarkdownBlock[] = []
      for (let at = size; at < LONG_ANSWER.length + size; at += size) {
        const text = LONG_ANSWER.slice(0, at)
        parse = parseMarkdownStreaming(parse, text)
        const now = parse.blocks
        const where = `after ${JSON.stringify(text.slice(-24))}`
        assert.ok(now.length >= before.length, `a block went away ${where}`)
        assert.deepEqual(
          kinds(now).slice(0, before.length),
          kinds(before),
          `a kind changed ${where}`,
        )
        // Finished blocks stay as they are; the one being written only gains.
        for (let k = 0; k < before.length - 1; k++)
          assert.deepEqual(now[k], before[k], `block ${k} changed ${where}`)
        const k = before.length - 1
        if (k >= 0) assert.ok(shown(now[k]) >= shown(before[k]), `block ${k} lost text ${where}`)
        for (const b of now) {
          const m = MARKERS.exec(proseOf(b))
          assert.equal(m, null, `"${m?.[0]}" shows ${where}`)
        }
        before = now
      }
      // The finished answer is exactly what was on the screen: nothing moves when it takes over.
      assert.deepEqual(before, parseMarkdown(LONG_ANSWER))
    })
  }

  test('finished blocks are parsed once: the same objects, piece after piece', () => {
    let parse = emptyMarkdownStream()
    const seen = new Map<number, MarkdownBlock>()
    let reparsed = 0
    for (let at = 9; at < LONG_ANSWER.length + 9; at += 9) {
      const next = parseMarkdownStreaming(parse, LONG_ANSWER.slice(0, at))
      assert.ok(next.done.startsWith(parse.done), 'what is finished only grows')
      next.finished.forEach((b, i) => {
        if (seen.has(i) && seen.get(i) !== b) reparsed++
        seen.set(i, b)
      })
      // What is parsed again each time is the last block only.
      assert.ok(next.blocks.length - next.finished.length <= 1)
      parse = next
    }
    assert.equal(reparsed, 0)
    assert.ok(parse.finished.length >= 12, 'the long answer has its blocks finished one by one')
    assert.ok(parse.done.length > LONG_ANSWER.length * 0.8)
  })

  test('split at any finished boundary, the blocks are those of the whole text', () => {
    const lines = LONG_ANSWER.split('\n')
    for (let n = 1; n <= lines.length; n++) {
      const text = lines.slice(0, n).join('\n') + '\n'
      const parse = parseMarkdownStreaming(emptyMarkdownStream(), text)
      assert.deepEqual(
        [...parse.finished, ...parseMarkdown(text.slice(parse.done.length))],
        parseMarkdown(text),
        `after line ${n}`,
      )
    }
  })

  test('another text is not a continuation: it starts over', () => {
    const first = parseMarkdownStreaming(emptyMarkdownStream(), 'One.\n\nTwo')
    assert.equal(first.done, 'One.\n\n')
    const other = parseMarkdownStreaming(first, 'Other.\n\nText')
    assert.deepEqual(kinds(other.blocks), ['p', 'p'])
    assert.equal(other.done, 'Other.\n\n')
    assert.deepEqual(other.blocks, parseMarkdown('Other.\n\nText'))
  })

  test('CRLF line ends are read as line ends', () => {
    assert.deepEqual(stream('One.\r\n\r\n- a\r\n- b'), parseMarkdown('One.\n\n- a\n- b'))
  })
})

describe('links to workspace files while the answer is written', () => {
  const tail = (text: string) => parseMarkdownInline(text, 0, true)
  const ANSWER = [
    'Here is [the picture I made](/media/image-7c12.png) and the notes in',
    '[your file](</attachments/my notes.txt>), also `/attachments/data.csv`.',
    'With titles: [the list](/notes/list.md "Shopping, kept (weekly)") and',
    "[the plan](</notes/the plan (1).md> 'As agreed') - and [a page](https://e.com).",
    '',
    '- a missing one: [old](/media/gone.png)',
    '- code that is no path: `/b/../c`',
    '- an address in words: [https://evil.example](/notes/list.md)',
    '',
    'The end.',
  ].join('\n')
  /** What of a title or an address may never be on the screen. */
  const HIDDEN = /Shopping, kept|As agreed|the plan \(1\)|\/notes\/list\.md|image-7c12/

  test('a link to a file is its words until its address is whole, then a file', () => {
    const flat = (runs: MarkdownInline[]) => prose(runs)
    for (const address of [
      '',
      '/',
      '/media/ima',
      '</attachments/my no',
      '</attachments/a (1',
      '/media/a.png ',
      '/media/a.png "',
      '/media/a.png "A title (with',
      "/media/a.png 'A title",
      '/media/a.png "A title"',
      '/media/a.png "A title" ',
      '</media/a b.png> "A title',
    ])
      assert.equal(flat(tail(`the [picture](${address}`)), 'the picture', address)
    assert.deepEqual(tail('the [picture](/media/a.png) is'), [
      { t: 'text', v: 'the ' },
      { t: 'file', path: '/media/a.png', c: [{ t: 'text', v: 'picture' }] },
      { t: 'text', v: ' is' },
    ])
    // A code span still open is no path yet; closed, it is.
    assert.deepEqual(tail('`/media/a.pn'), [{ t: 'code', v: '/media/a.pn' }])
  })

  for (const size of [1, 3, 11]) {
    test(`pieces of ${size}: no flip, no lost text, no markers; the end is the whole parse`, () => {
      let parse = emptyMarkdownStream()
      let before: MarkdownBlock[] = []
      for (let at = size; at < ANSWER.length + size; at += size) {
        const text = ANSWER.slice(0, at)
        parse = parseMarkdownStreaming(parse, text)
        const now = parse.blocks
        const where = `after ${JSON.stringify(text.slice(-24))}`
        assert.deepEqual(kinds(now).slice(0, before.length), kinds(before), `a kind ${where}`)
        const k = before.length - 1
        if (k >= 0) assert.ok(shown(now[k]) >= shown(before[k]), `block ${k} lost text ${where}`)
        for (const b of now) {
          assert.doesNotMatch(proseOf(b), /\]\(|\]\(</, where)
          assert.doesNotMatch(proseOf(b), HIDDEN, where)
        }
        before = now
      }
      assert.deepEqual(before, parseMarkdown(ANSWER))
    })
  }
})
