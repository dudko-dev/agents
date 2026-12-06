// node --test .github/scripts/autoupdate.test.mjs
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { test } from 'node:test'
import { compatAliases } from './autoupdate.mjs'

const root = new URL('../../', import.meta.url)

test('compatAliases names every npm: alias, in any dependency field, and nothing else', () => {
  assert.deepEqual(
    compatAliases({
      dependencies: { a: '^1.0.0', 'old-a': 'npm:a@^1.0.0' },
      devDependencies: { 'angular-core-17': 'npm:@angular/core@^17.3.12', b: 'workspace:*' },
      optionalDependencies: { svelte4: 'npm:svelte@^4.2.20' },
    }),
    ['angular-core-17', 'old-a', 'svelte4'],
  )
  assert.deepEqual(compatAliases({}), [])
})

// The aliases that exist to test an old major: each must still point at that major, or the check
// that uses it tests the newest one instead (#275 moved `angular-core-17` to Angular 22).
test('the workspace’s compat aliases stay on their old major', () => {
  const want = { 'angular-core-17': 17, svelte4: 4 }
  const seen = {}
  for (const group of ['packages', 'apps']) {
    for (const dir of readdirSync(new URL(`${group}/`, root))) {
      const file = new URL(`${group}/${dir}/package.json`, root)
      if (!existsSync(file)) continue
      const manifest = JSON.parse(readFileSync(file, 'utf8'))
      for (const name of compatAliases(manifest)) {
        const spec = manifest.devDependencies?.[name] ?? manifest.dependencies?.[name]
        const major = Number(/@[\^~]?(\d+)\.[^@]*$/.exec(spec)?.[1])
        assert.ok(name in want, `${group}/${dir}: a new alias ${name} - add its major here`)
        assert.equal(major, want[name], `${group}/${dir}: ${name} is ${spec}`)
        seen[name] = true
      }
    }
  }
  assert.deepEqual(Object.keys(seen).sort(), Object.keys(want).sort())
})
