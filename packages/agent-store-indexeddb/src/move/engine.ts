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
// - THE LAST LOOK: the version bump shuts the previous release out of every database it opens at
//   a version, but not out of what it opens WITHOUT one (`indexedDB.open(name)` opens whatever
//   version there is - the bumped one) nor out of the localStorage keys. So before `@complete` every
//   old store and both keys are fingerprinted once more, under the lock; a store that is not what
//   was moved is moved again, and the look is repeated, at most `MOVE_LOOKS` times. A move that is
//   still being changed then is NOT complete (`MoveUnsettled`): it is never marked complete over
//   data it has not seen. What is written after the last look and before the marker (the time the
//   look took) is not seen: it stays in the old databases, which are never deleted.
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
import { Tally, plain, sourceDigest, unreadableIn } from './canonical.ts'
import type { Env, Handler, ParseSkill, Sources } from './handlers.ts'
import { Target, type Item, type Where } from './item.ts'
import { LOCAL_DATABASE, OLD_DATABASES, STEPS, type Step } from './plan.ts'
import {
  MoveIncomplete,
  MoveMismatch,
  MoveUnavailable,
  MoveUnsettled,
  UNREADABLE_LISTED,
  alreadyDone,
  reconciled,
  unreadableOf,
  type MoveReport,
  type RowCount,
  type StoreReport,
  type UnreadableKey,
} from './report.ts'
import { IdbSource, LocalOldStore, type OldStore } from './source.ts'
import {
  MOVE_NAME,
  forEachSnapshotChunk,
  readCompleted,
  place,
  readMeta,
  writeCompleted,
  writeSnapshot,
  type StoreMeta,
} from './state.ts'
import { forgetModel, listGroup, listable, removeTarget, removeVectors } from './targets.ts'
import { MoveNoRoom, checkRoom, isOutOfRoom, type StorageEstimateLike } from './room.ts'
import { Work, type Weights } from './work.ts'

/** The Web Lock the whole move holds. */
export const MOVE_LOCK = 'agent-app-move'

/** How many times the last look may be made before the move gives up on a store that keeps changing. */
export const MOVE_LOOKS = 4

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
  /** The upgrade that was held up has gone through. */
  onUnblocked?: (database: string) => void
  /** A connection to an old database was closed from outside: the move stops (resumable). */
  onDetached?: (database: string) => void
  onProgress?: (progress: MoveProgress) => void
  /**
   * How much of the whole move's work is done, 0 to 1, over all its passes - for a progress bar
   * (`onProgress` counts the records written of one store). It never goes back, and is 1 only once
   * the move is complete.
   */
  onWork?: (fraction: number) => void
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
  /** Test knob: how many times the last look may be made (`MOVE_LOOKS`). */
  looks?: number
  /**
   * What the browser says is free (default `navigator.storage.estimate()`): before the old databases
   * are bumped, at least twice what they hold must be (`room.ts`), or the move does not start
   * (`MoveNoRoom`: `noRoom`, and `noEstimate` where the browser cannot say).
   */
  estimate?: () => Promise<StorageEstimateLike | undefined>
  /**
   * Remove the whole new store - close it and delete its database - when its incomplete copy is in
   * the way: the space it takes must go back to the device so that a move can fit, or so that the
   * app, on the old data it falls back to, can save. Called (at most once for each of the two
   * cases, and never when `@complete` is there or cannot be read, which is looked at again right
   * before) in two cases:
   *
   * - a move that RAN OUT of room part way (`discard('ranOut')`): called after it stopped, before
   *   `MoveNoRoom` (`ranOut`, `discarded: true`) is thrown; what it answers is not used: the call ends;
   * - a RESUMED move whose check of room refused (`noRoom`) while a copy is there (`discard('noRoom')`): called, and then
   *   the room is estimated once more against the whole old data (the copy is gone). Where it fits,
   *   the move goes on in the same call from nothing - if `discard` answered the new, empty
   *   backend to move into (`MoveReport.restarted`); an answer of nothing ends the call with
   *   `MoveNoRoom` (`noRoom`, `discarded: true`) and the host calls again. Where it still does not
   *   fit, the same error.
   *
   * It runs under the move's Web Lock, so it is given `discardTimeoutMs` (10 s) to finish: after
   * that the call fails as if there were no `discard` (`discarded: false`) and the copy stays.
   * Without `discard` the move keeps what it moved and a later call goes on from there.
   * Only a host that has written nothing of its own to the new store (the move is not complete:
   * the app does not write there) may give it.
   */
  discard?: (why: 'noRoom' | 'ranOut') => Promise<StorageBackend | void>
  /** How long `discard` may take (default 10 000 ms). */
  discardTimeoutMs?: number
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
 * Returns only when the move IS complete (the marker is written - by this run or by another): it
 * throws `MoveMismatch` when a store does not read back as it was (nothing is marked done for it),
 * `MoveUnsettled` when the old data was still changing at the last look, `MoveIncomplete` when
 * another move was at the same stores and left the whole unfinished, `MoveDetached` when a
 * connection to an old database was lost, `MoveUnavailable` where the browser has no Web Locks, and
 * whatever the backend throws; all are resumable by calling it again.
 */
