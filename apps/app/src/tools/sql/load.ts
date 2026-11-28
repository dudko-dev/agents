import { SQL_LIMITS } from './limits.ts'

/** A file's rows, ready to become a table: checked names, one type per column, bounded. */
export interface LoadedRows {
  columns: { name: string; type: 'INTEGER' | 'REAL' | 'TEXT' }[]
  rows: (string | number | null)[][]
  /** Rows the file has beyond `maxLoadRows` (not loaded). */
  skipped: number
}

export type LoadFormat = 'csv' | 'tsv' | 'json' | 'jsonl'

export class LoadError extends Error {
  override readonly name = 'LoadError'
}

/** The format a workspace path names by its extension. */
export const formatOfPath = (path: string): LoadFormat | undefined => {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase()
  return ext === 'csv'
    ? 'csv'
    : ext === 'tsv' || ext === 'tab'
      ? 'tsv'
      : ext === 'json'
        ? 'json'
        : ext === 'jsonl' || ext === 'ndjson'
          ? 'jsonl'
          : undefined
}

/**
 * A table name the model gave: a plain identifier, and not one of SQLite's own (`sqlite_…`).
 * Refused otherwise - the name is quoted where it is used, this keeps it readable in later SQL.
 */
export const tableNameOf = (input: unknown): string => {
  if (typeof input !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(input))
    throw new LoadError(
      'The table name must be a plain identifier: letters, digits and _, starting with a letter.',
    )
  if (/^sqlite_/i.test(input))
    throw new LoadError('Table names starting with sqlite_ are reserved.')
  return input
}

/**
 * Column names from a file's header: the file is data, so a header never reaches SQL as it is.
 * Each becomes an identifier of letters, digits and `_` (anything else is `_`), never empty, never
 * starting with a digit, bounded, and unique within the table.
 */
export const columnNamesOf = (headers: readonly unknown[]): string[] => {
  const used = new Set<string>()
  return headers.map((header, i) => {
    let name = String(header ?? '')
      .normalize('NFC')
      .trim()
      .replace(/[^\p{L}\p{N}_]+/gu, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 60)
    if (!name) name = `column_${i + 1}`
    if (/^\p{N}/u.test(name)) name = `c_${name}`
    let unique = name
    for (let n = 2; used.has(unique.toLowerCase()); n++) unique = `${name}_${n}`
    used.add(unique.toLowerCase())
    return unique
  })
}

/** The delimiter of a CSV, from its header row: what separates the fields OUTSIDE quotes. */
const sniffDelimiter = (text: string): string => {
  const count: Record<string, number> = { ',': 0, ';': 0, '\t': 0 }
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '"') quoted = !quoted
    else if (!quoted && (ch === '\n' || ch === '\r')) break
    else if (!quoted && ch in count) count[ch]++
  }
  return count['\t'] > count[','] && count['\t'] >= count[';']
    ? '\t'
    : count[';'] > count[',']
      ? ';'
      : ','
}

/** RFC 4180 rows: quoted fields, doubled quotes, line breaks inside quotes; stops at `maxRows`. */
export const parseDelimited = (
  text: string,
  delimiter: string,
  maxRows: number,
): { rows: string[][]; more: number } => {
  const rows: string[][] = []
  let more = 0
  let row: string[] = []
  let field = ''
  let quoted = false
  let touched = false
  const endRow = () => {
    row.push(field)
    field = ''
    if (touched || row.length > 1) {
      if (rows.length < maxRows) rows.push(row)
      else more++
    }
    row = []
    touched = false
  }
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"'
          i++
        } else quoted = false
      } else field += ch
      continue
    }
    if (ch === '"' && field === '') {
      quoted = true
      touched = true
    } else if (ch === delimiter) {
      row.push(field)
      field = ''
      touched = true
    } else if (ch === '\n') endRow()
    else if (ch === '\r') {
      if (src[i + 1] !== '\n') endRow()
    } else {
      field += ch
      touched = true
    }
  }
  if (touched || field || row.length) endRow()
  return { rows, more }
}

// A number as a person writes one in data: no leading zeros (a postcode stays text), bounded.
const INTEGER = /^-?(0|[1-9]\d{0,14})$/
const REAL = /^-?(0|[1-9]\d{0,14})?\.\d{1,15}([eE][-+]?\d{1,3})?$|^-?[1-9]\d{0,14}[eE][-+]?\d{1,3}$/

