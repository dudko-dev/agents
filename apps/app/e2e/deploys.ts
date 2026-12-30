/**
 * Successive deployments of the built app on one origin, from a server of its own (a service
 * worker's update check cannot be routed by Playwright).
 */
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { extname, join, resolve } from 'node:path'

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.gz': 'application/gzip',
}

/** `A` is `dist` as built; `B` and `C` are deployments after it. */
export type Build = 'A' | 'B' | 'C'
/** `hang`: the connection is up and nothing is answered. `down`: no connection. */
export type Mode = 'ok' | 'hang' | 'down'

/**
 * The app under /app/. A later build has its entry script under another name (the one before is
 * gone from the server), its own version in `sw.js` and `<meta name="e2e-build">` in its page.
 */
export const serveDeploys = async () => {
  const dist = resolve(import.meta.dirname, '..', 'dist')
  const read = (file: string) => readFileSync(join(dist, file), 'utf8')
  const version = /"version":"([0-9a-f]{16})"/.exec(read('sw.js'))![1]!
  const entry = /\/app\/assets\/(main-[\w-]+)\.js/.exec(read('index.html'))![1]!
  const entryOf = (build: Build) => (build === 'A' ? `${entry}.js` : `${entry}.${build}.js`)
  const versionOf = (build: Build) => (build === 'A' ? version : build.toLowerCase().repeat(16))

  let build: Build = 'A'
  let mode: Mode = 'ok'
  const hung = new Set<Socket>()
  let held: Promise<void> | undefined
  const asked: string[] = []

  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url!, 'http://x').pathname)
    asked.push(path)
    if (mode === 'down') return void req.socket.destroy()
    if (mode === 'hang') return void hung.add(req.socket)
    const answer = () => {
      let name = path.replace(/^\/app\/?/, '')
      // A deployment removes the files of the one before it.
      if (name === `assets/${entryOf(build)}`) name = `assets/${entry}.js`
      else if (name === `assets/${entry}.js`) name = 'assets/gone'
      let file = join(dist, name)
      if (!file.startsWith(dist) || !existsSync(file) || statSync(file).isDirectory()) {
        if (name.startsWith('assets/')) return void res.writeHead(404).end()
        file = join(dist, 'index.html')
      }
      res.writeHead(200, {
        'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
        // As the site's `_headers` has it: kept, and asked for again before use.
        'cache-control': 'max-age=0, must-revalidate',
      })
      if (build === 'A' || !/\.(html|js|css)$/.test(file))
        return void createReadStream(file).pipe(res)
      let body = readFileSync(file, 'utf8').replaceAll(`${entry}.js`, entryOf(build))
      if (file === join(dist, 'sw.js')) body = body.replace(version, versionOf(build))
      if (file === join(dist, 'index.html'))
        body = body.replace('</head>', `<meta name="e2e-build" content="${build}"></head>`)
      res.end(body)
    }
    if (held && path.endsWith(`/${entryOf(build)}`)) void held.then(answer)
    else answer()
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/app/`,
    /** The paths asked for, in order. */
    asked,
    deploy: (next: Build) => (build = next),
    /** Leaving `hang` drops what was left unanswered. */
    answer: (next: Mode) => {
      mode = next
      if (next !== 'hang') for (const socket of hung) socket.destroy()
    },
    /** The deployed entry script is not answered until the returned function is called. */
    holdEntry: (): (() => void) => {
      let release!: () => void
      held = new Promise((ok) => (release = ok))
      return release
    },
    /** The shell's cache of a build. */
    cacheOf: (of: Build) => `agent-app-shell-${versionOf(of)}`,
    close: () => {
      server.closeAllConnections()
      server.close()
    },
  }
}
