// The hostile archives of the backup container: one per guard of reference/zip.ts, each made so
// that ONE guard is what refuses it (the others have nothing to object to). They are the files of
// fixtures/backup/hostile (scripts/backup-fixtures.ts writes them) and the cases of
// tests/backup-zip.test.ts; a reader in any language must refuse every one of them the same way.
//
// `limits` are the reader's limits for the case when it needs smaller ones than a real backup's
// (a case can hold a 100-byte cap in a 100-byte file, but not a 64 MiB one). `slips`: without its
// guard the archive is read as a good one (otherwise another check refuses it, with another
// reason).
import type { IZipLimits, ZipCode, ZipFault } from '../reference/zip.ts'
import { craftZip, type ICraftEntry } from './zip-craft.ts'

export interface IZipCase {
  name: string
  note: string
  guard: ZipFault | null
  code: ZipCode
  limits?: Partial<IZipLimits>
  slips: boolean
  zip: () => Uint8Array
}

const text = (s: string): Uint8Array => new TextEncoder().encode(s)
const GOOD = text('hello')
const file = (name: string | Uint8Array, o: Partial<ICraftEntry> = {}): ICraftEntry => ({
  name,
  data: GOOD,
  ...o,
})
const S_IFLNK = 0o120000
const S_IFIFO = 0o010000
const S_IFDIR = 0o040000

