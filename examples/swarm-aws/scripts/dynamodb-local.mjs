// DynamoDB Local for the tests: AWS's own local build of DynamoDB (a Java program: one jar and
// its libraries, among them the native SQLite it stores in). Pinned by its dated archive and that
// archive's checksum; kept in the user's cache, so a machine that has it downloads nothing.
//
//   node scripts/dynamodb-local.mjs install     download the archive (once), check it, unpack it
//   node scripts/dynamodb-local.mjs path        print where it is (or would be)
//
// `startDynamoDb()` runs it in memory on a free loopback port; scripts/with-dynamodb.mjs wraps a
// command. It needs no credentials and nothing here talks to an AWS account: the archive is a
// public download (the address AWS's documentation gives), not an API.
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { connect, createServer } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

export const DYNAMODB_LOCAL = {
  version: '2026-10-14',
  sha256: '7a94eb65f81aee270738751a4e5e3e6a7ad02a5d25194f55b83e08ec2ba6342b',
  url: 'https://d1ni2b6xgvw0s0.cloudfront.net/v2.x/dynamodb_local_2026-10-14.tar.gz',
}

// The unpacked archive: DynamoDBLocal.jar and DynamoDBLocal_lib/.
export const homePath = () =>
  process.env.DYNAMODB_LOCAL_DIR ||
  join(
    process.env.XDG_CACHE_HOME || join(homedir(), '.cache'),
    'swarm-aws',
    `dynamodb-local-${DYNAMODB_LOCAL.version}`,
  )

const jarPath = () => join(homePath(), 'DynamoDBLocal.jar')
// Written last: an unpack that was cut short has none and is done again.
const markPath = () => join(homePath(), '.sha256')

const sha256Of = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')

const installed = () =>
  existsSync(jarPath()) &&
  (Boolean(process.env.DYNAMODB_LOCAL_DIR) ||
    (existsSync(markPath()) && readFileSync(markPath(), 'utf8').trim() === DYNAMODB_LOCAL.sha256))

export const install = async () => {
  const home = homePath()
  if (installed()) return home
  if (process.env.DYNAMODB_LOCAL_DIR) {
    throw new Error(`DYNAMODB_LOCAL_DIR has no DynamoDBLocal.jar: ${home}`)
  }
  rmSync(home, { recursive: true, force: true })
  mkdirSync(home, { recursive: true })
  const res = await fetch(DYNAMODB_LOCAL.url)
  if (!res.ok || !res.body) {
    throw new Error(`DynamoDB Local could not be downloaded: HTTP ${res.status}`)
  }
  const archive = `${home}.tar.gz.partial`
  await pipeline(Readable.fromWeb(res.body), createWriteStream(archive))
  const sum = sha256Of(archive)
  if (sum !== DYNAMODB_LOCAL.sha256) {
    rmSync(archive)
    throw new Error(`DynamoDB Local's checksum is wrong: ${sum}`)
  }
  // Checked before it is unpacked. (`tar` is on every machine this runs on: Linux, macOS, CI.)
  const tar = spawnSync('tar', ['-xzf', archive, '-C', home, '--no-same-owner'], {
    stdio: 'inherit',
  })
  rmSync(archive)
  if (tar.error || tar.status !== 0) {
    rmSync(home, { recursive: true, force: true })
    throw new Error('DynamoDB Local could not be unpacked (tar)')
  }
  writeFileSync(markPath(), `${DYNAMODB_LOCAL.sha256}\n`)
  return home
}

// Why DynamoDB Local cannot run here, or undefined.
export const unavailable = () => {
  if (!installed()) {
    return `DynamoDB Local is not installed (${homePath()}): run \`pnpm --filter swarm-aws dynamodb:install\``
  }
  const java = spawnSync('java', ['-version'], { stdio: 'ignore' })
  if (java.error || java.status !== 0) {
    return 'Java is not installed (DynamoDB Local is a Java program)'
  }
  return undefined
}

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = createServer()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })

const accepts = (port) =>
  new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port })
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.once('error', () => resolve(false))
  })

// Starts DynamoDB Local on loopback, in memory; resolves once it serves. `stop` ends it.
export const startDynamoDb = async () => {
  const port = await freePort()
  const home = homePath()
  const child = spawn(
    'java',
    [
      `-Djava.library.path=${join(home, 'DynamoDBLocal_lib')}`,
      '-jar',
      jarPath(),
      '-inMemory',
      // One database whatever access key and region a client names.
      '-sharedDb',
      '-disableTelemetry',
      '-port',
      String(port),
    ],
    { cwd: home, stdio: ['ignore', 'pipe', 'pipe'] },
  )
  let output = ''
  let exited
  const seen = (chunk) => {
    output = (output + chunk.toString()).slice(-4000)
  }
  child.stdout.on('data', seen)
  child.stderr.on('data', seen)
  child.once('exit', (code) => {
    exited = code ?? 1
  })
  const deadline = Date.now() + 60_000
  for (;;) {
    if (exited !== undefined) {
      throw new Error(`DynamoDB Local exited (${exited}):\n${output}`)
    }
    if (await accepts(port)) break
    if (Date.now() > deadline) {
      child.kill('SIGKILL')
      throw new Error(`DynamoDB Local did not start:\n${output}`)
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  return {
    endpoint: `http://127.0.0.1:${port}`,
    stop: () =>
      new Promise((resolve) => {
        if (child.exitCode !== null || exited !== undefined) return resolve()
        child.once('exit', () => resolve())
        child.kill('SIGTERM')
        setTimeout(() => child.kill('SIGKILL'), 5000).unref()
      }),
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const command = process.argv[2]
  if (command === 'install') {
    console.log(await install())
  } else if (command === 'path') {
    console.log(homePath())
  } else {
    console.error('usage: node scripts/dynamodb-local.mjs install | path')
    process.exitCode = 2
  }
}
