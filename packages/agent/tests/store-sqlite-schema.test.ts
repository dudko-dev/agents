// The physical schema: the same statements as the Dart backend's (so one file opens in both), and
// the columns, keys and tombstones the contract's model names.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { MIGRATIONS, SCHEMA_V1 } from '../src/store-sqlite/schema.ts'
import { TABLE_DEFS } from '../src/store-sqlite/tables.ts'
import { blankSet, SYNCED } from '../src/store-sqlite/tombstone.ts'
import { openSqliteStore } from '../src/store-sqlite/index.ts'

const read = (path: string): string =>
  readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8').replaceAll(
    '\r\n',
    '\n',
  )

// The statements of `schemaV1` in the Dart source: its triple-quoted strings, the one written once
// for three tables expanded.
const dartSchema = (): string[] => {
  const source = read('agent-store-sqlite-dart/lib/src/schema.dart')
  const from = source.indexOf('final List<String> schemaV1 = [')
  const block = source.slice(from, source.indexOf('\n];', from))
  assert.ok(from >= 0 && block.length > 0, 'schemaV1 not found in schema.dart')
  const out: string[] = []
  const literal = /(?:for \(final t in const \[([^\]]*)\]\)\s*)?'''\n([\s\S]*?)'''/g
  for (const [, names, sql] of block.matchAll(literal)) {
    if (names === undefined) out.push(sql!)
    else {
      for (const n of names.split(',')) {
        out.push(sql!.replaceAll('$t', n.trim().replaceAll("'", '')))
      }
    }
  }
  return out
}

test('version 1 is created by the statements the Dart backend runs', () => {
  const dart = dartSchema()
  assert.ok(dart.length > 20, `${dart.length} statements read from schema.dart`)
  assert.deepEqual([...SCHEMA_V1], dart)
  // A step added on one side is added on the other: see MAINTAINERS.md.
  assert.equal(MIGRATIONS.length, 0)
  assert.match(
    read('agent-store-sqlite-dart/lib/src/schema.dart'),
    /const List<Migration> migrations = \[\];/,
  )
})

interface RowDef {
  'x-table': string
  'x-key': string[]
  properties: Record<string, { 'x-column'?: string; 'x-tombstone'?: unknown }>
}

const model = JSON.parse(read('agent-protocol/storage/spec/model.schema.json')) as {
  $defs: Record<string, RowDef> & {
    Dump: { properties: { tables: { properties: Record<string, { items: { $ref: string } }> } } }
  }
}

const rowDefs = Object.entries(model.$defs.Dump.properties.tables.properties).map(
  ([table, { items }]) => [table, model.$defs[items.$ref.split('/').pop()!]!] as const,
)

test('the tables have the columns and keys of the model', async () => {
  assert.deepEqual(TABLE_DEFS.map((t) => t.name).sort(), rowDefs.map(([table]) => table).sort())
  const dir = mkdtempSync(join(tmpdir(), 'store-schema-'))
  const store = await openSqliteStore({ path: join(dir, 'store.db') })
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
  const db = new DatabaseSync(join(dir, 'store.db'))
  for (const t of TABLE_DEFS) {
    const def = rowDefs.find(([name]) => name === t.name)![1]
    const columns = Object.entries(def.properties).map(
      ([key, p]) => [key, p['x-column'] ?? key] as const,
    )
    assert.deepEqual(
      t.cols.map((c) => [c.key, c.sql]).sort(),
      columns.map(([key, sql]) => [key, sql]).sort(),
      t.name,
    )
    if (!t.physical) continue
    const real = db.prepare(`PRAGMA table_info(${t.name})`).all() as {
      name: string
      notnull: number
      pk: number
    }[]
    assert.deepEqual(real.map((c) => c.name).sort(), t.cols.map((c) => c.sql).sort(), t.name)
    for (const c of t.cols) {
      const column = real.find((r) => r.name === c.sql)!
      assert.equal(c.nullable || column.notnull === 1 || column.pk > 0, true, `${t.name}.${c.sql}`)
      if (c.type === 'json') assert.equal(c.nullable, column.notnull === 0, `${t.name}.${c.sql}`)
    }
    const key = real.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk)
    assert.deepEqual(
      key.map((c) => c.name),
      t.order,
      t.name,
    )
  }
  db.close()
  await store.close()
  rmSync(dir, { recursive: true, force: true })
})

test('a tombstone empties what the model says it does', () => {
  const synced = rowDefs.filter(
    ([, def]) => (def as { 'x-synced'?: boolean } & RowDef)['x-synced'] === true,
  )
  assert.deepEqual([...SYNCED].sort(), synced.map(([table]) => table).sort())
  // What the SQL of an empty value is, as the JSON the model gives.
  const json: Record<string, unknown> = {
    "''": '',
    '0': 0,
    NULL: null,
    "'null'": null,
    "'utf8'": 'utf8',
    "x''": '',
  }
  for (const table of SYNCED) {
    const def = synced.find(([name]) => name === table)![1]
    const expected = Object.fromEntries(
      Object.entries(def.properties)
        .filter(([, p]) => Object.hasOwn(p, 'x-tombstone'))
        .map(([key, p]) => [p['x-column'] ?? key, p['x-tombstone']]),
    )
    const got = Object.fromEntries(
      blankSet(table)
        .split(', ')
        .map((part) => part.split(' = ') as [string, string])
        // A boolean of the model is 0 or 1 in the column.
        .map(([column, sql]) => [
          column,
          typeof expected[column] === 'boolean' ? sql !== '0' : json[sql],
        ]),
    )
    assert.deepEqual(got, expected, table)
  }
})
