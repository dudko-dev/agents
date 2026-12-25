// scripts/sync-docs.mjs: a picture a README shows (a screenshot) is served from the site itself -
// copied into public/docs-media/ and pointed at there - whether the README names it by a relative
// path or by its absolute address on GitHub (the VS Code Marketplace needs one). Only an image file
// of this repository is copied; anything else keeps its address.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { MEDIA_PREFIX, PAGES, repoImage, transform } from '../scripts/sync-docs.mjs'

/** A picture that is in the repository (the support chat's README shows it). */
const PIC = 'examples/support-cloudflare/docs/support-desktop-dark.png'
const RAW = `https://raw.githubusercontent.com/dudko-dev/agents/main/${PIC}`
const SOURCE = 'examples/support-cloudflare/README.md'

test('a relative picture of the repository is copied and served from /docs-media/', () => {
  const pictures = new Set<string>()
  const out = transform('![A chat](docs/support-desktop-dark.png)', SOURCE, pictures)
  assert.equal(out, `![A chat](${MEDIA_PREFIX}${PIC})`)
  assert.deepEqual([...pictures], [PIC])
})

test('an absolute GitHub address of a picture here is copied too (raw and /raw/ forms)', () => {
  for (const url of [RAW, `https://github.com/dudko-dev/agents/raw/main/${PIC}`]) {
    const pictures = new Set<string>()
    const out = transform(`![A chat](${url})`, 'apps/vscode/README.md', pictures)
    assert.equal(out, `![A chat](${MEDIA_PREFIX}${PIC})`, url)
    assert.deepEqual([...pictures], [PIC])
  }
})

test('an <img> keeps its width and alt; only its src changes', () => {
  const pictures = new Set<string>()
  const out = transform(
    `<img src="${RAW}" width="400" alt="A chat">`,
    'apps/vscode/README.md',
    pictures,
  )
  assert.equal(out, `<img src="${MEDIA_PREFIX}${PIC}" width="400" alt="A chat">`)
  assert.deepEqual([...pictures], [PIC])
})

test('nothing else is copied: a missing file, outside the repository, not an image, another repository or branch', () => {
  assert.equal(repoImage('docs/missing.png', SOURCE), undefined)
  assert.equal(repoImage('../../../../etc/passwd.png', SOURCE), undefined)
  assert.equal(repoImage('README.md', SOURCE), undefined)
  assert.equal(
    repoImage('https://raw.githubusercontent.com/dudko-dev/agents/main/README.md', SOURCE),
    undefined,
  )
  assert.equal(
    repoImage(`https://raw.githubusercontent.com/someone/agents/main/${PIC}`, SOURCE),
    undefined,
  )
  assert.equal(
    repoImage(`https://raw.githubusercontent.com/dudko-dev/agents/dev/${PIC}`, SOURCE),
    undefined,
  )
  assert.equal(repoImage('https://example.com/a.png', SOURCE), undefined)
  assert.equal(repoImage('/a.png', SOURCE), undefined)
  const pictures = new Set<string>()
  // A missing relative picture keeps the old behaviour: its raw file on GitHub.
  assert.equal(
    transform('![x](docs/missing.png)', SOURCE, pictures),
    '![x](https://raw.githubusercontent.com/dudko-dev/agents/main/examples/support-cloudflare/docs/missing.png)',
  )
  assert.equal(
    transform('<img src="https://example.com/a.png">', SOURCE, pictures),
    '<img src="https://example.com/a.png">',
  )
  assert.equal(pictures.size, 0)
})

