import 'fake-indexeddb/auto'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import {
  IndexedDBVfsStore,
  MemoryVfsStore,
  VirtualFileSystem,
  onStorageChange,
  postStorageChange,
  type StorageChange,
  type VfsStore,
  type VirtualFile,
} from '../dist/index.js'
import { inTab, until } from './helpers/tabs.ts'

// The file system keeps its files in a `VfsStore`: one record per key, `<namespace>:<path>`. The
// store is the seam a host replaces (the React app puts its new storage there); IndexedDB and
// memory are the two it ships. These tests hold what the file system asks of ANY store and what it
// tells other tabs, and that the two shipped stores answer the same.

/** A store over a Map that records every call: what the file system asks, in order. */
const logging = (opts: { dbName?: string; failPut?: boolean } = {}) => {
  const files = new Map<string, VirtualFile>()
  const calls: string[] = []
  const store: VfsStore = {
    ...(opts.dbName === undefined ? {} : { dbName: opts.dbName }),
    async get(key) {
      calls.push(`get ${key}`)
      return files.get(key)
    },
    async put(key, file) {
      calls.push(`put ${key}`)
      if (opts.failPut) throw new Error('disk full')
      files.set(key, file)
    },
    async delete(key) {
      calls.push(`delete ${key}`)
      files.delete(key)
    },
    async all(prefix) {
      calls.push(`all ${prefix}`)
      return [...files].filter(([k]) => k.startsWith(prefix)).map(([, f]) => f)
    },
  }
  return { store, calls, files }
}

test('store: every call carries the key <namespace>:<path>, and the file system asks no more', async () => {
  const { store, calls } = logging()
  const vfs = new VirtualFileSystem({ store, namespace: 'ws' })
  await vfs.write('/notes/a.md', 'hello')
  assert.deepEqual(calls, ['put ws:/notes/a.md'])
  calls.length = 0
  assert.equal((await vfs.read('/notes/a.md'))?.content, 'hello')
  assert.deepEqual(calls, ['get ws:/notes/a.md'])
  calls.length = 0
  assert.equal((await vfs.list()).length, 1)
  assert.deepEqual(calls, ['all ws:'])
  calls.length = 0
  assert.equal(await vfs.delete('/notes/a.md'), true)
  // The file system asks whether it was there (the answer is its return and the notice), then deletes.
  assert.deepEqual(calls, ['get ws:/notes/a.md', 'delete ws:/notes/a.md'])
})

test('store: one that can list without contents is asked that, and never for every file', async () => {
  const { store, calls, files } = logging()
  const listing: VfsStore = {
    ...store,
    async infos(prefix) {
      calls.push(`infos ${prefix}`)
      // In no order; a field too many is not the listing's.
      return [...files]
        .filter(([k]) => k.startsWith(prefix))
        .map(([, f]) => ({ ...f }))
        .reverse()
    },
  }
  const plain = new VirtualFileSystem({ store, namespace: 'ws' })
  const vfs = new VirtualFileSystem({ store: listing, namespace: 'ws' })
  for (const path of ['/a/2.md', '/b.md', '/a/1.md', '/ab.md']) await vfs.write(path, path)
  await new VirtualFileSystem({ store, namespace: 'other' }).write('/a/3.md', 'theirs')
  for (const prefix of ['/', '/a', '/a/', '/none']) {
    calls.length = 0
    const listed = await vfs.list(prefix)
    assert.deepEqual(calls, ['infos ws:'], prefix)
    assert.deepEqual(listed, await plain.list(prefix), prefix)
    assert.ok(
      listed.every((f) => !('content' in f)),
      prefix,
    )
  }
  calls.length = 0
  await vfs.clear()
  assert.equal(calls.filter((c) => c.startsWith('all ')).length, 0)
  assert.deepEqual([...files.keys()], ['other:/a/3.md'])
})

test('store: a path is normalized before the key is made; the stored file holds the normalized path', async () => {
  const { store, files } = logging()
  const vfs = new VirtualFileSystem({ store })
  await vfs.write('notes//./a.md', 'x')
  assert.deepEqual([...files.keys()], ['default:/notes/a.md'])
  assert.equal(files.get('default:/notes/a.md')?.path, '/notes/a.md')
})

