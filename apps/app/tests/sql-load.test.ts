import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import sqlite3InitModule from '@sqlite.org/sqlite-wasm'
import { Workspace } from '../src/files/workspace.ts'
import { SqlSession, type SqlWorkerLike } from '../src/tools/sql/client.ts'
import { createSqlEngine, sqliteModuleOptions, type SqliteLike } from '../src/tools/sql/engine.ts'
import { SQL_LIMITS } from '../src/tools/sql/limits.ts'
import {
  LoadError,
  columnNamesOf,
  formatOfPath,
  parseDelimited,
  parseRows,
  tableNameOf,
} from '../src/tools/sql/load.ts'
import type { SqlRequest, SqlResponse } from '../src/tools/sql/protocol.ts'
import { createSqlTools } from '../src/tools/sql/tools.ts'
import { closeDatabasesOf, createAppRuns } from '../src/agent/runs.ts'

/** The rows of a `run_sql` answer. */
const rowsOf = (result: object) => (result as { rows?: unknown }).rows
type Limits = typeof SQL_LIMITS

const init = sqlite3InitModule as unknown as (o: object) => Promise<unknown>
const sqlite3 = (await init(sqliteModuleOptions())) as SqliteLike

/** The SQL worker, in this process: the same engine behind the same messages. */
const engineWorker = (): SqlWorkerLike => {
  const engine = createSqlEngine(sqlite3)
  const listeners: ((event: MessageEvent<SqlResponse>) => void)[] = []
  const post = (data: SqlResponse) =>
    queueMicrotask(() => listeners.forEach((l) => l({ data } as MessageEvent<SqlResponse>)))
  post({ id: 0, op: 'ready' })
  return {
    addEventListener: (type: string, l: never) => {
      if (type === 'message') listeners.push(l)
    },
    postMessage: (req: SqlRequest) => {
      if (req.op === 'run') post({ id: req.id, op: 'run', result: engine.run(req.sql, req.params) })
      else if (req.op === 'load') post({ id: req.id, op: 'load', result: engine.load(req) })
      else post({ id: req.id, op: 'tables', tables: engine.tables() })
    },
    terminate: () => engine.close(),
  } as unknown as SqlWorkerLike
}

describe('reading a file into rows', () => {
  test('CSV: quotes, doubled quotes, line breaks inside a field, CRLF, a BOM', () => {
    const { rows } = parseDelimited('﻿a,b\r\n"x, y","say ""hi"""\r\n"two\nlines",3\r\n', ',', 10)
    assert.deepEqual(rows, [
      ['a', 'b'],
      ['x, y', 'say "hi"'],
      ['two\nlines', '3'],
    ])
  })
  test('the delimiter is told from the header: comma, semicolon or tab', () => {
    assert.deepEqual(parseRows('a;b\n1;2\n', 'csv').rows, [[1, 2]])
    assert.deepEqual(parseRows('a\tb\n1\t2\n', 'csv').rows, [[1, 2]])
    assert.deepEqual(parseRows('a\tb\n1,5\t2\n', 'tsv').rows, [['1,5', 2]])
  })
  test('a column is INTEGER, REAL or TEXT by its values; an empty cell is NULL; a postcode stays text', () => {
    const out = parseRows('n,price,zip,name,when\n1,2.5,00123,tea,2026-11-02\n2,,04000,,\n', 'csv')
    assert.deepEqual(out.columns, [
      { name: 'n', type: 'INTEGER' },
      { name: 'price', type: 'REAL' },
      { name: 'zip', type: 'TEXT' },
      { name: 'name', type: 'TEXT' },
      { name: 'when', type: 'TEXT' },
    ])
    assert.deepEqual(out.rows, [
      [1, 2.5, '00123', 'tea', '2026-11-02'],
      [2, null, '04000', null, null],
    ])
  })
  test('JSON: an array of objects (or the one array inside an object), nested values as JSON text; JSON Lines', () => {
    const out = parseRows('{"items":[{"a":1,"b":{"c":2}},{"a":2,"d":true}]}', 'json')
    assert.deepEqual(
      out.columns.map((c) => c.name),
      ['a', 'b', 'd'],
    )
    assert.deepEqual(out.rows, [
      [1, '{"c":2}', null],
      [2, null, 1],
    ])
    assert.deepEqual(parseRows('{"a":1}\n\n{"a":2}\n', 'jsonl').rows, [[1], [2]])
    assert.throws(() => parseRows('{"a":1}', 'json'), LoadError)
    assert.throws(() => parseRows('not json', 'json'), /not valid JSON/)
    assert.throws(() => parseRows('[1,2,3]', 'json'), /no rows/)
  })
  test('the format by the file name', () => {
    assert.deepEqual(
      ['/a.csv', '/a.TSV', '/a.json', '/a.jsonl', '/a.ndjson', '/a.txt', '/a'].map(formatOfPath),
      ['csv', 'tsv', 'json', 'jsonl', 'jsonl', undefined, undefined],
    )
  })
})

