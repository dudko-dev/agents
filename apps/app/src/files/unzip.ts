import { FILE_LIMITS } from './limits.ts'
import { PathError, workspacePath } from './names.ts'
import { crc32 } from './zip.ts'

/**
 * A ZIP archive READ in the browser: the central directory, then each file inflated by the
 * browser's `DecompressionStream('deflate-raw')`. Small and of our own (no dependency), for
 * archives a person brings (a skill as `.zip` / `.skill`). An archive is somebody else's bytes,
 * so everything in it is refused - not repaired - when it could mean something other than plain
 * files with plain names:
 *
 * - a name that is absolute, has `..`, `.` or an empty segment, a backslash, a drive letter, a
 *   control or text-direction character, or is not a path of `names.ts` (`workspacePath`);
 * - a symbolic link or any entry that is not a regular file or a directory;
 * - an encrypted entry, or a compression method other than stored / deflate - said as such;
 * - the same name twice (also when only the letters' case differs);
 * - more entries, a larger file or more bytes in all than `UNZIP_LIMITS` - counted WHILE
 *   inflating, never trusted from a header - and a file that unpacks to far more than its
 *   packed size (a zip bomb), or entries that share packed bytes (the overlapping kind);
 * - a file whose size or CRC-32 is not what its header says.
 *
 * Nothing in an archive is opened as an archive: a `.zip` inside is a file like any other, and
 * what reads the result decides what it keeps. `tests/unzip.test.ts` has a test per guard.
 */
export type UnzipCode =
  | 'not-zip'
  | 'corrupt'
  | 'too-many'
  | 'too-large'
  | 'ratio'
  | 'bad-name'
  | 'link'
  | 'encrypted'
  | 'method'
  | 'duplicate'

export class UnzipError extends Error {
  override readonly name = 'UnzipError'
  readonly code: UnzipCode
  /** The entry it is about, when there is one (shown to the person: cut to a line). */
  readonly entry?: string
  constructor(code: UnzipCode, message: string, entry?: string) {
    super(message)
    this.code = code
    if (entry !== undefined) this.entry = entry.slice(0, 120)
  }
}

export const UNZIP_LIMITS = {
  /** The archive itself. */
  maxArchiveBytes: 20 * 1024 * 1024,
  /** Entries of the central directory, directories included. */
  maxEntries: 512,
  /** One file, unpacked. */
  maxFileBytes: 2 * 1024 * 1024,
  /** All files together, unpacked. */
  maxTotalBytes: 16 * 1024 * 1024,
  /** Unpacked bytes per packed byte (DEFLATE reaches ~1000; text rarely passes 20)... */
  maxRatio: 100,
  /** ...checked once a file has unpacked to more than this (a tiny file may be all zeros). */
  ratioFloorBytes: 256 * 1024,
} as const

export type UnzipLimits = { [K in keyof typeof UNZIP_LIMITS]: number }

/** One entry of the central directory, checked. */
export interface ZipDirEntry {
  /** Relative, `/`-separated, every segment a real name. */
  name: string
  directory: boolean
  method: 0 | 8
  crc: number
  packedSize: number
  size: number
  /** Where its local header starts. */
  offset: number
}

export interface UnzippedFile {
  name: string
  bytes: Uint8Array
}

const EOCD = 0x06054b50
const CENTRAL = 0x02014b50
const LOCAL = 0x04034b50
const ZIP64_LOCATOR = 0x07064b50

// C0 controls, DEL, C1 controls, and the characters that reorder or hide text.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/

/**
 * An entry's name as it may be used: REFUSED when it is absolute, climbs, has a backslash, a
 * drive letter, an empty segment, a control character, or is not exactly a path of the
 * workspace's rules (`workspacePath`: length, `..`).
 */
export const unzipEntryName = (raw: string): string => {
  const bad = (why: string) => new UnzipError('bad-name', `"${raw}": ${why}`, raw)
  if (!raw) throw bad('the name is empty')
  if (UNSAFE.test(raw)) throw bad('the name has a control character')
  if (raw.includes('\\')) throw bad('the name has a backslash')
  if (raw.startsWith('/')) throw bad('the name is an absolute path')
  if (/^[a-zA-Z]:/.test(raw)) throw bad('the name starts with a drive letter')
  const segments = raw.split('/')
  for (const segment of segments) {
    if (!segment) throw bad('the name has an empty segment')
    if (segment === '.' || segment === '..') throw bad('the name has a "." or ".." segment')
    if (segment.length > FILE_LIMITS.maxNameChars) throw bad('a part of the name is too long')
  }
  let path: string
  try {
    path = workspacePath(raw)
  } catch (err) {
    throw bad(err instanceof PathError ? err.message : 'the name is not allowed')
  }
  // Checked, never repaired: what the rules made of the name must be the name.
  if (path !== `/${raw}`) throw bad('the name is not allowed')
  return raw
}

const decodeName = (bytes: Uint8Array): string => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).normalize('NFC')
  } catch {
    throw new UnzipError('bad-name', 'a name in the archive is not UTF-8 text')
  }
}

