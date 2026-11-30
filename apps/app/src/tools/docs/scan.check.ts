// What every picture a page draws holds once its lossless filters are undone, measured HERE,
// before the converter is handed the file. `@dudko.dev/pdf-to-md-core`'s `extractImages` undoes
// FlateDecode / LZW / RunLength itself, with no ceiling of its own: a 1 MB stream that inflates
// to 1 GB took it 4 s and 4 GB. So the page's content is walked (`scan.pdf.ts`: forms, Type 3
// glyphs, tiling patterns, soft-mask groups and annotation appearances - every way a page draws a
// picture), and each image XObject, its masks, its JBIG2 globals and each inline image are
// inflated with a CEILING from their own dictionary (`/Width` x `/Height` x components x bits, a
// predictor's byte a row and a little slack; twice that before a codec), counted and dropped as
// they come - nothing kept. One over its ceiling, or the page past `maxSourcePixels` x 8 bytes in
// all, and the page is refused before the converter sees it. A page whose drawing cannot be
// followed (an encrypted file, a filter or predictor this does not undo on a content stream, a
// budget spent, forms nested past `maxFormDepth`) is refused as well: what cannot be measured is
// not decoded. Every definition of an image's object number is measured, not only the one this
// reader would pick.
import {
  LAYOUT_LIMITS,
  Lexer,
  Name,
  Op,
  Ref,
  fail,
  findPage,
  readInline,
  readObjects,
  type Budget,
  type Dict,
  type Entry,
  type Obj,
  type Objects,
} from './scan.pdf.ts'
import { OverCeiling, unfilter } from './scan.filters.ts'
import { pageContent } from './scan.layout.ts'

export const CHECK_LIMITS = {
  /** Forms (and glyphs, patterns, groups) inside one another, followed to find pictures. */
  maxDepth: 16,
  /** Bytes of the page's pictures inflated in all, per pixel of `maxSourcePixels`. */
  bytesPerPixel: 8,
  /** A ceiling's slack: this many bytes, and one 64th. */
  slack: 4096,
  /** Before a codec (DCT, JPX, CCITT, JBIG2): this many times the raw samples, and 64 KB. */
  codecFactor: 2,
  codecSlack: 65536,
} as const

export type StreamCheck = { ok: true } | { ok: false; reason: 'too-large' | 'protected' | 'failed' }

class TooLarge extends Error {}
/** An encrypted PDF (a password, or an owner's restrictions): none of its streams is read here. */
class Protected extends Error {}

/** Samples a colour space has per pixel; unknown is 4 (the ceiling errs high). */
const componentsOf = (objs: Objects, cs: Obj | undefined, res: Dict | undefined): number => {
  let v = objs.get(cs)
  if (v instanceof Name) {
    const named = objs.dict(res?.get('ColorSpace'))?.get(v.v)
    if (named !== undefined) v = objs.get(named)
  }
  const name = v instanceof Name ? v.v : Array.isArray(v) ? objs.get(v[0]) : undefined
  const n = name instanceof Name ? name.v : typeof name === 'string' ? name : undefined
  switch (n) {
    case 'DeviceGray':
    case 'G':
    case 'CalGray':
    case 'Indexed':
    case 'I':
    case 'Separation':
      return 1
    case 'DeviceRGB':
    case 'RGB':
    case 'CalRGB':
    case 'Lab':
      return 3
    case 'DeviceCMYK':
    case 'CMYK':
      return 4
    case 'ICCBased': {
      const s = Array.isArray(v) ? objs.streamOf(v[1]) : undefined
      const c = objs.num(s?.dict.get('N'))
      return c && c >= 1 && c <= 32 ? Math.ceil(c) : 4
    }
    case 'DeviceN': {
      const names = Array.isArray(v) ? objs.get(v[1]) : undefined
      return Array.isArray(names) && names.length > 0 ? names.length : 4
    }
    default:
      return 4
  }
}

const whole = (v: number | undefined, fallback: number) =>
  v !== undefined && Number.isFinite(v) && v >= 0 ? Math.floor(v) : fallback

/**
 * Measures the pictures of `page` (1-indexed) before anything decodes them. Refuses past
 * `maxSourcePixels` (a picture's own size, or all of them inflated past 8 bytes a pixel).
 */