export const moveFromIdb = async (given: MoveOptions): Promise<MoveReport> => {
  // `backend` may be replaced for the rest of the call (a `discard` that answers a fresh one).
  const options: MoveOptions = { ...given }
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
  // Never an answer as if complete when it is not (another move finished a store this one was at,
  // and no marker is there).
  if (!report!.alreadyComplete && (await readCompleted(options.backend)) === null) {
    throw new MoveIncomplete(report!)
  }
  return report!
}

const completeReport = (): MoveReport => ({
  stores: STEPS.map((s) => alreadyDone(s.name)),
  alreadyComplete: true,
  restarted: false,
  createdDatabases: [],
  unreadable: { total: 0, keys: [] },
})

/** How long `discard` has, by default. */
const DISCARD_MS = 10_000

/**
 * What a move has already done to the new store, from its own places: which steps are saved as done
 * (what `Run.#store` trusts), and whether any step was started at all - a copy is there.
 */
const progressOf = async (backend: StorageBackend): Promise<{ started: boolean; left: Step[] }> => {
  let started = false
  const left: Step[] = []
  for (const step of STEPS) {
    const saved = asObject(
      await backend.call('importState.get', { store: `${MOVE_NAME}:${step.name}` }),
    )
    const meta = await readMeta(backend, step.name)
    if (saved !== null || meta !== null) started = true
    if (!(saved?.done === true && meta !== null)) left.push(step)
  }
  return { started, left }
}

/**
 * Remove the incomplete copy by the host's `discard`: null when it was not removed (none given, the
 * marker is there or cannot be read - looked at again right before, a store that may be complete is
 * never removed -, it threw, or it did not finish in time); else what it answered (the new backend
 * to go on with, or nothing).
 */
