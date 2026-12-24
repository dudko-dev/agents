// `node:sqlite`, loaded only when a store is opened, and what this backend needs around it.
//
// The module is asked for with `process.getBuiltinModule`, never imported: the main entry of the
// package runs on Node 22.6, where `node:sqlite` is behind a flag, and must not load it; and this
// entry can be imported on such a Node to be told so in words.
import type { DatabaseSync, StatementSync } from 'node:sqlite'
import { ErrorCode, StorageError } from './ports.ts'

/** The first Node this backend runs on without a flag. */
export const SQLITE_STORE_MIN_NODE = '22.13.0'

export const unavailableMessage = (version: string = process.versions.node): string =>
  `the SQLite store needs the built-in node:sqlite module, which Node ${version} does not ` +
  `provide: use Node ${SQLITE_STORE_MIN_NODE} or newer (Node 22.6 to 22.12 and 23.0 to 23.3 have ` +
  `it behind --experimental-sqlite)`

export const loadSqlite = (): typeof import('node:sqlite') => {
  const get = (process as { getBuiltinModule?: (id: string) => unknown }).getBuiltinModule
  const mod = get?.call(process, 'node:sqlite') as typeof import('node:sqlite') | undefined
  if (!mod?.DatabaseSync) throw new StorageError(ErrorCode.storeUnusable, unavailableMessage())
  return mod
}

/** `SQLITE_BUSY` or `SQLITE_LOCKED`: another connection holds what was asked for. */
export const isBusy = (e: unknown): boolean => {
  const code = (e as { errcode?: unknown })?.errcode
  return typeof code === 'number' && ((code & 0xff) === 5 || (code & 0xff) === 6)
}

/** `SQLITE_READONLY` or `SQLITE_CANTOPEN`: a connection that cannot write could not go on. */
export const needsWriter = (e: unknown): boolean => {
  const code = (e as { errcode?: unknown })?.errcode
  return typeof code === 'number' && ((code & 0xff) === 8 || (code & 0xff) === 14)
}

/** A value of a column as this code binds it. */
export type Value = string | number | bigint | Uint8Array | null

export type Row = Record<string, Value>

// `ignoreBOM`: a text that starts with U+FEFF is that text, and the decoder must not eat it.
const utf8 = new TextDecoder('utf-8', { ignoreBOM: true })

// The two columns of the schema that hold bytes; every other column of a row that arrives as bytes
// is a text the query asked for as `CAST(.. AS BLOB)`.
const BYTES = new Set(['inline', 'vec'])

const decode = (row: Record<string, unknown>): Row => {
  for (const key of Object.keys(row)) {
    const v = row[key]
    if (v instanceof Uint8Array && !BYTES.has(key)) row[key] = utf8.decode(v)
  }
  return row as Row
}

/**
 * A text column of a SELECT. `node:sqlite` of Node 22 ends a text it reads at its first NUL
 * character (a legacy key may hold one), so texts are read as their bytes and decoded here.
 */
export const text = (column: string, as: string = column): string =>
  `CAST(${column} AS BLOB) AS ${as}`

/** A database with its prepared statements kept. */
export class Db {
  readonly raw: DatabaseSync
  readonly #statements = new Map<string, StatementSync>()

  constructor(raw: DatabaseSync) {
    this.raw = raw
  }

  #statement(sql: string): StatementSync {
    let s = this.#statements.get(sql)
    if (!s) {
      s = this.raw.prepare(sql)
      this.#statements.set(sql, s)
    }
    return s
  }

  all(sql: string, ...params: Value[]): Row[] {
    return (this.#statement(sql).all(...params) as Record<string, unknown>[]).map(decode)
  }

  get(sql: string, ...params: Value[]): Row | undefined {
    const row = this.#statement(sql).get(...params) as Record<string, unknown> | undefined
    return row === undefined ? undefined : decode(row)
  }

  run(sql: string, ...params: Value[]): void {
    this.#statement(sql).run(...params)
  }

  exec(sql: string): void {
    this.raw.exec(sql)
  }

  /** A pragma that answers one value. */
  pragma(name: string): unknown {
    const row = this.#statement(`PRAGMA ${name}`).get() as Record<string, unknown> | undefined
    return row === undefined ? undefined : Object.values(row)[0]
  }

  /** `COMMIT` or `ROLLBACK` of a transaction that may already be over (a failed COMMIT). */
  rollback(): void {
    try {
      this.raw.exec('ROLLBACK')
    } catch {
      // no transaction is open
    }
  }

  close(): void {
    this.#statements.clear()
    this.raw.close()
  }
}
