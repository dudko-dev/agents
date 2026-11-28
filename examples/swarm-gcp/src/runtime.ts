// What a process of either role is made of, from its configuration: the Firestore paths, the
// Cloud Tasks client, the swarm (host.ts), and - the worker - what an attempt runs with.
import { GoogleAuth } from 'google-auth-library'
import type { ILogger } from 'swarm-shared'
import type { IPlatformConfig, IWorkerConfig } from './config.ts'
import { createFirestore, pathsOf, type Firestore, type IPaths } from './firestore.ts'
import { Swarm } from './host.ts'
import type { IStepDeps } from './steps.ts'
import { createCloudTasks, type ITaskQueue } from './tasks.ts'

const CLOUD_PLATFORM = 'https://www.googleapis.com/auth/cloud-platform'

export const taskQueueOf = (cfg: IPlatformConfig): ITaskQueue => {
  // On Google Cloud: an access token of the service's own account (the metadata server), cached
  // and refreshed by the library. Against a local stand-in: none.
  let auth: GoogleAuth | undefined
  const accessToken = async (): Promise<string> => {
    auth ??= new GoogleAuth({ scopes: [CLOUD_PLATFORM] })
    const token = await auth.getAccessToken()
    if (!token) throw new Error('no access token for the Cloud Tasks API')
    return token
  }
  return createCloudTasks({
    projectId: cfg.projectId,
    location: cfg.tasks.location,
    queues: cfg.tasks.queues,
    workerUrl: cfg.tasks.workerUrl,
    auth:
      cfg.tasks.auth.mode === 'oidc'
        ? {
            mode: 'oidc',
            serviceAccountEmail: cfg.tasks.auth.serviceAccountEmail,
            audience: cfg.tasks.auth.audience,
          }
        : cfg.tasks.auth,
    attemptDeadlineMs: cfg.tasks.attemptDeadlineMs,
    ...(cfg.tasks.endpoint ? { endpoint: cfg.tasks.endpoint } : { accessToken }),
  })
}

export interface IPlatform {
  db: Firestore
  paths: IPaths
  queue: ITaskQueue
  swarm: Swarm
}

export const platformOf = (cfg: IPlatformConfig, log: ILogger): IPlatform => {
  const db = createFirestore({
    projectId: cfg.projectId,
    ...(cfg.databaseId ? { databaseId: cfg.databaseId } : {}),
  })
  const paths = pathsOf({ db, prefix: cfg.prefix })
  const queue = taskQueueOf(cfg)
  const swarm = new Swarm({
    paths,
    queue,
    eventMaxBytes: cfg.eventMaxBytes,
    leaseTtlMs: cfg.leaseTtlMs,
    log,
  })
  return { db, paths, queue, swarm }
}

export const stepDepsOf = (cfg: IWorkerConfig, swarm: Swarm, log: ILogger): IStepDeps => ({
  port: (sessionId) => swarm.port(sessionId),
  take: (bucket, cost, bucketCfg) => swarm.take(bucket, cost, bucketCfg),
  setup: cfg.setup,
  runtime: cfg.runtime,
  log: (level, message, fields) => log[level](message, fields),
})
