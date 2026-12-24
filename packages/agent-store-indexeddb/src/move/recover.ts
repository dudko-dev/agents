// The recovery pass, for a person whose new store lacks something the old databases still hold
// (they are never written to nor deleted by the move). It LISTS what is lacking and restores what
// is picked, never by itself; nothing that is there is replaced.
//
// What the person deleted is told from what was lost (`there.ts`): `deleted`. The settings, the
// model lists and the search index are not looked at (the first is no database, the others are made
// again).
//
// A deleted chat is one entry: its transcript went with it, has no entry of its own (a bare id says
// nothing) and comes back when the chat is picked.
import { webLocksAvailable, withWebLock } from '../locks.ts'
import type { IndexedDbStorage } from '../store.ts'
import { NOT_ADDED, named } from './add.ts'
import { plain, unreadableIn } from './canonical.ts'
import { MOVE_LOCK } from './engine.ts'
import type { Env, ParseSkill } from './handlers.ts'
import type { Item, Part, Target } from './item.ts'
import { deletedIn, lacks } from './there.ts'
import { OLD_DATABASES, STEPS } from './plan.ts'
import { MoveUnavailable } from './report.ts'
import { IdbSource } from './source.ts'
import { readCompleted } from './state.ts'

export interface RecoverOptions {
  /** The store whose move is complete. */
  backend: IndexedDbStorage
  parseSkill: ParseSkill
  /** The databases to look in (default: all the move reads, at the versions it raised them to). */
  versions?: Readonly<Record<string, number>>
  /** An old database's upgrade is held up by another connection. */
  onBlocked?: (database: string) => void
}

export interface Lacking {
  /** What to pick it by. */
  id: string
  /** `<database>.<store>` of the old record. */
  store: string
  /** The old record's key, as text. */
  key: string
  /** The message, where the chat is there and this message of it is not. */
  message?: string
  /** For the person to tell it by. */
  label: string
  /** The new store holds its tombstone: somebody deleted it, it was not lost. */
  deleted: boolean
}

export interface Restored {
  restored: string[]
  failed: { id: string; error: string }[]
}

/** Something the store lacks, with what writes it. */
interface Found {
  lacking: Lacking
  restore: () => Promise<void>
}

/** What a look hands out. */
interface Taker {
  /** An entry of the list. */
  entry: (found: Found) => Promise<void>
  /** No entry: the transcript of the deleted chat whose entry `chat` (`Lacking.id`) came before. */
  behind: (chat: string, transcript: Found) => Promise<void>
}

/** A label of an old record: what a person would know it by. */
const labelOf = (value: unknown, key: string): string => {
  const record = (value ?? {}) as Record<string, unknown>
  const said = [record.title, record.name, record.path, record.text].find(
    (v) => typeof v === 'string' && v !== '',
  )
  return typeof said === 'string' ? said.slice(0, 80) : key
}

