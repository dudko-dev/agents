import { SQL_LIMITS } from './limits.ts'

/** A cell as JSON the model can read: big integers as numbers when exact, else text; blobs described. */
export const cellOf = (value: unknown, maxChars: number = SQL_LIMITS.maxCellChars): unknown => {
  if (typeof value === 'bigint') {
    return value <= BigInt(Number.MAX_SAFE_INTEGER) && value >= BigInt(Number.MIN_SAFE_INTEGER)
      ? Number(value)
      : value.toString()
  }
  if (value instanceof Uint8Array) return `<blob, ${value.byteLength} bytes>`
  if (typeof value === 'string' && value.length > maxChars) {
    return `${value.slice(0, maxChars)}… [${value.length - maxChars} more characters]`
  }
  return value
}

/**
 * Rows as a statement produces them, bounded as each one arrives: every cell is cut to
 * `maxCellChars` at once, and once `maxRows` rows or `maxOutputChars` of JSON are kept, further
 * rows are only counted - so a SELECT of huge cells never holds more than about one answer.
 */
export const createRowCollector = (
  limits: { maxRows: number; maxCellChars: number; maxOutputChars: number } = SQL_LIMITS,
) => {
  const rows: unknown[][] = []
  let bytes = 0
  let cut = false
  return {
    rows,
    get cut() {
      return cut
    },
    /** True once no more rows are kept: a row past it is only counted, never read. */
    get full() {
      return rows.length >= limits.maxRows || bytes > limits.maxOutputChars
    },
    add(row: unknown[]) {
      if (this.full) {
        cut = true
        return
      }
      const kept = row.map((cell) => {
        const out = cellOf(cell, limits.maxCellChars)
        if (out !== cell && typeof cell === 'string') cut = true
        return out
      })
      bytes += JSON.stringify(kept).length + 1
      rows.push(kept)
    },
  }
}

export interface SqlRows {
  columns: string[]
  rows: unknown[][]
  /** Rows the statement produced (counted up to `maxCountedRows`). */
  rowCount: number
  /** Whether rows or cells were left out to keep the answer small. */
  truncated: boolean
  /** What to do about it, when truncated. */
  note?: string
}

/**
 * The rows of a SELECT, bounded for the model: at most `maxRows`, each cell at most `maxCellChars`,
 * the whole at most `maxOutputChars` of JSON (rows are dropped from the end until it fits).
 * `truncated` and `note` say so, and suggest aggregating instead.
 */
export const capRows = (
  columns: string[],
  rows: unknown[][],
  rowCount: number,
  limits: { maxRows: number; maxCellChars: number; maxOutputChars: number } = SQL_LIMITS,
  alreadyCut = false,
): SqlRows => {
  let cut = alreadyCut || rows.length > limits.maxRows || rowCount > rows.length
  let kept = rows.slice(0, limits.maxRows).map((row) =>
    row.map((cell) => {
      const out = cellOf(cell, limits.maxCellChars)
      if (out !== cell && typeof cell === 'string') cut = true
      return out
    }),
  )
  const size = () => JSON.stringify({ columns, rows: kept }).length
  if (size() > limits.maxOutputChars) {
    cut = true
    // Halve, then step back up row by row: the largest prefix that fits.
    let lo = 0
    let hi = kept.length
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2)
      const fits =
        JSON.stringify({ columns, rows: kept.slice(0, mid) }).length <= limits.maxOutputChars
      if (fits) lo = mid
      else hi = mid - 1
    }
    kept = kept.slice(0, lo)
  }
  return {
    columns,
    rows: kept,
    rowCount,
    truncated: cut,
    ...(cut
      ? {
          note: `Showing ${kept.length} of ${rowCount} rows. Aggregate in SQL (COUNT, SUM, GROUP BY, LIMIT) rather than reading many rows.`,
        }
      : {}),
  }
}