test('a picture that exists outside the repository is never copied', () => {
  const repo = fileURLToPath(new URL('../../../', import.meta.url))
  const outside = join(mkdtempSync(join(tmpdir(), 'sync-docs-')), 'secret.png')
  writeFileSync(outside, 'not a picture of the docs')
  const path = relative(join(repo, 'examples/support-cloudflare'), outside)
  assert.match(path, /^\.\.\//)
  assert.equal(repoImage(path, SOURCE), undefined)
  const pictures = new Set<string>()
  transform(`![x](${path}) <img src="${path}">`, SOURCE, pictures)
  assert.equal(pictures.size, 0)
})

test('a picture inside a code fence is text, not copied', () => {
  const pictures = new Set<string>()
  const md = '```md\n![A chat](docs/support-desktop-dark.png)\n```'
  assert.equal(transform(md, SOURCE, pictures), md)
  assert.equal(pictures.size, 0)
})

test('the extensions’ READMEs: every picture is in the repository, served by the site, with alt text', () => {
  for (const source of ['apps/vscode/README.md', 'apps/chrome/README.md']) {
    assert.ok(
      PAGES.some((p: { source: string }) => p.source === source),
      source,
    )
    const markdown = readFileSync(new URL(`../../../${source}`, import.meta.url), 'utf8')
    const pictures = new Set<string>()
    const out = transform(markdown, source, pictures)
    assert.ok(pictures.size >= 3, `${source}: its screenshots`)
    for (const path of pictures) assert.match(path, /\/docs\/screenshots\/[a-z0-9-]+\.png$/)
    // None left pointing at GitHub, none without words for who cannot see it.
    assert.doesNotMatch(out, /!\[[^\]]*\]\(https:\/\/raw\.githubusercontent/)
    assert.doesNotMatch(out, /<img\b[^>]*src="https:\/\/raw\.githubusercontent/)
    for (const [, alt] of out.matchAll(/!\[([^\]]*)\]\(/g))
      assert.ok(alt!.trim().length > 20, source)
    for (const img of out.matchAll(/<img\b[^>]*>/g))
      assert.match(img[0], /\salt="[^"]{20,}"/, source)
  }
})

test('the Marketplace README names its pictures by absolute https addresses', () => {
  const markdown = readFileSync(new URL('../../../apps/vscode/README.md', import.meta.url), 'utf8')
  const srcs = [
    ...[...markdown.matchAll(/!\[[^\]]*\]\(([^)\s]+)/g)].map((m) => m[1]!),
    ...[...markdown.matchAll(/<img\b[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1]!),
  ]
  assert.ok(srcs.length >= 3)
  for (const src of srcs)
    assert.match(
      src,
      /^https:\/\/raw\.githubusercontent\.com\/dudko-dev\/agents\/main\/apps\/vscode\/docs\/screenshots\//,
    )
})

test('a page carries no licence section, however it is spelt; what follows it stays', () => {
  for (const heading of ['## License', '## Licence', '## Licences', '## Licenses', '# License']) {
    const md = [
      '## Use',
      'text',
      heading,
      'SQLite is in the public domain.',
      '```',
      '## not a heading',
      '```',
      '### Models',
      'Apache-2.0',
      '## Next',
      'more',
    ].join('\n')
    assert.equal(transform(md, SOURCE), '## Use\ntext\n## Next\nmore', heading)
  }
  // Only the section: a heading that merely speaks of a licence stays, and so does a fence.
  for (const md of ['## Licence of a model\ntext', '```md\n## Licences\ntext\n```'])
    assert.equal(transform(md, SOURCE), md)
})

test('the pages of the Dart packages show no licence but our own', () => {
  const added = (PAGES as { source: string; route: string }[]).filter((p) =>
    /^(dart\/(store|store-sqlite|store-indexeddb|sqlite|quickjs)|flutter\/llamadart)$/.test(
      p.route,
    ),
  )
  assert.equal(added.length, 6)
  for (const { source } of added) {
    const out = transform(
      readFileSync(new URL(`../../../${source}`, import.meta.url), 'utf8'),
      source,
    )
    assert.doesNotMatch(out, /public domain|Apache|\bBSD\b|\bZlib\b|PolyForm|[(,;] ?MIT\b/, source)
  }
})
