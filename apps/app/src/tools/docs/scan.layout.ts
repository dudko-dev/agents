// Where a page draws its pictures, read from the PDF itself: the page's /Rotate, its visible box,
// and the transformation each image XObject is drawn with. `@dudko.dev/pdf-to-md-core` gives the
// pictures but not this (a scanner may write a page sideways with /Rotate 90, or as several strips
// one under another). A small reader, not a renderer: objects are found by scanning the file (as a
// viewer repairs a broken one - no xref is trusted), object streams are inflated, the page tree is
// walked, and the page's content is played back for `q` / `Q` / `cm` / `Do` only. The PDF is
// somebody else's bytes: every loop, depth and size has a bound (`LAYOUT_LIMITS`), and anything
// it cannot follow makes it answer `undefined` - the caller then falls back to the largest picture.

/** An affine transformation as a PDF writes it: [a b c d e f]. */
export type Matrix = [number, number, number, number, number, number]

export interface PageLayout {
  /** The page's /Rotate (inherited), a multiple of 90, clockwise as shown: 0, 90, 180 or 270. */
  rotate: 0 | 90 | 180 | 270
  /** The visible box, user space: the CropBox inside the MediaBox. */
  box: [number, number, number, number]
  /** Every image XObject drawn, in order: its id (`<num>_<gen>`, the converter's) and the CTM. */
  draws: { id: string; matrix: Matrix }[]
  /** Something drawn could not be followed (an inline image, a form too deep or unread). */
  incomplete: boolean
}

export const LAYOUT_LIMITS = {
  /** Objects read out of the file and its object streams. */
  maxObjects: 200_000,
  /** Bytes inflated in all (object streams and content streams). */
  maxInflated: 16 * 1024 * 1024,
  /** Operators played back on a page, forms included. */
  maxOps: 2_000_000,
  /** Nesting: of arrays and dictionaries, of the page tree, of forms, of `q`. */
  maxNesting: 64,
  maxTreeDepth: 32,
  maxFormDepth: 4,
} as const

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]

/** `m1` then `m2` (PDF's order: a point is a row vector, `p × m1 × m2`). */
export const multiply = (m1: Matrix, m2: Matrix): Matrix => [
  m1[0] * m2[0] + m1[1] * m2[2],
  m1[0] * m2[1] + m1[1] * m2[3],
  m1[2] * m2[0] + m1[3] * m2[2],
  m1[2] * m2[1] + m1[3] * m2[3],
  m1[4] * m2[0] + m1[5] * m2[2] + m2[4],
  m1[4] * m2[1] + m1[5] * m2[3] + m2[5],
]

export const apply = (m: Matrix, x: number, y: number): [number, number] => [
  m[0] * x + m[2] * y + m[4],
  m[1] * x + m[3] * y + m[5],
]

// --- objects -------------------------------------------------------------------------------

class Name {
  readonly v: string
  constructor(v: string) {
    this.v = v
  }
}
class Ref {
  readonly n: number
  readonly g: number
  constructor(n: number, g: number) {
    this.n = n
    this.g = g
  }
}
class Op {
  readonly v: string
  constructor(v: string) {
    this.v = v
  }
}
type Dict = Map<string, Obj>
type Obj = number | boolean | null | string | Name | Ref | Obj[] | Dict | Op
// A string's bytes are not needed: it is kept as the type `string`, its text left out.

class LayoutError extends Error {}
const fail = (why: string): never => {
  throw new LayoutError(why)
}

const WHITE = new Set([0, 9, 10, 12, 13, 32])
const DELIM = new Set([0x28, 0x29, 0x3c, 0x3e, 0x5b, 0x5d, 0x7b, 0x7d, 0x2f, 0x25])
const regular = (c: number) => !WHITE.has(c) && !DELIM.has(c)

