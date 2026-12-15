// The bounds of `run_sql` / `sql_tables` / `sql_load_file`: the browser app's `SQL_LIMITS`
// (apps/app/src/tools/sql/limits.ts), value for value. Pure data.

/// The bounds of the SQL tools. [SqlLimits.defaults] is the app's; a test passes smaller ones.
class SqlLimits {
  const SqlLimits({
    this.timeoutMs = 10000,
    this.startTimeoutMs = 30000,
    this.maxDatabaseBytes = 64 * 1024 * 1024,
    this.maxHeapBytes = 256 * 1024 * 1024,
    this.maxValueBytes = 16 * 1024 * 1024,
    this.maxSqlChars = 200000,
    this.maxRows = 200,
    this.maxCellChars = 2048,
    this.maxOutputChars = 32000,
    this.maxCountedRows = 1000000,
    this.maxTables = 50,
    this.maxLoadChars = 8000000,
    this.maxLoadRows = 200000,
    this.maxLoadColumns = 200,
  });

  static const defaults = SqlLimits();

  /// One call (all its statements); past it the engine is stopped and the task's database is
  /// lost.
  final int timeoutMs;

  /// Starting the engine. Not counted in [timeoutMs].
  final int startTimeoutMs;

  /// The database's size, through `PRAGMA max_page_count`.
  final int maxDatabaseBytes;

  /// All the memory SQLite may use - the database, temporary tables, sorters, results. On the VM
  /// `sqlite3_hard_heap_limit64`, which is the process's: every database of this library shares
  /// it. Past it a statement fails with "out of memory" and the database stays usable.
  final int maxHeapBytes;

  /// One string or blob (`SQLITE_LIMIT_LENGTH`): `zeroblob(1e9)` is refused, not allocated.
  final int maxValueBytes;

  /// The SQL of one call.
  final int maxSqlChars;

  /// Rows of the last SELECT returned to the model.
  final int maxRows;

  /// Characters of one cell returned to the model.
  final int maxCellChars;

  /// The whole result as JSON, about 32 KB.
  final int maxOutputChars;

  /// Rows counted for `rowCount` before counting stops.
  final int maxCountedRows;

  /// Tables `sql_tables` describes.
  final int maxTables;

  /// `sql_load_file`: the text of one file.
  final int maxLoadChars;

  /// `sql_load_file`: rows loaded from one file (the rest is counted, not loaded).
  final int maxLoadRows;

  /// `sql_load_file`: columns of one file (a wider one is refused).
  final int maxLoadColumns;

  Map<String, int> toJson() => {
    'timeoutMs': timeoutMs,
    'startTimeoutMs': startTimeoutMs,
    'maxDatabaseBytes': maxDatabaseBytes,
    'maxHeapBytes': maxHeapBytes,
    'maxValueBytes': maxValueBytes,
    'maxSqlChars': maxSqlChars,
    'maxRows': maxRows,
    'maxCellChars': maxCellChars,
    'maxOutputChars': maxOutputChars,
    'maxCountedRows': maxCountedRows,
    'maxTables': maxTables,
    'maxLoadChars': maxLoadChars,
    'maxLoadRows': maxLoadRows,
    'maxLoadColumns': maxLoadColumns,
  };

  static SqlLimits fromJson(Map<Object?, Object?> j) {
    int v(String k, int d) => j[k] is int ? j[k]! as int : d;
    const d = defaults;
    return SqlLimits(
      timeoutMs: v('timeoutMs', d.timeoutMs),
      startTimeoutMs: v('startTimeoutMs', d.startTimeoutMs),
      maxDatabaseBytes: v('maxDatabaseBytes', d.maxDatabaseBytes),
      maxHeapBytes: v('maxHeapBytes', d.maxHeapBytes),
      maxValueBytes: v('maxValueBytes', d.maxValueBytes),
      maxSqlChars: v('maxSqlChars', d.maxSqlChars),
      maxRows: v('maxRows', d.maxRows),
      maxCellChars: v('maxCellChars', d.maxCellChars),
      maxOutputChars: v('maxOutputChars', d.maxOutputChars),
      maxCountedRows: v('maxCountedRows', d.maxCountedRows),
      maxTables: v('maxTables', d.maxTables),
      maxLoadChars: v('maxLoadChars', d.maxLoadChars),
      maxLoadRows: v('maxLoadRows', d.maxLoadRows),
      maxLoadColumns: v('maxLoadColumns', d.maxLoadColumns),
    );
  }
}
