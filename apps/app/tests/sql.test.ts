import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import sqlite3InitModule from '@sqlite.org/sqlite-wasm'
import { capRows, cellOf, createRowCollector } from '../src/tools/sql/cap.ts'
import { SqlSession, SQL_TIMEOUT_ERROR, type SqlWorkerLike } from '../src/tools/sql/client.ts'
import {
  createSqlEngine,
  openDatabase,
  sqliteModuleOptions,
  type SqliteLike,
} from '../src/tools/sql/engine.ts'
import { splitStatements, sqlCode, sqlRefusal } from '../src/tools/sql/guard.ts'
import { SQL_LIMITS } from '../src/tools/sql/limits.ts'
import { RUN_SQL_DESCRIPTION } from '../src/tools/sql/tools.ts'

const init = sqlite3InitModule as unknown as (o: object) => Promise<unknown>
// Started as the worker starts it: with the capped WebAssembly memory.
const sqlite3 = (await init(sqliteModuleOptions())) as SqliteLike
const complete = (s: string) => sqlite3.capi.sqlite3_complete(s) !== 0

describe('the statement guard', () => {
  test('ATTACH / DETACH are refused, with the reason', () => {
    assert.match(
      sqlRefusal("ATTACH DATABASE ':memory:' AS x")!,
      /ATTACH and DETACH are not available/,
    )
    assert.match(sqlRefusal('select 1; detach x')!, /not available/)
  })
  test('load_extension is refused, with the reason', () => {
    assert.match(sqlRefusal("SELECT load_extension('evil')")!, /no extensions/)
    assert.match(sqlRefusal('select LOAD_EXTENSION ("x")')!, /no extensions/)
  })
  test('the size cap cannot be changed (reading it is fine)', () => {
    assert.match(sqlRefusal('PRAGMA max_page_count = 999999999')!, /size cap/)
    assert.match(sqlRefusal('pragma main.max_page_count=1')!, /size cap/)
    assert.match(sqlRefusal('PRAGMA page_size(65536)')!, /size cap/)
    assert.equal(sqlRefusal('PRAGMA max_page_count'), undefined)
  })
  test('VACUUM INTO is refused; VACUUM alone is fine', () => {
    assert.match(sqlRefusal("VACUUM INTO '/tmp/x.db'")!, /VACUUM INTO/)
    assert.equal(sqlRefusal('VACUUM'), undefined)
  })
  test('words inside strings, identifiers and comments are not keywords', () => {
    assert.equal(sqlRefusal("SELECT 'attach database' AS note"), undefined)
    assert.equal(sqlRefusal('SELECT "attach" FROM t'), undefined)
    assert.equal(sqlRefusal('SELECT 1 -- attach later'), undefined)
    assert.equal(sqlRefusal("SELECT 1 /* load_extension('x') */"), undefined)
    assert.equal(sqlRefusal("SELECT 'it''s; attach' AS x"), undefined)
    // ...but a comment cannot hide the real thing.
    assert.match(sqlRefusal("SELECT 1; /* note */ ATTACH ':memory:' AS x")!, /ATTACH/)
    assert.match(sqlRefusal('ATTACH/**/":memory:" AS x')!, /ATTACH/)
  })
  test('the SQL of one call is bounded', () => {
    assert.match(sqlRefusal('x'.repeat(SQL_LIMITS.maxSqlChars + 1))!, /longer than/)
  })
  test('sqlCode blanks literals and comments, keeps the rest', () => {
    assert.equal(sqlCode('a \'b\' "c" [d] `e` -- f\ng /* h */ i').replace(/\s+/g, ' '), 'a g i')
  })
  test('statements split where SQLite says the text is complete (strings, triggers)', () => {
    assert.deepEqual(splitStatements("select ';'; select 2;  ", complete), [
      "select ';';",
      'select 2;',
    ])
    const trigger =
      'CREATE TRIGGER t AFTER INSERT ON a BEGIN INSERT INTO b VALUES (1); INSERT INTO b VALUES (2); END; SELECT 1'
    assert.equal(splitStatements(trigger, complete).length, 2)
    assert.deepEqual(splitStatements(' ; -- nothing\n ;', complete), [])
  })
})

