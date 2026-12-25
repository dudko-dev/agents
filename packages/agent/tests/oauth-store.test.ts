import assert from 'node:assert/strict'
import { lstat, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { FileOAuthStore } from '../src/index.ts'

const tempDir = () => mkdtemp(path.join(os.tmpdir(), 'oauth-store-'))

test('FileOAuthStore: writes through separate stores of one file lose nothing', async () => {
  const dir = await tempDir()
  try {
    const file = path.join(dir, 'tokens.json')
    const keys = Array.from({ length: 50 }, (_, i) => `server-${i}`)
    // A provider makes its own store: one per write here, some on another spelling of the path.
    await Promise.all(
      keys.map((key, i) =>
        new FileOAuthStore(i % 2 ? file : path.join(dir, '.', 'tokens.json')).set(key, key),
      ),
    )
    const store = new FileOAuthStore(file)
    for (const key of keys) assert.equal(await store.get(key), key)
    assert.deepEqual(await readdir(dir), ['tokens.json'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('FileOAuthStore: a file that cannot be read is not replaced', async () => {
  const dir = await tempDir()
  try {
    // A link to itself: reading fails with ELOOP, while a rename over it would succeed.
    const file = path.join(dir, 'tokens.json')
    await symlink('tokens.json', file)
    const store = new FileOAuthStore(file)
    await assert.rejects(store.get('a'), /ELOOP/)
    await assert.rejects(store.set('a', '1'), /ELOOP/)
    await assert.rejects(store.delete('a'), /ELOOP/)
    assert.ok((await lstat(file)).isSymbolicLink(), 'left as it was')
    // The queue goes on after a failed operation.
    await rm(file)
    await store.set('a', '1')
    assert.equal(await store.get('a'), '1')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('FileOAuthStore: a file that is not JSON is not replaced', async () => {
  const dir = await tempDir()
  try {
    const file = path.join(dir, 'tokens.json')
    const store = new FileOAuthStore(file)
    const refused = (err: Error) =>
      /is not JSON/.test(err.message) && !err.message.includes('must-not-show')
    // Damaged, or edited by hand: the tokens in it may still be read by a person.
    for (const damaged of ['{"a":"must-not-show",}', 'must-not-show']) {
      await writeFile(file, damaged)
      await assert.rejects(store.get('a'), refused)
      await assert.rejects(store.set('a', '1'), refused)
      await assert.rejects(store.delete('a'), refused)
      assert.equal(await readFile(file, 'utf8'), damaged)
    }
    // A blank file holds nothing to lose.
    await writeFile(file, ' \n')
    await store.set('a', '1')
    assert.equal(await store.get('a'), '1')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
