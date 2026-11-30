// A small, BOUNDED reader of somebody else's PDF: objects found by scanning the file (as a viewer
// repairs a broken one - no xref is trusted), object streams undone, the page tree walked. Used
// for a page's layout (`scan.layout.ts`) and to measure its pictures before the converter decodes
// them (`scan.check.ts`). Every loop has a bound in `LAYOUT_LIMITS`, counted in what it costs -
// bytes lexed, bytes inflated, objects read (a read that fails counts too) - so no input makes it
// quadratic: an object header is found by its keyword and the two numbers before it, never by a
// regular expression that backtracks over a run of digits.
import { filterKind, isLossless, unfilter, OverCeiling, type Stage } from './scan.filters.ts'

export const LAYOUT_LIMITS = {
  /** Object reads attempted in the file and its object streams - one that fails counts too. */
  maxObjects: 200_000,
  /** Bytes inflated: the file's object streams; and a page's content streams, forms included. */
  maxInflated: 16 * 1024 * 1024,
  /** Bytes lexed for one page's content, forms replayed each time they are drawn. */
  maxLexed: 64 * 1024 * 1024,
  /** Bytes lexed reading the file's objects: this much plus `lexedPerFileByte` x its size. */
  maxFileLexed: 16 * 1024 * 1024,
  lexedPerFileByte: 2,
  /** Operators played back on a page, forms included. */
  maxOps: 2_000_000,
  /** Nesting: of arrays and dictionaries, of `q`. */
  maxNesting: 64,
  /** The page tree's depth. */
  maxTreeDepth: 32,
  /** Forms inside forms. */
  maxFormDepth: 4,
} as const

export class Name {
  readonly v: string
  constructor(v: string) {
    this.v = v
  }
}
export class Ref {
  readonly n: number
  readonly g: number
  constructor(n: number, g: number) {
    this.n = n
    this.g = g
  }
}
export class Op {
  readonly v: string
  constructor(v: string) {
    this.v = v
  }
}
export type Dict = Map<string, Obj>
export type Obj = number | boolean | null | string | Name | Ref | Obj[] | Dict | Op
// A string's bytes are not needed: it is kept as the type `string`, its text left out.

export class LayoutError extends Error {}
export const fail = (why: string): never => {
  throw new LayoutError(why)
}

/** What reading may still spend. Shared by every lexer of one file, or of one page. */
export interface Budget {
  lexed: number
  inflated: number
}

export const WHITE = new Set([0, 9, 10, 12, 13, 32])
const DELIM = new Set([0x28, 0x29, 0x3c, 0x3e, 0x5b, 0x5d, 0x7b, 0x7d, 0x2f, 0x25])
export const regular = (c: number) => !WHITE.has(c) && !DELIM.has(c)
const digit = (c: number | undefined) => c !== undefined && c >= 0x30 && c <= 0x39