test('store: namespaces share one store and never see each other', async () => {
  const { store } = logging()
  const a = new VirtualFileSystem({ store, namespace: 'a' })
  const b = new VirtualFileSystem({ store, namespace: 'b' })
  const ab = new VirtualFileSystem({ store, namespace: 'ab' })
  await a.write('/x.txt', 'in a')
  await b.write('/x.txt', 'in b')
  await ab.write('/x.txt', 'in ab')
  assert.equal((await a.read('/x.txt'))?.content, 'in a')
  assert.equal((await ab.read('/x.txt'))?.content, 'in ab')
  // `a:` is not a prefix of `ab:/x.txt`: the key ends the namespace with the colon.
  assert.deepEqual(
    (await a.list()).map((f) => f.path),
    ['/x.txt'],
  )
  assert.deepEqual(
    (await ab.list()).map((f) => f.path),
    ['/x.txt'],
  )
})

test('store: a namespace that contains a colon overlaps the namespace before the colon (as it always did)', async () => {
  // The key is `<namespace>:<path>` and a listing asks for `<namespace>:`: `a:b:/x.txt` starts with
  // `a:`. No code of this repository names a namespace with a colon; a port-backed store has real
  // namespaces and does not share this (listed as an intended difference when one is built).
  const { store } = logging()
  const a = new VirtualFileSystem({ store, namespace: 'a' })
  const ab = new VirtualFileSystem({ store, namespace: 'a:b' })
  await ab.write('/x.txt', 'in a:b')
  assert.deepEqual(
    (await a.list()).map((f) => f.path),
    ['/x.txt'],
  )
  assert.equal(await a.read('/x.txt'), undefined)
})

test('store: with no dbName nothing is announced, and the file system has none', async () => {
  const { store } = logging()
  const vfs = new VirtualFileSystem({ store })
  assert.equal(vfs.dbName, undefined)
  const heard: StorageChange[] = []
  const stop = inTab('B', () => onStorageChange('undefined', (c) => heard.push(c)))
  await inTab('A', () => vfs.write('/a.txt', 'a'))
  await inTab('A', () => postStorageChange('undefined', { kind: 'chats', op: 'put', key: 'mark' }))
  await until(() => heard.some((c) => c.key === 'mark'), 'the own notice')
  assert.deepEqual(
    heard.filter((c) => c.kind === 'files'),
    [],
  )
  stop()
})

test('store: with a dbName a write is announced under it, after the store settled', async () => {
  const db = 'vfs-store-notices'
  const { store, files } = logging({ dbName: db })
  const vfs = inTab('A', () => new VirtualFileSystem({ store, namespace: 'ws' }))
  assert.equal(vfs.dbName, db)
  const heard: StorageChange[] = []
  const seen: (string | undefined)[] = []
  const stop = inTab('B', () =>
    onStorageChange(db, (c) => {
      heard.push(c)
      // At the moment the other tab hears, the file is already in the store.
      seen.push(files.get(`ws:${c.key}`)?.content)
    }),
  )
  await inTab('A', () => vfs.write('/a.md', 'hello'))
  await until(() => heard.length === 1, 'the put notice')
  assert.deepEqual(heard[0], { kind: 'files', op: 'put', key: '/a.md', namespace: 'ws' })
  assert.deepEqual(seen, ['hello'])
  await inTab('A', () => vfs.delete('/a.md'))
  await until(() => heard.length === 2, 'the delete notice')
  assert.deepEqual(heard[1], { kind: 'files', op: 'delete', key: '/a.md', namespace: 'ws' })
  stop()
})

