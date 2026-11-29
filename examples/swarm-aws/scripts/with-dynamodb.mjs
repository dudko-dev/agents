// Runs a command with a DynamoDB Local: `node scripts/with-dynamodb.mjs <command> [args...]`.
//
//   - DYNAMODB_ENDPOINT set already: the command runs against that one;
//   - DynamoDB Local can run here (Java, the archive - scripts/dynamodb-local.mjs): it is started
//     in memory on a free loopback port for the command and stopped after it;
//   - it cannot: the command still runs, with SWARM_AWS_NO_DYNAMODB saying why - the tests that
//     need DynamoDB SKIP with that message (the others run), and this script says so loudly,
//     before and after (and as a warning annotation on GitHub Actions). With
//     REQUIRE_DYNAMODB_LOCAL=1 (the swarm-aws workflow sets it) or `--require` (the end-to-end
//     tests) that is a failure instead: there the tests must run.
//
// DynamoDB Local holds nothing real and checks no credentials; nothing here talks to AWS. The
// keys below are not keys: the SDK signs every request and needs two strings to do it.
import { spawn } from 'node:child_process'
import { startDynamoDb, unavailable } from './dynamodb-local.mjs'

const argv = process.argv.slice(2)
// `--require`: no DynamoDB Local is a failure, whatever the environment says (the e2e tests).
const required = argv[0] === '--require' || process.env.REQUIRE_DYNAMODB_LOCAL === '1'
if (argv[0] === '--require') argv.shift()
const [command, ...args] = argv
if (!command) {
  console.error('usage: node scripts/with-dynamodb.mjs [--require] <command> [args...]')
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

// Never an account: fixed fake credentials, and no look for real ones (a profile, the instance
// metadata service) - a developer's own AWS login is never used by a test.
const local = {
  SWARM_LOCAL: 'true',
  AWS_REGION: 'us-east-1',
  AWS_ACCESS_KEY_ID: 'local',
  AWS_SECRET_ACCESS_KEY: 'local',
  AWS_SESSION_TOKEN: '',
  AWS_PROFILE: '',
  AWS_EC2_METADATA_DISABLED: 'true',
}

if (process.env.DYNAMODB_ENDPOINT) {
  process.exit(await run(local))
}
const why = unavailable()
if (why) {
  if (required) {
    console.error(`swarm-aws: DynamoDB Local is required here, but ${why}`)
    process.exit(1)
  }
  // Loud, before and after the command's own output (a green run that skipped most of its tests
  // must not read as one that ran them), and an annotation where GitHub Actions shows them.
  const notice = () => {
    const line = '!'.repeat(78)
    console.warn(
      `\n${line}\nswarm-aws: NO DYNAMODB LOCAL - ${why}.\n` +
        'Every test that needs DynamoDB is SKIPPED here (most of the suite).\n' +
        'They run in the swarm-aws workflow (REQUIRE_DYNAMODB_LOCAL=1) and locally with Java:\n' +
        `  pnpm --filter swarm-aws dynamodb:install && pnpm nx test swarm-aws\n${line}\n`,
    )
  }
  notice()
  if (process.env.GITHUB_ACTIONS) {
    console.log(
      `::warning title=swarm-aws tests skipped::No DynamoDB Local (${why}): the tests that need DynamoDB were skipped in this job; the swarm-aws workflow runs them.`,
    )
  }
  const code = await run({ ...local, SWARM_AWS_NO_DYNAMODB: why })
  notice()
  process.exit(code)
}
const db = await startDynamoDb()
let code = 1
const stop = async () => {
  await db.stop()
}
process.once('SIGINT', () => void stop().then(() => process.exit(130)))
process.once('SIGTERM', () => void stop().then(() => process.exit(143)))
try {
  code = await run({ ...local, DYNAMODB_ENDPOINT: db.endpoint })
} finally {
  await stop()
}
process.exit(code)
