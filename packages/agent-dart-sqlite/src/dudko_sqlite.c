// The native side of dudko_agent_sqlite: SQLite (third_party/sqlite, the official amalgamation,
// unmodified) compiled INTO this translation unit, and the few functions Dart calls. Every SQLite
// symbol stays inside the library (hidden visibility, nothing exported but `dsq_*`), so another
// SQLite in the process - a system libsqlite3 a plugin links - is never mixed with this one.
//
// The rule that keeps an isolate's kill safe (the package's CLAUDE.md): native code never calls
// into Dart. The two callbacks SQLite makes - the authorizer and the progress handler - are C
// functions here. A query of a killed isolate runs until its deadline, returns, and the isolate
// dies; the finalizer closes its database.
//
// The guards (each has a `guard:` test in test/guards_test.dart):
// - the authorizer (`authorize`): the browser app's `authorizerOf`, word for word - no pragma
//   writes but the listed ones, no ATTACH / DETACH, nothing created in the temp database, no
//   load_extension;
// - the limits: `max_page_count` (the database's size), `SQLITE_LIMIT_LENGTH` (one value),
//   `SQLITE_LIMIT_ATTACHED` 0, `sqlite3_hard_heap_limit64` (all the memory SQLite may use);
// - the deadline: a progress handler that interrupts the statement once the call's time is up;
// - what is compiled: no extension loading, temporary storage in memory only, no memory-mapped
//   I/O, no URI file names.

// ---- What SQLite is compiled with ----------------------------------------------------------
// The browser app's build (@sqlite.org/sqlite-wasm 3.55.0) where it matters to a query: the same
// SQL dialect (double-quoted strings are names only, the math, FTS5, R*Tree, percentile and
// offset functions, 8 KiB pages), and stricter where it matters to the guards.
#define SQLITE_DQS 0
#define SQLITE_DEFAULT_PAGE_SIZE 8192
#define SQLITE_ENABLE_MATH_FUNCTIONS 1
#define SQLITE_ENABLE_FTS5 1
#define SQLITE_ENABLE_RTREE 1
#define SQLITE_ENABLE_PERCENTILE 1
#define SQLITE_ENABLE_OFFSET_SQL_FUNC 1
#define SQLITE_OMIT_DEPRECATED 1
#define SQLITE_OMIT_SHARED_CACHE 1
#define SQLITE_OMIT_UTF16 1
// No extension can be loaded: the function and the C API are not compiled at all.
#define SQLITE_OMIT_LOAD_EXTENSION 1
// Temporary tables, indexes and sorters in memory, always (a pragma cannot change it), so they
// count against the heap limit and never touch a file.
#define SQLITE_TEMP_STORE 3
// No memory-mapped files; no `file:` URIs.
#define SQLITE_DEFAULT_MMAP_SIZE 0
#define SQLITE_MAX_MMAP_SIZE 0
#define SQLITE_USE_URI 0
// One database per isolate, but isolates are threads and the heap limit is the process's.
#define SQLITE_THREADSAFE 1
// The heap limit needs SQLite's memory statistics.
#define SQLITE_DEFAULT_MEMSTATUS 1

#include "sqlite3.c"

#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#ifdef _WIN32
#define DSQ_EXPORT __declspec(dllexport)
#else
#define DSQ_EXPORT __attribute__((visibility("default")))
#include <time.h>
#endif

static int64_t dsq_now_us(void) {
#ifdef _WIN32
  static LARGE_INTEGER freq;
  LARGE_INTEGER c;
  if (freq.QuadPart == 0) QueryPerformanceFrequency(&freq);
  QueryPerformanceCounter(&c);
  return (int64_t)(c.QuadPart * 1000000 / freq.QuadPart);
#else
  struct timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return (int64_t)t.tv_sec * 1000000 + t.tv_nsec / 1000;
#endif
}

// The guards a database is opened with. Everything is on for every database the engine opens;
// a test turns ONE off to see the next layer hold on its own.
#define DSQ_AUTHORIZER 1
#define DSQ_LIMITS 2
#define DSQ_DEADLINE 4
#define DSQ_ALL 7

typedef struct {
  sqlite3 *db;
  // The end of the call's time (microseconds of the monotonic clock), 0 while none is running.
  volatile int64_t deadline;
  // Set when the progress handler stopped a statement.
  volatile int interrupted;
} DsqHandle;

static sqlite3_mutex *live_mutex(void) { return sqlite3_mutex_alloc(SQLITE_MUTEX_STATIC_APP1); }
static int64_t live_count = 0;
static int64_t live_add(int64_t n) {
  sqlite3_mutex *m = live_mutex();
  sqlite3_mutex_enter(m);
  live_count += n;
  int64_t v = live_count;
  sqlite3_mutex_leave(m);
  return v;
}

// ---- The authorizer --------------------------------------------------------------------------

// Pragmas a statement may give an argument to: the app's PRAGMAS_WITH_ARGUMENT.
static const char *const pragmas_with_argument[] = {
    "table_info",       "table_xinfo",        "table_list",
    "index_list",       "index_info",         "index_xinfo",
    "foreign_key_list", "foreign_key_check",  "integrity_check",
    "quick_check",      "foreign_keys",       "defer_foreign_keys",
    "recursive_triggers", "reverse_unordered_selects", "case_sensitive_like",
    "user_version",     "application_id",     0,
};

