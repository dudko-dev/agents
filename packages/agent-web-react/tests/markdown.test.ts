import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ChatMessage, WrittenFileView } from '../dist/index.js'
import {
  Markdown,
  linkPolicyOf,
  markdownContent,
  markdownContentWith,
  markdownFileContent,
} from '../dist/markdown.js'

// `@dudko.dev/agent-web-react/markdown`: the answers' Markdown as React elements. The tree is the
// ui package's (its tests/markdown*.test.ts: the parser, the streaming rules, the link checks,
// the time on hostile text); here, what reaches the page. Model output is untrusted: each guard
// has a mutation check (the pull request lists them). The file links' behaviour in a transcript
// (one listing, the dialog, the viewer) is the app's e2e/workspace-links.spec.ts.

const html = (node: ReactNode): string =>
  renderToStaticMarkup(node as Parameters<typeof renderToStaticMarkup>[0])
const md = (text: string, streaming = false) => html(createElement(Markdown, { text, streaming }))

const HOSTILE = [
  '# <script>alert(1)</script> [h](javascript:alert(1))',
  '',
  'A <img src=x onerror=alert(1)> and <iframe srcdoc="<script>alert(2)</script>"></iframe>,',
  '<a href="javascript:alert(3)">click</a>, <style>*{display:none}</style>, <svg onload=alert(4)>.',
  '[a](JavaScript:alert(5)) [b](data:text/html,<b>x</b>) [c](vbscript:x) [d](//evil.example)',
  '[e](&#106;avascript:alert(6)) [f](java%73cript:alert(7)) [g](https://ok.example "t")',
  '![pic](https://evil.example/track.png) ![pic2](/media/a.png)',
  '',
  '- <b onclick=alert(8)>item</b> https://ok.example/bare',
  '',
  '| <i>cell</i> | [x](javascript:alert(9)) |',
  '|---|---|',
  '| `<code>` | mailto:a@b.c [m](mailto:a@b.c) |',
  '',
  '```html',
  '<script>alert(10)</script>',
  '```',
].join('\n')

test('blocks: headings two levels down, lists, quotes, rules, code, tables', () => {
  const out = md(
    '# One\n## Two\n\n- a\n  - b\n\n3. c\n\n> q\n\n---\n\n```js\nx\n```\n\n| A | B |\n| :-- | --: |\n| a | b |',
  )
  assert.match(out, /^<div class="awr-md" dir="auto">/)
  assert.match(out, /<h3>One<\/h3><h4>Two<\/h4>/)
  assert.match(out, /<ul><li>a<ul><li>b<\/li><\/ul><\/li><\/ul>/)
  assert.match(out, /<ol start="3"><li>c<\/li><\/ol>/)
  assert.match(out, /<blockquote><p>q<\/p><\/blockquote><hr\/>/)
  assert.match(out, /<pre dir="ltr" data-lang="js"><code>x<\/code><\/pre>/)
  assert.match(out, /<div class="awr-md__table" role="region" tabindex="0"><table>/)
  assert.match(out, /<th style="text-align:left">A<\/th><th style="text-align:right">B<\/th>/)
  const long = md(`| A |\n|---|\n| ${'word '.repeat(12)} |`)
  assert.match(long, /<td class="awr-md__cell--long">/)
  assert.match(
    html(createElement(Markdown, { text: 'x', className: 'md' })),
    /^<div class="awr-md md" dir="auto">/,
  )
})

