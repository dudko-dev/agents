import { capRows, createRowCollector, type SqlRows } from './cap.ts'
import { splitStatements, sqlRefusal } from './guard.ts'
import { LoadError, parseRows, tableNameOf, type LoadFormat } from './load.ts'
import { SQL_LIMITS } from './limits.ts'

/** The part of `@sqlite.org/sqlite-wasm` the engine uses (the module's own types are far larger). */
export interface SqliteLike {
  oo1: { DB: new (filename: string, flags: string) => DbLike }
  capi: {
    sqlite3_complete: (sql: string) => number
    sqlite3_limit: (db: unknown, id: number, value: number) => number
    sqlite3_set_authorizer: (
      db: unknown,
      callback: (user: unknown, code: number, ...args: unknown[]) => number,
      user: number,
    ) => number
    SQLITE_LIMIT_LENGTH: number
    SQLITE_LIMIT_ATTACHED: number
  } & Record<string, unknown>
}
interface DbLike {
  pointer: unknown
  exec: (sql: string) => unknown
  prepare: (sql: string) => StmtLike
  selectValue: (sql: string) => unknown
  changes: () => number
  close: () => void
}
interface StmtLike {
  columnCount: number
  parameterCount: number
  getColumnNames: () => string[]
  bind: (values: unknown) => unknown
  step: () => boolean
  reset: () => unknown
  get: (target: unknown[]) => unknown[]
  finalize: () => void
}

/** Values a statement may be given for its `?` / `:name` parameters. */
export type SqlParams =
  (string | number | boolean | null)[] | Record<string, string | number | boolean | null>

/** What `run_sql` returns: the last SELECT's rows (bounded) and how many rows the writes changed. */
export type SqlResult =
  | ({ ok: true; statements: number; changes: number } & Partial<SqlRows>)
  | { ok: false; error: string; statement?: number }

/** What `sql_load_file` returns: the table made from a file, or why it was not. */
export type SqlLoadResult =
  | {
      ok: true
      table: string
      columns: { name: string; type: string }[]
      rows: number
      /** Rows of the file past the row limit, not loaded. */
      skippedRows?: number
    }
  | { ok: false; error: string }

export interface SqlTable {
  name: string
  type: 'table' | 'view'
  columns: { name: string; type: string; primaryKey: boolean; notNull: boolean }[]
  rows: number
}

/** `:name` parameters as SQLite binds them (the prefix is part of the name). */
const bindable = (params: SqlParams): unknown => {
  const fix = (v: unknown) => (typeof v === 'boolean' ? Number(v) : v)
  if (Array.isArray(params)) return params.map(fix)
  return Object.fromEntries(
    Object.entries(params).map(([k, v]) => [/^[:@$]/.test(k) ? k : `:${k}`, fix(v)]),
  )
}

/** SQLite's message without the result-code prefix; "not authorized" said as what it is. */
const sqlErrorText = (err: unknown): string => {
  const text = String((err as Error)?.message ?? err).replace(
    /^SQLITE_\w+: sqlite3 result code \d+: /,
    '',
  )
  if (/not authorized/i.test(text))
    return 'Not allowed here: this database refuses ATTACH/DETACH, temporary tables, load_extension and pragmas that change its settings or size.'
  if (/out of memory/i.test(text))
    return `Out of memory: the task's SQLite may use ${Math.round(SQL_LIMITS.maxHeapBytes / 1048576)} MB in all. Work on less data at once, or aggregate.`
  return text
}

const quoteName = (name: string) => `"${name.replace(/"/g, '""')}"`

/**
 * The options SQLite's module is started with: no console output, and its WebAssembly memory
 * given with a maximum (`maxHeapBytes`) - the bound on everything SQLite allocates (this build
 * exports no `sqlite3_hard_heap_limit64`). The worker and the tests start the module with these.
 */
export const sqliteModuleOptions = (limits: typeof SQL_LIMITS = SQL_LIMITS) => ({
  print: () => {},
  printErr: () => {},
  wasmMemory: new WebAssembly.Memory({
    initial: 256,
    maximum: Math.floor(limits.maxHeapBytes / 65536),
  }),
})

/**
 * Pragmas a statement may give an argument to (`PRAGMA x = v` or `PRAGMA x(v)`): the reads that
 * take a table or index name and the switches a query may need. Every other pragma with an
 * argument - `max_page_count`, `page_size`, `temp_store`, `cache_size`, `mmap_size`,
 * `writable_schema`, … - is refused, however it is quoted or prefixed.
 */