const typed = (
  names: string[],
  cells: (string | number | boolean | null | undefined)[][],
  skipped: number,
): LoadedRows => {
  const types = names.map((_, c) => {
    let type: 'INTEGER' | 'REAL' | 'TEXT' | undefined
    for (const row of cells) {
      const v = row[c]
      if (v === null || v === undefined || v === '') continue
      const kind =
        typeof v === 'number'
          ? Number.isInteger(v)
            ? 'INTEGER'
            : 'REAL'
          : typeof v === 'boolean'
            ? 'INTEGER'
            : INTEGER.test(v)
              ? 'INTEGER'
              : REAL.test(v)
                ? 'REAL'
                : 'TEXT'
      if (kind === 'TEXT') return 'TEXT' as const
      type = type === 'REAL' || kind === 'REAL' ? 'REAL' : 'INTEGER'
    }
    return type ?? ('TEXT' as const)
  })
  const rows = cells.map((row) =>
    names.map((_, c) => {
      const v = row[c]
      if (v === null || v === undefined || v === '') return null
      if (typeof v === 'boolean') return v ? 1 : 0
      if (types[c] === 'TEXT') return String(v)
      return typeof v === 'number' ? v : Number(v)
    }),
  )
  return { columns: names.map((name, c) => ({ name, type: types[c] })), rows, skipped }
}

const cellOfJson = (v: unknown): string | number | boolean | null =>
  v === null || v === undefined
    ? null
    : typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
      ? v
      : JSON.stringify(v)

/**
 * The rows of a CSV / TSV / JSON / JSON Lines text, bounded: at most `maxLoadRows` rows and
 * `maxLoadColumns` columns (a wider file is refused). JSON is an array of objects (or an object
 * with one array of objects in it); nested values are kept as JSON text.
 */
export const parseRows = (
  text: string,
  format: LoadFormat,
  limits: { maxLoadRows: number; maxLoadColumns: number; maxLoadChars: number } = SQL_LIMITS,
): LoadedRows => {
  if (text.length > limits.maxLoadChars)
    throw new LoadError(
      `The file is ${text.length} characters; at most ${limits.maxLoadChars} can be loaded. Cut it down with run_js first.`,
    )
  if (format === 'csv' || format === 'tsv') {
    const delimiter = format === 'tsv' ? '\t' : sniffDelimiter(text)
    const { rows, more } = parseDelimited(text, delimiter, limits.maxLoadRows + 1)
    if (rows.length === 0) throw new LoadError('The file has no rows.')
    const [header, ...body] = rows
    if (header.length > limits.maxLoadColumns)
      throw new LoadError(
        `The file has ${header.length} columns; the limit is ${limits.maxLoadColumns}.`,
      )
    return typed(columnNamesOf(header), body, more)
  }
  let items: unknown[]
  if (format === 'jsonl') {
    items = []
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue
      try {
        items.push(JSON.parse(line))
      } catch {
        throw new LoadError(`Line ${items.length + 1} is not JSON.`)
      }
    }
  } else {
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      throw new LoadError('The file is not valid JSON.')
    }
    if (!Array.isArray(parsed) && parsed && typeof parsed === 'object') {
      const arrays = Object.values(parsed).filter(Array.isArray)
      if (arrays.length === 1) parsed = arrays[0]
    }
    if (!Array.isArray(parsed))
      throw new LoadError('The JSON must be an array of objects (one object per row).')
    items = parsed
  }
  const objects = items.filter(
    (v): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v),
  )
  if (objects.length === 0) throw new LoadError('The file has no rows (objects).')
  const kept = objects.slice(0, limits.maxLoadRows)
  const keys: string[] = []
  const seen = new Set<string>()
  for (const o of kept)
    for (const k of Object.keys(o))
      if (!seen.has(k)) {
        seen.add(k)
        keys.push(k)
        if (keys.length > limits.maxLoadColumns)
          throw new LoadError(`The rows have more than ${limits.maxLoadColumns} different keys.`)
      }
  return typed(
    columnNamesOf(keys),
    kept.map((o) => keys.map((k) => cellOfJson(o[k]))),
    objects.length - kept.length,
  )
}
