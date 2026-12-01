import { existsSync, readFileSync, statSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url))

// Served at https://agent.dudko.dev/studio/ (apps/site/scripts/assemble.mjs copies `dist` there).
const base = (process.env.STUDIO_BASE ?? '/studio/').replace(/\/*$/, '/')

// The Content-Security-Policy the site serves /studio/* with (apps/site/public/_headers): the
// preview server sends the same one, so the browser tests run the page under it.
const sitePolicy = (): string => {
  const headers = readFileSync(at('../site/public/_headers'), 'utf8')
  const m = /^\/studio\/\*\n\s+Content-Security-Policy: (.+)$/m.exec(headers)
  if (!m) throw new Error('apps/site/public/_headers has no Content-Security-Policy for /studio/*')
  return m[1]!
}

// The live site preview (src/site-preview.ts). On the site it is the sandbox Worker's static files
// (apps/app-sandbox/public, on agent-demo-apps.dudko.workers.dev); here the dev and preview servers
// answer the same files, with the same headers (its public/_headers), under the OTHER loopback
// name on the same port - another origin and another site, as on the site. Two words change, both
// to the one origin that may frame it here: Studio's production origin in its frame-ancestors and
// in protocol.js's list becomes the Studio's loopback address; and the Studio's own frame-src
// names this loopback address instead of the Worker's. Nothing else is rewritten.
const PREVIEW_ORIGIN = 'https://agent-demo-apps.dudko.workers.dev'
const STUDIO_ORIGIN = 'https://agent.dudko.dev'
const OTHER_LOOPBACK: Record<string, string> = { localhost: '127.0.0.1', '127.0.0.1': 'localhost' }
const SANDBOX_PUBLIC = at('../app-sandbox/public')

const previewHeaders = (): Record<string, string> => {
  const text = readFileSync(`${SANDBOX_PUBLIC}/_headers`, 'utf8')
  const out: Record<string, string> = {}
  let inRule = false
  for (const line of text.split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue
    if (!/^\s/.test(line)) {
      inRule = line.trim() === '/site-preview/*'
      continue
    }
    if (!inRule) continue
    const i = line.indexOf(':')
    out[line.slice(0, i).trim()] = line.slice(i + 1).trim()
  }
  return out
}

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
}

const loopback = (req: IncomingMessage) => {
  const [hostname, port] = (req.headers.host ?? '').split(':')
  const other = hostname ? OTHER_LOOPBACK[hostname] : undefined
  return other ? { other: `http://${other}${port ? `:${port}` : ''}` } : undefined
}

const sitePreview = (): Plugin => {
  const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const path = (req.url ?? '').split(/[?#]/)[0]!
    if (!path.startsWith('/site-preview/v1/')) return next()
    const where = loopback(req)
    if (!where) return next()
    let file = `${SANDBOX_PUBLIC}${path}`
    if (file.endsWith('/')) file += 'index.html'
    if (path.includes('..') || !existsSync(file) || !statSync(file).isFile()) {
      res.statusCode = 404
      res.end('Not found')
      return
    }
    const headers = previewHeaders()
    headers['Content-Security-Policy'] = headers['Content-Security-Policy']!.replaceAll(
      STUDIO_ORIGIN,
      where.other,
    )
    delete headers['Strict-Transport-Security']
    for (const [k, v] of Object.entries(headers)) res.setHeader(k, v)
    res.setHeader('Content-Type', TYPES[file.split('.').pop()!] ?? 'application/octet-stream')
    let body = readFileSync(file, 'utf8')
    if (file.endsWith('/protocol.js'))
      body = body.replaceAll(`'${STUDIO_ORIGIN}'`, `'${where.other}'`)
    res.end(body)
  }
  // The Studio's own pages: the site's policy, its frame-src the preview of this server.
  const policy = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const where = loopback(req)
    const p = sitePolicy()
    res.setHeader(
      'Content-Security-Policy',
      where ? p.replace(`frame-src ${PREVIEW_ORIGIN}`, `frame-src ${where.other}`) : p,
    )
    next()
  }
  return {
    name: 'studio-site-preview',
    configureServer: (server) => void server.middlewares.use(middleware),
    configurePreviewServer: (server) => {
      server.middlewares.use(middleware)
      server.middlewares.use(policy)
    },
  }
}

export default defineConfig({
  base,
  plugins: [react(), sitePreview()],
  resolve: {
    // One copy of each (two Reacts break every hook; one core per page).
    dedupe: ['react', 'react-dom', '@dudko.dev/agent-web', 'ai', 'zod'],
  },
  server: { port: 5175, strictPort: true },
})