export const PRAGMAS_WITH_ARGUMENT = new Set([
  'table_info',
  'table_xinfo',
  'table_list',
  'index_list',
  'index_info',
  'index_xinfo',
  'foreign_key_list',
  'foreign_key_check',
  'integrity_check',
  'quick_check',
  'foreign_keys',
  'defer_foreign_keys',
  'recursive_triggers',
  'reverse_unordered_selects',
  'case_sensitive_like',
  'user_version',
  'application_id',
])

/**
 * The engine's own rule on what a statement may do (`sqlite3_set_authorizer`, checked as SQLite
 * compiles each statement - after the text checks, past any quoting): no pragma writes outside
 * `PRAGMAS_WITH_ARGUMENT`, no ATTACH / DETACH, no temporary tables, indexes, views or triggers
 * (the temp database is outside `max_page_count`), no `load_extension`.
 */
export const authorizerOf = (capi: SqliteLike['capi']) => {
  const c = capi as Record<string, number>
  const DENY = c.SQLITE_DENY
  const temp = new Set([
    c.SQLITE_CREATE_TEMP_TABLE,
    c.SQLITE_CREATE_TEMP_INDEX,
    c.SQLITE_CREATE_TEMP_VIEW,
    c.SQLITE_CREATE_TEMP_TRIGGER,
  ])
  // A NULL argument arrives as the pointer 0.
  const text = (v: unknown) => (typeof v === 'string' ? v : undefined)
  return (_user: unknown, code: number, a1: unknown, a2: unknown, a3: unknown): number => {
    if (code === c.SQLITE_PRAGMA) {
      const name = (text(a1) ?? '').toLowerCase()
      return text(a2) === undefined || PRAGMAS_WITH_ARGUMENT.has(name) ? c.SQLITE_OK : DENY
    }
    if (code === c.SQLITE_ATTACH || code === c.SQLITE_DETACH) return DENY
    if (temp.has(code)) return DENY
    // CREATE TABLE temp.x / CREATE TEMP ... AS: anything created in the temp database.
    if ((code === c.SQLITE_CREATE_TABLE || code === c.SQLITE_CREATE_INDEX) && text(a3) === 'temp')
      return DENY
    if (code === c.SQLITE_FUNCTION && (text(a2) ?? '').toLowerCase() === 'load_extension')
      return DENY
    return c.SQLITE_OK
  }
}

/**
 * A new in-memory database with its bounds: the size cap (`max_page_count`), temporary storage
 * in memory (so sorters and transient tables count against `maxHeapBytes`), one value's size
 * (`SQLITE_LIMIT_LENGTH`), no attached databases (`SQLITE_LIMIT_ATTACHED` 0), and the authorizer -
 * engine limits that hold even if a text check of `sqlRefusal` were ever wrong.
 */
export const openDatabase = (sqlite3: SqliteLike, limits: typeof SQL_LIMITS = SQL_LIMITS) => {
  const db = new sqlite3.oo1.DB(':memory:', 'c')
  const pageSize = Number(db.selectValue('PRAGMA page_size')) || 4096
  db.exec(`PRAGMA max_page_count = ${Math.floor(limits.maxDatabaseBytes / pageSize)}`)
  db.exec('PRAGMA temp_store = MEMORY')
  sqlite3.capi.sqlite3_limit(db.pointer, sqlite3.capi.SQLITE_LIMIT_LENGTH, limits.maxValueBytes)
  sqlite3.capi.sqlite3_limit(db.pointer, sqlite3.capi.SQLITE_LIMIT_ATTACHED, 0)
  const rc = sqlite3.capi.sqlite3_set_authorizer(db.pointer, authorizerOf(sqlite3.capi), 0)
  if (rc !== 0) throw new Error('SQLite refused the authorizer')
  return db
}

/**
 * One in-memory database and the two operations the tools have. Pure over the engine it is
 * given: the Web Worker hands it the real SQLite, the tests the same SQLite on Node.
 */
