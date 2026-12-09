// The site is one directory as it is served: the Astro build, the demo under /demo/, the app under
// /app/ and Pipeline Studio under /studio/. The demo is built by apps/demo (nx runs it first: `demo`
// is a dependency of this project). The app is apps/app (also a dependency), its own Vite project
// with base /app/. The pipeline editor that was at /pipeline/ is Pipeline Studio now:
// public/_redirects sends /pipeline/ there (301), and nothing may be built at /pipeline/ again.
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const built = resolve(here, '../../demo/dist')
const dist = resolve(here, '../dist')
const SITE = 'https://agent.dudko.dev'

// [directory of apps/demo/dist, where it goes in the site, what it is]
const PARTS = [['demo', 'demo', 'the demo']]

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
// /studio/; a dependency of this project, so nx builds it first). A public page like the app and
// the demo: in the sitemap, indexable.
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
// A JSON-LD block is data, not a script: the browser never runs it, and CSP does not apply to it.
if (/<script(?![^>]*\b(?:src=|type="application\/ld\+json"))[^>]*>/i.test(studioPage)) {
  throw new Error('the Studio page has an inline script: its Content-Security-Policy refuses it')
}

// /pipeline/ moved to /studio/ (public/_redirects): a page built there would never be reached.
if (existsSync(resolve(dist, 'pipeline'))) {
  throw new Error('dist/pipeline/ exists, but /pipeline/ redirects to /studio/ (public/_redirects)')
}
const redirectRules = readFileSync(resolve(dist, '_redirects'), 'utf8')
  .split('\n')
  .map((line) => line.trim().split(/\s+/).join(' '))
for (const from of ['/pipeline/', '/pipeline']) {
  if (!redirectRules.includes(`${from} /studio/ 301`)) {
    throw new Error(`_redirects must send ${from} to /studio/ (301)`)
  }
}
// The deep links of the app and of Studio (apps/app/src/routes.ts, apps/studio/src/routes.ts):
// without these rewrites a saved chat's or a pipeline's address would answer the 404 page - and a
// splat under /app/ or /studio/ would answer every unknown path there with a 200.
const DEEP_LINKS = [
  '/app/chat/:id /app/ 200',
  '/studio/pipeline/:id /studio/ 200',
  '/studio/pipeline/:id/v/:version /studio/ 200',
  '/studio/import/:id /studio/ 200',
]
for (const rule of DEEP_LINKS) {
  if (!redirectRules.includes(rule)) throw new Error(`_redirects must have \`${rule}\``)
}
const rewrites = redirectRules.filter((line) => / 200$/.test(line))
if (rewrites.length !== DEEP_LINKS.length || rewrites.some((line) => line.includes('*'))) {
  throw new Error(`_redirects may rewrite only the deep links: ${rewrites.join(', ')}`)
}

// The pages Astro did not build - the demo, the app and the Studio - are public pages of the site:
// indexable, each with its own canonical. A `noindex` here would hide one from search.
const MOUNTED = ['/demo/', '/app/', '/studio/']
for (const path of MOUNTED) {
  const page = readFileSync(resolve(dist, `.${path}index.html`), 'utf8')
  if (/<meta[^>]+name="robots"[^>]+noindex/i.test(page)) {
    throw new Error(`${path}index.html is noindex, but it is a public page of the site`)
  }
  if (!page.includes(`<link rel="canonical" href="${SITE}${path}"`)) {
    throw new Error(`${path}index.html must carry its own canonical, ${SITE}${path}`)
  }
}

