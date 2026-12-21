// The one-time move from the nine old IndexedDB databases (and the localStorage keys) of the React
// app to the new store's ports, in a browser. The same design as the move of the Flutter app's old
// database (`packages/agent-flutter/lib/src/store/migration/engine.dart`):
//
// - READ ONLY on the old side: no record of an old database is ever written or deleted. The only
//   thing done to them is the version bump that shuts the previous release out (`source.ts`).
// - ONE STORE AT A TIME, a record at a time: one record's copy, a call of at most a few megabytes,
//   and the keys of the store being moved. Nothing is read twice at once.
// - RESUMABLE and IDEMPOTENT: after every few records (or every few megabytes) the place is saved
//   in the new store (`importState`: `idb:<store>`, the last key moved, `done`). A crash or a kill at
//   any point is picked up from the last place saved; a record moved again is written again as it
//   was (every write replaces by id), so the result is the same.
// - A STORE THAT IS DONE IS NOT TRUSTED until the whole move is complete: every start looks at every
//   old store again (a fingerprint: the count of its records and a hash of their content, kept with
//   the store's place), and a store that is not what was moved is moved again - and the rows THIS
//   move wrote for a record the old store has lost since are removed (it keeps a snapshot of the
//   rows it writes). No other row is ever removed: the ports are the app's, and a row nobody here
//   wrote is only told (a note), never touched.
// - CHECKED: when a store is moved, every record is planned again, read back from the new store, and
//   compared - the count and a hash of the content; and the rows each port lists are counted
//   against the rows the records should have made. A record that does not read back as it was is
//   written once more; if it still does not, the move fails with `MoveMismatch` and the store is
//   not marked done.
// - COMPLETE ONCE: the last thing written is `@complete`. After it the old data is not opened at
//   all (the host asks `isMoveComplete` first, and so does `moveFromIdb`): what the old databases
//   hold from then on is nobody's to move, and a previous-release tab that wrote there is shut out.
// - ONE MOVE AT A TIME: the whole run holds a Web Lock; a second tab waits (and says so,
//   `onWaiting`) and finds the stores done.
//
// Where each store goes: `handlers.ts`, `plan.ts`.
import { webLocksAvailable, withWebLock } from '../locks.ts'
import { sha256Hex } from '../sha256.ts'
import type { StorageBackend } from '../ports.ts'
import { asObject } from './backend.ts'
import { Tally, plain, sourceDigest } from './canonical.ts'
import type { Env, Handler, ParseSkill, Sources } from './handlers.ts'
import { Target, type Where } from './item.ts'
import { LOCAL_DATABASE, OLD_DATABASES, STEPS, type Step } from './plan.ts'
import {
  MoveMismatch,
  MoveUnavailable,
  alreadyDone,
  reconciled,
  type MoveReport,
  type RowCount,
  type StoreReport,
} from './report.ts'
import { IdbSource, LocalOldStore, type OldStore } from './source.ts'
import {
  MOVE_NAME,
  forEachSnapshotChunk,
  readCompleted,
  readMeta,
  writeCompleted,
  writeSnapshot,
  type StoreMeta,
} from './state.ts'
import { listGroup, listable, removeTarget, removeVectors } from './targets.ts'

/** The Web Lock the whole move holds. */
export const MOVE_LOCK = 'agent-app-move'

/** What the move tells a host while it goes. */
export interface MoveProgress {
  /** The old store being moved (`<database>.<store>`). */
  store: string
  /** Records of `store` moved so far in this run, of `total` in the store. */
  done: number
  total: number
}

export interface MoveHooks {
  /** Another tab holds the move: this one waits for it (and then finds the stores done). */
  onWaiting?: () => void
  /** An old database's upgrade is held up by another connection (a tab of an older build). */
  onBlocked?: (database: string) => void
  /** A connection to an old database was closed from outside: the move stops (resumable). */
  onDetached?: (database: string) => void
  onProgress?: (progress: MoveProgress) => void
}

