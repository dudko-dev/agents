import assert from 'node:assert/strict'
import test from 'node:test'
import { handleDownloads, parseRange, type BuildsBucket } from '../src/downloads.ts'
import { handleRequest, type Env } from '../src/index.ts'

// The desktop downloads: /api/version and /builds/ over the R2 bucket (faked: a Map), every guard
// of them.

const ORIGIN = 'https://agent.dudko.dev'
const BUILD = '/builds/0.0.3/ai-agent-0.0.3-macos.zip'
const KEY = '0.0.3/ai-agent-0.0.3-macos.zip'
const BYTES = 'PK 0123456789'
const MANIFEST = JSON.stringify({ version: '0.0.3', released: '2026-12-28', artifacts: [] })

/** The bucket, and every key it was asked for. */
const bucket = (objects: Record<string, string> = { [KEY]: BYTES, 'version.json': MANIFEST }) => {
  const asked: string[] = []
  const found = (key: string) => {
    asked.push(key)
    const text = objects[key]
    if (text === undefined) return null
    return { bytes: new TextEncoder().encode(text), httpEtag: `"tag-of-${key}"` }
  }
  const builds: BuildsBucket = {
    head: async (key) => {
      const object = found(key)
      return object ? { size: object.bytes.length, httpEtag: object.httpEtag } : null
    },
    get: async (key, options) => {
      const object = found(key)
      if (!object) return null
      const { offset = 0, length = object.bytes.length } = options?.range ?? {}
      return {
        size: object.bytes.length,
        httpEtag: object.httpEtag,
        body: new Blob([object.bytes.slice(offset, offset + length)]).stream(),
      }
    },
  }
  return { builds, asked }
}

const get = (path: string, headers: Record<string, string> = {}, method = 'GET') =>
  new Request(`${ORIGIN}${path}`, { method, headers })

const serve = (path: string, headers: Record<string, string> = {}, method = 'GET') =>
  handleDownloads(get(path, headers, method), bucket().builds)

test('/api/version answers the manifest, briefly cached', async () => {
  const res = await serve('/api/version')
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8')
  assert.equal(res.headers.get('cache-control'), 'public, max-age=300')
  assert.equal(res.headers.get('etag'), '"tag-of-version.json"')
  assert.equal(res.headers.get('content-length'), String(MANIFEST.length))
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(await res.text(), MANIFEST)

  const head = await serve('/api/version', {}, 'HEAD')
  assert.equal(head.status, 200)
  assert.equal(head.headers.get('content-length'), String(MANIFEST.length))
  assert.equal(await head.text(), '')

  const same = await serve('/api/version', { 'if-none-match': '"tag-of-version.json"' })
  assert.equal(same.status, 304)
  assert.equal(await same.text(), '')
})

test('nothing published: 404 in JSON, not cached', async () => {
  for (const path of ['/api/version', BUILD]) {
    for (const method of ['GET', 'HEAD']) {
      const res = await handleDownloads(get(path, {}, method), bucket({}).builds)
      assert.equal(res.status, 404, `${method} ${path}`)
      assert.equal(res.headers.get('cache-control'), 'no-store')
      assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8')
    }
  }
  const res = await handleDownloads(get('/api/version'), bucket({}).builds)
  assert.deepEqual(await res.json(), { error: 'no release published yet' })
})

test('a build: the whole file, as an attachment, cached for good', async () => {
  const res = await serve(BUILD)
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('content-type'), 'application/zip')
  assert.equal(res.headers.get('content-length'), String(BYTES.length))
  assert.equal(
    res.headers.get('content-disposition'),
    'attachment; filename="ai-agent-0.0.3-macos.zip"',
  )
  assert.equal(res.headers.get('cache-control'), 'public, max-age=31536000, immutable')
  assert.equal(res.headers.get('accept-ranges'), 'bytes')
  assert.equal(res.headers.get('etag'), `"tag-of-${KEY}"`)
  assert.equal(await res.text(), BYTES)

  const linux = 'ai-agent-10.20.30-linux.tar.gz'
  const tar = await handleDownloads(
    get(`/builds/10.20.30/${linux}`),
    bucket({ [`10.20.30/${linux}`]: 'tar' }).builds,
  )
  assert.equal(tar.status, 200)
  assert.equal(tar.headers.get('content-type'), 'application/gzip')

  const head = await serve(BUILD, { range: 'bytes=0-1' }, 'HEAD')
  assert.equal(head.status, 200, 'HEAD ignores Range')
  assert.equal(head.headers.get('content-length'), String(BYTES.length))
  assert.equal(head.headers.get('content-range'), null)
  assert.equal(await head.text(), '')
})

test('If-None-Match: 304 without the bytes', async () => {
  const etag = `"tag-of-${KEY}"`
  for (const header of [etag, `W/${etag}`, `"other", ${etag}`, '*']) {
    const res = await serve(BUILD, { 'if-none-match': header })
    assert.equal(res.status, 304, header)
    assert.equal(res.headers.get('etag'), etag)
    assert.equal(res.headers.get('cache-control'), 'public, max-age=31536000, immutable')
    assert.equal(await res.text(), '')
  }
  assert.equal((await serve(BUILD, { 'if-none-match': '"other"' })).status, 200)
})

