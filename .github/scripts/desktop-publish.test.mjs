// desktop-publish.mjs against a fake on this machine: one HTTP server that is Cloudflare's API (the
// token's id), R2's S3 API (an in-memory bucket that checks every signature) and agent.dudko.dev, whose /api/version and /builds/ are the
// site's own Worker code (apps/worker/src/downloads.ts; Node strips its types) reading that
// bucket. Nothing here reaches Cloudflare.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { BUILD_PATH, handleDownloads } from '../../apps/worker/src/downloads.ts'
import {
  artifactName,
  checkManifest,
  compareVersions,
  MAX_BYTES,
  planRelease,
  PLATFORMS,
  preflight,
  pubspecVersion,
  publish,
  Refusal,
  signS3,
} from './desktop-publish.mjs'

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const ALL = Object.keys(PLATFORMS)
const TOKEN = 'test-token'
const ACCOUNT = 'test-account'
const TOKEN_ID = 'test-token-id'
const API_PREFIX = '/client/v4'
const S3_PREFIX = '/s3/agents-builds/'

/** The binding the Worker reads, over a Map of key → bytes. */
const bucketOver = (objects) => ({
  async head(key) {
    const bytes = objects.get(key)
    return bytes ? { size: bytes.length, httpEtag: `"${sha256(bytes).slice(0, 32)}"` } : null
  },
  async get(key, options) {
    const found = await this.head(key)
    if (!found) return null
    const { offset = 0, length = found.size } = options?.range ?? {}
    return {
      ...found,
      body: new Blob([objects.get(key).subarray(offset, offset + length)]).stream(),
    }
  },
})

/**
 * The fake: `objects` is the bucket, `uploads` the keys in the order they were PUT, `siteAuth` any
 * Authorization header the site's side was sent (the token belongs to the API only). `owner` is whose
 * token it is: Cloudflare verifies an account's and a user's at different addresses.
 */
const fake = async (t) => {
  const state = {
    objects: new Map(),
    uploads: [],
    siteAuth: [],
    routes: true,
    unbound: false,
    answer: null,
    refuse: null,
    failures: 0,
    corrupt: null,
    owner: 'account',
  }
  const answer = (res, status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
  }
  const s3Answer = (res, status, code, message) => {
    res.writeHead(status, { 'content-type': 'application/xml' })
    res.end(`<?xml version="1.0"?><Error><Code>${code}</Code><Message>${message}</Message></Error>`)
  }
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    if (req.url.startsWith(API_PREFIX)) {
      const mine =
        state.owner === 'account' ? `/accounts/${ACCOUNT}/tokens/verify` : '/user/tokens/verify'
      const good = req.headers.authorization === `Bearer ${TOKEN}`
      if (!good || req.url !== `${API_PREFIX}${mine}`) {
        return answer(res, 401, { success: false, errors: [{ code: 1000, message: 'Invalid' }] })
      }
      return answer(res, 200, { success: true, result: { id: TOKEN_ID, status: 'active' } })
    }
    if (req.url.startsWith(S3_PREFIX)) {
      const key = req.url.slice(S3_PREFIX.length)
      const body = Buffer.concat(chunks)
      const time = req.headers['x-amz-date']
      const expected = signS3({
        method: req.method,
        url: `http://${req.headers.host}${req.url}`,
        headers: req.headers['content-type'] ? { 'content-type': req.headers['content-type'] } : {},
        payloadHash: sha256(body),
        credentials: { accessKeyId: TOKEN_ID, secretAccessKey: sha256(TOKEN) },
        now: new Date(time.replace(/^(....)(..)(..T..)(..)(..Z)$/, '$1-$2-$3:$4:$5')),
      })
      if (req.headers.authorization !== expected.authorization) {
        return s3Answer(res, 403, 'SignatureDoesNotMatch', 'no')
      }
      if (req.method === 'HEAD') {
        res.writeHead(state.refuse === '*' ? 403 : state.objects.has(key) ? 200 : 404)
        return res.end()
      }
      if (state.refuse === key) return s3Answer(res, 403, 'AccessDenied', 'Access Denied')
      if (state.failures > 0) {
        state.failures -= 1
        return s3Answer(res, 500, 'InternalError', 'again')
      }
      state.uploads.push(key)
      state.objects.set(key, body)
      res.writeHead(200)
      return res.end()
    }
    if (req.headers.authorization) state.siteAuth.push(req.url)
    if (!state.routes) {
      res.writeHead(404, { 'content-type': 'text/html' })
      return res.end('<!doctype html><title>Page not found</title>')
    }
    if (state.answer) return answer(res, state.answer.status, state.answer.body)
    const objects = new Map(state.objects)
    if (state.corrupt && objects.has(state.corrupt)) {
      objects.set(state.corrupt, Buffer.from('something else'))
    }
    const response = await handleDownloads(
      new Request(`https://agent.dudko.dev${req.url}`, {
        method: req.method,
        headers: req.headers,
      }),
      state.unbound ? undefined : bucketOver(objects),
    )
    res.writeHead(response.status, Object.fromEntries(response.headers))
    res.end(req.method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer()))
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  t.after(() => new Promise((done) => server.close(done)))
  state.url = `http://127.0.0.1:${server.address().port}`
  return state
}

