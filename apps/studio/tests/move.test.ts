// The move of the in-browser Studio's own databases into the shared storage (src/move.ts,
// src/studio-data.ts) on fake-indexeddb, with Web Locks played here: everything arrives as the old
// store answered it; whatever stops the move leaves the person the old data to work on, and the next
// start copies what is there then; a run that may be going on is waited for; nothing old is deleted
// and the key vault is not opened.
//
// The tests share one page's worth of module state (the core remembers the version it opened the
// workspace's database at), so the one that needs that database not raised comes first; what a
// page loaded anew does with a raised one is in move-reload.test.ts.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { VirtualFileSystem } from '@dudko.dev/agent-web'
import { IndexedDbStorage, type PortBackend } from '@dudko.dev/agent-store-indexeddb'
import {
  emptyPipelineDocument,
  validatePipelineDocument,
  type PipelineDocument,
} from '@dudko.dev/agent-web-ui/pipeline-format'
import type { PipelineUiState } from '@dudko.dev/agent-web-ui/pipeline'
import { LOCAL_DB, type LocalRun } from '../src/local-store.ts'
import { MoveCheckFailed, moveStudioData } from '../src/move.ts'
import { FILES_DB, versionOf } from '../src/old-databases.ts'
import { INTERRUPTED } from '../src/port-runs.ts'
import { STORE_DB, type StudioStore } from '../src/port-store.ts'
import { holdRun } from '../src/run-lock.ts'
import { SKILLS_KEY } from '../src/skills-store.ts'
import { takeSnapshot } from '../src/snapshots.ts'
import {
  OldStudioStore,
  OLD_DATA_LOCK,
  openStudioData,
  type OpenStudioOptions,
  type StudioData,
} from '../src/studio-data.ts'

// ── the browser ──────────────────────────────────────────────────────────────

// Web Locks as the Studio uses them: shared and exclusive, `ifAvailable`, a queue per name. A new
// one is every tab closed.
const lockManager = () => {
  const held: { name: string; mode: string }[] = []
  const queue: { name: string; mode: string; run: () => void }[] = []
  const free = (name: string, mode: string) =>
    !held.some((h) => h.name === name && (h.mode === 'exclusive' || mode === 'exclusive'))
  const pump = () => {
    for (let i = 0; i < queue.length; i++) {
      const q = queue[i]!
      if (queue.slice(0, i).some((p) => p.name === q.name) || !free(q.name, q.mode)) continue
      queue.splice(i--, 1)
      q.run()
    }
  }
  type Body = (lock: { name: string } | null) => unknown
  return {
    request: (name: string, a: { mode?: string; ifAvailable?: boolean } | Body, b?: Body) => {
      const options = typeof a === 'function' ? {} : a
      const body = typeof a === 'function' ? a : b!
      const mode = options.mode ?? 'exclusive'
      return new Promise((resolve, reject) => {
        if (options.ifAvailable && (!free(name, mode) || queue.some((q) => q.name === name))) {
          void Promise.resolve(body(null)).then(resolve, reject)
          return
        }
        const run = () => {
          const lock = { name, mode }
          held.push(lock)
          void Promise.resolve()
            .then(() => body(lock))
            .then(resolve, reject)
            .finally(() => {
              held.splice(held.indexOf(lock), 1)
              pump()
            })
        }
        queue.push({ name, mode, run })
        pump()
      })
    },
    query: async () => ({ held: [...held], pending: [] }),
  }
}

const memoryStorage = () => {
  const values = new Map<string, string>()
  return {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => void values.set(k, v),
    removeItem: (k: string) => void values.delete(k),
    clear: () => values.clear(),
  }
}
const define = (on: object, name: string, value: unknown) =>
  Object.defineProperty(on, name, { value, configurable: true })
define(globalThis, 'localStorage', memoryStorage())
const closeTabs = () => define(globalThis.navigator, 'locks', lockManager())

const request = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })

const opened: StudioData[] = []
const open = async (o: OpenStudioOptions = {}): Promise<StudioData> => {
  const data = await openStudioData({ estimate: roomy, ...o })
  opened.push(data)
  return data
}
const roomy = async () => ({ usage: 0, quota: 1e12 })
const full = async () => ({ usage: 0, quota: 10 })

beforeEach(async () => {
  closeTabs()
  localStorage.clear()
  for (const name of [LOCAL_DB, FILES_DB, STORE_DB, 'agent-studio']) {
    await request(indexedDB.deleteDatabase(name))
  }
})
afterEach(() => {
  for (const data of opened.splice(0)) data.store.close()
})

// ── the old data ─────────────────────────────────────────────────────────────

