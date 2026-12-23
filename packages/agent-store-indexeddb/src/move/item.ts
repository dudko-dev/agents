// One record of an old database, planned: what it becomes in the new store, how to write it, and how
// to read it back to compare.
import { Sha256 } from '../sha256.ts'
import { asObject } from './backend.ts'
import { digestOf, plain, type Plain } from './canonical.ts'
import { keyOf } from './ids.ts'
import type { StorageBackend } from '../ports.ts'

/** Where a record went. */
export type Where =
  /** The ports hold it as what it is. */
  | 'migrated'
  /** The ports have no place for it: held whole in the settings port (`kv`), `legacy.<db>.<store>`. */
  | 'carried'
  /** Left in the old database only (said in the notes). */
  | 'kept'

/**
 * A row of the new store, named: what an old record became there, and so what is to go when the
 * old record goes. `kind` is the port (`chats`, `session`, `runs`, `lessons`, `skills`, `memory`,
 * `files`, `kv`, `vectors`) or `vectorsModel`, the name of the model the vectors are of; `a` is its
 * id (the model's name), or the namespace of a `kv` / `files` row, whose key / path is `b`.
 */
export class Target {
  readonly kind: string
  readonly a: string
  readonly b: string | undefined

  constructor(kind: string, a: string, b?: string) {
    this.kind = kind
    this.a = a
    this.b = b
  }

  /** What the rows of one port (and namespace) are called when they are counted together. */
  get group(): string {
    return this.kind === 'kv' || this.kind === 'files' ? `${this.kind}:${this.a}` : this.kind
  }

  encode(): string {
    return JSON.stringify(this.b === undefined ? [this.kind, this.a] : [this.kind, this.a, this.b])
  }

  static decode(s: string): Target {
    const l = JSON.parse(s) as string[]
    return new Target(l[0]!, l[1]!, l[2])
  }
}

/**
 * A piece of a record the new store holds in one place (a chat with its messages, a file's entry,
 * a setting): its `digest` as the old record says it should be, how to `apply` it (idempotent:
 * writing it again changes nothing), and how to `read` it back as a digest (null: not there).
 */
export interface Part {
  /** What this piece is in the new store (absent: nothing the move takes back). */
  target?: Target
  digest: bigint
  apply: () => Promise<void>
  read: () => Promise<bigint | null>
  /** The pieces of it that can be lacking by themselves (a chat's messages): for `recover.ts`. */
  inner?: () => { part: Part; label: string }[]
}

/** A record of the old database as the move plans it. */
export class Item {
  readonly where: Where
  readonly parts: Part[]
  readonly notes: string[]
  /** About how much the old record weighs: the move saves its place at least every few megabytes. */
  readonly bytes: number
  /** The record has a `Blob` whose bytes could not be read: carried whole, marked (`carryUnreadable`). */
  readonly unreadable: boolean
  /**
   * The record has no row of its own: it is a part of the one another record of the same store makes
   * (a skill's file, a lesson's origin). The key of that record.
   */
  readonly partOf: IDBValidKey | undefined

  constructor(
    where: Where,
    parts: Part[],
    o: { notes?: string[]; bytes?: number; unreadable?: boolean; partOf?: IDBValidKey } = {},
  ) {
    this.where = where
    this.parts = parts
    this.notes = o.notes ?? []
    this.bytes = o.bytes ?? 0
    this.unreadable = o.unreadable ?? false
    this.partOf = o.partOf
  }

  /** A record that stays in the old database, `note` says why. */
  static kept(note: string): Item {
    return new Item('kept', [], { notes: [note] })
  }

  /** What the whole record is, as a number (the parts' digests together). */
  get digest(): bigint {
    return this.parts.length === 1
      ? this.parts[0]!.digest
      : digestOf(this.parts.map((p) => p.digest.toString()))
  }

  async apply(): Promise<void> {
    for (const p of this.parts) await p.apply()
  }

