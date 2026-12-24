// A delete on a full store (README "When the storage is full").
//
// A browser at its quota refuses every transaction that puts something and takes one that only
// removes. A refused delete is therefore made again as a transaction that removes only
// (core.ts): the rows go, and what would have been written is kept back. The tombstones of it are
// MARKS - keys and times, nothing of what was deleted - held in localStorage, which has a quota of
// its own, from before that transaction commits until they are rows of the store.
//
// Beside the marks, localStorage holds what deletes released and did not take: which bytes, and
// when. A write refused for lack of room takes them first (core.ts).
import { BLOB_GRACE_MS } from './ports.ts'
import { table, type Row } from './tables.ts'
import { blanked, SYNCED } from './tombstone.ts'

/**
 * The most characters of localStorage one database takes, the marks of all deletes and the lists of
 * released blobs together: the marks of about ten thousand rows. What is left of localStorage is the
 * app's: filled, every write of its settings would throw.
 */
const HELD_ROOM = 1_000_000

/** A blob a delete released and did not take. */
export interface Release {
  owner: string
  sha256: string
  /** Its last touch before the release: nobody had put it later than that. */
  put: number
  /** The touch of the release: a later one says it was used again. */
  at: number
}

/** The releases of one delete, as they are held. */
export interface Released {
  key: string
  releases: Release[]
}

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

const marksOf = (database: string): string => `dudko-agent-store:${database}:mark:`
const releasesOf = (database: string): string => `dudko-agent-store:${database}:free:`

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
  const key = marksOf(database) + newId()
  const value = JSON.stringify({ v: 1, database, counters, lines })
  try {
    const marked = sizeOf(storage, keysOf(storage, marksOf(database)))
    if (marked + key.length + value.length > HELD_ROOM) return null
    // A mark keeps a deleted thing deleted; a listed release only brings the collector forward.
    const released = keysOf(storage, releasesOf(database))
    const giveWay = () => released.forEach((k) => storage.removeItem(k))
    if (marked + sizeOf(storage, released) + key.length + value.length > HELD_ROOM) giveWay()
    try {
      storage.setItem(key, value)
    } catch {
      giveWay()
      storage.setItem(key, value)
    }
  } catch {
    return null
  }
  return key
}

const releaseEntry = (database: string, releases: Release[]): string =>
  JSON.stringify({
    v: 1,
    database,
    releases: releases.map((r) => [r.owner, r.sha256, r.put, r.at]),
  })

/**
 * Lists what one delete released, under a key of its own. Where it cannot be listed (no
 * localStorage, no room, past `HELD_ROOM`) nothing is lost: the bytes wait for the collector, or
 * for a refused write an hour on.
 */
export const holdReleases = (database: string, releases: Release[]): void => {
  const storage = webStorage()
  if (storage === null || releases.length === 0) return
  const key = releasesOf(database) + newId()
  const value = releaseEntry(database, releases)
  try {
    const held = sizeOf(storage, [
      ...keysOf(storage, marksOf(database)),
      ...keysOf(storage, releasesOf(database)),
    ])
    if (held + key.length + value.length <= HELD_ROOM) storage.setItem(key, value)
  } catch {
    // Not listed.
  }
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

/** The releases under a key, or null where the entry is not one this code can read. */
const readReleases = (database: string, stored: string): Release[] | null => {
  try {
    const e = JSON.parse(stored) as { v?: unknown; database?: unknown; releases?: unknown }
    if (e.v !== 1 || e.database !== database || !Array.isArray(e.releases)) return null
    const releases: Release[] = []
    for (const line of e.releases as unknown[]) {
      if (!Array.isArray(line)) return null
      const [owner, sha256, put, at] = line as unknown[]
      if (!text(owner) || !text(sha256) || !whole(put) || !whole(at)) return null
      releases.push({ owner, sha256, put, at })
    }
    return releases
  } catch {
    return null
  }
}

/**
 * What deletes of `database` released, after the lists are pruned: a release is forgotten after a
 * day (the collector takes those bytes then, so what it removed is forgotten too), and an entry
 * this code cannot read is removed. Only localStorage is read. The opening and a `blobs.collect`
 * call it too: a store that never fills up would otherwise keep every entry.
 */
export const heldReleases = (database: string, now: number): Released[] => {
  const storage = webStorage()
  if (storage === null) return []
  try {
    return keysOf(storage, releasesOf(database)).flatMap((key) => {
      const stored = storage.getItem(key)
      const releases = stored === null ? null : readReleases(database, stored)
      const kept = releases?.filter((r) => now - r.at < BLOB_GRACE_MS) ?? []
      if (kept.length === 0) storage.removeItem(key)
      return kept.length === 0 ? [] : [{ key, releases: kept }]
    })
  } catch {
    return []
  }
}

/** What is left of the entry under `key`. One that another tab dropped stays dropped. */
export const keepReleases = (database: string, key: string, releases: Release[]): void => {
  try {
    const storage = webStorage()
    if (releases.length === 0) storage?.removeItem(key)
    else if (storage?.getItem(key) != null) storage.setItem(key, releaseEntry(database, releases))
  } catch {
    // It stays; applied again, it finds the blob gone and is dropped.
  }
}

const sizeOf = (storage: Storage, keys: string[]): number =>
  keys.reduce((n, k) => n + k.length + (storage.getItem(k)?.length ?? 0), 0)

/** The keys of localStorage that begin with `start`. */
const keysOf = (storage: Storage, start: string): string[] => {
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
    return keysOf(storage, marksOf(database)).length > 0
  } catch {
    return false
  }
}

/** Every delete of `database` whose tombstones are not written yet. A damaged entry is skipped. */
export const heldMarks = (database: string): Held[] => {
  const storage = webStorage()
  if (storage === null) return []
  try {
    return keysOf(storage, marksOf(database)).flatMap((key) => {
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
export const dropAllHeld = (database: string): void => {
  const storage = webStorage()
  if (storage === null) return
  try {
    for (const start of [marksOf(database), releasesOf(database)]) {
      for (const key of keysOf(storage, start)) storage.removeItem(key)
    }
  } catch {
    // Nothing to do: a database that is made again counts from the start, so they are not applied.
  }
}
