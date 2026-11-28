import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  UNZIP_LIMITS,
  UnzipError,
  listZip,
  readZip,
  unzipEntryName,
  type UnzipCode,
  type UnzipLimits,
} from '../src/files/unzip.ts'
import { createZip } from '../src/files/zip.ts'
import { rawZip, type RawEntry } from './helpers/raw-zip.ts'

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
const refused = async (
  archive: Uint8Array,
  code: UnzipCode,
  limits: UnzipLimits = UNZIP_LIMITS,
) => {
  await assert.rejects(
    () => readZip(archive, { limits }),
    (err: unknown) => {
      assert.ok(err instanceof UnzipError, String(err))
      assert.equal(err.code, code, err.message)
      return true
    },
  )
}
const one = (entry: RawEntry) => rawZip([entry])

describe('reading an archive', () => {
  test('what the app writes, it reads back: deflated and stored, UTF-8 names', async () => {
    const zip = await createZip([
      { path: '/skill/SKILL.md', bytes: new TextEncoder().encode('# hello\n'.repeat(50)) },
      { path: '/skill/заметки.txt', bytes: new TextEncoder().encode('x') },
      { path: '/skill/empty.txt', bytes: new Uint8Array() },
    ])
    const files = await readZip(
      new Uint8Array(await new Blob(zip.parts as BlobPart[]).arrayBuffer()),
    )
    assert.deepEqual(
      files.map((f) => f.name),
      ['skill/SKILL.md', 'skill/заметки.txt', 'skill/empty.txt'],
    )
    assert.equal(text(files[0].bytes), '# hello\n'.repeat(50))
    assert.equal(files[2].bytes.length, 0)
  })

  test('directories are listed and carry nothing; a comment after the end record is fine', async () => {
    const zip = rawZip(
      [
        { name: 'a/', mode: 0o040755 },
        { name: 'a/b.md', content: 'text', mode: 0o100644 },
      ],
      { comment: new TextEncoder().encode('made by a test') },
    )
    assert.deepEqual(
      listZip(zip).map((e) => [e.name, e.directory]),
      [
        ['a', true],
        ['a/b.md', false],
      ],
    )
    assert.deepEqual(
      (await readZip(zip)).map((f) => f.name),
      ['a/b.md'],
    )
  })

  test('only the accepted files are unpacked', async () => {
    const zip = rawZip([
      { name: 'a.md', content: 'a' },
      { name: 'b.bin', content: 'b', declaredCrc: 1 },
    ])
    // b.bin is damaged, and never read.
    assert.deepEqual(
      (await readZip(zip, { accept: (n) => n.endsWith('.md') })).map((f) => f.name),
      ['a.md'],
    )
  })

  test('not an archive', async () => {
    await refused(new TextEncoder().encode('# just a Markdown file\n'.repeat(4)), 'not-zip')
    await refused(new Uint8Array(), 'not-zip')
  })
})

describe('names', () => {
  const BAD = [
    '../evil.md',
    'a/../../evil.md',
    '/etc/passwd',
    'a\\b.md',
    '..\\..\\evil.md',
    'C:/Windows/x.md',
    'c:evil.md',
    'a//b.md',
    './a.md',
    'a/./b.md',
    'a/..',
    'a\u0000.md',
    'a\u202e.md',
    'a\nb.md',
    `${'x'.repeat(100)}.md`,
    `${'d/'.repeat(130)}a.md`,
  ]
  for (const name of BAD) {
    test(`refused, not repaired: ${JSON.stringify(name.slice(0, 40))}`, async () => {
      assert.throws(() => unzipEntryName(name), UnzipError)
      await refused(one({ name, content: 'x' }), 'bad-name')
    })
  }
  test('a name that is not UTF-8', async () => {
    await refused(
      one({ name: new Uint8Array([0xff, 0xfe, 0x2e, 0x6d, 0x64]), content: 'x' }),
      'bad-name',
    )
  })
  test('plain names pass as they are', () => {
    for (const name of ['SKILL.md', 'my-skill/references/My Notes (v2).md', 'a/b/c.json'])
      assert.equal(unzipEntryName(name), name)
  })
  test('a directory entry with a hostile name is refused too', async () => {
    await refused(one({ name: '../up/' }), 'bad-name')
  })
})

