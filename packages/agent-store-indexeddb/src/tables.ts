// The object stores (schema version 1): the tables of the model (spec/model.schema.json), one
// object store each, with the same column names as the SQL backends (`x-column`), so a row means
// the same here as there and `conformance.dump` / `load` map one to the other. This is the layout
// of the Dart backend's database too (packages/agent-store-indexeddb-dart): the two can open the
// same database.
//
// A row is a flat object: text and JSON as strings (JSON as its text, exactly as the SQL backends
// hold it), integers and reals as numbers, booleans as 0 / 1, bytes as a `Uint8Array`. What
// IndexedDB orders by is not in the columns: it is computed here and kept in properties that start
// with `_` (and are not columns):
//
//   _pk       the primary key, an array of the key columns (strings remapped by `ck`, so that the
//             order is the contract's code-point order);
//   _i_<name> the key of a secondary index, an array. A row that is not in the index (a tombstone
//             in a list of live rows) has no such property, so the index does not hold it.
//
// A descending number is stored negated (`0 - n`, never `-n`: that is -0 for 0) and read forward.
import { keyOfParts, type KeyPart } from './keys.ts'
import { base64ToBytes, bytesToBase64 } from './ports.ts'

/** How a column's value goes between a row of the store, and the JSON of a row in the model. */
export type ColType = 'text' | 'integer' | 'real' | 'boolean' | 'json' | 'base64'

export interface Col {
  readonly sql: string
  readonly key: string
  readonly type: ColType
  /** False for a column that is NOT NULL: a JSON `null` there is the text `null`. */
  readonly nullable: boolean
}

/** A row in the engine: the columns by their SQL names (a boolean is 0 / 1). */
export type Row = Record<string, any>

/** A secondary index: `key` is the parts of the row's key in it, or null for a row it does not hold. */
export interface IndexDef {
  readonly name: string
  readonly key: (r: Row) => KeyPart[] | null
}

export const indexProperty = (ix: IndexDef): string => `_i_${ix.name}`

export interface TableDef {
  readonly name: string
  readonly cols: readonly Col[]
  /** The primary key's columns, in order: what a dump sorts by. */
  readonly pk: readonly string[]
  /** Whether rows have an `owner_id`. */
  readonly byOwner: boolean
  readonly indexes: readonly IndexDef[]
  /** Columns of the store that are not the model's (not in a dump): what the engine keeps. */
  readonly hidden: readonly Col[]
}

const col = (sql: string, key: string, type: ColType, nullable = true): Col => ({
  sql,
  key,
  type,
  nullable,
})

const def = (
  name: string,
  cols: readonly Col[],
  pk: readonly string[],
  o: { byOwner?: boolean; indexes?: IndexDef[]; hidden?: Col[] } = {},
): TableDef => ({
  name,
  cols,
  pk,
  byOwner: o.byOwner ?? true,
  indexes: o.indexes ?? [],
  hidden: o.hidden ?? [],
})

const O = col('owner_id', 'ownerId', 'text')
const SEQ = col('change_seq', 'changeSeq', 'integer')
const UPD = col('updated_at', 'updatedAt', 'integer')
const DEL = col('deleted_at', 'deletedAt', 'integer')
const LEGACY = col('legacy_key', 'legacyKey', 'text')

const RECORD: Col[] = [
  O,
  col('id', 'id', 'text'),
  col('json', 'json', 'json', false),
  LEGACY,
  SEQ,
  UPD,
  DEL,
]

const live = (r: Row): boolean => r.deleted_at == null

/** `0 - n`: the number that sorts the other way (and is never -0). */
const desc = (n: unknown): number => 0 - (n as number)

