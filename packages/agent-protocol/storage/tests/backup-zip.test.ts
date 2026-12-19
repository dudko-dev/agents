// The container of a backup (reference/zip.ts): a test per guard. Each hostile archive is a FILE
// (fixtures/backup/hostile) that a reader in any language must refuse the same way; and each guard
// is held by a mutant - the reader with that one guard switched off - that must NOT refuse its
// archive the way the real reader does (it reads it, or something else catches it and says so).
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { zipOutcome } from '../src/backup-outcome.ts'
import { BACKUP_LIMITS, BACKUP_SCHEMA, type IBackupLimits } from '../src/backup-spec.ts'
import { ZIP_CASES } from '../src/zip-cases.ts'
import { craftZip } from '../src/zip-craft.ts'
import {
  crc32,
  readZip,
  writeZip,
  ZIP_FAULTS,
  ZipError,
  type IZipLimits,
} from '../reference/zip.ts'
import { FIXTURES_DIR } from '../src/paths.ts'
import type { IIndexFile } from '../scripts/backup-fixtures.ts'

const limitsFor = (override: Partial<IZipLimits> = {}): IZipLimits => ({
  ...(BACKUP_LIMITS as IBackupLimits),
  maxFileBytes: Math.max(BACKUP_LIMITS.maxEntryBytes, BACKUP_LIMITS.maxFileBytes),
  ...override,
})

const index = JSON.parse(
  readFileSync(join(FIXTURES_DIR, 'backup', 'index.json'), 'utf8'),
) as IIndexFile
const bytesOf = (file: string): Uint8Array =>
  new Uint8Array(readFileSync(join(FIXTURES_DIR, 'backup', file)))

test('the limits of the schema are the web app and the Flutter app numbers', () => {
  const l = BACKUP_SCHEMA['x-limits']
  assert.equal(l.maxTotalBytes, 512 * 1024 * 1024)
  assert.equal(l.maxEntries, 65_535)
  assert.equal(l.maxEntryBytes, 64 * 1024 * 1024)
  assert.equal(l.maxFileBytes, 10 * 1024 * 1024)
  assert.equal(l.maxRatio, 100)
  assert.equal(l.ratioFloorBytes, 256 * 1024)
  assert.equal(l.maxNameBytes, 32)
  // Every entry stored, with its headers and its longest name, and the end record.
  assert.equal(
    l.maxArchiveBytes,
    l.maxTotalBytes + l.maxEntries * (30 + 46 + 2 * l.maxNameBytes) + 22,
  )
})

test('every guard of the container has a hostile archive that only it refuses', () => {
  const covered = new Set(ZIP_CASES.map((c) => c.guard).filter((g) => g !== null))
  assert.deepEqual(
    ZIP_FAULTS.filter((f) => !covered.has(f)),
    [],
    'guards with no archive',
  )
  assert.equal(new Set(ZIP_CASES.map((c) => c.name)).size, ZIP_CASES.length)
})

for (const c of ZIP_CASES) {
  test(`hostile: ${c.name} - ${c.note}`, () => {
    const entry = index.archives.find((a) => a.file === `hostile/${c.name}.zip`)
    assert.ok(entry, 'the archive is in the index')
    const committed = bytesOf(entry.file)
    assert.equal(
      createHash('sha256').update(committed).digest('hex'),
      entry.sha256,
      'the committed bytes are the ones the index froze',
    )
    const limits = limitsFor(c.limits)
    // The committed file and the one made from the case now are refused the same way.
    for (const zip of [committed, c.zip()]) {
      assert.deepEqual(zipOutcome(zip, limits), { error: c.code, guard: c.guard })
    }
    if (c.guard === null) return
    // The mutant: the same archive, the guard switched off.
    const mutant = zipOutcome(committed, limits, [c.guard])
    assert.notDeepEqual(mutant, { error: c.code, guard: c.guard }, 'the guard is what refuses it')
    if (c.slips)
      assert.ok('files' in mutant, `without the guard it is read: ${JSON.stringify(mutant)}`)
  })
}

