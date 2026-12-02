import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { crc32 as zlibCrc32, inflateRawSync } from 'node:zlib'
import { archiveName, zipWorkspace } from '../src/files/export.ts'
import { Workspace } from '../src/files/workspace.ts'
import {
  ZIP_LIMITS,
  ZipError,
  crc32,
  createZip,
  dosDateTime,
  zipEntryName,
  type ZipEntry,
} from '../src/files/zip.ts'

const text = (s: string) => new TextEncoder().encode(s)
const join_ = (parts: Uint8Array[]) => Buffer.concat(parts.map((p) => Buffer.from(p)))

/**
 * An independent reader: the end record, then the central directory, then each entry's local
 * header and data (inflated by Node's zlib), with every field the two headers share compared.
 */
const readZip = (zip: Buffer) => {
  const end = zip.length - 22
  assert.equal(zip.readUInt32LE(end), 0x06054b50, 'the end record is the last 22 bytes')
  const count = zip.readUInt16LE(end + 10)
  assert.equal(zip.readUInt16LE(end + 8), count)
  const size = zip.readUInt32LE(end + 12)
  let at = zip.readUInt32LE(end + 16)
  assert.equal(at + size, end, 'the directory ends where the end record starts')
  const entries = []
  for (let i = 0; i < count; i++) {
    assert.equal(zip.readUInt32LE(at), 0x02014b50)
    const flags = zip.readUInt16LE(at + 8)
    const method = zip.readUInt16LE(at + 10)
    const crc = zip.readUInt32LE(at + 16)
    const packed = zip.readUInt32LE(at + 20)
    const length = zip.readUInt32LE(at + 24)
    const nameLength = zip.readUInt16LE(at + 28)
    const offset = zip.readUInt32LE(at + 42)
    const nameBytes = zip.subarray(at + 46, at + 46 + nameLength)
    // The local header says the same.
    assert.equal(zip.readUInt32LE(offset), 0x04034b50)
    assert.equal(zip.readUInt16LE(offset + 6), flags)
    assert.equal(zip.readUInt16LE(offset + 8), method)
    assert.equal(zip.readUInt32LE(offset + 14), crc)
    assert.equal(zip.readUInt32LE(offset + 18), packed)
    assert.equal(zip.readUInt32LE(offset + 22), length)
    assert.deepEqual(zip.subarray(offset + 30, offset + 30 + nameLength), nameBytes)
    const start = offset + 30 + nameLength + zip.readUInt16LE(offset + 28)
    const raw = zip.subarray(start, start + packed)
    const data = method === 8 ? inflateRawSync(raw) : Buffer.from(raw)
    assert.ok(method === 0 || method === 8)
    assert.equal(data.length, length)
    assert.equal(zlibCrc32(data), crc, "the CRC is the data's (by zlib)")
    entries.push({
      name: new TextDecoder('utf-8', { fatal: true }).decode(nameBytes),
      flags,
      method,
      data,
      time: zip.readUInt16LE(at + 12),
      date: zip.readUInt16LE(at + 14),
    })
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
  }
  assert.equal(at, end)
  return entries
}

const SAMPLE: ZipEntry[] = [
  { path: '/reports/summary.md', bytes: text('# Summary\n' + 'tea sold well. '.repeat(400)) },
  { path: '/uploads/отчёт за ноябрь.csv', bytes: text('день,штук\n2026-11-02,3\n') },
  { path: '/uploads/報告書.txt', bytes: text('日本語のテキスト') },
  { path: '/media/empty.bin', bytes: new Uint8Array(0) },
  {
    path: '/media/noise.bin',
    bytes: Uint8Array.from({ length: 4096 }, (_, i) => (i * 7919) % 251),
  },
  { path: 'top.txt', bytes: text('no leading slash') },
]

