// The container's entry (ECS Fargate, or a local run): the role is the argument.
//
//   node src/main.ts gateway   the HTTP API (swarm-shared's handler) on PORT / GATEWAY_PORT
//   node src/main.ts worker    the queues' consumer (it polls; it listens on nothing)
//
// SIGTERM (a scale-in, a deploy): the gateway ends its open event streams (clients reconnect
// elsewhere with Last-Event-ID); the worker receives no more messages and its attempts give their
// runs up - their messages go back to the queue and another worker resumes from the journal.
import { gatewayConfig, logLevelOf, workerConfig } from './config.ts'
import { ConfigError } from './env.ts'
import { startGateway } from './gateway-main.ts'
import { createLogger, errorMessage } from './log.ts'
import { environment } from './runtime.ts'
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
  const log = createLogger(level, { app: 'swarm-aws', role })
  let running: { close: () => Promise<void> }
  try {
    if (role !== 'gateway' && role !== 'worker') {
      throw new ConfigError(`the role must be one of: ${ROLES.join(' | ')}`)
    }
    // With the secrets Secrets Manager holds (`<NAME>_SECRET_ID`), if any are named.
    const env = await environment(process.env)
    running =
      role === 'gateway'
        ? await startGateway(gatewayConfig(env), log)
        : await startWorker(workerConfig(env), log)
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
