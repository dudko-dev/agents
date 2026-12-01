// The Content-Security-Policy the site serves /studio/* with (apps/site/public/_headers; the preview
// server sends the same one). It widens exactly one thing for the in-browser mode: WebLLM compiles
// a model's WebAssembly ('wasm-unsafe-eval'). Everything else stays shut: no eval of JavaScript, no
// inline or foreign script, no worker, no form, no plugin, nothing may frame it - and ONE origin
// it may frame: the live site preview on the sandbox Worker (src/site-preview.ts).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { SITE_PREVIEW_ORIGIN } from '../src/site-preview.ts'

const policy = (): Map<string, string[]> => {
  const headers = readFileSync(new URL('../../site/public/_headers', import.meta.url), 'utf8')
  const m = /^\/studio\/\*\n\s+Content-Security-Policy: (.+)$/m.exec(headers)
  assert.ok(m, 'no Content-Security-Policy for /studio/*')
  return new Map(
    m[1]!
      .split(';')
      .map((d) => d.trim().split(/\s+/))
      .filter((d) => d[0])
      .map(([name, ...values]) => [name!, values]),
  )
}

test('guard: script-src is this origin and WebAssembly compilation, nothing more', () => {
  assert.deepEqual(policy().get('script-src'), ["'self'", "'wasm-unsafe-eval'"])
})

test('guard: everything else stays shut', () => {
  const p = policy()
  assert.deepEqual(p.get('default-src'), ["'none'"])
  for (const name of ['worker-src', 'child-src']) assert.equal(p.get(name), undefined)
  // The live site preview's origin - another site, holding nothing of this page's - and no other.
  assert.deepEqual(p.get('frame-src'), [SITE_PREVIEW_ORIGIN])
  assert.equal(SITE_PREVIEW_ORIGIN, 'https://agent-demo-apps.dudko.workers.dev')
  assert.deepEqual(p.get('frame-ancestors'), ["'none'"])
  assert.deepEqual(p.get('form-action'), ["'none'"])
  assert.deepEqual(p.get('object-src'), ["'none'"])
  assert.deepEqual(p.get('base-uri'), ["'none'"])
  // The providers, the person's MCP servers, an executor and the model hosts: https, or this machine.
  assert.deepEqual(p.get('connect-src'), [
    "'self'",
    'https:',
    'http://localhost:*',
    'http://127.0.0.1:*',
  ])
  for (const values of p.values()) {
    assert.ok(!values.includes("'unsafe-eval'"))
    assert.ok(!values.includes('*'))
  }
  assert.ok(!p.get('script-src')!.includes("'unsafe-inline'"))
})