describe('CRC-32 and the names', () => {
  test("crc32 is zlib's, on text, bytes and nothing", () => {
    assert.equal(crc32(text('123456789')), 0xcbf43926)
    assert.equal(crc32(new Uint8Array(0)), 0)
    for (const e of SAMPLE) assert.equal(crc32(e.bytes), zlibCrc32(e.bytes))
  })
  test('a name is the workspace path without its leading slash', () => {
    assert.equal(zipEntryName('/reports/a.md'), 'reports/a.md')
    assert.equal(zipEntryName('a.md'), 'a.md')
    assert.equal(zipEntryName('/uploads/отчёт.csv'), 'uploads/отчёт.csv')
  })
  test('refused, not repaired: .., an empty segment, a backslash, a drive letter, a control character, nothing, too long', () => {
    for (const path of [
      '/../etc/passwd',
      '/a/../b',
      '/a/./b',
      '..',
      '/a//b',
      '/a/',
      '/',
      '',
      'C:/Windows/x',
      'c:evil',
      '/a\\..\\b',
      '/a\u0000b',
      '/a\nb',
      '/a\u202eb',
      `/${'x'.repeat(ZIP_LIMITS.maxNameBytes + 1)}`,
    ])
      assert.throws(() => zipEntryName(path), { name: 'ZipError', code: 'bad-name' }, path)
  })
  test('DOS time: the local time, even seconds; outside 1980 - 2107 the nearest day', () => {
    const { time, date } = dosDateTime(new Date(2026, 10, 28, 13, 45, 31))
    assert.equal(date, ((2026 - 1980) << 9) | (11 << 5) | 28)
    assert.equal(time, (13 << 11) | (45 << 5) | 15)
    assert.equal(dosDateTime(new Date(1970, 0, 1)).date, (1 << 5) | 1)
    assert.equal(dosDateTime(new Date(NaN)).date, (1 << 5) | 1)
  })
})

