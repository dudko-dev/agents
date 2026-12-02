import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
// @ts-expect-error - a plain .mjs script, no types
import { STORE_FORBIDDEN, storeLeftovers } from '../scripts/store-check.mjs'
import { STORE_EDITION } from '../src/edition.ts'
import { PAGE_TOOLS } from '../src/page-tools.ts'

test('the build the tests see is the full one: page_run_js is there', () => {
  assert.equal(STORE_EDITION, false)
  assert.ok(PAGE_TOOLS.includes('page_run_js' as never))
})

test('guard: a store build that still names page_run_js is refused, file by file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'store-'))
  try {
    mkdirSync(join(dir, 'app', 'assets'), { recursive: true })
    writeFileSync(join(dir, 'background.js'), 'const ok = 1')
    writeFileSync(join(dir, 'app', 'assets', 'index.js'), 'const ok = 2')
    writeFileSync(join(dir, 'app', 'assets', 'icon.png'), 'page_run_js') // not text: not read
    assert.deepEqual(storeLeftovers(dir), [])
    for (const word of STORE_FORBIDDEN as string[]) {
      writeFileSync(join(dir, 'app', 'assets', 'chunk.js'), `x=${JSON.stringify(word)}`)
      assert.deepEqual(storeLeftovers(dir), [[join('app', 'assets', 'chunk.js'), word]], word)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