static int pragma_takes_argument(const char *name) {
  if (!name) return 0;
  for (int i = 0; pragmas_with_argument[i]; i++) {
    if (sqlite3_stricmp(name, pragmas_with_argument[i]) == 0) return 1;
  }
  return 0;
}

// Checked as SQLite compiles each statement (past any quoting): no pragma writes outside the
// list, no ATTACH / DETACH, no temporary tables, indexes, views or triggers (the temp database is
// outside `max_page_count`), no load_extension.
static int authorize(void *user, int code, const char *a1, const char *a2, const char *a3,
                     const char *a4) {
  (void)user;
  (void)a4;
  switch (code) {
    case SQLITE_PRAGMA:
      return a2 == 0 || pragma_takes_argument(a1) ? SQLITE_OK : SQLITE_DENY;
    case SQLITE_ATTACH:
    case SQLITE_DETACH:
    case SQLITE_CREATE_TEMP_TABLE:
    case SQLITE_CREATE_TEMP_INDEX:
    case SQLITE_CREATE_TEMP_VIEW:
    case SQLITE_CREATE_TEMP_TRIGGER:
      return SQLITE_DENY;
    case SQLITE_CREATE_TABLE:
    case SQLITE_CREATE_INDEX:
      // CREATE TABLE temp.x / CREATE TEMP ... AS: anything created in the temp database.
      return a3 != 0 && strcmp(a3, "temp") == 0 ? SQLITE_DENY : SQLITE_OK;
    case SQLITE_FUNCTION:
      return a2 != 0 && sqlite3_stricmp(a2, "load_extension") == 0 ? SQLITE_DENY : SQLITE_OK;
    default:
      return SQLITE_OK;
  }
}

// ---- The deadline ----------------------------------------------------------------------------

// Called every 1,000 virtual machine instructions: past the deadline the statement is stopped
// (SQLITE_INTERRUPT). Never calls Dart.
static int progress(void *user) {
  DsqHandle *h = (DsqHandle *)user;
  int64_t deadline = h->deadline;
  if (deadline != 0 && dsq_now_us() >= deadline) {
    h->interrupted = 1;
    return 1;
  }
  return 0;
}

// ---- The database ----------------------------------------------------------------------------

static int exec(sqlite3 *db, const char *sql) { return sqlite3_exec(db, sql, 0, 0, 0); }

static void close_handle(DsqHandle *h) {
  if (!h) return;
  if (h->db) {
    sqlite3_stmt *s;
    while ((s = sqlite3_next_stmt(h->db, 0)) != 0) sqlite3_finalize(s);
    sqlite3_close(h->db);
    h->db = 0;
    live_add(-1);
  }
  free(h);
}

// A new in-memory database with its bounds: the size cap (`max_page_count`), one value's size
// (`SQLITE_LIMIT_LENGTH`), no attached databases (`SQLITE_LIMIT_ATTACHED` 0), all of SQLite's
// memory (`heap_limit`, the process's: every database of this library shares it), the
// authorizer and the deadline's progress handler. Null when SQLite cannot open one.
DSQ_EXPORT DsqHandle *dsq_open(int64_t max_database_bytes, int32_t max_value_bytes,
                               int64_t heap_limit, int32_t guards) {
  if (sqlite3_initialize() != SQLITE_OK) return 0;
  if ((guards & DSQ_LIMITS) && heap_limit > 0) sqlite3_hard_heap_limit64(heap_limit);
  DsqHandle *h = (DsqHandle *)calloc(1, sizeof(DsqHandle));
  if (!h) return 0;
  sqlite3 *db = 0;
  int rc = sqlite3_open_v2(":memory:", &db, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE, 0);
  if (rc != SQLITE_OK) {
    if (db) sqlite3_close(db);
    free(h);
    return 0;
  }
  h->db = db;
  live_add(1);
  // Defensive mode: no writes to the schema's own tables, no shadow tables by hand.
  sqlite3_db_config(db, SQLITE_DBCONFIG_DEFENSIVE, 1, (int *)0);
  sqlite3_db_config(db, SQLITE_DBCONFIG_TRUSTED_SCHEMA, 0, (int *)0);
  if (guards & DSQ_LIMITS) {
    int page = 0;
    sqlite3_stmt *s = 0;
    if (sqlite3_prepare_v2(db, "PRAGMA page_size", -1, &s, 0) == SQLITE_OK &&
        sqlite3_step(s) == SQLITE_ROW) {
      page = sqlite3_column_int(s, 0);
    }
    sqlite3_finalize(s);
    if (page <= 0) page = 4096;
    char sql[64];
    sqlite3_snprintf((int)sizeof(sql), sql, "PRAGMA max_page_count = %lld",
                     (long long)(max_database_bytes / page));
    rc = exec(db, sql);
    if (rc == SQLITE_OK) rc = exec(db, "PRAGMA temp_store = MEMORY");
    if (rc != SQLITE_OK) {
      close_handle(h);
      return 0;
    }
    sqlite3_limit(db, SQLITE_LIMIT_LENGTH, max_value_bytes);
    sqlite3_limit(db, SQLITE_LIMIT_ATTACHED, 0);
  }
  // The authorizer after the pragmas above: they are the engine's own, not a statement's.
  if ((guards & DSQ_AUTHORIZER) && sqlite3_set_authorizer(db, authorize, h) != SQLITE_OK) {
    close_handle(h);
    return 0;
  }
  if (guards & DSQ_DEADLINE) sqlite3_progress_handler(db, 1000, progress, h);
  return h;
}

