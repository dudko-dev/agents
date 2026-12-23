// The recovery pass, for a person whose new store lacks something the old databases still hold
// (they are never written to nor deleted by the move). It LISTS what is lacking and restores what
// is picked, never by itself; nothing that is there is replaced.
//
// A row the person deleted keeps a tombstone until it is purged, so a delete is told from a loss:
// `deleted`. The sessions' transcripts have no tombstones: one whose chat (the same id) is deleted
// reads as deleted, any other that is gone as lost. The settings, the model lists and the search
// index are not looked at (the first is no database, the others are made again).
import { webLocksAvailable, withWebLock } from '../locks.ts'
import type { IndexedDbStorage } from '../store.ts'
import { NOT_ADDED, named } from './add.ts'
import { readAllPages } from './backend.ts'
import { plain, unreadableIn } from './canonical.ts'
import { MOVE_LOCK } from './engine.ts'
import type { Env, ParseSkill } from './handlers.ts'
import type { Item, Part, Target } from './item.ts'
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

/** The tables whose rows keep a tombstone, with the columns a `Target` names them by. */
const TOMBSTONED: Readonly<Record<string, { table: string; a: string; b?: string }>> = {
  chats: { table: 'chats', a: 'id' },
  messages: { table: 'messages', a: 'chat_id', b: 'msg_id' },
  runs: { table: 'runs', a: 'run_id' },
  files: { table: 'files', a: 'ns', b: 'path' },
  kv: { table: 'kv', a: 'ns', b: 'key' },
  lessons: { table: 'lessons', a: 'id' },
  skills: { table: 'skills', a: 'id' },
  memory: { table: 'memory_facts', a: 'id' },
}

const rowName = (kind: string, a: unknown, b: unknown): string =>
  JSON.stringify([kind, a, b ?? null])

/** Every row of the store that is a tombstone, read as it is: no operation of the ports says. */
const tombstones = async (databaseName: string): Promise<Set<string>> => {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(databaseName)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  db.onversionchange = () => db.close()
  const found = new Set<string>()
  try {
    for (const [kind, { table, a, b }] of Object.entries(TOMBSTONED)) {
      await new Promise<void>((resolve, reject) => {
        const req = db.transaction(table, 'readonly').objectStore(table).openCursor()
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const cursor = req.result
          if (!cursor) return resolve()
          const row = cursor.value as Record<string, unknown>
          if (row.deleted_at != null) found.add(rowName(kind, row[a], b && row[b]))
          cursor.continue()
        }
      })
    }
  } finally {
    db.close()
  }
  return found
}

/** Something the store lacks, with what writes it. */
interface Found {
  lacking: Lacking
  restore: () => Promise<void>
}

/** A label of an old record: what a person would know it by. */
const labelOf = (value: unknown, key: string): string => {
  const record = (value ?? {}) as Record<string, unknown>
  const said = [record.title, record.name, record.path, record.text].find(
    (v) => typeof v === 'string' && v !== '',
  )
  return typeof said === 'string' ? said.slice(0, 80) : key
}

const look = async (o: RecoverOptions, take: (found: Found) => Promise<void>): Promise<void> => {
  if ((await readCompleted(o.backend)) === null) {
    throw new Error('the move is not complete: the app moves what is lacking by itself')
  }
  const versions = o.versions ?? OLD_DATABASES
  const deleted = await tombstones(o.backend.databaseName)
  const isDeleted = (t: Target) =>
    t.kind === 'session'
      ? deleted.has(rowName('chats', t.a, undefined))
      : deleted.has(rowName(t.kind, t.a, t.b))
  const source = await IdbSource.open(versions, { blocked: o.onBlocked })
  const env: Env = {
    backend: o.backend,
    sources: {
      store: (database, store) => (database in versions ? source.store(database, store) : null),
    },
    parseSkill: o.parseSkill,
  }
  /** A transcript that is not there reads as an empty one. */
  const absent = async (part: Part) =>
    part.target?.kind === 'session'
      ? (await readAllPages(o.backend, 'session.read', { sessionId: part.target.a })).length === 0
      : (await part.read()) === null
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
          await take({
            lacking: {
              ...of,
              id: JSON.stringify([of.store, of.key]),
              label,
              deleted: main.target !== undefined && isDeleted(main.target),
            },
            restore: async () => {
              for (const part of item.parts) if (await absent(part)) await part.apply()
              await handler.flush()
            },
          })
          continue
        }
        for (const piece of main.inner?.() ?? []) {
          if (!(await absent(piece.part))) continue
          const message = piece.part.target!.b!
          await take({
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
    await look(o, async (found) => void lacking.push(found.lacking))
    return lacking
  })

/** Writes the picked (`Lacking.id`) of what is lacking now: nothing else, and nothing over. */
export const restoreLacking = (o: RecoverOptions, ids: readonly string[]): Promise<Restored> =>
  locked(async () => {
    const picked = new Set(ids)
    const out: Restored = { restored: [], failed: [] }
    await look(o, async ({ lacking, restore }) => {
      if (!picked.delete(lacking.id)) return
      try {
        await restore()
        out.restored.push(lacking.id)
      } catch (error) {
        out.failed.push({ id: lacking.id, error: String(error) })
      }
    })
    for (const id of picked) out.failed.push({ id, error: 'not lacking' })
    return out
  })
