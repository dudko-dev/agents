// Firebase Functions (2nd gen): the same two handlers as the Cloud Run services, exported as HTTP
// functions. `build` bundles this file (and swarm-shared) into dist/functions, which firebase.json
// names as the functions' source.
//
//   gateway   the HTTP API. Public (the bearer token is its lock). Event streams work - a 2nd gen
//             function streams its response - for as long as the function's timeout (an hour at
//             most); clients reconnect with Last-Event-ID.
//   worker    Cloud Tasks' target. NOT public for the IAM check (`invoker: 'private'`: only the
//             tasks' service account may invoke it), and every request is checked again here
//             (the OIDC token's audience and email).
//
// The configuration is read from the function's environment on its first request (functions/.env,
// Secret Manager through `secrets`), not when the module loads: `firebase deploy` loads it to list
// the functions, with no configuration at all.
import { onRequest } from 'firebase-functions/v2/https'
import { gatewayConfig, logLevelOf, workerConfig } from './config.ts'
import { createGatewayApp } from './gateway-main.ts'
import { nodeHandler, type NodeHandler } from './http-adapter.ts'
import { createLogger, errorMessage, type ILogger } from './log.ts'
import { createWorkerApp } from './worker-main.ts'

// The secrets the functions read (Secret Manager; `firebase functions:secrets:set <NAME>`).
const GATEWAY_SECRETS = ['GATEWAY_TOKENS']
const WORKER_SECRETS = ['AGENT_API_KEY']

const logOf = (role: string): ILogger => {
  let level: ReturnType<typeof logLevelOf> = 'info'
  try {
    level = logLevelOf(process.env)
  } catch {
    // Reported with the rest of the configuration.
  }
  return createLogger(level, { app: 'swarm-gcp', role })
}

// Built on the first request, once per instance. A configuration that cannot be read answers 503
// with one word; the log has the rest.
const lazy = (role: string, make: (log: ILogger) => NodeHandler): NodeHandler => {
  let handle: NodeHandler | undefined
  return (req, res) => {
    if (!handle) {
      const log = logOf(role)
      try {
        handle = make(log)
      } catch (err) {
        log.error('cannot start: the configuration is wrong', { error: errorMessage(err) })
        res.writeHead(503, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ error: { code: 'unavailable', message: 'misconfigured' } }))
        return
      }
    }
    handle(req, res)
  }
}

const gatewayHandle = lazy('gateway', (log) => {
  const app = createGatewayApp(gatewayConfig(process.env), log)
  process.once('SIGTERM', () => app.handler.closeStreams())
  return nodeHandler(app.handler, log)
})

const workerHandle = lazy('worker', (log) => {
  const app = createWorkerApp(workerConfig(process.env), log)
  process.once('SIGTERM', () => void app.stop(8000))
  return nodeHandler(app.handler, log)
})

export const gateway = onRequest(
  {
    // An event stream is one request: the longest a function may run.
    timeoutSeconds: 3600,
    // Streams are cheap and many: one instance serves a few hundred (SSE_MAX_CONNECTIONS).
    concurrency: 250,
    memory: '512MiB',
    secrets: GATEWAY_SECRETS,
    invoker: 'public',
  },
  (req, res) => gatewayHandle(req, res),
)

export const worker = onRequest(
  {
    // An attempt is one request. Cloud Tasks itself gives one 30 minutes.
    timeoutSeconds: 1800,
    // Attempts are few and heavy (WORKER_MAX_CONCURRENT_TURNS, 10 by default - the worker itself
    // refuses more), and the control tasks and the sweep come to the same function: 10 more
    // request slots for them, or they would wait behind attempts of up to 30 minutes.
    concurrency: 20,
    memory: '1GiB',
    // CPU is given to a 2nd gen function only while a request is open - an attempt's is.
    secrets: WORKER_SECRETS,
    invoker: 'private',
  },
  (req, res) => workerHandle(req, res),
)
