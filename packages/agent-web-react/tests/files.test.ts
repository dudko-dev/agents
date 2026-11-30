import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { VirtualFileSystem } from '@dudko.dev/agent-web'
import {
  clampFrameHeight,
  FileChip,
  FileChips,
  MessageList,
  SandboxedFrame,
  sandboxTokens,
  SourceView,
  type ChatMessage,
  type WrittenFileView,
} from '../dist/index.js'

const html = (node: Parameters<typeof renderToStaticMarkup>[0]): string =>
  renderToStaticMarkup(node)

const step = { id: 'a', description: 'Write the report' }

// ── the sandboxed frame: every guard ────────────────────────────────────────

test('guard sandbox: the attribute is empty or allow-scripts - never same-origin, navigation, popups, forms', () => {
  assert.equal(sandboxTokens(false), '')
  assert.equal(sandboxTokens(), '')
  assert.equal(sandboxTokens(true), 'allow-scripts')
  for (const scripts of [false, true]) {
    const out = html(
      createElement(SandboxedFrame, { html: '<p>x</p>', scripts, title: 't', label: 'l' }),
    )
    const attr = /<iframe[^>]*\ssandbox="([^"]*)"/.exec(out)
    assert.ok(attr, 'the frame always has a sandbox attribute')
    assert.equal(attr[1], scripts ? 'allow-scripts' : '')
    assert.doesNotMatch(out, /allow-(same-origin|top-navigation|popups|forms|modals|downloads)/)
    // Never by URL: a blob: or data: URL of the page could be opened outside the sandbox.
    assert.doesNotMatch(out, /<iframe[^>]*\ssrc=/)
    assert.match(out, /<iframe[^>]*\ssrcDoc=|<iframe[^>]*\ssrcdoc=/i)
    assert.match(out, /referrerPolicy="no-referrer"|referrerpolicy="no-referrer"/i)
  }
})

