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
  'schema/v1.json': '6d24c798a528d4cbae7195d49febd111c788db58f8c65b50d1ae1842d8251a16',
}

const read = (file: string): { tables: Tables } =>
  JSON.parse(readFileSync(join(FIXTURES_DIR, file), 'utf8')) as { tables: Tables }

test('the schema fixtures are the bytes they were frozen as', () => {
  for (const [file, sha] of Object.entries(FROZEN)) {
    const got = createHash('sha256')
      .update(readFileSync(join(FIXTURES_DIR, file)))
      .digest('hex')
    assert.equal(got, sha, `${file} was changed: a fixture of a schema version is never edited`)
  }
})

test('the version 1 fixture is a sound dump of the model, with the parts of its blobs', () => {
  const v1 = read('schema/v1.json')
  assert.deepEqual(createStorageContract().dump({ tables: v1.tables }), [])
  assert.deepEqual(checkInvariants(v1.tables), [])
  assert.deepEqual(v1.tables.meta, [{ key: 'schema_version', value: '1' }])
  // Every blob has its parts (the incomplete one too: an upload that was cut off).
  for (const b of v1.tables.blobs!) {
    assert.ok(
      v1.tables.blob_parts!.some((p) => p.sha256 === b.sha256),
      `parts of ${b.sha256}`,
    )
  }
  // A key of an older store that broke the rules of an id, kept beside its encoding.
  assert.ok(v1.tables.kv!.some((r) => typeof r.legacyKey === 'string'))
  assert.ok(v1.tables.files!.some((r) => typeof r.legacyKey === 'string'))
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
  await store.call('conformance.load', { tables: v1.tables })
  await store.call('store.reopen', {})
  const { tables } = (await store.call('conformance.dump', {})) as { tables: Tables }
  assert.ok(isDeepStrictEqual(tables, v1.tables))
})