test('a good archive is read back, byte for byte, in order', () => {
  const entries = [
    { name: 'a.txt', bytes: new TextEncoder().encode('hello') },
    { name: 'dir/b.bin', bytes: Uint8Array.from({ length: 5000 }, (_, i) => i % 251) },
    { name: 'empty', bytes: new Uint8Array(0) },
    { name: 'ünï/cödé.txt', bytes: new TextEncoder().encode('text '.repeat(500)) },
  ]
  const zip = writeZip(entries, limitsFor())
  const files = readZip(zip, { limits: limitsFor() })
  assert.deepEqual(
    files.map((f) => f.name),
    entries.map((e) => e.name),
  )
  files.forEach((f, i) => assert.deepEqual(f.bytes, entries[i]!.bytes))
})

test('the writer is held to the reader limits and names', () => {
  const one = (name: string, size = 1, limits = limitsFor()): Uint8Array =>
    writeZip([{ name, bytes: new Uint8Array(size) }], limits)
  assert.throws(() => one('../a'), { code: 'bad_name' })
  assert.throws(() => one('/a'), { code: 'bad_name' })
  assert.throws(() => one('a\\b'), { code: 'bad_name' })
  assert.throws(() => one('e\u0301'), { code: 'bad_name' })
  assert.throws(() => one('a', 101, limitsFor({ maxFileBytes: 100 })), { code: 'too_large' })
  assert.throws(
    () =>
      writeZip(
        [
          { name: 'a', bytes: new Uint8Array(1) },
          { name: 'b', bytes: new Uint8Array(1) },
        ],
        limitsFor({ maxEntries: 1 }),
      ),
    { code: 'too_many' },
  )
  assert.throws(
    () =>
      writeZip(
        [
          { name: 'a', bytes: new Uint8Array(1) },
          { name: 'A', bytes: new Uint8Array(1) },
        ],
        limitsFor(),
      ),
    { code: 'duplicate' },
  )
})

test('a very repetitive file is STORED, so that the reader still takes it', () => {
  // A megabyte of zeros packs far below what the ratio guard allows; the writer stores it.
  const zeros = new Uint8Array(1024 * 1024)
  const zip = writeZip([{ name: 'zeros.bin', bytes: zeros }], limitsFor())
  assert.ok(zip.length > zeros.length, 'stored, not packed')
  assert.deepEqual(readZip(zip, { limits: limitsFor() })[0]!.bytes, zeros)
  // The same bytes packed by a hostile writer are the bomb the reader refuses.
  assert.throws(
    () =>
      readZip(craftZip([{ name: 'zeros.bin', data: zeros, method: 8 }]), { limits: limitsFor() }),
    (e: unknown) => e instanceof ZipError && e.code === 'ratio',
  )
})

test('a checksum is the standard one', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926)
  assert.equal(crc32(new Uint8Array(0)), 0)
})

test('what the headers claim is not what is trusted: a file is counted as it unpacks', () => {
  // 300 real bytes behind a header that says 5, with a cap of 100: stopped at the cap.
  const zip = craftZip([
    { name: 'a.txt', data: new TextEncoder().encode('x'.repeat(300)), method: 8, size: 5 },
  ])
  assert.throws(
    () => readZip(zip, { limits: limitsFor({ maxFileBytes: 100 }) }),
    (e: unknown) => e instanceof ZipError && e.code === 'too_large' && e.guard === 'inflateFileCap',
  )
})

test('a file of exactly the cap is read, in both methods, and one byte over is not', () => {
  const limits = limitsFor({ maxFileBytes: 100, maxTotalBytes: 100 })
  const at = new TextEncoder().encode('z'.repeat(100))
  for (const method of [0, 8]) {
    const zip = craftZip([{ name: 'a.txt', data: at, method }])
    assert.deepEqual(readZip(zip, { limits })[0]!.bytes, at, `method ${method}`)
  }
  // All the files together may be exactly the total as well.
  const half = new TextEncoder().encode('z'.repeat(50))
  assert.equal(
    readZip(
      craftZip([
        { name: 'a.txt', data: half, method: 8 },
        { name: 'b.txt', data: half, method: 8 },
      ]),
      { limits },
    ).length,
    2,
  )
  // One byte over, behind a header that says less: refused by what really unpacks.
  for (const method of [0, 8]) {
    const over = craftZip([
      { name: 'a.txt', data: new TextEncoder().encode('z'.repeat(101)), method, size: 5 },
    ])
    assert.throws(
      () => readZip(over, { limits }),
      (e: unknown) => e instanceof ZipError && e.guard === 'inflateFileCap',
      `method ${method}`,
    )
  }
})