describe('result caps', () => {
  test('at most maxRows rows, truncated said, aggregating suggested', () => {
    const rows = Array.from({ length: 250 }, (_, i) => [i])
    const out = capRows(['n'], rows, 250)
    assert.equal(out.rows.length, SQL_LIMITS.maxRows)
    assert.equal(out.truncated, true)
    assert.match(out.note!, /Showing 200 of 250 rows\. Aggregate/)
  })
  test('a long cell is cut, and says how much is missing', () => {
    const out = capRows(['t'], [['x'.repeat(5000)]], 1)
    assert.equal(out.truncated, true)
    assert.match(String(out.rows[0][0]), /… \[2952 more characters\]$/)
  })
  test('the whole answer stays under maxOutputChars', () => {
    const rows = Array.from({ length: 200 }, () => ['y'.repeat(1500)])
    const out = capRows(['t'], rows, 200)
    assert.ok(
      JSON.stringify({ columns: out.columns, rows: out.rows }).length <= SQL_LIMITS.maxOutputChars,
    )
    assert.ok(out.rows.length > 0 && out.rows.length < 200)
    assert.equal(out.truncated, true)
  })
  test('small results are untouched', () => {
    assert.deepEqual(capRows(['a'], [[1], [2]], 2), {
      columns: ['a'],
      rows: [[1], [2]],
      rowCount: 2,
      truncated: false,
    })
  })
  test('cells: big integers, blobs', () => {
    assert.equal(cellOf(42n), 42)
    assert.equal(cellOf(9007199254740993n), '9007199254740993')
    assert.equal(cellOf(new Uint8Array(3)), '<blob, 3 bytes>')
  })
})

