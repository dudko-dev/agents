// The Flutter SDK the site's build compiles the Flutter demo with (scripts/flutter-demo.mjs):
// ONE pinned version, named in apps/flutter-demo/flutter-sdk.json - the version, and the SHA-256
// of the SDK's own Linux archive (storage.googleapis.com/flutter_infra_release, the address and
// the hash from its releases_linux.json). The workflows that install Flutter themselves
// (flutter-platforms.yml, publish-pub.yml: macOS / Windows runners, a publish) carry the same
// version in `FLUTTER_VERSION`; tests/flutter-demo.test.ts holds them to this file.
//
// `flutter` on PATH is used when it IS that version (a developer's machine, a sandbox). Anywhere
// else - Cloudflare's build machine has Node and pnpm, no Flutter - the archive is downloaded
// (three attempts, resumed), checked against the pinned hash BEFORE anything of it is unpacked or
// run, and unpacked into a cache directory outside the repository:
// $FLUTTER_SDK_CACHE, or ~/.cache/dudko-agents/flutter-sdk/<version>/flutter. CI keeps that
// directory between runs (.github/actions/flutter-sdk).
//
//   node scripts/flutter-sdk.mjs      prints the SDK's bin directory (installing it if needed)
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const PIN_FILE = resolve(here, '../../flutter-demo/flutter-sdk.json')
const ARCHIVE_HOST = 'https://storage.googleapis.com/flutter_infra_release/releases'
const ATTEMPTS = 3

/** The pin: `{ version, channel, archives: { 'linux-x64': { path, sha256, bytes } } }`. */
export const flutterPin = () => JSON.parse(readFileSync(PIN_FILE, 'utf8'))

const log = (line) => console.error(`[flutter-sdk] ${line}`)
const seconds = (since) => `${((Date.now() - since) / 1000).toFixed(0)} s`

/** The framework version a `flutter` binary reports, or undefined when it does not run. */
export const flutterVersionOf = (bin, env = process.env) => {
  const r = spawnSync(
    bin,
    ['--suppress-analytics', '--no-version-check', '--version', '--machine'],
    {
      encoding: 'utf8',
      env,
      shell: process.platform === 'win32',
    },
  )
  if (r.error || r.status !== 0) return undefined
  return /"frameworkVersion"\s*:\s*"([^"]+)"/.exec(r.stdout)?.[1]
}

/**
 * Git refuses a repository owned by another user ("dubious ownership"), and the SDK is one - its
 * tool asks git for its own version. The unpacked archive's owner is whoever the archive names
 * when the build runs as root, so the SDK's directory is marked safe for the commands run here
 * only (the environment, not anybody's git config).
 */
export const flutterEnv = (sdk, env = process.env) => {
  const n = Number(env.GIT_CONFIG_COUNT ?? 0) || 0
  return {
    ...env,
    GIT_CONFIG_COUNT: String(n + 1),
    [`GIT_CONFIG_KEY_${n}`]: 'safe.directory',
    [`GIT_CONFIG_VALUE_${n}`]: sdk,
    // No prompt, no analytics, no "a new version is available" from a pinned SDK.
    CI: env.CI ?? 'true',
    FLUTTER_SUPPRESS_ANALYTICS: 'true',
    PUB_ENVIRONMENT: env.PUB_ENVIRONMENT ?? 'bot.site-build',
  }
}

const sha256Of = (file) =>
  new Promise((done, fail) => {
    const hash = createHash('sha256')
    createReadStream(file)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', fail)
      .on('end', () => done(hash.digest('hex')))
  })

const run = (command, args, options = {}) => {
  const r = spawnSync(command, args, { stdio: ['ignore', 'inherit', 'inherit'], ...options })
  return r.error
    ? { ok: false, why: r.error.message }
    : { ok: r.status === 0, why: `exit ${r.status}` }
}

/** Download `url` to `file` (curl: it follows the machine's proxy and CA settings), resuming. */
const download = (url, file) => {
  let why = ''
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    const r = run('curl', [
      '--fail',
      '--location',
      '--silent',
      '--show-error',
      '--connect-timeout',
      '30',
      '--continue-at',
      '-',
      '--output',
      file,
      url,
    ])
    if (r.ok) return
    why = r.why
    log(`download attempt ${attempt} of ${ATTEMPTS} failed (${why})`)
    // What is there is kept for the next attempt to resume, except after the last one.
    if (attempt < ATTEMPTS) spawnSync('sleep', [String(attempt * 5)])
  }
  rmSync(file, { force: true })
  throw new Error(
    `the Flutter SDK could not be downloaded from ${url} (${why}, ${ATTEMPTS} attempts)`,
  )
}

