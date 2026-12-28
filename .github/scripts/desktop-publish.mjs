#!/usr/bin/env node
// Publishes the Flutter app's desktop builds to the R2 bucket https://agent.dudko.dev serves them
// from (apps/worker/src/downloads.ts), and checks that the site serves them.
// .github/workflows/publish-desktop.yml runs it; desktop-publish.test.mjs runs it against a local
// fake of the site and of Cloudflare's API.
//
//   node .github/scripts/desktop-publish.mjs --plan <platforms> [--dry-run] [--pubspec <file>]
//   node .github/scripts/desktop-publish.mjs --dir <builds> [--dry-run] [--pubspec <file>]
//
// --plan is the run's first job: before anything is built, it refuses what the publish would
// refuse whatever the builds are (<platforms>: the chosen ones, comma separated).
// <builds> holds ai-agent-<version>-macos.zip, -windows.zip, -linux.tar.gz - any of them; the
// version is apps/app-flutter/pubspec.yaml's. The rules (planRelease):
//   - a version older than the published one is refused;
//   - a published file never gets other bytes;
//   - a platform that was not built is carried over from the published release when that has the
//     same version; a new version needs all three.
// The builds are uploaded first and version.json last, so a failed upload announces nothing.
//
// The upload goes through R2's S3 API: a token limited to one bucket ("Object Read & Write") works
// there only, Cloudflare's own API answers it 403. The S3 keys come from the token itself
// (s3Credentials), so the token's value is the only secret.
//
// Env: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID (a dry run goes on without them; with them it
// also checks that they open the bucket). The tests point DESKTOP_SITE, CLOUDFLARE_API_URL and
// R2_S3_URL at their fake.
import { createHash, createHmac } from 'node:crypto'
import { appendFileSync, createReadStream, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const BUCKET = 'agents-builds'
export const SITE = 'https://agent.dudko.dev'
export const API = 'https://api.cloudflare.com/client/v4'
/** The platforms and their file's extension. */
export const PLATFORMS = { macos: 'zip', windows: 'zip', linux: 'tar.gz' }
/** The most the site is asked to serve as one file; a build is about 80 MB. */
export const MAX_BYTES = 300_000_000

/** The release rules say no: nothing has been uploaded. */
export class Refusal extends Error {}

export const artifactName = (version, platform) =>
  `ai-agent-${version}-${platform}.${PLATFORMS[platform]}`

const VERSION = /^\d{1,5}\.\d{1,5}\.\d{1,5}$/

/** pubspec.yaml's `version:`, without the build number. */
export const pubspecVersion = (text) => {
  const match = /^version:[ \t]*([^\s#+]+)(?:\+[0-9A-Za-z.-]+)?[ \t]*(?:#.*)?$/m.exec(text)
  if (!match || !VERSION.test(match[1])) {
    throw new Error('pubspec.yaml has no `version:` of the form x.y.z')
  }
  return match[1]
}

export const compareVersions = (a, b) => {
  const [x, y] = [a, b].map((version) => version.split('.').map(Number))
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1
  return 0
}

const incomplete = (version, live, missing) => {
  const state = live ? `the published release is ${live.version}` : 'nothing is published yet'
  return new Refusal(
    `no ${missing.join(' and ')} build of ${version}, and ${state}: a new version is ` +
      'published with all three platforms',
  )
}

const replaced = (what) =>
  new Refusal(
    `${what}. A published file is never replaced: bump the version in ` +
      'apps/app-flutter/pubspec.yaml',
  )

/** The published manifest, only if it has the shape this script writes. */
export const checkManifest = (value) => {
  const unusable = (what) => new Error(`the published version.json is not usable: ${what}`)
  const { version, released, artifacts } = value ?? {}
  if (typeof version !== 'string' || !VERSION.test(version)) throw unusable('version')
  if (typeof released !== 'string') throw unusable('released')
  if (!Array.isArray(artifacts) || artifacts.length === 0) throw unusable('artifacts')
  const names = Object.keys(PLATFORMS).map((platform) => artifactName(version, platform))
  const checked = artifacts.map((artifact) => {
    const { name, url, sha256, bytes } = artifact ?? {}
    if (!names.includes(name)) throw unusable(`the name ${name}`)
    if (url !== `/builds/${version}/${name}`) throw unusable(`the url of ${name}`)
    if (!/^[0-9a-f]{64}$/.test(sha256)) throw unusable(`the sha256 of ${name}`)
    if (!Number.isSafeInteger(bytes) || bytes <= 0) throw unusable(`the size of ${name}`)
    return { name, url, sha256, bytes }
  })
  if (new Set(checked.map((a) => a.name)).size !== checked.length) throw unusable('a name twice')
  return { version, released, artifacts: checked }
}

/**
 * What to upload and what the new version.json says. `built`: the files of this run
 * (`{ name, sha256, bytes }`); `live`: the published manifest, or null.
 */
export const planRelease = ({ version, built, live, now }) => {
  if (built.length === 0) throw new Refusal('no build was given')
  const order = live ? compareVersions(version, live.version) : 1
  if (order < 0) {
    throw new Refusal(`${version} is older than the published ${live.version}`)
  }
  const same = order === 0
  const published = new Map(same ? live.artifacts.map((a) => [a.name, a]) : [])
  const upload = []
  const unchanged = []
  for (const file of built) {
    const old = published.get(file.name)
    if (!old) upload.push(file.name)
    else if (old.sha256 === file.sha256 && old.bytes === file.bytes) unchanged.push(file.name)
    else throw replaced(`${file.name} is already published with other bytes`)
  }
  const carried = [...published.keys()].filter((name) => !built.some((file) => file.name === name))
  const artifacts = [
    ...built.map(({ name, sha256, bytes }) => {
      return { name, url: `/builds/${version}/${name}`, sha256, bytes }
    }),
    ...carried.map((name) => published.get(name)),
  ].sort((a, b) => (a.name < b.name ? -1 : 1))
  if (!same) {
    const missing = Object.keys(PLATFORMS).filter(
      (platform) => !built.some((file) => file.name === artifactName(version, platform)),
    )
    if (missing.length > 0) throw incomplete(version, live, missing)
  }
  const released = same ? live.released : now.toISOString()
  return { manifest: { version, released, artifacts }, upload, unchanged, carried }
}

/**
 * What planRelease would refuse for a run of `platforms`, known before they are built. A rebuild
 * never gives the same bytes, so a platform published at this version counts as other bytes.
 */
export const preflight = ({ version, platforms, live }) => {
  const unknown = platforms.filter((platform) => !Object.hasOwn(PLATFORMS, platform))
  if (unknown.length > 0) throw new Error(`unknown platform ${unknown.join(', ')}`)
  if (platforms.length === 0) throw new Refusal('no platform was chosen')
  const order = live ? compareVersions(version, live.version) : 1
  if (order < 0) throw new Refusal(`${version} is older than the published ${live.version}`)
  if (order === 0) {
    const published = platforms.filter((platform) =>
      live.artifacts.some((a) => a.name === artifactName(version, platform)),
    )
    if (published.length > 0) {
      throw replaced(`${version} is already published for ${published.join(' and ')}`)
    }
    return
  }
  const missing = Object.keys(PLATFORMS).filter((platform) => !platforms.includes(platform))
  if (missing.length > 0) throw incomplete(version, live, missing)
}

const sameRelease = (a, b) =>
  a.version === b.version &&
  a.artifacts.length === b.artifacts.length &&
  b.artifacts.every((wanted) =>
    a.artifacts.some(
      (got) =>
        got.name === wanted.name && got.sha256 === wanted.sha256 && got.bytes === wanted.bytes,
    ),
  )

const digest = async (chunks) => {
  const hash = createHash('sha256')
  let bytes = 0
  for await (const chunk of chunks) {
    hash.update(chunk)
    bytes += chunk.length
  }
  return { sha256: hash.digest('hex'), bytes }
}

/** The builds in `dir`: every file there must be one of this version's. */
export const readBuilds = async (dir, version) => {
  const platforms = new Map(Object.keys(PLATFORMS).map((p) => [artifactName(version, p), p]))
  const built = []
  for (const name of readdirSync(dir).sort()) {
    if (!platforms.has(name)) throw new Refusal(`${name} is not a build of ${version}`)
    const path = join(dir, name)
    const { sha256, bytes } = await digest(createReadStream(path))
    if (bytes === 0) throw new Refusal(`${name} is empty`)
    if (bytes > MAX_BYTES) {
      throw new Refusal(`${name} is ${bytes} bytes, over the limit of ${MAX_BYTES}`)
    }
    built.push({ platform: platforms.get(name), name, path, sha256, bytes })
  }
  return built
}

/** What the site's /api/version says: the manifest, or null when nothing is published. */
export const readLive = async (site) => {
  const url = new URL('/api/version', site)
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(60_000) })
  let body
  try {
    body = await response.json()
  } catch {
    // The static site's own 404 page: the Worker route is not there.
    throw new Error(
      `${url} answered ${response.status} without JSON: is the site deployed with the downloads ` +
        'routes (wrangler.jsonc) and the bucket?',
    )
  }
  if (response.status === 404 && body?.error === 'no release published yet') return null
  if (!response.ok) throw new Error(`${url} answered ${response.status}: ${body?.error ?? ''}`)
  return checkManifest(body)
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

const hex = (data) => createHash('sha256').update(data).digest('hex')
const hmac = (key, data) => createHmac('sha256', key).update(data).digest()

/**
 * AWS Signature Version 4 for one S3 request without a query: the headers to send, `authorization`
 * among them. The path must need no escaping, which holds for the publisher's own keys.
 */
export const signS3 = ({
  method,
  url,
  headers = {},
  payloadHash,
  credentials,
  region = 'auto',
  now,
}) => {
  const { host, pathname } = new URL(url)
  const time = now.toISOString().replace(/[-:]|\.\d{3}/g, '')
  const all = { ...headers, host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': time }
  const names = Object.keys(all).sort()
  const signed = names.join(';')
  const canonical = [
    method,
    pathname,
    '',
    ...names.map((name) => `${name}:${all[name]}`),
    '',
    signed,
    payloadHash,
  ].join('\n')
  const scope = `${time.slice(0, 8)}/${region}/s3/aws4_request`
  const text = ['AWS4-HMAC-SHA256', time, scope, hex(canonical)].join('\n')
  const key = scope.split('/').reduce(hmac, `AWS4${credentials.secretAccessKey}`)
  const signature = createHmac('sha256', key).update(text).digest('hex')
  // `host` is what fetch sends by itself.
  delete all.host
  all.authorization =
    `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, ` +
    `SignedHeaders=${signed}, Signature=${signature}`
  return all
}

/**
 * The S3 keys an R2 API token stands for (Cloudflare's "Get S3 API credentials from an API token"):
 * the access key is the token's id, the secret the SHA-256 of its value. A token knows its own id;
 * an account's token and a user's are asked at different addresses.
 */
export const s3Credentials = async ({ api, account, token }) => {
  const failures = []
  for (const path of [
    `/accounts/${encodeURIComponent(account)}/tokens/verify`,
    '/user/tokens/verify',
  ]) {
    const response = await fetch(`${api}${path}`, {
      headers: { authorization: `Bearer ${token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(60_000),
    })
    const answer = await response.json().catch(() => null)
    const { id, status } = answer?.result ?? {}
    if (response.ok && id && status === 'active') {
      return { accessKeyId: id, secretAccessKey: hex(token) }
    }
    const errors = (answer?.errors ?? []).map((e) => `${e.code} ${e.message}`).join('; ')
    failures.push(
      `${path.startsWith('/user') ? 'user' : 'account'} token: ${status ?? `${response.status} ${errors}`.trim()}`,
    )
  }
  throw new Error(`CLOUDFLARE_API_TOKEN is not an active token (${failures.join(', ')})`)
}

/** One signed request to the bucket; a server's error or a lost connection is retried. */
const s3Request = async ({
  s3,
  bucket,
  credentials,
  key,
  method,
  body = '',
  type,
  retryMs,
  ok,
}) => {
  const url = `${s3}/${bucket}/${key}`
  const payloadHash = hex(body)
  for (let attempt = 1; ; attempt += 1) {
    let failure
    let final = false
    try {
      const response = await fetch(url, {
        method,
        headers: signS3({
          method,
          url,
          headers: type ? { 'content-type': type } : {},
          payloadHash,
          credentials,
          now: new Date(),
        }),
        body: method === 'PUT' ? body : undefined,
        redirect: 'error',
        signal: AbortSignal.timeout(15 * 60_000),
      })
      const text = await response.text()
      if (ok(response.status)) return
      const part = (tag) => new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(text)?.[1] ?? ''
      failure = `${response.status} ${part('Code')} ${part('Message')}`.trim()
      final = response.status < 500 && response.status !== 429
    } catch (error) {
      failure = error.cause?.message ?? error.message
    }
    if (final || attempt === 4) throw new Error(failure)
    await sleep(attempt * retryMs)
  }
}

/** PUT one object; R2 checks the bytes against the signed SHA-256. */
export const putObject = async (options) => {
  try {
    await s3Request({ ...options, method: 'PUT', ok: (status) => status === 200 })
  } catch (error) {
    throw new Error(`the upload of ${options.key} failed: ${error.message}`)
  }
}

/** The token opens the bucket: version.json can be asked for, there or not. */
export const checkBucket = async (options) => {
  try {
    await s3Request({
      ...options,
      key: 'version.json',
      method: 'HEAD',
      ok: (status) => status === 200 || status === 404,
    })
  } catch (error) {
    throw new Error(`the bucket ${options.bucket} does not open with the token: ${error.message}`)
  }
}

/** The site must serve exactly this release: the manifest, and every file's bytes. */
export const verifyLive = async ({ site, manifest, retryMs, log }) => {
  for (let attempt = 1; ; attempt += 1) {
    const live = await readLive(site)
    if (live && sameRelease(live, manifest)) break
    if (attempt === 5) {
      throw new Error(
        `${site}/api/version answers ${live ? live.version : 'nothing'}, not what was uploaded`,
      )
    }
    await sleep(attempt * retryMs)
  }
  log(`${site}/api/version answers ${manifest.version} with the uploaded digests`)
  for (const artifact of manifest.artifacts) {
    const url = new URL(artifact.url, site)
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(600_000) })
    if (!response.ok) throw new Error(`${url} answered ${response.status}`)
    const got = await digest(response.body)
    if (got.sha256 !== artifact.sha256 || got.bytes !== artifact.bytes) {
      throw new Error(`${url} served other bytes than the manifest says`)
    }
    log(`downloaded ${artifact.url}: ${got.bytes} bytes, sha256 ${got.sha256}`)
  }
}

/** readLive, but a dry run goes on without an answer. */
const readLiveFor = async (site, dryRun, log) => {
  try {
    return await readLive(site)
  } catch (error) {
    if (!dryRun) throw error
    log(`::warning::${error.message} - the dry run assumes nothing is published`)
    return null
  }
}

/** A refusal stops a real run; a dry run only reports it. */
const orRefused = (dryRun, log, decide) => {
  try {
    return decide()
  } catch (error) {
    if (!dryRun || !(error instanceof Refusal)) throw error
    log(`::warning::a real publish would be refused: ${error.message}`)
    return { refused: error.message }
  }
}

export const check = async ({
  version,
  platforms,
  site = SITE,
  dryRun = false,
  log = console.log,
}) => {
  const live = await readLiveFor(site, dryRun, log)
  log(`published now: ${live ? live.version : 'nothing'}; this run: ${version}`)
  return orRefused(dryRun, log, () => {
    preflight({ version, platforms, live })
    return {}
  })
}

export const publish = async ({
  dir,
  version,
  site = SITE,
  api = API,
  account,
  s3 = `https://${account}.r2.cloudflarestorage.com`,
  token,
  bucket = BUCKET,
  dryRun = false,
  now = new Date(),
  retryMs = 5000,
  log = console.log,
}) => {
  if (!dryRun && (!account || !token)) {
    throw new Error('CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are needed to publish')
  }
  const built = await readBuilds(dir, version)
  for (const file of built) log(`${file.name}: ${file.bytes} bytes, sha256 ${file.sha256}`)

  const live = await readLiveFor(site, dryRun, log)
  const plan = orRefused(dryRun, log, () => planRelease({ version, built, live, now }))
  if (plan.refused) return plan
  log(`published now: ${live ? live.version : 'nothing'}; this release: ${version}`)
  if (plan.carried.length) log(`carried over: ${plan.carried.join(', ')}`)
  if (plan.unchanged.length) log(`already published, same bytes: ${plan.unchanged.join(', ')}`)
  log(`to upload: ${plan.upload.join(', ') || 'nothing'}`)
  log(JSON.stringify(plan.manifest, null, 2))
  let r2
  if (account && token) {
    const credentials = await s3Credentials({ api, account, token })
    r2 = { s3, bucket, credentials, retryMs }
    await checkBucket(r2)
    log(`the token opens the bucket ${bucket}`)
  } else {
    log('no Cloudflare token: the dry run does not check the bucket')
  }
  if (dryRun) return plan

  const put = (key, body, type) => putObject({ ...r2, key, body, type })
  for (const name of plan.upload) {
    const file = built.find((candidate) => candidate.name === name)
    const type = name.endsWith('.zip') ? 'application/zip' : 'application/gzip'
    await put(`${version}/${name}`, readFileSync(file.path), type)
    log(`uploaded ${version}/${name}`)
  }
  // Last: what the site and the app read. Until it is there, the old release stays announced.
  if (!live || !sameRelease(live, plan.manifest)) {
    await put('version.json', `${JSON.stringify(plan.manifest, null, 2)}\n`, 'application/json')
    log('uploaded version.json')
  }
  await verifyLive({ site, manifest: plan.manifest, retryMs, log })
  return plan
}

const main = async (argv, env) => {
  const options = {
    '--plan': undefined,
    '--dir': undefined,
    '--pubspec': undefined,
    '--dry-run': false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--dry-run') options['--dry-run'] = true
    else if (argv[i] in options) options[argv[i]] = argv[(i += 1)]
    else throw new Error(`unknown argument ${argv[i]}`)
  }
  const planning = options['--plan'] !== undefined
  if (planning === Boolean(options['--dir'])) {
    throw new Error(
      'usage: desktop-publish.mjs (--plan <platforms> | --dir <builds>) [--dry-run] ' +
        '[--pubspec <file>]',
    )
  }
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
  const pubspec = options['--pubspec'] ?? join(repo, 'apps/app-flutter/pubspec.yaml')
  const version = pubspecVersion(readFileSync(pubspec, 'utf8'))
  const dryRun = options['--dry-run']
  if (planning) {
    const platforms = options['--plan'].split(',').filter(Boolean)
    await check({ version, platforms, site: env.DESKTOP_SITE || SITE, dryRun })
    if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `version=${version}\n`)
    return
  }
  const result = await publish({
    dir: options['--dir'],
    version,
    site: env.DESKTOP_SITE || SITE,
    api: env.CLOUDFLARE_API_URL || API,
    s3: env.R2_S3_URL || undefined,
    account: env.CLOUDFLARE_ACCOUNT_ID,
    token: env.CLOUDFLARE_API_TOKEN,
    dryRun,
    retryMs: env.DESKTOP_RETRY_MS ? Number(env.DESKTOP_RETRY_MS) : undefined,
  })
  if (env.GITHUB_STEP_SUMMARY) {
    const lines = result.refused
      ? [`**Dry run of ${version}: a real publish would be refused** - ${result.refused}`]
      : [
          `**${dryRun ? 'Dry run of' : 'Published'} ${version}**`,
          '',
          '| File | Bytes | SHA-256 |',
          '| --- | --- | --- |',
          ...result.manifest.artifacts.map((a) => `| ${a.name} | ${a.bytes} | \`${a.sha256}\` |`),
        ]
    appendFileSync(env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2), process.env).catch((error) => {
    console.error(`::error::${error.message}`)
    process.exitCode = 1
  })
}