describe('a file is data: nothing of it is SQL', () => {
  test('a header becomes a checked column name: never empty, never a keyword trick, unique', () => {
    assert.deepEqual(
      columnNamesOf([
        'Unit price (€)',
        'x"; DROP TABLE t; --',
        '',
        '2024',
        'a',
        'A',
        'a',
        '  ',
        'naïve é',
      ]),
      [
        'Unit_price',
        'x_DROP_TABLE_t',
        'column_3',
        'c_2024',
        'a',
        'A_2',
        'a_3',
        'column_8',
        'naïve_é',
      ],
    )
    for (const name of columnNamesOf(['"', "'", ';', '--', '/*', ')', '`', '[x]', '\u0000']))
      assert.match(name, /^[\p{L}_][\p{L}\p{N}_]*$/u)
    assert.equal(columnNamesOf(['x'.repeat(500)])[0].length, 60)
  })
  test('a table name is a plain identifier, and not one of SQLite’s own', () => {
    assert.equal(tableNameOf('sales_2026'), 'sales_2026')
    for (const name of [
      '',
      't; DROP TABLE x',
      'a b',
      '1st',
      'sqlite_master',
      'SQLITE_x',
      'a"b',
      'x'.repeat(64),
      5,
    ])
      assert.throws(() => tableNameOf(name), LoadError, String(name))
  })
  test('a hostile header and hostile cells load as text: the other table is untouched', () => {
    const engine = createSqlEngine(sqlite3)
    engine.run('CREATE TABLE keep (v); INSERT INTO keep VALUES (1)')
    const csv =
      'id,"x""); DROP TABLE keep; --"\n' +
      '1,"\'); DROP TABLE keep; --"\n' +
      "2,\"x'); ATTACH DATABASE '/tmp/x' AS y; --\"\n"
    const out = engine.load({ table: 't', format: 'csv', text: csv })
    assert.deepEqual(out, {
      ok: true,
      table: 't',
      columns: [
        { name: 'id', type: 'INTEGER' },
        { name: 'x_DROP_TABLE_keep', type: 'TEXT' },
      ],
      rows: 2,
    })
    assert.deepEqual(rowsOf(engine.run('SELECT count(*) FROM keep')), [[1]])
    assert.deepEqual(rowsOf(engine.run('SELECT x_DROP_TABLE_keep FROM t WHERE id = 1')), [
      ["'); DROP TABLE keep; --"],
    ])
    engine.close()
  })
  test('a hostile table name is refused, and nothing is created', () => {
    const engine = createSqlEngine(sqlite3)
    const out = engine.load({ table: 't(x); DROP TABLE y; --', format: 'csv', text: 'a\n1\n' })
    assert.equal(out.ok, false)
    assert.deepEqual(engine.tables(), [])
    engine.close()
  })
})

