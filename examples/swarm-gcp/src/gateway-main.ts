// The `gateway` role: swarm-shared's HTTP API over Firestore (backend.ts) and Cloud Tasks, the
// event streams from Firestore listeners (feed.ts). Stateless: any number of instances.
import type { Server } from 'node:http'
import { createGatewayHandler, type IGatewayHandler, type ILogger } from 'swarm-shared'
import { createFirestoreBackend } from './backend.ts'
import type { IGatewayConfig } from './config.ts'
import { firestoreFeed, type IFirestoreFeed } from './feed.ts'
import { listen, nodeHandler } from './http-adapter.ts'
import { platformOf, type IPlatform } from './runtime.ts'

export interface IGatewayApp {
  handler: IGatewayHandler
  feed: IFirestoreFeed
  platform: IPlatform
  close: () => Promise<void>
}

// The gateway without its server: what a Firebase function serves too.
export const createGatewayApp = (cfg: IGatewayConfig, log: ILogger): IGatewayApp => {
  const platform = platformOf(cfg.platform, log)
  const feed = firestoreFeed(platform.paths, (message, fields) => log.warn(message, fields))
  const handler = createGatewayHandler({
    config: cfg,
    backend: createFirestoreBackend({
      swarm: platform.swarm,
      session: cfg.session,
      retentionMs: cfg.retentionMs,
      createPerMinute: cfg.createPerMinute,
      log,
    }),
    feed,
    log,
    storeName: 'firestore',
  })
  return {
    handler,
    feed,
    platform,
    close: async () => {
      handler.closeStreams()
      feed.close()
      await platform.db.terminate().catch(() => {})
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