const discardCopy = async (
  o: MoveOptions,
  why: 'noRoom' | 'ranOut',
): Promise<{ backend?: StorageBackend } | null> => {
  if (!o.discard) return null
  try {
    if ((await readCompleted(o.backend)) !== null) return null
  } catch {
    return null
  }
  const limit = o.discardTimeoutMs ?? DISCARD_MS
  const discard = o.discard
  const running = (async () => discard(why))()
  // A discard that outlives its time is left to end (or fail) by itself: nothing waits for it.
  running.catch(() => {})
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => resolve('late'), limit)
  })
  try {
    const out = await Promise.race([running, late])
    if (out === 'late') return null
    const fresh = out as { call?: unknown } | undefined
    return typeof fresh?.call === 'function' ? { backend: fresh as StorageBackend } : {}
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/** The same refusal, said after the incomplete copy was removed. */
const afterDiscard = (e: MoveNoRoom): MoveNoRoom =>
  new MoveNoRoom(e.reason, {
    measured: e.measured,
    ...(e.needed === null ? {} : { needed: e.needed }),
    ...(e.free === null ? {} : { free: e.free }),
    discarded: true,
    cause: e.cause,
  })

const locked = async (o: MoveOptions): Promise<MoveReport> => {
  // Another tab may have finished while this one waited for the lock.
  if ((await readCompleted(o.backend)) !== null) return completeReport()
  // Room for the copy - BEFORE anything is changed, the freeze and the bump included.
  let measured: number
  let restarted = false
  const weights: Weights = new Map()
  try {
    measured = await checkRoom({ estimate: o.estimate, weights })
  } catch (refused) {
    if (!(refused instanceof MoveNoRoom) || refused.reason !== 'noRoom') throw refused
    // Refused for the whole. A move that is RESUMED needs twice what is still to move, not the whole
    // again: what it moved is in `usage` already. (Read only now: a move that fits asks no more.)
    const progress = await progressOf(o.backend)
    if (!progress.started) throw refused
    try {
      measured = await checkRoom({ estimate: o.estimate, steps: progress.left })
    } catch (still) {
      if (!(still instanceof MoveNoRoom) || still.reason !== 'noRoom') throw still
      // Refused even so, with a copy in the way: remove it (once for this call), and ask again for
      // the whole.
      const gone = await discardCopy(o, 'noRoom')
      if (gone === null) throw still
      // Nothing to go on with (the host answered no new backend): the next call starts clean.
      if (gone.backend === undefined) throw afterDiscard(still)
      o.backend = gone.backend
      try {
        measured = await checkRoom({ estimate: o.estimate })
      } catch (again) {
        throw again instanceof MoveNoRoom ? afterDiscard(again) : again
      }
      restarted = true
    }
  }
  await o.freezeOldTabs?.()
  const source = await IdbSource.open(o.versions ?? OLD_DATABASES, {
    blocked: (db) => o.hooks?.onBlocked?.(db),
    unblocked: (db) => o.hooks?.onUnblocked?.(db),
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
    const report = await new Run(
      o,
      { backend: o.backend, sources, parseSkill: o.parseSkill },
      source,
      new Work(weights, o.hooks?.onWork),
    ).run()
    return restarted ? { ...report, restarted } : report
  } catch (e) {
    if (!isOutOfRoom(e)) throw e
    // Out of room part way: what was moved takes space the app will need on the old data.
    source.close()
    // Not removed (none given, held back, failed, too slow): said so (`discarded: false`), and the
    // move stays resumable.
    const discarded = (await discardCopy(o, 'ranOut')) !== null
    throw new MoveNoRoom('ranOut', { measured, discarded, cause: e })
  } finally {
    source.close()
  }
}

// ---------------------------------------------------------------------------------------------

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
  /** The records read whole, and the places of the others (`StoreMeta.whole`). */
  readonly whole = new Tally()
  readonly unread: string[] = []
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
  unreadable = 0
  readonly unreadableKeys: UnreadableKey[] = []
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
  readonly #work: Work
  readonly #checkpointRecords: number
  readonly #checkpointBytes: number

  constructor(o: MoveOptions, env: Env, source: IdbSource, work: Work) {
    this.#work = work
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
    const reports = new Map<string, StoreReport>()
    const fingerprints: Record<string, string> = {}
    // What has been reported so far, in the order of the steps.
    const soFar = (): StoreReport[] =>
      STEPS.flatMap((step) => {
        const r = reports.get(step.name)
        return r ? [r] : []
      })
    const made = (): MoveReport => ({
      stores: soFar(),
      alreadyComplete: false,
      restarted: false,
      createdDatabases: [...this.#source.created],
      unreadable: unreadableOf(soFar()),
    })
    try {
      for (const step of STEPS)
        reports.set(step.name, await this.#store(step, soFar(), fingerprints))
      // The last look (see the top): the old data as it is NOW, against what was moved.
      const looks = this.#o.looks ?? MOVE_LOOKS
      for (let look = 1; ; look += 1) {
        await this.#guard(null)
        const changed = await this.#changed(fingerprints)
        if (changed.length === 0) break
        if (look >= looks) {
          throw new MoveUnsettled(
            made(),
            changed.map((s) => s.name),
            look,
          )
        }
        for (const step of changed) {
          const again = await this.#store(step, soFar(), fingerprints)
          reports.set(step.name, again)
        }
      }
      await this.#guard(null)
    } catch (e) {
      // Another run finished: it wrote what there is to write, and so does not this one.
      if (!(e instanceof Superseded)) throw e
      const left = STEPS.filter((s) => !reports.has(s.name))
      const rest = left.map((s, i) => alreadyDone(s.name, i === 0 ? [e.message] : []))
      // Every store was done: it was the last look before the marker that found the other one.
      if (rest.length === 0 && reports.size > 0) {
        const lastStep = STEPS[STEPS.length - 1]!
        const last = reports.get(lastStep.name)!
        reports.set(lastStep.name, { ...last, notes: [...last.notes, e.message] })
      }
      const byStep = (name: string): StoreReport =>
        reports.get(name) ?? rest.find((r) => r.store === name)!
      return { ...made(), stores: STEPS.map((s) => byStep(s.name)) }
    }
    await writeCompleted(this.#backend, { fingerprint: combineFingerprints(fingerprints) })
    this.#work.finished()
    return made()
  }

  /** The steps whose old store is not what it was when the step was moved (or last looked at). */
  async #changed(fingerprints: Record<string, string>): Promise<Step[]> {
    const changed: Step[] = []
    for (const step of STEPS) {
      const { reader } = step.make(this.#env)
      const keys = reader === null ? [] : await reader.keys()
      const now = await this.#fingerprintOf(reader, keys, (key) =>
        this.#work.did(step.name, 'look', [key]),
      )
      if (now !== fingerprints[step.name]) changed.push(step)
    }
    return changed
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

  async #fingerprintOf(
    reader: OldStore | null,
    keys: IDBValidKey[],
    did: (key: IDBValidKey) => void,
  ): Promise<string> {
    const tally = new Tally()
    for (const key of keys) {
      tally.addDigest(await sourceDigest(key, await reader!.get(key)))
      did(key)
    }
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
      const now = await this.#fingerprintOf(reader, keys, (key) =>
        this.#work.did(step.name, 'plan', [key]),
      )
      if (now === meta.fingerprint) {
        fingerprints[step.name] = now
        this.#work.did(step.name, 'write', keys)
        this.#work.did(step.name, 'check', keys)
        return alreadyDone(step.name)
      }
      notes.push('the old store changed after it was moved: moved again')
    }

    await handler.prepare()
    const scan = await this.#scan(step, reader, keys, handler)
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
      await writeSnapshot(this.#backend, step.name, scan.all(), {
        fingerprint,
        whole: `${scan.whole}`,
        unread: scan.unread,
        previous: meta,
      })
    }
    await handler.begin()

    // Where the last run stopped: the first key after the one saved.
    let from = 0
    const lastKey = same ? saved?.lastKey : null
    if (typeof lastKey === 'string') {
      const found = ordered.findIndex((k) => place(k) === lastKey)
      from = found < 0 ? 0 : found + 1
    }

    this.#work.did(step.name, 'write', ordered.slice(0, from))
    await this.#write(step, reader, ordered, handler, range(from, ordered.length), {
      saveAs: state,
      progress: true,
    })

    // The check: every record planned again, read back, compared.
    let check = await this.#reconcile(reader, ordered, handler, (key) =>
      this.#work.did(step.name, 'check', [key]),
    )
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
      unreadable: check.unreadable,
      unreadableKeys: check.unreadableKeys,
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
      const stores = [...before, report]
      throw new MoveMismatch({
        stores,
        alreadyComplete: false,
        restarted: false,
        createdDatabases: [...this.#source.created],
        unreadable: unreadableOf(stores),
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

  /**
   * The plan of one record: the handler's - except for a record with a `Blob` whose bytes could not
   * be read (`materialize`), which only carrying keeps whole (`unreadable:<key>`). One record's own
   * bytes are all this ever covers: a failing transaction, store or database still fails the move.
   */
  async #plan(handler: Handler, key: IDBValidKey, value: unknown): Promise<Item> {
    const error = unreadableIn(value)
    return error === null ? handler.plan(key, value) : handler.carryUnreadable(key, value, error)
  }

  /** Plan every record: the fingerprint of the old store and the rows its records make. */
  async #scan(
    step: Step,
    reader: OldStore | null,
    keys: IDBValidKey[],
    handler: Handler,
  ): Promise<Scan> {
    const scan = new Scan()
    for (const key of keys) {
      const value = await reader!.get(key)
      const digest = await sourceDigest(key, value)
      scan.fingerprint.addDigest(digest)
      if (unreadableIn(value) === null) scan.whole.addDigest(digest)
      else scan.unread.push(place(key))
      const item = await this.#plan(handler, key, value)
      for (const part of item.parts) if (part.target) scan.add(part.target)
      scan.ranks.push(handler.order?.(key, value))
      this.#work.did(step.name, 'plan', [key])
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
    let model: string | undefined
    await forEachSnapshotChunk(this.#backend, step.name, meta, async (chunk) => {
      for (const encoded of chunk) {
        const t = Target.decode(encoded)
        if (scan.makes(t)) continue
        if (tried++ % this.#checkpointRecords === 0) await this.#guard(step)
        if (t.kind === 'vectors') {
          vectors.add(t.a)
        } else if (t.kind === 'vectorsModel') {
          model = t.a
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
    // After the vectors: the name goes only when none of them is left. It is no row: not counted.
    if (model !== undefined) {
      await this.#guard(step)
      await forgetModel(this.#backend, model)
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
      const item = await this.#plan(handler, key, await reader!.get(key))
      await item.apply()
      last = key
      n += 1
      since += 1
      bytes += item.bytes
      if (o.progress) {
        this.#o.hooks?.onProgress?.({ store: step.name, done: n, total: indexes.length })
        this.#work.did(step.name, 'write', [key])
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
  async #reconcile(
    reader: OldStore | null,
    keys: IDBValidKey[],
    handler: Handler,
    did?: (key: IDBValidKey) => void,
  ): Promise<Check> {
    await handler.prepareVerify()
    const check = new Check()
    let moreNotes = 0
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i]!
      const value = await reader!.get(key)
      const item = await this.#plan(handler, key, value)
      did?.(key)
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
      if (item.unreadable) {
        check.unreadable += 1
        if (check.unreadableKeys.length < UNREADABLE_LISTED) {
          check.unreadableKeys.push({
            key: typeof key === 'string' ? key : JSON.stringify(plain(key as never)),
            error: unreadableIn(value) ?? 'unreadable',
          })
        }
      }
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
