// Runs a command with a Firestore emulator: `node scripts/with-emulator.mjs <command> [args...]`.
//
//   - FIRESTORE_EMULATOR_HOST set already: the command runs against that one;
//   - the emulator can run here (Java, the jar - scripts/emulator.mjs): it is started on a free
//     loopback port for the command and stopped after it;
//   - it cannot: the command still runs, with SWARM_GCP_NO_EMULATOR saying why - the tests that
//     need Firestore SKIP with that message (the others run), and this script says so loudly,
//     before and after (and as a warning annotation on GitHub Actions). With REQUIRE_FIRESTORE_EMULATOR=1
//     (the swarm-gcp workflow sets it) or `--require` (the end-to-end tests) that is a failure
//     instead: there the tests must run.
//
// The emulator holds nothing real and needs no credentials; nothing here talks to Google Cloud.
import { spawn } from 'node:child_process'
import { startEmulator, unavailable } from './emulator.mjs'

const argv = process.argv.slice(2)
// `--require`: no emulator is a failure, whatever the environment says (the end-to-end tests).
const required = argv[0] === '--require' || process.env.REQUIRE_FIRESTORE_EMULATOR === '1'
if (argv[0] === '--require') argv.shift()
const [command, ...args] = argv
if (!command) {
  console.error('usage: node scripts/with-emulator.mjs [--require] <command> [args...]')
  process.exit(2)
}

const run = (env) =>
  new Promise((resolve) => {
    const child = spawn(command, args, { stdio: 'inherit', env: { ...process.env, ...env } })
    child.once('exit', (code, signal) => resolve(signal ? 1 : (code ?? 1)))
    child.once('error', (err) => {
      console.error(err.message)
      resolve(1)
    })
  })

// Never a real project: the tests name their own, and no credentials are looked for.
const local = {
  SWARM_LOCAL: 'true',
  GOOGLE_CLOUD_PROJECT: 'demo-swarm-gcp',
  // No look for a metadata server (there is none here, and nothing may call Google).
  METADATA_SERVER_DETECTION: 'none',
}

if (process.env.FIRESTORE_EMULATOR_HOST) {
  process.exit(await run(local))
}
const why = unavailable()
if (why) {
  if (required) {
    console.error(`swarm-gcp: the Firestore emulator is required here, but ${why}`)
    process.exit(1)
  }
  // Loud, before and after the command's own output (a green run that skipped most of its tests
  // must not read as one that ran them), and an annotation where GitHub Actions shows them.
  const notice = () => {
    const line = '!'.repeat(78)
    console.warn(
      `\n${line}\nswarm-gcp: NO FIRESTORE EMULATOR - ${why}.\n` +
        'Every test that needs Firestore is SKIPPED here (most of the suite).\n' +
        'They run in the swarm-gcp workflow (REQUIRE_FIRESTORE_EMULATOR=1) and locally with Java:\n' +
        `  pnpm nx run swarm-gcp:emulator:install && pnpm nx test swarm-gcp\n${line}\n`,
    )
  }
  notice()
  if (process.env.GITHUB_ACTIONS) {
    console.log(
      `::warning title=swarm-gcp tests skipped::No Firestore emulator (${why}): the tests that need Firestore were skipped in this job; the swarm-gcp workflow runs them.`,
    )
  }
  const code = await run({ ...local, SWARM_GCP_NO_EMULATOR: why })
  notice()
  process.exit(code)
}
const emulator = await startEmulator()
let code = 1
const stop = async () => {
  await emulator.stop()
}
process.once('SIGINT', () => void stop().then(() => process.exit(130)))
process.once('SIGTERM', () => void stop().then(() => process.exit(143)))
try {
  code = await run({ ...local, FIRESTORE_EMULATOR_HOST: emulator.host })
} finally {
  await stop()
}
process.exit(code)
