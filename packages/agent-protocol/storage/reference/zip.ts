// The container of a backup: a ZIP archive, READ as somebody else's bytes. The reference reader and
// writer; the guards are those of the web app's `files/unzip.ts` and the Flutter app's
// `skills/unzip.dart`, said once here with a hostile archive for each (fixtures/backup/hostile) and
// a deliberately broken variant of the reader for each (`ZipFault`: tests/backup-zip.test.ts proves
// that without the guard the archive is not refused the way it must be). An archive is refused,
// never repaired, when it could mean something other than plain files with plain names:
//
// - a name that is empty, not UTF-8 or not NFC, absolute, with a backslash, a drive letter, a `.`
//   `..` or empty segment, a control or text-direction character, or too long;
// - a symbolic link or any entry that is not a regular file or a directory;
// - an encrypted entry (in the directory or in the entry's own header), a method other than
//   stored / deflate, ZIP64, an archive in several parts;
// - the same name twice (also when only the case differs), or a file used as a directory;
// - more entries, a larger file or more bytes in all than the limits - counted on what is REALLY
//   unpacked, never on what a header says - and a file that unpacks to far more than it packs
//   (a zip bomb), or entries that share packed bytes;
// - a file whose size or CRC-32 is not what its header says.
import { deflateRawSync, inflateRawSync } from 'node:zlib'

export type ZipCode =
  | 'not_zip'
  | 'corrupt'
  | 'too_many'
  | 'too_large'
  | 'ratio'
  | 'bad_name'
  | 'link'
  | 'encrypted'
  | 'method'
  | 'duplicate'

export class ZipError extends Error {
  readonly code: ZipCode
  // The guard that refused it (the `ZipFault` that switches that guard off).
  readonly guard: ZipFault | undefined
  readonly entry?: string
  constructor(code: ZipCode, message: string, entry?: string, guard?: ZipFault) {
    super(message)
    this.name = 'ZipError'
    this.code = code
    this.guard = guard
    if (entry !== undefined) this.entry = entry.slice(0, 120)
  }
}

export interface IZipLimits {
  maxArchiveBytes: number
  maxEntries: number
  maxFileBytes: number
  maxTotalBytes: number
  maxRatio: number
  ratioFloorBytes: number
  maxPathChars: number
  maxSegmentChars: number
}

// Every guard the reader has, one name each: `faults` switches it OFF (a mutant of the reader).
export type ZipFault =
  | 'archiveSize'
  | 'zip64'
  | 'multiDisk'
  | 'entryCount'
  | 'dirPlace'
  | 'nameEmpty'
  | 'nameControl'
  | 'nameBackslash'
  | 'nameAbsolute'
  | 'nameDrive'
  | 'nameDotSegment'
  | 'nameEmptySegment'
  | 'nameLength'
  | 'nameNotUtf8'
  | 'nameNotNfc'
  | 'encrypted'
  | 'encryptedLocal'
  | 'link'
  | 'notRegular'
  | 'dirWithContent'
  | 'method'
  | 'zip64Entry'
  | 'duplicate'
  | 'insideFile'
  | 'declaredFileSize'
  | 'declaredTotal'
  | 'inflateFileCap'
  | 'inflateTotalCap'
  | 'ratio'
  | 'sizeMismatch'
  | 'crc'
  | 'localMethod'
  | 'localPlace'
  | 'runsPastEnd'
  | 'overlap'

export const ZIP_FAULTS: ZipFault[] = [
  'archiveSize',
  'zip64',
  'multiDisk',
  'entryCount',
  'dirPlace',
  'nameEmpty',
  'nameControl',
  'nameBackslash',
  'nameAbsolute',
  'nameDrive',
  'nameDotSegment',
  'nameEmptySegment',
  'nameLength',
  'nameNotUtf8',
  'nameNotNfc',
  'encrypted',
  'encryptedLocal',
  'link',
  'notRegular',
  'dirWithContent',
  'method',
  'zip64Entry',
  'duplicate',
  'insideFile',
  'declaredFileSize',
  'declaredTotal',
  'inflateFileCap',
  'inflateTotalCap',
  'ratio',
  'sizeMismatch',
  'crc',
  'localMethod',
  'localPlace',
  'runsPastEnd',
  'overlap',
]

