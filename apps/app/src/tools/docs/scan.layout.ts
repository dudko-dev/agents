// Where a page draws its pictures, read from the PDF itself: the page's /Rotate, its visible box,
// and the transformation (and, for a stencil mask, the fill colour) each image XObject is drawn
// with. `@dudko.dev/pdf-to-md-core` gives the pictures but not this (a scanner may write a page
// sideways with /Rotate 90, or as several strips one under another). Not a renderer: the page's
// content is played back for `q` / `Q` / `cm` / `Do` and the fill colour only (`scan.pdf.ts` reads
// the file, bounded). The page's /Rotate and box are read first and survive anything the content
// does: content this cannot follow (a filter it does not undo, an encrypted file, a budget spent)
// gives `incomplete`, and the caller then draws the largest picture turned by that /Rotate.
import {
  LAYOUT_LIMITS,
  LayoutError,
  Lexer,
  Name,
  Op,
  Ref,
  fail,
  findPage,
  readInline,
  readObjects,
  type Budget,
  type Obj,
  type Objects,
} from './scan.pdf.ts'

export { LAYOUT_LIMITS }

/** An affine transformation as a PDF writes it: [a b c d e f]. */
export type Matrix = [number, number, number, number, number, number]

/** A colour as drawn: red, green, blue, 0-255. */
export type Rgb = [number, number, number]

export interface PageLayout {
  /** The page's /Rotate (inherited), as shown, clockwise: 0, 90, 180 or 270. */
  rotate: 0 | 90 | 180 | 270
  /** The visible box, user space: the CropBox inside the MediaBox. */
  box: [number, number, number, number]
  /**
   * Every image XObject drawn, in order: its id (`<num>_<gen>`, the converter's), the CTM, and
   * the fill colour at that point (what a stencil mask paints; absent: black).
   */
  draws: { id: string; matrix: Matrix; fill?: Rgb }[]
  /** Something drawn could not be followed (an inline image, a form too deep or unread). */
  incomplete: boolean
}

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

const box = (objs: Objects, o: Obj | undefined): [number, number, number, number] | undefined => {
  const a = objs.get(o)
  if (!Array.isArray(a) || a.length !== 4) return undefined
  const n = a.map((v) => objs.get(v))
  if (!n.every((v): v is number => typeof v === 'number' && Number.isFinite(v))) return undefined
  return [Math.min(n[0], n[2]), Math.min(n[1], n[3]), Math.max(n[0], n[2]), Math.max(n[1], n[3])]
}

const BLACK: Rgb = [0, 0, 0]
const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)))

/** A fill colour from its operands: 1 gray (or a tint of ink), 3 RGB, 4 CMYK. */
const colourOf = (values: number[], tint: boolean): Rgb | undefined => {
  if (values.length === 1) {
    const g = byte(tint ? 1 - values[0] : values[0])
    return [g, g, g]
  }
  if (values.length === 3) return [byte(values[0]), byte(values[1]), byte(values[2])]
  if (values.length === 4) {
    const [c, m, y, k] = values
    return [byte((1 - c) * (1 - k)), byte((1 - m) * (1 - k)), byte((1 - y) * (1 - k))]
  }
  return undefined
}

/** The page's /Rotate and visible box, and its content, read through the file once. */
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
  const found = findPage(objs, page)
  if (!found) return undefined
  const [pageDict, inh] = found
  const rotation = objs.get(inh.rotate)
  // Not a multiple of 90 (or not a whole number): no turn, as viewers do.
  const r = typeof rotation === 'number' && Number.isInteger(rotation) ? rotation : 0
  const rotate = (r % 90 === 0 ? ((r % 360) + 360) % 360 : 0) as PageLayout['rotate']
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
  try {
    await playPage(objs, pageDict.get('Contents'), inh.resources, layout)
  } catch (err) {
    if (!(err instanceof LayoutError)) throw err
    // The content could not be followed: the turn and the box hold, the drawing does not.
    return { rotate, box: visible, draws: [], incomplete: true }
  }
  return layout
}

