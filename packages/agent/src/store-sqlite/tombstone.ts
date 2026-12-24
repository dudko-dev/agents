// What a tombstone holds (spec/model.schema.json `x-tombstone`): its key (and `legacy_key`),
// `change_seq`, `updated_at` and `deleted_at`. Every other column is empty. A delete blanks them in
// its own statement (core.ts), `tombstones.scrub` the rows deleted before (ops-search.ts).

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

export type SyncedTable = (typeof SYNCED)[number]

const record = { json: "'null'" }

// The columns a tombstone of each table empties, with the empty value as SQL writes it.
const EMPTY: Record<SyncedTable, Record<string, string>> = {
  chats: {
    title: "''",
    created_at: '0',
    content_at: '0',
    usage_json: 'NULL',
    source: 'NULL',
  },
  messages: { ord: '0', json: "'null'" },
  runs: { session_id: 'NULL', status: "''", resumable: '0', snapshot_json: "'null'" },
  files: { size: '0', mime: 'NULL', encoding: "'utf8'", sha256: 'NULL', inline: "x''" },
  skills: record,
  lessons: record,
  memory_facts: record,
  kv: record,
}

/**
 * The assignments of an `UPDATE` that blanks a row. Only for a row that is, or in the same
 * statement becomes, a tombstone.
 */
export const blankSet = (table: SyncedTable): string =>
  Object.entries(EMPTY[table])
    .map(([column, empty]) => `${column} = ${empty}`)
    .join(', ')

/** The condition of a row that holds something a blank one would not. */
export const holdsSomething = (table: SyncedTable): string =>
  Object.entries(EMPTY[table])
    .map(([column, empty]) => `${column} IS NOT ${empty}`)
    .join(' OR ')
