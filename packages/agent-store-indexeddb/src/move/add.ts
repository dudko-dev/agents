// What a previous-release tab wrote into its old databases AFTER the move was complete - it had
// deleted everything there and went on - added to the new store. The move itself cannot be run
// again for this: it replaces what it wrote and takes away what the old side lost.
//
// Only additive: a record the store does not have is written as the move writes it; one the store
// holds as something else stays as it is, and the old record is kept whole beside it
// (`legacy.<db>.<store>`, `newer:<key>`), with every other file of its row. Nothing is replaced and
// nothing removed. The settings are not taken (localStorage is no database), nor what is made
// again by itself: the model lists and the search index.
//
// What was deleted in the store is not written back (`there.ts`: its tombstone), unless the old
// record says it was written after that (the same file made again at the same path). So nothing has
// to be remembered of an earlier call: one after a reload brings back nothing either.
import { webLocksAvailable, withWebLock } from '../locks.ts'
import type { IndexedDbStorage } from '../store.ts'
import { plain, unreadableIn } from './canonical.ts'
import type { Env, ParseSkill } from './handlers.ts'
import { carryKey, carryNamespace, kvPart } from './item.ts'
import { MOVE_LOCK } from './engine.ts'
import { STEPS } from './plan.ts'
import { MoveUnavailable } from './report.ts'
import { IdbSource } from './source.ts'
import { place, readCompleted } from './state.ts'
import { deletedIn, lacks } from './there.ts'

export interface AddOptions {
  /** The store whose move is complete. */
  backend: IndexedDbStorage
  parseSkill: ParseSkill
  /** The databases to add from, name to the version each is opened at (raised where higher). */
  versions: Readonly<Record<string, number>>
  /** What an earlier call looked at (its report's `seen`): only what is new or changed since. */
  seen?: AddSeen
  /** An old database's upgrade is held up by another connection. */
  onBlocked?: (database: string) => void
  /** Test knob. */
  lockName?: string
}

/** The records a call looked at, and what each was then. */
export type AddSeen = ReadonlyMap<string, string>

/** A record of an old store: `<database>.<store>` and its key, as text. */
export interface AddedRecord {
  store: string
  key: string
}

export interface AddReport {
  /** Records the store did not have, written now. */
  added: number
  /** Records the store holds as something else: kept whole beside it, `newer:<key>`. */
  aside: AddedRecord[]
  /** Records with a `Blob` that cannot be read: what is left is carried, none counted in `added`. */
  unreadable: (AddedRecord & { error: string })[]
  /** Records nothing was written for: they are in the old database only. */
  left: (AddedRecord & { why: string })[]
  /** For a later call (`AddOptions.seen`). */
  seen: AddSeen
}

export const NOT_ADDED = new Set(['agent-app-models', 'agent-app-knowledge'])

export const named = (store: string, key: IDBValidKey): AddedRecord => ({
  store,
  key: typeof key === 'string' ? key : JSON.stringify(plain(key as never)),
})

/** The time an old record says it was written at; NaN where it says none. */
const writtenAt = (value: unknown): number => {
  const record = value as { updatedAt?: unknown; createdAt?: unknown } | null
  return Number(record?.updatedAt ?? record?.createdAt ?? NaN)
}

/** Add what the databases of `versions` hold to a store whose move is complete (see above). */
export const addFromIdb = async (o: AddOptions): Promise<AddReport> => {
  if (!webLocksAvailable()) {
    throw new MoveUnavailable('this browser has no Web Locks: nothing is added')
  }
  return (await withWebLock(o.lockName ?? MOVE_LOCK, () => locked(o)))!
}

const locked = async (o: AddOptions): Promise<AddReport> => {
  if ((await readCompleted(o.backend)) === null) {
    throw new Error('the move is not complete: there is nothing to add to')
  }
  const deletedAt = await deletedIn(o.backend.databaseName)
  const source = await IdbSource.open(o.versions, { blocked: o.onBlocked })
  const seen = new Map<string, string>()
  const report: AddReport = { added: 0, aside: [], unreadable: [], left: [], seen }
  try {
    const env: Env = {
      backend: o.backend,
      sources: {
        store: (database, store) => (database in o.versions ? source.store(database, store) : null),
      },
      parseSkill: o.parseSkill,
    }
    for (const step of STEPS) {
      if (!(step.database in o.versions) || NOT_ADDED.has(step.database)) continue
      const { handler, reader } = step.make(env)
      if (reader === null) continue
      await handler.prepare()
      await handler.begin()
      const keptAside = new Set<string>()
      const parts: { key: IDBValidKey; of: string }[] = []
      const keep = async (key: IDBValidKey, value: unknown) => {
        await kvPart(
          o.backend,
          carryNamespace(step.name),
          carryKey(key, 'newer'),
          plain(value),
        ).apply()
        report.aside.push(named(step.name, key))
      }
      for (const key of await reader.keys()) {
        const value = await reader.get(key)
        const unreadable = unreadableIn(value)
        const item =
          unreadable === null
            ? await handler.plan(key, value)
            : handler.carryUnreadable(key, value, unreadable)
        if (item.partOf !== undefined) {
          parts.push({ key, of: place(item.partOf) })
          continue
        }
        if (unreadable !== null) {
          report.unreadable.push({ ...named(step.name, key), error: unreadable })
        }
        // The first part is the record; the rest is what the ports have no place for.
        const record = item.parts[0]
        if (!record) {
          report.left.push({ ...named(step.name, key), why: item.notes.join('; ') })
          continue
        }
        const at = `${step.name}\n${place(key)}`
        const digest = item.digest.toString()
        seen.set(at, digest)
        if (o.seen?.get(at) === digest) continue
        const gone = record.target && deletedAt(record.target)
        const lacking = await lacks(o.backend, record)
        // What was deleted is not written back, unless the old record was written after that. A row
        // that is there is not deleted, whatever a mark still waiting says of it (`full.ts`: made
        // again since). A transcript says no time of its own and keeps no tombstone: it is deleted
        // for as long as its chat is (a chat this call brought back, the chats being added first,
        // has it again), and rows of it still there get nothing kept beside them.
        const deleted =
          gone !== undefined &&
          (record.target!.kind === 'session'
            ? (await o.backend.call('chats.get', { id: record.target!.a })) === null
            : lacking && !(writtenAt(value) > gone))
        if (deleted) {
          report.left.push({ ...named(step.name, key), why: 'deleted in the new store since' })
          continue
        }
        const held = lacking ? null : await record.read()
        if (held === null) {
          await item.apply()
          await handler.flush()
          if (unreadable === null) report.added += 1
          continue
        }
        let same = held === record.digest
        for (const part of item.parts.slice(1)) same &&= (await part.read()) === part.digest
        if (same) continue
        await keep(key, value)
        keptAside.add(place(key))
      }
      // A row is made of several records: kept aside, it is kept with all of them.
      for (const part of parts) {
        if (keptAside.has(part.of)) await keep(part.key, await reader.get(part.key))
      }
    }
    source.check()
  } finally {
    source.close()
  }
  return report
}