test('store: a put that fails tells nobody and throws to the caller', async () => {
  const db = 'vfs-store-failing'
  const { store } = logging({ dbName: db, failPut: true })
  const vfs = inTab('A', () => new VirtualFileSystem({ store }))
  const heard: StorageChange[] = []
  const changes: string[] = []
  const stop = inTab('B', () => onStorageChange(db, (c) => heard.push(c)))
  vfs.onChange((c) => changes.push(c.type))
  await assert.rejects(
    inTab('A', () => vfs.write('/a.txt', 'a')),
    /disk full/,
  )
  await inTab('A', () => postStorageChange(db, { kind: 'chats', op: 'put', key: 'mark' }))
  await until(() => heard.some((c) => c.key === 'mark'), 'the own notice')
  assert.deepEqual(
    heard.filter((c) => c.kind === 'files'),
    [],
  )
  assert.deepEqual(changes, [])
  stop()
})

test('store: deleting a file that is not there is false, tells nobody and is not an error', async () => {
  const { store, calls } = logging({ dbName: 'vfs-store-absent' })
  const vfs = new VirtualFileSystem({ store })
  const changes: string[] = []
  vfs.onChange((c) => changes.push(c.type))
  assert.equal(await vfs.delete('/nope.txt'), false)
  assert.deepEqual(changes, [])
  assert.deepEqual(calls, ['get default:/nope.txt', 'delete default:/nope.txt'])
})

test('store: of two deletes of one file at once, in memory one says it was there, and one is told', async () => {
  for (const vfs of [
    new VirtualFileSystem({ memory: true }),
    new VirtualFileSystem({ store: new MemoryVfsStore() }),
  ]) {
    await vfs.write('/a.txt', 'a')
    const told: string[] = []
    vfs.onChange((c) => told.push(c.type))
    const both = await Promise.all([vfs.delete('/a.txt'), vfs.delete('/a.txt')])
    assert.deepEqual(both, [true, false])
    assert.deepEqual(told, ['delete'])
    assert.equal(await vfs.read('/a.txt'), undefined)
  }
})

test('store: any other store is asked, then told to delete - two deletes at once both say true', async () => {
  // `VfsStore.delete` answers nothing (the shape the Dart and Rust cores have too), so the file
  // system asks first: two calls that start together both ask before either deletes. So it has
  // always been on IndexedDB.
  const { store } = logging()
  const vfs = new VirtualFileSystem({ store })
  await vfs.write('/a.txt', 'a')
  assert.deepEqual(await Promise.all([vfs.delete('/a.txt'), vfs.delete('/a.txt')]), [true, true])
})

test('store: a subclass of the memory store is a store like any other: its own delete runs', async () => {
  const deleted: string[] = []
  class Kept extends MemoryVfsStore {
    override async delete(key: string): Promise<void> {
      deleted.push(key)
      await super.delete(key)
    }
  }
  const vfs = new VirtualFileSystem({ store: new Kept() })
  await vfs.write('/a.txt', 'a')
  assert.equal(await vfs.delete('/a.txt'), true)
  assert.deepEqual(deleted, ['default:/a.txt'])
})

test('store: a subclass of the file system may have members of its own called `store`', async () => {
  class Workspace extends VirtualFileSystem {
    store = 'mine'
  }
  const vfs = new Workspace({ memory: true })
  await vfs.write('/a.txt', 'a')
  assert.equal((await vfs.read('/a.txt'))?.content, 'a')
  assert.equal(vfs.store, 'mine')
})

test('a view made over a file system reads and writes the same files: Object.create and a proxy', async () => {
  for (const opts of [{ memory: true }, { dbName: 'vfs-views' }]) {
    const vfs = new VirtualFileSystem(opts)
    await vfs.write('/a.txt', 'a')
    // What a host does to override one method and leave the rest (the app's composer view).
    const inherited = Object.create(vfs) as VirtualFileSystem
    const proxied = new Proxy(vfs, {})
    for (const [name, view] of [
      ['Object.create', inherited],
      ['Proxy', proxied],
    ] as const) {
      assert.equal((await view.read('/a.txt'))?.content, 'a', name)
      assert.ok((await view.readDataUrl('/a.txt'))?.startsWith('data:'), name)
      await view.write(`/${name}.txt`, name)
      assert.equal((await vfs.read(`/${name}.txt`))?.content, name)
      assert.ok((await view.list()).some((f) => f.path === `/${name}.txt`))
      assert.equal(await view.delete(`/${name}.txt`), true, name)
      assert.equal(await vfs.read(`/${name}.txt`), undefined, name)
    }
  }
})