export const createSqlEngine = (sqlite3: SqliteLike, limits: typeof SQL_LIMITS = SQL_LIMITS) => {
  const db = openDatabase(sqlite3, limits)

  const run = (sql: string, params?: SqlParams): SqlResult => {
    const refused = sqlRefusal(sql)
    if (refused) return { ok: false, error: refused }
    const statements = splitStatements(sql, (s) => sqlite3.capi.sqlite3_complete(s) !== 0)
    if (statements.length === 0) return { ok: false, error: 'There is no SQL statement to run.' }
    let changes = 0
    let bound = params === undefined
    let last: SqlRows | undefined
    for (let n = 0; n < statements.length; n++) {
      let stmt: StmtLike | undefined
      try {
        stmt = db.prepare(statements[n])
        // Parameters go to the first statement that has any, as in SQLite's own exec().
        if (!bound && stmt.parameterCount > 0) {
          stmt.bind(bindable(params!))
          bound = true
        }
        if (stmt.columnCount > 0) {
          const columns = stmt.getColumnNames()
          // Bounded as each row arrives: cells cut, rows past the budget only counted.
          const rows = createRowCollector(limits)
          let count = 0
          while (count < limits.maxCountedRows && stmt.step()) {
            // A row past the budget is counted without being read: reading it would decode
            // every cell into a JavaScript string only to drop it.
            rows.add(rows.full ? [] : stmt.get([]))
            count++
          }
          last = capRows(columns, rows.rows, count, limits, rows.cut)
        } else {
          while (stmt.step()) {
            /* a write: run it to the end */
          }
          changes += db.changes()
        }
      } catch (err) {
        return {
          ok: false,
          error: sqlErrorText(err),
          ...(statements.length > 1 ? { statement: n + 1 } : {}),
        }
      } finally {
        stmt?.finalize()
      }
    }
    return { ok: true, statements: statements.length, changes, ...(last ?? {}) }
  }

  const tables = (): SqlTable[] => {
    const list: { name: string; type: 'table' | 'view' }[] = []
    const stmt = db.prepare(
      "SELECT name, type FROM sqlite_schema WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    try {
      while (stmt.step() && list.length < limits.maxTables) {
        const [name, type] = stmt.get([]) as [string, 'table' | 'view']
        list.push({ name, type })
      }
    } finally {
      stmt.finalize()
    }
    return list.map(({ name, type }) => {
      const columns: SqlTable['columns'] = []
      const info = db.prepare(`PRAGMA table_info(${quoteName(name)})`)
      try {
        while (info.step()) {
          const [, col, colType, notNull, , pk] = info.get([]) as [
            number,
            string,
            string,
            number,
            unknown,
            number,
          ]
          columns.push({
            name: col,
            type: colType || 'ANY',
            primaryKey: pk > 0,
            notNull: notNull === 1,
          })
        }
      } finally {
        info.finalize()
      }
      const rows = Number(db.selectValue(`SELECT count(*) FROM ${quoteName(name)}`))
      return { name, type, columns, rows }
    })
  }

  /**
   * A table from a file's text (CSV / TSV / JSON / JSON Lines). The file is data: its header
   * becomes checked column names, its cells are bound as parameters - none of it is ever SQL
   * text. All or nothing: a failure (the size cap, a name taken) leaves no half-made table.
   */
  const load = (input: {
    table: string
    format: LoadFormat
    text: string
    replace?: boolean
  }): SqlLoadResult => {
    let name: string
    let data: ReturnType<typeof parseRows>
    try {
      name = tableNameOf(input.table)
      data = parseRows(input.text, input.format, limits)
    } catch (err) {
      if (err instanceof LoadError) return { ok: false, error: err.message }
      throw err
    }
    const columns = data.columns.map((c) => `${quoteName(c.name)} ${c.type}`).join(', ')
    let stmt: StmtLike | undefined
    try {
      db.exec('BEGIN')
      if (input.replace) db.exec(`DROP TABLE IF EXISTS ${quoteName(name)}`)
      db.exec(`CREATE TABLE ${quoteName(name)} (${columns})`)
      stmt = db.prepare(
        `INSERT INTO ${quoteName(name)} VALUES (${data.columns.map(() => '?').join(', ')})`,
      )
      for (const row of data.rows) {
        stmt.bind(row)
        stmt.step()
        stmt.reset()
      }
      stmt.finalize()
      stmt = undefined
      db.exec('COMMIT')
    } catch (err) {
      stmt?.finalize()
      try {
        db.exec('ROLLBACK')
      } catch {
        /* no transaction left to roll back */
      }
      const text = sqlErrorText(err)
      return {
        ok: false,
        error: /already exists/i.test(text)
          ? `The table ${name} exists already: pass replace: true to load over it, or pick another name.`
          : /full/i.test(text)
            ? `The file does not fit: the task's database is capped at ${Math.round(limits.maxDatabaseBytes / 1048576)} MB. Nothing was loaded.`
            : text,
      }
    }
    return {
      ok: true,
      table: name,
      columns: data.columns,
      rows: data.rows.length,
      ...(data.skipped ? { skippedRows: data.skipped } : {}),
    }
  }

  return { run, tables, load, close: () => db.close() }
}

export type SqlEngine = ReturnType<typeof createSqlEngine>
