import { defineTool, toolRunContextOf, type AgentToolSet } from '@dudko.dev/agent-web'
import { z } from 'zod'
import { SqlSessions, type SqlWorkerLike } from './client.ts'
import { SQL_LIMITS } from './limits.ts'

/**
 * Loading workspace files into tables (`run_sql({ load: [{ table, file, format }] })`) arrives
 * with the files phase, when the agent has a virtual file system to read them from: the tool's
 * input gains `load` only when `SqlToolsOptions.files` is given.
 */
export interface SqlLoad {
  table: string
  /** A workspace path. */
  file: string
  format: 'csv' | 'json'
}

export interface SqlToolsOptions {
  /** Builds the worker of one task's database. */
  worker: () => SqlWorkerLike
}

const value = z.union([z.string(), z.number(), z.boolean(), z.null()])

export const RUN_SQL_DESCRIPTION = `Run SQL on an in-memory SQLite database (SQLite 3.54, with JSON functions, window functions and CTEs). The tables live for the current task only: they are gone in the next message. Send one or more statements separated by ";" - for example CREATE TABLE, INSERT the data from the conversation, then a SELECT. Returns the LAST SELECT's rows as { columns, rows, rowCount, truncated } (at most ${SQL_LIMITS.maxRows} rows and about ${SQL_LIMITS.maxOutputChars / 1000} KB: aggregate with GROUP BY / COUNT / SUM instead of reading many rows) and "changes" (rows the other statements changed). "params" binds ? or :name parameters of the first statement that has them. A call is stopped after ${SQL_LIMITS.timeoutMs / 1000} s, which also loses the task's tables. No ATTACH and no extensions; the database is capped at ${SQL_LIMITS.maxDatabaseBytes / 1024 / 1024} MB.`

export const SQL_TABLES_DESCRIPTION =
  'List the tables and views of the current task’s SQLite database: their columns (name, type, primary key, not null) and how many rows each has. Look here before you query tables made in an earlier step.'

/**
 * `run_sql` and `sql_tables`: SQL over one in-memory SQLite database per run, in a Web Worker.
 * Both change nothing outside that database, which lives as long as the run, so both are
 * read-only for the consent gate.
 */
export const createSqlTools = (options: SqlToolsOptions) => {
  const sessions = new SqlSessions(options.worker)
  const sessionOf = (opts: unknown) => sessions.of(toolRunContextOf(opts)?.runId ?? 'run')
  const tools: AgentToolSet = {
    run_sql: defineTool({
      description: RUN_SQL_DESCRIPTION,
      inputSchema: z.object({
        sql: z.string().describe('One or more SQL statements, separated by ";".'),
        params: z
          .union([z.array(value), z.record(z.string(), value)])
          .optional()
          .describe('Values for ? or :name parameters of the first statement that has them.'),
      }),
      promptHint: '{ sql: string, params?: array | object }',
      readOnly: true,
      execute: async ({ sql, params }, opts) => sessionOf(opts).run(sql, params),
    }),
    sql_tables: defineTool({
      description: SQL_TABLES_DESCRIPTION,
      inputSchema: z.object({}),
      promptHint: '{}',
      readOnly: true,
      execute: async (_input, opts) => {
        const tables = await sessionOf(opts).tables()
        return Array.isArray(tables) ? { tables } : { ok: false, error: tables.error }
      },
    }),
  }
  return { tools, closeAll: () => sessions.closeAll(), sessions }
}