test('store: memory: false beside it is "not given"', async () => {
  const store = new MemoryVfsStore()
  const vfs = new VirtualFileSystem({ store, memory: false })
  await vfs.write('/a.txt', 'a')
  assert.equal((await store.get('default:/a.txt'))?.content, 'a')
})

test('two copies of the package in one page read each other’s file systems', async () => {
  // The CommonJS build beside the ES one: two instances of the package, as a page can end up with.
  const copy = createRequire(import.meta.url)(
    '../dist/index.cjs',
  ) as typeof import('../dist/index.js')
  assert.notEqual(copy.VirtualFileSystem, VirtualFileSystem)
  const vfs = new VirtualFileSystem({ memory: true })
  await vfs.write('/a.txt', 'a')
  // A method of the other copy, on this copy's instance.
  const theirs = copy.VirtualFileSystem.prototype
  assert.equal((await theirs.read.call(vfs as never, '/a.txt'))?.content, 'a')
  await theirs.write.call(vfs as never, '/b.txt', 'b')
  assert.equal((await vfs.read('/b.txt'))?.content, 'b')
})

test('store: given together with memory, dbName or version it is a TypeError naming them', () => {
  const store = new MemoryVfsStore()
  for (const [opts, named] of [
    [{ memory: true }, 'memory'],
    [{ onBlocked: () => {} }, 'onBlocked'],
    [{ dbName: 'x' }, 'dbName'],
    [{ version: 4 }, 'version'],
    [{ dbName: 'x', version: 4 }, 'dbName`, `version'],
  ] as const) {
    assert.throws(
      () => new VirtualFileSystem({ store, ...opts }),
      (e: Error) => e instanceof TypeError && e.message.includes(`with \`${named}\``),
      JSON.stringify(opts),
    )
  }
  // `namespace` and `maxFileBytes` are the file system's own, not the store's.
  new VirtualFileSystem({ store, namespace: 'n', maxFileBytes: 1, memory: undefined })
})

test('store: onChange listeners hear a write and a delete of this file system', async () => {
  const { store } = logging()
  const vfs = new VirtualFileSystem({ store })
  const changes: string[] = []
  vfs.onChange((c) => changes.push(`${c.type} ${c.path}`))
  await vfs.write('/a.txt', 'a')
  await vfs.delete('/a.txt')
  assert.deepEqual(changes, ['write /a.txt', 'delete /a.txt'])
})

test('store: clear removes every file of this namespace only', async () => {
  const { store, files } = logging()
  const a = new VirtualFileSystem({ store, namespace: 'a' })
  const b = new VirtualFileSystem({ store, namespace: 'b' })
  await a.write('/1.txt', '1')
  await a.write('/2.txt', '2')
  await b.write('/1.txt', 'b')
  await a.clear()
  assert.deepEqual([...files.keys()], ['b:/1.txt'])
})

// ---------------------------------------------------------------------------------------------
// The two shipped stores answer the same - the same calls, one after the other, against both.

const file = (path: string, content: string): VirtualFile => ({
  path,
  content,
  encoding: 'utf8',
  mimeType: 'text/plain',
  size: content.length,
  updatedAt: 1,
})

const sorted = (fs: VirtualFile[]) => fs.map((f) => f.path).sort()

test('stores: memory and IndexedDB answer the same calls the same way', async () => {
  const memory = new MemoryVfsStore()
  const idb = new IndexedDBVfsStore({ dbName: 'vfs-store-same' })
  const run = async (s: VfsStore) => {
    const out: unknown[] = []
    out.push(await s.get('ns:/a'))
    await s.put('ns:/a', file('/a', 'one'))
    await s.put('ns:/dir/b', file('/dir/b', 'two'))
    await s.put('ns2:/a', file('/a', 'other namespace'))
    await s.put('n:/a', file('/a', 'shorter namespace'))
    await s.put('xns:/a', file('/a', 'a key that only contains the prefix'))
    out.push(await s.get('ns:/a'))
    out.push(sorted(await s.all('ns:')))
    out.push(sorted(await s.all('ns:/dir')))
    out.push(sorted(await s.all('ns2:')))
    out.push(sorted(await s.all('')))
    await s.put('ns:/a', file('/a', 'replaced'))
    out.push((await s.get('ns:/a'))?.content)
    await s.delete('ns:/a')
    await s.delete('ns:/a') // twice: not an error
    out.push(await s.get('ns:/a'))
    out.push(sorted(await s.all('ns:')))
    return out
  }
  assert.deepEqual(await run(idb), await run(memory))
})