test('guard: raw HTML is text - no element, attribute or handler of the model reaches the page', () => {
  for (const out of [md(HOSTILE), md(HOSTILE, true)]) {
    assert.doesNotMatch(
      out,
      /<(?:script|img|iframe|style|svg|b|i|object|embed|form|input|base|meta|link)\b/i,
    )
    // Every attribute on the page is the renderer's own, from a short list.
    for (const [tag] of out.matchAll(/<[a-z][^>]*>/gi)) {
      for (const [, name, value] of tag.matchAll(/\s([\w-]+)(?:="([^"]*)")?/g)) {
        assert.ok(
          ['class', 'role', 'tabindex', 'href', 'target', 'rel', 'data-lang', 'start'].includes(
            name,
          ) ||
            // The answer's direction is its own text's; a code block's is left to right.
            (name === 'dir' && /^(auto|ltr)$/.test(value)) ||
            (name === 'style' && /^text-align:(left|center|right)$/.test(value)),
          `${tag}: ${name}`,
        )
      }
    }
    assert.match(out, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/)
    assert.match(out, /&lt;img src=x onerror=alert\(1\)&gt;/)
    assert.match(
      out,
      /<pre dir="ltr" data-lang="html"><code>&lt;script&gt;alert\(10\)&lt;\/script&gt;<\/code><\/pre>/,
    )
  }
})

test('guard: every link is http(s) or mailto, in a new tab, without referrer or opener', () => {
  for (const out of [md(HOSTILE), md(HOSTILE, true)]) {
    const anchors = [...out.matchAll(/<a\b[^>]*>/g)].map((m) => m[0])
    assert.ok(anchors.length >= 4, `${anchors.length} links`)
    for (const a of anchors) {
      assert.match(
        a,
        /^<a href="(?:https?:\/\/|mailto:)[^"\s]+" target="_blank" rel="noreferrer noopener">$/,
        a,
      )
    }
    const hrefs = anchors.map((a) => /href="([^"]*)"/.exec(a)![1])
    assert.deepEqual(hrefs.sort(), [
      'https://evil.example/track.png',
      'https://ok.example',
      'https://ok.example/bare',
      'mailto:a@b.c',
    ])
    assert.doesNotMatch(out, /href="(?!https?:|mailto:)/i)
  }
})

test('guard: a picture is never loaded from an answer - its "!" and its link', () => {
  const out = md('![pic](https://evil.example/track.png)')
  assert.doesNotMatch(out, /<img/)
  assert.equal(
    out,
    '<div class="awr-md" dir="auto"><p>!<a href="https://evil.example/track.png" target="_blank" rel="noreferrer noopener">pic</a></p></div>',
  )
})

test('guard: nothing inside a link is a link or a control', () => {
  const out = md('[https://a.example and `/b.txt`](https://c.example) [https://d.example](/e.txt)')
  assert.equal((out.match(/<a\b/g) ?? []).length, 1)
  assert.match(
    out,
    /<a href="https:\/\/c\.example"[^>]*>https:\/\/a\.example and <code>\/b\.txt<\/code><\/a>/,
  )
  assert.doesNotMatch(out, /role="button"|<button/)
})

test('guard: a link to a workspace file outside a transcript with that file is its words, no control', () => {
  const out = md('See [the notes](/attachments/notes.txt) and `/attachments/notes.txt`.')
  assert.equal(
    out,
    '<div class="awr-md" dir="auto"><p>See the notes and <code>/attachments/notes.txt</code>.</p></div>',
  )
})

test('guard: no source of the renderer writes markup from a string', () => {
  const dir = new URL('../src/markdown/', import.meta.url)
  const files = [
    ...readdirSync(dir).map((f) => new URL(f, dir)),
    new URL('../src/markdown.ts', import.meta.url),
  ]
  for (const file of files) {
    assert.doesNotMatch(
      readFileSync(file, 'utf8'),
      /dangerouslySetInnerHTML|innerHTML|outerHTML|insertAdjacentHTML|srcDoc|document\.write|createContextualFragment/,
      file.pathname,
    )
  }
  for (const file of ['markdown.js', 'markdown.cjs']) {
    assert.doesNotMatch(
      readFileSync(new URL(`../dist/${file}`, import.meta.url), 'utf8'),
      /dangerouslySetInnerHTML|innerHTML/,
      file,
    )
  }
})

const message = (patch: Partial<ChatMessage>): ChatMessage => ({
  id: 'm',
  role: 'assistant',
  content: '**bold** <b>x</b>',
  ...patch,
})