describe('the engine (real SQLite, on Node)', () => {
  test('create + insert + group by: the last SELECT, and the rows the writes changed', () => {
    const db = createSqlEngine(sqlite3)
    const r = db.run(`
      CREATE TABLE sales (product TEXT, qty INTEGER, price REAL);
      INSERT INTO sales VALUES ('tea', 3, 4.5), ('cake', 1, 12), ('tea', 2, 4.5);
      SELECT product, SUM(qty * price) AS revenue FROM sales GROUP BY product ORDER BY revenue DESC;`)
    assert.ok(r.ok)
    assert.deepEqual(r.columns, ['product', 'revenue'])
    assert.deepEqual(r.rows, [
      ['tea', 22.5],
      ['cake', 12],
    ])
    assert.equal(r.changes, 3)
    assert.equal(r.statements, 3)
    db.close()
  })
  test('parameters bind the first statement that has some (positional and named)', () => {
    const db = createSqlEngine(sqlite3)
    const a = db.run('CREATE TABLE t (x); SELECT ? + ? AS s', [2, 3])
    assert.ok(a.ok)
    assert.deepEqual(a.rows, [[5]])
    const b = db.run('SELECT :a * 2 AS d', { a: 21 })
    assert.ok(b.ok)
    assert.deepEqual(b.rows, [[42]])
    db.close()
  })
  test("errors are SQLite's message, with the statement number", () => {
    const db = createSqlEngine(sqlite3)
    const r = db.run('SELECT 1; SELECT nope FROM missing')
    assert.ok(!r.ok)
    assert.equal(r.error, 'no such table: missing')
    assert.equal(r.statement, 2)
    db.close()
  })
  test('ATTACH fails in the engine too (SQLITE_LIMIT_ATTACHED = 0), past the text check', () => {
    const engine = createSqlEngine(sqlite3)
    assert.match((engine.run("ATTACH ':memory:' AS x") as { error: string }).error, /not available/)
    engine.close()
    // The database itself, as the engine opens it, with no text check in front.
    const db = openDatabase(sqlite3)
    assert.throws(() => db.exec("ATTACH ':memory:' AS x"), /not authorized/)
    // And with the authorizer taken off, SQLITE_LIMIT_ATTACHED still holds: one layer each.
    sqlite3.capi.sqlite3_set_authorizer(db.pointer, 0 as never, 0)
    assert.throws(() => db.exec("ATTACH ':memory:' AS x"), /too many attached databases/)
    db.close()
  })
  test('quoted, bracketed and prefixed pragma names: refused by the text check AND by the engine (authorizer)', () => {
    const spellings = [
      'PRAGMA "max_page_count"=1000000',
      'PRAGMA [max_page_count]=1000000',
      "PRAGMA 'max_page_count'=1000000",
      'PRAGMA main."max_page_count"=1000000',
      'PRAGMA `page_size`(512)',
    ]
    const engine = createSqlEngine(sqlite3)
    for (const q of spellings) {
      assert.match((engine.run(q) as { error: string }).error, /size cap/, q)
    }
    engine.close()
    // No text check in front: the database as opened refuses every pragma write it does not list.
    const db = openDatabase(sqlite3)
    for (const q of [
      ...spellings,
      'PRAGMA temp_store = FILE',
      'PRAGMA cache_size = -2000000',
      'PRAGMA mmap_size = 1000000000',
      'PRAGMA writable_schema = ON',
      'PRAGMA temp.max_page_count = 1000000',
    ]) {
      assert.throws(() => db.exec(q), /not authorized/, q)
    }
    assert.equal(Number(db.selectValue('PRAGMA max_page_count')), (64 * 1024 * 1024) / 8192)
    // Temporary storage (sorters, transient tables) in memory, inside the capped heap - never a
    // temp file of some VFS outside it.
    assert.equal(Number(db.selectValue('PRAGMA temp_store')), 2)
    // Reads, and the switches a query may need, still work.
    db.exec(
      'PRAGMA foreign_keys = ON; CREATE TABLE t (x); PRAGMA table_info(t); PRAGMA user_version = 3',
    )
    db.close()
  })
  test('temporary tables, views, indexes and triggers are refused (the temp database has no size cap)', () => {
    const engine = createSqlEngine(sqlite3)
    for (const q of [
      'CREATE TEMP TABLE t (x)',
      'CREATE TEMPORARY TABLE t AS SELECT 1',
      'CREATE TABLE temp.t (x)',
      'CREATE TEMP VIEW v AS SELECT 1',
    ]) {
      const r = engine.run(q)
      assert.ok(!r.ok, q)
      assert.match(r.error, /Not allowed here/, q)
    }
    engine.close()
  })
  test("everything SQLite allocates is bounded by the WebAssembly memory's maximum: a huge sort fails with out of memory, the database stays usable", async () => {
    const small = { ...SQL_LIMITS, maxHeapBytes: 48 * 1024 * 1024 }
    const sqlite = (await init(sqliteModuleOptions(small))) as SqliteLike
    const engine = createSqlEngine(sqlite, small)
    // About 200 MB of rows to sort: no temp table, no page count - only the heap can stop it.
    const r = engine.run(
      'WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c LIMIT 200000) SELECT count(*) FROM (SELECT x, randomblob(1000) AS b FROM c ORDER BY b)',
    )
    assert.ok(!r.ok)
    assert.match(r.error, /Out of memory/)
    const after = engine.run('SELECT 1 + 1 AS two')
    assert.ok(after.ok)
    assert.deepEqual(after.rows, [[2]])
    engine.close()
  })
  test('rows are bounded as they arrive: 300 rows of 4 MB cells never pile up', () => {
    const collector = createRowCollector()
    const big = 'x'.repeat(4 * 1024 * 1024)
    for (let i = 0; i < 300; i++) collector.add([i, big])
    assert.ok(collector.cut)
    const held = JSON.stringify(collector.rows).length
    assert.ok(held < SQL_LIMITS.maxOutputChars + 2 * SQL_LIMITS.maxCellChars + 100, `${held}`)
    // The same through the engine, on the real SQLite.
    // "Never pile up" is about memory, so memory is what is measured: the process's high-water
    // mark must not move by anything like the 1.2 GB the cells add up to. (This used to be a
    // bound on the time the query took - 1.2 GB of cells made and decoded - which says nothing
    // about piling up and was missed on a loaded machine.)
    const engine = createSqlEngine(sqlite3)
    const peakBefore = process.resourceUsage().maxRSS
    const r = engine.run(
      "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 300) SELECT i, printf('%.*c', 4000000, 'x') AS cell FROM n",
    )
    assert.ok(r.ok)
    assert.equal(r.rowCount, 300)
    assert.ok(r.truncated)
    assert.ok(
      JSON.stringify({ columns: r.columns, rows: r.rows }).length <= SQL_LIMITS.maxOutputChars,
    )
    const grewMb = (process.resourceUsage().maxRSS - peakBefore) / 1024
    assert.ok(grewMb < 400, `the peak memory grew by ${Math.round(grewMb)} MB`)
    engine.close()
  })
  test('the size cap holds: past maxDatabaseBytes an insert fails with "full"', () => {
    const db = createSqlEngine(sqlite3, { ...SQL_LIMITS, maxDatabaseBytes: 256 * 1024 })
    const r = db.run(
      'CREATE TABLE big (b); WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2000) INSERT INTO big SELECT randomblob(1000) FROM n',
    )
    assert.ok(!r.ok)
    assert.match(r.error, /full/i)
    db.close()
  })
  test('one value is bounded (SQLITE_LIMIT_LENGTH)', () => {
    const db = createSqlEngine(sqlite3)
    const r = db.run('SELECT length(zeroblob(100000000))')
    assert.ok(!r.ok)
    assert.match(r.error, /too big/i)
    db.close()
  })
  test('sql_tables: tables, views, columns, row counts', () => {
    const db = createSqlEngine(sqlite3)
    db.run(
      "CREATE TABLE p (id INTEGER PRIMARY KEY, name TEXT NOT NULL); INSERT INTO p (name) VALUES ('a'), ('b'); CREATE VIEW v AS SELECT name FROM p",
    )
    const tables = db.tables()
    assert.deepEqual(
      tables.map((t) => [t.name, t.type, t.rows]),
      [
        ['p', 'table', 2],
        ['v', 'view', 2],
      ],
    )
    assert.deepEqual(tables[0].columns[0], {
      name: 'id',
      type: 'INTEGER',
      primaryKey: true,
      notNull: false,
    })
    db.close()
  })
  test('JSON functions, window functions, CTEs, upsert, strftime', () => {
    const db = createSqlEngine(sqlite3)
    const r = db.run(`
      CREATE TABLE s (team TEXT PRIMARY KEY, pts INT);
      INSERT INTO s VALUES ('a', 3), ('b', 5), ('c', 5);
      INSERT INTO s VALUES ('a', 9) ON CONFLICT(team) DO UPDATE SET pts = excluded.pts;
      WITH r AS (SELECT team, RANK() OVER (ORDER BY pts DESC) AS place FROM s)
      SELECT json_group_array(json_object('team', team, 'place', place)) AS j, strftime('%Y', '2027-03-01') AS y FROM r`)
    assert.ok(r.ok)
    assert.deepEqual(JSON.parse(String(r.rows![0][0])), [
      { team: 'a', place: 1 },
      { team: 'b', place: 2 },
      { team: 'c', place: 2 },
    ])
    assert.equal(r.rows![0][1], '2027')
    db.close()
  })
})