export interface MoveOptions {
  /** The new store. */
  backend: StorageBackend
  /** The core's `parseSkillMarkdown` (a lesson and a skill are read as the core reads them). */
  parseSkill: ParseSkill
  /**
   * Called under the lock, before the old databases are touched: tell the other tabs of this
   * origin that the data is moving (the previous release's tabs that do not use an old database
   * are frozen by the notice: they must write nothing from now on).
   */
  freezeOldTabs?: () => void | Promise<void>
  hooks?: MoveHooks
  /** The localStorage to read the settings from (default: the page's). */
  localStorage?: Storage
  /** Test knobs. */
  versions?: Readonly<Record<string, number>>
  lockName?: string
  checkpointRecords?: number
  checkpointBytes?: number
}

/**
 * Move the old data to `backend`. Safe to call at every start: until the move is complete, every
 * old store is looked at again, a store that is not what was moved is moved again, and one that
 * was cut short goes on from where it was. Once it is complete, NOTHING of the old data is opened.
 *
 * The app must not write the new store before the move is complete (a row of its own with the id of
 * a record being moved is replaced by the record; any other row is left and told), and must not
 * write the old data after it.
 *
 * Throws `MoveMismatch` when a store does not read back as it was (nothing is marked done for it),
 * `MoveDetached` when a connection to an old database was lost, `MoveUnavailable` where the browser
 * has no Web Locks, and whatever the backend throws; all are resumable by calling it again.
 */
export const moveFromIdb = async (options: MoveOptions): Promise<MoveReport> => {
  const complete = await readCompleted(options.backend)
  if (complete !== null) return completeReport()
  if (!webLocksAvailable()) {
    throw new MoveUnavailable('this browser has no Web Locks: the move cannot be kept to one tab')
  }
  const name = options.lockName ?? MOVE_LOCK
  const body = (): Promise<MoveReport> => locked(options)
  let report = await withWebLock(name, body, { ifAvailable: true })
  if (report === null) {
    options.hooks?.onWaiting?.()
    report = await withWebLock(name, body)
  }
  return report!
}

const completeReport = (): MoveReport => ({
  stores: STEPS.map((s) => alreadyDone(s.name)),
  alreadyComplete: true,
  createdDatabases: [],
})

const locked = async (o: MoveOptions): Promise<MoveReport> => {
  // Another tab may have finished while this one waited for the lock.
  if ((await readCompleted(o.backend)) !== null) return completeReport()
  await o.freezeOldTabs?.()
  const source = await IdbSource.open(o.versions ?? OLD_DATABASES, {
    blocked: (db) => o.hooks?.onBlocked?.(db),
    detached: (db) => o.hooks?.onDetached?.(db),
  })
  try {
    const local = new LocalOldStore(o.localStorage ?? globalThis.localStorage, [
      'agent-app:settings',
      'agent-app:last-backup',
    ])
    const sources: Sources = {
      store: (database, store) =>
        database === LOCAL_DATABASE
          ? store === 'settings'
            ? local
            : null
          : source.store(database, store),
    }
    return await new Run(o, { backend: o.backend, sources, parseSkill: o.parseSkill }, source).run()
  } finally {
    source.close()
  }
}

// ---------------------------------------------------------------------------------------------

/** The place saved for a key: its kind and the key, so that no two keys share one. */
const place = (key: IDBValidKey): string =>
  typeof key === 'string'
    ? `s:${key}`
    : typeof key === 'number'
      ? `n:${key}`
      : `x:${JSON.stringify(plain(key))}`

/** Another run finished what this one was doing. */
class Superseded extends Error {
  constructor(why: string) {
    super(why)
    this.name = 'Superseded'
  }
}

/** What a store's records were planned and counted as, and the rows they stand for. */
class Scan {
  readonly fingerprint = new Tally()
  /** The rows the records make, by `Target.group`: each row as `Target.encode`. */
  readonly targets = new Map<string, Set<string>>()
  readonly ranks: (number | undefined)[] = []

  all(): Iterable<string> {
    const out: Iterable<string>[] = [...this.targets.values()]
    return out.flatMap((rows) => [...rows])
  }

  makes(t: Target): boolean {
    return this.targets.get(t.group)?.has(t.encode()) ?? false
  }

