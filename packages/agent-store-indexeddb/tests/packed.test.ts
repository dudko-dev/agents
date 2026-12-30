// What goes to npm: nothing of the repository in it, every import declared, and one copy of the
// error class whichever entry a host imports. Read from the built package: run after `build`.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { pack, packedProblems } from '../../../.github/scripts/packed-package.mjs'
import { PACKAGE_VERSION } from '../src/version.ts'

const dir = fileURLToPath(new URL('..', import.meta.url))

test('the packed package refers to nothing outside itself', () => {
  const packed = pack(dir)
  try {
    assert.deepEqual(packedProblems(packed), [])
    // `idb` is the one dependency; the core is for `./vfs` alone and a host may do without it.
    assert.deepEqual(Object.keys(packed.manifest.dependencies), ['idb'])
    assert.deepEqual(packed.manifest.peerDependenciesMeta['@dudko.dev/agent-web'], {
      optional: true,
    })
    assert.equal(packed.manifest.version, PACKAGE_VERSION, 'src/version.ts names the version')
    assert.deepEqual(
      packed.files.filter((f) => !f.startsWith('dist/')),
      ['LICENSE', 'README.md', 'package.json'],
    )
    // Only `./vfs` reaches the core.
    const importsCore = packed.files.filter(
      (f) =>
        /\.(c?js)$/.test(f) &&
        readFileSync(`${packed.root}/${f}`, 'utf8').includes('@dudko.dev/agent-web'),
    )
    assert.deepEqual(importsCore, ['dist/vfs.cjs', 'dist/vfs.js'])
  } finally {
    packed.remove()
  }
})

test('every entry shares one StorageError, in both formats', () => {
  const dist = `${dir}/dist`
  for (const format of ['.js', '.cjs']) {
    const definitions = readdirSync(dist)
      .filter((f) => f.endsWith(format))
      .filter((f) => /\bStorageError = class\b/.test(readFileSync(`${dist}/${f}`, 'utf8')))
    assert.equal(definitions.length, 1, `${format}: ${definitions.join(', ')}`)
  }
})