DSQ_EXPORT void dsq_close(DsqHandle *h) { close_handle(h); }

// For a NativeFinalizer: the database of an isolate that was killed.
DSQ_EXPORT void dsq_finalize(void *h) { close_handle((DsqHandle *)h); }

// Open databases of this library in the process (all isolates).
DSQ_EXPORT int64_t dsq_live(void) { return live_add(0); }

// The call's time starts: statements are stopped `budget_us` from now.
DSQ_EXPORT void dsq_arm(DsqHandle *h, int64_t budget_us) {
  h->interrupted = 0;
  h->deadline = dsq_now_us() + (budget_us > 0 ? budget_us : 1);
}

DSQ_EXPORT void dsq_disarm(DsqHandle *h) { h->deadline = 0; }

DSQ_EXPORT int32_t dsq_interrupted(DsqHandle *h) { return h->interrupted; }

// ---- Statements: thin wrappers (SQLite's own symbols are not exported) -------------------------

DSQ_EXPORT int32_t dsq_exec(DsqHandle *h, const char *sql) { return exec(h->db, sql); }

DSQ_EXPORT const char *dsq_errmsg(DsqHandle *h) { return sqlite3_errmsg(h->db); }

DSQ_EXPORT int32_t dsq_complete(const char *sql) { return sqlite3_complete(sql); }

DSQ_EXPORT int64_t dsq_changes(DsqHandle *h) { return sqlite3_changes64(h->db); }

// Prepares the first statement of `sql` (`len` bytes). `*out` is null for text with no statement.
DSQ_EXPORT int32_t dsq_prepare(DsqHandle *h, const char *sql, int32_t len, sqlite3_stmt **out) {
  return sqlite3_prepare_v2(h->db, sql, len, out, 0);
}

DSQ_EXPORT int32_t dsq_step(sqlite3_stmt *s) { return sqlite3_step(s); }
DSQ_EXPORT int32_t dsq_reset(sqlite3_stmt *s) { return sqlite3_reset(s); }
DSQ_EXPORT int32_t dsq_clear_bindings(sqlite3_stmt *s) { return sqlite3_clear_bindings(s); }
DSQ_EXPORT int32_t dsq_finalize_stmt(sqlite3_stmt *s) { return sqlite3_finalize(s); }

DSQ_EXPORT int32_t dsq_column_count(sqlite3_stmt *s) { return sqlite3_column_count(s); }
DSQ_EXPORT const char *dsq_column_name(sqlite3_stmt *s, int32_t i) {
  return sqlite3_column_name(s, i);
}
DSQ_EXPORT int32_t dsq_column_type(sqlite3_stmt *s, int32_t i) {
  return sqlite3_column_type(s, i);
}
DSQ_EXPORT int64_t dsq_column_int64(sqlite3_stmt *s, int32_t i) {
  return sqlite3_column_int64(s, i);
}
DSQ_EXPORT double dsq_column_double(sqlite3_stmt *s, int32_t i) {
  return sqlite3_column_double(s, i);
}
DSQ_EXPORT const unsigned char *dsq_column_text(sqlite3_stmt *s, int32_t i) {
  return sqlite3_column_text(s, i);
}
DSQ_EXPORT int32_t dsq_column_bytes(sqlite3_stmt *s, int32_t i) {
  return sqlite3_column_bytes(s, i);
}

DSQ_EXPORT int32_t dsq_bind_parameter_count(sqlite3_stmt *s) {
  return sqlite3_bind_parameter_count(s);
}
DSQ_EXPORT int32_t dsq_bind_parameter_index(sqlite3_stmt *s, const char *name) {
  return sqlite3_bind_parameter_index(s, name);
}
DSQ_EXPORT int32_t dsq_bind_null(sqlite3_stmt *s, int32_t i) { return sqlite3_bind_null(s, i); }
DSQ_EXPORT int32_t dsq_bind_int64(sqlite3_stmt *s, int32_t i, int64_t v) {
  return sqlite3_bind_int64(s, i, v);
}
DSQ_EXPORT int32_t dsq_bind_double(sqlite3_stmt *s, int32_t i, double v) {
  return sqlite3_bind_double(s, i, v);
}
// The text is copied by SQLite (SQLITE_TRANSIENT): Dart frees its buffer at once.
DSQ_EXPORT int32_t dsq_bind_text(sqlite3_stmt *s, int32_t i, const char *v, int32_t len) {
  return sqlite3_bind_text(s, i, v, len, SQLITE_TRANSIENT);
}
