// The catalog, in ONE Durable Object (`catalog`): the pipelines, every version of each (a saved
// document is never changed: a save is the next version), and the index of runs (what a listing
// shows; the run's own object is the truth about it). Pure but for the storage and the clock: the
// unit tests drive it over node:sqlite.
import type { PipelineDocument } from '@dudko.dev/agent-web-ui/pipeline-format'
import type { IRunRecord, RunOrigin, RunStatus } from './run.ts'
import type { IStorage } from './sql.ts'

export interface IPipelineSummary {
  name: string
  title?: string
  description?: string
  latestVersion: number
  createdAt: number
  updatedAt: number
}

interface IPipelineRow {
  name: string
  title: string | null
  description: string | null
  latest: number
  created_at: number
  updated_at: number
}

const summaryOf = (r: IPipelineRow): IPipelineSummary => ({
  name: r.name,
  ...(r.title !== null ? { title: r.title } : {}),
  ...(r.description !== null ? { description: r.description } : {}),
  latestVersion: Number(r.latest),
  createdAt: Number(r.created_at),
  updatedAt: Number(r.updated_at),
})

export interface IVersionSummary {
  version: number
  createdAt: number
  title?: string
  nodes: number
}

export interface IRunSummary {
  runId: string
  pipeline: string
  version: number
  status: RunStatus
  attempt: number
  createdAt: number
  updatedAt: number
  endedAt?: number
  error?: string
  failedNode?: { nodeId: string; visit: number }
  origin?: RunOrigin
  // Human steps waiting for a person now.
  waiting?: number
}

