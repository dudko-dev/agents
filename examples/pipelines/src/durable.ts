// The Durable Objects - thin: the logic is in host.ts / run.ts / catalog.ts / triggers.ts /
// scheduler.ts, which run in Node tests. `RunDO`: one per run (`idFromName(runId)`), the run's
// single writer. `CatalogDO`: ONE (`idFromName('catalog')`), the pipelines, their versions and the
// run index. `TriggersDO`: ONE (`idFromName('triggers')`), the triggers, their fires, the hooks'
// rate buckets - and the ALARM that fires the due schedules.
import { DurableObject } from 'cloudflare:workers'
import { CatalogCore } from './catalog.ts'
import type { Env } from './env.ts'
import { RUN_RPC_METHODS, RunHost } from './host.ts'
import { catalogOf, runPortOf, startDepsOf } from './ports.ts'
import { configOf, logOf } from './runtime.ts'
import { fireDue } from './scheduler.ts'
import type { ISql } from './sql.ts'
import { createRunStarter } from './start.ts'
import { TriggersCore, type IFire, type ITriggerInit, type ITriggerLimits } from './triggers.ts'

const storageOf = (ctx: DurableObjectState) => ({
  sql: ctx.storage.sql as unknown as ISql,
  transactionSync: <T>(fn: () => T): T => ctx.storage.transactionSync(fn),
})

export { catalogOf }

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
  async latestVersion(name: string) {
    return this.core.latestVersion(name)
  }
  async version(name: string, version: number) {
    return this.core.version(name, version)
  }
  async indexRun(run: Parameters<CatalogCore['indexRun']>[0]) {
    this.core.indexRun(run)
  }
  async runs(o: { pipeline?: string; limit: number; waiting?: boolean }) {
    return this.core.runs(o)
  }
}

const OVER = ['done', 'failed', 'cancelled']

export class TriggersDO extends DurableObject<Env> {
  private readonly core: TriggersCore

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.core = new TriggersCore(storageOf(ctx))
  }

  // The alarm: set to the next slot of a schedule that is not paused (none: no alarm).
  private async rearm(): Promise<void> {
    const next = this.core.nextAlarm()
    if (next === undefined) await this.ctx.storage.deleteAlarm()
    else await this.ctx.storage.setAlarm(next)
  }

  async create(init: ITriggerInit, limits: ITriggerLimits) {
    const r = this.core.create(init, limits)
    if (r.ok) await this.rearm()
    return r
  }
  async list() {
    return this.core.list()
  }
  async get(name: string) {
    return this.core.get(name)
  }
  async remove(name: string) {
    const r = this.core.remove(name)
    await this.rearm()
    return r
  }
  async setPaused(name: string, paused: boolean) {
    const r = this.core.setPaused(name, paused)
    await this.rearm()
    return r
  }
  async hookTake(name: string, perMinute: number) {
    return this.core.hookTake(name, perMinute)
  }
  async recordFire(name: string, fire: IFire) {
    this.core.recordFire(name, fire)
  }

  override async alarm(): Promise<void> {
    const starter = createRunStarter(startDepsOf(this.env))
    const runs = runPortOf(this.env)
    try {
      await fireDue(
        {
          due: async (now) => this.core.due(now),
          recordFire: async (name, fire) => this.core.recordFire(name, fire),
          runActive: async (runId) => {
            const v = await runs(runId).view()
            return Boolean(v && !OVER.includes(v.run.status))
          },
          start: (req) => starter.start(req),
          log: logOf(this.env),
        },
        Date.now(),
      )
    } finally {
      await this.rearm()
    }
  }
}
