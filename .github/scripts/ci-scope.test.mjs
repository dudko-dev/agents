import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { NOT_WEB, scopeOf } from './ci-scope.mjs'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const all = { code: true, others: true, web: true }

test('what a change needs', () => {
  assert.deepEqual(scopeOf(['packages/agent-rust/src/lib.rs']), {
    code: true,
    others: false,
    web: false,
  })
  for (const file of ['packages/agent/src/agent.ts', 'apps/app-flutter/lib/main.dart'])
    assert.deepEqual(scopeOf([file]), { code: true, others: true, web: false }, file)
  assert.deepEqual(scopeOf(['README.md', 'packages/agent-web/README.md']), {
    code: false,
    others: false,
    web: false,
  })
})

test('guard: one file from anywhere else runs everything', () => {
  for (const file of [
    'packages/agent-web/src/index.ts',
    'packages/agent-protocol/storage/scenarios/a.json',
    'packages/agent-store-indexeddb/src/index.ts',
    'packages/something-new/index.ts',
    'pnpm-lock.yaml',
    '.github/workflows/ci.yml',
    '.github/scripts/ci-scope.mjs',
  ])
    assert.deepEqual(scopeOf(['packages/agent-rust/src/lib.rs', file]), all, file)
  assert.deepEqual(scopeOf([]), all)
})

test('guard: no web package or app depends on a folder that skips the browser suites', () => {
  const manifests = ['packages', 'apps'].flatMap((group) =>
    readdirSync(join(ROOT, group))
      .map((name) => `${group}/${name}/`)
      .filter((dir) => existsSync(join(ROOT, dir, 'package.json')))
      .map((dir) => [dir, JSON.parse(readFileSync(join(ROOT, dir, 'package.json'), 'utf8'))]),
  )
  const skipped = new Set(
    manifests.filter(([dir]) => NOT_WEB.includes(dir)).map(([, { name }]) => name),
  )
  assert.ok(skipped.has('@dudko.dev/agent'))
  // The VS Code extension and the protocol's tests use the Node core: their jobs are not `web`.
  const mayUse = new Set(['apps/vscode/', 'packages/agent-protocol/', ...NOT_WEB])
  for (const [dir, manifest] of manifests) {
    if (mayUse.has(dir)) continue
    const deps = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies })
    assert.deepEqual(
      deps.filter((name) => skipped.has(name)),
      [],
      dir,
    )
  }
})

test('guard: every folder of the list is there', () => {
  for (const dir of NOT_WEB) assert.ok(existsSync(join(ROOT, dir)), dir)
})