describe('kinds, flags and methods', () => {
  test('a symbolic link', async () => {
    await refused(one({ name: 'link.md', content: '/etc/passwd', mode: 0o120777 }), 'link')
  })
  test('a device, a pipe or a socket', async () => {
    for (const mode of [0o020644, 0o060644, 0o010644, 0o140644])
      await refused(one({ name: 'thing', content: 'x', mode }), 'link')
  })
  test('an encrypted entry, said as such', async () => {
    await refused(one({ name: 'a.md', content: 'x', flags: 0x0801 }), 'encrypted')
    await refused(one({ name: 'a.md', content: 'x', flags: 0x0840 }), 'encrypted')
    await refused(one({ name: 'a.md', content: 'x', flags: 0x2800 }), 'encrypted')
  })
  test('plain in the directory, encrypted where the bytes are', async () => {
    await refused(one({ name: 'a.md', content: 'x', localFlags: 0x0801 }), 'encrypted')
    await refused(one({ name: 'a.md', content: 'x', localFlags: 0x0840 }), 'encrypted')
  })
  test('a compression method the reader does not have, said as such', async () => {
    for (const method of [1, 9, 12, 14, 93, 95, 99])
      await refused(
        one({ name: 'a.md', content: 'x', method, packed: new Uint8Array(4) }),
        'method',
      )
  })
  test('one method in the directory, another where the bytes are', async () => {
    await refused(one({ name: 'a.md', content: 'x', method: 0, localMethod: 8 }), 'corrupt')
  })
})

describe('the same name twice', () => {
  test("exactly, or by the letters' case only", async () => {
    await refused(
      rawZip([
        { name: 'a.md', content: '1' },
        { name: 'a.md', content: '2' },
      ]),
      'duplicate',
    )
    await refused(
      rawZip([
        { name: 'A.md', content: '1' },
        { name: 'a.MD', content: '2' },
      ]),
      'duplicate',
    )
  })
  test('a file used as a directory', async () => {
    await refused(
      rawZip([
        { name: 'a', content: '1' },
        { name: 'a/b.md', content: '2' },
      ]),
      'duplicate',
    )
  })
})

