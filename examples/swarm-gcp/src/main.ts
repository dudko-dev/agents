// The container's entry (Cloud Run): the role is the argument.
//
//   node src/main.ts gateway   the HTTP API (swarm-shared's handler) on PORT / GATEWAY_PORT
//   node src/main.ts worker    Cloud Tasks' target on PORT / WORKER_PORT
//
// SIGTERM (a scale-in, a new revision): the gateway ends its open event streams (clients
// reconnect elsewhere with Last-Event-ID); the worker refuses new tasks and its attempts give
// their runs up - Cloud Tasks delivers them again and another instance resumes from the journal.
import type { Server } from 'node:http'
import { gatewayConfig, logLevelOf, workerConfig } from './config.ts'
import { ConfigError } from './env.ts'
import { startGateway } from './gateway-main.ts'
import { createLogger, errorMessage } from './log.ts'
import { startWorker } from './worker-main.ts'

const ROLES = ['gateway', 'worker'] as const

const main = async (): Promise<void> => {
  const role = process.argv[2]
  let level: ReturnType<typeof logLevelOf> = 'info'
  try {
    level = logLevelOf(process.env)
  } catch {
    // Reported with the rest of the configuration.
  }
  const log = createLogger(level, { app: 'swarm-gcp', role })
  let running: { server: Server; close: () => Promise<void> }
  try {
    if (role === 'gateway') {
      running = await startGateway(gatewayConfig(process.env), log)
    } else if (role === 'worker') {
      running = await startWorker(workerConfig(process.env), log)
    } else {
      throw new ConfigError(`the role must be one of: ${ROLES.join(' | ')}`)
    }
  } catch (err) {
    log.error('cannot start', { error: errorMessage(err) })
    process.exitCode = 1
    return
  }
  let closing = false
  const stop = (signal: string): void => {
    if (closing) return
    closing = true
    log.info('stopping', { signal })
    void running.close().then(
      () => process.exit(0),
      (err) => {
        log.error('stop failed', { error: errorMessage(err) })
        process.exit(1)
      },
    )
  }
  process.on('SIGTERM', () => stop('SIGTERM'))
  process.on('SIGINT', () => stop('SIGINT'))
}

void main()
