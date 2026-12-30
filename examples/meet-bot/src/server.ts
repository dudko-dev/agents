import type { AddressInfo } from 'node:net'
import { soundOf } from './address.ts'
import type { CallSeams } from './call.ts'
import { createCalls } from './calls.ts'
import type { Config } from './config.ts'
import { createHttp } from './http.ts'
import { createAuthenticate } from './people.ts'
import { describeTools } from './tasks.ts'

export interface MeetServer {
  readonly port: number
  /** End every call, then stop. */
  close(): Promise<void>
}

export interface MeetServerOptions extends CallSeams {
  config: Config
  port: number
  host: string
  log?: (line: string) => void
}

export const startMeetServer = async ({
  config,
  port,
  host,
  log = (line) => console.log(line),
  ...seams
}: MeetServerOptions): Promise<MeetServer> => {
  for (const line of await describeTools(config, seams)) log(line)
  if (soundOf(config.name).length < 4) {
    log(`the name "${config.name}" is short: it is answered to only when it is heard exactly`)
  }
  const calls = createCalls({ config, log, ...seams })
  const http = createHttp({ calls, authenticate: createAuthenticate(config.callers), log })
  await new Promise<void>((resolve, reject) => {
    http.once('error', reject)
    http.listen(port, host, resolve)
  })
  return {
    port: (http.address() as AddressInfo).port,
    async close() {
      const closed = new Promise((resolve) => http.close(resolve))
      await calls.close()
      http.closeAllConnections()
      await closed
    },
  }
}