test('markdownContent: the assistant through Markdown, the person and an error as typed', () => {
  assert.equal(
    html(markdownContent(message({}))),
    '<div class="awr-md" dir="auto"><p><strong>bold</strong> &lt;b&gt;x&lt;/b&gt;</p></div>',
  )
  assert.equal(html(markdownContent(message({ role: 'user' }))), '**bold** &lt;b&gt;x&lt;/b&gt;')
  assert.equal(html(markdownContent(message({ error: true }))), '**bold** &lt;b&gt;x&lt;/b&gt;')
  // While it is written: an emphasis still open is drawn closed (the streaming rules).
  assert.equal(
    html(markdownContent(message({ content: 'a **bol', pending: true }))),
    '<div class="awr-md" dir="auto"><p>a <strong>bol</strong></p></div>',
  )
})

test('markdownFileContent: a .md / .markdown file through Markdown, any other file left alone', () => {
  const file = (path: string): WrittenFileView => ({
    path,
    mediaType: 'text/plain',
    bytes: 1,
    writes: 0,
  })
  assert.equal(
    html(markdownFileContent(file('/a.md'), '# T')),
    '<div class="awr-md" dir="auto"><h3>T</h3></div>',
  )
  assert.equal(
    html(markdownFileContent(file('/a.MARKDOWN'), 'x')),
    '<div class="awr-md" dir="auto"><p>x</p></div>',
  )
  assert.equal(markdownFileContent(file('/a.txt'), '# T'), undefined)
  assert.equal(markdownFileContent(file('/a.md.txt'), '# T'), undefined)
})

test('guard: linkAllowed - a link the policy refuses is its words and its address, as text; the rest stay links', () => {
  const allow = linkPolicyOf(['dudko.dev', 'github.com/dudko-dev'])
  const out = html(
    createElement(Markdown, {
      text: [
        '[ok](https://dudko.dev/donate) [repo](https://github.com/dudko-dev/agents)',
        '[bad](https://evil.example/x) [**bold**](https://dudko.dev.evil.example/)',
        'https://evil.example/bare',
        '',
        '- [in a list](https://evil.example/l) and [mail](mailto:a@dudko.dev)',
        '',
        '| [cell](https://evil.example/c) |',
        '|---|',
        '| x |',
        '',
        '> [quoted](https://evil.example/q)',
      ].join('\n'),
      linkAllowed: allow,
    }),
  )
  const hrefs = [...out.matchAll(/href="([^"]*)"/g)].map((m) => m[1])
  assert.deepEqual(hrefs, ['https://dudko.dev/donate', 'https://github.com/dudko-dev/agents'])
  assert.match(out, /bad \(https:\/\/evil\.example\/x\)/)
  assert.match(out, /<strong>bold<\/strong> \(https:\/\/dudko\.dev\.evil\.example\/\)/)
  // A bare address is its address once, not twice.
  assert.equal(out.split('https://evil.example/bare').length, 2)
  for (const words of ['in a list', 'mail', 'cell', 'quoted']) assert.match(out, new RegExp(words))
  // Without a policy: every safe link is a link, as before.
  assert.equal(
    [...html(createElement(Markdown, { text: '[bad](https://evil.example/x)' })).matchAll(/href=/g)]
      .length,
    1,
  )
})

test('markdownContentWith: the policy reaches the answer; the person and an error stay text', () => {
  const render = markdownContentWith({ linkAllowed: linkPolicyOf(['dudko.dev']) })
  const answer = message({ content: '[a](https://evil.example/) [b](https://dudko.dev/)' })
  const out = html(render(answer))
  assert.deepEqual(
    [...out.matchAll(/href="([^"]*)"/g)].map((m) => m[1]),
    ['https://dudko.dev/'],
  )
  assert.equal(html(render(message({ role: 'user' }))), '**bold** &lt;b&gt;x&lt;/b&gt;')
  // Without options: markdownContent's answer.
  assert.equal(html(markdownContentWith({})(message({}))), html(markdownContent(message({}))))
})