describe('loading is bounded, and all or nothing', () => {
  const small = {
    ...SQL_LIMITS,
    maxLoadRows: 3,
    maxLoadColumns: 2,
    maxLoadChars: 200,
  } as unknown as Limits
  test('rows past the limit are counted, not loaded', () => {
    const engine = createSqlEngine(sqlite3, small)
    const out = engine.load({ table: 't', format: 'csv', text: 'a\n1\n2\n3\n4\n5\n' })
    assert.deepEqual([out.ok, out.ok && out.rows, out.ok && out.skippedRows], [true, 3, 2])
    assert.deepEqual(rowsOf(engine.run('SELECT count(*) FROM t')), [[3]])
    const json = engine.load({
      table: 'j',
      format: 'json',
      text: '[{"a":1},{"a":2},{"a":3},{"a":4}]',
    })
    assert.deepEqual([json.ok && json.rows, json.ok && json.skippedRows], [3, 1])
    engine.close()
  })
  test('too many columns, and too long a file, are refused', () => {
    const engine = createSqlEngine(sqlite3, small)
    assert.match(
      String(
        (engine.load({ table: 't', format: 'csv', text: 'a,b,c\n1,2,3\n' }) as { error: string })
          .error,
      ),
      /3 columns; the limit is 2/,
    )
    assert.match(
      String(
        (
          engine.load({ table: 't', format: 'json', text: '[{"a":1,"b":2,"c":3}]' }) as {
            error: string
          }
        ).error,
      ),
      /more than 2 different keys/,
    )
    assert.match(
      String(
        (
          engine.load({ table: 't', format: 'csv', text: `a\n${'1\n'.repeat(200)}` }) as {
            error: string
          }
        ).error,
      ),
      /at most 200 can be loaded/,
    )
    assert.deepEqual(engine.tables(), [])
    engine.close()
  })
  test('a table that exists is kept unless replace is asked', () => {
    const engine = createSqlEngine(sqlite3)
    engine.load({ table: 't', format: 'csv', text: 'a\n1\n' })
    const again = engine.load({ table: 't', format: 'csv', text: 'a\n7\n8\n' })
    assert.match(String(!again.ok && again.error), /exists already/)
    assert.deepEqual(rowsOf(engine.run('SELECT a FROM t')), [[1]])
    assert.equal(
      engine.load({ table: 't', format: 'csv', text: 'a\n7\n8\n', replace: true }).ok,
      true,
    )
    assert.deepEqual(rowsOf(engine.run('SELECT a FROM t')), [[7], [8]])
    engine.close()
  })
  test('a file that does not fit the database cap leaves no table behind, and the database works on', () => {
    const tiny = { ...SQL_LIMITS, maxDatabaseBytes: 64 * 1024 } as unknown as Limits
    const engine = createSqlEngine(sqlite3, tiny)
    const text = `a\n${`${'x'.repeat(900)}\n`.repeat(400)}`
    const out = engine.load({ table: 'big', format: 'csv', text })
    assert.match(String(!out.ok && out.error), /does not fit/)
    assert.deepEqual(engine.tables(), [])
    assert.equal(engine.run('CREATE TABLE ok (v); INSERT INTO ok VALUES (1)').ok, true)
    engine.close()
  })
  test('loading into the temp database is refused by the engine', () => {
    const engine = createSqlEngine(sqlite3)
    assert.equal(engine.load({ table: 'temp.t', format: 'csv', text: 'a\n1\n' }).ok, false)
    engine.close()
  })
})