export interface IZipDirEntry {
  // Relative, `/`-separated, every segment a real name.
  name: string
  directory: boolean
  method: 0 | 8
  crc: number
  packedSize: number
  size: number
  // Where its local header starts.
  offset: number
  // True when the name in the archive was not in normal form (NFC) and `name` is its normal form
  // (only when the reader was told to normalise; else such a name is refused).
  normalized?: boolean
}

export interface IZipFile {
  name: string
  bytes: Uint8Array
}

const EOCD = 0x06054b50
const CENTRAL = 0x02014b50
const LOCAL = 0x04034b50
const ZIP64_LOCATOR = 0x07064b50

// C0 controls, DEL, C1 controls, and the characters that reorder or hide text.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/

const S_IFMT = 0o170000
const S_IFREG = 0o100000
const S_IFDIR = 0o040000
const S_IFLNK = 0o120000

let table: Uint32Array | undefined
export const crc32 = (bytes: Uint8Array): number => {
  if (!table) {
    table = new Uint32Array(256)
    for (let n = 0; n < 256; n += 1) {
      let c = n
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      table[n] = c >>> 0
    }
  }
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i += 1) crc = table[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

const has = (faults: readonly ZipFault[], f: ZipFault): boolean => faults.includes(f)

// An entry's name as it may be used (the relative path a `/`-joined list of real names makes).
export const checkEntryName = (
  raw: string,
  limits: IZipLimits,
  faults: readonly ZipFault[] = [],
): string => {
  const bad = (guard: ZipFault, why: string): ZipError =>
    new ZipError('bad_name', `"${raw}": ${why}`, raw, guard)
  if (!raw && !has(faults, 'nameEmpty')) throw bad('nameEmpty', 'the name is empty')
  if (UNSAFE.test(raw) && !has(faults, 'nameControl'))
    throw bad('nameControl', 'the name has a control character')
  if (raw.includes('\\') && !has(faults, 'nameBackslash'))
    throw bad('nameBackslash', 'the name has a backslash')
  if (raw.startsWith('/') && !has(faults, 'nameAbsolute'))
    throw bad('nameAbsolute', 'the name is absolute')
  if (/^[a-zA-Z]:/.test(raw) && !has(faults, 'nameDrive'))
    throw bad('nameDrive', 'the name has a drive letter')
  if (raw.length > limits.maxPathChars && !has(faults, 'nameLength'))
    throw bad('nameLength', 'the name is too long')
  // The segments after a leading slash (that one is `nameAbsolute`'s).
  const segments = raw.split('/')
  if (raw.startsWith('/')) segments.shift()
  for (const segment of segments) {
    if (!segment && raw !== '' && !has(faults, 'nameEmptySegment'))
      throw bad('nameEmptySegment', 'the name has an empty segment')
    if ((segment === '.' || segment === '..') && !has(faults, 'nameDotSegment'))
      throw bad('nameDotSegment', 'the name has a "." or ".." segment')
    if (segment.length > limits.maxSegmentChars && !has(faults, 'nameLength'))
      throw bad('nameLength', 'a part of the name is too long')
  }
  return raw
}

const decodeName = (
  bytes: Uint8Array,
  faults: readonly ZipFault[],
  normalise: boolean,
): { text: string; normalized: boolean } => {
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    if (!has(faults, 'nameNotUtf8'))
      throw new ZipError(
        'bad_name',
        'a name in the archive is not UTF-8 text',
        undefined,
        'nameNotUtf8',
      )
    text = new TextDecoder('utf-8').decode(bytes)
  }
  const nfc = text.normalize('NFC')
  if (nfc !== text) {
    // The web app's reader takes a name as its normal form; a reader that is told to do so does too
    // (and says it did), else it refuses the name.
    if (normalise) return { text: nfc, normalized: true }
    if (!has(faults, 'nameNotNfc'))
      throw new ZipError(
        'bad_name',
        'a name in the archive is not in normal form (NFC)',
        undefined,
        'nameNotNfc',
      )
  }
  return { text, normalized: false }
}