test('Range: one range of bytes is 206, past the end 416, anything else the whole file', async () => {
  const size = BYTES.length
  const cases: [string, number, number][] = [
    ['bytes=0-1', 0, 1],
    ['bytes=3-6', 3, 6],
    ['bytes=5-', 5, size - 1],
    ['bytes=-4', size - 4, size - 1],
    ['bytes=-999', 0, size - 1],
    ['bytes=2-999', 2, size - 1],
  ]
  for (const [range, first, last] of cases) {
    const res = await serve(BUILD, { range })
    assert.equal(res.status, 206, range)
    assert.equal(res.headers.get('content-range'), `bytes ${first}-${last}/${size}`, range)
    assert.equal(res.headers.get('content-length'), String(last - first + 1), range)
    assert.equal(await res.text(), BYTES.slice(first, last + 1), range)
  }
  for (const range of [`bytes=${size}-`, 'bytes=999-1000', 'bytes=-0']) {
    const res = await serve(BUILD, { range })
    assert.equal(res.status, 416, range)
    assert.equal(res.headers.get('content-range'), `bytes */${size}`)
    assert.equal(res.headers.get('cache-control'), 'no-store')
  }
  for (const range of ['bytes=0-1,3-4', 'bytes=5-2', 'bytes=-', 'items=0-1', 'bytes=a-b']) {
    const res = await serve(BUILD, { range })
    assert.equal(res.status, 200, range)
    assert.equal(await res.text(), BYTES)
  }
  // If-Range: the part only if the client's copy is of this very file.
  const resumed = await serve(BUILD, { range: 'bytes=3-', 'if-range': `"tag-of-${KEY}"` })
  assert.equal(resumed.status, 206)
  for (const tag of ['"older"', `W/"tag-of-${KEY}"`, 'Tue, 01 Dec 2026 00:00:00 GMT']) {
    const res = await serve(BUILD, { range: 'bytes=3-', 'if-range': tag })
    assert.equal(res.status, 200, tag)
  }
  assert.deepEqual(parseRange('bytes=0-', 0), 'unsatisfiable')
  assert.deepEqual(parseRange('bytes=-5', 0), 'unsatisfiable')
  assert.equal(parseRange(null, 10), undefined)
})

test('only a build’s own path reaches the bucket: no other key, nothing under staging/', async () => {
  const { builds, asked } = bucket({
    'version.json': MANIFEST,
    'staging/1/ai-agent-0.0.3-macos.zip': 'staged',
    [KEY]: BYTES,
  })
  for (const path of [
    '/builds/',
    '/builds/version.json',
    '/builds/staging/1/ai-agent-0.0.3-macos.zip',
    '/builds/staging/ai-agent-0.0.3-macos.zip',
    '/builds/0.0.3/ai-agent-0.0.4-macos.zip',
    '/builds/0.0.3/ai-agent-0.0.3-macos.zip/',
    '/builds/0.0.3/ai-agent-0.0.3-macos.tar.gz',
    '/builds/0.0.3/ai-agent-0.0.3-linux.zip',
    '/builds/0.0.3/AI-AGENT-0.0.3-macos.zip',
    '/builds/0.0.3%2Fai-agent-0.0.3-macos.zip',
    '/builds/0.0.3/ai-agent-0.0.3-macos%2Ezip',
    '/builds/0.0.3+1/ai-agent-0.0.3+1-macos.zip',
    '/builds/v0.0.3/ai-agent-v0.0.3-macos.zip',
    '/builds//0.0.3/ai-agent-0.0.3-macos.zip',
    `/builds/latest/ai-agent-latest-macos.zip`,
  ]) {
    const res = await handleDownloads(get(path), builds)
    assert.equal(res.status, 404, path)
    assert.equal(res.headers.get('cache-control'), 'no-store')
  }
  assert.deepEqual(asked, [])
})

test('GET and HEAD only; 503 without the bucket', async () => {
  for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) {
    for (const path of ['/api/version', BUILD]) {
      const { builds, asked } = bucket()
      const res = await handleDownloads(get(path, {}, method), builds)
      assert.equal(res.status, 405, `${method} ${path}`)
      assert.equal(res.headers.get('allow'), 'GET, HEAD')
      assert.deepEqual(asked, [])
    }
  }
  for (const path of ['/api/version', BUILD]) {
    const res = await handleDownloads(get(path), undefined)
    assert.equal(res.status, 503, path)
    assert.equal(res.headers.get('cache-control'), 'no-store')
  }
  assert.equal((await handleDownloads(get('/builds/x'), undefined)).status, 404)
})

test('the Worker routes /api/version and /builds/ to the bucket, nothing else', async () => {
  const assets: string[] = []
  const env: Env = {
    ASSETS: {
      fetch: async (request) => {
        assets.push(new URL(request.url).pathname)
        return new Response('page')
      },
    },
    BUILDS: bucket().builds,
  }
  assert.equal(await (await handleRequest(get('/api/version'), env)).text(), MANIFEST)
  assert.equal(await (await handleRequest(get(`${BUILD}?x=1`), env)).text(), BYTES)
  assert.equal((await handleRequest(get('/builds/nothing'), env)).status, 404)
  for (const path of ['/api/version/', '/api/versions', '/builds', '/download/'])
    assert.equal(await (await handleRequest(get(path), env)).text(), 'page', path)
  assert.deepEqual(assets, ['/api/version/', '/api/versions', '/builds', '/download/'])
})