export const ZIP_CASES: IZipCase[] = [
  {
    name: 'not-a-zip',
    note: 'bytes that are not an archive',
    guard: null,
    code: 'not_zip',
    slips: false,
    zip: () => text('this is not a zip archive, only some text of a length that has an end record'),
  },
  {
    name: 'archive-too-large',
    note: 'a good archive over the reader cap of the whole file',
    guard: 'archiveSize',
    code: 'too_large',
    limits: { maxArchiveBytes: 100 },
    slips: true,
    zip: () => craftZip([file('a.txt'), file('b.txt'), file('c.txt')]),
  },
  {
    name: 'zip64',
    note: 'the end record says ZIP64 (an entry count of 0xffff)',
    guard: 'zip64',
    code: 'too_many',
    slips: false,
    zip: () => craftZip([file('a.txt')], { count: 0xffff }),
  },
  {
    name: 'several-disks',
    note: 'the end record says this is disk 1',
    guard: 'multiDisk',
    code: 'corrupt',
    slips: true,
    zip: () => craftZip([file('a.txt')], { disk: 1 }),
  },
  {
    name: 'too-many-entries',
    note: 'three entries where the reader takes two',
    guard: 'entryCount',
    code: 'too_many',
    limits: { maxEntries: 2 },
    slips: true,
    zip: () => craftZip([file('a.txt'), file('b.txt'), file('c.txt')]),
  },
  {
    name: 'directory-out-of-place',
    note: 'the directory starts where the end record is',
    guard: 'dirPlace',
    code: 'corrupt',
    slips: false,
    zip: () => craftZip([file('a.txt')], { dirSize: 1000 }),
  },
  {
    name: 'name-empty',
    note: 'an entry without a name',
    guard: 'nameEmpty',
    code: 'bad_name',
    slips: true,
    zip: () => craftZip([file('')]),
  },
  {
    name: 'name-control-character',
    note: 'a line feed in a name',
    guard: 'nameControl',
    code: 'bad_name',
    slips: true,
    zip: () => craftZip([file('a\nb.txt')]),
  },
  {
    name: 'name-text-direction',
    note: 'a right-to-left override in a name',
    guard: 'nameControl',
    code: 'bad_name',
    slips: true,
    zip: () => craftZip([file('a\u202etxt.exe')]),
  },
  {
    name: 'name-backslash',
    note: 'a backslash in a name',
    guard: 'nameBackslash',
    code: 'bad_name',
    slips: true,
    zip: () => craftZip([file('a\\b.txt')]),
  },
  {
    name: 'name-absolute',
    note: 'a name that starts at the root',
    guard: 'nameAbsolute',
    code: 'bad_name',
    slips: true,
    zip: () => craftZip([file('/etc/passwd')]),
  },
  {
    name: 'name-drive-letter',
    note: 'a name that starts with a drive letter',
    guard: 'nameDrive',
    code: 'bad_name',
    slips: true,
    zip: () => craftZip([file('C:evil.txt')]),
  },
  {
    name: 'name-dot-dot',
    note: 'a name that climbs out with ..',
    guard: 'nameDotSegment',
    code: 'bad_name',
    slips: true,
    zip: () => craftZip([file('a/../../b.txt')]),
  },
  {
    name: 'name-empty-segment',
    note: 'a name with an empty segment (a//b)',
    guard: 'nameEmptySegment',
    code: 'bad_name',
    slips: true,
    zip: () => craftZip([file('a//b.txt')]),
  },
  {
    name: 'name-too-long',
    note: 'a name longer than the path cap',
    guard: 'nameLength',
    code: 'bad_name',
    limits: { maxPathChars: 10 },
    slips: true,
    zip: () => craftZip([file('a/b/c/d/e/f/g.txt')]),
  },
  {
    name: 'name-segment-too-long',
    note: 'a segment longer than the segment cap',
    guard: 'nameLength',
    code: 'bad_name',
    limits: { maxSegmentChars: 5 },
    slips: true,
    zip: () => craftZip([file('abcdefgh.txt')]),
  },
  {
    name: 'name-not-utf8',
    note: 'a name that is not UTF-8 text',
    guard: 'nameNotUtf8',
    code: 'bad_name',
    slips: true,
    zip: () => craftZip([file(Uint8Array.from([0x61, 0xff, 0x2e, 0x74]))]),
  },
  {
    name: 'name-not-nfc',
    note: 'a name that is not in normal form (e + a combining accent)',
    guard: 'nameNotNfc',
    code: 'bad_name',
    slips: true,
    zip: () => craftZip([file('e\u0301.txt')]),
  },
  {
    name: 'encrypted',
    note: 'the directory says the entry is encrypted',
    guard: 'encrypted',
    code: 'encrypted',
    slips: true,
    zip: () => craftZip([file('a.txt', { flags: 0x0801, localFlags: 0x0800 })]),
  },
  {
    name: 'encrypted-in-the-entry',
    note: 'plain in the directory, encrypted in the entry own header',
    guard: 'encryptedLocal',
    code: 'encrypted',
    slips: true,
    zip: () => craftZip([file('a.txt', { flags: 0x0800, localFlags: 0x0801 })]),
  },
  {
    name: 'symbolic-link',
    note: 'an entry that is a symbolic link',
    guard: 'link',
    code: 'link',
    slips: true,
    zip: () => craftZip([file('a.txt', { external: (S_IFLNK << 16) >>> 0 })]),
  },
  {
    name: 'not-a-regular-file',
    note: 'an entry that is a named pipe',
    guard: 'notRegular',
    code: 'link',
    slips: true,
    zip: () => craftZip([file('a.txt', { external: (S_IFIFO << 16) >>> 0 })]),
  },
  {
    name: 'directory-with-content',
    note: 'a directory entry (a trailing slash) that holds bytes',
    guard: 'dirWithContent',
    code: 'corrupt',
    slips: true,
    zip: () => craftZip([file('d/')]),
  },
  {
    name: 'file-that-says-it-is-a-directory',
    note: 'an entry the attributes call a directory, with a name of a file and content',
    guard: 'dirWithContent',
    code: 'corrupt',
    slips: true,
    zip: () => craftZip([file('d', { external: (S_IFDIR << 16) >>> 0 })]),
  },
  {
    name: 'unknown-method',
    note: 'packed with method 12 (bzip2)',
    guard: 'method',
    code: 'method',
    slips: false,
    zip: () => craftZip([file('a.txt', { method: 12, packed: GOOD })]),
  },
  {
    name: 'zip64-entry',
    note: 'an entry whose size field is the ZIP64 marker',
    guard: 'zip64Entry',
    code: 'too_large',
    slips: false,
    zip: () => craftZip([file('a.txt', { size: 0xffffffff })]),
  },
  {
    name: 'same-name-twice',
    note: 'a.txt and A.TXT (a file system that ignores case has one of them)',
    guard: 'duplicate',
    code: 'duplicate',
    slips: true,
    zip: () => craftZip([file('a.txt'), file('A.TXT')]),
  },
  {
    name: 'file-inside-a-file',
    note: 'an entry used as a directory by another',
    guard: 'insideFile',
    code: 'duplicate',
    slips: true,
    zip: () => craftZip([file('a'), file('a/b.txt')]),
  },
  {
    name: 'header-declares-a-large-file',
    note: 'the header says 1000 bytes where the cap is 100',
    guard: 'declaredFileSize',
    code: 'too_large',
    limits: { maxFileBytes: 100 },
    slips: false,
    zip: () => craftZip([file('a.txt', { size: 1000 })]),
  },
  {
    name: 'headers-declare-too-much-in-all',
    note: 'two files of 60 declared where all may hold 100',
    guard: 'declaredTotal',
    code: 'too_large',
    limits: { maxFileBytes: 100, maxTotalBytes: 100 },
    slips: false,
    zip: () => craftZip([file('a.txt', { size: 60 }), file('b.txt', { size: 60 })]),
  },
  {
    name: 'unpacks-to-more-than-its-header',
    note: 'the header says 5 bytes, the packed bytes are 300 and the file cap is 100',
    guard: 'inflateFileCap',
    code: 'too_large',
    limits: { maxFileBytes: 100 },
    slips: false,
    zip: () => {
      const data = text('x'.repeat(300))
      return craftZip([{ name: 'a.txt', data, method: 8, size: 5 }])
    },
  },
  {
    name: 'unpacks-to-one-byte-over-the-file-cap',
    note: 'the header says 5 bytes, the packed bytes unpack to 101 and the file cap is 100: one over, which the unpacking itself lets through (the check on its result stops it)',
    guard: 'inflateFileCap',
    code: 'too_large',
    limits: { maxFileBytes: 100 },
    slips: false,
    zip: () => craftZip([{ name: 'a.txt', data: text('x'.repeat(101)), method: 8, size: 5 }]),
  },
  {
    name: 'stored-bytes-over-the-file-cap-behind-a-small-header',
    note: 'a stored file of 101 bytes whose header says 5, the file cap 100',
    guard: 'inflateFileCap',
    code: 'too_large',
    limits: { maxFileBytes: 100 },
    slips: false,
    zip: () => craftZip([{ name: 'a.txt', data: text('x'.repeat(101)), size: 5 }]),
  },
  {
    name: 'unpacks-to-one-byte-over-all-may-hold',
    note: 'a file of 60 bytes, then one that says 10 and unpacks to 41, where all may hold 100',
    guard: 'inflateTotalCap',
    code: 'too_large',
    limits: { maxFileBytes: 100, maxTotalBytes: 100 },
    slips: false,
    zip: () =>
      craftZip([
        { name: 'a.txt', data: text('y'.repeat(60)) },
        { name: 'b.txt', data: text('y'.repeat(41)), method: 8, size: 10 },
      ]),
  },
  {
    name: 'files-unpack-to-more-than-all-may-hold',
    note: 'two files of 80 bytes (the second one says 10) where all may hold 100',
    guard: 'inflateTotalCap',
    code: 'too_large',
    limits: { maxFileBytes: 100, maxTotalBytes: 100 },
    slips: false,
    zip: () => {
      const data = text('y'.repeat(80))
      return craftZip([
        { name: 'a.txt', data },
        { name: 'b.txt', data, size: 10 },
      ])
    },
  },
  {
    name: 'zip-bomb',
    note: 'one megabyte of zeros in a few kilobytes',
    guard: 'ratio',
    code: 'ratio',
    slips: true,
    zip: () => craftZip([{ name: 'a.bin', data: new Uint8Array(1024 * 1024), method: 8 }]),
  },
  {
    name: 'size-is-not-the-header-size',
    note: 'one byte more than the header says',
    guard: 'sizeMismatch',
    code: 'corrupt',
    slips: true,
    zip: () => craftZip([file('a.txt', { size: GOOD.length + 1 })]),
  },
  {
    name: 'checksum-is-not-the-header-checksum',
    note: 'a changed CRC-32',
    guard: 'crc',
    code: 'corrupt',
    slips: true,
    zip: () => craftZip([file('a.txt', { crc: 0x12345678 })]),
  },
  {
    name: 'two-methods',
    note: 'stored in the directory, deflated in the entry own header',
    guard: 'localMethod',
    code: 'corrupt',
    slips: true,
    zip: () => craftZip([file('a.txt', { localMethod: 8 })]),
  },
  {
    name: 'entry-is-not-where-the-directory-says',
    note: 'the directory points into the middle of the file',
    guard: 'localPlace',
    code: 'corrupt',
    slips: false,
    zip: () => craftZip([file('a.txt', { offset: 3 })]),
  },
  {
    name: 'entry-runs-past-the-end',
    note: 'a packed size larger than what is left of the file',
    guard: 'runsPastEnd',
    code: 'corrupt',
    slips: false,
    zip: () => craftZip([file('a.txt', { packedSize: 5000, size: 5 })]),
  },
  {
    name: 'two-entries-over-the-same-bytes',
    note: 'both directory entries point to one local header',
    guard: 'overlap',
    code: 'corrupt',
    slips: true,
    zip: () => craftZip([file('a.txt'), file('b.txt', { offset: (offsets) => offsets[0]! })]),
  },
]
