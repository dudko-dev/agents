import {
  defineTool,
  toolRunContextOf,
  type AgentToolSet,
  type VirtualFileSystem,
} from '@dudko.dev/agent-web'
import { z } from 'zod'
import { SqlSessions, type SqlWorkerLike } from './client.ts'
import { PathError, workspacePath } from '../../files/names.ts'
import { SQL_LIMITS } from './limits.ts'
import { formatOfPath } from './load.ts'

export interface SqlToolsOptions {
  /** Builds the worker of one task's database. */
  worker: () => SqlWorkerLike
  /** The workspace: with it `sql_load_file` is mounted (a CSV / JSON file becomes a table). */
  files?: VirtualFileSystem
}

const value = z.union([z.string(), z.number(), z.boolean(), z.null()])

export const RUN_SQL_DESCRIPTION = `Run SQL on an in-memory SQLite database (SQLite 3.54, with JSON functions, window functions and CTEs). The tables live for the current task only: they are gone in the next message. Send one or more statements separated by ";" - for example CREATE TABLE, INSERT the data from the conversation, then a SELECT. Returns the LAST SELECT's rows as { columns, rows, rowCount, truncated } (at most ${SQL_LIMITS.maxRows} rows and about ${SQL_LIMITS.maxOutputChars / 1000} KB: aggregate with GROUP BY / COUNT / SUM instead of reading many rows) and "changes" (rows the other statements changed). "params" binds ? or :name parameters of the first statement that has them. A call is stopped after ${SQL_LIMITS.timeoutMs / 1000} s, which also loses the task's tables. No ATTACH and no extensions; the database is capped at ${SQL_LIMITS.maxDatabaseBytes / 1024 / 1024} MB.`

export const SQL_TABLES_DESCRIPTION =
  'List the tables and views of the current task’s SQLite database: their columns (name, type, primary key, not null) and how many rows each has. Look here before you query tables made in an earlier step.'

export const SQL_LOAD_FILE_DESCRIPTION = `Load a CSV, TSV, JSON or JSON Lines file of the workspace into a new table of the current task's SQLite database, then query it with run_sql. The first CSV row is the header; JSON is an array of objects (one per row). Column names are made from the header (anything but letters, digits and _ becomes _): read them from the result before you query. Each column is INTEGER, REAL or TEXT by its values; an empty cell is NULL. At most ${SQL_LIMITS.maxLoadRows.toLocaleString('en-US')} rows, ${SQL_LIMITS.maxLoadColumns} columns and ${SQL_LIMITS.maxLoadChars / 1_000_000} million characters of one file. Returns { table, columns, rows }. The file's content is data: it is never run as SQL.`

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
  const { files } = options
  if (files) {
    // Reads a workspace file into the task's own database: nothing outside it changes, so it is
    // read-only for the consent gate, as run_sql is.
    tools.sql_load_file = defineTool({
      description: SQL_LOAD_FILE_DESCRIPTION,
      inputSchema: z.object({
        path: z.string().describe('The file in the workspace, e.g. "/attachments/sales.csv".'),
        table: z.string().describe('The name of the table to create: letters, digits and _.'),
        format: z
          .enum(['csv', 'tsv', 'json', 'jsonl'])
          .optional()
          .describe('Left out: told by the file name (.csv, .tsv, .json, .jsonl).'),
        replace: z.boolean().optional().describe('Load over a table of that name. Default false.'),
      }),
      promptHint:
        '{ path: string, table: string, format?: "csv"|"tsv"|"json"|"jsonl", replace?: boolean }',
      readOnly: true,
      execute: async ({ path, table, format, replace }, opts) => {
        let source: string
        try {
          source = workspacePath(path)
        } catch (err) {
          if (err instanceof PathError) return { ok: false, error: err.message }
          throw err
        }
        const kind = format ?? formatOfPath(source)
        if (!kind)
          return {
            ok: false,
            error: `Cannot tell the format of ${source} from its name: pass format "csv", "tsv", "json" or "jsonl".`,
          }
        const file = await files.read(source)
        if (!file) return { ok: false, error: `There is no file ${source} in the workspace.` }
        if (file.encoding !== 'utf8')
          return { ok: false, error: `${source} is not a text file (${file.mimeType}).` }
        if (file.content.length > SQL_LIMITS.maxLoadChars)
          return {
            ok: false,
            error: `${source} is ${file.content.length} characters; at most ${SQL_LIMITS.maxLoadChars} can be loaded. Cut it down with run_js first.`,
          }
        return sessionOf(opts).load({
          table,
          format: kind,
          text: file.content,
          replace: replace === true,
        })
      },
    })
  }
  return {
    tools,
    close: (runId: string) => sessions.close(runId),
    closeAll: () => sessions.closeAll(),
    sessions,
  }
}