// The archive's central directory, every entry checked. Nothing is unpacked here.
export const listZip = (
  archive: Uint8Array,
  limits: IZipLimits,
  faults: readonly ZipFault[] = [],
  o: { normalise?: boolean } = {},
): IZipDirEntry[] => {
  if (archive.length > limits.maxArchiveBytes && !has(faults, 'archiveSize'))
    throw new ZipError(
      'too_large',
      `the archive is larger than ${limits.maxArchiveBytes} bytes`,
      undefined,
      'archiveSize',
    )
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength)
  // The end record: 22 bytes and a comment of at most 65 535, searched from the end.
  let end = -1
  for (let at = archive.length - 22; at >= Math.max(0, archive.length - 22 - 0xffff); at -= 1) {
    if (
      view.getUint32(at, true) === EOCD &&
      at + 22 + view.getUint16(at + 20, true) <= archive.length
    ) {
      end = at
      break
    }
  }
  if (end < 0) throw new ZipError('not_zip', 'this is not a ZIP archive')
  const disk = view.getUint16(end + 4, true)
  const count = view.getUint16(end + 10, true)
  const dirSize = view.getUint32(end + 12, true)
  const dirOffset = view.getUint32(end + 16, true)
  const zip64 =
    count === 0xffff ||
    dirSize === 0xffffffff ||
    dirOffset === 0xffffffff ||
    (end >= 20 && view.getUint32(end - 20, true) === ZIP64_LOCATOR)
  // An archive that needs ZIP64 holds more than any backup ever has.
  if (zip64 && !has(faults, 'zip64'))
    throw new ZipError(
      'too_many',
      'the archive is in the ZIP64 format: too large',
      undefined,
      'zip64',
    )
  if (
    (disk !== 0 ||
      view.getUint16(end + 6, true) !== 0 ||
      view.getUint16(end + 8, true) !== count) &&
    !has(faults, 'multiDisk')
  )
    throw new ZipError('corrupt', 'the archive is one part of several', undefined, 'multiDisk')
  if (count > limits.maxEntries && !has(faults, 'entryCount'))
    throw new ZipError(
      'too_many',
      `more than ${limits.maxEntries} entries`,
      undefined,
      'entryCount',
    )
  if (dirOffset + dirSize > end && !has(faults, 'dirPlace'))
    throw new ZipError('corrupt', 'the directory is out of place', undefined, 'dirPlace')

  const entries: IZipDirEntry[] = []
  const seen = new Set<string>()
  let declared = 0
  let at = dirOffset
  for (let i = 0; i < count; i += 1) {
    if (at + 46 > end || view.getUint32(at, true) !== CENTRAL)
      throw new ZipError('corrupt', 'the directory is damaged')
    const madeBy = view.getUint16(at + 4, true)
    const flags = view.getUint16(at + 8, true)
    const method = view.getUint16(at + 10, true)
    const crc = view.getUint32(at + 16, true)
    const packedSize = view.getUint32(at + 20, true)
    const size = view.getUint32(at + 24, true)
    const nameLength = view.getUint16(at + 28, true)
    const extraLength = view.getUint16(at + 30, true)
    const commentLength = view.getUint16(at + 32, true)
    const external = view.getUint32(at + 38, true)
    const offset = view.getUint32(at + 42, true)
    const next = at + 46 + nameLength + extraLength + commentLength
    if (next > end) throw new ZipError('corrupt', 'the directory is damaged')
    const decoded = decodeName(
      archive.subarray(at + 46, at + 46 + nameLength),
      faults,
      o.normalise === true,
    )
    const rawName = decoded.text
    at = next

    const directory = rawName.endsWith('/')
    const name = checkEntryName(
      directory ? rawName.replace(/(?<!\/)\/+$/, '') : rawName,
      limits,
      faults,
    )
    // Bit 0: encrypted; bit 6: strong encryption; bit 13: the directory itself is masked.
    if (flags & 0x2041 && !has(faults, 'encrypted'))
      throw new ZipError('encrypted', `"${name}" is encrypted`, name, 'encrypted')
    // What kind of thing it is, where the archive says (made on Unix: host 3).
    if (madeBy >> 8 === 3) {
      const type = (external >>> 16) & S_IFMT
      if (type === S_IFLNK && !has(faults, 'link'))
        throw new ZipError('link', `"${name}" is a symbolic link`, name, 'link')
      if (
        type !== 0 &&
        type !== S_IFREG &&
        type !== S_IFDIR &&
        type !== S_IFLNK &&
        !has(faults, 'notRegular')
      )
        throw new ZipError('link', `"${name}" is not a regular file`, name, 'notRegular')
      if (type === S_IFDIR && !directory && size > 0 && !has(faults, 'dirWithContent'))
        throw new ZipError(
          'corrupt',
          `"${name}" is a directory with content`,
          name,
          'dirWithContent',
        )
    }
    if (method !== 0 && method !== 8 && !has(faults, 'method'))
      throw new ZipError('method', `"${name}" is packed with method ${method}`, name, 'method')
    if (
      (packedSize === 0xffffffff || size === 0xffffffff || offset === 0xffffffff) &&
      !has(faults, 'zip64Entry')
    )
      throw new ZipError('too_large', `"${name}" needs the ZIP64 format`, name, 'zip64Entry')
    const key = name.toLowerCase()
    if (seen.has(key) && !has(faults, 'duplicate'))
      throw new ZipError('duplicate', `"${name}" is there twice`, name, 'duplicate')
    seen.add(key)
    if (directory) {
      if ((size > 0 || packedSize > 0) && !has(faults, 'dirWithContent'))
        throw new ZipError(
          'corrupt',
          `"${name}" is a directory with content`,
          name,
          'dirWithContent',
        )
      entries.push({ name, directory, method: 0, crc, packedSize: 0, size: 0, offset })
      continue
    }
    // What the headers declare is refused early; what is really there is counted in `readZip`.
    if (size > limits.maxFileBytes && !has(faults, 'declaredFileSize'))
      throw new ZipError(
        'too_large',
        `"${name}" is larger than ${limits.maxFileBytes} bytes`,
        name,
        'declaredFileSize',
      )
    declared += size
    if (declared > limits.maxTotalBytes && !has(faults, 'declaredTotal'))
      throw new ZipError(
        'too_large',
        `more than ${limits.maxTotalBytes} bytes in all`,
        undefined,
        'declaredTotal',
      )
    entries.push({
      name,
      directory,
      method: method as 0 | 8,
      crc,
      packedSize,
      size,
      offset,
      ...(decoded.normalized ? { normalized: true } : {}),
    })
  }
  // A file used as a directory by another entry.
  if (!has(faults, 'insideFile')) {
    const files = new Set(entries.filter((e) => !e.directory).map((e) => e.name.toLowerCase()))
    for (const e of entries) {
      const parts = e.name.toLowerCase().split('/')
      for (let n = 1; n < parts.length; n += 1)
        if (files.has(parts.slice(0, n).join('/')))
          throw new ZipError('duplicate', `"${e.name}" is inside a file`, e.name, 'insideFile')
    }
  }
  return entries
}

