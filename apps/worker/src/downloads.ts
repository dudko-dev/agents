/**
 * The desktop downloads of the Flutter app (macOS, Windows, Linux - the builds outside the
 * stores): `GET /api/version` answers the release manifest and `/builds/<version>/<name>` streams
 * one build, both from the R2 bucket `agents-builds` (the binding `BUILDS`), which
 * `.github/workflows/publish-desktop.yml` writes. Read-only: nothing here can change the bucket.
 */

export const VERSION_PATH = '/api/version'
export const BUILDS_PREFIX = '/builds/'
/** The release manifest's key in the bucket. */
export const MANIFEST_KEY = 'version.json'

/**
 * The one shape a build's path has: `/builds/<x.y.z>/ai-agent-<the same x.y.z>-<platform>.<ext>`.
 * Matched on the path as it arrives (nothing is percent-decoded), so no other key of the bucket
 * can be named: not the manifest, not anything under another prefix.
 */
export const BUILD_PATH =
  /^\/builds\/(\d{1,5}\.\d{1,5}\.\d{1,5})\/(ai-agent-\1-(?:macos\.zip|windows\.zip|linux\.tar\.gz))$/

/** What the Worker uses of an R2 object (`head`). */
export interface BuildsObject {
  size: number
  /** The entity tag, quoted, as it goes into the `ETag` header. */
  httpEtag: string
}

/** ...and of one with its bytes (`get`). */
export interface BuildsBody extends BuildsObject {
  body: ReadableStream
}

/** What the Worker uses of the R2 bucket. */
export interface BuildsBucket {
  head(key: string): Promise<BuildsObject | null>
  get(key: string, options?: { range: ByteRange }): Promise<BuildsBody | null>
}

export interface ByteRange {
  offset: number
  length: number
}

// A published build's bytes never change (the publisher refuses to overwrite them), its address
// has the version in it. The manifest changes with every release.
const BUILD_CACHE = 'public, max-age=31536000, immutable'
const VERSION_CACHE = 'public, max-age=300'

const error = (status: number, message: string, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify({ error: message }), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...headers,
    },
  })

/** `If-None-Match`: `*`, or a list of tags compared weakly (RFC 9110, 13.1.2). */
const noneMatch = (header: string | null, etag: string): boolean => {
  if (header === null) return false
  if (header.trim() === '*') return true
  const strong = (tag: string) => tag.trim().replace(/^W\//, '')
  return header.split(',').some((tag) => strong(tag) === strong(etag))
}

/**
 * One `bytes=` range of an object of `size` bytes. `undefined`: no range to honour (none, not
 * bytes, several, or malformed - the whole object is the answer); `'unsatisfiable'`: it starts
 * past the end (416).
 */
export const parseRange = (
  header: string | null,
  size: number,
): ByteRange | 'unsatisfiable' | undefined => {
  const match = header === null ? null : /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match) return undefined
  const [, first = '', last = ''] = match
  if (first === '') {
    if (last === '') return undefined
    const length = Math.min(Number(last), size)
    return length === 0 ? 'unsatisfiable' : { offset: size - length, length }
  }
  const offset = Number(first)
  if (last !== '' && Number(last) < offset) return undefined
  if (offset >= size) return 'unsatisfiable'
  const end = last === '' ? size - 1 : Math.min(Number(last), size - 1)
  return { offset, length: end - offset + 1 }
}

const manifest = async (request: Request, bucket: BuildsBucket): Promise<Response> => {
  const object =
    request.method === 'HEAD' ? await bucket.head(MANIFEST_KEY) : await bucket.get(MANIFEST_KEY)
  if (!object) return error(404, 'no release published yet')
  const headers = new Headers({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': VERSION_CACHE,
    etag: object.httpEtag,
    'x-content-type-options': 'nosniff',
  })
  if (noneMatch(request.headers.get('if-none-match'), object.httpEtag)) {
    return new Response(null, { status: 304, headers })
  }
  headers.set('content-length', String(object.size))
  // `head` has no body.
  return new Response((object as Partial<BuildsBody>).body ?? null, { headers })
}

const build = async (
  request: Request,
  bucket: BuildsBucket,
  version: string,
  name: string,
): Promise<Response> => {
  const key = `${version}/${name}`
  const found = await bucket.head(key)
  if (!found) return error(404, 'not found')
  const headers = new Headers({
    'content-type': name.endsWith('.zip') ? 'application/zip' : 'application/gzip',
    // The name is one of the three BUILD_PATH allows: nothing in it needs quoting.
    'content-disposition': `attachment; filename="${name}"`,
    'cache-control': BUILD_CACHE,
    etag: found.httpEtag,
    'accept-ranges': 'bytes',
    'x-content-type-options': 'nosniff',
  })
  if (noneMatch(request.headers.get('if-none-match'), found.httpEtag)) {
    return new Response(null, { status: 304, headers })
  }
  if (request.method === 'HEAD') {
    headers.set('content-length', String(found.size))
    return new Response(null, { headers })
  }
  // `If-Range` with any other tag (or a date): the client's part is of another file.
  const ifRange = request.headers.get('if-range')
  const range =
    ifRange === null || ifRange === found.httpEtag
      ? parseRange(request.headers.get('range'), found.size)
      : undefined
  if (range === 'unsatisfiable') {
    return error(416, 'range not satisfiable', { 'content-range': `bytes */${found.size}` })
  }
  const object = await bucket.get(key, range ? { range } : undefined)
  if (!object) return error(404, 'not found')
  headers.set('content-length', String(range ? range.length : found.size))
  if (range) {
    const end = range.offset + range.length - 1
    headers.set('content-range', `bytes ${range.offset}-${end}/${found.size}`)
  }
  return new Response(object.body, { status: range ? 206 : 200, headers })
}

/** `/api/version` and everything under `/builds/`. Without the binding: 503. */
export const handleDownloads = async (
  request: Request,
  bucket: BuildsBucket | undefined,
): Promise<Response> => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return error(405, 'method not allowed', { allow: 'GET, HEAD' })
  }
  const { pathname } = new URL(request.url)
  const path = pathname === VERSION_PATH ? undefined : BUILD_PATH.exec(pathname)
  if (path === null) return error(404, 'not found')
  if (!bucket) return error(503, 'downloads are not configured')
  if (path === undefined) return manifest(request, bucket)
  return build(request, bucket, path[1] as string, path[2] as string)
}
