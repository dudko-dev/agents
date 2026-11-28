// The `worker` role: Cloud Tasks' target (worker.ts) on a node:http server.
import type { Server } from 'node:http'
import type { ILogger } from 'swarm-shared'
import type { IWorkerConfig } from './config.ts'
import { listen, nodeHandler } from './http-adapter.ts'
import { platformOf, stepDepsOf, type IPlatform } from './runtime.ts'
import { createTaskVerifier } from './task-auth.ts'
import { createWorkerHandler, type IWorkerHandler } from './worker.ts'

export interface IWorkerApp {
  handler: IWorkerHandler
  platform: IPlatform
  // Tell the attempts to give their runs up, and wait for them (at most `graceMs`).
  stop: (graceMs: number) => Promise<void>
  close: () => Promise<void>
}

// The worker without its server: what a Firebase function serves too.
export const createWorkerApp = (cfg: IWorkerConfig, log: ILogger): IWorkerApp => {
  const platform = platformOf(cfg.platform, log)
  const shutdown = new AbortController()
  const steps = stepDepsOf(cfg, platform.swarm, log)
  const handler = createWorkerHandler({
    swarm: platform.swarm,
    verify: createTaskVerifier(cfg.platform.tasks.auth),
    steps: () => steps,
    shutdown: shutdown.signal,
    maxConcurrentTurns: cfg.maxConcurrentTurns,
    log,
  })
  return {
    handler,
    platform,
    stop: async (graceMs) => {
      shutdown.abort()
      await Promise.race([
        handler.idle(),
        new Promise<void>((resolve) => setTimeout(resolve, graceMs).unref()),
      ])
    },
    close: async () => {
      await platform.db.terminate().catch(() => {})
    },
  }
}

export interface IRunningWorker {
  server: Server
  app: IWorkerApp
  port: number
  close: () => Promise<void>
}

export const startWorker = async (cfg: IWorkerConfig, log: ILogger): Promise<IRunningWorker> => {
  const app = createWorkerApp(cfg, log)
  const server = await listen(nodeHandler(app.handler, log), cfg.host, cfg.port)
  // An attempt's request is open for as long as the attempt runs.
  server.requestTimeout = 0
  const address = server.address()
  const port = address && typeof address === 'object' ? address.port : cfg.port
  log.info('worker listening', {
    host: cfg.host,
    port,
    auth: cfg.platform.tasks.auth.mode,
    maxConcurrentTurns: cfg.maxConcurrentTurns,
  })
  return {
    server,
    app,
    port,
    close: async () => {
      const closed = new Promise<void>((resolve) => server.close(() => resolve()))
      await app.stop(cfg.shutdownGraceMs)
      server.closeIdleConnections()
      await Promise.race([closed, new Promise<void>((r) => setTimeout(r, 1000).unref())])
      await app.close()
    },
  }
}
