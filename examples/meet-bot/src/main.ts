import { readConfig } from './config.ts'
import { checkBrowser } from './page/meet.ts'
import { startMeetServer } from './server.ts'

const log = (line: string): void => console.log(`${new Date().toISOString()} ${line}`)

// What one call leaves behind must not end the others. No text: it may hold words of a call.
const unexpected = (err: unknown): void => log(`unexpected: ${(err as Error)?.name ?? 'error'}`)
process.on('unhandledRejection', unexpected)
process.on('uncaughtException', unexpected)

try {
  const config = readConfig(process.env.MEET_BOT_CONFIG ?? 'meet-bot.json')
  await checkBrowser()
  const server = await startMeetServer({
    config,
    port: Number(process.env.PORT ?? 8080),
    host: process.env.HOST ?? '127.0.0.1',
    log,
  })
  log(`listening on port ${server.port}`)
  let stopping = false
  const stop = (): void => {
    if (stopping) process.exit(1)
    stopping = true
    log('leaving every call')
    void server.close().then(() => process.exit(0))
  }
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
} catch (err) {
  console.error((err as Error).message)
  process.exit(1)
}
