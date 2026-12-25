// The workspace and its snapshots (src/snapshots.ts) on fake-indexeddb and an in-memory workspace:
// an unchanged file is not read or stored again, and a restore that fails deletes nothing.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { MemoryVfsStore, VirtualFileSystem } from '@dudko.dev/agent-web'
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { LocalStudioStore } from '../src/local-store.ts'
import { restoreWorkspace, takeSnapshot, writeHold } from '../src/snapshots.ts'

const setup = async () => {
  const store = new LocalStudioStore({ indexedDB: new IDBFactory() })
  const vfs = new VirtualFileSystem({ memory: true })
  await vfs.write('/a.txt', 'one')
  await vfs.write('/b.txt', 'two')
  return { store, vfs }
}
const contents = async (vfs: VirtualFileSystem) =>
  Promise.all((await vfs.list('/')).map(async (f) => [f.path, (await vfs.read(f.path))!.content]))

test('a file not written since the last snapshot is taken over: not read, not stored again', async (t) => {
  const { store, vfs } = await setup()
  await sleep(150)
  const [first] = await takeSnapshot(vfs, store, 'r1', {})
  await vfs.write('/b.txt', 'new')
  const read: string[] = []
  const original = vfs.read.bind(vfs)
  vfs.read = async (path) => (read.push(path), original(path))
  const put = t.mock.method(IDBObjectStore.prototype, 'put')
  const all = await takeSnapshot(vfs, store, 'r1', { nodeId: 'n', visit: 1 })
  assert.deepEqual(read, ['/b.txt'])
  // The one new content and the snapshot's record.
  assert.equal(put.mock.callCount(), 2)
  assert.equal(all.length, 2)
  assert.deepEqual(all[1]!.files[0], first!.files[0])
  assert.equal((await store.blob(all[1]!.files[1]!.hash))!.content, 'new')
  // A new run's first snapshot reads everything, and stores nothing it has already.
  put.mock.resetCalls()
  await takeSnapshot(vfs, store, 'r2', {})
  assert.equal(put.mock.callCount(), 1)
})

test('restore: the workspace as the snapshot has it', async () => {
  const { store, vfs } = await setup()
  const [snapshot] = await takeSnapshot(vfs, store, 'r1', {})
  await vfs.write('/a.txt', 'changed')
  await vfs.delete('/b.txt')
  await vfs.write('/c.txt', 'later')
  await restoreWorkspace(vfs, store, snapshot!)
  assert.deepEqual(await contents(vfs), [
    ['/a.txt', 'one'],
    ['/b.txt', 'two'],
  ])
})

test('restore: a write that fails, or a content that is gone, deletes nothing', async () => {
  const { store, vfs } = await setup()
  const [snapshot] = await takeSnapshot(vfs, store, 'r1', {})
  await vfs.delete('/a.txt')
  await vfs.write('/b.txt', 'changed')
  await vfs.write('/c.txt', 'later')
  const before = await contents(vfs)
  const write = vfs.write.bind(vfs)
  vfs.write = async (path, content, opts) => {
    if (path === '/b.txt') throw new Error('full')
    return write(path, content, opts)
  }
  await assert.rejects(() => restoreWorkspace(vfs, store, snapshot!), /full/)
  assert.deepEqual(await contents(vfs), [['/a.txt', 'one'], ...before])
  vfs.write = write
  const gone = { ...snapshot!, files: [{ ...snapshot!.files[0]!, hash: 'no-such' }] }
  const now = await contents(vfs)
  await assert.rejects(() => restoreWorkspace(vfs, store, gone), /is gone/)
  assert.deepEqual(await contents(vfs), now)
})

test('a write asked for while a snapshot is taken waits for it', async () => {
  const hold = writeHold()
  const vfs = new VirtualFileSystem({ store: hold.wrap(new MemoryVfsStore()) })
  await vfs.write('/a.txt', 'one')
  let taken = () => {}
  hold.until(new Promise<void>((resolve) => (taken = resolve)))
  const writes = Promise.all([vfs.write('/a.txt', 'two'), vfs.write('/b.txt', 'b')])
  await sleep(20)
  // Read while the writes wait: what the snapshot reads.
  assert.deepEqual(await contents(vfs), [['/a.txt', 'one']])
  taken()
  await writes
  assert.deepEqual(await contents(vfs), [
    ['/a.txt', 'two'],
    ['/b.txt', 'b'],
  ])
  hold.until(new Promise<void>((resolve) => (taken = resolve)))
  const removed = vfs.delete('/b.txt')
  await sleep(20)
  assert.equal((await vfs.list('/')).length, 2)
  taken()
  await removed
  assert.equal((await vfs.list('/')).length, 1)
})
