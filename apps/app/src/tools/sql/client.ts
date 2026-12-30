import type { SqlLoadResult, SqlParams, SqlResult, SqlTable } from './engine.ts'
import type { LoadFormat } from './load.ts'
import { SQL_LIMITS } from './limits.ts'
import type { SqlRequest, SqlResponse } from './protocol.ts'

/** The part of a Worker the session uses (a test passes a stand-in). */
export type SqlWorkerLike = Pick<Worker, 'postMessage' | 'addEventListener' | 'terminate'>

/** A request without its id (one of each kind). */
type Unsent<T> = T extends unknown ? Omit<T, 'id'> : never

/** Said to the model when a call ran out of time: the worker was stopped, and the tables with it. */
export const SQL_TIMEOUT_ERROR = `The SQL ran longer than ${SQL_LIMITS.timeoutMs / 1000} s, so it was stopped, and this task's database was lost with it: create the tables again before the next query, and make the query cheaper (filter, aggregate, add an index).`
export const SQL_CRASH_ERROR =
  "SQLite stopped (it ran out of memory or failed to start), and this task's database was lost with it."

type Pending = { resolve: (r: SqlResponse) => void; timer: ReturnType<typeof setTimeout> }

/**
 * One task's database: a Web Worker made on first use. A call that does not answer in
 * `timeoutMs` terminates the worker - a query cannot be interrupted any other way - and the next
 * call starts an empty database.
 */
export class SqlSession {
  private worker: SqlWorkerLike | undefined
  private ready: Promise<void> | undefined
  private readonly pending = new Map<number, Pending>()
  private nextId = 1
  private readonly makeWorker: () => SqlWorkerLike
  private readonly limits: { timeoutMs: number; startTimeoutMs: number }

  constructor(
    makeWorker: () => SqlWorkerLike,
    limits: { timeoutMs: number; startTimeoutMs: number } = SQL_LIMITS,
  ) {
    this.makeWorker = makeWorker
    this.limits = limits
  }

  private start(): Promise<void> {
    if (this.ready) return this.ready
    const worker = this.makeWorker()
    this.worker = worker
    this.ready = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.stop()
        reject(new Error(SQL_CRASH_ERROR))
      }, this.limits.startTimeoutMs)
      worker.addEventListener('message', (event: MessageEvent<SqlResponse>) => {
        const msg = event.data
        if (msg.id === 0) {
          clearTimeout(timer)
          if (msg.op === 'ready') resolve()
          else {
            this.stop()
            reject(new Error(SQL_CRASH_ERROR))
          }
          return
        }
        const p = this.pending.get(msg.id)
        if (!p) return
        clearTimeout(p.timer)
        this.pending.delete(msg.id)
        p.resolve(msg)
      })
      worker.addEventListener('error', () => {
        clearTimeout(timer)
        this.stop(SQL_CRASH_ERROR)
        reject(new Error(SQL_CRASH_ERROR))
      })
    })
    return this.ready
  }

  private async call(req: Unsent<SqlRequest>): Promise<SqlResponse> {
    await this.start()
    const id = this.nextId++
    return new Promise<SqlResponse>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        this.stop()
        resolve({ id, op: 'error', error: SQL_TIMEOUT_ERROR })
      }, this.limits.timeoutMs)
      this.pending.set(id, { resolve, timer })
      this.worker!.postMessage({ ...req, id })
    })
  }

  async run(sql: string, params?: SqlParams): Promise<SqlResult> {
    try {
      const res = await this.call({ op: 'run', sql, ...(params !== undefined ? { params } : {}) })
      return res.op === 'run'
        ? res.result
        : { ok: false, error: res.op === 'error' ? res.error : 'unexpected answer' }
    } catch (err) {
      return { ok: false, error: String((err as Error)?.message ?? err) }
    }
  }

  async tables(): Promise<SqlTable[] | { error: string }> {
    try {
      const res = await this.call({ op: 'tables' })
      return res.op === 'tables'
        ? res.tables
        : { error: res.op === 'error' ? res.error : 'unexpected answer' }
    } catch (err) {
      return { error: String((err as Error)?.message ?? err) }
    }
  }

  async load(input: {
    table: string
    format: LoadFormat
    text: string
    replace: boolean
  }): Promise<SqlLoadResult> {
    try {
      const res = await this.call({ op: 'load', ...input })
      return res.op === 'load'
        ? res.result
        : { ok: false, error: res.op === 'error' ? res.error : 'unexpected answer' }
    } catch (err) {
      return { ok: false, error: String((err as Error)?.message ?? err) }
    }
  }

  /** End the database: the worker is terminated, every waiting call answered with `reason`. */
  stop(reason = SQL_CRASH_ERROR): void {
    this.worker?.terminate()
    this.worker = undefined
    this.ready = undefined
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer)
      p.resolve({ id, op: 'error', error: reason })
    }
    this.pending.clear()
  }
}

/** The databases of the runs going on: one per run id, ended when the run ends (`closeAll`). */
export class SqlSessions {
  private readonly sessions = new Map<string, SqlSession>()
  private readonly makeWorker: () => SqlWorkerLike

  constructor(makeWorker: () => SqlWorkerLike) {
    this.makeWorker = makeWorker
  }

  of(runId: string): SqlSession {
    let session = this.sessions.get(runId)
    if (!session) {
      session = new SqlSession(this.makeWorker)
      this.sessions.set(runId, session)
    }
    return session
  }

  /** The database of one run goes with it; the other runs' stay. */
  close(runId: string): void {
    this.sessions.get(runId)?.stop('The task ended.')
    this.sessions.delete(runId)
  }

  closeAll(): void {
    for (const runId of [...this.sessions.keys()]) this.close(runId)
  }

  get size(): number {
    return this.sessions.size
  }
}
