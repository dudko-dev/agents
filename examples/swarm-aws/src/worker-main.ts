// The `worker` role: the queues' consumer. As a container it polls them itself (`startWorker`:
// poller.ts); as Lambda functions the event source mappings do, and lambda-worker.ts hands their
// batches to the same worker (lambda.ts).
import type { ILogger } from 'swarm-shared'
import type { IWorkerConfig } from './config.ts'
import { startPoller, type IPoller } from './poller.ts'
import { platformOf, stepDepsOf, type IPlatform } from './runtime.ts'
import { createWorker, type IWorker } from './worker.ts'

export interface IWorkerApp {
  worker: IWorker
  platform: IPlatform
  // Tell the attempts to give their runs up (a shutdown).
  shutdown: AbortController
  close: () => void
}

// The worker without its consumer: what a Lambda function serves too.
export const createWorkerApp = (cfg: IWorkerConfig, log: ILogger): IWorkerApp => {
  const platform = platformOf(cfg.platform, log)
  const shutdown = new AbortController()
  const steps = stepDepsOf(cfg, platform.swarm, log)
  const worker = createWorker({
    swarm: platform.swarm,
    steps: () => steps,
    shutdown: shutdown.signal,
    maxConcurrentTurns: cfg.maxConcurrentTurns,
    retryBaseMs: cfg.retryBaseMs,
    log,
  })
  return { worker, platform, shutdown, close: () => platform.close() }
}

export interface IRunningWorker {
  app: IWorkerApp
  poller: IPoller
  close: () => Promise<void>
}

export const startWorker = async (cfg: IWorkerConfig, log: ILogger): Promise<IRunningWorker> => {
  const app = createWorkerApp(cfg, log)
  const poller = startPoller({
    sqs: app.platform.sqs,
    urls: cfg.platform.queues,
    worker: app.worker,
    slots: { turns: cfg.maxConcurrentTurns, control: cfg.controlConcurrency },
    waitSeconds: cfg.waitSeconds,
    visibilitySeconds: cfg.visibilitySeconds,
    log,
  })
  return {
    app,
    poller,
    close: async () => {
      // The attempts give their runs up; their messages go back to the queue at once.
      app.shutdown.abort()
      await poller.stop(cfg.shutdownGraceMs)
      app.close()
    },
  }
}
