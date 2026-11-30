import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  parseInline,
  parseMarkdown,
  safeHref,
  workspaceLinkPath,
} from '../src/ui/markdown/parse.ts'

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

  test('a code block indented under a list item is code (Gemini writes it 8 spaces in)', () => {
    const blocks = parseMarkdown(
      [
        '1. Run this:',
        '',
        '        ```python',
        '        def f():',
        '            return 1',
        '        ```',
        '',
        '2. Then this.',
      ].join('\n'),
    )
    assert.deepEqual(
      blocks.map((b) => b.t),
      ['list', 'code', 'list'],
    )
    // The fence's indent is taken off every line; the code's own is kept.
    assert.deepEqual(blocks[1], { t: 'code', lang: 'python', v: 'def f():\n    return 1' })
    assert.equal(blocks[2].t === 'list' && blocks[2].start, 2)
  })

  test('a fence indented by a tab, closed at another indent, is one code block', () => {
    assert.deepEqual(parseMarkdown('\t```\n\tx = 1\n  ```\nafter'), [
      { t: 'code', lang: '', v: 'x = 1' },
      { t: 'p', c: [{ t: 'text', v: 'after' }] },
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
  // Lines that made a backtracking parser quadratic (seconds to minutes per parse at 256 KB). The
  // parse must stay linear. Milliseconds say little on a shared CI machine (a 30-90 ms parse was
  // once measured at 247 ms there), so the test reads the GROWTH: four times the text may take
  // about four times as long - a quadratic parser takes sixteen. Under 200 ms passes outright,
  // which is where noise is larger than the measurement.
  const size = 256 * 1024
  const line = (unit: string, length: number) =>
    unit.repeat(Math.ceil(length / unit.length)).slice(0, length)
  const best = (text: string) => {
    parseMarkdown(text) // warm
    let ms = Infinity
    for (let i = 0; i < 5; i++) {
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
      // Noise on a busy machine only ever makes a measurement LONGER, so the smallest ratio over
      // a few rounds is the honest one: a linear parser gets under the bound in some round, a
      // quadratic one (16 times, and seconds per parse) in none.
      let ratio = Infinity
      let last = ''
      for (let round = 0; round < 4 && ratio >= 10; round++) {
        const ms = best(line(unit, size))
        if (ms < 200) return
        const quarter = best(line(unit, size / 4))
        ratio = Math.min(ratio, ms / quarter)
        last = `${ms.toFixed(1)} ms for 256 KB, ${quarter.toFixed(1)} ms for 64 KB`
      }
      assert.ok(ratio < 10, `${last}: ${ratio.toFixed(1)} times for 4 times the text, at best`)
    })
  }
})

describe('links to workspace files', () => {
  const file = (path: string, words: string) => ({ t: 'file', path, c: [{ t: 'text', v: words }] })

  test('a link whose destination is a workspace path is a file, not a link', () => {
    assert.deepEqual(parseInline('See [the picture I made](/media/image-7c12.png).'), [
      { t: 'text', v: 'See ' },
      file('/media/image-7c12.png', 'the picture I made'),
      { t: 'text', v: '.' },
    ])
    // Bare, in <...> (a name with a space), with a title, percent-encoded.
    assert.deepEqual(parseInline('[n](</notes/my notes.md>)'), [file('/notes/my notes.md', 'n')])
    assert.deepEqual(parseInline('[n](/notes/a.md "a title")'), [file('/notes/a.md', 'n')])
    assert.deepEqual(parseInline('[n](/notes/my%20notes.md)'), [file('/notes/my notes.md', 'n')])
    // Its words keep their emphasis.
    assert.deepEqual(parseInline('[**a**](/a.md)'), [
      { t: 'file', path: '/a.md', c: [{ t: 'strong', c: [{ t: 'text', v: 'a' }] }] },
    ])
    // An image's `!` stays text, as for any link.
    assert.deepEqual(parseInline('![a](/media/a.png)'), [
      { t: 'text', v: '!' },
      file('/media/a.png', 'a'),
    ])
  })

  test('decoded BEFORE the check: encoded tricks are no path, and never a link either', () => {
    for (const dest of [
      '/media/%2e%2e/secret',
      '/media/%2E%2E/x',
      '/%2e/a',
      '%2F%2Fevil.example/a.png',
      '/%2F/evil.example/a.png',
      '/media%5Ca.png',
      '/a%0Ab',
      '/a%00b',
      '//evil.example/a.png',
      '/media/../x',
      '/media/',
      'media/a.png',
      'javascript:alert(1)',
      'JavaScript:/a.png',
      'data:image/png;base64,AAAA',
      'file:///etc/passwd',
    ]) {
      const runs = parseInline(`[x](${dest})`)
      assert.ok(
        runs.every((r) => r.t !== 'file' && r.t !== 'link'),
        `${dest}: ${JSON.stringify(runs)}`,
      )
      assert.equal(workspaceLinkPath(dest), undefined, dest)
    }
    // A `%` that is no escape is a character of the name, as written.
    assert.equal(workspaceLinkPath('/a%zz'), '/a%zz')
  })

  test('http(s) and mailto links are what they were', () => {
    assert.deepEqual(parseInline('[d](https://e.com/a.png)'), [
      { t: 'link', href: 'https://e.com/a.png', c: [{ t: 'text', v: 'd' }] },
    ])
    assert.deepEqual(parseInline('[m](mailto:a@b.c)'), [
      { t: 'link', href: 'mailto:a@b.c', c: [{ t: 'text', v: 'm' }] },
    ])
  })

  test('a code span that is a workspace path, whole, carries it; other code does not', () => {
    assert.deepEqual(parseInline('`/attachments/a.txt`'), [
      { t: 'code', v: '/attachments/a.txt', path: '/attachments/a.txt' },
    ])
    for (const code of ['/a/../b', 'see /a.md', '//host/a', 'a.md', '/a\\b']) {
      assert.deepEqual(parseInline(`\`${code}\``), [{ t: 'code', v: code }], code)
    }
    // In a fenced block it is code, nothing else.
    assert.deepEqual(parseMarkdown('```\n[a](/a.md) `/a.md`\n```'), [
      { t: 'code', lang: '', v: '[a](/a.md) `/a.md`' },
    ])
  })
})
