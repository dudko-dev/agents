// The ranking of the code index: the cosine of the query's vector and each chunk's (both
// normalized: a dot product), a small boost when the query names a chunk's symbol or a part of
// its path (a model asking "where is `createDenyList`" should get that function first), then the
// best k with overlapping chunks of a file merged into the better one and at most a few per file.
// Pure - `tests/code-index.test.ts`.
import type { IndexedFile } from './store.ts'

export interface Hit {
  path: string
  startLine: number
  endLine: number
  symbol?: string
  kind?: string
  score: number
}

export const RANK_LIMITS = {
  kDefault: 10,
  kMax: 30,
  perFile: 3,
  symbolBoost: 0.06,
  pathBoost: 0.02,
} as const

export const normalize = (v: ArrayLike<number>): Float32Array => {
  let sum = 0
  for (let i = 0; i < v.length; i += 1) sum += v[i]! * v[i]!
  const n = Math.sqrt(sum) || 1
  const out = new Float32Array(v.length)
  for (let i = 0; i < v.length; i += 1) out[i] = v[i]! / n
  return out
}

export const dot = (a: Float32Array, b: Float32Array): number => {
  const n = Math.min(a.length, b.length)
  let s = 0
  for (let i = 0; i < n; i += 1) s += a[i]! * b[i]!
  return s
}

/** The words of a query (identifiers split at camelCase, `_`, `-`), lowercased, 3+ letters. */
export const queryWords = (query: string): string[] => [
  ...new Set(
    query
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3),
  ),
]

const wordsOf = (s: string): Set<string> => new Set(queryWords(s))

export const rankChunks = (
  files: ReadonlyMap<string, IndexedFile>,
  query: Float32Array,
  queryText: string,
  k: number,
): Hit[] => {
  const words = queryWords(queryText)
  const scored: Hit[] = []
  for (const [p, f] of files) {
    const pathWords = wordsOf(p)
    const pathBoost = words.some((w) => pathWords.has(w)) ? RANK_LIMITS.pathBoost : 0
    for (const c of f.chunks) {
      let score = dot(query, c.vector) + pathBoost
      if (c.symbol && words.length) {
        const sym = wordsOf(c.symbol)
        const named = words.filter((w) => sym.has(w)).length
        if (named) score += RANK_LIMITS.symbolBoost * Math.min(1, named / Math.min(words.length, 2))
      }
      scored.push({
        path: p,
        startLine: c.startLine,
        endLine: c.endLine,
        ...(c.symbol ? { symbol: c.symbol } : {}),
        ...(c.kind ? { kind: c.kind } : {}),
        score,
      })
    }
  }
  scored.sort(
    (a, b) => b.score - a.score || a.path.localeCompare(b.path) || a.startLine - b.startLine,
  )
  const out: Hit[] = []
  const perFile = new Map<string, number>()
  for (const h of scored) {
    if (out.length >= k) break
    const n = perFile.get(h.path) ?? 0
    if (n >= RANK_LIMITS.perFile) continue
    // An overlapping chunk of a file already in the results says little more.
    if (
      out.some((o) => o.path === h.path && o.startLine <= h.endLine && h.startLine <= o.endLine)
    ) {
      continue
    }
    perFile.set(h.path, n + 1)
    out.push(h)
  }
  return out
}
