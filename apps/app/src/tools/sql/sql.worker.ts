// The SQL tools' Web Worker: one in-memory SQLite database per worker, so one per task (the page
// makes a worker per run and terminates it when the run ends, or when a call runs out of time).
// SQLite's WebAssembly is in this worker's chunk only, fetched the first time a task uses SQL.
import sqlite3InitModule from '@sqlite.org/sqlite-wasm'
import { createSqlEngine, sqliteModuleOptions, type SqliteLike } from './engine.ts'
import type { SqlRequest, SqlResponse } from './protocol.ts'

const post = (message: SqlResponse) => (self as unknown as Worker).postMessage(message)

// Emscripten's module options: no console output, the memory with its maximum (engine.ts).
const init = sqlite3InitModule as unknown as (
  options: object,
) => ReturnType<typeof sqlite3InitModule>
const engine = init(sqliteModuleOptions()).then((sqlite3) =>
  createSqlEngine(sqlite3 as unknown as SqliteLike),
)
engine.then(
  () => post({ id: 0, op: 'ready' }),
  (err: unknown) => post({ id: 0, op: 'error', error: String((err as Error)?.message ?? err) }),
)

self.addEventListener('message', (event: MessageEvent<SqlRequest>) => {
  const req = event.data
  void engine
    .then((sql) => {
      if (req.op === 'run') post({ id: req.id, op: 'run', result: sql.run(req.sql, req.params) })
      else if (req.op === 'load') post({ id: req.id, op: 'load', result: sql.load(req) })
      else post({ id: req.id, op: 'tables', tables: sql.tables() })
    })
    .catch((err: unknown) =>
      post({ id: req.id, op: 'error', error: String((err as Error)?.message ?? err) }),
    )
})
