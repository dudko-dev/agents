// The preview of a workspace page: its stylesheets inlined from the workspace, its own policy first,
// and a frame that runs none of it (the sandbox has no allow-scripts and no allow-same-origin).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  PREVIEW_POLICY,
  PREVIEW_SANDBOX,
  previewDocument,
  resolveWorkspacePath,
} from '../src/preview.ts'

const files: Record<string, string> = {
  '/site/styles.css': 'h1 { color: teal }',
  '/shared/base.css': 'body { margin: 0 }',
}
const read = async (p: string) => files[p]

test('guard: the frame runs nothing - an empty sandbox (no scripts, an opaque origin)', () => {
  assert.equal(PREVIEW_SANDBOX, '')
  for (const flag of [
    'allow-scripts',
    'allow-same-origin',
    'allow-forms',
    'allow-popups',
    'allow-top-navigation',
  ])
    assert.ok(!PREVIEW_SANDBOX.includes(flag), flag)
})

test("guard: the document's own policy forbids scripts and connections", () => {
  const p = new Map(
    PREVIEW_POLICY.split(';').map((d) => {
      const [name, ...values] = d.trim().split(/\s+/)
      return [name!, values]
    }),
  )
  assert.deepEqual(p.get('default-src'), ["'none'"])
  assert.equal(p.get('script-src'), undefined)
  assert.equal(p.get('connect-src'), undefined)
  for (const values of p.values()) {
    assert.ok(!values.some((v) => /unsafe-eval|^https?:|^\*$/.test(v)), values.join(' '))
  }
})

test('stylesheets of the workspace are inlined; the policy comes first in the head', async () => {
  const html =
    '<!doctype html><html><head><title>x</title><link rel="stylesheet" href="styles.css">' +
    '<link rel=\'stylesheet\' href=\'../shared/base.css\'><link rel="icon" href="i.png"></head>' +
    '<body><h1>Hi</h1><script>alert(1)</script></body></html>'
  const doc = await previewDocument('/site/index.html', html, read)
  assert.match(
    doc,
    /<head><meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;|<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'/,
  )
  assert.ok(doc.indexOf('Content-Security-Policy') < doc.indexOf('<title>'))
  assert.ok(doc.includes('<style>h1 { color: teal }</style>'))
  assert.ok(doc.includes('<style>body { margin: 0 }</style>'))
  assert.ok(!doc.includes('rel="stylesheet"'))
  // Not a stylesheet: left alone.
  assert.ok(doc.includes('rel="icon"'))
})

test('a stylesheet that is missing, or on another site, is dropped - nothing is fetched', async () => {
  const html =
    '<head><link rel="stylesheet" href="nope.css"><link rel="stylesheet" href="https://cdn.example/x.css"></head>'
  const doc = await previewDocument('/site/index.html', html, read)
  assert.ok(!doc.includes('<link'))
  assert.ok(!doc.includes('cdn.example'))
})

test('CSS cannot close its <style> early', async () => {
  const doc = await previewDocument(
    '/a.html',
    '<link rel="stylesheet" href="/x.css">',
    async () => 'a{}</style><script>alert(1)</script>',
  )
  assert.ok(!/<\/style><script>/.test(doc))
})

test('workspace paths resolve inside the workspace', () => {
  assert.equal(resolveWorkspacePath('/site/index.html', 'styles.css'), '/site/styles.css')
  assert.equal(resolveWorkspacePath('/site/index.html', './a/b.css?v=1'), '/site/a/b.css')
  assert.equal(resolveWorkspacePath('/site/index.html', '/root.css'), '/root.css')
  assert.equal(resolveWorkspacePath('/site/index.html', '../../../x.css'), '/x.css')
  assert.equal(resolveWorkspacePath('/site/index.html', 'https://x.example/a.css'), undefined)
  assert.equal(resolveWorkspacePath('/site/index.html', '//x.example/a.css'), undefined)
  assert.equal(resolveWorkspacePath('/site/index.html', 'data:text/css,a{}'), undefined)
})

test('workspace images become data: URIs - in <img>, in a stylesheet and in a <style>; others are dropped', async () => {
  const uris: Record<string, string> = {
    '/site/img/hero.png': 'data:image/png;base64,AAAA',
    '/site/img/bg.svg': 'data:image/svg+xml;base64,BBBB',
  }
  const dataUrl = async (p: string) => uris[p]
  const css = {
    '/site/css/a.css':
      '.x { background: url("../img/bg.svg") } .y { background: url(https://cdn.example/z.png) }',
  }
  const doc = await previewDocument(
    '/site/index.html',
    '<head><link rel="stylesheet" href="css/a.css"><style>.h{background:url(img/hero.png)}</style></head>' +
      '<img alt="Hero" src="img/hero.png"><img alt="x" src=\'https://cdn.example/a.png\'><img alt="gone" src="img/none.png">',
    async (p) => css[p as keyof typeof css],
    dataUrl,
  )
  assert.ok(doc.includes('src="data:image/png;base64,AAAA"'))
  assert.ok(doc.includes('url("data:image/svg+xml;base64,BBBB")'))
  assert.ok(doc.includes('.h{background:url("data:image/png;base64,AAAA")}'))
  assert.ok(!doc.includes('cdn.example'))
  assert.equal((doc.match(/src=""/g) ?? []).length, 2)
})
