/**
 * A ZIP archive written in the browser: the whole workspace as one file to download. Small and
 * of our own (no dependency): local file headers, the data (deflated by the browser's
 * `CompressionStream` when that makes it smaller, stored otherwise), a central directory.
 * `tests/zip.test.ts` reads the archives back with an independent reader.
 *
 * An entry's name is a workspace path without its leading slash. The names are safe already
 * (`names.ts`), and are checked again here, because an archive is opened by other programs: no
 * absolute path, no `..`, no backslash or drive letter, no control character, no name twice.
 */
export class ZipError extends Error {
  override readonly name = 'ZipError'
  readonly code: 'too-large' | 'too-many' | 'bad-name' | 'aborted'
  constructor(code: ZipError['code'], message: string) {
    super(message)
    this.code = code
  }
}

export const ZIP_LIMITS = {
  /** All files together, before compression: what a browser holds in memory without trouble. */
  maxTotalBytes: 512 * 1024 * 1024,
  /** The classic format's count of entries (no ZIP64 here). */
  maxEntries: 65_535,
  /** A name in the archive, in UTF-8 bytes. */
  maxNameBytes: 1024,
} as const

export interface ZipEntry {
  /** A workspace path (`/reports/a.md`) or a relative one. */
  path: string
  bytes: Uint8Array
  modified?: Date
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

/** CRC-32 (IEEE 802.3), as ZIP wants it. */
export const crc32 = (bytes: Uint8Array): number => {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

// C0 controls, DEL, C1 controls, and the characters that reorder or hide text.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/

/**
 * A path as a name in the archive: relative, `/`-separated, every segment a real name. REFUSED,
 * not repaired, when it could mean another place to the program that unpacks it.
 */
export const zipEntryName = (path: string): string => {
  const bad = (why: string) =>
    new ZipError('bad-name', `"${path}" cannot be a name in an archive: ${why}`)
  if (typeof path !== 'string') throw new ZipError('bad-name', 'a name is required')
  if (UNSAFE.test(path)) throw bad('it has a control character')
  if (path.includes('\\')) throw bad('it has a backslash')
  const name = path.replace(/^\/+/, '')
  if (!name) throw bad('it is empty')
  const segments = name.split('/')
  for (const segment of segments) {
    if (!segment) throw bad('it has an empty segment')
    if (segment === '.' || segment === '..') throw bad('it has a "." or ".." segment')
  }
  if (/^[a-zA-Z]:/.test(segments[0])) throw bad('it starts with a drive letter')
  if (new TextEncoder().encode(name).length > ZIP_LIMITS.maxNameBytes) throw bad('it is too long')
  return name
}

/** Raw DEFLATE by the browser (and Node), or undefined where there is no `CompressionStream`. */
export const deflateRaw = async (bytes: Uint8Array): Promise<Uint8Array | undefined> => {
  if (typeof CompressionStream !== 'function') return undefined
  try {
    const stream = new Blob([bytes as BlobPart])
      .stream()
      .pipeThrough(new CompressionStream('deflate-raw'))
    return new Uint8Array(await new Response(stream).arrayBuffer())
  } catch {
    return undefined
  }
}

/** MS-DOS time and date (local, 2 s steps, 1980 - 2107), as the format keeps them. */
export const dosDateTime = (date: Date): { time: number; date: number } => {
  const d = Number.isNaN(date.getTime()) ? new Date(0) : date
  const year = Math.min(2107, Math.max(1980, d.getFullYear()))
  if (year !== d.getFullYear()) return { time: 0, date: ((year - 1980) << 9) | (1 << 5) | 1 }
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  }
}

export interface ZipOptions {
  /** Compress one entry; undefined = keep it as it is. Default: {@link deflateRaw}. `false`: store. */
  compress?: ((bytes: Uint8Array) => Promise<Uint8Array | undefined>) | false
  /** Called between entries, so a long archive leaves the page its turns. */
  pause?: () => Promise<void>
  signal?: AbortSignal
  onProgress?: (done: number) => void
}

const FLAG_UTF8 = 0x0800
const VERSION = 20

/**
 * Write the archive. Entries are taken one at a time (an async iterable reads each file only when
 * its turn comes), so what is held is the archive being made, not the files twice. Returns the
 * parts of the file, in order, for a `Blob`.
 */
export const createZip = async (
  entries: Iterable<ZipEntry> | AsyncIterable<ZipEntry>,
  options: ZipOptions = {},
): Promise<{ parts: Uint8Array[]; bytes: number; entries: number }> => {
  const compress = options.compress === false ? undefined : (options.compress ?? deflateRaw)
  const encoder = new TextEncoder()
  const parts: Uint8Array[] = []
  const central: Uint8Array[] = []
  const names = new Set<string>()
  let offset = 0
  let total = 0
  let count = 0

  for await (const entry of entries) {
    if (options.signal?.aborted) throw new ZipError('aborted', 'stopped')
    const name = zipEntryName(entry.path)
    if (names.has(name)) throw new ZipError('bad-name', `"${name}" is in the archive twice`)
    names.add(name)
    if (count + 1 > ZIP_LIMITS.maxEntries)
      throw new ZipError('too-many', `more than ${ZIP_LIMITS.maxEntries} files`)
    total += entry.bytes.length
    if (total > ZIP_LIMITS.maxTotalBytes)
      throw new ZipError('too-large', `more than ${ZIP_LIMITS.maxTotalBytes} bytes`)

    const nameBytes = encoder.encode(name)
    const crc = crc32(entry.bytes)
    const packed = entry.bytes.length > 0 && compress ? await compress(entry.bytes) : undefined
    const deflated = packed !== undefined && packed.length < entry.bytes.length
    const data = deflated ? packed : entry.bytes
    const { time, date } = dosDateTime(entry.modified ?? new Date())

    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true)
    local.setUint16(4, VERSION, true)
    local.setUint16(6, FLAG_UTF8, true)
    local.setUint16(8, deflated ? 8 : 0, true)
    local.setUint16(10, time, true)
    local.setUint16(12, date, true)
    local.setUint32(14, crc, true)
    local.setUint32(18, data.length, true)
    local.setUint32(22, entry.bytes.length, true)
    local.setUint16(26, nameBytes.length, true)
    local.setUint16(28, 0, true)

    const dir = new DataView(new ArrayBuffer(46))
    dir.setUint32(0, 0x02014b50, true)
    dir.setUint16(4, VERSION, true)
    dir.setUint16(6, VERSION, true)
    dir.setUint16(8, FLAG_UTF8, true)
    dir.setUint16(10, deflated ? 8 : 0, true)
    dir.setUint16(12, time, true)
    dir.setUint16(14, date, true)
    dir.setUint32(16, crc, true)
    dir.setUint32(20, data.length, true)
    dir.setUint32(24, entry.bytes.length, true)
    dir.setUint16(28, nameBytes.length, true)
    // extra, comment, disk, internal attributes, external attributes: none.
    dir.setUint32(42, offset, true)
    central.push(new Uint8Array(dir.buffer), nameBytes)

    parts.push(new Uint8Array(local.buffer), nameBytes, data)
    offset += 30 + nameBytes.length + data.length
    count += 1
    options.onProgress?.(count)
    if (options.pause) await options.pause()
  }

  const centralSize = central.reduce((n, part) => n + part.length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, count, true)
  end.setUint16(10, count, true)
  end.setUint32(12, centralSize, true)
  end.setUint32(16, offset, true)
  parts.push(...central, new Uint8Array(end.buffer))
  return { parts, bytes: offset + centralSize + 22, entries: count }
}
