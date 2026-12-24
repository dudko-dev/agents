// A delete on a full store (README "When the storage is full").
//
// A browser at its quota refuses every transaction that puts something and takes one that only
// removes. A refused delete is therefore made again as a transaction that removes only
// (core.ts): the rows go, and what would have been written is kept back. The tombstones of it are
// MARKS - keys and times, nothing of what was deleted - held in localStorage, which has a quota of
// its own, from before that transaction commits until they are rows of the store.
import { table, type Row } from './tables.ts'
import { blanked, SYNCED } from './tombstone.ts'

/**
 * The most characters of localStorage the marks of one database take, all deletes together: about
 * ten thousand rows. What is left of localStorage is the app's: filled, every write of its
 * settings would throw.
 */
const MARK_ROOM = 1_000_000

/** A tombstone that is not written yet. */
export interface Mark {
  table: string
  /** The tombstone, blank. */
  row: Row
  /** It was made by the delete that is kept back: it gets its change number when it is written. */
  stamp: boolean
}

/** What a transaction that only removes did not write. */
export interface Kept {
  marks: Mark[]
  /**
   * The chat headers a message delete moves on, and the blobs whose grace it renews. They are
   * writes to rows that are there, so they are written by the call itself or not at all: a mark
   * never touches a live row.
   */
  headers: Row[]
  touches: Row[]
}

/** The marks of one delete, as they are held. */
export interface Held {
  key: string
  /** The owners' change counters at the delete: a database that counts less is another one. */
  counters: [string, number][]
  marks: Mark[]
}

/** `[table, primary key, deletedAt, updatedAt, changeSeq (null: not given yet), legacyKey]`. */
type Line = [string, string[], number, number, number | null, string | null]

const prefix = (database: string): string => `dudko-agent-store:${database}:mark:`

const webStorage = (): Storage | null => {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

const newId = (): string => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

/**
 * Holds the marks of one delete under a key of its own (two tabs that delete at once write two).
 * Answers the key; null where there is nowhere to hold them (no localStorage, no room in it, or
 * past `MARK_ROOM`).
 */
export const holdMarks = (
  database: string,
  counters: [string, number][],
  marks: Mark[],
): string | null => {
  const storage = webStorage()
  if (storage === null) return null
  const lines: Line[] = marks.map(({ table: name, row, stamp }) => [
    name,
    table(name).pk.map((column) => row[column] as string),
    row.deleted_at as number,
    row.updated_at as number,
    stamp ? null : (row.change_seq as number),
    (row.legacy_key as string | null | undefined) ?? null,
  ])
  const key = prefix(database) + newId()
  const value = JSON.stringify({ v: 1, database, counters, lines })
  try {
    const held = keysOf(storage, database).reduce(
      (n, k) => n + k.length + (storage.getItem(k)?.length ?? 0),
      0,
    )
    if (held + key.length + value.length > MARK_ROOM) return null
    storage.setItem(key, value)
  } catch {
    return null
  }
  return key
}

const whole = (v: unknown): v is number => Number.isSafeInteger(v)
const text = (v: unknown): v is string => typeof v === 'string'

/** The marks under `key`, or null where the entry is not one this code can read. */
const read = (database: string, key: string, stored: string): Held | null => {
  try {
    const e = JSON.parse(stored) as { v?: unknown; database?: unknown; counters?: unknown }
    const { counters, lines } = e as { counters: unknown; lines: unknown }
    if (e.v !== 1 || e.database !== database) return null
    if (!Array.isArray(counters) || !Array.isArray(lines)) return null
    if (!counters.every((c) => Array.isArray(c) && text(c[0]) && whole(c[1]))) return null
    const marks: Mark[] = []
    for (const line of lines as unknown[]) {
      if (!Array.isArray(line)) return null
      const [name, pk, deletedAt, updatedAt, changeSeq, legacyKey] = line as unknown[]
      if (!text(name) || !(SYNCED as readonly string[]).includes(name)) return null
      const columns = table(name).pk
      if (!Array.isArray(pk) || pk.length !== columns.length || !pk.every(text)) return null
      if (!whole(deletedAt) || !whole(updatedAt)) return null
      if (changeSeq !== null && !whole(changeSeq)) return null
      if (legacyKey !== null && !text(legacyKey)) return null
      const row: Row = {
        ...Object.fromEntries(columns.map((column, i) => [column, pk[i]])),
        deleted_at: deletedAt,
        updated_at: updatedAt,
        change_seq: changeSeq ?? 0,
        legacy_key: legacyKey,
      }
      marks.push({ table: name, row: blanked(name, row), stamp: changeSeq === null })
    }
    return { key, counters: counters as [string, number][], marks }
  } catch {
    return null
  }
}

/** The keys localStorage holds for `database`. */
const keysOf = (storage: Storage, database: string): string[] => {
  const start = prefix(database)
  const keys: string[] = []
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i)
    if (key?.startsWith(start)) keys.push(key)
  }
  return keys
}

/** Whether anything is held for `database`. */
export const anyMarks = (database: string): boolean => {
  const storage = webStorage()
  if (storage === null) return false
  try {
    return keysOf(storage, database).length > 0
  } catch {
    return false
  }
}

/** Every delete of `database` whose tombstones are not written yet. A damaged entry is skipped. */
export const heldMarks = (database: string): Held[] => {
  const storage = webStorage()
  if (storage === null) return []
  try {
    return keysOf(storage, database).flatMap((key) => {
      const stored = storage.getItem(key)
      const held = stored === null ? null : read(database, key, stored)
      return held === null ? [] : [held]
    })
  } catch {
    return []
  }
}

export const dropMarks = (key: string): void => {
  try {
    webStorage()?.removeItem(key)
  } catch {
    // It stays; applied again, it finds its rows there and changes nothing.
  }
}

/** Everything held for `database`, damaged entries too: it is deleted. */
export const dropAllMarks = (database: string): void => {
  const storage = webStorage()
  if (storage === null) return
  try {
    for (const key of keysOf(storage, database)) storage.removeItem(key)
  } catch {
    // Nothing to do: a database that is made again counts from the start, so they are not applied.
  }
}
