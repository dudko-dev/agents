import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AppSamplingView } from '@dudko.dev/agent-web'
import { AppRequestPrompt, defaultLabels, saveAppFile, type AppRequestView } from '../dist/index.js'

// MCP Apps, the three requests that need the host to turn them on - a display mode
// (`ui/request-display-mode`), a file to save (`ui/download-file`), a completion of the agent's
// model (`sampling/createMessage`) - and the per-server switch's reducer side. A consent
// boundary: every guard has a test named "guard …" here, a mutation check, and its browser
// proof in e2e/demo-server-app.spec.ts and e2e/apps.spec.ts.

const enc = (s: string) => new TextEncoder().encode(s)

test('guard save: a blob of this page as application/octet-stream, an <a download> clicked once - no navigation', () => {
  const log: string[] = []
  const blobs: Blob[] = []
  const anchor = {
    href: '',
    download: '',
    rel: '',
    style: { display: '' },
    click: () => log.push(`click ${anchor.href} ${anchor.download}`),
    remove: () => log.push('remove'),
  }
  const timers: (() => void)[] = []
  saveAppFile(
    { name: '../trip.txt', bytes: enc('Day 1') },
    {
      document: {
        createElement: () => anchor as unknown as HTMLAnchorElement,
        body: { append: () => log.push('append') },
      },
      URL: {
        createObjectURL: (b) => (blobs.push(b), 'blob:http://page/1'),
        revokeObjectURL: (u) => log.push(`revoke ${u}`),
      },
      setTimeout: (fn) => timers.push(fn),
    },
  )
  assert.equal(blobs[0].type, 'application/octet-stream')
  assert.equal(blobs[0].size, 5)
  assert.deepEqual(log, ['append', 'click blob:http://page/1 trip.txt', 'remove'])
  assert.equal(anchor.rel, 'noopener')
  timers.forEach((fn) => fn())
  assert.equal(log.at(-1), 'revoke blob:http://page/1')
})

// ── the prompts, as markup ──────────────────────────────────────────────────

const html = (node: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(node)
const view: AppSamplingView = {
  server: 'demo',
  resourceUri: 'ui://demo/trip-board.html',
  messages: [{ role: 'user', text: 'Dinner in <b>Lisbon</b>?', images: [] }],
  systemPrompt: 'You suggest <i>one</i> place.',
  maxTokens: 200,
  requestedMaxTokens: 5000,
}

test('guard prompts: a file shows its sanitized name, type and size; sampling shows the app’s text as text', () => {
  const requests: AppRequestView[] = [
    {
      id: 'r1',
      appId: 'a1',
      server: 'demo',
      kind: 'download',
      download: {
        name: 'lisbon-itinerary.txt',
        mimeType: 'text/plain',
        size: 2048,
        source: 'embedded',
      },
    },
    { id: 'r2', appId: 'a1', server: 'demo', kind: 'sampling', sampling: view },
  ]
  const out = html(createElement(AppRequestPrompt, { requests, onAnswer: () => {} }))
  assert.ok(out.includes(defaultLabels.appDownloadLead('demo').replace(/“|”/g, (q) => q)))
  assert.match(out, /<b class="awr-approval__filename">lisbon-itinerary\.txt<\/b>/)
  assert.ok(out.includes('text/plain · 2.0 KB'))
  assert.ok(out.includes(defaultLabels.appDownloadSave))
  // The app's text is text: its markup is escaped, never rendered.
  assert.ok(out.includes('Dinner in &lt;b&gt;Lisbon&lt;/b&gt;?'))
  assert.ok(out.includes('You suggest &lt;i&gt;one&lt;/i&gt; place.'))
  assert.ok(!out.includes('<b>Lisbon</b>'))
  assert.ok(out.includes(defaultLabels.appSamplingTokens(200, 5000)))
  for (const label of [
    defaultLabels.appSamplingAllow,
    defaultLabels.appSamplingAlways,
    defaultLabels.appSamplingDeny,
  ]) {
    assert.ok(out.includes(`>${label}</button>`), label)
  }
  assert.ok(out.includes(defaultLabels.appSamplingLead('demo').replace('’', '’')))
})
