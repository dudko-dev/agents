import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { parseInline, parseMarkdown, safeHref } from '../src/ui/markdown/parse.ts'

/** The answers' Markdown: blocks and inline runs; links only where they are safe. */

describe('blocks', () => {
  test('paragraphs keep their line breaks; a blank line starts a new one', () => {
    assert.deepEqual(parseMarkdown('one\ntwo\n\nthree'), [
      { t: 'p', c: [{ t: 'text', v: 'one' }, { t: 'br' }, { t: 'text', v: 'two' }] },
      { t: 'p', c: [{ t: 'text', v: 'three' }] },
    ])
  })

  test('a GFM table: header, alignment, rows, an escaped pipe, a short row padded', () => {
    const [table] = parseMarkdown(
      '| Category | Total |\n| :--- | ---: |\n| Groceries | 164.45 |\n| a \\| b |',
    )
    assert.equal(table.t, 'table')
    if (table.t !== 'table') return
    assert.deepEqual(table.align, ['left', 'right'])
    assert.deepEqual(table.head, [[{ t: 'text', v: 'Category' }], [{ t: 'text', v: 'Total' }]])
    assert.deepEqual(table.rows, [
      [[{ t: 'text', v: 'Groceries' }], [{ t: 'text', v: '164.45' }]],
      [[{ t: 'text', v: 'a | b' }], []],
    ])
  })

  test('lists: bullets, numbered from their start, one level of nesting, continuation lines', () => {
    const [ul, ol] = parseMarkdown('- a\n  - a1\n  - a2\n- b\n  more of b\n\n3. three\n4. four')
    assert.deepEqual(ul, {
      t: 'list',
      ordered: false,
      start: 1,
      items: [
        {
          c: [{ t: 'text', v: 'a' }],
          sub: {
            t: 'list',
            ordered: false,
            start: 1,
            items: [{ c: [{ t: 'text', v: 'a1' }] }, { c: [{ t: 'text', v: 'a2' }] }],
          },
        },
        { c: [{ t: 'text', v: 'b' }, { t: 'br' }, { t: 'text', v: 'more of b' }] },
      ],
    })
    assert.equal(ol.t === 'list' && ol.ordered && ol.start, 3)
  })

  test('code blocks keep their text exactly, Markdown inside is not read', () => {
    assert.deepEqual(parseMarkdown('```sql\nSELECT *  FROM t; -- **x**\n```'), [
      { t: 'code', lang: 'sql', v: 'SELECT *  FROM t; -- **x**' },
    ])
  })

  test('headings, quotes, rules', () => {
    const blocks = parseMarkdown('## Total\n> quoted **text**\n\n---')
    assert.deepEqual(
      blocks.map((b) => b.t),
      ['h', 'quote', 'hr'],
    )
    assert.equal(blocks[0].t === 'h' && blocks[0].level, 2)
  })
})

describe('inline', () => {
  test('bold, italic, struck, code', () => {
    assert.deepEqual(parseInline('**247.75** in *all*, ~~old~~ `x*y`'), [
      { t: 'strong', c: [{ t: 'text', v: '247.75' }] },
      { t: 'text', v: ' in ' },
      { t: 'em', c: [{ t: 'text', v: 'all' }] },
      { t: 'text', v: ', ' },
      { t: 'del', c: [{ t: 'text', v: 'old' }] },
      { t: 'text', v: ' ' },
      { t: 'code', v: 'x*y' },
    ])
  })

  test('snake_case and 2 * 3 * 4 are not emphasis', () => {
    assert.deepEqual(parseInline('my_var_name'), [{ t: 'text', v: 'my_var_name' }])
    assert.deepEqual(parseInline('2 * 3 * 4'), [{ t: 'text', v: '2 * 3 * 4' }])
  })

  test('links: http(s) and mailto only; any other scheme stays text', () => {
    assert.deepEqual(parseInline('[docs](https://agent.dudko.dev/docs/)'), [
      { t: 'link', href: 'https://agent.dudko.dev/docs/', c: [{ t: 'text', v: 'docs' }] },
    ])
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'vbscript:x', '/relative']) {
      const runs = parseInline(`[click](${bad})`)
      assert.ok(
        runs.every((r) => r.t !== 'link'),
        bad,
      )
    }
    assert.equal(safeHref('JavaScript:alert(1)'), undefined)
    assert.equal(safeHref('mailto:a@b.c'), 'mailto:a@b.c')
  })

  test('a bare URL is a link, without the sentence punctuation after it', () => {
    assert.deepEqual(parseInline('See https://example.com/a.'), [
      { t: 'text', v: 'See ' },
      { t: 'link', href: 'https://example.com/a', c: [{ t: 'text', v: 'https://example.com/a' }] },
      { t: 'text', v: '.' },
    ])
  })

  test('HTML stays text', () => {
    assert.deepEqual(parseInline('<img src=x onerror=alert(1)>'), [
      { t: 'text', v: '<img src=x onerror=alert(1)>' },
    ])
  })
})

describe('inline, more', () => {
  test('a run of three: strong and em; crossing delimiters stay text', () => {
    assert.deepEqual(parseInline('***both***'), [
      { t: 'strong', c: [{ t: 'em', c: [{ t: 'text', v: 'both' }] }] },
    ])
    assert.deepEqual(parseInline('a **b *c** d*'), [
      { t: 'text', v: 'a ' },
      { t: 'strong', c: [{ t: 'text', v: 'b *c' }] },
      { t: 'text', v: ' d*' },
    ])
  })
  test('code spans: longer fences hold backticks; an unclosed one is text', () => {
    assert.deepEqual(parseInline('use `` a`b `` here'), [
      { t: 'text', v: 'use ' },
      { t: 'code', v: 'a`b' },
      { t: 'text', v: ' here' },
    ])
    assert.deepEqual(parseInline('`a **b**'), [
      { t: 'text', v: '`a ' },
      { t: 'strong', c: [{ t: 'text', v: 'b' }] },
    ])
  })
  test('a link label has its own emphasis', () => {
    assert.deepEqual(parseInline('[**x**](https://e.com)'), [
      { t: 'link', href: 'https://e.com', c: [{ t: 'strong', c: [{ t: 'text', v: 'x' }] }] },
    ])
  })
})

describe('time', () => {
  // 256 KB lines that made a backtracking parser quadratic (seconds to minutes per parse). The
  // parse must stay linear: under 200 ms on an idle machine (30-90 ms measured), and never more
  // than 8 times plain text of the same size - so a busy CI machine slows both alike, while a
  // quadratic parser fails by orders of magnitude either way.
  const size = 256 * 1024
  const line = (unit: string) => unit.repeat(Math.ceil(size / unit.length)).slice(0, size)
  const best = (text: string) => {
    parseMarkdown(text) // warm
    let ms = Infinity
    for (let i = 0; i < 3; i++) {
      const started = performance.now()
      parseMarkdown(text)
      ms = Math.min(ms, performance.now() - started)
    }
    return ms
  }
  for (const unit of [
    '**a ',
    'a_b ',
    '*a ',
    '_a ',
    '~~a ',
    '`a ',
    '``a ',
    '[a](',
    '[[[a',
    'https://x ',
    '**a\n',
  ]) {
    test(`256 KB of ${JSON.stringify(unit)}: linear`, () => {
      const plain = best(line('plain text '))
      const ms = best(line(unit))
      const limit = Math.max(200, 8 * plain)
      assert.ok(
        ms < limit,
        `${ms.toFixed(1)} ms (plain text: ${plain.toFixed(1)} ms, limit ${limit.toFixed(0)} ms)`,
      )
    })
  }
})
