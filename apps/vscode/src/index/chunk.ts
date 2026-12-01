// A file of the workspace → the chunks the code index embeds. By SYMBOL first (the language
// server's outline: a function, a class, a method each a chunk; a symbol too long for one is split
// into its children, or into windows of lines), then the lines no symbol covers (imports, top-level
// statements) as windows of lines; without an outline, windows of lines only. Pure: no `vscode`, no
// file system - tested in `tests/index-chunk.test.ts`.

/** One symbol of a file's outline (1-based, inclusive lines). */
export interface OutlineSymbol {
  name: string
  kind: string
  startLine: number
  endLine: number
  children?: OutlineSymbol[]
}

export interface Chunk {
  /** 1-based, inclusive. */
  startLine: number
  endLine: number
  /** The symbol it is (`Class.method`), when it is one. */
  symbol?: string
  kind?: string
  text: string
}

export const CHUNK_LIMITS = {
  /** The longest symbol kept as one chunk (lines). */
  maxLines: 80,
  /** A window of lines (a long symbol without children, the lines no symbol covers). */
  windowLines: 50,
  /** Lines two windows share. */
  overlap: 10,
  /** Characters of a chunk's text. */
  maxChars: 4000,
  /** A window with fewer non-blank characters is left out (blank lines, a lone brace). */
  minChars: 24,
  /** Chunks of one file. */
  maxChunks: 400,
} as const

export type ChunkLimits = { [K in keyof typeof CHUNK_LIMITS]: number }

/** Lines `from`..`to` (1-based, inclusive) of a file as text, capped. */
const textOf = (lines: readonly string[], from: number, to: number, max: number): string =>
  lines
    .slice(from - 1, to)
    .join('\n')
    .slice(0, max)

const meaningful = (text: string): number => text.replace(/\s+/g, '').length

/** Windows of `windowLines` lines over `from`..`to`, overlapping by `overlap`. */
const windows = (from: number, to: number, limits: ChunkLimits): [number, number][] => {
  const out: [number, number][] = []
  const size = Math.max(1, limits.windowLines)
  const step = Math.max(1, size - Math.min(limits.overlap, size - 1))
  for (let start = from; start <= to; start += step) {
    const end = Math.min(to, start + size - 1)
    out.push([start, end])
    if (end >= to) break
  }
  return out
}

/**
 * The chunks of a file. `symbols`: the outline, nested (`undefined` or empty: windows of lines).
 * Symbols outside the file, inverted or inside one already taken are skipped.
 */
export const chunkFile = (
  text: string,
  symbols?: readonly OutlineSymbol[],
  limits: ChunkLimits = CHUNK_LIMITS,
): Chunk[] => {
  const lines = text.split(/\r?\n/)
  if (lines.length > 1 && lines.at(-1) === '') lines.pop()
  const total = lines.length
  const covered = new Uint8Array(total + 2)
  const out: Chunk[] = []

  const push = (from: number, to: number, symbol?: string, kind?: string): void => {
    const t = textOf(lines, from, to, limits.maxChars)
    for (let i = from; i <= to; i += 1) covered[i] = 1
    if (meaningful(t) < (symbol ? 1 : limits.minChars)) return
    out.push({
      startLine: from,
      endLine: to,
      ...(symbol ? { symbol } : {}),
      ...(kind ? { kind } : {}),
      text: t,
    })
  }

  const clampOf = (s: OutlineSymbol): [number, number] | undefined => {
    const from = Math.max(1, Math.floor(s.startLine))
    const to = Math.min(total, Math.floor(s.endLine))
    if (!Number.isFinite(from) || !Number.isFinite(to) || to < from || from > total)
      return undefined
    return [from, to]
  }

  const visit = (s: OutlineSymbol, container: string | undefined): void => {
    const range = clampOf(s)
    if (!range) return
    const [from, to] = range
    // Taken already (a provider may name a place twice, or nest overlapping symbols).
    if (covered[from] && covered[to]) return
    const name = (container ? `${container}.${s.name}` : s.name).slice(0, 200)
    if (to - from + 1 <= limits.maxLines) {
      push(from, to, name, s.kind)
      return
    }
    const kids = (s.children ?? [])
      .map((c) => ({ c, r: clampOf(c) }))
      .filter((x): x is { c: OutlineSymbol; r: [number, number] } => !!x.r)
      .filter(({ r }) => r[0] >= from && r[1] <= to)
      .sort((a, b) => a.r[0] - b.r[0])
    if (kids.length === 0) {
      for (const [a, b] of windows(from, to, limits)) push(a, b, name, s.kind)
      return
    }
    // The symbol's head (its signature, the fields before the first member): one chunk.
    const headEnd = Math.min(kids[0]!.r[0] - 1, from + limits.maxLines - 1)
    if (headEnd >= from) push(from, headEnd, name, s.kind)
    for (const { c } of kids) visit(c, name)
    // What is left inside it (between members, the closing lines): windows, with its name.
    for (const [a, b] of gaps(from, to)) {
      for (const [x, y] of windows(a, b, limits)) push(x, y, name, s.kind)
    }
  }

  /** The runs of lines not covered yet, within `from`..`to`. */
  const gaps = (from: number, to: number): [number, number][] => {
    const runs: [number, number][] = []
    let start = 0
    for (let i = from; i <= to + 1; i += 1) {
      const free = i <= to && !covered[i]
      if (free && !start) start = i
      if (!free && start) {
        runs.push([start, i - 1])
        start = 0
      }
    }
    return runs
  }

  const top = [...(symbols ?? [])].sort((a, b) => a.startLine - b.startLine)
  for (const s of top) visit(s, undefined)
  for (const [a, b] of gaps(1, total)) {
    for (const [x, y] of windows(a, b, limits)) push(x, y)
  }
  return out
    .sort((a, b) => a.startLine - b.startLine || a.endLine - b.endLine)
    .slice(0, limits.maxChunks)
}

/** What is embedded for a chunk: its file and symbol first (they carry much of its meaning). */
export const embeddingText = (path: string, chunk: Chunk): string =>
  [
    `File: ${path}`,
    ...(chunk.symbol ? [`Symbol: ${chunk.kind ? `${chunk.kind} ` : ''}${chunk.symbol}`] : []),
    chunk.text,
  ].join('\n')