// Where an entry's packed bytes are, by its local header.
const dataRange = (
  archive: Uint8Array,
  entry: IZipDirEntry,
  faults: readonly ZipFault[],
): { start: number; end: number } => {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength)
  const at = entry.offset
  if (
    (at + 30 > archive.length || view.getUint32(at, true) !== LOCAL) &&
    !has(faults, 'localPlace')
  )
    throw new ZipError(
      'corrupt',
      `"${entry.name}" is not where the directory says`,
      entry.name,
      'localPlace',
    )
  // The local header repeats the flags and the method: an entry cannot be plain in the
  // directory and something else where its bytes are.
  if (view.getUint16(at + 6, true) & 0x41 && !has(faults, 'encryptedLocal'))
    throw new ZipError('encrypted', `"${entry.name}" is encrypted`, entry.name, 'encryptedLocal')
  if (view.getUint16(at + 8, true) !== entry.method && !has(faults, 'localMethod'))
    throw new ZipError(
      'corrupt',
      `"${entry.name}" names two compression methods`,
      entry.name,
      'localMethod',
    )
  const start = at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true)
  const end = start + entry.packedSize
  if (end > archive.length && !has(faults, 'runsPastEnd'))
    throw new ZipError('corrupt', `"${entry.name}" runs past the end`, entry.name, 'runsPastEnd')
  return { start, end: Math.min(end, archive.length) }
}

