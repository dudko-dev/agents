// The Lambda entry of the worker: `handler` is what an SQS event source mapping invokes (the
// turns queue's function and the control queue's are the same code - two functions, so that each
// has a concurrency of its own). Built once per execution environment (a cold start): the
// configuration, the secrets Secrets Manager holds, the clients.
import type { Context, SQSBatchResponse, SQSEvent } from 'aws-lambda'
import { logLevelOf, workerConfig } from './config.ts'
import { createSqsHandler, type SqsHandler } from './lambda.ts'
import { createLogger, errorMessage } from './log.ts'
import { environment } from './runtime.ts'
import { createWorkerApp } from './worker-main.ts'

let level: ReturnType<typeof logLevelOf> = 'info'
try {
  level = logLevelOf(process.env)
} catch {
  // Reported with the rest of the configuration.
}
const log = createLogger(level, { app: 'swarm-aws', role: 'worker' })

const build = async (): Promise<SqsHandler> => {
  const cfg = workerConfig(await environment(process.env))
  const app = createWorkerApp(cfg, log)
  return createSqsHandler({
    worker: app.worker,
    sqs: app.platform.sqs,
    urls: cfg.platform.queues,
    log,
  })
}

// A configuration that cannot be read fails every invocation (the messages come back, and end
// in the dead-letter queue if it is never fixed) - with the reason in the log, once per start.
let ready: Promise<SqsHandler> | undefined

export const handler = async (event: SQSEvent, context: Context): Promise<SQSBatchResponse> => {
  ready ??= build().catch((err) => {
    log.error('cannot start', { error: errorMessage(err) })
    ready = undefined
    throw new Error('the worker is misconfigured')
  })
  return (await ready)(event, context)
}
