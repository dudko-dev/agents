// Where the in-browser Studio's data is, decided once a page: the shared storage when it is there
// (or was just moved there: move.ts), the old databases when the move did not run. A move that
// fails never locks the person out: the old data goes on, it alone is written until a later start
// completes the move, and only one kind of tab writes it at a time - a tab on the old data holds
// `agent-studio:old-data`, which a mover takes for itself.
import { IndexedDBVfsStore, VirtualFileSystem, type VfsStore } from '@dudko.dev/agent-web'
import { IndexedDbStorage, webLocksAvailable, withWebLock } from '@dudko.dev/agent-store-indexeddb'
import type { StorageEstimateLike } from '@dudko.dev/agent-store-indexeddb/move'
import { DB_VERSION, LOCAL_DB, LocalStoreError, LocalStudioStore } from './local-store.ts'
import { FILES_DB, versionOf } from './old-databases.ts'
import { webWriterLock } from './port-pipelines.ts'
import {
  PIPELINES_LOCK,
  PortStudioStore,
  portWorkspace,
  STORE_DB,
  type StudioStore,
} from './port-store.ts'
import { runIsHeld } from './run-lock.ts'
import { readSkills, saveSkills, type StoredSkill } from './skills-store.ts'
import { writeHold } from './snapshots.ts'

export const MOVE_LOCK = 'agent-studio:move'
export const OLD_DATA_LOCK = 'agent-studio:old-data'
// Set by "move now", read by the next load of this tab.
const MOVE_NOW = 'agent-studio:move-now'
/** The version the core keeps the workspace's database at, without a move. */
const FILES_VERSION = 3

export type ProblemKind =
  'no-room' | 'failed' | 'run-live' | 'run-unsure' | 'other-tab' | 'unopened' | 'no-locks'

/** Why the Studio works on the old data. */
export interface StorageProblem {
  kind: ProblemKind
  message: string
}

export interface StudioData {
  store: StudioStore
  workspace: VirtualFileSystem
  problem?: StorageProblem
  /** Runs an older tab may still be going on with: not to be marked interrupted. */
  unsure: ReadonlySet<string>
  /** Writes to the workspace wait until this snapshot of it is taken (`writeHold`). */
  holdWrites: (snapshot: Promise<unknown>) => void
}

export interface OpenStudioOptions {
  /** What is being waited for, to say on the page. */
  onStatus?: ((status: string) => void) | undefined
  assumeClosed?: boolean | undefined
  /** `navigator.storage.estimate`: replaced in tests. */
  estimate?: (() => Promise<StorageEstimateLike | undefined>) | undefined
}

/** The old store with the skills, which it kept in localStorage. */
export class OldStudioStore extends LocalStudioStore implements StudioStore {
  skills(): Promise<StoredSkill[]> {
    return Promise.resolve(readSkills())
  }
  saveSkills(skills: StoredSkill[]): Promise<void> {
    saveSkills(skills)
    return Promise.resolve()
  }
}

const readOnlyStore = (store: StudioStore, why: string): StudioStore => {
  const refuse = () => Promise.reject(new LocalStoreError(why))
  return {
    pipelines: () => store.pipelines(),
    pipeline: (name) => store.pipeline(name),
    pipelineById: (id) => store.pipelineById(id),
    versions: (name) => store.versions(name),
    version: (name, n) => store.version(name, n),
    snapshots: (runId) => store.snapshots(runId),
    blob: (hash) => store.blob(hash),
    runs: (name) => store.runs(name),
    run: (runId) => store.run(runId),
    skills: () => store.skills(),
    close: () => store.close(),
    save: refuse,
    saveAsNew: refuse,
    remove: refuse,
    saveSkills: refuse,
    // A run still goes; it is said once that it is not kept.
    putSnapshot: refuse,
    putRun: () => Promise.resolve(),
    interruptStale: () => Promise.resolve(0),
  }
}

const readOnlyFiles = (files: VfsStore, why: string): VfsStore => {
  const refuse = () => Promise.reject(new LocalStoreError(why))
  return {
    get: (key) => files.get(key),
    all: (prefix) => files.all(prefix),
    put: refuse,
    delete: refuse,
  }
}