describe('the session (the page side of the worker)', () => {
  /** A worker that never answers a query: the session must stop it and say the tables are lost. */
  const silentWorker = () => {
    const listeners: Record<string, ((e: unknown) => void)[]> = {}
    let terminated = 0
    const worker = {
      postMessage: () => {},
      addEventListener: (type: string, l: (e: unknown) => void) => {
        ;(listeners[type] ??= []).push(l)
        if (type === 'message') queueMicrotask(() => l({ data: { id: 0, op: 'ready' } }))
      },
      terminate: () => {
        terminated++
      },
    }
    return { worker: worker as unknown as SqlWorkerLike, terminated: () => terminated }
  }
  test('a call past the time limit terminates the worker; the result says the database was lost', async () => {
    const w = silentWorker()
    const session = new SqlSession(() => w.worker, { timeoutMs: 30, startTimeoutMs: 1000 })
    const r = await session.run('SELECT 1')
    assert.deepEqual(r, { ok: false, error: SQL_TIMEOUT_ERROR })
    assert.equal(w.terminated(), 1)
    assert.match(SQL_TIMEOUT_ERROR, /database was lost/)
  })
  test('the description tells the model the tables last for the task only, and the caps', () => {
    assert.match(RUN_SQL_DESCRIPTION, /current task only/)
    assert.match(RUN_SQL_DESCRIPTION, /at most 200 rows/)
    assert.match(RUN_SQL_DESCRIPTION, /No ATTACH and no extensions/)
  })
})
