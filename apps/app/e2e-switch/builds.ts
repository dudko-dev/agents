// The build before the switch, served to one page in place of the preview server's build with it:
// the same origin, so the same databases, as when a deploy replaces one with the other.
import { existsSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'

const OLD = process.env.SWITCH_OLD_DIST ?? fileURLToPath(new URL('../dist', import.meta.url))

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
}

const APP = /^https?:\/\/127\.0\.0\.1:\d+\/app\//

/** From now on this page's app is the old build (until `newBuild`). */
export const oldBuild = async (page: Page) => {
  if (!existsSync(join(OLD, 'index.html')))
    throw new Error(`no build before the switch at ${OLD}: build the app without it first`)
  await page.route(APP, (route) => {
    const path = new URL(route.request().url()).pathname.slice('/app/'.length)
    let file = join(OLD, normalize(path))
    if (!file.startsWith(OLD) || !existsSync(file) || !statSync(file).isFile())
      file = join(OLD, 'index.html')
    return route.fulfill({
      body: readFileSync(file),
      contentType: TYPES[extname(file)] ?? 'application/octet-stream',
    })
  })
}

export const newBuild = async (page: Page) => page.unroute(APP)

const NEW = fileURLToPath(new URL('../dist-switch', import.meta.url))

/**
 * The app under /app/ on a server of its own, serving the build `of()` names at that moment: what
 * a deploy does to an origin, for a test with a real service worker.
 */
export const serveBuilds = async (of: () => 'before' | 'switch' | 'down', before: string = OLD) => {
  const server = createServer((req, res) => {
    const build = of()
    // No answer at all, as with no network (`close` is the same, for good).
    if (build === 'down') return void req.socket.destroy()
    const root = build === 'before' ? before : NEW
    const path = new URL(req.url!, 'http://127.0.0.1').pathname
    if (!path.startsWith('/app/')) {
      res.writeHead(404).end()
      return
    }
    let file = join(root, normalize(path.slice('/app/'.length)))
    if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) {
      // A route of the app is its page; a file of another build is not there.
      if (extname(path)) {
        res.writeHead(404).end()
        return
      }
      file = join(root, 'index.html')
    }
    res.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-cache',
    })
    res.end(readFileSync(file))
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}/app/`,
    close: () => {
      server.closeAllConnections()
      server.close()
    },
  }
}