export class Lexer {
  readonly b: Uint8Array
  readonly end: number
  readonly budget: Budget
  pos: number
  constructor(b: Uint8Array, budget: Budget, pos = 0, end = b.length) {
    this.b = b
    this.budget = budget
    this.pos = pos
    this.end = end
  }
  /** Every byte looked at is paid for: a reader that went back over its input runs out. */
  charge(n: number) {
    this.budget.lexed -= n
    if (this.budget.lexed < 0) fail('lexed')
  }
  skip() {
    const { b, end } = this
    const start = this.pos
    while (this.pos < end) {
      const c = b[this.pos]
      if (WHITE.has(c)) this.pos++
      else if (c === 0x25)
        while (this.pos < end && b[this.pos] !== 10 && b[this.pos] !== 13) this.pos++
      else break
    }
    this.charge(this.pos - start)
  }
  word(): string {
    const start = this.pos
    while (this.pos < this.end && regular(this.b[this.pos])) this.pos++
    this.charge(this.pos - start)
    let s = ''
    for (let i = start; i < this.pos && i < start + 256; i++) s += String.fromCharCode(this.b[i])
    return s
  }
  /** One object; in a content stream an operator is an `Op`. `undefined` at the end. */
  read(depth = 0): Obj | undefined {
    if (depth > LAYOUT_LIMITS.maxNesting) fail('nesting')
    this.skip()
    const { b } = this
    if (this.pos >= this.end) return undefined
    const c = b[this.pos]
    if (c === 0x2f) {
      this.pos++
      this.charge(1)
      return new Name(
        this.word().replace(/#([0-9a-fA-F]{2})/g, (_, h: string) =>
          String.fromCharCode(parseInt(h, 16)),
        ),
      )
    }
    if (c === 0x28) return this.literal()
    if (c === 0x3c) {
      if (b[this.pos + 1] === 0x3c) {
        this.pos += 2
        this.charge(2)
        const dict: Dict = new Map()
        for (;;) {
          this.skip()
          if (this.pos >= this.end) fail('dict')
          if (b[this.pos] === 0x3e && b[this.pos + 1] === 0x3e) {
            this.pos += 2
            this.charge(2)
            return dict
          }
          const key = this.read(depth + 1)
          if (!(key instanceof Name)) fail('key')
          const value = this.read(depth + 1)
          if (value === undefined) fail('dict')
          dict.set((key as Name).v, value as Obj)
        }
      }
      let close = this.pos + 1
      while (close < this.end && b[close] !== 0x3e) close++
      this.charge(close - this.pos + 1)
      if (close >= this.end) fail('hex')
      this.pos = close + 1
      return ''
    }
    if (c === 0x5b) {
      this.pos++
      this.charge(1)
      const arr: Obj[] = []
      for (;;) {
        this.skip()
        if (this.pos >= this.end) fail('array')
        if (b[this.pos] === 0x5d) {
          this.pos++
          this.charge(1)
          return arr
        }
        const v = this.read(depth + 1)
        if (v === undefined) fail('array')
        arr.push(v as Obj)
      }
    }
    if (c === 0x5d || c === 0x3e || c === 0x7b || c === 0x7d || c === 0x29) {
      this.pos++
      this.charge(1)
      return new Op(String.fromCharCode(c))
    }
    const w = this.word()
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(w)) {
      const n = Number(w)
      // `n g R`: a reference.
      if (/^\d+$/.test(w)) {
        const save = this.pos
        this.skip()
        const g = this.word()
        if (/^\d+$/.test(g)) {
          this.skip()
          if (this.b[this.pos] === 0x52 && !regular(this.b[this.pos + 1] ?? 32)) {
            this.pos++
            return new Ref(n, Number(g))
          }
        }
        this.pos = save
      }
      return n
    }
    if (w === 'true') return true
    if (w === 'false') return false
    if (w === 'null') return null
    if (w === '') {
      this.pos++
      this.charge(1)
      return new Op('?')
    }
    return new Op(w)
  }
  literal(): string {
    const { b } = this
    const start = this.pos
    let depth = 0
    for (; this.pos < this.end; this.pos++) {
      const c = b[this.pos]
      if (c === 0x5c) this.pos++
      else if (c === 0x28) depth++
      else if (c === 0x29 && --depth === 0) {
        this.pos++
        this.charge(this.pos - start)
        return ''
      }
    }
    this.charge(this.pos - start)
    return fail('string')
  }
}

const latin1 = (b: Uint8Array): string => {
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000)
    s += String.fromCharCode(...b.subarray(i, Math.min(b.length, i + 0x8000)))
  return s
}

export interface Entry {
  value: Obj
  /** Where it was found: a later one replaces an earlier one (an incremental update). */
  at: number
  stream?: Uint8Array
}

/** A stream's lossless filters (stopping at a codec), with what LZW needs; `undefined`: unknown. */
export interface Filters {
  lossless: Stage[]
  /** What ends the lossless filters: a codec, or a filter this reader does not know. */
  codec?: 'dct' | 'jpx' | 'ccitt' | 'jbig2' | 'unknown'
  /** The DecodeParms of the last lossless filter (its predictor) and of the codec. */
  losslessParms?: Dict
  codecParms?: Dict
}

export class Objects {
  readonly map = new Map<number, Entry>()
  /** Every definition of each number found: the converter may take any one of them. */
  readonly all = new Map<number, Entry[]>()
  root: Ref | undefined
  encrypted = false
  attempts = 0