/** Every table, in the order the contract lists them (`meta` is last, apart). */
export const tableDefs: readonly TableDef[] = [
  def(
    'chats',
    [
      O,
      col('id', 'id', 'text'),
      col('title', 'title', 'text'),
      col('created_at', 'createdAt', 'integer'),
      col('content_at', 'contentAt', 'integer'),
      col('usage_json', 'usage', 'json'),
      col('source', 'source', 'text'),
      LEGACY,
      SEQ,
      UPD,
      DEL,
    ],
    ['owner_id', 'id'],
    {
      indexes: [
        // The list: newest content first, then newest created, then the id; live chats only.
        {
          name: 'recent',
          key: (r) => (live(r) ? [r.owner_id, desc(r.content_at), desc(r.created_at), r.id] : null),
        },
      ],
    },
  ),
  def(
    'messages',
    [
      O,
      col('chat_id', 'chatId', 'text'),
      col('msg_id', 'msgId', 'text'),
      col('ord', 'ord', 'real'),
      col('json', 'json', 'json', false),
      LEGACY,
      SEQ,
      UPD,
      DEL,
    ],
    ['owner_id', 'chat_id', 'msg_id'],
    {
      indexes: [
        {
          name: 'order',
          key: (r) => (live(r) ? [r.owner_id, r.chat_id, r.ord, r.msg_id] : null),
        },
      ],
    },
  ),
  def(
    'session_messages',
    [
      O,
      col('session_id', 'sessionId', 'text'),
      col('seq', 'seq', 'integer'),
      col('json', 'json', 'json', false),
    ],
    ['owner_id', 'session_id', 'seq'],
  ),
  def(
    'runs',
    [
      O,
      col('run_id', 'runId', 'text'),
      col('session_id', 'sessionId', 'text'),
      col('status', 'status', 'text'),
      col('resumable', 'resumable', 'boolean'),
      col('snapshot_json', 'snapshot', 'json', false),
      LEGACY,
      SEQ,
      UPD,
      DEL,
    ],
    ['owner_id', 'run_id'],
    {
      indexes: [
        // The runs that can be resumed, newest first (live ones only), and the same by session.
        {
          name: 'resumable',
          key: (r) =>
            live(r) && r.resumable === 1 ? [r.owner_id, desc(r.updated_at), r.run_id] : null,
        },
        {
          name: 'bysession',
          key: (r) =>
            live(r) && r.resumable === 1 && r.session_id != null
              ? [r.owner_id, r.session_id, desc(r.updated_at), r.run_id]
              : null,
        },
      ],
    },
  ),
  def(
    'run_journal',
    [
      O,
      col('run_id', 'runId', 'text'),
      col('entry_id', 'entryId', 'text'),
      col('n', 'n', 'integer'),
      col('json', 'json', 'json', false),
    ],
    ['owner_id', 'run_id', 'entry_id'],
    { indexes: [{ name: 'n', key: (r) => [r.owner_id, r.run_id, r.n] }] },
  ),
  def(
    'files',
    [
      O,
      col('ns', 'ns', 'text'),
      col('path', 'path', 'text'),
      col('size', 'size', 'integer'),
      col('mime', 'mime', 'text'),
      col('encoding', 'encoding', 'text'),
      col('sha256', 'sha256', 'text'),
      col('inline', 'inline', 'base64'),
      LEGACY,
      SEQ,
      UPD,
      DEL,
    ],
    ['owner_id', 'ns', 'path'],
  ),
  def(
    'blobs',
    [
      O,
      col('sha256', 'sha256', 'text'),
      col('size', 'size', 'integer'),
      col('complete', 'complete', 'boolean'),
      col('created_at', 'createdAt', 'integer'),
      col('last_touched', 'lastTouched', 'integer'),
    ],
    ['owner_id', 'sha256'],
    {
      // For the collector: what has not been touched since a time.
      indexes: [{ name: 'touched', key: (r) => [r.owner_id, r.last_touched] }],
      // The lengths of the parts of a complete blob (a JSON list), written by the commit that made
      // the set whole: what tells a blob whose parts are all there from one that lost some, and
      // where a range read starts, without reading the bytes.
      hidden: [col('_lens', 'lens', 'json')],
    },
  ),
  def(
    'blob_parts',
    [
      O,
      col('sha256', 'sha256', 'text'),
      col('idx', 'idx', 'integer'),
      col('data', 'data', 'base64'),
    ],
    ['owner_id', 'sha256', 'idx'],
  ),
  def(
    'blob_refs',
    [
      O,
      col('sha256', 'sha256', 'text'),
      col('ref_kind', 'refKind', 'text'),
      col('ref_id', 'refId', 'text'),
    ],
    ['owner_id', 'sha256', 'ref_kind', 'ref_id'],
    {
      // What a holder (a message, a file) references, by hash.
      indexes: [{ name: 'holder', key: (r) => [r.owner_id, r.ref_kind, r.ref_id, r.sha256] }],
    },
  ),
  def('skills', RECORD, ['owner_id', 'id']),
  def('lessons', RECORD, ['owner_id', 'id']),
  def('memory_facts', RECORD, ['owner_id', 'id']),
  def(
    'kv',
    [
      O,
      col('ns', 'ns', 'text'),
      col('key', 'key', 'text'),
      col('json', 'json', 'json', false),
      LEGACY,
      SEQ,
      UPD,
      DEL,
    ],
    ['owner_id', 'ns', 'key'],
  ),
  def(
    'search_docs',
    [O, col('key', 'key', 'text'), col('kind', 'kind', 'text'), col('stamp', 'stamp', 'text')],
    ['owner_id', 'key'],
  ),
  def(
    'search_chunks',
    [
      O,
      col('doc', 'doc', 'text'),
      col('n', 'n', 'integer'),
      col('text', 'text', 'text'),
      col('terms', 'terms', 'text'),
      col('text_hash', 'textHash', 'text'),
    ],
    ['owner_id', 'doc', 'n'],
  ),
  def(
    'vectors',
    [
      O,
      col('model', 'model', 'text'),
      col('text_hash', 'textHash', 'text'),
      col('dim', 'dim', 'integer'),
      col('vec', 'vec', 'base64'),
    ],
    ['owner_id', 'model', 'text_hash'],
  ),
  def(
    'owner_state',
    [O, col('change_seq', 'changeSeq', 'integer'), col('vectors_model', 'vectorsModel', 'text')],
    ['owner_id'],
  ),
  def(
    'import_state',
    [
      col('store', 'store', 'text'),
      col('last_key', 'lastKey', 'text'),
      col('done', 'done', 'boolean'),
    ],
    ['store'],
    { byOwner: false },
  ),
  def('meta', [col('key', 'key', 'text'), col('value', 'value', 'text')], ['key'], {
    byOwner: false,
  }),
]