test('guard height: the frame’s size is the host’s number, clamped', () => {
  assert.equal(clampFrameHeight(300), 300)
  assert.equal(clampFrameHeight(5), 120)
  assert.equal(clampFrameHeight(100_000), 800)
  assert.equal(clampFrameHeight(Number.NaN), 300)
  assert.equal(clampFrameHeight(Number.POSITIVE_INFINITY), 300)
  const out = html(
    createElement(SandboxedFrame, { html: 'x', title: 't', label: 'l', height: 99_999 }),
  )
  assert.match(out, /style="height:800px"/)
  // The component listens to nothing the content could say.
  const source = readFileSync(
    new URL('../src/components/SandboxedFrame.tsx', import.meta.url),
    'utf8',
  )
  assert.doesNotMatch(source, /addEventListener|onMessage|postMessage\(/)
})

test('guard chrome: the label, the switch and the footer are the host’s, outside the frame', () => {
  const out = html(
    createElement(SandboxedFrame, {
      html: '<button class="awr-frame__btn">Approve</button>',
      title: 'Preview of /x.html',
      label: 'HTML written by the agent',
      actions: createElement('button', { type: 'button' }, 'Source'),
      footer: 'x.html',
    }),
  )
  const frameAt = out.indexOf('<iframe')
  assert.ok(out.indexOf('HTML written by the agent') < frameAt)
  assert.ok(out.indexOf('>Source<') < frameAt)
  assert.ok(out.indexOf('awr-frame__foot') > frameAt)
  // The document exists only as an attribute value: none of its markup is the host's markup.
  assert.equal(out.match(/<button/g)?.length, 1)
  assert.match(out, /title="Preview of \/x\.html"/)
})

test('guard source: a file’s text is rendered as text, never as markup', () => {
  const evil = '<img src=x onerror="alert(1)">\n<script>alert(2)</script>\n<!-- c -->'
  const out = html(createElement(SourceView, { text: evil, html: true }))
  assert.doesNotMatch(out, /<img|<script|onerror="alert/)
  assert.match(out, /&lt;img/)
  assert.match(out, /&lt;script/)
  // Plain files too.
  assert.doesNotMatch(html(createElement(SourceView, { text: evil })), /<img|<script/)
  // And no source of this package sets markup from a string.
  for (const file of ['FileChips.tsx', 'SandboxedFrame.tsx']) {
    const source = readFileSync(new URL(`../src/components/${file}`, import.meta.url), 'utf8')
    assert.doesNotMatch(source, /dangerouslySetInnerHTML|innerHTML|document\.write/)
  }
})

test('SourceView: line numbers, colours for HTML, and a cut that says so', () => {
  const out = html(createElement(SourceView, { text: '<p class="a">hi</p>\nsecond', html: true }))
  assert.equal(out.match(/awr-source__line/g)?.length, 2)
  assert.match(out, /<span class="awr-source__tag">&lt;p<\/span>/)
  assert.match(out, /<span class="awr-source__attr">class<\/span>/)
  assert.match(out, /<span class="awr-source__string">&quot;a&quot;<\/span>/)
  const cut = html(createElement(SourceView, { text: 'x'.repeat(50), maxChars: 10 }))
  assert.match(cut, />x{10}\n</)
  assert.match(cut, /Only the first 10 characters are shown/)
  assert.doesNotMatch(html(createElement(SourceView, { text: 'short' })), /Only the first/)
})

// ── chips ────────────────────────────────────────────────────────────────────

const report: WrittenFileView = {
  path: '/q3/report.md',
  mediaType: 'text/markdown',
  bytes: 4301,
  writes: 1,
}
const page: WrittenFileView = {
  path: '/site/index.html',
  mediaType: 'text/html',
  bytes: 3174,
  writes: 1,
  by: { id: 'H', name: 'designer' },
}

test('FileChip: name, kind, size, who wrote it; actions only with a workspace', () => {
  const vfs = new VirtualFileSystem({ memory: true })
  const bare = html(createElement(FileChip, { written: report }))
  assert.match(bare, /class="awr-filechip__name">report\.md</)
  assert.match(bare, /class="awr-filechip__meta">Markdown · 4\.2 KB</)
  assert.match(bare, /title="\/q3\/report\.md"/)
  assert.doesNotMatch(bare, /<button/)

  const full = html(createElement(FileChip, { written: page, files: vfs, onToggle: () => {} }))
  assert.match(full, /HTML · 3\.1 KB · by designer/)
  assert.match(full, /aria-label="Open index\.html"/)
  assert.match(full, /aria-expanded="false"/)
  assert.match(full, /aria-label="Download index\.html"/)
  const open = html(
    createElement(FileChip, { written: page, files: vfs, open: true, onToggle: () => {} }),
  )
  assert.match(open, /awr-filechip is-open/)
  assert.match(open, /aria-label="Close preview of index\.html"/)
  const gone = html(createElement(FileChip, { written: page, gone: true }))
  assert.match(gone, /is-gone/)
  assert.match(gone, /no longer in the workspace/)
})

test('FileChips: a header with the count, one chip per file; hidden, relabelled or replaced', () => {
  const out = html(createElement(FileChips, { written: [report, page], onShowFiles: () => {} }))
  assert.match(out, /2 files written in this turn/)
  assert.match(out, /Show in Files/)
  assert.equal(out.match(/class="awr-filechip"/g)?.length, 2)
  assert.equal(html(createElement(FileChips, { written: [] })), '')
  assert.doesNotMatch(
    html(createElement(FileChips, { written: [report], showHeader: false })),
    /written in this turn/,
  )
  assert.doesNotMatch(html(createElement(FileChips, { written: [report] })), /Show in Files/)
  const custom = html(
    createElement(FileChips, {
      written: [report],
      labels: {
        filesWritten: (n) => `файлов: ${n}`,
        fileKinds: { markdown: 'Маркдаун' },
      },
      renderFile: (f, fallback) => createElement('div', { 'data-mine': f.path }, fallback),
    }),
  )
  assert.match(custom, /файлов: 1/)
  assert.match(custom, /Маркдаун · 4\.2 KB/)
  assert.match(custom, /data-mine="\/q3\/report\.md"/)
})

test('MessageList: an answer’s files show under it and in the activity summary; showFileChips hides both', () => {
  const messages: ChatMessage[] = [
    { id: 'u', role: 'user', content: 'write', pending: false },
    {
      id: 'a',
      role: 'assistant',
      content: 'Done.',
      pending: false,
      steps: [
        {
          id: 's',
          index: 1,
          total: 1,
          step: { id: 's', description: 'Write' },
          text: '',
          reasoning: '',
          toolCalls: [],
          status: 'done',
          blocked: false,
        },
      ],
      writtenFiles: [report, page],
    },
  ]
  const out = html(createElement(MessageList, { messages }))
  assert.match(out, /1 step · 0 tool calls · 2 files/)
  assert.ok(out.indexOf('awr-msg__files') > out.indexOf('awr-msg__bubble'), 'under the answer')
  assert.equal(out.match(/class="awr-filechip"/g)?.length, 2)
  const hidden = html(createElement(MessageList, { messages, showFileChips: false }))
  assert.doesNotMatch(hidden, /awr-filechip|2 files/)
  const replaced = html(
    createElement(MessageList, {
      messages,
      renderFile: (f, m) => createElement('i', null, `${m.id}:${f.path}`),
    }),
  )
  assert.match(replaced, /<i>a:\/q3\/report\.md<\/i>/)
})
