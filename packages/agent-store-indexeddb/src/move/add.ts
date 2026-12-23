// What a previous-release tab wrote into its old databases AFTER the move was complete - it had
// deleted everything there and went on - added to the new store. The move itself cannot be run
// again for this: it replaces what it wrote and takes away what the old side lost.
//
// Only additive: a record the store does not have is written as the move writes it; one the store
// holds as something else stays as it is, and the old record is kept whole beside it
// (`legacy.<db>.<store>`, `newer:<key>`). Nothing is replaced and nothing removed. The settings
// are not taken (localStorage is no database), nor what is made again by itself: the model lists
// and the search index.
import { webLocksAvailable, withWebLock } from '../locks.ts'
import type { StorageBackend } from '../ports.ts'
import { plain, unreadableIn } from './canonical.ts'
import type { Env, ParseSkill } from './handlers.ts'
import { carryKey, carryNamespace, kvPart } from './item.ts'
import { MOVE_LOCK } from './engine.ts'
import { STEPS } from './plan.ts'
import { MoveUnavailable } from './report.ts'
import { IdbSource } from './source.ts'
import { readCompleted } from './state.ts'

export interface AddOptions {
  /** The store whose move is complete. */
  backend: StorageBackend
  parseSkill: ParseSkill
  /** The databases to add from, name to the version each is opened at (raised where higher). */
  versions: Readonly<Record<string, number>>
  /** An old database's upgrade is held up by another connection. */
  onBlocked?: (database: string) => void
  /** Test knob. */
  lockName?: string
}

export interface AddReport {
  /** Records the store did not have. */
  added: number
  /** Records the store holds as something else: kept whole beside it. */
  aside: number
}

const NOT_ADDED = new Set(['agent-app-models', 'agent-app-knowledge'])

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
  const source = await IdbSource.open(o.versions, { blocked: o.onBlocked })
  const report: AddReport = { added: 0, aside: 0 }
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
      for (const key of await reader.keys()) {
        const value = await reader.get(key)
        const unreadable = unreadableIn(value)
        const item =
          unreadable === null
            ? await handler.plan(key, value)
            : handler.carryUnreadable(key, value, unreadable)
        // The first part is the record; the rest is what the ports have no place for.
        const record = item.parts[0]
        if (!record) continue
        const held = await record.read()
        if (held === null) {
          await item.apply()
          await handler.flush()
          report.added += 1
          continue
        }
        let same = held === record.digest
        for (const part of item.parts.slice(1)) same &&= (await part.read()) === part.digest
        if (same) continue
        await kvPart(
          o.backend,
          carryNamespace(step.name),
          carryKey(key, 'newer'),
          plain(value),
        ).apply()
        report.aside += 1
      }
    }
    source.check()
  } finally {
    source.close()
  }
  return report
}