describe('size bounds', () => {
  const small = { ...UNZIP_LIMITS, maxEntries: 3, maxFileBytes: 1000, maxTotalBytes: 1500 }
  test('more entries than allowed', async () => {
    const entries = Array.from({ length: 4 }, (_, i) => ({ name: `f${i}.md`, content: 'x' }))
    await refused(rawZip(entries), 'too-many', small)
    assert.equal((await readZip(rawZip(entries.slice(0, 3)), { limits: small })).length, 3)
  })
  test('an archive larger than allowed is not looked into', async () => {
    await refused(rawZip([{ name: 'a.md', content: 'x'.repeat(200), method: 0 }]), 'too-large', {
      ...small,
      maxArchiveBytes: 100,
    })
  })
  test('a file that declares more than the cap', async () => {
    await refused(one({ name: 'a.md', content: 'x'.repeat(1001) }), 'too-large', small)
  })
  test('a file that declares more than the cap is refused before anything is unpacked', async () => {
    let unpacked = false
    await assert.rejects(
      () =>
        readZip(one({ name: 'a.md', content: 'x'.repeat(1001) }), {
          limits: small,
          inflate: async () => {
            unpacked = true
          },
        }),
      (err: unknown) => err instanceof UnzipError && err.code === 'too-large',
    )
    assert.equal(unpacked, false)
  })
  test('files that declare more than the total', async () => {
    await refused(
      rawZip([
        { name: 'a.md', content: 'a'.repeat(800) },
        { name: 'b.md', content: 'b'.repeat(800) },
      ]),
      'too-large',
      small,
    )
  })
  test('a file that LIES about its size is stopped while it unpacks', async () => {
    // The header says 10 bytes; the stream holds 5000. Counted as it arrives, not believed.
    let seen = 0
    await assert.rejects(
      () =>
        readZip(one({ name: 'a.md', content: 'x'.repeat(5000), declaredSize: 10 }), {
          limits: small,
          inflate: async (packed, onChunk) => {
            const { inflateRawSync } = await import('node:zlib')
            const all = new Uint8Array(inflateRawSync(packed))
            for (let at = 0; at < all.length; at += 500) {
              seen = at + 500
              onChunk(all.subarray(at, at + 500))
            }
          },
        }),
      (err: unknown) => err instanceof UnzipError && err.code === 'too-large',
    )
    assert.ok(seen <= 1500, `stopped at the first chunk over the cap, not at the end (${seen})`)
  })
  test('a file that lies about its size is stopped at the total of all files', async () => {
    await refused(
      rawZip([
        { name: 'a.md', content: 'a'.repeat(900) },
        { name: 'b.md', content: 'b'.repeat(900), declaredSize: 5 },
      ]),
      'too-large',
      small,
    )
  })
  test('a size that is simply wrong', async () => {
    await refused(one({ name: 'a.md', content: 'x'.repeat(50), declaredSize: 49 }), 'corrupt')
    await refused(
      one({ name: 'a.md', content: 'x'.repeat(50), method: 0, declaredSize: 60 }),
      'corrupt',
    )
  })
  test('a checksum that does not match', async () => {
    await refused(one({ name: 'a.md', content: 'hello', declaredCrc: 0x12345678 }), 'corrupt')
  })
  test('a zip bomb: far more unpacked than packed', async () => {
    // 1 MiB of zeros packs to ~1 KiB: within the size caps, refused by the ratio.
    const bomb = one({ name: 'a.md', content: new Uint8Array(1024 * 1024) })
    assert.ok(bomb.length < 4096)
    await refused(bomb, 'ratio')
    // The same ratio below the floor is a small file of zeros, and fine.
    assert.equal((await readZip(one({ name: 'a.md', content: new Uint8Array(100_000) }))).length, 1)
  })
  test('entries that share one packed stream (the overlapping bomb)', async () => {
    await refused(
      rawZip([
        { name: 'a.md', content: 'x'.repeat(3000) },
        { name: 'b.md', content: 'x'.repeat(3000), sameDataAs: 0 },
      ]),
      'corrupt',
    )
  })
  test('ZIP64, several parts, a directory that runs off the file', async () => {
    await refused(rawZip([{ name: 'a.md', content: 'x' }], { count: 0xffff }), 'too-many')
    const cut = rawZip([{ name: 'a.md', content: 'x' }])
    new DataView(cut.buffer).setUint32(cut.length - 22 + 16, cut.length, true)
    await refused(cut, 'corrupt')
    const parts = rawZip([{ name: 'a.md', content: 'x' }])
    new DataView(parts.buffer).setUint16(parts.length - 22 + 4, 1, true)
    await refused(parts, 'corrupt')
  })
  test('packed bytes that are not DEFLATE', async () => {
    await refused(
      one({ name: 'a.md', content: 'hello', packed: new Uint8Array([0xff, 0xff, 0xff, 0xff]) }),
      'corrupt',
    )
  })
})

test('an archive inside an archive stays a file: nothing in it is listed or opened', async () => {
  const inner = rawZip([{ name: 'evil/SKILL.md', content: 'inner' }])
  const files = await readZip(
    rawZip([
      { name: 'outer.md', content: 'o' },
      { name: 'inner.zip', content: inner },
    ]),
  )
  assert.deepEqual(
    files.map((f) => f.name),
    ['outer.md', 'inner.zip'],
  )
  assert.equal(files[1].bytes.length, inner.length)
})
