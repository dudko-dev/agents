// Line endings. The model reads a file's lines without them (`read_file`), so a change is made in
// LF and the file's own endings are put back before anyone is shown it. Pure: no imports.

export type Eol = '\n' | '\r\n'

export const toLf = (text: string): string => text.replace(/\r\n/g, '\n')

/** Lines that the diff of one rewrite may differ by before a mixed file's endings are not paired. */
const ALIGN_EDITS = 2000

const linesOf = (text: string): { line: string; end: '' | Eol }[] => {
  const parts = text.split('\n')
  return parts.map((part, i) => {
    if (i === parts.length - 1) return { line: part, end: '' }
    return part.endsWith('\r')
      ? { line: part.slice(0, -1), end: '\r\n' }
      : { line: part, end: '\n' }
  })
}

const endingsOf = (text: string): { crlf: number; lf: number; first?: Eol } => {
  const ends = linesOf(text).map((l) => l.end)
  const first = ends[0] || undefined
  return {
    crlf: ends.filter((e) => e === '\r\n').length,
    lf: ends.filter((e) => e === '\n').length,
    ...(first ? { first } : {}),
  }
}

/** Some lines end in CRLF and some in LF. */
export const hasMixedEndings = (text: string): boolean => {
  const { crlf, lf } = endingsOf(text)
  return crlf > 0 && lf > 0
}

/**
 * For each line of `b`, the line of `a` it is unchanged from, else -1: a longest common
 * subsequence (Myers' algorithm, bounded).
 */
const alignLines = (a: string[], b: string[]): number[] => {
  const match = new Array<number>(b.length).fill(-1)
  let s = 0
  while (s < a.length && s < b.length && a[s] === b[s]) {
    match[s] = s
    s += 1
  }
  let ea = a.length
  let eb = b.length
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) {
    ea -= 1
    eb -= 1
    match[eb] = ea
  }
  const n = ea - s
  const m = eb - s
  if (n === 0 || m === 0) return match
  const max = Math.min(n + m, ALIGN_EDITS)
  const off = max + 1
  const v = new Int32Array(2 * max + 3)
  // Per step d, the furthest x of the diagonals -d-1..d+1 before it.
  const trace: Int32Array[] = []
  for (let d = 0; d <= max; d += 1) {
    trace.push(v.slice(off - d - 1, off + d + 2))
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && v[off + k - 1]! < v[off + k + 1]!)
          ? v[off + k + 1]!
          : v[off + k - 1]! + 1
      let y = x - k
      while (x < n && y < m && a[s + x] === b[s + y]) {
        x += 1
        y += 1
      }
      v[off + k] = x
      if (x < n || y < m) continue
      // Walked back: every diagonal step is a line both have.
      x = n
      y = m
      for (let e = d; e >= 0; e -= 1) {
        const before = trace[e]!
        const at = (i: number) => before[i + e + 1]!
        const c = x - y
        const from = c === -e || (c !== e && at(c - 1) < at(c + 1)) ? c + 1 : c - 1
        const px = at(from)
        const py = px - from
        while (x > px && y > py) {
          x -= 1
          y -= 1
          match[s + y] = s + x
        }
        x = px
        y = py
      }
      return match
    }
  }
  return match
}

/**
 * `next` (in LF) with the line endings of `original`: its one ending (`fallback` for a file of a
 * single line); in a file of mixed endings each line left as it was keeps its own, and the others
 * take the one most lines have (a tie: the first line's).
 */
export const withEndings = (original: string, next: string, fallback: Eol): string => {
  const { crlf, lf, first } = endingsOf(original)
  const usual: Eol = crlf > lf ? '\r\n' : lf > crlf ? '\n' : (first ?? fallback)
  if (!crlf || !lf) return usual === '\n' ? next : next.replace(/\n/g, '\r\n')
  const old = linesOf(original)
  const lines = next.split('\n')
  const match = alignLines(
    old.map((l) => l.line),
    lines,
  )
  return lines
    .map((line, i) => (i === lines.length - 1 ? line : `${line}${old[match[i]!]?.end || usual}`))
    .join('')
}