// The versions one pipeline may have, and the pipelines one executor keeps: an example's bounds.
export const MAX_VERSIONS = 1000
export const MAX_PIPELINES = 1000

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS pipelines (name TEXT PRIMARY KEY, title TEXT, description TEXT,
     latest INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS versions (name TEXT NOT NULL, version INTEGER NOT NULL,
     document TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (name, version))`,
  `CREATE TABLE IF NOT EXISTS runs (run_id TEXT PRIMARY KEY, pipeline TEXT NOT NULL,
     version INTEGER NOT NULL, status TEXT NOT NULL, attempt INTEGER NOT NULL,
     created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, ended_at INTEGER, error TEXT,
     failed_node TEXT)`,
  `CREATE INDEX IF NOT EXISTS runs_by_pipeline ON runs (pipeline, created_at)`,
  `CREATE INDEX IF NOT EXISTS runs_by_time ON runs (created_at)`,
]

export class CatalogCore {
  private readonly storage: IStorage
  private readonly now: () => number
  private ready = false

  constructor(storage: IStorage, now: () => number = Date.now) {
    this.storage = storage
    this.now = now
  }

  private get sql() {
    if (!this.ready) {
      for (const s of SCHEMA) this.storage.sql.exec(s)
      // Added with the triggers and the human step: a catalog made before them gets the columns.
      for (const col of ['origin TEXT', 'waiting INTEGER']) {
        try {
          this.storage.sql.exec(`ALTER TABLE runs ADD COLUMN ${col}`)
        } catch {
          // there already
        }
      }
      this.ready = true
    }
    return this.storage.sql
  }

  // A valid document becomes the next version of its pipeline (a new pipeline at version 1).
  save(
    doc: PipelineDocument,
  ): { ok: true; version: number; created: boolean } | { ok: false; message: string } {
    return this.storage.transactionSync(() => {
      const at = this.now()
      const row = this.sql
        .exec<{ latest: number }>('SELECT latest FROM pipelines WHERE name = ?', doc.name)
        .toArray()[0]
      if (!row) {
        const count = this.sql.exec<{ n: number }>('SELECT count(*) AS n FROM pipelines').one().n
        if (Number(count) >= MAX_PIPELINES)
          return { ok: false as const, message: `at most ${MAX_PIPELINES} pipelines` }
      } else if (Number(row.latest) >= MAX_VERSIONS) {
        return { ok: false as const, message: `at most ${MAX_VERSIONS} versions of a pipeline` }
      }
      const version = row ? Number(row.latest) + 1 : 1
      this.sql.exec(
        'INSERT INTO versions (name, version, document, created_at) VALUES (?, ?, ?, ?)',
        doc.name,
        version,
        JSON.stringify(doc),
        at,
      )
      if (row) {
        this.sql.exec(
          'UPDATE pipelines SET latest = ?, title = ?, description = ?, updated_at = ? WHERE name = ?',
          version,
          doc.title ?? null,
          doc.description ?? null,
          at,
          doc.name,
        )
      } else {
        this.sql.exec(
          'INSERT INTO pipelines (name, title, description, latest, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
          doc.name,
          doc.title ?? null,
          doc.description ?? null,
          version,
          at,
          at,
        )
      }
      return { ok: true as const, version, created: !row }
    })
  }

  list(): IPipelineSummary[] {
    return this.sql
      .exec<IPipelineRow>('SELECT * FROM pipelines ORDER BY updated_at DESC, name')
      .toArray()
      .map(summaryOf)
  }

  latestVersion(name: string): number | undefined {
    const r = this.sql
      .exec<{ latest: number }>('SELECT latest FROM pipelines WHERE name = ?', name)
      .toArray()[0]
    return r ? Number(r.latest) : undefined
  }

  pipeline(name: string): (IPipelineSummary & { versions: IVersionSummary[] }) | undefined {
    const p = this.sql
      .exec<IPipelineRow>('SELECT * FROM pipelines WHERE name = ?', name)
      .toArray()[0]
    if (!p) return undefined
    // The two fields a listing shows are read in the database: no document leaves it.
    const versions = this.sql
      .exec<{ version: number; created_at: number; title: string | null; nodes: number }>(
        `SELECT version, created_at, json_extract(document, '$.title') AS title,
           json_array_length(document, '$.nodes') AS nodes
         FROM versions WHERE name = ? ORDER BY version DESC`,
        name,
      )
      .toArray()
      .map((r) => ({
        version: Number(r.version),
        createdAt: Number(r.created_at),
        ...(r.title !== null ? { title: r.title } : {}),
        nodes: Number(r.nodes),
      }))
    return { ...summaryOf(p), versions }
  }

  version(name: string, version: number): PipelineDocument | undefined {
    const r = this.sql
      .exec<{
        document: string
      }>('SELECT document FROM versions WHERE name = ? AND version = ?', name, version)
      .toArray()[0]
    return r ? (JSON.parse(r.document) as PipelineDocument) : undefined
  }

  // The run index: written when a run starts and whenever its object reports a change.
  indexRun(run: IRunRecord): void {
    this.sql.exec(
      `INSERT INTO runs (run_id, pipeline, version, status, attempt, created_at, updated_at, ended_at, error, failed_node, origin, waiting)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(run_id) DO UPDATE SET status = excluded.status, attempt = excluded.attempt,
         updated_at = excluded.updated_at, ended_at = excluded.ended_at, error = excluded.error,
         failed_node = excluded.failed_node, origin = excluded.origin, waiting = excluded.waiting
       WHERE excluded.updated_at >= runs.updated_at`,
      run.runId,
      run.pipeline,
      run.version,
      run.status,
      run.attempt,
      run.createdAt,
      run.updatedAt,
      run.endedAt ?? null,
      run.error ?? null,
      run.failedNode ? JSON.stringify(run.failedNode) : null,
      JSON.stringify(run.origin ?? { kind: 'api' }),
      run.waiting ?? 0,
    )
  }

  runs(o: { pipeline?: string; limit: number; waiting?: boolean }): IRunSummary[] {
    const rows = (
      o.waiting
        ? this.sql.exec<Record<string, string | number | null>>(
            `SELECT * FROM runs WHERE waiting > 0 AND status IN ('running', 'cancelling') ORDER BY created_at DESC LIMIT ?`,
            o.limit,
          )
        : o.pipeline
          ? this.sql.exec<Record<string, string | number | null>>(
              'SELECT * FROM runs WHERE pipeline = ? ORDER BY created_at DESC LIMIT ?',
              o.pipeline,
              o.limit,
            )
          : this.sql.exec<Record<string, string | number | null>>(
              'SELECT * FROM runs ORDER BY created_at DESC LIMIT ?',
              o.limit,
            )
    ).toArray()
    return rows.map((r) => ({
      runId: String(r.run_id),
      pipeline: String(r.pipeline),
      version: Number(r.version),
      status: r.status as RunStatus,
      attempt: Number(r.attempt),
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
      ...(r.ended_at !== null ? { endedAt: Number(r.ended_at) } : {}),
      ...(r.error !== null ? { error: String(r.error) } : {}),
      ...(r.failed_node !== null
        ? { failedNode: JSON.parse(String(r.failed_node)) as IRunSummary['failedNode'] }
        : {}),
      ...(r.origin ? { origin: JSON.parse(String(r.origin)) as RunOrigin } : {}),
      ...(Number(r.waiting) > 0 ? { waiting: Number(r.waiting) } : {}),
    }))
  }
}