  /** The record as the new store reads it back (null: not all there). */
  async read(): Promise<bigint | null> {
    const back: bigint[] = []
    for (const p of this.parts) {
      const d = await p.read()
      if (d === null) return null
      back.push(d)
    }
    return back.length === 1 ? back[0]! : digestOf(back.map((d) => d.toString()))
  }
}

/**
 * The namespace the records of `store` that the ports have no place for are carried in:
 * `legacy.<db>.<store>`, with the characters a namespace cannot have (a colon, a control character) and
 * `%` written as `%XX`; at most 256 characters (a cut, and a hash of the whole name).
 */
export const carryNamespace = (store: string): string => {
  let encoded = ''
  for (const ch of store) {
    const c = ch.codePointAt(0)!
    encoded +=
      c < 0x20 || c === 0x7f || c === 0x25 || c === 0x3a
        ? `%${c.toString(16).toUpperCase().padStart(2, '0')}`
        : ch
  }
  const name = `legacy.${encoded}`
  const chars = [...name]
  if (chars.length <= 256) return name
  const hash = new Sha256().update(new TextEncoder().encode(store)).hex().slice(0, 16)
  return `${chars.slice(0, 256 - 18).join('')}%~${hash}`
}

/**
 * A key of an old store as the key of a carried record: its kind, then the key itself - a text key
 * and a number key never meet, and nothing is said of a record by where it sorts.
 */
export const carryKey = (key: unknown, kind = 'value'): string => {
  const rest =
    typeof key === 'string'
      ? `s:${key}`
      : typeof key === 'number'
        ? `n:${key}`
        : `x:${JSON.stringify(plain(key as never))}`
  return `${kind}:${rest}`
}

/** A `kv` put of `json` at `key` of `ns` that reads back: `kv.put` / `kv.get`. */
export const kvPart = (backend: StorageBackend, ns: string, key: string, json: Plain): Part => {
  const k = keyOf(key)
  return {
    target: new Target('kv', ns, k.id),
    digest: digestOf({ ns, id: k.id, legacyKey: k.legacyKey ?? null, json }),
    apply: async () => {
      await backend.call('kv.put', {
        ns,
        key: k.id,
        json,
        ...(k.legacyKey === undefined ? {} : { legacyKey: k.legacyKey }),
      })
    },
    read: async () => {
      const row = asObject(await backend.call('kv.get', { ns, key: k.id }))
      if (row === null) return null
      return digestOf({
        ns,
        id: row.key,
        legacyKey: row.legacyKey ?? null,
        json: row.json,
      })
    },
  }
}

/** A record the ports have no place for, held whole: nothing is dropped. */
export const carryWhole = (
  backend: StorageBackend,
  store: string,
  key: unknown,
  value: unknown,
  why: string,
): Item =>
  new Item('carried', [kvPart(backend, carryNamespace(store), carryKey(key), plain(value))], {
    notes: [why],
  })

/**
 * A record with a `Blob` whose bytes the browser cannot read: what is left of it - every field, and
 * the `@Unreadable` mark (the error, the size and the type) in the Blob's place - held under
 * `unreadable:s:<old key>` in `legacy.<db>.<store>`, counted in the report. It is not moved as what it was
 * (a file without its bytes is no file): the old database keeps the record, and so what is left.
 */
export const carryUnreadable = (
  backend: StorageBackend,
  store: string,
  key: unknown,
  value: unknown,
  error: string,
): Item =>
  new Item(
    'carried',
    [kvPart(backend, carryNamespace(store), carryKey(key, 'unreadable'), plain(value))],
    {
      notes: [
        `the bytes of a Blob of this record could not be read (${error}): what is left of the record is carried as "unreadable:${typeof key === 'string' ? key : JSON.stringify(plain(key as never))}"`,
      ],
      unreadable: true,
    },
  )

/**
 * The fields of a record the ports have no place for (a chat's unknown field, a file's time), held
 * beside the record: `leftover:s:<old key>` in `legacy.<db>.<store>`.
 */
export const leftoverPart = (
  backend: StorageBackend,
  store: string,
  key: string,
  rest: { [key: string]: Plain },
): Part => kvPart(backend, carryNamespace(store), carryKey(key, 'leftover'), rest)
