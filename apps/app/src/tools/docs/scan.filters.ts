// PDF's lossless filters, each with a ceiling on what it may write: FlateDecode (the browser's
// `DecompressionStream`), LZWDecode, RunLengthDecode, ASCIIHexDecode and ASCII85Decode. Used to
// read a page's content (`scan.layout.ts`) and to measure what every picture of a page inflates
// to BEFORE the converter is handed the file (`scan.check.ts`): a stream that would write more
// than its ceiling stops there, having held at most the ceiling (and when only counted, nothing).
// No predictors are applied: they do not change how much a stream holds (a PNG predictor adds a
// byte a row, which the ceilings allow for).

/** A filter's name as a stream (or an inline image's abbreviation) gives it, normalised. */
export type Lossless = 'flate' | 'lzw' | 'runlength' | 'hex' | 'a85'
export type Codec = 'dct' | 'jpx' | 'ccitt' | 'jbig2'

export const filterKind = (name: string): Lossless | Codec | undefined =>
  (
    ({
      FlateDecode: 'flate',
      Fl: 'flate',
      LZWDecode: 'lzw',
      LZW: 'lzw',
      RunLengthDecode: 'runlength',
      RL: 'runlength',
      ASCIIHexDecode: 'hex',
      AHx: 'hex',
      ASCII85Decode: 'a85',
      A85: 'a85',
      DCTDecode: 'dct',
      DCT: 'dct',
      JPXDecode: 'jpx',
      CCITTFaxDecode: 'ccitt',
      CCF: 'ccitt',
      JBIG2Decode: 'jbig2',
    }) as Record<string, Lossless | Codec>
  )[name]

export const isLossless = (k: Lossless | Codec | undefined): k is Lossless =>
  k === 'flate' || k === 'lzw' || k === 'runlength' || k === 'hex' || k === 'a85'

/** Past the ceiling: what was written so far is not kept. */
export class OverCeiling extends Error {
  constructor() {
    super('over the ceiling')
  }
}

/**
 * Collects a filter's output: kept (an intermediate stage, content), or only counted (the last
 * stage of a picture, which nothing reads). Throws `OverCeiling` the moment it passes `ceiling`.
 */
class Sink {
  readonly ceiling: number
  readonly keep: boolean
  size = 0
  private parts: Uint8Array[] = []
  constructor(ceiling: number, keep: boolean) {
    this.ceiling = ceiling
    this.keep = keep
  }
  push(chunk: Uint8Array) {
    this.size += chunk.length
    if (this.size > this.ceiling) {
      this.parts = []
      throw new OverCeiling()
    }
    if (this.keep && chunk.length) this.parts.push(chunk)
  }
  bytes(): Uint8Array {
    if (this.parts.length === 1) return this.parts[0]
    const out = new Uint8Array(this.size)
    let at = 0
    for (const p of this.parts) {
      out.set(p, at)
      at += p.length
    }
    return out
  }
}

/** Flate through the browser: a zlib stream; one with a broken header is tried as raw deflate. */
const inflate = async (data: Uint8Array, sink: Sink): Promise<void> => {
  const run = async (format: 'deflate' | 'deflate-raw', from: Uint8Array) => {
    const reader = new Blob([from as Uint8Array<ArrayBuffer>])
      .stream()
      .pipeThrough(new DecompressionStream(format))
      .getReader()
    const before = sink.size
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) return true
        sink.push(value)
      }
    } catch (err) {
      await reader.cancel().catch(() => {})
      if (err instanceof OverCeiling) throw err
      // Cut short or trailing junk: what came out is what a reader gets.
      return sink.size > before
    }
  }
  if (await run('deflate', data)) return
  // Readers take a stream whose zlib header is wrong as raw deflate: so is it measured here.
  if (data.length > 2) await run('deflate-raw', data.subarray(2))
}