/** A page's content: its streams one after the other, within the page's budget. */
export const pageContent = async (
  objs: Objects,
  contents: Obj | undefined,
  budget: Budget,
): Promise<Uint8Array> => {
  const list = Array.isArray(objs.get(contents)) ? (objs.get(contents) as Obj[]) : [contents]
  const parts: Uint8Array[] = []
  for (const part of list) {
    const s = objs.streamOf(part)
    if (s) parts.push(await objs.decoded(s, budget), new Uint8Array([10]))
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

const playPage = async (
  objs: Objects,
  contents: Obj | undefined,
  resources: Obj | undefined,
  layout: PageLayout,
) => {
  const budget: Budget = { lexed: LAYOUT_LIMITS.maxLexed, inflated: LAYOUT_LIMITS.maxInflated }
  let ops = 0
  interface State {
    ctm: Matrix
    fill: Rgb
    tint: boolean
  }
  const play = async (data: Uint8Array, start: State, res: Obj | undefined, formDepth: number) => {
    const lex = new Lexer(data, budget)
    const stack: State[] = []
    let state = start
    let operands: Obj[] = []
    for (;;) {
      const t = lex.read()
      if (t === undefined) return
      if (!(t instanceof Op)) {
        if (operands.length < 16) operands.push(t)
        continue
      }
      if (++ops > LAYOUT_LIMITS.maxOps) fail('ops')
      const numbers = operands.filter((v): v is number => typeof v === 'number')
      switch (t.v) {
        case 'q':
          if (stack.length >= LAYOUT_LIMITS.maxNesting) fail('q')
          stack.push(state)
          break
        case 'Q':
          state = stack.pop() ?? state
          break
        case 'cm':
          if (operands.length === 6 && numbers.length === 6)
            state = { ...state, ctm: multiply(numbers as Matrix, state.ctm) }
          break
        case 'g':
        case 'rg':
        case 'k': {
          const fill = colourOf(numbers, false)
          if (fill) state = { ...state, fill, tint: false }
          break
        }
        case 'cs': {
          // A new colour space starts at its initial colour: black for every one a scan uses. A
          // one-operand colour in a space that is not gray is a tint of ink (1: full ink).
          const space = operands[0]
          const gray = space instanceof Name && (space.v === 'DeviceGray' || space.v === 'G')
          state = { ...state, fill: BLACK, tint: !gray }
          break
        }
        case 'sc':
        case 'scn': {
          const fill = colourOf(numbers, state.tint)
          if (fill) state = { ...state, fill }
          break
        }
        case 'BI': {
          // An inline image: the converter has it, this layout does not place it.
          layout.incomplete = true
          if (!readInline(lex)) return
          break
        }
        case 'Do': {
          const name = operands[operands.length - 1]
          const xobjects = objs.dict(objs.dict(res)?.get('XObject'))
          const ref = name instanceof Name ? xobjects?.get(name.v) : undefined
          const x = ref instanceof Ref ? objs.streamOf(ref) : undefined
          const subtype = x?.dict.get('Subtype')
          if (!x || !(subtype instanceof Name)) {
            layout.incomplete = true
          } else if (subtype.v === 'Image') {
            const black = state.fill.every((v) => v === 0)
            layout.draws.push({
              id: `${(ref as Ref).n}_${(ref as Ref).g}`,
              matrix: state.ctm,
              ...(black ? {} : { fill: state.fill }),
            })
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
            // A form is lexed again each time it is drawn: the page's budget pays every time.
            await play(
              await objs.decoded(x, budget),
              { ...state, ctm: multiply(matrix, state.ctm) },
              x.dict.get('Resources') ?? res,
              formDepth + 1,
            )
          }
          break
        }
      }
      operands = []
    }
  }
  await play(
    await pageContent(objs, contents, budget),
    { ctm: IDENTITY, fill: BLACK, tint: false },
    resources,
    0,
  )
}
