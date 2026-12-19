// The frozen schema fixtures: a store as an older version wrote it. They never change; a new
// schema version adds a file beside them.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { test } from 'node:test'
import { createMemoryBackend } from '../reference/memory.ts'
import { checkInvariants, type Tables } from '../src/invariants.ts'
import { FIXTURES_DIR } from '../src/paths.ts'
import { createStorageContract } from '../src/validate.ts'

const FROZEN: Record<string, string> = {
  'schema/v1.json': '6b8a3b9654bc33e76d413ebdc83cf498554638baf4720773be7b99075ccee8c1',
}

const read = (file: string): { tables: Tables; bytes: string[] } =>
  JSON.parse(readFileSync(join(FIXTURES_DIR, file), 'utf8')) as { tables: Tables; bytes: string[] }

test('the schema fixtures are the bytes they were frozen as', () => {
  for (const [file, sha] of Object.entries(FROZEN)) {
    const got = createHash('sha256')
      .update(readFileSync(join(FIXTURES_DIR, file)))
      .digest('hex')
    assert.equal(got, sha, `${file} was changed: a fixture of a schema version is never edited`)
  }
})

test('the version 1 fixture is a sound dump of the model, with the bytes of its complete blobs', () => {
  const v1 = read('schema/v1.json')
  assert.deepEqual(createStorageContract().dump({ tables: v1.tables }), [])
  assert.deepEqual(checkInvariants(v1.tables), [])
  assert.deepEqual(v1.tables.meta, [{ key: 'schema_version', value: '1' }])
  assert.equal(v1.bytes.length, v1.tables.blobs!.filter((b) => b.complete === true).length)
  // It has what a migration must carry: tombstones, two owners, a set of parts nobody finished.
  assert.ok(v1.tables.chats!.some((c) => c.deletedAt !== null))
  assert.ok(v1.tables.files!.some((c) => c.deletedAt !== null))
  assert.equal(new Set(v1.tables.chats!.map((c) => c.ownerId)).size, 2)
  assert.ok(v1.tables.blobs!.some((b) => b.complete === false))
  // Every table of the model is there, even the empty ones would be.
  const names = (
    createStorageContract().ports.ops['conformance.dump']!.params.properties.tables as {
      items: { enum: string[] }
    }
  ).items.enum
  for (const table of names)
    assert.ok(Array.isArray(v1.tables[table]), `${table} is in the fixture`)
})

test('loaded and opened, the version 1 fixture is exactly what it was', async () => {
  const v1 = read('schema/v1.json')
  const store = createMemoryBackend()
  await store.call('conformance.load', { tables: v1.tables, bytes: v1.bytes })
  await store.call('store.reopen', {})
  const { tables } = (await store.call('conformance.dump', {})) as { tables: Tables }
  assert.ok(isDeepStrictEqual(tables, v1.tables))
})
