import type { SqlLoadResult, SqlParams, SqlResult, SqlTable } from './engine.ts'
import type { LoadFormat } from './load.ts'

/** Page → the SQL worker. */
export type SqlRequest =
  | { id: number; op: 'run'; sql: string; params?: SqlParams }
  | { id: number; op: 'tables' }
  | { id: number; op: 'load'; table: string; format: LoadFormat; text: string; replace: boolean }

/** The SQL worker → the page. `ready` once the engine has started. */
export type SqlResponse =
  | { id: 0; op: 'ready' }
  | { id: number; op: 'run'; result: SqlResult }
  | { id: number; op: 'tables'; tables: SqlTable[] }
  | { id: number; op: 'load'; result: SqlLoadResult }
  | { id: number; op: 'error'; error: string }
