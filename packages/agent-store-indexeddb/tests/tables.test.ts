// The rows of the store (tables.ts): what is written is what is read, the keys are the ones
// IndexedDB orders by, and a row that a list does not hold has no key in that list.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ck } from '../src/order.ts'
import {
  PK_PROPERTY,
  rowFromModel,
  rowFromStored,
  rowToModel,
  rowToStored,
  table,
  tableDefs,
} from '../src/tables.ts'

test('the tables are the contract list, `meta` last, every one with a key', () => {
  assert.deepEqual(
    tableDefs.map((t) => t.name),
    [
      'chats',
      'messages',
      'session_messages',
      'runs',
      'run_journal',
      'files',
      'blobs',
      'blob_parts',
      'blob_refs',
      'skills',
      'lessons',
      'memory_facts',
      'kv',
      'search_docs',
      'search_chunks',
      'vectors',
      'owner_state',
      'import_state',
      'meta',
    ],
  )
  for (const t of tableDefs) assert.ok(t.pk.length > 0, t.name)
})

test('a chat row: the primary key is remapped, the list key is newest first and live only', () => {
  const t = table('chats')
  const row = {
    owner_id: 'local',
    id: '\u{1f600}',
    title: 'x',
    created_at: 5,
    content_at: 9,
    usage_json: null,
    source: null,
    legacy_key: null,
    change_seq: 1,
    updated_at: 2,
    deleted_at: null,
  }
  const stored = rowToStored(t, row)
  assert.deepEqual(stored[PK_PROPERTY], ['local', ck('\u{1f600}')])
  assert.deepEqual(stored._i_recent, ['local', -9, -5, ck('\u{1f600}')])
  assert.ok(!('usage_json' in stored), 'a null column is not written')
  const dead = rowToStored(t, { ...row, deleted_at: 7 })
  assert.ok(!('_i_recent' in dead), 'a tombstone is not in the list')
  // A descending zero is a zero, never -0 (which sorts apart in some engines).
  const zero = rowToStored(t, { ...row, content_at: 0, created_at: 0 })
  assert.ok(Object.is((zero._i_recent as number[])[1], 0))
  assert.ok(Object.is((zero._i_recent as number[])[2], 0))
})

test('a row comes back as written, null where a column was not', () => {
  const t = table('runs')
  const row = {
    owner_id: 'o',
    run_id: 'r',
    session_id: null,
    status: 'running',
    resumable: 1,
    snapshot_json: '{"a":1}',
    legacy_key: null,
    change_seq: 3,
    updated_at: 4,
    deleted_at: null,
  }
  assert.deepEqual(rowFromStored(t, rowToStored(t, row)), row)
  const stored = rowToStored(t, row)
  assert.ok(!('_i_bysession' in stored), 'a run without a session is not in the by-session list')
  assert.ok('_i_resumable' in stored)
})

test('bytes are stored as a buffer of their own, never a view into a bigger one', () => {
  const t = table('blob_parts')
  const big = new Uint8Array(1000).fill(9)
  const stored = rowToStored(t, {
    owner_id: 'o',
    sha256: 's',
    idx: 0,
    data: big.subarray(10, 20),
  })
  const data = stored.data as Uint8Array
  assert.equal(data.length, 10)
  assert.equal(data.buffer.byteLength, 10)
  assert.deepEqual(data, new Uint8Array(10).fill(9))
  // One that already is its whole buffer is not copied.
  const whole = new Uint8Array(4)
  assert.equal(rowToStored(t, { owner_id: 'o', sha256: 's', idx: 0, data: whole }).data, whole)
})

test('the hidden manifest of a blob is stored and read, and is not in the model', () => {
  const t = table('blobs')
  const row = {
    owner_id: 'o',
    sha256: 'h',
    size: 3,
    complete: 1,
    created_at: 1,
    last_touched: 2,
    _lens: '[3]',
  }
  assert.equal(rowFromStored(t, rowToStored(t, row))._lens, '[3]')
  assert.ok(!('lens' in rowToModel(t, row)))
})

test('model JSON and rows go both ways: JSON text, booleans as 0/1, bytes as base64', () => {
  const t = table('files')
  const model = {
    ownerId: 'o',
    ns: 'n',
    path: 'p',
    size: 3,
    mime: null,
    encoding: 'utf8',
    sha256: null,
    inline: 'AQID',
    legacyKey: null,
    changeSeq: 1,
    updatedAt: 2,
    deletedAt: null,
  }
  const row = rowFromModel(t, model)
  assert.deepEqual(row.inline, new Uint8Array([1, 2, 3]))
  assert.deepEqual(rowToModel(t, row), model)
  const run = table('runs')
  const m = {
    ownerId: 'o',
    runId: 'r',
    sessionId: null,
    status: 's',
    resumable: true,
    snapshot: { a: [1, null] },
    legacyKey: null,
    changeSeq: 1,
    updatedAt: 2,
    deletedAt: null,
  }
  const r = rowFromModel(run, m)
  assert.equal(r.resumable, 1)
  assert.equal(r.snapshot_json, '{"a":[1,null]}')
  assert.deepEqual(rowToModel(run, r), m)
  // A NOT NULL JSON column holding JSON `null` is the text `null`.
  assert.equal(rowFromModel(run, { ...m, snapshot: null }).snapshot_json, 'null')
})