const look = async (o: RecoverOptions, take: Taker): Promise<void> => {
  if ((await readCompleted(o.backend)) === null) {
    throw new Error('the move is not complete: the app moves what is lacking by itself')
  }
  const versions = o.versions ?? OLD_DATABASES
  const deletedAt = await deletedIn(o.backend.databaseName)
  const isDeleted = (t: Target) => deletedAt(t) !== undefined
  const source = await IdbSource.open(versions, { blocked: o.onBlocked })
  const env: Env = {
    backend: o.backend,
    sources: {
      store: (database, store) => (database in versions ? source.store(database, store) : null),
    },
    parseSkill: o.parseSkill,
  }
  const absent = (part: Part) => lacks(o.backend, part)
  const write = async (part: Part): Promise<void> => {
    if (!(await absent(part))) return
    try {
      await part.apply()
    } catch (error) {
      // A long transcript is written in several calls, and its beginning would read as there from
      // then on: none of it, so that it is listed again.
      if (part.target?.kind === 'session') {
        await o.backend.call('session.delete', { sessionId: part.target.a }).catch(() => {})
      }
      throw error
    }
  }
  // The entries of the deleted chats, by the chat's id in the store. The chats' step is the first.
  const deletedChats = new Map<string, string>()
  try {
    for (const step of STEPS) {
      if (!(step.database in versions) || NOT_ADDED.has(step.database)) continue
      const { handler, reader } = step.make(env)
      if (reader === null) continue
      await handler.prepare()
      await handler.begin()
      for (const key of await reader.keys()) {
        const value = await reader.get(key)
        const unreadable = unreadableIn(value)
        const item: Item =
          unreadable === null
            ? await handler.plan(key, value)
            : handler.carryUnreadable(key, value, unreadable)
        // A part of another record's row (a skill's files): that record stands for it.
        const main = item.partOf === undefined ? item.parts[0] : undefined
        if (!main) continue
        if (step.name === 'agent-app.sessions' && (plain(value) as unknown[]).length === 0) continue
        const of = named(step.name, key)
        const label = labelOf(value, of.key)
        if (await absent(main)) {
          const id = JSON.stringify([of.store, of.key])
          const deleted = main.target !== undefined && isDeleted(main.target)
          const found: Found = {
            lacking: { ...of, id, label, deleted },
            restore: async () => {
              for (const part of item.parts) await write(part)
              await handler.flush()
            },
          }
          const chat = main.target?.kind === 'session' ? deletedChats.get(main.target.a) : undefined
          if (chat !== undefined) {
            await take.behind(chat, found)
            continue
          }
          if (deleted && main.target?.kind === 'chats') deletedChats.set(main.target.a, id)
          await take.entry(found)
          continue
        }
        for (const piece of main.inner?.() ?? []) {
          if (!(await absent(piece.part))) continue
          const message = piece.part.target!.b!
          await take.entry({
            lacking: {
              ...of,
              id: JSON.stringify([of.store, of.key, message]),
              message,
              label: piece.label,
              deleted: isDeleted(piece.part.target!),
            },
            restore: piece.part.apply,
          })
        }
      }
    }
    source.check()
  } finally {
    source.close()
  }
}

const locked = <T>(run: () => Promise<T>): Promise<T> => {
  if (!webLocksAvailable()) {
    throw new MoveUnavailable('this browser has no Web Locks: nothing is recovered')
  }
  return withWebLock(MOVE_LOCK, run) as Promise<T>
}

/** What the old databases hold that the store lacks. Writes nothing. */
export const findLacking = (o: RecoverOptions): Promise<Lacking[]> =>
  locked(async () => {
    const lacking: Lacking[] = []
    await look(o, {
      entry: async (found) => void lacking.push(found.lacking),
      behind: async () => {},
    })
    return lacking
  })

/**
 * Writes the picked (`Lacking.id`) of what is lacking now, and with a deleted chat its transcript:
 * nothing else, and nothing over. A transcript that could not be written is in `failed` under the id
 * it is listed by from then on; its chat is back.
 */
export const restoreLacking = (o: RecoverOptions, ids: readonly string[]): Promise<Restored> =>
  locked(async () => {
    const picked = new Set(ids)
    const out: Restored = { restored: [], failed: [] }
    const write = async ({ lacking, restore }: Found): Promise<boolean> => {
      try {
        await restore()
        return true
      } catch (error) {
        out.failed.push({ id: lacking.id, error: String(error) })
        return false
      }
    }
    await look(o, {
      entry: async (found) => {
        if (!picked.delete(found.lacking.id)) return
        if (await write(found)) out.restored.push(found.lacking.id)
      },
      // After its chat, and only where that came back.
      behind: async (chat, transcript) => {
        if (out.restored.includes(chat)) await write(transcript)
      },
    })
    for (const id of picked) out.failed.push({ id, error: 'not lacking' })
    return out
  })