/** Unpack a .tar.xz: tar with xz where the machine has it, else Python's tarfile (its lzma). */
const unpack = (archive, into) => {
  const tar = run('tar', ['-xJf', archive, '--no-same-owner', '-C', into], {
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  if (tar.ok) return
  rmSync(into, { recursive: true, force: true })
  mkdirSync(into, { recursive: true })
  // (`filter='tar'`: the archive's own links and modes, as tar unpacks them; its hash was checked.)
  const script =
    "import sys, tarfile; t = tarfile.open(sys.argv[1]); t.extractall(sys.argv[2], **({'filter': 'tar'} if hasattr(tarfile, 'tar_filter') else {}))"
  const py = run('python3', ['-I', '-c', script, archive, into], {
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  if (py.ok) return
  throw new Error(
    `the Flutter SDK archive could not be unpacked: tar (${tar.why}) needs xz-utils, python3's tarfile (${py.why}) needs its lzma module`,
  )
}

const install = async (pin, home) => {
  const platform = `${process.platform}-${process.arch}`
  const archive = pin.archives[platform]
  if (!archive) {
    throw new Error(
      `Flutter ${pin.version} is not on PATH, and this script downloads it for ${Object.keys(pin.archives).join(', ')} only (this machine is ${platform}): install Flutter ${pin.version} and put it on PATH`,
    )
  }
  const root = dirname(home)
  mkdirSync(root, { recursive: true })
  const file = join(root, `flutter-${pin.version}.tar.xz.part`)
  const url = `${ARCHIVE_HOST}/${archive.path}`
  let at = Date.now()
  log(`downloading Flutter ${pin.version} (${(archive.bytes / 2 ** 20).toFixed(0)} MB) from ${url}`)
  // A partial file whose size is already the archive's is finished or damaged: the hash says which.
  if (!existsSync(file) || statSync(file).size !== archive.bytes) download(url, file)
  log(`downloaded in ${seconds(at)}`)
  at = Date.now()
  const sha = await sha256Of(file)
  if (sha !== archive.sha256) {
    rmSync(file, { force: true })
    throw new Error(
      `the Flutter SDK archive's SHA-256 is ${sha}, not the pinned ${archive.sha256} (${PIN_FILE}): nothing of it was unpacked`,
    )
  }
  log(`SHA-256 matches the pin (${seconds(at)})`)
  at = Date.now()
  // Unpacked beside its place and moved there whole: a build that dies half-way leaves no SDK
  // that looks installed, and two builds at once do not write into each other.
  const staging = join(root, `unpack-${process.pid}`)
  rmSync(staging, { recursive: true, force: true })
  mkdirSync(staging, { recursive: true })
  unpack(file, staging)
  rmSync(file, { force: true })
  if (!existsSync(join(staging, 'flutter/bin/flutter'))) {
    rmSync(staging, { recursive: true, force: true })
    throw new Error('the Flutter SDK archive holds no flutter/bin/flutter')
  }
  rmSync(home, { recursive: true, force: true })
  renameSync(join(staging, 'flutter'), home)
  rmSync(staging, { recursive: true, force: true })
  writeFileSync(join(root, 'archive.sha256'), `${archive.sha256}\n`)
  log(`unpacked into ${home} in ${seconds(at)}`)
}

/**
 * The pinned Flutter: `{ bin, sdk, version, from }` - `bin` the `flutter` executable, `sdk` its
 * directory (undefined for the one on PATH), `from` 'path' | 'cache' | 'download'.
 */
export const resolveFlutter = async () => {
  const pin = flutterPin()
  const onPath = flutterVersionOf('flutter')
  if (onPath === pin.version)
    return { bin: 'flutter', sdk: undefined, version: onPath, from: 'path' }
  if (onPath) log(`flutter on PATH is ${onPath}, the pin is ${pin.version}: not used`)

  const cache =
    process.env.FLUTTER_SDK_CACHE ??
    join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'dudko-agents/flutter-sdk')
  const home = join(resolve(cache), pin.version, 'flutter')
  const bin = join(home, 'bin/flutter')
  const marker = join(dirname(home), 'archive.sha256')
  const pinned = pin.archives[`${process.platform}-${process.arch}`]?.sha256
  let from = 'cache'
  if (!existsSync(bin) || !existsSync(marker) || readFileSync(marker, 'utf8').trim() !== pinned) {
    await install(pin, home)
    from = 'download'
  }
  const at = Date.now()
  const version = flutterVersionOf(bin, flutterEnv(home))
  if (version !== pin.version) {
    throw new Error(
      `the Flutter SDK in ${home} reports version ${version ?? '(it does not run)'}, the pin is ${pin.version}`,
    )
  }
  if (from === 'download') log(`first run of the tool: ${seconds(at)}`)
  return { bin, sdk: home, version, from }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const flutter = await resolveFlutter()
    log(`Flutter ${flutter.version} (${flutter.from})`)
    if (flutter.sdk) console.log(join(flutter.sdk, 'bin'))
  } catch (error) {
    console.error(`[flutter-sdk] FAILED: ${error.message}`)
    process.exit(1)
  }
}