/** LZW as PDF writes it (8-bit, MSB first, codes 9-12 bits, `EarlyChange` 1 unless 0). */
const lzw = (data: Uint8Array, sink: Sink, earlyChange: boolean) => {
  const prefix = new Int32Array(4096)
  const suffix = new Uint8Array(4096)
  const length = new Uint16Array(4096)
  for (let i = 0; i < 256; i++) {
    prefix[i] = -1
    suffix[i] = i
    length[i] = 1
  }
  let next = 258
  let width = 9
  let previous = -1
  let bits = 0
  let held = 0
  const out = new Uint8Array(4096)
  const emit = (code: number) => {
    const n = length[code]
    for (let c = code, i = n - 1; i >= 0; i--, c = prefix[c]) out[i] = suffix[c]
    sink.push(out.slice(0, n))
  }
  const first = (code: number) => {
    let c = code
    while (prefix[c] >= 0) c = prefix[c]
    return suffix[c]
  }
  for (let i = 0; i < data.length; i++) {
    held = (held << 8) | data[i]
    bits += 8
    while (bits >= width) {
      const code = (held >>> (bits - width)) & ((1 << width) - 1)
      bits -= width
      held &= (1 << bits) - 1
      if (code === 256) {
        next = 258
        width = 9
        previous = -1
        continue
      }
      if (code === 257) return
      if (previous < 0) {
        if (code > 255) return
        emit(code)
        previous = code
        continue
      }
      if (code > next || code >= 4096) return
      if (next < 4096) {
        const k = code === next ? first(previous) : first(code)
        prefix[next] = previous
        suffix[next] = k
        length[next] = length[previous] + 1
        next++
      }
      emit(code)
      previous = code
      if (next + (earlyChange ? 1 : 0) >= 1 << width && width < 12) width++
    }
  }
}

const runLength = (data: Uint8Array, sink: Sink) => {
  for (let i = 0; i < data.length;) {
    const n = data[i++]
    if (n === 128) return
    if (n < 128) {
      sink.push(data.slice(i, i + n + 1))
      i += n + 1
    } else {
      sink.push(new Uint8Array(257 - n).fill(data[i] ?? 0))
      i++
    }
  }
}

const hexValue = (c: number) =>
  c >= 0x30 && c <= 0x39
    ? c - 0x30
    : c >= 0x41 && c <= 0x46
      ? c - 55
      : c >= 0x61 && c <= 0x66
        ? c - 87
        : -1

const asciiHex = (data: Uint8Array, sink: Sink) => {
  const out = new Uint8Array(Math.ceil(data.length / 2))
  let n = 0
  let high = -1
  for (const c of data) {
    if (c === 0x3e) break
    const v = hexValue(c)
    if (v < 0) continue
    if (high < 0) high = v
    else {
      out[n++] = (high << 4) | v
      high = -1
    }
  }
  if (high >= 0) out[n++] = high << 4
  sink.push(out.subarray(0, n))
}

const ascii85 = (data: Uint8Array, sink: Sink) => {
  const out = new Uint8Array(Math.ceil(data.length * 0.8) + 4)
  let n = 0
  let group = 0
  let count = 0
  for (let i = 0; i < data.length; i++) {
    const c = data[i]
    if (c === 0x7e) break
    if (c === 0x7a && count === 0) {
      n += 4
      continue
    }
    if (c < 0x21 || c > 0x75) continue
    group = group * 85 + (c - 0x21)
    if (++count === 5) {
      out[n++] = group >>> 24
      out[n++] = (group >>> 16) & 0xff
      out[n++] = (group >>> 8) & 0xff
      out[n++] = group & 0xff
      group = 0
      count = 0
    }
  }
  if (count > 1) {
    for (let k = count; k < 5; k++) group = group * 85 + 84
    for (let k = 0; k < count - 1; k++) out[n++] = (group >>> (24 - 8 * k)) & 0xff
  }
  sink.push(out.subarray(0, Math.min(n, out.length)))
}

/** One lossless filter over `data` into `sink`. */
const run = async (
  kind: Lossless,
  data: Uint8Array,
  sink: Sink,
  parms?: { earlyChange?: boolean },
): Promise<void> => {
  if (kind === 'flate') return inflate(data, sink)
  if (kind === 'lzw') return lzw(data, sink, parms?.earlyChange ?? true)
  if (kind === 'runlength') return runLength(data, sink)
  if (kind === 'hex') return asciiHex(data, sink)
  return ascii85(data, sink)
}

export interface Stage {
  kind: Lossless
  earlyChange?: boolean
}

/**
 * Lossless filters in order, every stage held under `ceiling`. `keep`: the result is wanted
 * (content); otherwise the last stage is only counted. Returns the bytes (kept) and the size of
 * the last stage, or throws `OverCeiling`.
 */
export const unfilter = async (
  data: Uint8Array,
  stages: readonly Stage[],
  ceiling: number,
  keep: boolean,
): Promise<{ bytes: Uint8Array; size: number }> => {
  let bytes = data
  let size = data.length
  for (let i = 0; i < stages.length; i++) {
    const last = i === stages.length - 1
    const sink = new Sink(ceiling, keep || !last)
    await run(stages[i].kind, bytes, sink, stages[i])
    size = sink.size
    bytes = keep || !last ? sink.bytes() : new Uint8Array()
  }
  return { bytes, size }
}