const doc = (name: string, instructions: string, title?: string): PipelineDocument => {
  const empty = emptyPipelineDocument(name)
  const checked = validatePipelineDocument({
    ...empty,
    ...(title ? { title, description: `About ${title}` } : {}),
    nodes: [{ ...empty.nodes[0]!, instructions }],
  })
  assert.ok(checked.ok)
  return checked.document
}

const run = (runId: string, pipeline: string, over: Partial<LocalRun> = {}): LocalRun => ({
  runId,
  pipeline,
  version: 1,
  input: `input of ${runId}`,
  status: 'done',
  createdAt: Number(runId.replace(/\D/g, '')) * 1000,
  updatedAt: 0,
  state: {
    status: 'done',
    visits: [{ nodeId: 'a', text: `said in ${runId}` }],
  } as unknown as PipelineUiState,
  ...over,
})

const oldWorkspace = () => new VirtualFileSystem({ dbName: FILES_DB, namespace: 'studio' })
/** The same, once a move has raised its database. */
const oldWorkspaceRaised = () =>
  new VirtualFileSystem({ dbName: FILES_DB, namespace: 'studio', version: 4 })

/** What a person has after using the Studio: written by the old store itself. */
const seed = async () => {
  const store = new OldStudioStore()
  await store.save(doc('alpha', 'v1', 'Alpha'))
  await store.save(doc('alpha', 'v2'))
  await store.save(doc('alpha', 'SECRET-LOOKING v3', 'Alpha three'))
  await store.save(doc('beta', 'only'))
  const workspace = oldWorkspace()
  await workspace.write('/site/index.html', '\uFEFF<h1>one</h1>')
  await workspace.write('/logo.bin', new Uint8Array([0, 1, 2, 253, 255]))
  await workspace.write('/big.txt', 'b'.repeat(200_000))
  await workspace.write('/empty.txt', '')
  await store.putRun(run('r1', 'alpha', { text: 'the answer', model: 'gemini' }))
  await takeSnapshot(workspace, store, 'r1', {})
  await workspace.write('/site/index.html', '<h1>two</h1>')
  await takeSnapshot(workspace, store, 'r1', { nodeId: 'a', visit: 1 })
  await store.putRun(run('r2', 'alpha', { status: 'failed', error: 'no', failedNode: 'a' }))
  await store.putRun(run('r3', 'beta'))
  await takeSnapshot(workspace, store, 'r3', {})
  await store.saveSkills([
    { name: 'mine', description: 'My own', content: 'Do it my way.' },
    { name: 'site-motion', description: 'Copy', content: 'No motion.', copyOf: 'site-motion' },
  ])
  store.close()
}

/** The same database as the build before run locks left it: version 3, no `age` index. */
const asVersion3 = async () => {
  const from = await request(indexedDB.open(LOCAL_DB))
  const stores = ['pipelines', 'versions', 'runs', 'snapshots', 'blobs']
  const records = new Map<string, unknown[]>()
  for (const name of stores) {
    records.set(name, await request(from.transaction(name).objectStore(name).getAll()))
  }
  from.close()
  await request(indexedDB.deleteDatabase(LOCAL_DB))
  const r = indexedDB.open(LOCAL_DB, 3)
  r.onupgradeneeded = () => {
    const db = r.result
    db.createObjectStore('pipelines', { keyPath: 'name' }).createIndex('id', 'id', { unique: true })
    db.createObjectStore('versions', { keyPath: ['name', 'version'] })
    db.createObjectStore('runs', { keyPath: 'runId' }).createIndex('pipeline', 'pipeline')
    db.createObjectStore('snapshots', { keyPath: ['runId', 'seq'] }).createIndex('run', 'runId')
    db.createObjectStore('blobs', { keyPath: 'hash' })
  }
  const db = await request(r)
  const tx = db.transaction(stores, 'readwrite')
  for (const [name, list] of records) for (const x of list) tx.objectStore(name).put(x)
  await new Promise((resolve) => (tx.oncomplete = resolve))
  db.close()
}