export const checkPageStreams = async (
  pdf: Uint8Array,
  page: number,
  maxSourcePixels: number,
): Promise<StreamCheck> => {
  try {
    await walkPage(pdf, page, maxSourcePixels)
    return { ok: true }
  } catch (err) {
    if (err instanceof TooLarge) return { ok: false, reason: 'too-large' }
    if (err instanceof Protected) return { ok: false, reason: 'protected' }
    return { ok: false, reason: 'failed' }
  }
}

const walkPage = async (pdf: Uint8Array, page: number, maxSourcePixels: number) => {
  // An encrypted file: its streams cannot be read here (`decoded` refuses every one), so nothing
  // of it is measured, and so nothing of it is decoded - said as `protected`, not a failure.
  const objs = await readObjects(pdf)
  if (objs.encrypted) throw new Protected()
  const found = findPage(objs, page)
  if (!found) fail('no page')
  const [pageDict, inh] = found!
  const budget: Budget = { lexed: LAYOUT_LIMITS.maxLexed, inflated: LAYOUT_LIMITS.maxInflated }
  let left = maxSourcePixels * CHECK_LIMITS.bytesPerPixel
  let ops = 0
  const played = new Set<Entry>()
  const measured = new Set<Entry>()

  /** Lossless filters undone and counted, under `ceiling`. */
  const measure = async (data: Uint8Array, dict: Dict, inline: boolean, ceiling: number) => {
    const f = objs.filters(dict, inline)
    if (!f) fail('filters')
    if (f!.lossless.length === 0) return
    try {
      const { size } = await unfilter(data, f!.lossless, Math.min(ceiling, left), false)
      left -= size
    } catch (err) {
      if (err instanceof OverCeiling) throw new TooLarge()
      throw err
    }
  }

  /** One image (an XObject's definition or an inline image), its masks and globals. */
  const image = async (dict: Dict, data: Uint8Array, inline: boolean, res: Dict | undefined) => {
    const key = (long: string, short: string) =>
      dict.get(long) ?? (inline ? dict.get(short) : undefined)
    const width = whole(objs.num(key('Width', 'W')), 0)
    const height = whole(objs.num(key('Height', 'H')), 0)
    const mask = objs.get(key('ImageMask', 'IM')) === true
    const bpcGiven = whole(objs.num(key('BitsPerComponent', 'BPC')), 8)
    const bpc = mask ? 1 : [1, 2, 4, 8, 16].includes(bpcGiven) ? bpcGiven : 16
    const comps = mask ? 1 : componentsOf(objs, key('ColorSpace', 'CS'), res)
    const f = objs.filters(dict, inline)
    if (!f) fail('filters')
    let cols = width
    let rows = height
    let bits = comps * bpc
    if (f!.codec === 'ccitt') {
      cols = whole(objs.num(f!.codecParms?.get('Columns')), 1728)
      const r = whole(objs.num(f!.codecParms?.get('Rows')), 0)
      rows = r > 0 ? r : height
      bits = 1
    } else if (f!.codec === 'jbig2') bits = 1
    // A picture larger than a page may be is not inflated at all.
    if (cols * rows > maxSourcePixels) throw new TooLarge()
    const raw = rows * Math.ceil((cols * bits) / 8)
    let ceiling: number
    if (f!.codec) {
      ceiling = CHECK_LIMITS.codecFactor * raw + CHECK_LIMITS.codecSlack
    } else {
      // A PNG predictor adds a byte a row - of the picture's own rows: the predictor's /Columns
      // or /Colors, which a stream may set to anything, do not raise the ceiling.
      const predictor = whole(objs.num(f!.losslessParms?.get('Predictor')), 1)
      const row = (predictor >= 10 ? 1 : 0) + Math.ceil((cols * bits) / 8)
      const expected = rows * row
      ceiling = expected + CHECK_LIMITS.slack + Math.floor(expected / 64)
    }
    await measure(data, dict, inline, ceiling)
    if (inline) return
    // Its soft mask, its stencil mask, and a JBIG2 image's globals, wherever they are.
    for (const ref of [dict.get('SMask'), dict.get('Mask')]) await images(ref, res)
    const globals = f!.codec === 'jbig2' ? f!.codecParms?.get('JBIG2Globals') : undefined
    if (globals instanceof Ref)
      for (const e of definitions(globals))
        await measure(e.stream!, e.value as Dict, false, ceiling)
  }

  /** Every stream definition of a referenced object (the converter may take any of them). */
  const definitions = (ref: Ref): Entry[] =>
    (objs.all.get(ref.n) ?? []).filter((e) => e.stream && e.value instanceof Map)

  const images = async (ref: Obj | undefined, res: Dict | undefined) => {
    if (!(ref instanceof Ref)) return
    for (const e of definitions(ref)) {
      const d = e.value as Dict
      const subtype = objs.get(d.get('Subtype'))
      if (measured.has(e) || !(subtype instanceof Name) || subtype.v !== 'Image') continue
      measured.add(e)
      await image(d, e.stream!, false, res)
    }
  }

  /** A content-like stream (a form, a glyph, a pattern, an appearance), each definition once. */
  const forms = async (ref: Obj | undefined, res: Dict | undefined, depth: number) => {
    if (!(ref instanceof Ref)) return
    for (const e of definitions(ref)) {
      const d = e.value as Dict
      const subtype = objs.get(d.get('Subtype'))
      if (subtype instanceof Name && subtype.v === 'Image') continue
      if (played.has(e)) continue
      played.add(e)
      if (depth > CHECK_LIMITS.maxDepth) fail('depth')
      const own = objs.dict(d.get('Resources')) ?? res
      await play(await objs.decoded({ dict: d, data: e.stream! }, budget), own, depth + 1)
    }
  }

  const play = async (data: Uint8Array, res: Dict | undefined, depth: number) => {
    const lex = new Lexer(data, budget)
    let operands: Obj[] = []
    for (;;) {
      const t = lex.read()
      if (t === undefined) return
      if (!(t instanceof Op)) {
        if (operands.length < 16) operands.push(t)
        continue
      }
      if (++ops > LAYOUT_LIMITS.maxOps) fail('ops')
      const last = operands[operands.length - 1]
      const named = (kind: string) =>
        last instanceof Name ? objs.dict(res?.get(kind))?.get(last.v) : undefined
      switch (t.v) {
        case 'Do': {
          const ref = named('XObject')
          await images(ref, res)
          await forms(ref, res, depth)
          break
        }
        case 'BI': {
          const inline = readInline(lex)
          if (!inline) return
          await image(inline.dict, inline.data, true, res)
          break
        }
        case 'Tf': {
          const font =
            operands[0] instanceof Name
              ? objs.dict(res?.get('Font'))?.get(operands[0].v)
              : undefined
          const fd = objs.dict(font)
          const subtype = objs.get(fd?.get('Subtype'))
          if (fd && subtype instanceof Name && subtype.v === 'Type3') {
            const own = objs.dict(fd.get('Resources')) ?? res
            const procs = objs.dict(fd.get('CharProcs'))
            for (const proc of procs?.values() ?? []) await forms(proc, own, depth)
          }
          break
        }
        case 'gs': {
          const gs = objs.dict(named('ExtGState'))
          const smask = objs.dict(gs?.get('SMask'))
          if (smask) await forms(smask.get('G'), res, depth)
          break
        }
        case 'scn':
        case 'SCN':
          await forms(named('Pattern'), res, depth)
          break
      }
      operands = []
    }
  }

  const resources = objs.dict(inh.resources)
  await play(await pageContent(objs, pageDict.get('Contents'), budget), resources, 0)
  // Annotation appearances: the converter reads their pictures too.
  const annots = objs.get(pageDict.get('Annots'))
  for (const annot of Array.isArray(annots) ? annots : []) {
    const ap = objs.dict(objs.dict(annot)?.get('AP'))
    for (const k of ['N', 'R', 'D']) {
      const v = ap?.get(k)
      const states = objs.dict(v)
      if (states && !objs.streamOf(v)) for (const s of states.values()) await forms(s, resources, 1)
      else await forms(v, resources, 1)
    }
  }
}