const onOldData = async (
  problem: StorageProblem,
  unsure: ReadonlySet<string> = new Set(),
  readOnly = false,
): Promise<StudioData> => {
  // A move that stopped may have raised the workspace's database: the core is told its version.
  const version = await versionOf(FILES_DB).catch(() => null)
  const files = new IndexedDBVfsStore({
    dbName: FILES_DB,
    ...(version !== null && version > FILES_VERSION ? { version } : {}),
  })
  const store = new OldStudioStore()
  const hold = writeHold()
  return {
    store: readOnly ? readOnlyStore(store, problem.message) : store,
    workspace: new VirtualFileSystem({
      store: readOnly ? readOnlyFiles(files, problem.message) : hold.wrap(files),
      namespace: 'studio',
    }),
    problem,
    unsure,
    holdWrites: hold.until,
  }
}

const onNewData = (storage: IndexedDbStorage): StudioData => {
  const lock = webWriterLock(PIPELINES_LOCK)
  const store = new PortStudioStore({
    backend: storage,
    ...(lock ? { lock } : {}),
    isLive: runIsHeld,
  })
  // What a delete or a page that stopped half way left is tidied beside the work.
  void store.maintain().catch((e: unknown) => console.warn('[studio] not tidied:', e))
  const hold = writeHold()
  const workspace = portWorkspace(storage, hold.wrap)
  return { store, workspace, unsure: new Set(), holdWrites: hold.until }
}

const MB = 1_048_576
const problemOf = (e: unknown): StorageProblem => {
  const err = e as {
    name?: string
    message?: string
    code?: string
    kind?: ProblemKind
    reason?: string
    needed?: number | null
    free?: number | null
  }
  const goesOn = 'The Studio goes on with the old data, and nothing is lost.'
  if (err.name === 'MoveWaits' && err.kind === 'run-live') {
    return {
      kind: 'run-live',
      message: `A run is going on in another Studio tab. Your data moves to the new storage once it has ended (or that tab is closed): then retry. ${goesOn}`,
    }
  }
  if (err.name === 'MoveWaits') {
    return {
      kind: 'run-unsure',
      message: `A run is marked as going on. If another Studio tab is still open, close it, then move your data. ${goesOn}`,
    }
  }
  if (
    err.name === 'MoveNoRoom' ||
    err.name === 'QuotaExceededError' ||
    err.code === 'quota_exceeded'
  ) {
    const room =
      err.reason === 'noEstimate'
        ? 'this browser does not say how much space is free'
        : typeof err.needed === 'number' && typeof err.free === 'number'
          ? `it needs ${(err.needed / MB).toFixed(1)} MB free and there are ${(err.free / MB).toFixed(1)} MB`
          : 'there is not enough free space'
    return {
      kind: 'no-room',
      message: `Your data was not moved to the new storage: ${room}. ${goesOn} Free some space, then retry.`,
    }
  }
  return {
    kind: 'failed',
    message: `Your data could not be moved to the new storage (${err.message ?? String(e)}). ${goesOn}`,
  }
}

const moveOrStay = async (
  o: OpenStudioOptions,
): Promise<StudioData | { problem: StorageProblem; unsure: ReadonlySet<string> }> => {
  let storage: IndexedDbStorage | undefined
  try {
    // Whatever an earlier attempt left goes first: the copy is made afresh, so nothing is doubled
    // and nothing deleted since comes back.
    await IndexedDbStorage.deleteDatabase(STORE_DB)
    storage = await IndexedDbStorage.open(STORE_DB)
    o.onStatus?.('Moving your pipelines to the new storage…')
    const { moveStudioData } = await import('./move.ts')
    await moveStudioData({
      backend: storage,
      assumeClosed: o.assumeClosed,
      estimate: o.estimate,
      onBlocked: () =>
        o.onStatus?.('Close the other Studio tabs: your data moves as soon as they are closed.'),
    })
    return onNewData(storage)
  } catch (e) {
    await storage?.close()
    const problem = problemOf(e)
    // The half made copy takes room the person needs.
    if (problem.kind === 'no-room') {
      await IndexedDbStorage.deleteDatabase(STORE_DB).catch(() => {})
    }
    console.warn(`[studio] not moved: ${(e as Error).name}: ${(e as Error).message}`)
    // Runs the move waits for: their tab may close, or be of a build without run locks.
    return { problem, unsure: new Set((e as { runIds?: string[] }).runIds) }
  }
}

