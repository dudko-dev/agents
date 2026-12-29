// What goes to npm: the contract's data whole, the runners compiled, nothing of the repository's
// own - and the command works from the tarball's files alone. Read from the built package: run
// after `build`.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readdirSync, symlinkSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { pack, packedProblems } from '../../../.github/scripts/packed-package.mjs'

const dir = fileURLToPath(new URL('..', import.meta.url))

// The data a consumer reads by path: every file of these, as it is in the repository.
const DATA = [
  'spec',
  'conformance/scenarios',
  'conformance/client-traces',
  'conformance/reducer-traces',
  'conformance/core/scenarios',
  'storage/spec',
  'storage/scenarios',
  'storage/fixtures',
]

const filesOf = (folder: string): string[] =>
  readdirSync(join(dir, folder), { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)).split(sep).join('/'))

test('the packed package refers to nothing outside itself and holds the whole contract', () => {
  const packed = pack(dir)
  try {
    assert.deepEqual(packedProblems(packed), [])
    assert.deepEqual(Object.keys(packed.manifest.dependencies).sort(), ['ajv', 'yaml'])

    const data = DATA.flatMap(filesOf).sort()
    assert.deepEqual(
      packed.files.filter((f) => DATA.some((folder) => f.startsWith(`${folder}/`))),
      data,
    )
    // Beside the data and the build: the documents a person reads, and nothing else.
    assert.deepEqual(
      packed.files.filter((f) => !f.startsWith('dist/') && !data.includes(f)),
      ['LICENSE', 'README.md', 'package.json', 'storage/README.md'],
    )
  } finally {
    packed.remove()
  }
})

test('the command runs from the packed files', () => {
  const packed = pack(dir)
  try {
    // The dependencies, as an install would put them.
    symlinkSync(join(dir, 'node_modules'), join(packed.root, 'node_modules'), 'junction')
    const run = (...args: string[]): string =>
      execFileSync(process.execPath, [packed.manifest.bin['agent-protocol'], ...args], {
        cwd: packed.root,
        encoding: 'utf8',
      })
    assert.equal(run('--version').trim(), packed.manifest.version)
    assert.match(run('gateway', '--help'), /--gateway <url>/)
    assert.match(run('core', '--help'), /--harness <command>/)
    assert.match(run('storage'), /^(\d+)\/\1 scenarios passed$/m)
  } finally {
    packed.remove()
  }
})