/** Unix file types (the high bits of `st_mode`), kept in the external attributes. */
const S_IFMT = 0o170000
const S_IFREG = 0o100000
const S_IFDIR = 0o040000
const S_IFLNK = 0o120000

/**
 * The archive's central directory, every entry checked (names, kinds, flags, methods, the same
 * name twice, the count and the sizes its headers declare). Nothing is unpacked here.
 */
export const listZip = (archive: Uint8Array, limits: UnzipLimits = UNZIP_LIMITS): ZipDirEntry[] => {
  if (archive.length > limits.maxArchiveBytes)
    throw new UnzipError('too-large', `the archive is larger than ${limits.maxArchiveBytes} bytes`)
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength)
  // The end record: 22 bytes and a comment of at most 65 535, searched from the end.
  let end = -1
  for (let at = archive.length - 22; at >= Math.max(0, archive.length - 22 - 0xffff); at--) {
    if (
      view.getUint32(at, true) === EOCD &&
      at + 22 + view.getUint16(at + 20, true) <= archive.length
    ) {
      end = at
      break
    }
  }
  if (end < 0) throw new UnzipError('not-zip', 'this is not a ZIP archive')
  const disk = view.getUint16(end + 4, true)
  const count = view.getUint16(end + 10, true)
  const dirSize = view.getUint32(end + 12, true)
  const dirOffset = view.getUint32(end + 16, true)
  const zip64 =
    count === 0xffff ||
    dirSize === 0xffffffff ||
    dirOffset === 0xffffffff ||
    (end >= 20 && view.getUint32(end - 20, true) === ZIP64_LOCATOR)
  // An archive that needs ZIP64 holds more than this reader ever takes.
  if (zip64) throw new UnzipError('too-many', 'the archive is in the ZIP64 format: too large')
  if (disk !== 0 || view.getUint16(end + 6, true) !== 0 || view.getUint16(end + 8, true) !== count)
    throw new UnzipError('corrupt', 'the archive is one part of several')
  if (count > limits.maxEntries)
    throw new UnzipError('too-many', `more than ${limits.maxEntries} entries`)
  if (dirOffset + dirSize > end) throw new UnzipError('corrupt', 'the directory is out of place')

  const entries: ZipDirEntry[] = []
  const seen = new Set<string>()
  let declared = 0
  let at = dirOffset
  for (let i = 0; i < count; i++) {
    if (at + 46 > end || view.getUint32(at, true) !== CENTRAL)
      throw new UnzipError('corrupt', 'the directory is damaged')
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
    if (next > end) throw new UnzipError('corrupt', 'the directory is damaged')
    const rawName = decodeName(archive.subarray(at + 46, at + 46 + nameLength))
    at = next

    const directory = rawName.endsWith('/')
    const name = unzipEntryName(directory ? rawName.replace(/(?<!\/)\/+$/, '') : rawName)
    // Bit 0: encrypted; bit 6: strong encryption; bit 13: the directory itself is masked.
    if (flags & 0x2041) throw new UnzipError('encrypted', `"${name}" is encrypted`, name)
    // What kind of thing it is, where the archive says (made on Unix: host 3).
    if (madeBy >> 8 === 3) {
      const type = (external >>> 16) & S_IFMT
      if (type === S_IFLNK) throw new UnzipError('link', `"${name}" is a symbolic link`, name)
      if (type !== 0 && type !== S_IFREG && type !== S_IFDIR)
        throw new UnzipError('link', `"${name}" is not a regular file`, name)
      if (type === S_IFDIR && !directory && size > 0)
        throw new UnzipError('corrupt', `"${name}" is a directory with content`, name)
    }
    if (method !== 0 && method !== 8)
      throw new UnzipError('method', `"${name}" is packed with method ${method}`, name)
    if (packedSize === 0xffffffff || size === 0xffffffff || offset === 0xffffffff)
      throw new UnzipError('too-large', `"${name}" needs the ZIP64 format`, name)
    const key = name.toLowerCase()
    if (seen.has(key)) throw new UnzipError('duplicate', `"${name}" is there twice`, name)
    seen.add(key)
    if (directory) {
      if (size > 0 || packedSize > 0)
        throw new UnzipError('corrupt', `"${name}" is a directory with content`, name)
      entries.push({ name, directory, method: 0, crc, packedSize: 0, size: 0, offset })
      continue
    }
    // What the headers declare is refused early; what is really there is counted in `readZip`.
    if (size > limits.maxFileBytes)
      throw new UnzipError(
        'too-large',
        `"${name}" is larger than ${limits.maxFileBytes} bytes`,
        name,
      )
    declared += size
    if (declared > limits.maxTotalBytes)
      throw new UnzipError('too-large', `more than ${limits.maxTotalBytes} bytes in all`)
    entries.push({ name, directory, method, crc, packedSize, size, offset })
  }
  // A file and a directory of one name, or a file used as a directory by another entry.
  const files = new Set(entries.filter((e) => !e.directory).map((e) => e.name.toLowerCase()))
  for (const e of entries) {
    const parts = e.name.toLowerCase().split('/')
    for (let n = 1; n < parts.length; n++)
      if (files.has(parts.slice(0, n).join('/')))
        throw new UnzipError('duplicate', `"${e.name}" is inside a file`, e.name)
  }
  return entries
}

