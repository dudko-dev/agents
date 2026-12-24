// The tables as the model shows their rows (spec/model.schema.json): which column holds which field
// and how its value is read and written. The operations take their select lists from here (a text
// column must be asked for through `text()`, see driver.ts), and `conformance.dump` / `load` use the
// field names; a test holds them to the model and to the database's real columns.
import { text } from './driver.ts'

/** How a column's value goes between the database and the JSON of a row. */
export type ColType = 'text' | 'integer' | 'real' | 'boolean' | 'json' | 'base64'

export interface Col {
  sql: string
  key: string
  type: ColType
  /** False for a column that is NOT NULL: a JSON `null` there is the text `null`. */
  nullable: boolean
}

export interface TableDef {
  name: string
  cols: readonly Col[]
  /** The primary key's columns, in order: what a dump sorts by. */
  order: readonly string[]
  /** Whether rows have an `owner_id`. */
  byOwner: boolean
  /** False for a table that is files, not rows (`blob_parts`). */
  physical: boolean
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
  order: readonly string[],
  more: { byOwner?: boolean; physical?: boolean } = {},
): TableDef => ({ name, cols, order, byOwner: true, physical: true, ...more })

const owner = col('owner_id', 'ownerId', 'text')
const seq = col('change_seq', 'changeSeq', 'integer')
const updated = col('updated_at', 'updatedAt', 'integer')
const deleted = col('deleted_at', 'deletedAt', 'integer')
const legacy = col('legacy_key', 'legacyKey', 'text')

const record: readonly Col[] = [
  owner,
  col('id', 'id', 'text'),
  col('json', 'json', 'json', false),
  legacy,
  seq,
  updated,
  deleted,
]

/** Every table a dump shows, in the order the contract lists them (`meta` is last, apart). */
export const TABLE_DEFS: readonly TableDef[] = [
  def(
    'chats',
    [
      owner,
      col('id', 'id', 'text'),
      col('title', 'title', 'text'),
      col('created_at', 'createdAt', 'integer'),
      col('content_at', 'contentAt', 'integer'),
      col('usage_json', 'usage', 'json'),
      col('source', 'source', 'text'),
      legacy,
      seq,
      updated,
      deleted,
    ],
    ['owner_id', 'id'],
  ),
  def(
    'messages',
    [
      owner,
      col('chat_id', 'chatId', 'text'),
      col('msg_id', 'msgId', 'text'),
      col('ord', 'ord', 'real'),
      col('json', 'json', 'json', false),
      legacy,
      seq,
      updated,
      deleted,
    ],
    ['owner_id', 'chat_id', 'msg_id'],
  ),
  def(
    'session_messages',
    [
      owner,
      col('session_id', 'sessionId', 'text'),
      col('seq', 'seq', 'integer'),
      col('json', 'json', 'json', false),
    ],
    ['owner_id', 'session_id', 'seq'],
  ),
  def(
    'runs',
    [
      owner,
      col('run_id', 'runId', 'text'),
      col('session_id', 'sessionId', 'text'),
      col('status', 'status', 'text'),
      col('resumable', 'resumable', 'boolean'),
      col('snapshot_json', 'snapshot', 'json', false),
      legacy,
      seq,
      updated,
      deleted,
    ],
    ['owner_id', 'run_id'],
  ),
  def(
    'run_journal',
    [
      owner,
      col('run_id', 'runId', 'text'),
      col('entry_id', 'entryId', 'text'),
      col('n', 'n', 'integer'),
      col('json', 'json', 'json', false),
    ],
    ['owner_id', 'run_id', 'entry_id'],
  ),
  def(
    'files',
    [
      owner,
      col('ns', 'ns', 'text'),
      col('path', 'path', 'text'),
      col('size', 'size', 'integer'),
      col('mime', 'mime', 'text'),
      col('encoding', 'encoding', 'text'),
      col('sha256', 'sha256', 'text'),
      col('inline', 'inline', 'base64'),
      legacy,
      seq,
      updated,
      deleted,
    ],
    ['owner_id', 'ns', 'path'],
  ),
  def(
    'blobs',
    [
      owner,
      col('sha256', 'sha256', 'text'),
      col('size', 'size', 'integer'),
      col('complete', 'complete', 'boolean'),
      col('created_at', 'createdAt', 'integer'),
      col('last_touched', 'lastTouched', 'integer'),
    ],
    ['owner_id', 'sha256'],
  ),
  // The parts of blobs are files: the table exists in the model and in a dump, not in SQLite.
  def(
    'blob_parts',
    [
      owner,
      col('sha256', 'sha256', 'text'),
      col('idx', 'idx', 'integer'),
      col('data', 'data', 'base64'),
    ],
    ['owner_id', 'sha256', 'idx'],
    { physical: false },
  ),
  def(
    'blob_refs',
    [
      owner,
      col('sha256', 'sha256', 'text'),
      col('ref_kind', 'refKind', 'text'),
      col('ref_id', 'refId', 'text'),
    ],
    ['owner_id', 'sha256', 'ref_kind', 'ref_id'],
  ),
  def('skills', record, ['owner_id', 'id']),
  def('lessons', record, ['owner_id', 'id']),
  def('memory_facts', record, ['owner_id', 'id']),
  def(
    'kv',
    [
      owner,
      col('ns', 'ns', 'text'),
      col('key', 'key', 'text'),
      col('json', 'json', 'json', false),
      legacy,
      seq,
      updated,
      deleted,
    ],
    ['owner_id', 'ns', 'key'],
  ),
  def(
    'search_docs',
    [owner, col('key', 'key', 'text'), col('kind', 'kind', 'text'), col('stamp', 'stamp', 'text')],
    ['owner_id', 'key'],
  ),
  def(
    'search_chunks',
    [
      owner,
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
      owner,
      col('model', 'model', 'text'),
      col('text_hash', 'textHash', 'text'),
      col('dim', 'dim', 'integer'),
      col('vec', 'vec', 'base64'),
    ],
    ['owner_id', 'model', 'text_hash'],
  ),
  def(
    'owner_state',
    [
      owner,
      col('change_seq', 'changeSeq', 'integer'),
      col('vectors_model', 'vectorsModel', 'text'),
    ],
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

export const tableDef = (name: string): TableDef => TABLE_DEFS.find((t) => t.name === name)!

const selectLists = new Map<string, string>()

/**
 * The select list of every column of a table. A text column comes through `text()`, so a query
 * that uses this list must name its ORDER BY columns with the table (`chats.id`): a bare name
 * would be the converted column of the list, and no index would be used.
 */
export const columns = (table: string): string => {
  let list = selectLists.get(table)
  if (list === undefined) {
    list = tableDef(table)
      .cols.map((c) => (c.type === 'text' || c.type === 'json' ? text(c.sql) : c.sql))
      .join(', ')
    selectLists.set(table, list)
  }
  return list
}
