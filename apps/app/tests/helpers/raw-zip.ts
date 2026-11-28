import { deflateRawSync } from 'node:zlib'
import { crc32 } from '../../src/files/zip.ts'

/** One entry of a hand-made archive: every header field can be set, right or wrong. */
export interface RawEntry {
  /** The name as bytes are written (a string is UTF-8). */
  name: string | Uint8Array
  content?: Uint8Array | string
  /** 0 stored, 8 deflate (default 8 when there is content), or any other number. */
  method?: number
  flags?: number
  /** `st_mode` (Unix): 0o120777 is a symbolic link. Sets "made on Unix". */
  mode?: number
  /** What the headers declare, when it is to differ from the truth. */
  declaredSize?: number
  declaredCrc?: number
  /** The packed bytes as given (not made from `content`). */
  packed?: Uint8Array
  /** Point this entry at another entry's local header (the overlapping kind). */
  sameDataAs?: number
  /** The flags the LOCAL header carries, when they are to differ from the directory's. */
  localFlags?: number
  /** The method the LOCAL header names, when it is to differ. */
  localMethod?: number
}

const enc = new TextEncoder()
const bytesOf = (v: Uint8Array | string | undefined): Uint8Array =>
  v === undefined ? new Uint8Array() : typeof v === 'string' ? enc.encode(v) : v

/** A ZIP archive written field by field, for the reader's tests: nothing in it is checked. */
export const rawZip = (
  entries: RawEntry[],
  options: { count?: number; comment?: Uint8Array } = {},
): Uint8Array => {
  const parts: Uint8Array[] = []
  const central: Uint8Array[] = []
  const offsets: number[] = []
  let offset = 0
  for (const e of entries) {
    const name = bytesOf(e.name)
    const content = bytesOf(e.content)
    const method = e.method ?? (content.length ? 8 : 0)
    const packed = e.packed ?? (method === 8 ? new Uint8Array(deflateRawSync(content)) : content)
    const crc = e.declaredCrc ?? crc32(content)
    const size = e.declaredSize ?? content.length
    const flags = e.flags ?? 0x0800
    let at = offset
    if (e.sameDataAs !== undefined) at = offsets[e.sameDataAs]
    else {
      const local = new DataView(new ArrayBuffer(30))
      local.setUint32(0, 0x04034b50, true)
      local.setUint16(4, 20, true)
      local.setUint16(6, e.localFlags ?? flags, true)
      local.setUint16(8, e.localMethod ?? method, true)
      local.setUint32(14, crc, true)
      local.setUint32(18, packed.length, true)
      local.setUint32(22, size, true)
      local.setUint16(26, name.length, true)
      parts.push(new Uint8Array(local.buffer), name, packed)
      offset += 30 + name.length + packed.length
    }
    offsets.push(at)
    const dir = new DataView(new ArrayBuffer(46))
    dir.setUint32(0, 0x02014b50, true)
    dir.setUint16(4, e.mode !== undefined ? (3 << 8) | 20 : 20, true)
    dir.setUint16(6, 20, true)
    dir.setUint16(8, flags, true)
    dir.setUint16(10, method, true)
    dir.setUint32(16, crc, true)
    dir.setUint32(20, packed.length, true)
    dir.setUint32(24, size, true)
    dir.setUint16(28, name.length, true)
    if (e.mode !== undefined) dir.setUint32(38, (e.mode << 16) >>> 0, true)
    dir.setUint32(42, at, true)
    central.push(new Uint8Array(dir.buffer), name)
  }
  const centralSize = central.reduce((n, p) => n + p.length, 0)
  const comment = options.comment ?? new Uint8Array()
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, options.count ?? entries.length, true)
  end.setUint16(10, options.count ?? entries.length, true)
  end.setUint32(12, centralSize, true)
  end.setUint32(16, offset, true)
  end.setUint16(20, comment.length, true)
  const all = [...parts, ...central, new Uint8Array(end.buffer), comment]
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of all) {
    out.set(p, at)
    at += p.length
  }
  return out
}
