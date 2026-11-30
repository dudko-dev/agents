import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { ENTRIES, exportsOf, type EntryExports } from './helpers/export-list.ts'

// No breaking change for hosts of this package: the UI logic moved to `@dudko.dev/agent-web-ui`,
// and every name each entry exported before the move is still exported here - the same runtime
// names with the same kind of value, in the ESM and the CJS build, and every declared name (types
// included). `tests/fixtures/exports.json` was recorded from the built package of `main` BEFORE
// the move (`tests/helpers/export-list.ts`); it is not regenerated to make this test pass. A new
// export may be added (and then recorded, deliberately); none may disappear or change kind.

const before = JSON.parse(
  readFileSync(new URL('./fixtures/exports.json', import.meta.url), 'utf8'),
) as Record<string, EntryExports>

test('the recorded list covers every entry of package.json', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    exports: Record<string, unknown>
  }
  const jsEntries = Object.keys(pkg.exports)
    .filter((key) => !key.endsWith('.css') && key !== './package.json')
    .map((key) => (key === '.' ? 'index' : key.slice(2)))
    .sort()
  assert.deepEqual(jsEntries, [...ENTRIES].sort())
  assert.deepEqual(Object.keys(before).sort(), [...ENTRIES].sort())
})

for (const entry of ENTRIES) {
  test(`entry ${entry}: every name exported before is exported, of the same kind`, async () => {
    const now = await exportsOf(entry)
    const was = before[entry]
    assert.ok(Object.keys(was.esm).length > 0, `${entry} had exports`)
    for (const build of ['esm', 'cjs'] as const) {
      for (const [name, kind] of Object.entries(was[build])) {
        assert.equal(
          now[build][name],
          kind,
          `${entry} (${build}) still exports ${name} as a ${kind}`,
        )
      }
    }
    const declared = new Set(now.types)
    const missing = was.types.filter((name) => !declared.has(name))
    assert.deepEqual(missing, [], `${entry}: declared names that are gone`)
  })
}

test('the stylesheets are still at their paths, the same files as the ui package ships', () => {
  for (const file of ['styles.css', 'pipeline.css']) {
    const here = readFileSync(new URL(`../dist/${file}`, import.meta.url), 'utf8')
    const ui = readFileSync(
      new URL(`../node_modules/@dudko.dev/agent-web-ui/dist/${file}`, import.meta.url),
      'utf8',
    )
    assert.ok(here.length > 1000, `${file} is not empty`)
    assert.equal(here, ui, `${file} is the ui package's, verbatim`)
  }
})