export interface IReadZipOptions {
  limits: IZipLimits
  faults?: readonly ZipFault[]
  // Which files to unpack (default: all). The others are not read at all.
  accept?: (name: string) => boolean
  // Read a name that is not in normal form (NFC) as its normal form, instead of refusing it.
  normalise?: boolean
}

// The files of an archive, unpacked ONE AT A TIME (a generator: what is held is the archive and
// one file). Every bound holds on what is really unpacked: the unpacking stops at the first byte
// over the file's cap, the total or the ratio to the packed size.
export function* unzipEach(archive: Uint8Array, o: IReadZipOptions): Generator<IZipFile> {
  const { limits } = o
  const faults = o.faults ?? []
  const entries = listZip(archive, limits, faults, { normalise: o.normalise === true }).filter(
    (e) => !e.directory,
  )
  // No two entries over the same packed bytes (one small deflate stream read as many files).
  const ranges = entries
    .map((e) => ({ name: e.name, ...dataRange(archive, e, faults), from: e.offset }))
    .sort((a, b) => a.from - b.from)
  if (!has(faults, 'overlap'))
    for (let i = 1; i < ranges.length; i += 1)
      if (ranges[i]!.from < ranges[i - 1]!.end)
        throw new ZipError(
          'corrupt',
          `"${ranges[i]!.name}" overlaps another file`,
          ranges[i]!.name,
          'overlap',
        )

  let total = 0
  for (const entry of entries) {
    if (o.accept && !o.accept(entry.name)) continue
    const { start, end } = dataRange(archive, entry, faults)
    const packed = archive.subarray(start, end)
    // What may still be unpacked, by each bound (a guard switched off has none).
    const capFile = has(faults, 'inflateFileCap') ? Infinity : limits.maxFileBytes
    const capTotal = has(faults, 'inflateTotalCap') ? Infinity : limits.maxTotalBytes - total
    const capRatio = has(faults, 'ratio')
      ? Infinity
      : Math.max(limits.ratioFloorBytes, packed.length * limits.maxRatio)
    const cap = Math.min(capFile, capTotal, capRatio)
    const over = (): ZipError =>
      cap === capFile
        ? new ZipError('too_large', `"${entry.name}" is too large`, entry.name, 'inflateFileCap')
        : cap === capTotal
          ? new ZipError(
              'too_large',
              `more than ${limits.maxTotalBytes} bytes in all`,
              undefined,
              'inflateTotalCap',
            )
          : new ZipError(
              'ratio',
              `"${entry.name}" unpacks to far more than its size`,
              entry.name,
              'ratio',
            )
    let bytes: Uint8Array
    if (entry.method === 0) {
      if (packed.length > cap) throw over()
      bytes = packed
    } else {
      try {
        bytes = inflateRawSync(packed, Number.isFinite(cap) ? { maxOutputLength: cap + 1 } : {})
      } catch (err) {
        if ((err as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') throw over()
        throw new ZipError('corrupt', `"${entry.name}" is damaged`, entry.name)
      }
      if (bytes.length > cap) throw over()
    }
    total += bytes.length
    if (bytes.length !== entry.size && !has(faults, 'sizeMismatch'))
      throw new ZipError(
        'corrupt',
        `"${entry.name}" is not the size its header says`,
        entry.name,
        'sizeMismatch',
      )
    if (crc32(bytes) !== entry.crc && !has(faults, 'crc'))
      throw new ZipError(
        'corrupt',
        `"${entry.name}" does not match its checksum`,
        entry.name,
        'crc',
      )
    yield { name: entry.name, bytes: new Uint8Array(bytes) }
  }
}

export const readZip = (archive: Uint8Array, o: IReadZipOptions): IZipFile[] => [
  ...unzipEach(archive, o),
]

// ---- the writer

export interface IZipEntryIn {
  name: string
  bytes: Uint8Array
}

const u16 = (n: number): number[] => [n & 0xff, (n >>> 8) & 0xff]
const u32 = (n: number): number[] => [
  n & 0xff,
  (n >>> 8) & 0xff,
  (n >>> 16) & 0xff,
  (n >>> 24) & 0xff,
]

// DOS date 1980-01-01 00:00: the archive does not depend on the clock.
const DOS_DATE = 0x0021
const MADE_BY = (3 << 8) | 20

// One archive: every entry packed with raw DEFLATE when that is smaller, STORED when it is not -
// or when it would pack tighter than the reader takes (a very repetitive file is still read back).
// The names, the count and the sizes are held to the same limits the reader holds.
export const writeZip = (entries: IZipEntryIn[], limits: IZipLimits): Uint8Array => {
  if (entries.length > limits.maxEntries)
    throw new ZipError('too_many', `more than ${limits.maxEntries} files`)
  const chunks: Uint8Array[] = []
  const central: number[][] = []
  let offset = 0
  let total = 0
  const names = new Set<string>()
  const encoder = new TextEncoder()
  for (const entry of entries) {
    checkEntryName(entry.name, limits)
    if (entry.name !== entry.name.normalize('NFC'))
      throw new ZipError('bad_name', `"${entry.name}" is not in normal form`)
    if (names.has(entry.name.toLowerCase()))
      throw new ZipError('duplicate', `"${entry.name}" is there twice`, entry.name)
    names.add(entry.name.toLowerCase())
    total += entry.bytes.length
    if (entry.bytes.length > limits.maxFileBytes || total > limits.maxTotalBytes)
      throw new ZipError('too_large', `"${entry.name}" is too large`, entry.name)
    const nameBytes = encoder.encode(entry.name)
    const crc = crc32(entry.bytes)
    let method = 0
    let packed: Uint8Array = entry.bytes
    if (entry.bytes.length > 0) {
      const deflated = deflateRawSync(entry.bytes, { level: 9 })
      const tooTight =
        entry.bytes.length > limits.ratioFloorBytes &&
        entry.bytes.length > deflated.length * limits.maxRatio
      if (deflated.length < entry.bytes.length && !tooTight) {
        method = 8
        packed = deflated
      }
    }
    const common = [
      ...u16(method === 0 ? 10 : 20),
      ...u16(0x0800),
      ...u16(method),
      ...u16(0),
      ...u16(DOS_DATE),
      ...u32(crc),
      ...u32(packed.length),
      ...u32(entry.bytes.length),
      ...u16(nameBytes.length),
      ...u16(0),
    ]
    const local = Uint8Array.from([...u32(LOCAL), ...common, ...nameBytes])
    chunks.push(local, packed)
    central.push([
      ...u32(CENTRAL),
      ...u16(MADE_BY),
      ...common.slice(0, 26),
      ...u16(0),
      ...u16(0),
      ...u16(0),
      ...u32((0o100644 << 16) >>> 0),
      ...u32(offset),
      ...nameBytes,
    ])
    offset += local.length + packed.length
  }
  const dir = Uint8Array.from(central.flat())
  chunks.push(
    dir,
    Uint8Array.from([
      ...u32(EOCD),
      ...u16(0),
      ...u16(0),
      ...u16(entries.length),
      ...u16(entries.length),
      ...u32(dir.length),
      ...u32(offset),
      ...u16(0),
    ]),
  )
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0))
  let at = 0
  for (const chunk of chunks) {
    out.set(chunk, at)
    at += chunk.length
  }
  return out
}
