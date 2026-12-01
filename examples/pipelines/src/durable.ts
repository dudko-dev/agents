// The Durable Objects - thin: the logic is in host.ts / run.ts / catalog.ts, which run in Node
// tests. `RunDO`: one per run (`idFromName(runId)`), the run's single writer. `CatalogDO`: ONE
// (`idFromName('catalog')`), the pipelines, their versions and the run index.
import { DurableObject } from 'cloudflare:workers'
import { CatalogCore } from './catalog.ts'
import type { Env } from './env.ts'
import { RUN_RPC_METHODS, RunHost } from './host.ts'
import { configOf } from './runtime.ts'
import type { ISql } from './sql.ts'

const storageOf = (ctx: DurableObjectState) => ({
  sql: ctx.storage.sql as unknown as ISql,
  transactionSync: <T>(fn: () => T): T => ctx.storage.transactionSync(fn),
})

export const catalogOf = (env: Env) => env.CATALOG.get(env.CATALOG.idFromName('catalog'))

export class RunDO extends DurableObject<Env> {
  private readonly host: RunHost

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.host = new RunHost({
      storage: storageOf(ctx),
      indexRun: (run) => catalogOf(env).indexRun(run),
      waitUntil: (p) => ctx.waitUntil(p),
      keepAliveMs: () => configOf(env).sseKeepAliveMs,
    })
  }

  override async fetch(request: Request): Promise<Response> {
    return this.host.fetch(request)
  }
}

type RunMethods = Pick<RunHost, (typeof RUN_RPC_METHODS)[number]>
export interface RunDO extends RunMethods {}

// The allowlist - and only it - on the prototype (what workerd exposes over RPC).
for (const name of RUN_RPC_METHODS) {
  Object.defineProperty(RunDO.prototype, name, {
    value: function (
      this: { host: Record<string, (...args: unknown[]) => unknown> },
      ...args: unknown[]
    ) {
      return this.host[name]!(...args)
    },
  })
}

export class CatalogDO extends DurableObject<Env> {
  private readonly core: CatalogCore

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.core = new CatalogCore(storageOf(ctx))
  }

  async save(doc: Parameters<CatalogCore['save']>[0]) {
    return this.core.save(doc)
  }
  async list() {
    return this.core.list()
  }
  async pipeline(name: string) {
    return this.core.pipeline(name)
  }
  async version(name: string, version: number) {
    return this.core.version(name, version)
  }
  async indexRun(run: Parameters<CatalogCore['indexRun']>[0]) {
    this.core.indexRun(run)
  }
  async runs(o: { pipeline?: string; limit: number }) {
    return this.core.runs(o)
  }
}
