// The Firestore emulator for the tests: a Java program (one jar), the same one `firebase-tools`
// downloads. Pinned by version and checksum; kept where firebase-tools keeps it, so a machine that
// has it already downloads nothing.
//
//   node scripts/emulator.mjs install     download the jar (once) and check it
//   node scripts/emulator.mjs path        print where it is (or would be)
//
// `startEmulator()` runs it on a free loopback port; scripts/with-emulator.mjs wraps a command.
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

export const EMULATOR = {
  version: '1.22.0',
  sha256: '9b6498b7f62714d67f48f59b3818883cd682dbcd46b9f59511de81c97bb5166c',
  url: 'https://storage.googleapis.com/firebase-preview-drop/emulator/cloud-firestore-emulator-v1.22.0.jar',
}

export const jarPath = () =>
  process.env.FIRESTORE_EMULATOR_JAR ||
  join(
    process.env.XDG_CACHE_HOME || join(homedir(), '.cache'),
    'firebase',
    'emulators',
    `cloud-firestore-emulator-v${EMULATOR.version}.jar`,
  )

const sha256Of = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')

export const install = async () => {
  const path = jarPath()
  if (existsSync(path)) {
    if (process.env.FIRESTORE_EMULATOR_JAR || sha256Of(path) === EMULATOR.sha256) return path
    rmSync(path)
  }
  mkdirSync(dirname(path), { recursive: true })
  const res = await fetch(EMULATOR.url)
  if (!res.ok || !res.body) {
    throw new Error(`the emulator could not be downloaded: HTTP ${res.status}`)
  }
  const partial = `${path}.partial`
  await pipeline(Readable.fromWeb(res.body), createWriteStream(partial))
  const sum = sha256Of(partial)
  if (sum !== EMULATOR.sha256) {
    rmSync(partial)
    throw new Error(`the emulator's checksum is wrong: ${sum}`)
  }
  renameSync(partial, path)
  return path
}

// Why the emulator cannot run here, or undefined.
export const unavailable = () => {
  if (!existsSync(jarPath())) {
    return `the Firestore emulator is not installed (${jarPath()}): run \`pnpm --filter swarm-gcp emulator:install\``
  }
  const java = spawnSync('java', ['-version'], { stdio: 'ignore' })
  if (java.error || java.status !== 0) {
    return 'Java is not installed (the Firestore emulator is a Java program)'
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

// Starts the emulator on loopback; resolves once it serves. `stop` ends it.
export const startEmulator = async () => {
  const port = await freePort()
  const child = spawn('java', ['-jar', jarPath(), '--host=127.0.0.1', `--port=${port}`], {
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`the Firestore emulator did not start:\n${output}`)),
      60_000,
    )
    const seen = (chunk) => {
      output = (output + chunk.toString()).slice(-4000)
      if (output.includes('Dev App Server is now running')) {
        clearTimeout(timer)
        resolve()
      }
    }
    child.stdout.on('data', seen)
    child.stderr.on('data', seen)
    child.once('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`the Firestore emulator exited (${code}):\n${output}`))
    })
  })
  try {
    await ready
  } catch (err) {
    child.kill('SIGKILL')
    throw err
  }
  return {
    host: `127.0.0.1:${port}`,
    stop: () =>
      new Promise((resolve) => {
        if (child.exitCode !== null) return resolve()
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
    console.log(jarPath())
  } else {
    console.error('usage: node scripts/emulator.mjs install | path')
    process.exitCode = 2
  }
}
