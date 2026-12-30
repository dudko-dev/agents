import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { packedProblems, privatePackages, specifiersOf } from './packed-package.mjs'

/** A packed package made by hand: `files` are its contents. */
const packed = (manifest, files) => {
  const root = mkdtempSync(join(tmpdir(), 'packed-test-'))
  const all = { 'package.json': JSON.stringify(manifest), ...files }
  for (const [file, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), text)
  }
  return {
    root,
    files: Object.keys(all).sort(),
    manifest: JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')),
    remove: () => rmSync(root, { recursive: true, force: true }),
  }
}

const HIDDEN = ['@dudko.dev/test-servers', 'swarm-shared', 'app']

const problemsOf = (manifest, files) => {
  const p = packed(manifest, { 'README.md': '# x', LICENSE: 'MIT', ...files })
  try {
    return packedProblems(p, HIDDEN)
  } finally {
    p.remove()
  }
}

test('the workspace has private packages to look for', () => {
  const names = privatePackages()
  for (const name of ['@dudko.dev/test-servers', 'swarm-shared', 'app'])
    assert.ok(names.includes(name), name)
  assert.ok(!names.includes('@dudko.dev/agent-web'))
})

test('the specifiers of built files', () => {
  const code = [
    'import a from "one"',
    "export * from './two.js'",
    'import {',
    '  b,',
    "} from 'three'",
    "import 'four'",
    "const c = await import('five')",
    "const d = require('six')",
    '/// <reference types="seven" />',
    'const sentence = "a chat from \'eight\' is not an import"',
  ].join('\n')
  assert.deepEqual(specifiersOf(code), ['one', './two.js', 'three', 'four', 'five', 'six', 'seven'])
})

test('a package that keeps to itself passes', () => {
  assert.deepEqual(
    problemsOf(
      {
        dependencies: { idb: '1' },
        peerDependencies: { '@x/y': '1' },
        exports: { '.': './dist/a.js' },
      },
      {
        'dist/a.js': "import 'idb'\nimport 'node:fs'\nimport '@x/y/z'\nimport './b.js'",
        'dist/b.js': '',
        'dist/b.d.ts': "export * from './a.js'",
      },
    ),
    [],
  )
})

test('each way out of the package is a problem', () => {
  const has = (manifest, files, what) => {
    const problems = problemsOf(manifest, files)
    assert.ok(
      problems.some((p) => p.includes(what)),
      `${what}: ${problems.join('; ') || 'nothing'}`,
    )
  }
  has({ private: true }, {}, 'says "private"')
  has({ dependencies: { x: 'workspace:*' } }, {}, 'still says "workspace:"')
  has({ devDependencies: { '@dudko.dev/test-servers': '0.0.0' } }, {}, 'devDependencies names')
  has({ dependencies: { app: '1' } }, {}, 'dependencies names the private package app')
  has({}, { 'dist/a.js': "import 'swarm-shared/protocol'" }, 'names the private package')
  has({}, { 'fixtures/a.json': '{"x":"@dudko.dev/test-servers"}' }, 'names the private package')
  has({}, { 'dist/a.js': "import 'yaml'" }, 'does not declare')
  has({ devDependencies: { yaml: '2' } }, { 'dist/a.js': "import 'yaml'" }, 'does not declare')
  has({}, { 'dist/a.js': "import '../../src/x.js'" }, 'outside the package')
  has({}, { 'dist/a.js': "import './gone.js'" }, 'which is not there')
  has({}, { 'docs/a.md': '[x](../../CLAUDE.md)' }, 'links outside the package')
  has({}, { 'docs/a.md': '[x](../src/a.ts#L1)' }, 'which is not in the package')
  has({}, { 'README.md': '# x\n[x](reference/memory.ts)' }, 'which is not in the package')
  has({ exports: { '.': './dist/none.js' } }, {}, 'which is not in the package')
  has({ bin: { x: './dist/none.js' } }, {}, 'which is not in the package')
  has({}, { 'dist/a.js.map': '{}' }, 'a source map')
})

test('a link to what is in the package, to the web or within the page passes', () => {
  const readme =
    '# x\n[a](docs/a.md) [b](./docs) [c](#x) [d](https://example.com/e) [e](mailto:a@b.c)'
  assert.deepEqual(problemsOf({}, { 'README.md': readme, 'docs/a.md': '[up](../README.md#x)' }), [])
})

test('a package without its README or licence is a problem', () => {
  const p = packed({}, {})
  assert.deepEqual(packedProblems(p, HIDDEN), [
    'README.md is not in the package',
    'LICENSE is not in the package',
  ])
  p.remove()
})
