import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  parseMarkdownInline,
  parseMarkdown,
  safeHref,
  workspaceLinkPath,
  emptyMarkdownStream,
  parseMarkdownStreaming,
  markdownPlainText,
  type MarkdownBlock,
  type MarkdownInline,
  type MarkdownListBlock,
} from '../dist/markdown.js'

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
    assert.deepEqual(parseMarkdownInline('**247.75** in *all*, ~~old~~ `x*y`'), [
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
    assert.deepEqual(parseMarkdownInline('my_var_name'), [{ t: 'text', v: 'my_var_name' }])
    assert.deepEqual(parseMarkdownInline('2 * 3 * 4'), [{ t: 'text', v: '2 * 3 * 4' }])
  })

  test('links: http(s) and mailto only; any other scheme stays text', () => {
    assert.deepEqual(parseMarkdownInline('[docs](https://agent.dudko.dev/docs/)'), [
      { t: 'link', href: 'https://agent.dudko.dev/docs/', c: [{ t: 'text', v: 'docs' }] },
    ])
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'vbscript:x', '/relative']) {
      const runs = parseMarkdownInline(`[click](${bad})`)
      assert.ok(
        runs.every((r) => r.t !== 'link'),
        bad,
      )
    }
    assert.equal(safeHref('JavaScript:alert(1)'), undefined)
    assert.equal(safeHref('mailto:a@b.c'), 'mailto:a@b.c')
  })

  test('a bare URL is a link, without the sentence punctuation after it', () => {
    assert.deepEqual(parseMarkdownInline('See https://example.com/a.'), [
      { t: 'text', v: 'See ' },
      { t: 'link', href: 'https://example.com/a', c: [{ t: 'text', v: 'https://example.com/a' }] },
      { t: 'text', v: '.' },
    ])
  })

  test('HTML stays text', () => {
    assert.deepEqual(parseMarkdownInline('<img src=x onerror=alert(1)>'), [
      { t: 'text', v: '<img src=x onerror=alert(1)>' },
    ])
  })
})

