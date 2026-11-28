// A local try of the whole swarm, on emulators only (README "Run it locally"):
//
//   pnpm --filter swarm-gcp dev        # = node scripts/with-emulator.mjs --require node ... scripts/local.ts
//
// Starts a stand-in for Cloud Tasks (tests/helpers/tasks-fake.ts) in this process and the gateway
// and the worker as child processes (`src/main.ts`, what the image runs), against the Firestore
// emulator scripts/with-emulator.mjs started. The agent's settings (AGENT_*, MCP_SERVERS, ...)
// and GATEWAY_TOKENS come from the environment (`.env`, read by Node's --env-file-if-exists).
// Nothing here reaches Google Cloud; nothing is kept when it stops.
import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { startTasksFake } from '../tests/helpers/tasks-fake.ts'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const GATEWAY_PORT = process.env.GATEWAY_PORT ?? '8080'
const WORKER_PORT = process.env.WORKER_PORT ?? '8081'
const project = process.env.GOOGLE_CLOUD_PROJECT ?? 'demo-swarm-gcp'

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('no Firestore emulator: run this through `pnpm --filter swarm-gcp dev`')
  process.exit(1)
}

const tasks = await startTasksFake({ project, location: 'europe-west1' })
const env = {
  ...process.env,
  SWARM_LOCAL: 'true',
  METADATA_SERVER_DETECTION: 'none',
  GOOGLE_CLOUD_PROJECT: project,
  CLOUD_TASKS_LOCATION: 'europe-west1',
  CLOUD_TASKS_ENDPOINT: tasks.endpoint,
  WORKER_URL: `http://127.0.0.1:${WORKER_PORT}`,
  WORKER_AUTH: 'local-secret',
  // A secret of this run's own: nobody else on the machine can post a task to the worker.
  WORKER_LOCAL_SECRET: randomBytes(24).toString('hex'),
  GATEWAY_HOST: '127.0.0.1',
  WORKER_HOST: '127.0.0.1',
  GATEWAY_PORT,
  WORKER_PORT,
}
delete (env as Record<string, string | undefined>).PORT

const children: ChildProcess[] = ['gateway', 'worker'].map((role) =>
  spawn(
    process.execPath,
    ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', 'src/main.ts', role],
    { cwd: ROOT, stdio: 'inherit', env },
  ),
)

let stopping = false
const stop = async (code: number): Promise<void> => {
  if (stopping) return
  stopping = true
  for (const child of children) child.kill('SIGTERM')
  await tasks.close()
  setTimeout(() => process.exit(code), 500)
}
for (const child of children) {
  child.once('exit', (code) => void stop(code ?? 1))
}
process.on('SIGINT', () => void stop(0))
process.on('SIGTERM', () => void stop(0))
console.log(
  `swarm-gcp (local): the API on http://127.0.0.1:${GATEWAY_PORT} - Firestore emulator ${process.env.FIRESTORE_EMULATOR_HOST}, tasks ${tasks.endpoint}`,
)