describe('the archive, read back by an independent reader', () => {
  test('every file comes back byte for byte: non-ASCII names (UTF-8 flag), an empty file, deflated and stored', async () => {
    const { parts, bytes, entries } = await createZip(SAMPLE)
    const zip = join_(parts)
    assert.equal(zip.length, bytes)
    assert.equal(entries, SAMPLE.length)
    const read = readZip(zip)
    assert.deepEqual(
      read.map((e) => e.name),
      [
        'reports/summary.md',
        'uploads/отчёт за ноябрь.csv',
        'uploads/報告書.txt',
        'media/empty.bin',
        'media/noise.bin',
        'top.txt',
      ],
    )
    read.forEach((e, i) => {
      assert.deepEqual(new Uint8Array(e.data), SAMPLE[i].bytes, e.name)
      assert.equal(e.flags & 0x0800, 0x0800, `${e.name}: the UTF-8 flag`)
      assert.equal(e.flags & ~0x0800, 0, 'no other flag: no encryption, no data descriptor')
    })
    const method = Object.fromEntries(read.map((e) => [e.name, e.method]))
    assert.equal(method['reports/summary.md'], 8, 'text is deflated')
    assert.equal(method['media/empty.bin'], 0, 'an empty file is stored')
    assert.ok(zip.length < SAMPLE.reduce((n, e) => n + e.bytes.length, 0))
  })
  test('stored only (no CompressionStream in the browser): the same files', async () => {
    for (const compress of [false as const, async () => undefined]) {
      const { parts } = await createZip(SAMPLE, { compress })
      const read = readZip(join_(parts))
      assert.deepEqual([...new Set(read.map((e) => e.method))], [0])
      read.forEach((e, i) => assert.deepEqual(new Uint8Array(e.data), SAMPLE[i].bytes))
    }
  })
  test('data that does not get smaller is stored as it is', async () => {
    const random = new Uint8Array(2048)
    crypto.getRandomValues(random)
    const { parts } = await createZip([{ path: '/r.bin', bytes: random }])
    const [entry] = readZip(join_(parts))
    assert.equal(entry.method, 0)
    assert.deepEqual(new Uint8Array(entry.data), random)
  })
  test('no files: a valid empty archive', async () => {
    const { parts, bytes } = await createZip([])
    assert.equal(bytes, 22)
    assert.deepEqual(readZip(join_(parts)), [])
  })
  test("the system's own unzip agrees (when there is one): the list, the test, the bytes", async (t) => {
    try {
      execFileSync('unzip', ['-v'], { stdio: 'ignore' })
    } catch {
      return t.skip('no unzip here')
    }
    const dir = mkdtempSync(join(tmpdir(), 'app-zip-'))
    try {
      const { parts } = await createZip(SAMPLE)
      writeFileSync(join(dir, 'a.zip'), join_(parts))
      const tested = execFileSync('unzip', ['-t', join(dir, 'a.zip')], { encoding: 'utf8' })
      assert.match(tested, /No errors detected/)
      // An unzip built without Unicode names (Apple's) ignores the UTF-8 flag and cannot create
      // these files: the test above read every entry; the bytes are checked by the reader here.
      if (!/UNICODE_SUPPORT/.test(execFileSync('unzip', ['-v'], { encoding: 'utf8' })))
        return t.diagnostic('this unzip has no Unicode names: extraction not compared')
      execFileSync('unzip', ['-q', join(dir, 'a.zip'), '-d', join(dir, 'out')])
      assert.deepEqual(readdirSync(join(dir, 'out')).sort(), [
        'media',
        'reports',
        'top.txt',
        'uploads',
      ])
      assert.deepEqual(readdirSync(join(dir, 'out', 'uploads')).sort(), [
        'отчёт за ноябрь.csv',
        '報告書.txt',
      ])
      assert.equal(statSync(join(dir, 'out', 'media', 'empty.bin')).size, 0)
      for (const e of SAMPLE)
        assert.deepEqual(
          new Uint8Array(readFileSync(join(dir, 'out', e.path.replace(/^\//, '')))),
          e.bytes,
          e.path,
        )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('the guards of the writer', () => {
  const one = (path: string): ZipEntry => ({ path, bytes: text('x') })
  test('a name that leaves the archive, and a name twice, stop it', async () => {
    await assert.rejects(createZip([one('/a.txt'), one('/../b.txt')]), { code: 'bad-name' })
    await assert.rejects(createZip([one('/a.txt'), one('a.txt')]), { code: 'bad-name' })
    await assert.rejects(createZip([one('/a.txt'), one('//a.txt')]), { code: 'bad-name' })
    // Two names that differ are two files, also when only by case.
    assert.equal((await createZip([one('/a.txt'), one('/A.txt')])).entries, 2)
  })
  test('more than the total cap is refused; so is a stop', async () => {
    const huge = { length: ZIP_LIMITS.maxTotalBytes + 1 } as Uint8Array
    await assert.rejects(createZip([{ path: '/h.bin', bytes: huge }]), (err) => {
      assert.ok(err instanceof ZipError)
      assert.equal(err.code, 'too-large')
      return true
    })
    const stop = new AbortController()
    stop.abort()
    await assert.rejects(createZip([one('/a.txt')], { signal: stop.signal }), { code: 'aborted' })
  })
  test('the page gets a turn after every file', async () => {
    let turns = 0
    const seen: number[] = []
    await createZip(SAMPLE, {
      pause: async () => void (turns += 1),
      onProgress: (done) => seen.push(done),
    })
    assert.equal(turns, SAMPLE.length)
    assert.deepEqual(seen, [1, 2, 3, 4, 5, 6])
  })
})

describe('the whole workspace as one archive', () => {
  test('every file under its path, in order: text as UTF-8, bytes as they are', async () => {
    const files = new Workspace({ memory: true })
    await files.write('/uploads/таблица.csv', 'a,b\n1,2\n')
    await files.write('/media/pic.png', new Uint8Array([137, 80, 78, 71, 0, 255]))
    await files.write('/empty.txt', '')
    await files.write('/attachments/report.md', '# Report')
    const read = readZip(join_((await zipWorkspace(files)).parts))
    assert.deepEqual(
      read.map((e) => [e.name, e.data.toString('latin1').length]),
      [
        ['attachments/report.md', 8],
        ['empty.txt', 0],
        ['media/pic.png', 6],
        ['uploads/таблица.csv', 8],
      ],
    )
    assert.deepEqual(new Uint8Array(read[2].data), new Uint8Array([137, 80, 78, 71, 0, 255]))
    assert.equal(read[3].data.toString('utf8'), 'a,b\n1,2\n')
    assert.ok(
      read.every((e) => e.date >= (2026 - 1980) << 9),
      'dated when written',
    )
  })
  test('too much for one archive is refused before a file is read', async () => {
    const files = new Workspace({ memory: true })
    await files.write('/a.txt', 'a')
    let reads = 0
    const big = Object.create(files, {
      list: {
        value: async () => [
          {
            path: '/a.txt',
            mimeType: 'text/plain',
            encoding: 'utf8',
            size: ZIP_LIMITS.maxTotalBytes + 1,
            updatedAt: 0,
          },
        ],
      },
      read: { value: async () => void (reads += 1) },
    }) as Workspace
    await assert.rejects(zipWorkspace(big), { code: 'too-large' })
    assert.equal(reads, 0)
  })
  test('the file is named by the day', () => {
    assert.equal(archiveName(new Date(2026, 10, 28)), 'agent-files-2026-11-28.zip')
    assert.equal(archiveName(new Date(2027, 0, 5)), 'agent-files-2027-01-05.zip')
  })
})