// Held shared for as long as the page lives.
const holdOldData = (): Promise<void> =>
  new Promise((held) => {
    void withWebLock(
      OLD_DATA_LOCK,
      () => {
        held()
        return new Promise<never>(() => {})
      },
      { shared: true },
    )
  })

// An old database is there and none is raised: no move ever got as far as copying.
const neverRaised = async (): Promise<boolean> => {
  const [local, files] = await Promise.all([versionOf(LOCAL_DB), versionOf(FILES_DB)])
  return (
    (local !== null || files !== null) &&
    (local === null || local < DB_VERSION + 1) &&
    (files === null || files <= FILES_VERSION)
  )
}

// The new storage does not open. Data a move never started on is worked on as before; after that
// it is not known whether the move was done, and the old data is not written.
const unopened = async (e: unknown): Promise<StudioData> => {
  if (await neverRaised().catch(() => false)) {
    await holdOldData()
    return onOldData(problemOf(e))
  }
  return onOldData(
    {
      kind: 'unopened',
      message: `The new storage could not be opened (${(e as Error).message}). What was saved before the move is shown read-only: reload to try again.`,
    },
    new Set(),
    true,
  )
}

// Under the move's lock: one tab decides at a time.
const decide = async (o: OpenStudioOptions): Promise<StudioData> => {
  let storage: IndexedDbStorage
  try {
    storage = await IndexedDbStorage.open(STORE_DB)
    const state = (await storage.call('importState.get', { store: 'studio' })) as {
      done?: boolean
    } | null
    if (state?.done) return onNewData(storage)
    await storage.close()
  } catch (e) {
    return unopened(e)
  }
  const result = await withWebLock(OLD_DATA_LOCK, () => moveOrStay(o), { ifAvailable: true })
  if (result && 'store' in result) return result
  await holdOldData()
  return onOldData(
    result?.problem ?? {
      kind: 'other-tab',
      message:
        'Another Studio tab is still working on the old data. Close it, then retry: your data moves to the new storage once.',
    },
    result?.unsure,
  )
}

export const openStudioData = async (o: OpenStudioOptions = {}): Promise<StudioData> => {
  if (!webLocksAvailable()) {
    return onOldData(
      {
        kind: 'no-locks',
        message:
          'This browser has no Web Locks, so two tabs could write over each other: what is saved here is shown read-only.',
      },
      new Set(),
      true,
    )
  }
  const now = await withWebLock(MOVE_LOCK, () => decide(o), { ifAvailable: true })
  if (now) return now
  o.onStatus?.('Another Studio tab is opening your data…')
  return (await withWebLock(MOVE_LOCK, () => decide(o)))!
}

let opened: Promise<StudioData> | undefined
const listeners = new Set<(status: string) => void>()

const takeMoveNow = (): boolean => {
  try {
    const asked = sessionStorage.getItem(MOVE_NOW) !== null
    sessionStorage.removeItem(MOVE_NOW)
    return asked
  } catch {
    return false
  }
}

/** The page's data, opened once; `onStatus` hears what is being waited for. */
export const studioData = (onStatus: (status: string) => void): Promise<StudioData> => {
  listeners.add(onStatus)
  opened ??= openStudioData({
    assumeClosed: takeMoveNow(),
    onStatus: (s) => listeners.forEach((l) => l(s)),
  })
  return opened
}

/** The other tabs are closed: load again and move. */
export const moveNow = (): void => {
  try {
    sessionStorage.setItem(MOVE_NOW, '1')
  } catch {
    // the next load asks again
  }
  window.location.reload()
}
