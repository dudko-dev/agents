// The Lambda entry of the gateway: `handler` behind a Function URL in RESPONSE_STREAM mode
// (lambda-url.ts). The same app as the container's (gateway-main.ts).
import type { Writable } from 'node:stream'
import { gatewayConfig, logLevelOf } from './config.ts'
import { createGatewayApp } from './gateway-main.ts'
import {
  createUrlHandler,
  type IUrlContext,
  type IUrlEvent,
  type ResponseStreamFrom,
} from './lambda-url.ts'
import { createLogger, errorMessage } from './log.ts'
import { environment } from './runtime.ts'

// What the Node.js runtime provides to a streaming function.
declare const awslambda: {
  streamifyResponse: (
    fn: (event: IUrlEvent, responseStream: Writable, context: IUrlContext) => Promise<void>,
  ) => unknown
  HttpResponseStream: { from: ResponseStreamFrom }
}

let level: ReturnType<typeof logLevelOf> = 'info'
try {
  level = logLevelOf(process.env)
} catch {
  // Reported with the rest of the configuration.
}
const log = createLogger(level, { app: 'swarm-aws', role: 'gateway' })

type UrlHandler = ReturnType<typeof createUrlHandler>

const build = async (): Promise<UrlHandler> => {
  const app = createGatewayApp(gatewayConfig(await environment(process.env)), log)
  return createUrlHandler({
    fetch: (request) => app.handler.fetch(request),
    from: awslambda.HttpResponseStream.from,
    closeStreams: () => app.handler.closeStreams(),
  })
}

let ready: Promise<UrlHandler> | undefined

export const handler = awslambda.streamifyResponse(async (event, responseStream, context) => {
  ready ??= build().catch((err) => {
    log.error('cannot start', { error: errorMessage(err) })
    ready = undefined
    throw new Error('the gateway is misconfigured')
  })
  await (
    await ready
  )(event, responseStream, context)
})
