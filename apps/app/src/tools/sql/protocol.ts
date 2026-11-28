import type { SqlParams, SqlResult, SqlTable } from './engine.ts'

/** Page → the SQL worker. */
export type SqlRequest =
  { id: number; op: 'run'; sql: string; params?: SqlParams } | { id: number; op: 'tables' }

/** The SQL worker → the page. `ready` once the engine has started. */
export type SqlResponse =
  | { id: 0; op: 'ready' }
  | { id: number; op: 'run'; result: SqlResult }
  | { id: number; op: 'tables'; tables: SqlTable[] }
  | { id: number; op: 'error'; error: string }
