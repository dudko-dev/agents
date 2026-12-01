// public/_redirects: the pipeline editor's old address, /pipeline/, was published (the header, the
// sitemap, links elsewhere) and moved to Pipeline Studio. Every form of it answers a permanent
// redirect to /studio/ - and nothing else on the site is redirected.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const rules = readFileSync(new URL('../public/_redirects', import.meta.url), 'utf8')
  .split('\n')
  .map((l) => l.trim())
  .filter((l) => l && !l.startsWith('#'))
  .map((l) => {
    const [from, to, status, ...rest] = l.split(/\s+/)
    assert.equal(rest.length, 0, l)
    return { from: from!, to: to!, status: Number(status) }
  })

/** Cloudflare's matching, for the shapes used here: an exact path, or a prefix ending in `*`. */
const target = (path: string) =>
  rules.find((r) => (r.from.endsWith('*') ? path.startsWith(r.from.slice(0, -1)) : r.from === path))

test('/pipeline/ and every form of it go to /studio/, permanently', () => {
  for (const path of ['/pipeline/', '/pipeline', '/pipeline/index.html', '/pipeline/x?y']) {
    assert.deepEqual(
      (({ to, status }) => ({ to, status }))(target(path.split('?')[0]!)!),
      { to: '/studio/', status: 301 },
      path,
    )
  }
})

test('nothing else is redirected', () => {
  for (const path of ['/', '/studio/', '/demo/', '/app/', '/docs/', '/pipelines/', '/pipelinex'])
    assert.equal(target(path), undefined, path)
  for (const r of rules) {
    assert.ok(r.from.startsWith('/pipeline'), r.from)
    assert.equal(r.to, '/studio/')
    assert.equal(r.status, 301)
  }
})
