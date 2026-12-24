// What a store whose move is complete has of a record, and what it had: for the passes that write
// beside what is there (`add.ts`, `recover.ts`).
//
// A row the person deleted keeps a tombstone until it is purged, so a delete is told from a loss.
// The sessions' transcripts have none: one whose chat (the same id) is deleted reads as deleted.
// A delete on a full store may still hold its tombstones as marks (full.ts): they count the same.
import { heldMarks } from '../full.ts'
import type { StorageBackend } from '../ports.ts'
import { readAllPages } from './backend.ts'
import type { Part, Target } from './item.ts'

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

/** When the row a `Target` names was deleted; undefined where it was not. */
export type DeletedAt = (target: Target) => number | undefined

/** Every tombstone of the store, read as it is: no operation of the ports says. */
export const deletedIn = async (databaseName: string): Promise<DeletedAt> => {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(databaseName)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  db.onversionchange = () => db.close()
  const found = new Map<string, number>()
  try {
    for (const [kind, { table, a, b }] of Object.entries(TOMBSTONED)) {
      await new Promise<void>((resolve, reject) => {
        const req = db.transaction(table, 'readonly').objectStore(table).openCursor()
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const cursor = req.result
          if (!cursor) return resolve()
          const row = cursor.value as Record<string, unknown>
          if (row.deleted_at != null)
            found.set(rowName(kind, row[a], b && row[b]), Number(row.deleted_at))
          cursor.continue()
        }
      })
    }
  } finally {
    db.close()
  }
  for (const { table, row } of heldMarks(databaseName).flatMap((held) => held.marks)) {
    const of = Object.entries(TOMBSTONED).find(([, t]) => t.table === table)
    if (!of) continue
    const [kind, { a, b }] = of
    const name = rowName(kind, row[a], b && row[b])
    const at = row.deleted_at as number
    found.set(name, Math.max(at, found.get(name) ?? at))
  }
  return (t) =>
    t.kind === 'session'
      ? found.get(rowName('chats', t.a, undefined))
      : found.get(rowName(t.kind, t.a, t.b))
}

/** Whether the store lacks a part. A transcript that is not there reads as an empty one. */
export const lacks = async (backend: StorageBackend, part: Part): Promise<boolean> =>
  part.target?.kind === 'session'
    ? (await readAllPages(backend, 'session.read', { sessionId: part.target.a })).length === 0
    : (await part.read()) === null
