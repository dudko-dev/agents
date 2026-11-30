// A scanned page as ONE picture, upright: where each of its pictures goes on it. Pure geometry
// over `scan.layout.ts`' reading of the page: /Rotate turns the page as a viewer shows it, the
// pictures' own transformations place them (a page written as strips becomes one page again; a
// picture stored sideways and drawn turned stands up), and the result is sized as the composer
// sends a picture (`fitSize`). Only turns by quarters and flips are followed - what scanners
// write -; anything else, or a page whose drawing could not be read, falls back to its largest
// picture filling the page, turned by /Rotate. So does a page that draws more than `maxDraws`
// pictures, or pictures whose drawn sizes add up past `maxDrawnPixels` (one picture drawn 1,200
// times is 1,200 draws): it is said (`largestOnly`), never composed at any cost.
import { IDENTITY, apply, multiply, type Matrix, type PageLayout, type Rgb } from './scan.layout.ts'
import { fitSize, pagePicture, type PagePicture } from './scan.ts'

/** One picture on the page: its unit square (PDF's image space) → the page's pixels. */
export interface Placement {
  id: string
  matrix: Matrix
  /** Its size on the page in its own orientation, in pixels: what it is scaled down to first. */
  width: number
  height: number
  /** The fill colour it was drawn with (what a stencil mask paints); absent: black. */
  fill?: Rgb
}

export interface PagePlan {
  width: number
  height: number
  placements: Placement[]
  /** The page drew more than is composed: only its largest picture is on it. */
  largestOnly?: true
}

/** How much one page may compose: draws, and their drawn pixels with the page's own. */
export interface PlaceBounds {
  maxDraws: number
  maxDrawnPixels: number
}

/** User space → the page as shown: y down, from the box's top left, turned by /Rotate. */
const displayMatrix = (box: PageLayout['box'], rotate: PageLayout['rotate']): Matrix => {
  const [x0, y0, x1, y1] = box
  const w = x1 - x0
  const h = y1 - y0
  const upright: Matrix = [1, 0, 0, -1, -x0, y1]
  // A clockwise quarter turn of a page w x h: (u, v) → (h - v, u).
  const turn: Record<PageLayout['rotate'], Matrix> = {
    0: IDENTITY,
    90: [0, 1, -1, 0, h, 0],
    180: [-1, 0, 0, -1, w, h],
    270: [0, -1, 1, 0, 0, w],
  }
  return multiply(upright, turn[rotate])
}

const near0 = (v: number, scale: number) => Math.abs(v) <= 1e-3 * scale

/** Pictures by id: the page's own (width and height as the PDF says). */
type Pictures = ReadonlyMap<string, { width: number; height: number }>