class Lexer {
  readonly b: Uint8Array
  readonly end: number
  pos: number
  constructor(b: Uint8Array, pos = 0, end = b.length) {
    this.b = b
    this.pos = pos
    this.end = end
  }
  skip() {
    const { b, end } = this
    while (this.pos < end) {
      const c = b[this.pos]
      if (WHITE.has(c)) this.pos++
      else if (c === 0x25)
        while (this.pos < end && b[this.pos] !== 10 && b[this.pos] !== 13) this.pos++
      else break
    }
  }
  word(): string {
    const start = this.pos
    while (this.pos < this.end && regular(this.b[this.pos])) this.pos++
    let s = ''
    for (let i = start; i < this.pos; i++) s += String.fromCharCode(this.b[i])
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
        const dict: Dict = new Map()
        for (;;) {
          this.skip()
          if (this.pos >= this.end) fail('dict')
          if (b[this.pos] === 0x3e && b[this.pos + 1] === 0x3e) {
            this.pos += 2
            return dict
          }
          const key = this.read(depth + 1)
          if (!(key instanceof Name)) fail('key')
          const value = this.read(depth + 1)
          if (value === undefined) fail('dict')
          dict.set((key as Name).v, value as Obj)
        }
      }
      const close = b.indexOf(0x3e, this.pos)
      if (close < 0 || close >= this.end) fail('hex')
      this.pos = close + 1
      return ''
    }
    if (c === 0x5b) {
      this.pos++
      const arr: Obj[] = []
      for (;;) {
        this.skip()
        if (this.pos >= this.end) fail('array')
        if (b[this.pos] === 0x5d) {
          this.pos++
          return arr
        }
        const v = this.read(depth + 1)
        if (v === undefined) fail('array')
        arr.push(v as Obj)
      }
    }
    if (c === 0x5d || c === 0x3e || c === 0x7b || c === 0x7d || c === 0x29) {
      this.pos++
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
      return new Op('?')
    }
    return new Op(w)
  }
  literal(): string {
    const { b } = this
    let depth = 0
    for (; this.pos < this.end; this.pos++) {
      const c = b[this.pos]
      if (c === 0x5c) this.pos++
      else if (c === 0x28) depth++
      else if (c === 0x29 && --depth === 0) {
        this.pos++
        return ''
      }
    }
    return fail('string')
  }
}

const latin1 = (b: Uint8Array): string => {
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000)
    s += String.fromCharCode(...b.subarray(i, Math.min(b.length, i + 0x8000)))
  return s
}

/** Inflates a zlib stream, refusing past `budget.left` bytes; trailing junk keeps what came out. */
const inflate = async (data: Uint8Array, budget: { left: number }): Promise<Uint8Array> => {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(new DecompressionStream('deflate'))
  const reader = stream.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > budget.left) {
        await reader.cancel().catch(() => {})
        fail('inflated too much')
      }
      parts.push(value)
    }
  } catch (err) {
    if (err instanceof LayoutError || size === 0) throw err
  }
  budget.left -= size
  const out = new Uint8Array(size)
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

interface Entry {
  value: Obj
  /** Where it was found: a later one replaces an earlier one (an incremental update). */
  at: number
  stream?: Uint8Array
}

class Objects {
  readonly map = new Map<number, Entry>()
  readonly budget = { left: LAYOUT_LIMITS.maxInflated }
  count = 0
  root: Ref | undefined
  encrypted = false