/** Everything the Studio shows, as either store answers it. */
const shown = async (store: StudioStore, workspace: VirtualFileSystem) => {
  const pipelines = []
  for (const p of (await store.pipelines()).sort((a, b) => a.name.localeCompare(b.name))) {
    const versions = []
    for (const v of await store.versions(p.name)) {
      versions.push({ ...v, full: await store.version(p.name, v.version) })
    }
    const runs = []
    for (const r of await store.runs(p.name)) {
      const snapshots = []
      for (const s of await store.snapshots(r.runId)) {
        const files = []
        for (const { hash, ...f } of s.files) {
          const b = await store.blob(hash)
          files.push({ ...f, content: b?.content, encoding: b?.encoding })
        }
        snapshots.push({ ...s, files })
      }
      runs.push({ ...r, snapshots })
    }
    pipelines.push({ ...p, versions, runs })
  }
  const files = []
  for (const { path } of await workspace.list('/')) {
    const f = (await workspace.read(path))!
    files.push({ path, content: f.content, encoding: f.encoding, mimeType: f.mimeType })
  }
  const skills = (await store.skills()).sort((a, b) => a.name.localeCompare(b.name))
  return JSON.parse(JSON.stringify({ pipelines, files, skills }))
}

const shownOld = async () => {
  const store = new OldStudioStore()
  const all = await shown(store, oldWorkspace())
  store.close()
  return all
}

const vault = async () => {
  const r = indexedDB.open('agent-studio', 3)
  r.onupgradeneeded = () => r.result.createObjectStore('secrets')
  const db = await request(r)
  await request(db.transaction('secrets', 'readwrite').objectStore('secrets').put('sealed', 'k'))
  db.close()
}

// ── the move ─────────────────────────────────────────────────────────────────

test('no room: the old data goes on; edits and deletes there, then room: all arrives, once', async () => {
  await seed()
  const before = await shownOld()
  const data = await open({ estimate: full })
  assert.equal(data.problem?.kind, 'no-room')
  assert.match(data.problem.message, /MB free/)
  // Nothing was changed, and what the attempt made is gone.
  assert.equal(await versionOf(LOCAL_DB), 4)
  assert.equal(await versionOf(FILES_DB), 3)
  assert.equal(await versionOf(STORE_DB), null)
  assert.ok(data.store instanceof OldStudioStore)
  assert.deepEqual(await shown(data.store, data.workspace), before)
  const held = await navigator.locks.query()
  assert.deepEqual(
    held.held!.map((l) => [l.name, l.mode]),
    [[OLD_DATA_LOCK, 'shared']],
  )

  // Work goes on in the old data: a version, a deleted pipeline, files, skills.
  await data.store.save(doc('alpha', 'written without room'))
  await data.store.remove('beta')
  await data.workspace.write('/new.txt', 'later')
  await data.workspace.delete('/big.txt')
  await data.store.saveSkills([{ name: 'mine', description: 'My own', content: 'Changed.' }])
  const edited = await shownOld()
  assert.notDeepEqual(edited, before)

  closeTabs()
  const moved = await open()
  assert.equal(moved.problem, undefined)
  assert.deepEqual(await shown(moved.store, moved.workspace), edited)
  assert.equal(await moved.store.pipeline('beta'), undefined)
  assert.equal(await moved.store.run('r3'), undefined)
  assert.equal(await moved.workspace.read('/big.txt'), undefined)
})

test('a version 3 database arrives whole; older builds are shut out; the vault is not touched', async () => {
  await seed()
  await asVersion3()
  await vault()
  assert.equal(await versionOf(LOCAL_DB), 3)
  const says: string[] = []
  const data = await open({ onStatus: (s) => says.push(s) })
  assert.equal(data.problem, undefined)
  assert.deepEqual(says, ['Moving your pipelines to the new storage…'])
  assert.equal(await versionOf(LOCAL_DB), 5)
  assert.equal(await versionOf(FILES_DB), 4)
  for (const [name, version] of [
    [LOCAL_DB, 4],
    [FILES_DB, 3],
  ] as const) {
    await assert.rejects(() => request(indexedDB.open(name, version)), { name: 'VersionError' })
  }
  assert.equal(await versionOf('agent-studio'), 3)
  // Nothing old is gone, and what is shown now is what was there.
  assert.deepEqual(await shown(data.store, data.workspace), await shownOld())

  // A later start reads the new store and copies nothing again.
  await data.store.save(doc('gamma', 'new'))
  data.store.close()
  closeTabs()
  const again = await open({ onStatus: () => assert.fail('nothing to move') })
  assert.deepEqual((await again.store.pipelines()).map((p) => p.name).sort(), [
    'alpha',
    'beta',
    'gamma',
  ])
})

test('a new profile: the move is recorded and no old database is made', async () => {
  const data = await open()
  assert.equal(data.problem, undefined)
  assert.equal(await versionOf(LOCAL_DB), null)
  assert.equal(await versionOf(FILES_DB), null)
  await data.store.save(doc('first', 'hi'))
  assert.equal((await data.store.pipelines()).length, 1)
})

