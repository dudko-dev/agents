// What a tombstone holds (spec/model.schema.json `x-tombstone`): its key, `change_seq`,
// `updated_at` and `deleted_at`. Every other column is empty. The delete blanks them in its own
// transaction (core.ts), `tombstones.scrub` the rows deleted before (ops-search.ts).
import type { Row } from './tables.ts'

/** The synced tables, whose rows are tombstoned: in the order the scrub walks them. */
export const SYNCED = [
  'chats',
  'messages',
  'runs',
  'files',
  'skills',
  'lessons',
  'memory_facts',
  'kv',
] as const

type Synced = (typeof SYNCED)[number]

const record = { json: 'null', legacy_key: null }

/** The columns a tombstone empties, as a row of the store holds them. */
const BLANK: Record<Synced, Row> = {
  chats: {
    title: '',
    created_at: 0,
    content_at: 0,
    usage_json: null,
    source: null,
    legacy_key: null,
  },
  messages: { ord: 0, json: 'null', legacy_key: null },
  runs: { session_id: null, status: '', resumable: 0, snapshot_json: 'null', legacy_key: null },
  files: {
    size: 0,
    mime: null,
    encoding: 'utf8',
    sha256: null,
    inline: new Uint8Array(0),
    legacy_key: null,
  },
  skills: record,
  lessons: record,
  memory_facts: record,
  kv: record,
}

/**
 * The tombstone `row` of `name` with nothing but what a tombstone keeps. Refuses a live row: this
 * is the only place a row is blanked, so nothing can blank one.
 */
export const blanked = (name: string, row: Row): Row => {
  if (row.deleted_at == null) throw new Error(`${name}: a live row is never blanked`)
  return { ...row, ...BLANK[name as Synced] }
}

/** Whether the row already holds what `blanked` would give it. */
export const isBlank = (name: string, row: Row): boolean =>
  Object.entries(BLANK[name as Synced]).every(([column, empty]) =>
    empty instanceof Uint8Array
      ? row[column] != null && (row[column] as Uint8Array).byteLength === 0
      : row[column] === empty,
  )
