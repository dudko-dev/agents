// The reference backend on a loopback port, for the conformance runner (or a client under
// development):
//
//   node --experimental-strip-types reference/serve.ts --model http://127.0.0.1:4100/v1 [--port 4000]
//
// `--model`: the OpenAI-compatible base URL its agent calls (the runner's scripted model). No
// auth (GatewayAuth `none`), CORS for any origin: a local try, never a deployment.
import { parseArgs } from 'node:util'
import { serveFetch } from '../src/node-adapter.ts'
import { conformanceAgentConfig } from './agent-profile.ts'
import { createReferenceGateway } from './memory-backend.ts'

const { values } = parseArgs({
  options: {
    model: { type: 'string' },
    port: { type: 'string', default: '0' },
    host: { type: 'string', default: '127.0.0.1' },
  },
})
if (!values.model) {
  console.error('usage: reference/serve.ts --model <OpenAI-compatible base URL> [--port <n>]')
  process.exit(2)
}
const gateway = await createReferenceGateway({ agentConfig: conformanceAgentConfig(values.model) })
const served = await serveFetch(gateway.handler.fetch, {
  port: Number(values.port),
  host: values.host!,
})
console.log(`reference gateway on ${served.url} (model ${values.model})`)
const shutdown = async (): Promise<void> => {
  await served.close()
  await gateway.close()
  process.exit(0)
}
process.on('SIGINT', () => void shutdown())
process.on('SIGTERM', () => void shutdown())