test('a run another tab is going on with is waited for; one with no lock is asked about', async () => {
  await seed()
  const old = new OldStudioStore()
  await old.putRun(run('r9', 'alpha', { status: 'running' }))
  old.close()
  const release = await holdRun('r9')

  const waiting = await open()
  assert.equal(waiting.problem?.kind, 'run-live')
  // Left as going on here, held or not: the move asks about it first.
  assert.deepEqual([...waiting.unsure], ['r9'])
  assert.equal(await versionOf(LOCAL_DB), 4)
  waiting.store.close()
  release()

  closeTabs()
  const asking = await open()
  assert.equal(asking.problem?.kind, 'run-unsure')
  // The tab that may be running it is not contradicted.
  assert.deepEqual([...asking.unsure], ['r9'])
  assert.equal((await asking.store.run('r9'))!.status, 'running')
  asking.store.close()

  closeTabs()
  const moved = await open({ assumeClosed: true })
  assert.equal(moved.problem, undefined)
  const r = (await moved.store.run('r9'))!
  assert.deepEqual([r.status, r.error], ['interrupted', INTERRUPTED])
})

test('a tab on the old data keeps another off the move', async () => {
  await seed()
  const first = await open({ estimate: full })
  assert.equal(first.problem?.kind, 'no-room')
  const second = await open()
  assert.equal(second.problem?.kind, 'other-tab')
  assert.deepEqual(await shown(second.store, second.workspace), await shownOld())
  // The second tab is on the old data too.
  assert.equal((await navigator.locks.query()).held!.length, 2)
})

// The new store, through `through`.
const intoNewStore = async (through: (backend: PortBackend) => PortBackend) => {
  await IndexedDbStorage.deleteDatabase(STORE_DB)
  const storage = await IndexedDbStorage.open(STORE_DB, { broadcast: false, scrubAfter: false })
  try {
    await moveStudioData({ backend: through(storage), estimate: roomy })
  } finally {
    await storage.close()
  }
}

test('stopped at any point: the next start copies what is there, and nothing twice', async () => {
  await seed()
  let writes = 0
  await intoNewStore((backend) => ({
    call: (op, args) => {
      if (/\.(put|save|set|putPart|commit|begin)$/.test(op)) writes++
      return backend.call(op, args)
    },
  }))
  assert.ok(writes > 30, `${writes} writes`)
  const expected = await shownOld()
  // Every seventh write, and the last one: the record that says the move is done.
  const points = Array.from({ length: Math.floor(writes / 7) }, (_, i) => i * 7 + 1)
  for (const at of [...points, writes]) {
    let n = 0
    let dead = false
    await assert.rejects(
      () =>
        intoNewStore((backend) => ({
          call: (op, args) => {
            if (/\.(put|save|set|putPart|commit|begin)$/.test(op) && ++n === at) dead = true
            if (dead) return Promise.reject(new Error('the page closed'))
            return backend.call(op, args)
          },
        })),
      /the page closed/,
      `write ${at}`,
    )
    closeTabs()
    const data = await open()
    assert.equal(data.problem, undefined, `write ${at}`)
    assert.deepEqual(await shown(data.store, data.workspace), expected, `write ${at}`)
    data.store.close()
  }
})

test('what was deleted after a stopped attempt does not come back', async () => {
  await seed()
  // The tab was closed just before the move was recorded: the whole copy is there.
  await assert.rejects(
    () =>
      intoNewStore((backend) => ({
        call: (op, args) =>
          op === 'importState.set'
            ? Promise.reject(new Error('the page closed'))
            : backend.call(op, args),
      })),
    /the page closed/,
  )
  const old = new OldStudioStore()
  await old.remove('beta')
  await old.saveSkills([])
  await oldWorkspaceRaised().delete('/logo.bin')
  old.close()
  closeTabs()
  const data = await open()
  assert.equal(data.problem, undefined)
  assert.equal(await data.store.pipeline('beta'), undefined)
  assert.equal(await data.store.run('r3'), undefined)
  assert.deepEqual(await data.store.skills(), [])
  assert.equal(await data.workspace.read('/logo.bin'), undefined)
})

