/** The bounds of `run_sql` / `sql_tables`. Pure data: the worker, the tools and the tests read it. */
export const SQL_LIMITS = {
  /** One call (all its statements); past it the worker is stopped and the task's database is lost. */
  timeoutMs: 10_000,
  /** Starting the engine (its WebAssembly is fetched the first time). Not counted in `timeoutMs`. */
  startTimeoutMs: 30_000,
  /** The database's size, through `PRAGMA max_page_count`. */
  maxDatabaseBytes: 64 * 1024 * 1024,
  /**
   * All the memory SQLite may use - the database, temporary tables, sorters, results - as the
   * maximum of the WebAssembly memory the engine is given (this build has no heap-limit API).
   * Past it a statement fails with "out of memory" and the database stays usable.
   */
  maxHeapBytes: 256 * 1024 * 1024,
  /** One string or blob (`SQLITE_LIMIT_LENGTH`): `zeroblob(1e9)` is refused, not allocated. */
  maxValueBytes: 16 * 1024 * 1024,
  /** The SQL of one call. */
  maxSqlChars: 200_000,
  /** Rows of the last SELECT returned to the model. */
  maxRows: 200,
  /** Characters of one cell returned to the model. */
  maxCellChars: 2_048,
  /** The whole result as JSON, about 32 KB. */
  maxOutputChars: 32_000,
  /** Rows counted for `rowCount` before counting stops. */
  maxCountedRows: 1_000_000,
  /** Tables `sql_tables` describes. */
  maxTables: 50,
  /** `sql_load_file`: the text of one file. */
  maxLoadChars: 8_000_000,
  /** `sql_load_file`: rows loaded from one file (the rest is counted, not loaded). */
  maxLoadRows: 200_000,
  /** `sql_load_file`: columns of one file (a wider one is refused). */
  maxLoadColumns: 200,
} as const

export type SqlLimits = typeof SQL_LIMITS
