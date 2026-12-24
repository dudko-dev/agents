import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { dropVendored, LANGUAGES, languagesOf } from './codeql.mjs'

const ALL = Object.keys(LANGUAGES)
const SCRIPT = fileURLToPath(new URL('./codeql.mjs', import.meta.url))

test('a change runs the languages of its files, and no other', () => {
  const cases = [
    ['packages/agent/src/index.ts', ['javascript-typescript']],
    ['apps/site/src/pages/index.astro', ['javascript-typescript']],
    ['.github/scripts/release-plan.mjs', ['javascript-typescript']],
    ['.github/workflows/ci.yml', ['actions']],
    ['.github/actions/flutter-sdk/action.yml', ['actions']],
    ['packages/agent-rust/src/lib.rs', ['rust']],
    ['packages/agent-rust/Cargo.lock', ['rust']],
    ['packages/agent-rust/rust-toolchain.toml', ['rust']],
    ['packages/agent-dart-sqlite/src/dudko_sqlite.c', ['c-cpp']],
    ['apps/app-flutter/windows/runner/utils.h', ['c-cpp']],
    ['packages/agent-rust/tools/gen_texts.py', ['python']],
  ]
  for (const [file, expected] of cases) assert.deepEqual(languagesOf([file]), expected, file)
  assert.deepEqual(languagesOf(['a/b.py', 'c/d.rs', 'README.md']), ['rust', 'python'])
  assert.deepEqual(languagesOf(['README.md', 'packages/agent-dart/lib/agent.dart']), [])
})

test('a change to the analysis itself, or no list at all, runs every language', () => {
  for (const file of [
    '.github/workflows/codeql.yml',
    '.github/codeql/codeql-config.yml',
    '.github/codeql/extensions/rust-untrusted-inputs/inputs.model.yml',
    '.github/scripts/codeql.mjs',
    '.github/scripts/codeql.test.mjs',
  ]) {
    assert.deepEqual(languagesOf([file]), ALL, file)
  }
  assert.deepEqual(languagesOf([]), ALL)
})

test('the command prints the line the workflow reads', () => {
  const scope = (input) => execFileSync('node', [SCRIPT, 'scope'], { input, encoding: 'utf8' })
  assert.equal(scope('a.rs\nb.c\n'), 'languages=["rust","c-cpp"]\n')
  assert.equal(scope('README.md\n'), 'languages=[]\n')
  assert.equal(scope(''), `languages=${JSON.stringify(ALL)}\n`)
})

test('results in vendored code are left out, ours stay', async () => {
  const at = (uri) => ({
    ruleId: 'cpp/x',
    locations: [{ physicalLocation: { artifactLocation: { uri } } }],
  })
  const ours = at('packages/agent-dart-sqlite/src/dudko_sqlite.c')
  const dir = await mkdtemp(join(tmpdir(), 'codeql-'))
  try {
    const path = join(dir, 'cpp.sarif')
    const results = [ours, at('packages/agent-dart-sqlite/third_party/sqlite/sqlite3.c')]
    await writeFile(path, JSON.stringify({ version: '2.1.0', runs: [{ tool: {}, results }] }))
    assert.equal(await dropVendored(dir), 1)
    assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), {
      version: '2.1.0',
      runs: [{ tool: {}, results: [ours] }],
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('no SARIF to filter is a failure, not an empty upload', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codeql-'))
  try {
    await assert.rejects(dropVendored(dir), /no SARIF file/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