  attempt() {
    if (++this.attempts > LAYOUT_LIMITS.maxObjects) fail('objects')
  }
  put(n: number, e: Entry) {
    const old = this.map.get(n)
    if (!old || old.at <= e.at) this.map.set(n, e)
    const list = this.all.get(n)
    if (list) list.push(e)
    else this.all.set(n, [e])
  }
  get(o: Obj | undefined): Obj | undefined {
    for (let hops = 0; o instanceof Ref; hops++) {
      if (hops > 8) return undefined
      o = this.map.get(o.n)?.value
    }
    return o
  }
  dict(o: Obj | undefined): Dict | undefined {
    const d = this.get(o)
    return d instanceof Map ? d : undefined
  }
  num(o: Obj | undefined): number | undefined {
    const v = this.get(o)
    return typeof v === 'number' && Number.isFinite(v) ? v : undefined
  }
  streamOf(o: Obj | undefined): { dict: Dict; data: Uint8Array } | undefined {
    if (o instanceof Ref) {
      const e = this.map.get(o.n)
      if (e?.stream && e.value instanceof Map) return { dict: e.value, data: e.stream }
    }
    return undefined
  }
  /**
   * A stream dictionary's (or an inline image's) filters, the abbreviations too: the lossless
   * ones up to the first codec (or unknown filter), which ends them. Undefined: not a filter list.
   */
  filters(dict: Dict, inline = false): Filters | undefined {
    const filter = this.get(dict.get('Filter') ?? (inline ? dict.get('F') : undefined))
    const parms = this.get(dict.get('DecodeParms') ?? (inline ? dict.get('DP') : undefined))
    const names = Array.isArray(filter) ? filter.map((f) => this.get(f)) : filter ? [filter] : []
    const parmsAt = (i: number) =>
      this.dict(Array.isArray(parms) ? parms[i] : i === 0 ? parms : undefined)
    const out: Filters = { lossless: [] }
    for (let i = 0; i < names.length; i++) {
      const f = names[i]
      if (!(f instanceof Name)) return undefined
      const kind = filterKind(f.v)
      if (isLossless(kind)) {
        const p = parmsAt(i)
        out.lossless.push({ kind, earlyChange: this.num(p?.get('EarlyChange')) !== 0 })
        out.losslessParms = p
      } else {
        // A codec ends what is undone losslessly; whatever follows it is the codec's business.
        out.codec = kind ?? 'unknown'
        out.codecParms = parmsAt(i)
        break
      }
    }
    return out
  }
  /** A content stream, its lossless filters undone within the budget (no predictors). */
  async decoded(s: { dict: Dict; data: Uint8Array }, budget: Budget): Promise<Uint8Array> {
    if (this.encrypted) fail('encrypted')
    const f = this.filters(s.dict)
    if (!f || f.codec) fail('filter')
    if (f!.losslessParms && (this.num(f!.losslessParms.get('Predictor')) ?? 1) > 1)
      fail('predictor')
    if (f!.lossless.length === 0) return s.data
    try {
      const { bytes } = await unfilter(s.data, f!.lossless, budget.inflated, true)
      budget.inflated -= bytes.length
      return bytes
    } catch (err) {
      if (err instanceof OverCeiling) fail('inflated too much')
      throw err
    }
  }
}

const OBJ = [0x6f, 0x62, 0x6a]

/** The start of `n g` before `obj` at `at` (the numbers and the white space between), or -1. */
const headerBefore = (b: Uint8Array, at: number): { start: number; n: number } | -1 => {
  let i = at - 1
  const white = (limit: number) => {
    const from = i
    while (i >= 0 && from - i < limit && WHITE.has(b[i])) i--
    return from - i
  }
  const number = () => {
    const from = i
    while (i >= 0 && from - i < 11 && digit(b[i])) i--
    return from - i
  }
  if (white(256) === 0) return -1
  const g = number()
  if (g === 0 || g > 10) return -1
  if (white(256) === 0) return -1
  const end = i
  const n = number()
  if (n === 0 || n > 10 || (i >= 0 && regular(b[i]) && !digit(b[i]))) return -1
  if (i >= 0 && digit(b[i])) return -1
  let value = 0
  for (let k = i + 1; k <= end; k++) value = value * 10 + (b[k] - 0x30)
  return { start: i + 1, n: value }
}

