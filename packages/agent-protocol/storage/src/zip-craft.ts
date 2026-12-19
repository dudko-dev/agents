// A ZIP writer with every header field in the caller's hands, to make the archives a real writer
// never would: a lying size, a symbolic link, an encrypted flag, two entries over the same bytes.
// For the hostile fixtures of the backup (fixtures/backup/hostile) and their tests; the reference
// writer (reference/zip.ts) is the one that makes real archives.
import { deflateRawSync } from 'node:zlib'
import { crc32 } from '../reference/zip.ts'

export interface ICraftEntry {
  // The raw bytes of the name (a string is its UTF-8).
  name: string | Uint8Array
  // The real content (default none).
  data?: Uint8Array
  // The method of the directory (default 0, stored; 8: `data` is deflated unless `packed` is given).
  method?: number
  // The bytes written as the entry's data (default: `data`, deflated for method 8).
  packed?: Uint8Array
  crc?: number
  // What the headers say of the sizes (default: the real ones).
  size?: number
  packedSize?: number
  flags?: number
  localFlags?: number
  localMethod?: number
  madeBy?: number
  external?: number
  // Where the directory says the local header is: a number, or from the offsets the entries
  // really have (`(offsets) => offsets[0]!` makes it share another entry's).
  offset?: number | ((offsets: number[]) => number)
}

export interface ICraftOptions {
  // What the end record says (default: the truth).
  count?: number
  disk?: number
  dirOffset?: number
  dirSize?: number
  // A ZIP64 end-of-directory locator before the end record.
  zip64Locator?: boolean
}

const u16 = (n: number): number[] => [n & 0xff, (n >>> 8) & 0xff]
const u32 = (n: number): number[] => [
  n & 0xff,
  (n >>> 8) & 0xff,
  (n >>> 16) & 0xff,
  (n >>> 24) & 0xff,
]
const bytesOf = (v: string | Uint8Array): Uint8Array =>
  typeof v === 'string' ? new TextEncoder().encode(v) : v
// Appended one by one: a spread of a large array overflows the call stack.
const put = (to: number[], ...parts: ArrayLike<number>[]): void => {
  for (const part of parts) for (let i = 0; i < part.length; i += 1) to.push(part[i]!)
}

export const craftZip = (entries: ICraftEntry[], o: ICraftOptions = {}): Uint8Array => {
  const chunks: number[] = []
  const central: number[] = []
  const offsets: number[] = []
  const resolved = entries.map((e) => {
    const data = e.data ?? new Uint8Array(0)
    const method = e.method ?? 0
    const packed = e.packed ?? (method === 8 ? deflateRawSync(data, { level: 9 }) : data)
    return { e, data, method, packed, name: bytesOf(e.name) }
  })
  for (const { e, data, method, packed, name } of resolved) {
    offsets.push(chunks.length)
    put(
      chunks,
      u32(0x04034b50),
      u16(20),
      u16(e.localFlags ?? e.flags ?? 0x0800),
      u16(e.localMethod ?? method),
      u16(0),
      u16(0x0021),
      u32(e.crc ?? crc32(data)),
      u32(e.packedSize ?? packed.length),
      u32(e.size ?? data.length),
      u16(name.length),
      u16(0),
      name,
      packed,
    )
  }
  resolved.forEach(({ e, data, method, packed, name }, i) => {
    const offset = typeof e.offset === 'function' ? e.offset(offsets) : (e.offset ?? offsets[i]!)
    put(
      central,
      u32(0x02014b50),
      u16(e.madeBy ?? (3 << 8) | 20),
      u16(20),
      u16(e.flags ?? 0x0800),
      u16(method),
      u16(0),
      u16(0x0021),
      u32(e.crc ?? crc32(data)),
      u32(e.packedSize ?? packed.length),
      u32(e.size ?? data.length),
      u16(name.length),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      u32(e.external ?? (0o100644 << 16) >>> 0),
      u32(offset),
      name,
    )
  })
  const dirOffset = chunks.length
  const out: number[] = []
  put(out, chunks, central)
  if (o.zip64Locator) put(out, u32(0x07064b50), new Array<number>(16).fill(0))
  const count = o.count ?? entries.length
  put(
    out,
    u32(0x06054b50),
    u16(o.disk ?? 0),
    u16(0),
    u16(count),
    u16(count),
    u32(o.dirSize ?? central.length),
    u32(o.dirOffset ?? dirOffset),
    u16(0),
  )
  return Uint8Array.from(out)
}