/** A directory of builds: `{ macos: 'bytes', ... }`. */
const builds = (t, version, files) => {
  const dir = mkdtempSync(join(tmpdir(), 'desktop-publish-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const [platform, content] of Object.entries(files)) {
    writeFileSync(join(dir, artifactName(version, platform)), content)
  }
  return dir
}

const three = (tag) => Object.fromEntries(ALL.map((p) => [p, `${p} build ${tag}`]))

const run = (server, dir, version, extra = {}) => {
  const lines = []
  return publish({
    dir,
    version,
    site: server.url,
    api: `${server.url}/client/v4`,
    s3: `${server.url}/s3`,
    account: ACCOUNT,
    token: TOKEN,
    retryMs: 1,
    log: (line) => lines.push(line),
    ...extra,
  }).then((result) => ({ ...result, log: lines.join('\n') }))
}

const manifestOf = (server) => JSON.parse(server.objects.get('version.json').toString())

test('the version is pubspec.yaml’s, without the build number', () => {
  assert.equal(pubspecVersion('name: x\nversion: 0.0.3\n'), '0.0.3')
  assert.equal(pubspecVersion('version: 1.2.3+45 # comment\n'), '1.2.3')
  for (const bad of ['name: x\n', 'version: 1.2\n', 'version: 1.2.3-beta\n', '  version: 1.2.3\n'])
    assert.throws(() => pubspecVersion(bad), /x\.y\.z/, bad)
  const real = fileURLToPath(new URL('../../apps/app-flutter/pubspec.yaml', import.meta.url))
  assert.match(pubspecVersion(readFileSync(real, 'utf8')), /^\d+\.\d+\.\d+$/)
  assert.equal(compareVersions('0.0.10', '0.0.9'), 1)
  assert.equal(compareVersions('1.0.0', '0.99.99'), 1)
  assert.equal(compareVersions('0.1.0', '0.1.0'), 0)
})

test('every name the publisher writes is a path the Worker serves', () => {
  for (const platform of ALL) {
    const name = artifactName('10.20.30', platform)
    assert.match(`/builds/10.20.30/${name}`, BUILD_PATH)
  }
  assert.deepEqual(
    ALL.map((p) => artifactName('0.0.3', p)),
    ['ai-agent-0.0.3-macos.zip', 'ai-agent-0.0.3-windows.zip', 'ai-agent-0.0.3-linux.tar.gz'],
  )
})

test('a first release: the three builds, version.json last, read back and downloaded', async (t) => {
  const server = await fake(t)
  const now = new Date('2026-12-28T10:00:00Z')
  const { manifest, log } = await run(server, builds(t, '0.0.3', three('a')), '0.0.3', { now })
  assert.deepEqual(server.uploads, [
    '0.0.3/ai-agent-0.0.3-linux.tar.gz',
    '0.0.3/ai-agent-0.0.3-macos.zip',
    '0.0.3/ai-agent-0.0.3-windows.zip',
    'version.json',
  ])
  assert.deepEqual(manifestOf(server), manifest)
  assert.deepEqual(Object.keys(manifest), ['version', 'released', 'artifacts'])
  assert.equal(manifest.released, '2026-12-28T10:00:00.000Z')
  assert.deepEqual(manifest.artifacts[0], {
    name: 'ai-agent-0.0.3-linux.tar.gz',
    url: '/builds/0.0.3/ai-agent-0.0.3-linux.tar.gz',
    sha256: sha256('linux build a'),
    bytes: 'linux build a'.length,
  })
  assert.match(log, /downloaded \/builds\/0\.0\.3\/ai-agent-0\.0\.3-windows\.zip/)
  assert.deepEqual(server.siteAuth, [], 'the token is sent to the API only')
})

test('the same release again uploads nothing; other bytes under a published name never', async (t) => {
  const server = await fake(t)
  const dir = builds(t, '0.0.3', three('a'))
  await run(server, dir, '0.0.3')
  server.uploads.length = 0
  const again = await run(server, dir, '0.0.3')
  assert.deepEqual(server.uploads, [])
  assert.equal(again.unchanged.length, 3)

  const rebuilt = builds(t, '0.0.3', { ...three('a'), macos: 'macos rebuilt' })
  await assert.rejects(run(server, rebuilt, '0.0.3'), (error) => {
    assert.ok(error instanceof Refusal)
    assert.match(error.message, /ai-agent-0\.0\.3-macos\.zip is already published with other bytes/)
    return true
  })
  assert.deepEqual(server.uploads, [])
})

test('a new version needs all three; an older one is refused', async (t) => {
  const server = await fake(t)
  await assert.rejects(
    run(server, builds(t, '0.0.3', { linux: 'l', windows: 'w' }), '0.0.3'),
    /no macos build of 0\.0\.3, and nothing is published yet/,
  )
  await run(server, builds(t, '0.0.3', three('a')), '0.0.3')
  server.uploads.length = 0
  await assert.rejects(
    run(server, builds(t, '0.0.4', { linux: 'l' }), '0.0.4'),
    /no macos and windows build of 0\.0\.4, and the published release is 0\.0\.3/,
  )
  await assert.rejects(run(server, builds(t, '0.0.2', three('b')), '0.0.2'), /older than/)
  assert.deepEqual(server.uploads, [])
  // The next version, complete: published over the old one, whose files stay.
  await run(server, builds(t, '0.0.4', three('b')), '0.0.4')
  assert.equal(manifestOf(server).version, '0.0.4')
  assert.equal(server.objects.has('0.0.3/ai-agent-0.0.3-macos.zip'), true)
})

test('the published release’s other platforms are carried over when the version is the same', async (t) => {
  const server = await fake(t)
  const first = await run(server, builds(t, '0.0.3', three('a')), '0.0.3', {
    now: new Date('2026-12-01T00:00:00Z'),
  })
  // A release published without macOS (by hand): the macOS build joins it.
  const without = first.manifest.artifacts.filter((a) => !a.name.includes('macos'))
  server.objects.set(
    'version.json',
    Buffer.from(JSON.stringify({ ...first.manifest, artifacts: without })),
  )
  server.uploads.length = 0
  const dir = builds(t, '0.0.3', { macos: 'macos build a' })
  const added = await run(server, dir, '0.0.3', { now: new Date('2026-12-28T00:00:00Z') })
  assert.deepEqual(server.uploads, ['0.0.3/ai-agent-0.0.3-macos.zip', 'version.json'])
  assert.deepEqual(added.carried.sort(), [
    'ai-agent-0.0.3-linux.tar.gz',
    'ai-agent-0.0.3-windows.zip',
  ])
  assert.deepEqual(added.manifest, first.manifest, 'the same release, same date')
})

test('a dry run uploads nothing and needs no token; a refusal is a warning', async (t) => {
  const server = await fake(t)
  const dry = { dryRun: true, token: undefined, account: undefined }
  const whole = await run(server, builds(t, '0.0.3', three('a')), '0.0.3', dry)
  assert.equal(whole.manifest.artifacts.length, 3)
  const part = await run(server, builds(t, '0.0.3', { linux: 'l' }), '0.0.3', dry)
  assert.match(part.refused, /no macos and windows build/)
  assert.match(part.log, /::warning::a real publish would be refused/)
  server.routes = false
  const unserved = await run(server, builds(t, '0.0.3', three('a')), '0.0.3', dry)
  assert.match(unserved.log, /::warning::.*without JSON/)
  assert.deepEqual(server.uploads, [])
})

test('only the Worker’s own answer means "nothing published"', async (t) => {
  const server = await fake(t)
  const dir = builds(t, '0.0.3', three('a'))
  server.routes = false
  await assert.rejects(run(server, dir, '0.0.3'), /without JSON/)
  server.routes = true
  server.unbound = true
  await assert.rejects(run(server, dir, '0.0.3'), /answered 503: downloads are not configured/)
  server.unbound = false
  server.answer = { status: 404, body: { error: 'not found' } }
  await assert.rejects(run(server, dir, '0.0.3'), /answered 404: not found/)
  assert.deepEqual(server.uploads, [])
})

test('a refused upload announces nothing; a server error is retried', async (t) => {
  const server = await fake(t)
  const dir = builds(t, '0.0.3', three('a'))
  server.refuse = '0.0.3/ai-agent-0.0.3-windows.zip'
  await assert.rejects(
    run(server, dir, '0.0.3'),
    /windows\.zip failed: 403 AccessDenied Access Denied/,
  )
  assert.equal(server.objects.has('version.json'), false)
  server.refuse = null
  server.failures = 2
  await run(server, dir, '0.0.3')
  assert.equal(manifestOf(server).version, '0.0.3')
})

// AWS's published example, "GET Object" (S3 API reference, Signature Version 4, header-based).
test('the signature is the one of the AWS example', () => {
  const headers = signS3({
    method: 'GET',
    url: 'https://examplebucket.s3.amazonaws.com/test.txt',
    headers: { range: 'bytes=0-9' },
    payloadHash: sha256(''),
    credentials: {
      accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    },
    region: 'us-east-1',
    now: new Date('2013-05-24T00:00:00Z'),
  })
  assert.match(
    headers.authorization,
    /Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/,
  )
})

test('a user’s token works like an account’s; a wrong one is named before any upload', async (t) => {
  const server = await fake(t)
  const dir = builds(t, '0.0.3', three('a'))
  await assert.rejects(run(server, dir, '0.0.3', { token: 'wrong' }), /not an active token/)
  server.refuse = '*'
  await assert.rejects(run(server, dir, '0.0.3', { dryRun: true }), /does not open.*403/)
  server.refuse = null
  assert.deepEqual(server.uploads, [])
  server.owner = 'user'
  const dry = await run(server, dir, '0.0.3', { dryRun: true })
  assert.match(dry.log, /the token opens the bucket agents-builds/)
  assert.deepEqual(server.uploads, [])
  await run(server, dir, '0.0.3')
  assert.equal(manifestOf(server).version, '0.0.3')
})

test('a site that serves other bytes than were uploaded fails the publish', async (t) => {
  const server = await fake(t)
  server.corrupt = '0.0.3/ai-agent-0.0.3-macos.zip'
  await assert.rejects(
    run(server, builds(t, '0.0.3', three('a')), '0.0.3'),
    /macos\.zip served other bytes/,
  )
})

test('only this version’s builds are published', async (t) => {
  const server = await fake(t)
  const dir = builds(t, '0.0.3', three('a'))
  writeFileSync(join(dir, 'ai-agent-0.0.2-linux.tar.gz'), 'old')
  await assert.rejects(
    run(server, dir, '0.0.3'),
    /0\.0\.2-linux\.tar\.gz is not a build of 0\.0\.3/,
  )
  await assert.rejects(run(server, builds(t, '0.0.3', { linux: '' }), '0.0.3'), /empty/)
  assert.ok(MAX_BYTES <= 300 * 1024 * 1024)
  assert.deepEqual(server.uploads, [])
})

test('a published manifest of another shape is not built upon', () => {
  const artifact = {
    name: 'ai-agent-0.0.3-macos.zip',
    url: '/builds/0.0.3/ai-agent-0.0.3-macos.zip',
    sha256: 'a'.repeat(64),
    bytes: 1,
  }
  const good = { version: '0.0.3', released: '2026-12-28T00:00:00Z', artifacts: [artifact] }
  assert.deepEqual(checkManifest(good), good)
  for (const bad of [
    null,
    { ...good, version: 'x' },
    { ...good, artifacts: [] },
    { ...good, artifacts: [{ ...artifact, url: 'https://elsewhere.example/x' }] },
    { ...good, artifacts: [{ ...artifact, name: '../version.json' }] },
    { ...good, artifacts: [{ ...artifact, sha256: 'A'.repeat(64) }] },
    { ...good, artifacts: [artifact, artifact] },
  ])
    assert.throws(() => checkManifest(bad), /not usable/, JSON.stringify(bad))
  assert.throws(
    () => planRelease({ version: '0.0.3', built: [], live: null, now: new Date() }),
    /no build/,
  )
})

const script = fileURLToPath(new URL('./desktop-publish.mjs', import.meta.url))

const cli = (server, args, env = {}) =>
  new Promise((done) => {
    const options = {
      env: {
        PATH: process.env.PATH,
        DESKTOP_SITE: server.url,
        CLOUDFLARE_API_URL: `${server.url}/client/v4`,
        R2_S3_URL: `${server.url}/s3`,
        DESKTOP_RETRY_MS: '1',
        ...env,
      },
    }
    execFile(process.execPath, [script, ...args], options, (error, stdout, stderr) => {
      done({ code: error ? error.code : 0, out: `${stdout}${stderr}` })
    })
  })

test('the command: publishes with the pubspec’s version and writes the run’s summary', async (t) => {
  const server = await fake(t)
  const dir = builds(t, '1.2.3', three('cli'))
  const work = mkdtempSync(join(tmpdir(), 'desktop-publish-'))
  t.after(() => rmSync(work, { recursive: true, force: true }))
  const pubspec = join(work, 'pubspec.yaml')
  writeFileSync(pubspec, 'name: app\nversion: 1.2.3+4\n')
  const summary = join(work, 'summary.md')
  const args = ['--dir', dir, '--pubspec', pubspec]

  const noToken = await cli(server, args)
  assert.equal(noToken.code, 1)
  assert.match(noToken.out, /::error::CLOUDFLARE_API_TOKEN/)
  const dry = await cli(server, [...args, '--dry-run'], { GITHUB_STEP_SUMMARY: summary })
  assert.equal(dry.code, 0, dry.out)
  assert.deepEqual(server.uploads, [])

  const done = await cli(server, args, {
    CLOUDFLARE_API_TOKEN: TOKEN,
    CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
    GITHUB_STEP_SUMMARY: summary,
  })
  assert.equal(done.code, 0, done.out)
  assert.ok(!done.out.includes(TOKEN), 'the token is never printed')
  assert.equal(manifestOf(server).version, '1.2.3')
  const written = readFileSync(summary, 'utf8')
  assert.match(written, /Dry run of 1\.2\.3/)
  assert.match(written, /Published 1\.2\.3/)
  assert.match(written, /ai-agent-1\.2\.3-linux\.tar\.gz/)

  assert.equal((await cli(server, ['--nope'])).code, 1)
  assert.equal((await cli(server, [])).code, 1)
})

test('before anything is built, --plan refuses what the publish would', async (t) => {
  const server = await fake(t)
  const work = mkdtempSync(join(tmpdir(), 'desktop-publish-'))
  t.after(() => rmSync(work, { recursive: true, force: true }))
  const pubspec = join(work, 'pubspec.yaml')
  const output = join(work, 'output')
  const plan = async (version, platforms, extra = []) => {
    writeFileSync(pubspec, `name: app\nversion: ${version}\n`)
    writeFileSync(output, '')
    const result = await cli(server, ['--plan', platforms, '--pubspec', pubspec, ...extra], {
      GITHUB_OUTPUT: output,
    })
    return { ...result, output: readFileSync(output, 'utf8') }
  }
  const all = ALL.join(',')

  const first = await plan('1.0.0', all)
  assert.equal(first.code, 0, first.out)
  assert.equal(first.output, 'version=1.0.0\n')
  const partial = await plan('1.0.0', 'linux,windows')
  assert.equal(partial.code, 1)
  assert.match(partial.out, /no macos build of 1\.0\.0, and nothing is published yet/)
  assert.equal(partial.output, '')
  assert.match((await plan('1.0.0', '')).out, /no platform was chosen/)
  assert.match((await plan('1.0.0', 'linux,beos')).out, /unknown platform beos/)

  await run(server, builds(t, '1.0.0', three('a')), '1.0.0')
  server.uploads.length = 0
  const again = await plan('1.0.0', 'linux')
  assert.equal(again.code, 1)
  assert.match(again.out, /1\.0\.0 is already published for linux\. .*bump the version/)
  assert.match((await plan('0.9.0', all)).out, /0\.9\.0 is older than the published 1\.0\.0/)
  assert.equal((await plan('1.0.1', all)).code, 0)

  const dry = await plan('1.0.0', all, ['--dry-run'])
  assert.equal(dry.code, 0, dry.out)
  assert.match(dry.out, /::warning::a real publish would be refused/)
  assert.equal(dry.output, 'version=1.0.0\n')

  server.routes = false
  assert.match((await plan('1.0.1', all)).out, /::error::.*deployed with the downloads/)
  assert.equal((await plan('1.0.1', all, ['--dry-run'])).code, 0)
  assert.deepEqual(server.uploads, [])
})

test('a platform the same release lacks may still be added to it', () => {
  const artifact = {
    name: 'ai-agent-1.0.0-linux.tar.gz',
    url: '/builds/1.0.0/ai-agent-1.0.0-linux.tar.gz',
    sha256: 'a'.repeat(64),
    bytes: 1,
  }
  const live = { version: '1.0.0', released: '2026-12-28T00:00:00Z', artifacts: [artifact] }
  assert.doesNotThrow(() => preflight({ version: '1.0.0', platforms: ['macos'], live }))
  assert.throws(() => preflight({ version: '1.0.0', platforms: ['linux'], live }), Refusal)
})

/** The workflow's text without its comments, and its jobs by id. */
const workflow = () => {
  const text = readFileSync(new URL('../workflows/publish-desktop.yml', import.meta.url), 'utf8')
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join('\n')
  const [head, body] = text.split(/^jobs:\n/m)
  const jobs = Object.fromEntries(
    body.split(/^(?= {2}[\w-]+:$)/m).map((block) => [/^ {2}([\w-]+):/.exec(block)[1], block]),
  )
  return { text, head, jobs }
}

test('guard: the workflow is run by hand, from main, with read access to the repository', () => {
  const { head, jobs, text } = workflow()
  const on = /^on:\n((?: {2}.*\n|\n)+)/m.exec(head)[1]
  assert.deepEqual(on.match(/^ {2}[\w-]+:/gm), ['  workflow_dispatch:'])
  assert.match(head, /^permissions:\n {2}contents: read\n/m)
  assert.equal(text.match(/^\s*permissions:/gm).length, 1)
  assert.deepEqual(Object.keys(jobs), ['plan', 'linux', 'windows', 'macos', 'publish'])
  assert.match(jobs.plan, /^ {4}if: github\.ref == 'refs\/heads\/main'$/m)
  for (const id of ['linux', 'windows', 'macos']) assert.match(jobs[id], /^ {4}needs: plan$/m, id)
  assert.match(jobs.publish, /needs\.plan\.result == 'success'/)
  assert.match(jobs.publish, /!contains\(needs\.\*\.result, 'failure'\)/)
})

test('guard: the Cloudflare token is the publish job’s alone, the certificate the macOS one’s', () => {
  const { head, jobs } = workflow()
  assert.doesNotMatch(head, /secrets\./)
  for (const [id, block] of Object.entries(jobs)) {
    assert.equal(block.includes('CLOUDFLARE_'), id === 'publish', id)
    assert.equal(block.includes('secrets.'), id === 'publish' || id === 'macos', id)
    assert.equal(/^ {4}environment: release$/m.test(block), id === 'publish' || id === 'macos', id)
  }
})

test('guard: not a store build; the built names are the ones the publisher takes', () => {
  const { jobs, text } = workflow()
  assert.doesNotMatch(text, /dart-define/)
  for (const [platform, extension] of Object.entries(PLATFORMS)) {
    assert.ok(jobs[platform].includes(`ai-agent-$VERSION-${platform}.${extension}`), platform)
    assert.ok(jobs[platform].includes(`name: desktop-${platform}\n`), platform)
  }
  assert.ok(jobs.publish.includes('pattern: desktop-*'))
})

test('guard: the download is signed without the sandbox and without profile entitlements', () => {
  const { jobs } = workflow()
  assert.match(jobs.macos, /sign --entitlements macos\/Runner\/DeveloperID\.entitlements "\$APP"/)
  assert.match(jobs.macos, /--options runtime --timestamp/)
  const entitlements = readFileSync(
    new URL('../../apps/app-flutter/macos/Runner/DeveloperID.entitlements', import.meta.url),
    'utf8',
  )
  assert.deepEqual(
    [...entitlements.matchAll(/<key>([^<]+)<\/key>/g)].map((m) => m[1]),
    [
      'com.apple.security.device.audio-input',
      // Without the sandbox macOS asks for none, but file_picker does: with neither of its two
      // entitlements it refuses to show any dialog (MacOSFilePickerHandler.checkEntitlement).
      'com.apple.security.files.user-selected.read-write',
    ],
  )
  // codesign's entitlement parser does not take XML comments.
  assert.ok(!entitlements.includes('<!--'))
})