/** Where an entry's packed bytes are, by its local header. */
const dataRange = (archive: Uint8Array, entry: ZipDirEntry): { start: number; end: number } => {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength)
  const at = entry.offset
  if (at + 30 > archive.length || view.getUint32(at, true) !== LOCAL)
    throw new UnzipError('corrupt', `"${entry.name}" is not where the directory says`, entry.name)
  // The local header repeats the flags and the method: an entry cannot be plain in the
  // directory and something else where its bytes are.
  if (view.getUint16(at + 6, true) & 0x41)
    throw new UnzipError('encrypted', `"${entry.name}" is encrypted`, entry.name)
  if (view.getUint16(at + 8, true) !== entry.method)
    throw new UnzipError('corrupt', `"${entry.name}" names two compression methods`, entry.name)
  const start = at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true)
  const end = start + entry.packedSize
  if (end > archive.length)
    throw new UnzipError('corrupt', `"${entry.name}" runs past the end`, entry.name)
  return { start, end }
}

/** Raw DEFLATE unpacked chunk by chunk: `onChunk` may throw to stop it. */
export type Inflate = (packed: Uint8Array, onChunk: (chunk: Uint8Array) => void) => Promise<void>

export const inflateRaw: Inflate = async (packed, onChunk) => {
  if (typeof DecompressionStream !== 'function')
    throw new UnzipError('method', 'this browser cannot unpack a compressed archive')
  const stream = new Blob([packed as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'))
  const reader = stream.getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      onChunk(value as Uint8Array)
    }
  } catch (err) {
    await reader.cancel().catch(() => {})
    if (err instanceof UnzipError) throw err
    throw new UnzipError('corrupt', 'a file in the archive is damaged')
  }
}

export interface UnzipOptions {
  limits?: UnzipLimits
  inflate?: Inflate
  /** Which files to unpack (default: all). The others are not read at all. */
  accept?: (name: string) => boolean
}

/**
 * The files of an archive, unpacked ONE AT A TIME: a file is handed over once it passed every
 * check (its size, its CRC-32), and the next is not read before the caller asks for it - so what
 * is held is the archive and one file, not every file at once (a backup of the whole workspace).
 * The bounds hold on what is really unpacked: each chunk is counted as it arrives against the
 * file's cap, the total and the ratio to its packed size, and the unpacking stops at the first
 * byte over. The directory and the packed ranges are checked before the first file is unpacked.
 */
export async function* unzipEach(
  archive: Uint8Array,
  options: UnzipOptions = {},
): AsyncGenerator<UnzippedFile> {
  const limits = options.limits ?? UNZIP_LIMITS
  const inflate = options.inflate ?? inflateRaw
  const entries = listZip(archive, limits).filter((e) => !e.directory)
  // No two entries over the same packed bytes (one small deflate stream read as many files).
  const ranges = entries
    .map((e) => ({ name: e.name, ...dataRange(archive, e), from: e.offset }))
    .sort((a, b) => a.from - b.from)
  for (let i = 1; i < ranges.length; i++)
    if (ranges[i].from < ranges[i - 1].end)
      throw new UnzipError('corrupt', `"${ranges[i].name}" overlaps another file`, ranges[i].name)

  let total = 0
  for (const entry of entries) {
    if (options.accept && !options.accept(entry.name)) continue
    const { start, end } = dataRange(archive, entry)
    const packed = archive.subarray(start, end)
    const parts: Uint8Array[] = []
    let size = 0
    const take = (chunk: Uint8Array) => {
      size += chunk.length
      total += chunk.length
      if (size > limits.maxFileBytes)
        throw new UnzipError('too-large', `"${entry.name}" is too large`, entry.name)
      if (total > limits.maxTotalBytes)
        throw new UnzipError('too-large', `more than ${limits.maxTotalBytes} bytes in all`)
      if (size > limits.ratioFloorBytes && size > packed.length * limits.maxRatio)
        throw new UnzipError(
          'ratio',
          `"${entry.name}" unpacks to far more than its size`,
          entry.name,
        )
      parts.push(chunk)
    }
    if (entry.method === 0) take(packed)
    else await inflate(packed, take)
    if (size !== entry.size)
      throw new UnzipError('corrupt', `"${entry.name}" is not the size its header says`, entry.name)
    const bytes = new Uint8Array(size)
    let at = 0
    for (const part of parts) {
      bytes.set(part, at)
      at += part.length
    }
    if (crc32(bytes) !== entry.crc)
      throw new UnzipError('corrupt', `"${entry.name}" does not match its checksum`, entry.name)
    yield { name: entry.name, bytes }
  }
}

/** The files of an archive, unpacked, all of them (`unzipEach`, collected). */
export const readZip = async (
  archive: Uint8Array,
  options: UnzipOptions = {},
): Promise<UnzippedFile[]> => {
  const out: UnzippedFile[] = []
  for await (const file of unzipEach(archive, options)) out.push(file)
  return out
}