const parsed = new WeakMap<Uint8Array, Promise<Objects>>()

/** Every object of the file, read once per file (the scan worker reads its pages one by one). */
export const readObjects = (pdf: Uint8Array): Promise<Objects> => {
  let p = parsed.get(pdf)
  if (!p) {
    p = scanObjects(pdf)
    parsed.set(pdf, p)
  }
  return p
}

const scanObjects = async (pdf: Uint8Array): Promise<Objects> => {
  const objs = new Objects()
  const budget: Budget = {
    lexed: LAYOUT_LIMITS.maxFileLexed + LAYOUT_LIMITS.lexedPerFileByte * pdf.length,
    inflated: LAYOUT_LIMITS.maxInflated,
  }
  const text = latin1(pdf)
  const lastEndstream = text.lastIndexOf('endstream')
  const objstms: { ref: Ref; at: number }[] = []
  for (let i = pdf.indexOf(OBJ[0]); i >= 0; i = pdf.indexOf(OBJ[0], i + 1)) {
    if (pdf[i + 1] !== OBJ[1] || pdf[i + 2] !== OBJ[2] || regular(pdf[i + 3] ?? 32)) continue
    const header = headerBefore(pdf, i)
    if (header === -1) continue
    objs.attempt()
    const lex = new Lexer(pdf, budget, i + 3)
    let value: Obj | undefined
    try {
      value = lex.read()
    } catch (err) {
      if (err instanceof LayoutError && (err.message === 'lexed' || err.message === 'objects'))
        throw err
      // Not an object this reader takes (too deep, cut short): as if it were not there.
      continue
    }
    if (value === undefined) continue
    const entry: Entry = { value, at: header.start }
    lex.skip()
    if (value instanceof Map && text.startsWith('stream', lex.pos)) {
      let start = lex.pos + 6
      if (pdf[start] === 13) start++
      if (pdf[start] === 10) start++
      const length = value.get('Length')
      let end = -1
      if (typeof length === 'number' && length >= 0 && start + length <= pdf.length) {
        const after = new Lexer(pdf, budget, start + length)
        after.skip()
        if (text.startsWith('endstream', after.pos)) end = start + length
      }
      if (end < 0) {
        // One look for the next "endstream" a stream: past the last one there is none.
        if (start > lastEndstream) continue
        end = text.indexOf('endstream', start)
        if (pdf[end - 1] === 10) end--
        if (pdf[end - 1] === 13) end--
      }
      entry.stream = pdf.subarray(start, end)
      i = Math.max(i, end)
      const type = value.get('Type')
      if (type instanceof Name && type.v === 'ObjStm')
        objstms.push({ ref: new Ref(header.n, 0), at: header.start })
      if (type instanceof Name && type.v === 'XRef') {
        if (value.has('Encrypt')) objs.encrypted = true
        const root = value.get('Root')
        if (root instanceof Ref) objs.root = root
      }
    }
    objs.put(header.n, entry)
  }
  // The last trailer names the catalog (a classic xref; an xref stream's /Root was read above).
  const trailer = text.lastIndexOf('trailer')
  if (trailer >= 0) {
    try {
      const t = new Lexer(pdf, budget, trailer + 7).read()
      if (t instanceof Map) {
        if (t.has('Encrypt')) objs.encrypted = true
        const root = t.get('Root')
        if (root instanceof Ref) objs.root = root
      }
    } catch {
      // the catalog is looked for by its type below
    }
  }
  // An encrypted file's object streams cannot be read (nor anything else of its streams).
  for (const { ref, at } of objs.encrypted ? [] : objstms) {
    const s = objs.streamOf(ref)
    if (!s) continue
    let data: Uint8Array
    try {
      data = await objs.decoded(s, budget)
    } catch (err) {
      if (err instanceof LayoutError && err.message === 'inflated too much') throw err
      continue
    }
    const count = objs.num(s.dict.get('N'))
    const first = objs.num(s.dict.get('First'))
    if (count === undefined || first === undefined || first < 0) continue
    const head = new Lexer(data, budget, 0, Math.min(data.length, first))
    const pairs: [number, number][] = []
    for (let k = 0; k < count && k < LAYOUT_LIMITS.maxObjects; k++) {
      const n = head.read()
      const off = head.read()
      if (typeof n !== 'number' || typeof off !== 'number') break
      pairs.push([n, off])
    }
    for (const [n, off] of pairs) {
      objs.attempt()
      if (first + off >= data.length || off < 0) continue
      try {
        const value = new Lexer(data, budget, first + off).read()
        if (value !== undefined) objs.put(n, { value, at })
      } catch (err) {
        if (err instanceof LayoutError && err.message === 'lexed') throw err
        // as above
      }
    }
  }
  if (!objs.root) {
    for (const [n, e] of objs.map) {
      const t = e.value instanceof Map ? e.value.get('Type') : undefined
      if (t instanceof Name && t.v === 'Catalog') objs.root = new Ref(n, 0)
    }
  }
  return objs
}

