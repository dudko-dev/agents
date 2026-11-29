// A local try of the whole swarm, on stand-ins only (README "Run it locally"):
//
//   pnpm --filter swarm-aws dev        # = node scripts/with-dynamodb.mjs --require node ... scripts/local.ts
//
// Starts a stand-in for SQS (tests/helpers/sqs-fake.ts) in this process, makes the table in the
// DynamoDB Local that scripts/with-dynamodb.mjs started and the two queues, runs the sweep's
// schedule (a message a minute), and starts the gateway and the worker as child processes
// (`src/main.ts`, what the image runs - the worker as a container: it polls). The agent's settings
// (AGENT_*, MCP_SERVERS, ...) and GATEWAY_TOKENS come from the environment (`.env`, read by Node's
// --env-file-if-exists). Nothing here reaches AWS; nothing is kept when it stops.
import { spawn, type ChildProcess } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createDynamo } from '../src/dynamo.ts'
import { createSqsClient, createSqsQueue } from '../src/queue.ts'
import { startSqsFake } from '../tests/helpers/sqs-fake.ts'
import { createTable } from '../tests/helpers/store.ts'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const GATEWAY_PORT = process.env.GATEWAY_PORT ?? '8080'
const endpoint = process.env.DYNAMODB_ENDPOINT
const table = process.env.DYNAMODB_TABLE ?? 'swarm'

if (!endpoint) {
  console.error('no DynamoDB Local: run this through `pnpm --filter swarm-aws dev`')
  process.exit(1)
}

const db = createDynamo({ region: 'us-east-1', table, endpoint })
await createTable(db.client, table)
db.client.destroy()

const sqs = await startSqsFake()
const urls = { turns: '', control: '' }
for (const key of ['turns', 'control'] as const) {
  sqs.createQueue(`swarm-${key}-dlq`)
  urls[key] = sqs.createQueue(`swarm-${key}`, {
    visibilitySeconds: 60,
    maxReceiveCount: 20,
    deadLetter: `swarm-${key}-dlq`,
  })
}

const env = {
  ...process.env,
  SWARM_LOCAL: 'true',
  AWS_REGION: 'us-east-1',
  AWS_EC2_METADATA_DISABLED: 'true',
  DYNAMODB_ENDPOINT: endpoint,
  DYNAMODB_TABLE: table,
  SQS_ENDPOINT: sqs.endpoint,
  SQS_QUEUE_TURNS_URL: urls.turns,
  SQS_QUEUE_CONTROL_URL: urls.control,
  WORKER_RUNTIME: 'container',
  GATEWAY_HOST: '127.0.0.1',
  GATEWAY_PORT,
}
delete (env as Record<string, string | undefined>).PORT

const children: ChildProcess[] = ['gateway', 'worker'].map((role) =>
  spawn(
    process.execPath,
    ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', 'src/main.ts', role],
    { cwd: ROOT, stdio: 'inherit', env },
  ),
)

// What EventBridge Scheduler does on AWS: the sweep, every minute.
const client = createSqsClient({ region: 'us-east-1', endpoint: sqs.endpoint })
const queue = createSqsQueue({ client, urls })
const sweep = setInterval(() => {
  void queue.send({ queue: 'control', name: 'sweep', task: 'sweep', body: {} }).catch(() => {})
}, 60_000)

let stopping = false
const stop = async (code: number): Promise<void> => {
  if (stopping) return
  stopping = true
  clearInterval(sweep)
  for (const child of children) child.kill('SIGTERM')
  client.destroy()
  setTimeout(() => void sqs.close().then(() => process.exit(code)), 1500)
}
for (const child of children) {
  child.once('exit', (code) => void stop(code ?? 1))
}
process.on('SIGINT', () => void stop(0))
process.on('SIGTERM', () => void stop(0))
console.log(
  `swarm-aws (local): the API on http://127.0.0.1:${GATEWAY_PORT} - DynamoDB Local ${endpoint}, SQS stand-in ${sqs.endpoint}`,
)
