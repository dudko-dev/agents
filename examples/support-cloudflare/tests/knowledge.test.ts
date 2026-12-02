// The knowledge file: generated from the repo's docs, bounded, written before the tests (the nx
// target `knowledge`, which `test` depends on) and only when it changed.
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
// @ts-expect-error - a script (.mjs) without types
import * as k from '../scripts/knowledge.mjs'

test('src/knowledge.generated.json (written by the `knowledge` target) is what the sources give', () => {
  assert.equal(readFileSync(k.OUT, 'utf8'), k.serialize(k.build()))
})

test('writeKnowledge writes when the content differs, leaves the file alone when not, no temp left', () => {
  const dir = mkdtempSync(join(tmpdir(), 'knowledge-'))
  try {
    const out = join(dir, 'knowledge.generated.json')
    const first = k.writeKnowledge(out)
    assert.equal(first.written, true)
    assert.equal(readFileSync(out, 'utf8'), first.text)
    const mtime = statSync(out).mtimeMs
    const again = k.writeKnowledge(out)
    assert.equal(again.written, false)
    assert.equal(statSync(out).mtimeMs, mtime)
    assert.deepEqual(readdirSync(dir), ['knowledge.generated.json'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('bounded: every section, every document and the whole within their caps', () => {
  const built = k.build()
  assert.ok(built.total <= k.TOTAL_MAX)
  for (const f of built.files as { path: string; content: string }[]) {
    if (!f.path.endsWith('INDEX.md')) assert.ok(f.content.length <= k.SECTION_MAX + 1, f.path)
    assert.match(f.path, /^[a-z0-9-]+\/[a-z0-9-]+\.md$|^[a-z0-9-]+\/INDEX\.md$/)
  }
  // Every source is in it.
  assert.equal(built.docs.length, k.SOURCES.length)
})

test('a long section is cut at a paragraph, its code fence closed, the rest linked', () => {
  const text = `para one\n\n\`\`\`ts\n${'code line\n'.repeat(50)}\`\`\`\n\nlast`
  const out = k.clip(text, 200, '[more: url]')
  assert.ok(out.length <= 200)
  assert.equal((out.match(/```/g) ?? []).length % 2, 0)
  assert.match(out, /\[more: url\]$/)
  // Headings inside a code fence are not sections.
  const s = k.sectionsOf('intro\n\n```md\n## not a heading\n```\n\n## Real\n\nbody')
  assert.deepEqual(
    s.map((x: { title: string }) => x.title),
    ['Overview', 'Real'],
  )
})

test("guard: the sponsorship links are the site's, and FUNDING.yml may not name one the site does not", () => {
  const read = (p: string) => readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8')
  const s = k.sponsorshipOf(read)
  assert.deepEqual(s.links.map((l: { href: string }) => l.href).sort(), [
    'https://dudko.dev/donate',
    'https://patreon.com/dudko_dev',
    'https://paypal.me/dudkodev',
    'https://www.buymeacoffee.com/dudko.dev',
  ])
  const extra = (p: string) =>
    p === '.github/FUNDING.yml' ? `${read(p)}\ncustom: ["https://scam.example/give"]\n` : read(p)
  assert.throws(() => k.sponsorshipOf(extra), /scam\.example/)
})

test("the site's pages: from apps/site's own sources, each path once and of a page's shape", () => {
  const read = (p: string) => readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8')
  const site = k.siteOf(read)
  const paths = site.pages.map((p: { path: string }) => p.path)
  assert.equal(new Set(paths).size, paths.length)
  for (const p of ['/', '/app/', '/demo/', '/studio/', '/docs/', '/terms/', '/support/']) {
    assert.ok(paths.includes(p), p)
  }
  // A page file whose name is not a path, or a page twice, fails the build.
  const list = (dir: string) =>
    dir === 'apps/site/src/pages' ? ['index.astro', 'Bad Name.astro'] : []
  const withBad = (p: string) =>
    p === 'apps/site/src/pages/Bad Name.astro' ? '<Base title="x" description="y">' : read(p)
  assert.throws(() => k.siteOf(withBad, list), /not a page path/)
  const twice = (dir: string) =>
    dir === 'apps/site/src/pages' ? ['index.astro', 'demo.astro'] : []
  const withDemo = (p: string) =>
    p === 'apps/site/src/pages/demo.astro' ? '<Base title="x" description="y">' : read(p)
  assert.throws(() => k.siteOf(withDemo, twice), /\/demo\/ twice/)
})