/** What a page takes from its ancestors: /Rotate, /MediaBox, /CropBox, /Resources. */
export interface Inherited {
  rotate?: Obj
  media?: Obj
  crop?: Obj
  resources?: Obj
}

/** The page's dictionary (1-indexed, in the tree's order) and what it inherits, or undefined. */
export const findPage = (objs: Objects, page: number): [Dict, Inherited] | undefined => {
  const catalog = objs.dict(objs.root)
  if (!catalog) return undefined
  let seen = 0
  const visited = new Set<number>()
  const find = (
    node: Obj | undefined,
    inh: Inherited,
    depth: number,
  ): [Dict, Inherited] | undefined => {
    if (depth > LAYOUT_LIMITS.maxTreeDepth) fail('tree')
    if (node instanceof Ref) {
      if (visited.has(node.n)) fail('cycle')
      visited.add(node.n)
    }
    const d = objs.dict(node)
    if (!d) return undefined
    const here: Inherited = {
      rotate: d.get('Rotate') ?? inh.rotate,
      media: d.get('MediaBox') ?? inh.media,
      crop: d.get('CropBox') ?? inh.crop,
      resources: d.get('Resources') ?? inh.resources,
    }
    const kids = objs.get(d.get('Kids'))
    if (Array.isArray(kids)) {
      for (const kid of kids) {
        const found = find(kid, here, depth + 1)
        if (found) return found
      }
      return undefined
    }
    return ++seen === page ? [d, here] : undefined
  }
  return find(catalog.get('Pages'), {}, 0)
}

/** The bytes from `from` to the "EI" that ends an inline image (white space around it), or -1. */
export const inlineEnd = (lex: Lexer, from: number): number => {
  const { b, end } = lex
  const white = (c: number | undefined) => c === undefined || WHITE.has(c)
  for (let i = from; i + 1 < end; i++)
    if (b[i] === 0x45 && b[i + 1] === 0x49 && white(b[i - 1]) && white(b[i + 2])) {
      lex.charge(i - from)
      return i
    }
  lex.charge(end - from)
  return -1
}

/**
 * An inline image at `BI`: its dictionary (to `ID`) and its data (to `EI`), the lexer moved past
 * it. Undefined: cut short.
 */
export const readInline = (lex: Lexer): { dict: Dict; data: Uint8Array } | undefined => {
  const dict: Dict = new Map()
  for (;;) {
    const key = lex.read()
    if (key === undefined) return undefined
    if (key instanceof Op && key.v === 'ID') break
    const value = lex.read()
    if (key instanceof Name && value !== undefined) dict.set(key.v, value)
  }
  // One white-space byte after ID, then the data.
  const start = lex.pos + 1
  const ei = inlineEnd(lex, start)
  if (ei < 0) return undefined
  lex.pos = ei + 2
  return { dict, data: lex.b.subarray(start, Math.max(start, ei - 1)) }
}