// The sitemap is written by Astro from its own pages (sitemap-0.xml, under sitemap-index.xml); the
// mounted pages are added to it. Then the same list as one /sitemap.xml, the well-known address
// robots.txt names (sitemap-index.xml stays: it may already be submitted somewhere). Files for
// crawlers; nothing in the interface links to them.
const sitemap = resolve(dist, 'sitemap-0.xml')
if (!existsSync(sitemap)) throw new Error('sitemap-0.xml is missing from the Astro build')
let xml = readFileSync(sitemap, 'utf8')
if (!xml.includes('</urlset>')) throw new Error('sitemap-0.xml has no </urlset> to add a page to')
for (const path of MOUNTED) {
  const loc = `<url><loc>${SITE}${path}</loc></url>`
  if (!xml.includes(loc)) xml = xml.replace('</urlset>', `${loc}</urlset>`)
}
writeFileSync(sitemap, xml)
writeFileSync(resolve(dist, 'sitemap.xml'), xml)

// The demo's OAuth client ID metadata document (CIMD, public/oauth/client.json): an authorization
// server takes its address as the client's ID and sends the user back only to the addresses it
// lists. It must name itself, and the two pages that sign in to MCP servers with it - the demo and
// Pipeline Studio - exactly the redirect address the React hooks compute there (origin + path).
const cimdUrl = `${SITE}/oauth/client.json`
const cimdPath = resolve(dist, 'oauth/client.json')
if (!existsSync(cimdPath))
  throw new Error('oauth/client.json (the demo’s CIMD) is missing from the build')
const cimd = JSON.parse(readFileSync(cimdPath, 'utf8'))
const redirects = ['/demo/', '/studio/'].map((path) => `${SITE}${path}`)
if (cimd.client_id !== cimdUrl) {
  throw new Error(`oauth/client.json: client_id must be its own address, ${cimdUrl}`)
}
if (JSON.stringify(cimd.redirect_uris) !== JSON.stringify(redirects)) {
  throw new Error(`oauth/client.json: redirect_uris must be ${redirects.join(', ')}`)
}
if (cimd.token_endpoint_auth_method !== 'none') {
  throw new Error('oauth/client.json: a page holds no secret - token_endpoint_auth_method "none"')
}
for (const client of ['demo', 'studio']) {
  const source = readFileSync(resolve(here, `../../${client}/src/oauth-client.ts`), 'utf8')
  if (!source.includes(`'${cimdUrl}'`)) {
    throw new Error(`apps/${client}/src/oauth-client.ts does not name ${cimdUrl}`)
  }
}

// The VS Code extension's CIMD (public/oauth/vscode.json): names itself, the extension's two
// desktop redirect URIs, no secret; and the extension names exactly this address.
const vscodeCimdUrl = `${SITE}/oauth/vscode.json`
const vscodeCimdPath = resolve(dist, 'oauth/vscode.json')
if (!existsSync(vscodeCimdPath)) throw new Error('oauth/vscode.json is missing from the build')
const vscodeCimd = JSON.parse(readFileSync(vscodeCimdPath, 'utf8'))
const vscodeRedirects = ['vscode', 'vscode-insiders'].map(
  (scheme) => `${scheme}://dudko-dev.dudko-agent/mcp-oauth`,
)
if (vscodeCimd.client_id !== vscodeCimdUrl) {
  throw new Error(`oauth/vscode.json: client_id must be its own address, ${vscodeCimdUrl}`)
}
if (JSON.stringify(vscodeCimd.redirect_uris) !== JSON.stringify(vscodeRedirects)) {
  throw new Error(`oauth/vscode.json: redirect_uris must be ${vscodeRedirects.join(', ')}`)
}
if (vscodeCimd.token_endpoint_auth_method !== 'none') {
  throw new Error('oauth/vscode.json: token_endpoint_auth_method must be "none"')
}
if (
  !readFileSync(resolve(here, '../../vscode/src/vscode-mcp.ts'), 'utf8').includes(
    `'${vscodeCimdUrl}'`,
  )
) {
  throw new Error(`apps/vscode/src/vscode-mcp.ts does not name ${vscodeCimdUrl}`)
}

console.log(
  'assembled: the demo is under dist/demo/, the app under dist/app/, the Studio under dist/studio/',
)