  put(n: number, e: Entry) {
    if (++this.count > LAYOUT_LIMITS.maxObjects) fail('objects')
    const old = this.map.get(n)
    if (!old || old.at <= e.at) this.map.set(n, e)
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
  streamOf(o: Obj | undefined): { dict: Dict; data: Uint8Array } | undefined {
    if (o instanceof Ref) {
      const e = this.map.get(o.n)
      if (e?.stream && e.value instanceof Map) return { dict: e.value, data: e.stream }
    }
    return undefined
  }
  async decoded(s: { dict: Dict; data: Uint8Array }): Promise<Uint8Array> {
    const filter = this.get(s.dict.get('Filter'))
    const filters = Array.isArray(filter) ? filter.map((f) => this.get(f)) : filter ? [filter] : []
    let data = s.data
    for (const f of filters) {
      if (!(f instanceof Name) || (f.v !== 'FlateDecode' && f.v !== 'Fl')) fail('filter')
      if (this.dict(s.dict.get('DecodeParms'))?.get('Predictor')) fail('predictor')
      data = await inflate(data, this.budget)
    }
    return data
  }
}

/** Every object of the file: found by scanning, then the object streams' own. */
const readObjects = async (pdf: Uint8Array): Promise<Objects> => {
  const objs = new Objects()
  const text = latin1(pdf)
  const re = /(\d+)\s+(\d+)\s+obj\b/g
  const objstms: { ref: Ref; at: number }[] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    const n = Number(m[1])
    const lex = new Lexer(pdf, m.index + m[0].length)
    let value: Obj | undefined
    try {
      value = lex.read()
    } catch {
      // Not an object this reader takes (too deep, cut short): as if it were not there.
      continue
    }
    if (value === undefined) continue
    const entry: Entry = { value, at: m.index }
    lex.skip()
    if (value instanceof Map && text.startsWith('stream', lex.pos)) {
      let start = lex.pos + 6
      if (pdf[start] === 13) start++
      if (pdf[start] === 10) start++
      const length = value.get('Length')
      let end = -1
      if (typeof length === 'number' && length >= 0 && start + length <= pdf.length) {
        const after = new Lexer(pdf, start + length)
        after.skip()
        if (text.startsWith('endstream', after.pos)) end = start + length
      }
      if (end < 0) {
        end = text.indexOf('endstream', start)
        if (end < 0) continue
        if (pdf[end - 1] === 10) end--
        if (pdf[end - 1] === 13) end--
      }
      entry.stream = pdf.subarray(start, end)
      re.lastIndex = end
      const type = value.get('Type')
      if (type instanceof Name && type.v === 'ObjStm')
        objstms.push({ ref: new Ref(n, 0), at: m.index })
      if (type instanceof Name && type.v === 'XRef') {
        if (value.has('Encrypt')) objs.encrypted = true
        const root = value.get('Root')
        if (root instanceof Ref) objs.root = root
      }
    }
    objs.put(n, entry)
  }
  // The last trailer names the catalog (a classic xref; an xref stream's /Root was read above).
  const trailer = text.lastIndexOf('trailer')
  if (trailer >= 0) {
    try {
      const t = new Lexer(pdf, trailer + 7).read()
      if (t instanceof Map) {
        if (t.has('Encrypt')) objs.encrypted = true
        const root = t.get('Root')
        if (root instanceof Ref) objs.root = root
      }
    } catch {
      // the catalog is looked for by its type below
    }
  }
  if (objs.encrypted) fail('encrypted')
  for (const { ref, at } of objstms) {
    const s = objs.streamOf(ref)
    if (!s) continue
    const data = await objs.decoded(s)
    const count = objs.get(s.dict.get('N'))
    const first = objs.get(s.dict.get('First'))
    if (typeof count !== 'number' || typeof first !== 'number') continue
    const head = new Lexer(data, 0, Math.min(data.length, first))
    const pairs: [number, number][] = []
    for (let i = 0; i < count && i < LAYOUT_LIMITS.maxObjects; i++) {
      const n = head.read()
      const off = head.read()
      if (typeof n !== 'number' || typeof off !== 'number') break
      pairs.push([n, off])
    }
    for (const [n, off] of pairs) {
      if (first + off >= data.length) continue
      try {
        const value = new Lexer(data, first + off).read()
        if (value !== undefined) objs.put(n, { value, at })
      } catch {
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

const box = (objs: Objects, o: Obj | undefined): [number, number, number, number] | undefined => {
  const a = objs.get(o)
  if (!Array.isArray(a) || a.length !== 4) return undefined
  const n = a.map((v) => objs.get(v))
  if (!n.every((v): v is number => typeof v === 'number' && Number.isFinite(v))) return undefined
  return [Math.min(n[0], n[2]), Math.min(n[1], n[3]), Math.max(n[0], n[2]), Math.max(n[1], n[3])]
}

/** The page's layout, or `undefined` when it cannot be read with confidence. */
export const readPageLayout = async (
  pdf: Uint8Array,
  page: number,
): Promise<PageLayout | undefined> => {
  try {
    return await layoutOf(pdf, page)
  } catch {
    return undefined
  }
}

const layoutOf = async (pdf: Uint8Array, page: number): Promise<PageLayout | undefined> => {
  const objs = await readObjects(pdf)
  const catalog = objs.dict(objs.root)
  if (!catalog) return undefined
  // The page tree, in order; /Rotate, /MediaBox, /CropBox and /Resources are inherited.
  type Inherited = { rotate?: Obj; media?: Obj; crop?: Obj; resources?: Obj }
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
  const found = find(catalog.get('Pages'), {}, 0)
  if (!found) return undefined
  const [pageDict, inh] = found
  const rotation = objs.get(inh.rotate)
  const r = typeof rotation === 'number' && Number.isInteger(rotation) ? rotation : 0
  if (r % 90 !== 0) return undefined
  const rotate = (((r % 360) + 360) % 360) as PageLayout['rotate']
  const media = box(objs, inh.media) ?? [0, 0, 612, 792]
  const crop = box(objs, inh.crop)
  const visible: [number, number, number, number] = crop
    ? [
        Math.max(media[0], crop[0]),
        Math.max(media[1], crop[1]),
        Math.min(media[2], crop[2]),
        Math.min(media[3], crop[3]),
      ]
    : media
  if (visible[2] - visible[0] <= 0 || visible[3] - visible[1] <= 0) return undefined

  const layout: PageLayout = { rotate, box: visible, draws: [], incomplete: false }
  let ops = 0
  const content = async (o: Obj | undefined): Promise<Uint8Array> => {
    const list = Array.isArray(objs.get(o)) ? (objs.get(o) as Obj[]) : [o]
    const parts: Uint8Array[] = []
    for (const part of list) {
      const s = objs.streamOf(part)
      if (s) parts.push(await objs.decoded(s), new Uint8Array([10]))
    }
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
    let at = 0
    for (const p of parts) {
      out.set(p, at)
      at += p.length
    }
    return out
  }
  const play = async (
    data: Uint8Array,
    start: Matrix,
    resources: Obj | undefined,
    formDepth: number,
  ) => {
    const lex = new Lexer(data)
    const stack: Matrix[] = []
    let ctm = start
    let operands: Obj[] = []
    for (;;) {
      const t = lex.read()
      if (t === undefined) return
      if (!(t instanceof Op)) {
        if (operands.length < 16) operands.push(t)
        continue
      }
      if (++ops > LAYOUT_LIMITS.maxOps) fail('ops')
      switch (t.v) {
        case 'q':
          if (stack.length >= LAYOUT_LIMITS.maxNesting) fail('q')
          stack.push(ctm)
          break
        case 'Q':
          ctm = stack.pop() ?? ctm
          break
        case 'cm':
          if (operands.length === 6 && operands.every((v) => typeof v === 'number'))
            ctm = multiply(operands as Matrix, ctm)
          break
        case 'BI': {
          // An inline image: its data is skipped up to "EI" between white space.
          layout.incomplete = true
          const id = findKeyword(data, lex.pos, 'ID')
          if (id < 0) return
          const ei = findInlineEnd(data, id + 3)
          if (ei < 0) return
          lex.pos = ei + 2
          break
        }
        case 'Do': {
          const name = operands[operands.length - 1]
          const xobjects = objs.dict(objs.dict(resources)?.get('XObject'))
          const ref = name instanceof Name ? xobjects?.get(name.v) : undefined
          const x = ref instanceof Ref ? objs.streamOf(ref) : undefined
          const subtype = x?.dict.get('Subtype')
          if (!x || !(subtype instanceof Name)) {
            layout.incomplete = true
          } else if (subtype.v === 'Image') {
            layout.draws.push({ id: `${(ref as Ref).n}_${(ref as Ref).g}`, matrix: ctm })
          } else if (subtype.v === 'Form') {
            if (formDepth >= LAYOUT_LIMITS.maxFormDepth) {
              layout.incomplete = true
              break
            }
            const fm = objs.get(x.dict.get('Matrix'))
            const matrix =
              Array.isArray(fm) && fm.length === 6 && fm.every((v) => typeof v === 'number')
                ? (fm as Matrix)
                : IDENTITY
            await play(
              await objs.decoded(x),
              multiply(matrix, ctm),
              x.dict.get('Resources') ?? resources,
              formDepth + 1,
            )
          }
          break
        }
      }
      operands = []
    }
  }
  await play(await content(pageDict.get('Contents')), IDENTITY, inh.resources, 0)
  return layout
}

const isWhite = (c: number | undefined) => c === undefined || WHITE.has(c)

const findKeyword = (b: Uint8Array, from: number, word: string): number => {
  const [c0, c1] = [word.charCodeAt(0), word.charCodeAt(1)]
  for (let i = from; i + 1 < b.length; i++)
    if (b[i] === c0 && b[i + 1] === c1 && isWhite(b[i - 1]) && isWhite(b[i + 2])) return i
  return -1
}

const findInlineEnd = (b: Uint8Array, from: number): number => findKeyword(b, from, 'EI')