const plan = (
  layout: PageLayout,
  pictures: Pictures,
  maxDimension: number,
  maxPixels: number,
): PagePlan | undefined => {
  const display = displayMatrix(layout.box, layout.rotate)
  const [x0, y0, x1, y1] = layout.box
  const quarter = layout.rotate === 90 || layout.rotate === 270
  const pageW = quarter ? y1 - y0 : x1 - x0
  const pageH = quarter ? x1 - x0 : y1 - y0
  const drawn: { id: string; m: Matrix; fill?: Rgb }[] = []
  let scale = 0
  let [bx0, by0, bx1, by1] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const draw of layout.draws) {
    const pic = pictures.get(draw.id)
    if (!pic) continue
    const m = multiply(draw.matrix, display)
    // The picture's top-left, top-right and bottom-left corners on the page.
    const p00 = apply(m, 0, 1)
    const p10 = apply(m, 1, 1)
    const p01 = apply(m, 0, 0)
    const ex = Math.hypot(p10[0] - p00[0], p10[1] - p00[1])
    const ey = Math.hypot(p01[0] - p00[0], p01[1] - p00[1])
    if (!(ex > 0 && ey > 0) || !Number.isFinite(ex + ey)) return undefined
    const straight = near0(p10[1] - p00[1], ex) && near0(p01[0] - p00[0], ey)
    const turned = near0(p10[0] - p00[0], ex) && near0(p01[1] - p00[1], ey)
    if (!straight && !turned) return undefined
    scale = Math.max(scale, pic.width / ex, pic.height / ey)
    for (const [x, y] of [p00, p10, p01, apply(m, 1, 0)]) {
      bx0 = Math.min(bx0, x)
      by0 = Math.min(by0, y)
      bx1 = Math.max(bx1, x)
      by1 = Math.max(by1, y)
    }
    drawn.push({ id: draw.id, m, ...(draw.fill ? { fill: draw.fill } : {}) })
  }
  if (drawn.length === 0) return undefined
  // What the pictures cover, on the page.
  bx0 = Math.max(0, bx0)
  by0 = Math.max(0, by0)
  bx1 = Math.min(pageW, bx1)
  by1 = Math.min(pageH, by1)
  if (!(bx1 - bx0 > 0 && by1 - by0 > 0)) return undefined
  const size = fitSize(
    Math.max(1, Math.round((bx1 - bx0) * scale)),
    Math.max(1, Math.round((by1 - by0) * scale)),
    maxDimension,
    maxPixels,
  )
  const kx = size.width / (bx1 - bx0)
  const ky = size.height / (by1 - by0)
  const toPixels: Matrix = [kx, 0, 0, ky, -bx0 * kx, -by0 * ky]
  return {
    ...size,
    placements: drawn.map(({ id, m, fill }) => {
      const pic = pictures.get(id)!
      const matrix = multiply(m, toPixels)
      // Never larger than the picture is.
      const w = Math.hypot(matrix[0], matrix[1])
      const h = Math.hypot(matrix[2], matrix[3])
      return {
        id,
        matrix,
        width: Math.max(1, Math.min(pic.width, Math.round(w))),
        height: Math.max(1, Math.min(pic.height, Math.round(h))),
        ...(fill ? { fill } : {}),
      }
    }),
  }
}

/**
 * The page as one picture: its pictures placed by the layout, or - without one, or with a
 * drawing this cannot follow - its largest picture filling the page, turned by /Rotate.
 * Undefined: the page has no picture.
 */
export const placePage = <P extends PagePicture & { id: string }>(
  layout: PageLayout | undefined,
  pictures: readonly P[],
  page: number,
  maxDimension: number,
  maxPixels: number,
  bounds: PlaceBounds = { maxDraws: Infinity, maxDrawnPixels: Infinity },
): PagePlan | undefined => {
  const onPage = pictures.filter(
    (p) => p.format !== 'svg' && p.refs.some((r) => r.page === page && r.source !== 'vector'),
  )
  const byId = new Map(onPage.map((p) => [p.id, p]))
  let over = false
  if (layout && !layout.incomplete) {
    const draws = layout.draws.filter((d) => byId.has(d.id))
    // Counted before anything is placed: a page of 10,000 draws is not planned 10,000 times.
    over = draws.length > bounds.maxDraws
    const placed = over ? undefined : plan({ ...layout, draws }, byId, maxDimension, maxPixels)
    if (placed) {
      const drawnPixels = placed.placements.reduce((n, p) => n + p.width * p.height, 0)
      if (drawnPixels + placed.width * placed.height <= bounds.maxDrawnPixels) return placed
      over = true
    }
  }
  const largest = pagePicture(onPage, page)
  if (!largest) return undefined
  const only = new Map([[largest.id, largest]])
  const fallback = plan(
    {
      rotate: layout?.rotate ?? 0,
      box: [0, 0, largest.width, largest.height],
      draws: [{ id: largest.id, matrix: [largest.width, 0, 0, largest.height, 0, 0] }],
      incomplete: false,
    },
    only,
    maxDimension,
    maxPixels,
  )
  return fallback && over ? { ...fallback, largestOnly: true } : fallback
}

/** A placement's matrix for a source of `width` x `height` pixels, row 0 at the top. */
export const sourceMatrix = (m: Matrix, width: number, height: number): Matrix =>
  multiply([1 / width, 0, 0, -1 / height, 0, 1], m)
