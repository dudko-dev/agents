// The `gateway` role: swarm-shared's HTTP API over DynamoDB (backend.ts) and SQS, the event
// streams by polling the log (feed.ts). Stateless: any number of instances. As a container
// (`startGateway`: node:http, behind a load balancer) or as a Lambda function with a streaming
// Function URL (lambda-gateway.ts) - the same app.
import type { Server } from 'node:http'
import { createGatewayHandler, type IGatewayHandler, type ILogger } from 'swarm-shared'
import { createDynamoBackend } from './backend.ts'
import type { IGatewayConfig } from './config.ts'
import { dynamoFeed, type IPollingFeed } from './feed.ts'
import { listen, nodeHandler } from './http-adapter.ts'
import { platformOf, type IPlatform } from './runtime.ts'

export interface IGatewayApp {
  handler: IGatewayHandler
  feed: IPollingFeed
  platform: IPlatform
  close: () => Promise<void>
}

// The gateway without its server: what the Lambda function serves too.
export const createGatewayApp = (cfg: IGatewayConfig, log: ILogger): IGatewayApp => {
  const platform = platformOf(cfg.platform, log)
  const feed = dynamoFeed(
    platform.paths,
    { pollMs: cfg.ssePollMs, idleMs: cfg.ssePollIdleMs },
    (message, fields) => log.warn(message, fields),
  )
  const handler = createGatewayHandler({
    config: cfg,
    backend: createDynamoBackend({
      swarm: platform.swarm,
      session: cfg.session,
      retentionMs: cfg.retentionMs,
      createPerMinute: cfg.createPerMinute,
      log,
    }),
    feed,
    log,
    storeName: 'dynamodb',
  })
  return {
    handler,
    feed,
    platform,
    close: async () => {
      handler.closeStreams()
      feed.close()
      platform.close()
    },
  }
}

export interface IRunningGateway {
  server: Server
  app: IGatewayApp
  port: number
  close: () => Promise<void>
}

export const startGateway = async (cfg: IGatewayConfig, log: ILogger): Promise<IRunningGateway> => {
  const app = createGatewayApp(cfg, log)
  const server = await listen(nodeHandler(app.handler, log), cfg.host, cfg.port)
  const address = server.address()
  const port = address && typeof address === 'object' ? address.port : cfg.port
  log.info('gateway listening', { host: cfg.host, port, auth: cfg.auth.mode })
  return {
    server,
    app,
    port,
    close: async () => {
      const closed = new Promise<void>((resolve) => server.close(() => resolve()))
      app.handler.closeStreams()
      server.closeIdleConnections()
      await closed
      await app.close()
    },
  }
}
