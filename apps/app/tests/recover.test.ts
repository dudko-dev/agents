// public/recover.js is a classic script that imports nothing: what it shares with the app is held
// here. What it does is e2e/recover.spec.ts's.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { storageKey } from '../src/storage.ts'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('public/recover.js', () => {
  test("keeps its count under the app's prefix", () => {
    assert.ok(read('../public/recover.js').includes(`'${storageKey('load-tries')}'`))
  })

  test('is in the page without holding up its first paint, and in the offline shell', () => {
    assert.match(read('../index.html'), /<script src="\/recover\.js" async><\/script>/)
    assert.match(read('../vite.config.ts'), /`\$\{base\}recover\.js`/)
  })

  test('and the entry says that it started', () => {
    assert.match(read('../src/main.tsx'), /documentElement\.dataset\.appStarted = ''/)
  })
})