export const tablesByName: ReadonlyMap<string, TableDef> = new Map(
  tableDefs.map((t) => [t.name, t]),
)

export const table = (name: string): TableDef => {
  const t = tablesByName.get(name)
  if (!t) throw new Error(`no table ${name}`)
  return t
}

/** The columns a table keeps: the model's and its own. */
export const storedCols = (t: TableDef): readonly Col[] =>
  t.hidden.length === 0 ? t.cols : [...t.cols, ...t.hidden]

/** The name of the property that holds a row's primary key. */
export const PK_PROPERTY = '_pk'

/**
 * The bytes as IndexedDB will clone them. Structured clone of a view copies its WHOLE buffer, so
 * a view into a bigger one (a slice of a file) is copied to a buffer of its own first.
 */
const own = (b: Uint8Array): Uint8Array =>
  b.byteOffset === 0 && b.byteLength === b.buffer.byteLength ? b : b.slice()

/** A row of `t` as the object that is stored: its columns and the keys IndexedDB orders by. */
export const rowToStored = (t: TableDef, r: Row): Record<string, unknown> => {
  const o: Record<string, unknown> = {}
  for (const c of storedCols(t)) {
    const v = r[c.sql]
    if (v == null) continue
    o[c.sql] = c.type === 'base64' ? own(v as Uint8Array) : v
  }
  o[PK_PROPERTY] = keyOfParts(t.pk.map((k) => r[k] as KeyPart))
  for (const ix of t.indexes) {
    const k = ix.key(r)
    if (k !== null) o[indexProperty(ix)] = keyOfParts(k)
  }
  return o
}

/** The row an object of the store holds. */
export const rowFromStored = (t: TableDef, o: Record<string, unknown>): Row => {
  const r: Row = {}
  for (const c of storedCols(t)) {
    const v = o[c.sql]
    r[c.sql] = v === undefined || v === null ? null : v
  }
  return r
}

/** A row of `t` as the model's JSON (what `conformance.dump` shows). */
export const rowToModel = (t: TableDef, r: Row): Record<string, unknown> => {
  const o: Record<string, unknown> = {}
  for (const c of t.cols) o[c.key] = toModel(c, r[c.sql])
  return o
}

const toModel = (c: Col, v: unknown): unknown => {
  if (v == null) return null
  switch (c.type) {
    case 'json':
      return JSON.parse(v as string)
    case 'boolean':
      return v === 1
    case 'base64':
      return bytesToBase64(v as Uint8Array)
    default:
      return v
  }
}

/** A row of the model's JSON as a row of `t`; its hidden columns are not in it. */
export const rowFromModel = (t: TableDef, json: Record<string, unknown>): Row => {
  const r: Row = {}
  for (const c of t.cols) r[c.sql] = fromModel(c, json[c.key])
  return r
}

const fromModel = (c: Col, v: unknown): unknown => {
  if (v == null && c.nullable) return null
  switch (c.type) {
    case 'json':
      return JSON.stringify(v)
    case 'boolean':
      return v ? 1 : 0
    case 'base64':
      return base64ToBytes(v as string)
    default:
      return v
  }
}
