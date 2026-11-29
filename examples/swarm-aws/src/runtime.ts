// What a process of either role is made of, from its configuration: the DynamoDB keys, the SQS
// client, the swarm (host.ts), and - the worker - what an attempt runs with.
import type { ILogger } from 'swarm-shared'
import { localMode, type IPlatformConfig, type IWorkerConfig } from './config.ts'
import { createDynamo, pathsOf, type IDb, type IPaths } from './dynamo.ts'
import { str, type Env } from './env.ts'
import { Swarm } from './host.ts'
import { createSqsClient, createSqsQueue, type ITaskQueue, type SQSClient } from './queue.ts'
import { needsSecrets, resolveSecrets, secretsManagerFetch } from './secrets.ts'
import type { IStepDeps } from './steps.ts'

export interface IPlatform {
  db: IDb
  paths: IPaths
  sqs: SQSClient
  queue: ITaskQueue
  swarm: Swarm
  close: () => void
}

export const platformOf = (cfg: IPlatformConfig, log: ILogger): IPlatform => {
  const db = createDynamo({
    region: cfg.region,
    table: cfg.table,
    ...(cfg.dynamoEndpoint ? { endpoint: cfg.dynamoEndpoint } : {}),
  })
  const paths = pathsOf(db)
  const sqs = createSqsClient({
    region: cfg.region,
    ...(cfg.sqsEndpoint ? { endpoint: cfg.sqsEndpoint } : {}),
  })
  const queue = createSqsQueue({ client: sqs, urls: cfg.queues })
  const swarm = new Swarm({
    paths,
    queue,
    eventMaxBytes: cfg.eventMaxBytes,
    leaseTtlMs: cfg.leaseTtlMs,
    log,
  })
  return {
    db,
    paths,
    sqs,
    queue,
    swarm,
    close: () => {
      db.client.destroy()
      sqs.destroy()
    },
  }
}

export const stepDepsOf = (cfg: IWorkerConfig, swarm: Swarm, log: ILogger): IStepDeps => ({
  port: (sessionId) => swarm.port(sessionId),
  take: (bucket, cost, bucketCfg) => swarm.take(bucket, cost, bucketCfg),
  setup: cfg.setup,
  runtime: cfg.runtime,
  log: (level, message, fields) => log[level](message, fields),
})

// The environment a role is configured from: the process's, with the secrets Secrets Manager
// holds read in (secrets.ts). No call is made unless a `<NAME>_SECRET_ID` asks for one.
export const environment = async (env: Env): Promise<Env> => {
  if (!needsSecrets(env)) return env
  const local = localMode(env)
  const region = str(env, 'AWS_REGION') ?? str(env, 'AWS_DEFAULT_REGION') ?? ''
  return resolveSecrets(env, local ? async () => undefined : secretsManagerFetch(region), local)
}
