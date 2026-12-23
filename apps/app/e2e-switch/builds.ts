// The build before the switch, served to one page in place of the preview server's build with it:
// the same origin, so the same databases, as when a deploy replaces one with the other.
import { existsSync, readFileSync, statSync } from 'node:fs'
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