test('stores: IndexedDB lists its files without ever holding every content at once', async () => {
  const idb = new IndexedDBVfsStore({ dbName: 'vfs-store-infos' })
  await idb.put('ns:/a', file('/a', 'one'))
  await idb.put('ns:/dir/b', file('/dir/b', 'two'))
  await idb.put('ns2:/a', file('/a', 'other namespace'))
  await idb.put('n:/a', file('/a', 'shorter namespace'))
  const vfs = new VirtualFileSystem({ store: idb, namespace: 'ns' })
  const less = (f: VirtualFile) => {
    const { content: _drop, ...info } = f
    return info
  }
  const want = [file('/a', 'one'), file('/dir/b', 'two')].map(less)
  // `getAll` is the call that answers every record whole.
  const getAll = IDBObjectStore.prototype.getAll
  let whole = 0
  IDBObjectStore.prototype.getAll = function (this: IDBObjectStore, ...args) {
    whole += 1
    return getAll.apply(this, args)
  }
  try {
    assert.deepEqual(await vfs.list(), want)
    assert.deepEqual(await vfs.list('/dir'), want.slice(1))
    assert.deepEqual(await idb.infos('nothing:'), [])
    assert.equal(whole, 0)
    await idb.all('ns:')
    assert.equal(whole, 1, 'the count sees the call it is for')
  } finally {
    IDBObjectStore.prototype.getAll = getAll
  }
})

test('stores: a subclass of the IndexedDB one with an `all` of its own is still the one asked', async () => {
  class Visible extends IndexedDBVfsStore {
    override async all(prefix: string): Promise<VirtualFile[]> {
      return (await super.all(prefix)).filter((f) => !f.path.startsWith('/.'))
    }
  }
  const store = new Visible({ dbName: 'vfs-store-subclass' })
  await store.put('ns:/.hidden', file('/.hidden', 'x'))
  await store.put('ns:/shown', file('/shown', 'y'))
  const listed = await new VirtualFileSystem({ store, namespace: 'ns' }).list()
  assert.deepEqual(
    listed.map((f) => [f.path, 'content' in f]),
    [['/shown', false]],
  )
})

test('stores: the IndexedDB one is the database it was named, and announces under it', async () => {
  assert.equal(new IndexedDBVfsStore().dbName, 'agent-web')
  assert.equal(new IndexedDBVfsStore({ dbName: 'x' }).dbName, 'x')
  assert.equal(new MemoryVfsStore().dbName, undefined)
})

test('stores: IndexedDB takes the version of the opener; the file system forwards its own', async () => {
  const versionOf = (name: string) =>
    new Promise<number>((resolve, reject) => {
      const r = indexedDB.open(name)
      r.onsuccess = () => {
        const v = r.result.version
        r.result.close()
        resolve(v)
      }
      r.onerror = () => reject(r.error)
    })
  await new IndexedDBVfsStore({ dbName: 'vfs-store-v4', version: 4 }).put('ns:/a', file('/a', 'a'))
  assert.equal(await versionOf('vfs-store-v4'), 4)
  await new VirtualFileSystem({ dbName: 'vfs-store-v5', version: 5 }).write('/a.txt', 'a')
  assert.equal(await versionOf('vfs-store-v5'), 5)
  await new VirtualFileSystem({ dbName: 'vfs-store-v3' }).write('/a.txt', 'a')
  assert.equal(await versionOf('vfs-store-v3'), 3)
})
