// Every published package is introduced everywhere a reader may arrive: in the family table of
// every README (npm, GitHub and the site's docs pages show it), in its README's header line (a
// link to its own docs page), and on the site (a docs page, the docs overview, the landing page).
// A new package fails here until it is added to all of them.
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { PAGES } from '../../apps/site/scripts/sync-docs.mjs'

const SITE = 'https://agent.dudko.dev'
const root = new URL('../../', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')

const published = readdirSync(new URL('packages/', root), { withFileTypes: true })
  // A package of another language (packages/agent-dart: pubspec.yaml) has no package.json and is
  // not an npm package.
  .filter((e) => e.isDirectory() && existsSync(new URL(`packages/${e.name}/package.json`, root)))
  .map((e) => ({ dir: e.name, pkg: JSON.parse(read(`packages/${e.name}/package.json`)) }))
  .filter(({ pkg }) => !pkg.private)
  .map(({ dir, pkg }) => {
    const page = PAGES.find((p) => p.source === `packages/${dir}/README.md`)
    return { dir, name: pkg.name, route: page && `/docs/${page.route.replace(/\/?index$/, '')}/` }
  })

const familyOf = (readme) => {
  const m = readme.match(/<!-- family -->\n([\s\S]*?)<!-- \/family -->/)
  return m?.[1]
}

test('every published package has a page on the site', () => {
  assert.ok(published.length >= 8, `${published.length} published packages`)
  for (const p of published) assert.ok(p.route, `${p.name}: no page in sync-docs.mjs PAGES`)
})

test("every README's header links to its own docs page", () => {
  for (const p of published) {
    const header = read(`packages/${p.dir}/README.md`).split('\n').slice(0, 15).join('\n')
    assert.ok(header.includes(`(${SITE}${p.route})`), `${p.name}: no link to ${SITE}${p.route}`)
  }
})

test('every README carries the same family table, listing every published package', () => {
  const blocks = published.map((p) => {
    const block = familyOf(read(`packages/${p.dir}/README.md`))
    assert.ok(block, `${p.name}: no <!-- family --> block`)
    const own = new RegExp(
      `\\*\\*\\[\`${p.name.replace(/[.@/]/g, '\\$&')}\`\\]\\([^)]*\\)\\*\\* \\(this package\\)`,
    )
    assert.match(block, own, `${p.name}: its own row is not marked (this package)`)
    return block.replace(/\*\*(\[[^\]]*\]\([^)]*\))\*\* \(this package\)/, '$1')
  })
  for (let i = 1; i < blocks.length; i++) {
    assert.equal(blocks[i], blocks[0], `${published[i].name}: the family table differs`)
  }
  for (const p of published) {
    assert.ok(
      blocks[0].includes(`[\`${p.name}\`](${SITE}${p.route})`),
      `${p.name} is missing from the family table`,
    )
  }
})

test('the site presents every published package: the docs overview and the landing page', () => {
  const overview = read('apps/site/src/content/docs/docs/index.md')
  const site = read('apps/site/src/data/site.ts')
  for (const p of published) {
    assert.ok(overview.includes(`(${p.route})`), `${p.name}: not in the docs overview`)
    assert.ok(
      site.includes(`packages/${p.dir}/package.json'`),
      `${p.name}: not in the landing page's PACKAGES (site.ts)`,
    )
  }
})

test('the root README lists every published package', () => {
  const root = read('README.md')
  for (const p of published) {
    assert.ok(root.includes(`(packages/${p.dir})`), `${p.name}: not in the root README's table`)
    assert.ok(
      root.includes(`(${SITE}${p.route})`),
      `${p.name}: the root README does not link its docs page`,
    )
  }
})