describe('inline, more', () => {
  test('a run of three: strong and em; crossing delimiters stay text', () => {
    assert.deepEqual(parseMarkdownInline('***both***'), [
      { t: 'strong', c: [{ t: 'em', c: [{ t: 'text', v: 'both' }] }] },
    ])
    assert.deepEqual(parseMarkdownInline('a **b *c** d*'), [
      { t: 'text', v: 'a ' },
      { t: 'strong', c: [{ t: 'text', v: 'b *c' }] },
      { t: 'text', v: ' d*' },
    ])
  })
  test('code spans: longer fences hold backticks; an unclosed one is text', () => {
    assert.deepEqual(parseMarkdownInline('use `` a`b `` here'), [
      { t: 'text', v: 'use ' },
      { t: 'code', v: 'a`b' },
      { t: 'text', v: ' here' },
    ])
    assert.deepEqual(parseMarkdownInline('`a **b**'), [
      { t: 'text', v: '`a ' },
      { t: 'strong', c: [{ t: 'text', v: 'b' }] },
    ])
  })
  test('a link label has its own emphasis', () => {
    assert.deepEqual(parseMarkdownInline('[**x**](https://e.com)'), [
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
  const best = (text: string, parse: (text: string) => unknown = parseMarkdown) => {
    parse(text) // warm
    let ms = Infinity
    for (let i = 0; i < 5; i++) {
      const started = performance.now()
      parse(text)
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

  // Links to files: every `[` of a line like these is followed by `](`, and its destination runs
  // to the line's one `)` - read (sliced, matched, decoded) from each `[`, only for the path check
  // to refuse it, the parse took 2 s for 100 KB and 7.6 s for 200 KB. The destination is refused
  // from the lookups before anything of it is read. A parse that takes seconds fails at once.
  const closed = (unit: string) => (length: number) => line(unit, length - 1) + ')'
  const hostile: [string, (length: number) => string][] = [
    ['[a](b', closed('[a](b')],
    ['[a](%41', closed('[a](%41')],
    ['[a](', closed('[a](')],
    ['[a](/b', closed('[a](/b')],
    ['[a](/%41', closed('[a](/%41')],
    ['[a](</b', (length) => line('[a](</b', length - 2) + '>)'],
    ['[a](/b "t', (length) => line('[a](/b "t', length - 2) + '")'],
    ['- [a](%41 (a list item)', (length) => '- ' + line('[a](%41', length - 3) + ')'],
  ]
  const parses: [string, (text: string) => unknown][] = [
    ['parsed', parseMarkdown],
    ['while it is written', (text) => parseMarkdownStreaming(emptyMarkdownStream(), text)],
  ]
  for (const [name, make] of hostile) {
    for (const [how, parse] of parses) {
      test(`256 KB of ${JSON.stringify(name)} with a closing ")", ${how}: linear`, () => {
        const text = make(size)
        const started = performance.now()
        parse(text)
        const once = performance.now() - started
        assert.ok(once < 2000, `${once.toFixed(0)} ms for one parse of 256 KB`)
        let ratio = Infinity
        let last = ''
        for (let round = 0; round < 4 && ratio >= 10; round++) {
          const ms = best(text, parse)
          if (ms < 200) return
          const quarter = best(make(size / 4), parse)
          ratio = Math.min(ratio, ms / quarter)
          last = `${ms.toFixed(1)} ms for 256 KB, ${quarter.toFixed(1)} ms for 64 KB`
        }
        assert.ok(ratio < 10, `${last}: ${ratio.toFixed(1)} times for 4 times the text, at best`)
      })
    }
  }

  // Destinations as long as one may be (encoded): bounded, so a reading from every `[` still
  // grows linearly - but costs a second where the same text with its addresses broken (`](x/`:
  // no file, refused at the first character) takes milliseconds. So these read the cost against
  // that text - the same scan otherwise -, at best of a few rounds (noise only makes a
  // measurement longer): about 1 when each address is read once, 8-30 when read from each `[`.
  // Windows of 4,600 characters between gaps: a destination over 4,608 is refused unread.
  const every = (unit: string, gap: string, length: number) =>
    Array.from({ length: Math.ceil(length / 4600) }, () => line(unit, 4599)).join(gap)
  for (const [name, link] of [
    [
      'many `[` before ONE `](`: its destination is read once, not once per `[`',
      '['.repeat(size - 4005) + 'a](/' + '%41'.repeat(1333) + 'b)',
    ],
    [
      'links side by side, each address running over the next ones: none of them is read',
      every('[a](/%41', ' ', size),
    ],
    [
      'links in <…> side by side, each address running over the next ones: none of them is read',
      every('[a](</%E2%80%AE', '>', size),
    ],
  ]) {
    test(name, () => {
      const broken = link.replaceAll('](', '](x')
      let ratio = Infinity
      let last = ''
      for (let round = 0; round < 4 && ratio >= 4; round++) {
        const ms = best(link)
        const plain = best(broken)
        ratio = Math.min(ratio, ms / Math.max(plain, 1))
        last = `${ms.toFixed(1)} ms, ${plain.toFixed(1)} ms with the addresses broken`
      }
      assert.ok(ratio < 4, `${last}: ${ratio.toFixed(1)} times, at best`)
    })
  }
})

describe('links to workspace files', () => {
  const file = (path: string, words: string) => ({ t: 'file', path, c: [{ t: 'text', v: words }] })

  test('a link whose destination is a workspace path is a file, not a link', () => {
    assert.deepEqual(parseMarkdownInline('See [the picture I made](/media/image-7c12.png).'), [
      { t: 'text', v: 'See ' },
      file('/media/image-7c12.png', 'the picture I made'),
      { t: 'text', v: '.' },
    ])
    // Bare, in <...> (a name with a space), with a title, percent-encoded.
    assert.deepEqual(parseMarkdownInline('[n](</notes/my notes.md>)'), [
      file('/notes/my notes.md', 'n'),
    ])
    assert.deepEqual(parseMarkdownInline('[n](/notes/a.md "a title")'), [file('/notes/a.md', 'n')])
    assert.deepEqual(parseMarkdownInline('[n](/notes/my%20notes.md)'), [
      file('/notes/my notes.md', 'n'),
    ])
    // Its words keep their emphasis.
    assert.deepEqual(parseMarkdownInline('[**a**](/a.md)'), [
      { t: 'file', path: '/a.md', c: [{ t: 'strong', c: [{ t: 'text', v: 'a' }] }] },
    ])
    // An image's `!` stays text, as for any link.
    assert.deepEqual(parseMarkdownInline('![a](/media/a.png)'), [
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
      const runs = parseMarkdownInline(`[x](${dest})`)
      assert.ok(
        runs.every((r) => r.t !== 'file' && r.t !== 'link'),
        `${dest}: ${JSON.stringify(runs)}`,
      )
      assert.equal(workspaceLinkPath(dest), undefined, dest)
    }
    // A `%` that is no escape is a character of the name, as written.
    assert.equal(workspaceLinkPath('/a%zz'), '/a%zz')
  })

  test('a title, and <…> with spaces or parentheses, as CommonMark reads them', () => {
    assert.deepEqual(parseMarkdownInline('[n](/notes/a.md "see (b)")'), [file('/notes/a.md', 'n')])
    assert.deepEqual(parseMarkdownInline("[n](/notes/a.md 'kept')"), [file('/notes/a.md', 'n')])
    assert.deepEqual(parseMarkdownInline('[r](</a (1).txt>)'), [file('/a (1).txt', 'r')])
    assert.deepEqual(parseMarkdownInline('[r](</a (1).txt>  "t" )'), [file('/a (1).txt', 'r')])
    assert.equal(workspaceLinkPath('</attachments/report (1).pdf>'), '/attachments/report (1).pdf')
    // A bare destination with a parenthesis is no file - the chips read it so too -, nor one
    // over two lines, a title glued to the destination, one in `<…>` holding `<`, or one with no
    // `)` at the end.
    for (const link of [
      '[r](/a(1).txt)',
      '[r](</a.txt>"t")',
      '[r](</a<b.txt>)',
      '[r](/a.txt\n)',
      '[r](</a\n.txt>)',
      '[r](/a.txt\n"t")',
      '[r](/a.txt "t"',
      '[r](/a.txt',
    ]) {
      const runs = parseMarkdownInline(link)
      assert.ok(
        runs.every((r) => r.t !== 'file'),
        `${JSON.stringify(link)}: ${JSON.stringify(runs)}`,
      )
    }
  })

  test('a link with no words is text, as any link', () => {
    assert.deepEqual(parseMarkdownInline('[](/media/a.png)'), [
      { t: 'text', v: '[](/media/a.png)' },
    ])
  })

  test("a link's words hold no link of their own: no bare URL, no path", () => {
    // Before, the words' URL was a link INSIDE the file's control (an <a href> in it).
    assert.deepEqual(parseMarkdownInline('[https://evil.example/login](/attachments/notes.txt)'), [
      file('/attachments/notes.txt', 'https://evil.example/login'),
    ])
    assert.deepEqual(parseMarkdownInline('[`/b.txt` and more](/a.txt)'), [
      {
        t: 'file',
        path: '/a.txt',
        c: [
          { t: 'code', v: '/b.txt' },
          { t: 'text', v: ' and more' },
        ],
      },
    ])
    // An http link's words too: no <a> inside an <a>.
    assert.deepEqual(parseMarkdownInline('[https://a.example](https://b.example)'), [
      { t: 'link', href: 'https://b.example', c: [{ t: 'text', v: 'https://a.example' }] },
    ])
    // While it is written, a link whose address is not whole is its words - words, no link.
    assert.deepEqual(parseMarkdownInline('[https://evil.example](/a', 0, true), [
      { t: 'text', v: 'https://evil.example' },
    ])
  })

  test('http(s) and mailto links are what they were', () => {
    assert.deepEqual(parseMarkdownInline('[d](https://e.com/a.png)'), [
      { t: 'link', href: 'https://e.com/a.png', c: [{ t: 'text', v: 'd' }] },
    ])
    assert.deepEqual(parseMarkdownInline('[m](mailto:a@b.c)'), [
      { t: 'link', href: 'mailto:a@b.c', c: [{ t: 'text', v: 'm' }] },
    ])
  })

  test('a code span that is a workspace path, whole, carries it; other code does not', () => {
    assert.deepEqual(parseMarkdownInline('`/attachments/a.txt`'), [
      { t: 'code', v: '/attachments/a.txt', path: '/attachments/a.txt' },
    ])
    for (const code of ['/a/../b', 'see /a.md', '//host/a', 'a.md', '/a\\b']) {
      assert.deepEqual(parseMarkdownInline(`\`${code}\``), [{ t: 'code', v: code }], code)
    }
    // In a fenced block it is code, nothing else.
    assert.deepEqual(parseMarkdown('```\n[a](/a.md) `/a.md`\n```'), [
      { t: 'code', lang: '', v: '[a](/a.md) `/a.md`' },
    ])
  })
})

// ── Guards: model output is untrusted ──────────────────────────────────────────
// Each has a mutation check (the pull request lists them): taken out, its test fails.

/** Every inline run of every block, depth first. */
const runsOf = (blocks: ReturnType<typeof parseMarkdown>): MarkdownInline[] => {
  const out: MarkdownInline[] = []
  const walk = (runs: MarkdownInline[]) => {
    for (const r of runs) {
      out.push(r)
      if ('c' in r) walk(r.c)
    }
  }
  const block = (b: MarkdownBlock) => {
    if (b.t === 'p' || b.t === 'h') walk(b.c)
    else if (b.t === 'quote') b.c.forEach(block)
    else if (b.t === 'list')
      for (const it of b.items) {
        walk(it.c)
        if (it.sub) block(it.sub)
      }
    else if (b.t === 'table') [...b.head, ...b.rows.flat()].forEach(walk)
  }
  blocks.forEach(block)
  return out
}

describe('guard: links only to http(s) and mailto', () => {
  // Obfuscated forms of a script, a document or another place: entities (never decoded here),
  // percent-encoding, blanks inside, case, protocol-relative, backslashes, other schemes.
  const refused = [
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    'JAVASCRIPT:alert(1)',
    ' javascript:alert(1)',
    'java\tscript:alert(1)',
    'java\nscript:alert(1)',
    'java script:alert(1)',
    '&#106;avascript:alert(1)',
    '&#x6A;avascript:alert(1)',
    '&#0000106;avascript:alert(1)',
    'jav&#x09;ascript:alert(1)',
    'javascript&colon;alert(1)',
    '%6Aavascript:alert(1)',
    'javascript%3Aalert(1)',
    '\u0000javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'DATA:text/html;base64,PHNjcmlwdD4=',
    'vbscript:msgbox(1)',
    'VBScript:msgbox(1)',
    'file:///etc/passwd',
    'blob:https://a.example/1',
    'about:blank',
    'ftp://a.example/x',
    '//evil.example/x',
    '\\\\evil.example\\x',
    '/\\evil.example',
    'https:evil.example',
    'https:/evil.example',
    'http:\\\\evil.example',
    'https://',
    'mailto:',
    'https://a.example/a b',
    '/relative',
    './relative',
    'relative',
    '#top',
  ]
  test('safeHref refuses every other scheme and every obfuscated one', () => {
    for (const url of refused) assert.equal(safeHref(url), undefined, JSON.stringify(url))
  })
  test('safeHref keeps http(s) and mailto, any case, blanks around them dropped', () => {
    assert.equal(safeHref('https://a.example/x?y=1#z'), 'https://a.example/x?y=1#z')
    assert.equal(safeHref('HTTP://A.EXAMPLE'), 'HTTP://A.EXAMPLE')
    assert.equal(safeHref('  https://a.example  '), 'https://a.example')
    assert.equal(safeHref('MailTo:a@b.c'), 'MailTo:a@b.c')
  })
  test('in a link: no link and no file for any refused destination, the text as written', () => {
    for (const url of refused) {
      if (/[\n()]/.test(url)) continue // not one destination of a link at all
      if (url === '/relative') continue // a workspace path: a file, by its own rules (below)
      // (An http(s) address INSIDE one - `blob:https://…` - is that address's own bare link.)
      const runs = parseMarkdownInline(`[click](${url})`)
      assert.ok(
        runs.every(
          (r) =>
            r.t === 'text' ||
            (r.t === 'link' && r.href !== url.trim() && safeHref(r.href) === r.href),
        ),
        `${JSON.stringify(url)}: ${JSON.stringify(runs)}`,
      )
      assert.ok(
        !runs.some((r) => r.t === 'link' && r.c.some((w) => w.t === 'text' && w.v === 'click')),
        url,
      )
    }
    // In <…> too: only a workspace path may be written so; a URL there is text.
    for (const dest of ['<https://a.example>', '<javascript:alert(1)>']) {
      // (The address inside is a bare link of its own when it is http(s); `[x]` never a link.)
      const runs = parseMarkdownInline(`[x](${dest})`)
      assert.ok(
        runs.every((r) => r.t === 'text' || (r.t === 'link' && safeHref(r.href) === r.href)),
        dest,
      )
      assert.ok(runs[0].t === 'text' && runs[0].v.startsWith('[x]('), dest)
    }
  })
  test('a bare address is a link only for http(s), from a word boundary', () => {
    for (const text of [
      'javascript:alert(1)',
      'data:text/html,x',
      'mailto:a@b.c',
      'xhttps://a.example',
      'www.a.example',
      '//a.example',
    ]) {
      assert.ok(
        parseMarkdownInline(text).every((r) => r.t === 'text'),
        text,
      )
    }
  })
  test('every link of a hostile document is http(s) / mailto, whatever block it is in', () => {
    const doc = [
      '# [h](javascript:alert(1)) and [ok](https://a.example)',
      '- [l](data:text/html,x)',
      '  - [n](vbscript:x)',
      '> [q](//evil.example) https://b.example',
      '',
      '| [t](JAVASCRIPT:x) | b |',
      '|---|---|',
      '| [c](&#106;avascript:x) | mailto:a@b.c |',
    ].join('\n')
    for (const blocks of [
      parseMarkdown(doc),
      parseMarkdownStreaming(emptyMarkdownStream(), doc).blocks,
    ]) {
      const links = runsOf(blocks).filter((r) => r.t === 'link')
      assert.deepEqual(
        links.map((r) => (r as { href: string }).href),
        ['https://a.example', 'https://b.example'],
      )
    }
  })
})

describe('guard: raw HTML is text, never markup', () => {
  test('tags, comments and entities stay the characters they are, in every block', () => {
    const html = [
      '<script>alert(1)</script>',
      '<img src=x onerror=alert(1)>',
      '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
      '<a href="javascript:alert(1)">x</a>',
      '<!-- c --> &lt;b&gt; &#60;b&#62;',
    ]
    for (const tag of html) {
      for (const doc of [
        tag,
        `# ${tag}`,
        `- ${tag}`,
        `> ${tag}`,
        `| ${tag} |\n|---|\n| ${tag} |`,
      ]) {
        const runs = runsOf(parseMarkdown(doc))
        const text = runs.map((r) => ('v' in r ? r.v : '')).join('')
        assert.ok(text.includes(tag.replace(/\|/g, '')), `${JSON.stringify(doc)}: ${text}`)
        assert.ok(
          runs.every((r) => r.t !== 'link' && r.t !== 'file'),
          JSON.stringify(doc),
        )
      }
    }
  })
  test('the tree has these kinds of node only: nothing is an element or an attribute', () => {
    const doc =
      '# a\n\n**b** *c* ~~d~~ `e` [f](https://a.example) [g](/g.md) <b>h</b>\n\n> i\n\n- j\n\n---\n\n```\nk\n```\n\n| l |\n|---|\n| m |'
    const blocks = parseMarkdown(doc)
    const kinds = new Set<string>()
    const walk = (b: MarkdownBlock) => {
      kinds.add(b.t)
      if (b.t === 'quote') b.c.forEach(walk)
      if (b.t === 'list') for (const it of b.items) if (it.sub) walk(it.sub)
    }
    blocks.forEach(walk)
    for (const k of kinds) assert.ok(['p', 'h', 'code', 'quote', 'hr', 'list', 'table'].includes(k))
    for (const r of runsOf(blocks))
      assert.ok(['text', 'br', 'code', 'strong', 'em', 'del', 'link', 'file'].includes(r.t), r.t)
  })
})

describe('guard: images are never pictures', () => {
  // What the app did before the move, exactly: an image is its `!` and a link (or a file link,
  // or text) - no node loads a picture from an answer.
  test('![a](https://…) is "!" and a link; ![a](/…) "!" and a file; anything else text', () => {
    assert.deepEqual(parseMarkdownInline('![a](https://a.example/p.png)'), [
      { t: 'text', v: '!' },
      { t: 'link', href: 'https://a.example/p.png', c: [{ t: 'text', v: 'a' }] },
    ])
    assert.deepEqual(parseMarkdownInline('![a](/media/p.png)'), [
      { t: 'text', v: '!' },
      { t: 'file', path: '/media/p.png', c: [{ t: 'text', v: 'a' }] },
    ])
    assert.deepEqual(parseMarkdownInline('![a](data:image/png;base64,AAAA)'), [
      { t: 'text', v: '![a](data:image/png;base64,AAAA)' },
    ])
  })
})

describe('time, more shapes', () => {
  // The same growth rule as "time" above: four times the text, about four times the time - a
  // quadratic parse takes sixteen; under 200 ms passes outright.
  const size = 256 * 1024
  const best = (text: string) => {
    parseMarkdown(text)
    let ms = Infinity
    for (let i = 0; i < 5; i++) {
      const started = performance.now()
      parseMarkdown(text)
      parseMarkdownStreaming(emptyMarkdownStream(), text)
      ms = Math.min(ms, performance.now() - started)
    }
    return ms
  }
  const repeat = (unit: string, length: number) =>
    unit.repeat(Math.ceil(length / unit.length)).slice(0, length)
  const shapes: [string, (length: number) => string][] = [
    ['a line of ">"', (n) => repeat('>', n)],
    ['quotes in quotes, line by line', (n) => repeat('> > > > > > a\n', n)],
    ['a line of "|" over a rule', (n) => repeat('|', n / 2) + '\n|---|\n' + repeat('|', n / 2)],
    ['a table of many rows', (n) => 'a|b\n-|-\n' + repeat('|a|b|\n', n)],
    ['a line of "#"', (n) => repeat('#', n)],
    ['a line of "<"', (n) => repeat('<', n)],
    ['nested ordered lists', (n) => repeat('1. a\n   1. b\n      1. c\n', n)],
    ['mixed items under one item', (n) => '- a\n' + repeat('  - b\n  1. c\n   d\n', n)],
    ['items with continuation lines', (n) => repeat('- a\n   b\n', n)],
    ['fences opened and never closed', (n) => repeat('```\n', n)],
  ]
  for (const [name, make] of shapes) {
    test(`256 KB of ${name}: linear`, () => {
      let ratio = Infinity
      let last = ''
      for (let round = 0; round < 4 && ratio >= 10; round++) {
        const ms = best(make(size))
        if (ms < 200) return
        const quarter = best(make(size / 4))
        ratio = Math.min(ratio, ms / quarter)
        last = `${ms.toFixed(1)} ms for 256 KB, ${quarter.toFixed(1)} ms for 64 KB`
      }
      assert.ok(ratio < 10, `${last}: ${ratio.toFixed(1)} times for 4 times the text, at best`)
    })
  }

  // A staircase: every item one level deeper than the one before. Each level reads the lines
  // under it again, so without a bound on the levels the cost grows with the depth times the
  // text (820 ms for 1 MB, n^1.5). With it, it costs about what the same lines cost as text.
  test('a staircase of ever-deeper list items: about the cost of the same lines as text', () => {
    const stairs = (bullet: string, length: number) => {
      const out: string[] = []
      for (let i = 0, n = 0; n < length; i++) {
        const l = `${' '.repeat(i * 2)}${bullet} a`
        out.push(l)
        n += l.length + 1
      }
      return out.join('\n')
    }
    let ratio = Infinity
    let last = ''
    for (let round = 0; round < 4 && ratio >= 6; round++) {
      const list = best(stairs('-', 1024 * 1024))
      const text = best(stairs('x', 1024 * 1024))
      ratio = Math.min(ratio, list / Math.max(text, 1))
      last = `${list.toFixed(1)} ms as a list, ${text.toFixed(1)} ms as text`
    }
    assert.ok(ratio < 6, `${last}: ${ratio.toFixed(1)} times, at best`)
  })
  test('a staircase nests nine levels deep, then the deeper items are items of the ninth', () => {
    const doc = Array.from({ length: 12 }, (_, i) => `${' '.repeat(i * 2)}- ${i}`).join('\n')
    let depth = 0
    for (let b: MarkdownListBlock | undefined = parseMarkdown(doc)[0] as MarkdownListBlock; b;) {
      depth++
      b = b.items[b.items.length - 1].sub
    }
    assert.equal(depth, 9)
    const words = runsOf(parseMarkdown(doc)).map((r) => ('v' in r ? r.v : ''))
    assert.deepEqual(words.join(','), Array.from({ length: 12 }, (_, i) => i).join(','))
  })
})

describe('nested lists', () => {
  /** An item as its words, with the items under it. */
  type Tree = string | [string, Tree[]]
  const tree = (list: MarkdownListBlock): Tree[] =>
    list.items.map((it) => {
      const words = markdownPlainText(it.c)
      return it.sub ? [words, tree(it.sub)] : words
    })
  const lists = (doc: string) => (parseMarkdown(doc) as MarkdownListBlock[]).map(tree)

  test('an item indented less than the first one under the same item is its sibling', () => {
    assert.deepEqual(lists('- a\n    - b\n  - c'), [[['a', ['b', 'c']]]])
    assert.deepEqual(lists('- a\n      - b\n   - c\n- d'), [[['a', ['b', 'c']], 'd']])
  })

  test('bulleted and numbered items under one item are all kept, as one list of the first kind', () => {
    assert.deepEqual(lists('- a\n   - x\n   1. y'), [[['a', ['x', 'y']]]])
    const [list] = parseMarkdown('1. a\n   1. x\n      - deep\n   - y\n   2. z\n2. b') as [
      MarkdownListBlock,
    ]
    assert.deepEqual(tree(list), [['a', [['x', ['deep']], 'y', 'z']], 'b'])
    assert.equal(list.items[0].sub?.ordered, true)
  })

  test('a wrapped line stays with the item above it, and the items after it are kept', () => {
    assert.deepEqual(lists('- a\n  - b\n    more of b\n  - c\n tail of c\n- d'), [
      [['a', ['b more of b', 'c tail of c']], 'd'],
    ])
  })

  test('a line under an item that reads as a rule, a heading or a table is kept as words', () => {
    assert.deepEqual(lists('- a\n  - - -\n  - b'), [[['a', ['- -', 'b']]]])
    assert.deepEqual(lists('- a\n  - b\n    ## \n  - c'), [[['a', ['b ##', 'c']]]])
    assert.deepEqual(lists('- a\n  - b | c\n  |--|--|\n  - d'), [[['a', ['b | c |--|--|', 'd']]]])
  })

  /** Nested lists of every shape: any indent, any marker, wrapped lines, blank and stray lines. */
  const documents = (count: number) => {
    let seed = 20261225
    const random = (n: number) => {
      seed = (seed * 48271) % 2147483647
      return seed % n
    }
    const pick = <T>(of: T[]) => of[random(of.length)]
    return Array.from({ length: count }, () => {
      let word = 0
      const words = () => Array.from({ length: 1 + random(2) }, () => `w${++word}`).join(' ')
      return Array.from({ length: 1 + random(14) }, () => {
        const kind = random(20)
        const indent = ' '.repeat(random(12))
        if (kind === 0) return ''
        if (kind === 1) return words()
        if (kind === 2) return indent + pick(['## ', '##', '- - -', '***', '---', '> ', '|--|'])
        if (kind < 7) return ' ' + indent + words()
        return `${indent}${pick(['-', '*', '+', '1.', '7)'])} ${words()}`
      }).join('\n')
    })
  }
  const wordsOf = (blocks: MarkdownBlock[]) =>
    runsOf(blocks).flatMap((r) => (r.t === 'text' ? (r.v.match(/w\d*/g) ?? []) : []))

  test('random nested lists: the words of every line are in the tree, in order', () => {
    for (const doc of documents(5000)) {
      assert.deepEqual(wordsOf(parseMarkdown(doc)), doc.match(/w\d*/g) ?? [], JSON.stringify(doc))
    }
  })

  test('random nested lists while written: no prefix loses a word', () => {
    for (const doc of documents(400)) {
      let parse = emptyMarkdownStream()
      for (let at = 1; at <= doc.length; at++) {
        const text = doc.slice(0, at)
        parse = parseMarkdownStreaming(parse, text)
        assert.deepEqual(wordsOf(parse.blocks), text.match(/w\d*/g) ?? [], JSON.stringify(text))
      }
    }
  })
})

describe('hostile shapes', () => {
  // A few KB of each of these froze the tab: a regex that tried a run of blanks or marks from
  // every one of its starts, or a table's header times its rows. 100 KB of each, parsed whole and
  // while written, in a bound that the linear parser is far under (~200 ms here) and a quadratic
  // one far over. The small size first: what is cubic fails there instead of running for hours.
  const fill = (unit: string, length: number) =>
    unit.repeat(Math.ceil(length / unit.length)).slice(0, length)
  const shapes: [string, (length: number) => string][] = [
    ['a heading with a run of blanks', (n) => '# a' + fill(' ', n) + 'b'],
    ['a heading with a run of "#"', (n) => '# ' + fill('#', n) + 'b'],
    ['a heading with U+2028 after blanks', (n) => '# ' + fill(' ', n) + 'x\u2028y'],
    ['a bullet with U+2028 after blanks', (n) => '- ' + fill(' ', n) + 'x\u2028y'],
    ['a numbered item with U+2028 after blanks', (n) => '1. ' + fill(' ', n) + 'x\u2028y'],
    ['blanks under a line with a "|"', (n) => 'a|b\n' + fill(' ', n) + 'x'],
    ['blanks after a "-" under a line with a "|"', (n) => 'a|b\n-' + fill(' ', n) + 'x'],
    ['blanks under an item’s line with a "|"', (n) => '- a\n  b|\n' + fill(' ', n) + 'x'],
    [
      'a table with a header as long as the rest',
      (n) => fill('|', n / 4) + '\n' + fill('|-', n / 4) + '|\n' + fill('|\n', n / 2),
    ],
    [
      'a table of the most columns over one-character rows',
      (n) => fill('|a', 128) + '|\n' + fill('|-', 128) + '|\n' + fill('|\n', n),
    ],
    ['an address before a run of dots', (n) => 'https://x' + fill('.', n) + 'a'],
    ['an address before a run of "!"', (n) => 'https://' + fill('!', n) + 'a'],
  ]
  for (const [name, make] of shapes) {
    test(`${name}: parsed in time`, () => {
      for (const size of [4 * 1024, 100 * 1024]) {
        const text = make(size)
        const started = performance.now()
        parseMarkdown(text)
        parseMarkdownStreaming(emptyMarkdownStream(), text)
        const ms = performance.now() - started
        const bound = size > 4096 ? 2000 : 500
        assert.ok(ms < bound, `${ms.toFixed(0)} ms for ${size} characters`)
      }
    })
  }

  test('a heading’s closing "#"s and blanks are taken off, those of its words are not', () => {
    const words = (text: string) => {
      const [b] = parseMarkdown(text)
      assert.equal(b.t, 'h', JSON.stringify(text))
      return b.t === 'h' ? b.c.map((r) => ('v' in r ? r.v : '')).join('') : ''
    }
    assert.equal(words('## Title ##  '), 'Title')
    assert.equal(words('# a # b'), 'a # b')
    assert.equal(words('# C# #'), 'C#')
    assert.equal(words('###   ###'), '')
    assert.equal(words('#\tTabbed\t'), 'Tabbed')
    assert.equal(parseMarkdown('####### seven')[0].t, 'p')
    assert.equal(parseMarkdown('#no')[0].t, 'p')
  })

  test('a bare address keeps what is inside it and drops the punctuation after it', () => {
    const [link] = parseMarkdownInline('https://a.example/x.y!z?q=(1).').filter(
      (r) => r.t === 'link',
    )
    assert.equal(link.t === 'link' && link.href, 'https://a.example/x.y!z?q=')
    assert.equal(
      parseMarkdownInline('(https://a.example/p."\')').find((r) => r.t === 'link')?.t,
      'link',
    )
  })

  test('a table needs a rule of as many cells as its header (GFM)', () => {
    for (const text of ['a | b | c\n---|---\n1 | 2 | 3', 'a|b\n-|-|-\n1|2', '| a |\n|---|---|']) {
      assert.ok(
        parseMarkdown(text).every((b) => b.t !== 'table'),
        JSON.stringify(text),
      )
    }
    // A paragraph is not cut in two before a line that starts no table.
    assert.deepEqual(
      parseMarkdown('one\na | b\n---|---|---').map((b) => b.t),
      ['p'],
    )
    assert.equal(parseMarkdown('a | b\n:--|--:\n1 | 2')[0].t, 'table')
  })

  test('a table has at most 64 columns; a wider one is text, nothing dropped', () => {
    const table = (columns: number) =>
      `|${'h|'.repeat(columns)}\n|${'-|'.repeat(columns)}\n|${'c|'.repeat(columns)}`
    const [wide] = parseMarkdown(table(64))
    assert.equal(wide.t === 'table' && wide.rows[0].length, 64)
    const text = parseMarkdown(table(65))
    assert.deepEqual(
      text.map((b) => b.t),
      ['p'],
    )
    assert.equal(text[0].t === 'p' && text[0].c.filter((r) => r.t === 'br').length, 2)
  })

  test('short rows are padded only as far as the text pays for: the rest is text', () => {
    const rows = 20_000
    const doc = `|${'h|'.repeat(64)}\n|${'-|'.repeat(64)}\n${'|x\n'.repeat(rows)}`
    const blocks = parseMarkdown(doc)
    const [table, rest] = blocks
    assert.equal(table.t, 'table')
    assert.equal(rest?.t, 'p')
    if (table.t !== 'table' || rest?.t !== 'p') return
    assert.ok(table.rows.every((r) => r.length === 64))
    const cells = 64 * table.rows.length
    assert.ok(cells < 4 * doc.length, `${cells} cells for ${doc.length} characters`)
    // Every row is still there: in the table, or a line of the paragraph after it.
    const lines = rest.c.filter((r) => r.t === 'br').length + 1
    assert.equal(table.rows.length + lines, rows)
    // An ordinary sparse table is padded as ever.
    const sparse = parseMarkdown(`|${'h|'.repeat(8)}\n|${'-|'.repeat(8)}\n${'| x |\n'.repeat(500)}`)
    assert.deepEqual(
      sparse.map((b) => b.t === 'table' && b.rows.length),
      [500],
    )
  })

  test('emphasis nests no deeper than a renderer can walk; past it the marks are text', () => {
    const depth = (runs: MarkdownInline[]): number =>
      runs.reduce((d, r) => Math.max(d, 'c' in r ? 1 + depth(r.c) : 0), 0)
    const n = 30_000
    const runs = parseMarkdownInline('*a '.repeat(n) + 'x' + ' a*'.repeat(n))
    let at = runs
    let deepest = 0
    for (let next; (next = at.find((r) => 'c' in r)) && 'c' in next; at = next.c) deepest++
    assert.equal(deepest, 32)
    assert.equal(depth(runs), 32)
    // Every mark is still accounted for: the runs' words plus two marks per level are the text.
    const words = (list: MarkdownInline[]): number =>
      list.reduce((s, r) => s + ('c' in r ? 2 + words(r.c) : 'v' in r ? r.v.length : 0), 0)
    assert.equal(words(runs), ('*a '.repeat(n) + 'x' + ' a*'.repeat(n)).length)
    assert.equal(depth(parseMarkdownInline('***a*** and **b _c_**')), 2)
  })

  test('a line of very many runs is appended to an item, not spread into a call', () => {
    const [list] = parseMarkdown('- a\n  ' + '*b* '.repeat(150_000))
    assert.equal(list.t === 'list' && list.items[0].c.length > 250_000, true)
  })
})