describe('sql_load_file', () => {
  type Execute = (input: object, options: object) => Promise<Record<string, unknown>>
  const setup = async () => {
    const files = new Workspace({ memory: true })
    const sql = createSqlTools({ worker: engineWorker, files })
    const call = (name: string, input: object) =>
      (sql.tools[name] as unknown as { execute: Execute }).execute(input, {
        agentRun: { runId: 'run-1', emit: () => {} },
      })
    return { files, sql, call }
  }
  test('a workspace CSV becomes a table the next run_sql queries', async () => {
    const { files, sql, call } = await setup()
    await files.write(
      '/attachments/sales.csv',
      'day,product,qty\n2026-11-02,tea,3\n2026-11-02,cake,1\n2026-11-03,tea,2\n',
    )
    const loaded = await call('sql_load_file', { path: 'attachments/sales.csv', table: 'sales' })
    assert.deepEqual([loaded.ok, loaded.rows], [true, 3])
    const out = await call('run_sql', {
      sql: 'SELECT product, SUM(qty) FROM sales GROUP BY 1 ORDER BY 2 DESC',
    })
    assert.deepEqual(out.rows, [
      ['tea', 5],
      ['cake', 1],
    ])
    sql.closeAll()
  })
  test("two runs at once: a run that ends closes its own databases, not the other's", async () => {
    const sql = createSqlTools({ worker: engineWorker })
    const runs = createAppRuns()
    const query = (runId: string, text: string) =>
      (sql.tools.run_sql as unknown as { execute: Execute }).execute(
        { sql: text },
        { agentRun: { runId, emit: () => {} } },
      )
    const info = (runId: string) => ({ runId, sessionId: `chat-${runId}` })
    const start = (runId: string) =>
      runs.observe({ type: 'run.start', goal: 'go', runId } as never, info(runId))
    start('a')
    start('b')
    const helper = { type: 'run.start', goal: 'help', runId: 'a-help' }
    runs.observe({ type: 'subagent.event', id: 's', name: 'p', event: helper } as never, info('a'))
    for (const id of ['a', 'a-help', 'b'])
      await query(id, 'CREATE TABLE t(x); INSERT INTO t VALUES (1)')
    closeDatabasesOf(sql, runs.end(info('a')), runs.idle())
    assert.equal(sql.sessions.size, 1)
    assert.deepEqual(rowsOf(await query('b', 'SELECT x FROM t')), [[1]])
    closeDatabasesOf(sql, runs.end(info('b')), runs.idle())
    assert.equal(sql.sessions.size, 0)
  })
  test('the tool is there only with a workspace, and is read-only for consent like run_sql', async () => {
    assert.equal(createSqlTools({ worker: engineWorker }).tools.sql_load_file, undefined)
    const { sql } = await setup()
    assert.equal((sql.tools.sql_load_file as { readOnly?: boolean }).readOnly, true)
  })
  test('a path outside the workspace, a missing file, a binary file, an unknown format: refused in words', async () => {
    const { files, sql, call } = await setup()
    await files.write('/pic.csv', new Uint8Array([1, 2, 3]))
    await files.write('/notes.txt', 'a,b\n1,2\n')
    assert.match(
      String((await call('sql_load_file', { path: '../../etc/passwd', table: 't' })).error),
      /leaves the workspace/,
    )
    assert.match(
      String((await call('sql_load_file', { path: '/none.csv', table: 't' })).error),
      /no file/,
    )
    assert.match(
      String((await call('sql_load_file', { path: '/pic.csv', table: 't' })).error),
      /not a text file/,
    )
    assert.match(
      String((await call('sql_load_file', { path: '/notes.txt', table: 't' })).error),
      /Cannot tell the format/,
    )
    assert.equal(
      (await call('sql_load_file', { path: '/notes.txt', table: 't', format: 'csv' })).ok,
      true,
    )
    sql.closeAll()
  })
  test('the session sends a load to the worker and returns its answer', async () => {
    const session = new SqlSession(engineWorker)
    const out = await session.load({
      table: 't',
      format: 'jsonl',
      text: '{"a":1}\n',
      replace: false,
    })
    assert.deepEqual([out.ok, out.ok && out.rows], [true, 1])
    session.stop()
  })
})
