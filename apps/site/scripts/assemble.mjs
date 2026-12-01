// The site is one directory as it is served: the Astro build, the demo under /demo/, the
// pipeline editor under /pipeline/, the app under /app/ and Pipeline Studio under /studio/. The first two are built by apps/demo
// (nx runs it first: `demo` is a dependency of this project) - one Vite project with two pages, so
// the pipeline page's scripts and styles are among the demo's, under /demo/assets/ (which is what
// `_headers` caches). The app is apps/app (also a dependency), its own Vite project with base /app/.
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const built = resolve(here, '../../demo/dist')
const dist = resolve(here, '../dist')
const SITE = 'https://agent.dudko.dev'

// [directory of apps/demo/dist, where it goes in the site, what it is]
const PARTS = [
  ['demo', 'demo', 'the demo'],
  ['pipeline', 'pipeline', 'the pipeline editor'],
]

for (const [from, to, what] of PARTS) {
  const source = resolve(built, from)
  if (!existsSync(resolve(source, 'index.html'))) {
    throw new Error(
      `${what} is not built (${source}/index.html is missing): run \`pnpm nx build demo\` first`,
    )
  }
  const target = resolve(dist, to)
  rmSync(target, { recursive: true, force: true })
  cpSync(source, target, { recursive: true })
}

// The app: apps/app/dist as a whole, under /app/ - its page, hashed assets, workers, WebAssembly,
// the manifest, the icons and the service worker (which must be at /app/sw.js: its scope is /app/).
const appBuilt = resolve(here, '../../app/dist')
for (const file of ['index.html', 'sw.js', 'manifest.webmanifest']) {
  if (!existsSync(resolve(appBuilt, file))) {
    throw new Error(
      `the app is not built (${appBuilt}/${file} is missing): run \`pnpm nx build app\` first`,
    )
  }
}
const appTarget = resolve(dist, 'app')
rmSync(appTarget, { recursive: true, force: true })
cpSync(appBuilt, appTarget, { recursive: true })
const appPage = readFileSync(resolve(appTarget, 'index.html'), 'utf8')
for (const [, url] of appPage.matchAll(/(?:src|href)="(\/app\/[^"]+)"/g)) {
  if (!existsSync(resolve(dist, `.${url}`)))
    throw new Error(`the app's page names ${url}, which is not in the site`)
}
const appManifest = JSON.parse(readFileSync(resolve(appTarget, 'manifest.webmanifest'), 'utf8'))
if (
  appManifest.scope !== '/app/' ||
  appManifest.start_url !== '/app/' ||
  appManifest.id !== '/app/'
) {
  throw new Error('apps/app manifest.webmanifest: id, scope and start_url must be /app/')
}

// Pipeline Studio: apps/studio/dist as a whole, under /studio/ (its own Vite project, base
// /studio/; a dependency of this project, so nx builds it first). Not in the sitemap: the page is
// a tool for an executor of one's own (`noindex`), not content.
const studioBuilt = resolve(here, '../../studio/dist')
if (!existsSync(resolve(studioBuilt, 'index.html'))) {
  throw new Error(
    `Pipeline Studio is not built (${studioBuilt}/index.html is missing): run \`pnpm nx build studio\` first`,
  )
}
const studioTarget = resolve(dist, 'studio')
rmSync(studioTarget, { recursive: true, force: true })
cpSync(studioBuilt, studioTarget, { recursive: true })
const studioPage = readFileSync(resolve(studioTarget, 'index.html'), 'utf8')
for (const [, url] of studioPage.matchAll(/(?:src|href)="(\/studio\/[^"]+)"/g)) {
  if (!existsSync(resolve(dist, `.${url}`)))
    throw new Error(`the Studio's page names ${url}, which is not in the site`)
}
if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(studioPage)) {
  throw new Error('the Studio page has an inline script: its Content-Security-Policy refuses it')
}

// The page's assets must be where its HTML says they are.
const page = readFileSync(resolve(dist, 'pipeline/index.html'), 'utf8')
for (const [, url] of page.matchAll(/(?:src|href)="(\/demo\/[^"]+)"/g)) {
  if (!existsSync(resolve(dist, `.${url}`))) {
    throw new Error(`the pipeline page names ${url}, which is not in the site`)
  }
}

// The sitemap is written by Astro from its own pages. The demo, the pipeline editor and the app
// are pages of the site that Astro did not build: add them. (A file for crawlers; nothing in the interface
// links to it.)
const sitemap = resolve(dist, 'sitemap-0.xml')
if (!existsSync(sitemap)) throw new Error('sitemap-0.xml is missing from the Astro build')
let xml = readFileSync(sitemap, 'utf8')
if (!xml.includes('</urlset>')) throw new Error('sitemap-0.xml has no </urlset> to add a page to')
for (const path of ['/demo/', '/pipeline/', '/app/']) {
  const loc = `<url><loc>${SITE}${path}</loc></url>`
  if (!xml.includes(loc)) xml = xml.replace('</urlset>', `${loc}</urlset>`)
}
writeFileSync(sitemap, xml)

// The demo's OAuth client ID metadata document (CIMD, public/oauth/client.json): an authorization
// server takes its address as the client's ID and sends the user back only to the addresses it
// lists. It must name itself, and the two pages that sign in to MCP servers - exactly the
// redirect address the React hooks compute there (origin + path).
const cimdUrl = `${SITE}/oauth/client.json`
const cimdPath = resolve(dist, 'oauth/client.json')
if (!existsSync(cimdPath))
  throw new Error('oauth/client.json (the demo’s CIMD) is missing from the build')
const cimd = JSON.parse(readFileSync(cimdPath, 'utf8'))
const redirects = ['/demo/', '/pipeline/'].map((path) => `${SITE}${path}`)
if (cimd.client_id !== cimdUrl) {
  throw new Error(`oauth/client.json: client_id must be its own address, ${cimdUrl}`)
}
if (JSON.stringify(cimd.redirect_uris) !== JSON.stringify(redirects)) {
  throw new Error(`oauth/client.json: redirect_uris must be ${redirects.join(', ')}`)
}
if (cimd.token_endpoint_auth_method !== 'none') {
  throw new Error('oauth/client.json: a page holds no secret - token_endpoint_auth_method "none"')
}
const demoCimd = readFileSync(resolve(here, '../../demo/src/oauth-client.ts'), 'utf8')
if (!demoCimd.includes(`'${cimdUrl}'`)) {
  throw new Error(`apps/demo/src/oauth-client.ts does not name ${cimdUrl}`)
}

console.log(
  'assembled: the demo is under dist/demo/, the pipeline editor under dist/pipeline/, the app under dist/app/, the Studio under dist/studio/',
)
