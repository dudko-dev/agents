// The BUILT site (apps/site/dist, with the app under /app/), served as Cloudflare serves it for the
// browser tests: files by path (a directory's index.html), the rewrites of apps/site/public/_redirects
// (a saved chat's /app/chat/<id> answers the app's page), and the headers of
// apps/site/public/_headers applied rule by rule - the app's Content-Security-Policy included.
// For the tests only, every CSP gets `report-uri /__csp-report`: a violation in a page, a worker or
// the service worker is collected, and `GET /__csp-reports` lists them (the policy is otherwise
// exactly the one deployed). `node e2e/serve-site.mjs <port>`.
import { createServer } from 'node:http'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, normalize } from 'node:path'

const port = Number(process.argv[2] ?? 4190)
const SITE = new URL('../../site/dist/', import.meta.url).pathname
if (!existsSync(join(SITE, 'app', 'index.html'))) {
  console.error('apps/site/dist/app is missing: run `pnpm nx build site` first')
  process.exit(1)
}

/** `_headers`: a path pattern (`*` = anything), then indented `Name: value` lines. */
const rules = []
for (const line of readFileSync(join(SITE, '_headers'), 'utf8').split('\n')) {
  if (!line.trim() || line.trim().startsWith('#')) continue
  if (!/^\s/.test(line)) {
    const pattern = line.trim()
    const re = new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`)
    rules.push({ re, headers: [] })
  } else {
    const at = line.indexOf(':')
    rules.at(-1)?.headers.push([line.slice(0, at).trim(), line.slice(at + 1).trim()])
  }
}
const headersFor = (path) => {
  const out = new Map()
  for (const { re, headers } of rules) {
    if (!re.test(path)) continue
    for (const [name, value] of headers) {
      const key = name.toLowerCase()
      out.set(key, out.has(key) ? `${out.get(key)}, ${value}` : value)
    }
  }
  const csp = out.get('content-security-policy')
  if (csp) out.set('content-security-policy', `${csp}; report-uri /__csp-report`)
  return out
}

/**
 * `_redirects`: `from to status` per line, as Cloudflare's static assets read it - a `*` matches
 * the rest of the path, a `:name` one segment (never a slash); 200 REWRITES (the target is served
 * at the address asked, with that address's headers), any other status redirects.
 */
const redirects = existsSync(join(SITE, '_redirects'))
  ? readFileSync(join(SITE, '_redirects'), 'utf8')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'))
      .map((line) => {
        const [from, to, status] = line.split(/\s+/)
        const re = new RegExp(
          `^${from
            .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
            .replace(/\*/g, '.*')
            .replace(/:[A-Za-z0-9_]+/g, '[^/]+')}$`,
        )
        return { re, to, status: Number(status) || 302 }
      })
  : []
const redirectFor = (path) => redirects.find((r) => r.re.test(path))

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
}

const reports = []
createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x')
  if (url.pathname === '/__csp-report' && req.method === 'POST') {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      try {
        reports.push(JSON.parse(body)['csp-report'] ?? JSON.parse(body))
      } catch {
        reports.push({ raw: body })
      }
      res.writeHead(204).end()
    })
    return
  }
  if (url.pathname === '/__csp-reports') {
    if (req.method === 'DELETE') reports.length = 0
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(reports))
    return
  }
  const moved = redirectFor(url.pathname)
  if (moved && moved.status !== 200) {
    res.writeHead(moved.status, {
      location: moved.to,
      ...Object.fromEntries(headersFor(url.pathname)),
    })
    return res.end()
  }
  // A rewrite serves its target's file; the headers stay the ones of the address asked.
  const path = normalize(decodeURIComponent(moved ? moved.to : url.pathname))
  let file = join(SITE, path)
  if (!file.startsWith(SITE)) return res.writeHead(400).end()
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
  if (!existsSync(file) || !statSync(file).isFile()) {
    // A path that is not a file: the site's 404 page, as Cloudflare answers.
    const headers = Object.fromEntries(headersFor(url.pathname))
    res.writeHead(404, { ...headers, 'content-type': 'text/html; charset=utf-8' })
    return res.end(readFileSync(join(SITE, '404.html')))
  }
  const headers = Object.fromEntries(headersFor(url.pathname))
  res.writeHead(200, {
    'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
    ...headers,
  })
  res.end(readFileSync(file))
}).listen(port, '127.0.0.1', () => console.log(`site on http://127.0.0.1:${port}/`))