test('a copy that differs stops the move and names the record, never its content', async () => {
  await seed()
  type Args = Record<string, unknown>
  const spoil: [string, (op: string, args: Args) => Args, string][] = [
    [
      'a document',
      (op, a) =>
        op === 'kv.put' && a.ns === 'pipelines.documents' && String(a.key).endsWith('03')
          ? { ...a, json: { ...(a.json as object), description: 'other' } }
          : a,
      'pipeline alpha, version 3',
    ],
    [
      'a run',
      (op, a) =>
        op === 'runs.save' && a.runId === 'r2'
          ? { ...a, snapshot: { ...(a.snapshot as object), error: 'other' } }
          : a,
      'run r2',
    ],
    [
      'a file kept by a snapshot',
      (op, a) =>
        op === 'files.put' && a.ns === 'studio.run.r1' ? { ...a, path: `${String(a.path)}x` } : a,
      'a file of snapshot 0 of run r1',
    ],
    [
      'a workspace file',
      (op, a) => (op === 'files.put' && a.path === '/logo.bin' ? { ...a, mime: 'text/plain' } : a),
      'the file /logo.bin',
    ],
    [
      'a skill',
      (op, a) =>
        op === 'skills.put' && a.id === 'mine'
          ? { ...a, json: { ...(a.json as object), content: 'Other.' } }
          : a,
      'the skills',
    ],
  ]
  for (const [what, change, record] of spoil) {
    await assert.rejects(
      () =>
        intoNewStore((backend) => ({
          call: (op, args) => backend.call(op, change(op, args)),
        })),
      (e: Error) => {
        assert.ok(e instanceof MoveCheckFailed, `${what}: ${e.message}`)
        assert.equal(e.message, `the copy of ${record} does not match`, what)
        return true
      },
    )
  }
  // And nothing was recorded: the next start moves.
  const data = await open()
  assert.equal(data.problem, undefined)
  assert.deepEqual(await shown(data.store, data.workspace), await shownOld())
})

/** As a full disk, or a broken database, refuses the new storage. */
const newStoreRefused = async (body: () => Promise<void>) => {
  const open = indexedDB.open
  indexedDB.open = (name: string, version?: number) => {
    if (name === STORE_DB) throw new DOMException('full', 'QuotaExceededError')
    return open.call(indexedDB, name, version)
  }
  try {
    await body()
  } finally {
    indexedDB.open = open
  }
}

test('a new storage that does not open: written before any move, read only after one', async () => {
  // Pipelines only: an earlier test has told the core the workspace's database is raised.
  const old = new OldStudioStore()
  await old.save(doc('alpha', 'v1'))
  await old.save(doc('alpha', 'v2'))
  await old.save(doc('alpha', 'v3'))
  old.close()
  await newStoreRefused(async () => {
    const data = await open()
    assert.equal(data.problem?.kind, 'no-room')
    await data.store.save(doc('alpha', 'still written'))
    assert.equal((await data.store.versions('alpha')).length, 4)
    data.store.close()
  })

  closeTabs()
  const moved = await open()
  assert.equal(moved.problem, undefined)
  moved.store.close()

  closeTabs()
  await newStoreRefused(async () => {
    const data = await open()
    assert.equal(data.problem?.kind, 'unopened')
    await assert.rejects(() => data.store.save(doc('alpha', 'no')), /read-only/)
  })

  // A profile whose pipelines were only ever in the new storage has no old database at all.
  for (const name of [LOCAL_DB, STORE_DB]) await request(indexedDB.deleteDatabase(name))
  closeTabs()
  await newStoreRefused(async () => {
    assert.equal((await open()).problem?.kind, 'unopened')
  })
})

test('without Web Locks the old data is shown, read only', async () => {
  await seed()
  define(globalThis.navigator, 'locks', undefined)
  const data = await open()
  assert.equal(data.problem?.kind, 'no-locks')
  assert.equal((await data.store.pipelines()).length, 2)
  await assert.rejects(() => data.store.save(doc('alpha', 'no')), /read-only/)
  await assert.rejects(() => data.store.remove('alpha'), /read-only/)
  await assert.rejects(() => data.store.saveSkills([]), /read-only/)
  await assert.rejects(() => data.workspace.write('/x', 'y'), /read-only/)
  assert.equal((await data.workspace.read('/logo.bin'))!.encoding, 'base64')
  assert.equal(await versionOf(STORE_DB), null)
})

test('the workspace of a move that stopped after the raise still opens', async () => {
  await seed()
  await assert.rejects(
    () =>
      intoNewStore(() => ({
        call: () => Promise.reject(new Error('broken')),
      })),
    /broken/,
  )
  assert.equal(await versionOf(FILES_DB), 4)
  const data = await open({ estimate: full })
  assert.equal(data.problem?.kind, 'no-room')
  await data.workspace.write('/after.txt', 'still writable')
  assert.equal((await data.workspace.read('/after.txt'))!.content, 'still writable')
  await data.store.save(doc('alpha', 'still writable'))
  assert.equal((await data.store.versions('alpha')).length, 4)
  // Skills stay where they were.
  await data.store.saveSkills([])
  assert.equal(localStorage.getItem(SKILLS_KEY), '[]')
})
