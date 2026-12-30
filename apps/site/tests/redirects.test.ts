// public/_redirects: the pipeline editor's old address, /pipeline/, was published (the header, the
// sitemap, links elsewhere) and moved to Pipeline Studio. Every form of it answers a permanent
// redirect to /studio/. The deep links of the app and of Studio (a saved chat, a pipeline of this
// browser) are REWRITTEN to their page - exactly those shapes, one segment per placeholder - and
// nothing else on the site is redirected or rewritten: an unknown path stays a real 404.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const text = readFileSync(new URL('../public/_redirects', import.meta.url), 'utf8')
const rules = text
  .split('\n')
  .map((l) => l.trim())
  .filter((l) => l && !l.startsWith('#'))
  .map((l) => {
    const [from, to, status, ...rest] = l.split(/\s+/)
    assert.equal(rest.length, 0, l)
    return { from: from!, to: to!, status: Number(status) }
  })

/**
 * Cloudflare's matching (static assets' `_redirects`): a `*` matches the rest of the path greedily,
 * a `:name` placeholder one segment - everything but a slash. The first rule that matches wins.
 */
const reOf = (from: string) =>
  new RegExp(
    `^${from
      .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*')
      .replace(/:[A-Za-z0-9_]+/g, '[^/]+')}$`,
  )
const target = (path: string) => rules.find((r) => reOf(r.from).test(path))

test('/pipeline/ and every form of it go to /studio/, permanently', () => {
  for (const path of ['/pipeline/', '/pipeline', '/pipeline/index.html', '/pipeline/x?y']) {
    assert.deepEqual(
      (({ to, status }) => ({ to, status }))(target(path.split('?')[0]!)!),
      { to: '/studio/', status: 301 },
      path,
    )
  }
})

const CHAT = 'chat-mgx3k2a1-0a1b2c3d4e5f'
const UUID = '3f2c1b0a-9e8d-4c7b-a6f5-e4d3c2b1a098'

test("deep links answer their page (a rewrite, 200): a chat, a pipeline, its version, Studio's import", () => {
  const page = (path: string) => {
    const r = target(path)
    return r && { to: r.to, status: r.status }
  }
  assert.deepEqual(page(`/app/chat/${CHAT}`), { to: '/app/', status: 200 })
  // A new chat's id is a UUID; one saved before keeps `chat-<time>-<random>` (above).
  assert.deepEqual(page(`/app/chat/${UUID}`), { to: '/app/', status: 200 })
  assert.deepEqual(page(`/studio/pipeline/${UUID}`), { to: '/studio/', status: 200 })
  assert.deepEqual(page(`/studio/pipeline/${UUID}/v/3`), { to: '/studio/', status: 200 })
  assert.deepEqual(page(`/studio/import/${UUID}`), { to: '/studio/', status: 200 })
  // The conversation by voice has an address of its own.
  assert.deepEqual(page('/app/voice'), { to: '/app/', status: 200 })
  // The page reads the id and says in words when it names nothing here: one segment of anything
  // reaches it (it is the page that checks the shape), never two.
  assert.deepEqual(page('/app/chat/x'), { to: '/app/', status: 200 })
})

test('guard: nothing else is redirected or rewritten - an unknown path stays a 404', () => {
  for (const path of [
    '/',
    '/foo',
    '/foo/',
    '/studio/',
    '/demo/',
    '/app/',
    '/docs/',
    '/pipelines/',
    '/pipelinex',
    '/app/foo',
    '/app/voice/',
    '/app/voice/x',
    '/app/voices',
    '/app/chat/',
    '/app/chat',
    `/app/chat/${CHAT}/`,
    `/app/chat/${CHAT}/x`,
    `/app/chats/${CHAT}`,
    '/app/assets/missing.js',
    '/studio/foo',
    '/studio/pipeline/',
    `/studio/pipeline/${UUID}/`,
    `/studio/pipeline/${UUID}/v/`,
    `/studio/pipeline/${UUID}/v/1/`,
    `/studio/pipeline/${UUID}/x/1`,
    `/studio/pipeline/${UUID}/v/1/x`,
    `/studio/import/${UUID}/x`,
    '/studio/assets/missing.js',
    '/demo/chat/x',
    '/app-flutter/',
    '/app-flutter',
    '/app-flutter/x',
    '/app-flutter/chat/x',
    '/app-flutter/auth.html',
    '/app-flutter/oauth-native',
    '/app-flutter/oauth-native.html',
    '/app-flutter/assets/missing.js',
    // The Flutter app's old address: moved to /app-flutter/ with no redirect (the owner's call).
    '/demo-flutter/',
    '/demo-flutter',
    '/demo-flutter/x',
    '/demo-flutter/chat/x',
    '/demo-flutter/auth.html',
    '/demo-flutter/assets/missing.js',
  ])
    assert.equal(target(path), undefined, path)
  for (const r of rules) {
    if (r.status === 301) {
      assert.ok(r.from.startsWith('/pipeline'), r.from)
      assert.equal(r.to, '/studio/')
      continue
    }
    // A rewrite: one of the five shapes, to its page, every wildcard a single segment.
    assert.equal(r.status, 200, r.from)
    assert.doesNotMatch(r.from, /\*/, `${r.from}: a splat would rewrite every path under it`)
    assert.ok(
      [
        '/app/chat/:id',
        '/app/voice',
        '/studio/pipeline/:id',
        '/studio/pipeline/:id/v/:version',
        '/studio/import/:id',
      ].includes(r.from),
      r.from,
    )
    assert.equal(r.to, r.from.startsWith('/app/') ? '/app/' : '/studio/', r.from)
  }
  assert.equal(rules.filter((r) => r.status === 200).length, 5)
})

test('deep links are noindex (their page is canonical to /app/ or /studio/)', () => {
  const headers = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8')
  for (const rule of ['/app/chat/*', '/app/voice', '/studio/pipeline/*', '/studio/import/*']) {
    const block = new RegExp(
      `^${rule.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}\\n((?:[ \\t]+\\S.*(?:\\n|$))+)`,
      'm',
    ).exec(headers)?.[1]
    assert.match(block ?? '', /^[ \t]+X-Robots-Tag: noindex$/m, rule)
  }
})