  add(t: Target): void {
    let rows = this.targets.get(t.group)
    if (!rows) this.targets.set(t.group, (rows = new Set()))
    rows.add(t.encode())
  }
}

class Check {
  readonly planned = new Tally()
  readonly target = new Tally()
  readonly bad: number[] = []
  readonly notes: string[] = []
  migrated = 0
  carried = 0
  kept = 0
}

const combineFingerprints = (fingerprints: Record<string, string>): string =>
  sha256Hex(
    new TextEncoder().encode(
      Object.entries(fingerprints)
        .map(([name, fp]) => `${name}=${fp}`)
        .join('\n'),
    ),
  )

class Run {
  readonly #o: MoveOptions
  readonly #env: Env
  readonly #source: IdbSource
  readonly #checkpointRecords: number
  readonly #checkpointBytes: number

  constructor(o: MoveOptions, env: Env, source: IdbSource) {
    this.#o = o
    this.#env = env
    this.#source = source
    this.#checkpointRecords = o.checkpointRecords ?? 25
    this.#checkpointBytes = o.checkpointBytes ?? 8 * 1024 * 1024
  }

  get #backend(): StorageBackend {
    return this.#env.backend
  }

  #state = (step: Step): string => `${MOVE_NAME}:${step.name}`

  async run(): Promise<MoveReport> {
    const reports: StoreReport[] = []
    const fingerprints: Record<string, string> = {}
    try {
      for (const step of STEPS) reports.push(await this.#store(step, reports, fingerprints))
      await this.#guard(null)
    } catch (e) {
      // Another run finished: it wrote what there is to write, and so does not this one.
      if (!(e instanceof Superseded)) throw e
      const rest = STEPS.slice(reports.length).map((s, i) =>
        alreadyDone(s.name, i === 0 ? [e.message] : []),
      )
      // Every store was done: it was the last look before the marker that found the other one.
      if (rest.length === 0 && reports.length > 0) {
        const last = reports[reports.length - 1]!
        reports[reports.length - 1] = { ...last, notes: [...last.notes, e.message] }
      }
      return {
        stores: [...reports, ...rest],
        alreadyComplete: false,
        createdDatabases: [...this.#source.created],
      }
    }
    await writeCompleted(this.#backend, { fingerprint: combineFingerprints(fingerprints) })
    return { stores: reports, alreadyComplete: false, createdDatabases: [...this.#source.created] }
  }

  /**
   * Stop (by `Superseded`) when another run finished the move - or, given `step`, that store -
   * while this one was at it; or (by `MoveDetached`) when a connection to an old database was lost.
   */
  async #guard(step: Step | null): Promise<void> {
    this.#source.check()
    if ((await readCompleted(this.#backend)) !== null) {
      throw new Superseded('another move completed while this one was moving the old data')
    }
    if (step === null) return
    const s = asObject(await this.#backend.call('importState.get', { store: this.#state(step) }))
    if (s?.done === true) {
      throw new Superseded(`another move finished "${step.name}" while this one was moving it`)
    }
  }

  async #fingerprintOf(reader: OldStore | null, keys: IDBValidKey[]): Promise<string> {
    const tally = new Tally()
    for (const key of keys) tally.addDigest(sourceDigest(key, await reader!.get(key)))
    return `${tally}`
  }

  async #store(
    step: Step,
    before: StoreReport[],
    fingerprints: Record<string, string>,
  ): Promise<StoreReport> {
    // Another run may have completed the move since the last store: nothing more is read.
    await this.#guard(null)
    const { handler, reader } = step.make(this.#env)
    const state = this.#state(step)
    const saved = asObject(await this.#backend.call('importState.get', { store: state }))
    const meta = await readMeta(this.#backend, step.name)
    const keys = reader === null ? [] : await reader.keys()

    // A store that is done is the old store as it was when it was moved, or it is moved again.
    const notes: string[] = []
    if (saved?.done === true && meta !== null) {
      const now = await this.#fingerprintOf(reader, keys)
      if (now === meta.fingerprint) {
        fingerprints[step.name] = now
        return alreadyDone(step.name)
      }
      notes.push('the old store changed after it was moved: moved again')
    }

    await handler.prepare()
    const scan = await this.#scan(reader, keys, handler)
    const fingerprint = `${scan.fingerprint}`
    fingerprints[step.name] = fingerprint

    // The order records are written in: by key, or - for the files - by the old modified time, so
    // that the new store's sequence numbers keep that order ("newest first" lists stay sensible).
    const at = keys.map((_, i) => i)
    if (handler.order) {
      at.sort((a, b) => (scan.ranks[a] ?? 0) - (scan.ranks[b] ?? 0) || a - b)
    }
    const ordered = at.map((i) => keys[i]!)

    // The same old store as the rows written so far were planned from: go on where it stopped.
    // Otherwise (never moved, or changed) start over, and take away the rows an earlier run of THIS
    // move wrote for a record the old store has lost - those, and no other.
    const same = meta !== null && meta.fingerprint === fingerprint
    let removed = 0
    if (!same) {
      await this.#guard(null)
      if (saved !== null) {
        await this.#backend.call('importState.set', { store: state, lastKey: null, done: false })
      }
      if (meta !== null) removed += await this.#removeStale(step, scan, meta)
      await writeSnapshot(this.#backend, step.name, scan.all(), { fingerprint, previous: meta })
    }
    await handler.begin()

    // Where the last run stopped: the first key after the one saved.
    let from = 0
    const lastKey = same ? saved?.lastKey : null
    if (typeof lastKey === 'string') {
      const found = ordered.findIndex((k) => place(k) === lastKey)
      from = found < 0 ? 0 : found + 1
    }

    await this.#write(step, reader, ordered, handler, range(from, ordered.length), {
      saveAs: state,
      progress: true,
    })

    // The check: every record planned again, read back, compared.
    let check = await this.#reconcile(reader, ordered, handler)
    let rewritten = 0
    if (check.bad.length > 0) {
      rewritten = check.bad.length
      await this.#write(step, reader, ordered, handler, check.bad, {})
      check = await this.#reconcile(reader, ordered, handler)
    }
    // The rows each port lists, counted apart from the records read back.
    const rows = await this.#rows(scan)

    const report: StoreReport = {
      store: step.name,
      outcome: 'migrated',
      records: keys.length,
      migrated: check.migrated,
      carried: check.carried,
      kept: check.kept,
      sourceCount: check.planned.count,
      targetCount: check.target.count,
      sourceHash: check.planned.hash,
      targetHash: check.target.hash,
      rewritten,
      removed,
      rows,
      notes: [
        ...notes,
        ...check.notes,
        ...Object.entries(rows)
          .filter(([, r]) => r.others > 0)
          .map(
            ([group, r]) =>
              `the "${group}" rows hold ${r.others} more than this store made: not written by this move, they are left as they are`,
          ),
      ],
    }
    if (!reconciled(report)) {
      throw new MoveMismatch({
        stores: [...before, report],
        alreadyComplete: false,
        createdDatabases: [...this.#source.created],
      })
    }
    await this.#guard(step)
    await this.#backend.call('importState.set', {
      store: state,
      lastKey: ordered.length === 0 ? null : place(ordered[ordered.length - 1]!),
      done: true,
    })
    return report
  }

  /** Plan every record: the fingerprint of the old store and the rows its records make. */
  async #scan(reader: OldStore | null, keys: IDBValidKey[], handler: Handler): Promise<Scan> {
    const scan = new Scan()
    for (const key of keys) {
      const value = await reader!.get(key)
      scan.fingerprint.addDigest(sourceDigest(key, value))
      const item = await handler.plan(key, value)
      for (const part of item.parts) if (part.target) scan.add(part.target)
      scan.ranks.push(handler.order?.(key, value))
    }
    return scan
  }

  /**
   * Remove the rows the snapshot of the last run names and this run's records do not make: what
   * that run wrote for a record the old store has lost since. Never a row the snapshot does not
   * name (see the top). Looks, every few rows, at whether another run finished the store.
   */
  async #removeStale(step: Step, scan: Scan, meta: StoreMeta): Promise<number> {
    let removed = 0
    let tried = 0
    const vectors = new Set<string>()
    await forEachSnapshotChunk(this.#backend, step.name, meta, async (chunk) => {
      for (const encoded of chunk) {
        const t = Target.decode(encoded)
        if (scan.makes(t)) continue
        if (tried++ % this.#checkpointRecords === 0) await this.#guard(step)
        if (t.kind === 'vectors') {
          vectors.add(t.a)
        } else {
          await removeTarget(this.#backend, t)
          removed += 1
        }
      }
    })
    if (vectors.size > 0) {
      await this.#guard(step)
      removed += await removeVectors(this.#backend, vectors)
    }
    return removed
  }

  /**
   * Write the records at `indexes` of `keys`, a record at a time. At every checkpoint (after so
   * many records or bytes): see that no other run finished this store, write what the handler held
   * back and - given `saveAs` - save the place.
   */
  async #write(
    step: Step,
    reader: OldStore | null,
    keys: IDBValidKey[],
    handler: Handler,
    indexes: number[],
    o: { saveAs?: string; progress?: boolean },
  ): Promise<void> {
    let since = 0
    let bytes = 0
    let last: IDBValidKey | undefined
    const checkpoint = async (): Promise<void> => {
      await this.#guard(step)
      await handler.flush()
      // Nothing moved since the place was last saved: it says it already.
      if (o.saveAs === undefined || last === undefined || since === 0) return
      await this.#backend.call('importState.set', {
        store: o.saveAs,
        lastKey: place(last),
        done: false,
      })
      since = 0
      bytes = 0
    }

    let n = 0
    for (const i of indexes) {
      if (n === 0) await this.#guard(step)
      const key = keys[i]!
      const item = await handler.plan(key, await reader!.get(key))
      await item.apply()
      last = key
      n += 1
      since += 1
      bytes += item.bytes
      if (o.progress) {
        this.#o.hooks?.onProgress?.({ store: step.name, done: n, total: indexes.length })
      }
      if (since >= this.#checkpointRecords || bytes >= this.#checkpointBytes) {
        await checkpoint()
        since = 0
        bytes = 0
      }
    }
    await checkpoint()
  }

  /** Plan every record, read it back, compare. */
  async #reconcile(reader: OldStore | null, keys: IDBValidKey[], handler: Handler): Promise<Check> {
    await handler.prepareVerify()
    const check = new Check()
    let moreNotes = 0
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i]!
      const item = await handler.plan(key, await reader!.get(key))
      for (const n of item.notes) {
        if (check.notes.length < 20) {
          if (!check.notes.includes(n)) check.notes.push(n)
        } else if (!check.notes.includes(n)) {
          moreNotes += 1
        }
      }
      const where: Where = item.where
      if (where === 'kept') {
        check.kept += 1
        continue
      }
      if (where === 'migrated') check.migrated += 1
      else check.carried += 1
      const planned = item.digest
      check.planned.addDigest(planned)
      const back = await item.read()
      if (back !== null && back === planned) check.target.addDigest(back)
      else check.bad.push(i)
    }
    if (moreNotes > 0) check.notes.push(`... and ${moreNotes} more notes`)
    return check
  }

  /**
   * The rows each port lists against the rows the records make: those of the records that are
   * there, and those that are not the records' (the app's): counted, told, never removed. Only for
   * the ports that can be listed.
   */
  async #rows(scan: Scan): Promise<Record<string, RowCount>> {
    const rows: Record<string, RowCount> = {}
    for (const [group, wanted] of scan.targets) {
      if (!listable(group)) continue
      let found = 0
      let others = 0
      await listGroup(this.#backend, group, (t) => {
        if (wanted.has(t.encode())) found += 1
        else others += 1
      })
      rows[group] = { expected: wanted.size, found, others }
    }
    return rows
  }
}

const range = (from: number, to: number): number[] => {
  const out: number[] = []
  for (let i = from; i < to; i += 1) out.push(i)
  return out
}
