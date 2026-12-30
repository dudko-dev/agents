// The site is one directory as it is served: the Astro build, the demo under /demo/, the app under
// /app/, Pipeline Studio under /studio/ and the Flutter app under /app-flutter/. The demo is
// built by apps/demo (nx runs it first: `demo` is a dependency of this project); the Flutter app
// by scripts/flutter-app.mjs (this project's nx target `flutter-app`, which `build` depends on). The app is apps/app (also a dependency), its own Vite project
// with base /app/. The pipeline editor that was at /pipeline/ is Pipeline Studio now:
// public/_redirects sends /pipeline/ there (301), and nothing may be built at /pipeline/ again.
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { appLinkFiles } from './app-links.mjs'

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

// The Flutter app: apps/app-flutter/build/site as a whole, under /app-flutter/ - the build
// scripts/flutter-app.mjs made for that address (`--base-href /app-flutter/`, the engine served
// from the page's own canvaskit/ and not from a CDN). A public page like the demo: in the sitemap,
// indexable. Flutter's files carry no hash in their names, so nothing of it is cached as immutable
// (public/_headers). Not copied: the engine's `.symbols` (debug symbol tables, ~10 MB nobody loads),
// and its two experimental renderers (canvaskit/webparagraph/, canvaskit/wimp.*: ~7 MB), which
// Flutter's loader takes only when the page asks for them (checked below: it does not).
const flutterBuilt = resolve(here, '../../app-flutter/build/site')
const FLUTTER_BASE = '/app-flutter/'
for (const file of [
  'index.html',
  'auth.html',
  'manifest.json',
  'flutter_bootstrap.js',
  'main.dart.js',
  'main.dart.mjs',
  'main.dart.wasm',
  'canvaskit/canvaskit.wasm',
  'canvaskit/skwasm.wasm',
]) {
  if (!existsSync(resolve(flutterBuilt, file))) {
    throw new Error(
      `the Flutter app is not built (${flutterBuilt}/${file} is missing): run \`pnpm nx build site\` (its target \`flutter-app\` builds it; Flutter is downloaded when it is not on PATH)`,
    )
  }
}
const flutterTarget = resolve(dist, 'app-flutter')
rmSync(flutterTarget, { recursive: true, force: true })
cpSync(flutterBuilt, flutterTarget, {
  recursive: true,
  filter: (source) =>
    !/\.symbols$|\.js\.map$|(^|[\\/])\.last_build_id$|[\\/]canvaskit[\\/](webparagraph$|wimp\.)/.test(
      source,
    ),
})
const flutterPage = readFileSync(resolve(flutterTarget, 'index.html'), 'utf8')
if (!flutterPage.includes(`<base href="${FLUTTER_BASE}">`)) {
  throw new Error(
    `the Flutter app was not built for ${FLUTTER_BASE} (its index.html has another <base href>): scripts/flutter-app.mjs builds it`,
  )
}
// Everything the page names is relative to that base, and in the site.
for (const [, url] of flutterPage.matchAll(/<(?:link|script)\b[^>]*\b(?:src|href)="([^"]+)"/g)) {
  if (/^(?:[a-z]+:)?\/\//.test(url) || url === FLUTTER_BASE) continue
  if (!existsSync(resolve(flutterTarget, url)))
    throw new Error(`the Flutter app's page names ${url}, which is not in the site`)
}
// What a reader without the canvas gets: the page's own words, and no page left blank.
if (!/<h1[\s>]/.test(flutterPage) || !/<noscript>/.test(flutterPage)) {
  throw new Error('the Flutter app page must describe itself in its HTML (an h1, a <noscript>)')
}
// No service worker: Flutter's is deprecated (it only unregisters itself), and one registered
// here must never reach past /app-flutter/ - the app's own worker has the scope /app/.
const flutterBootstrap = readFileSync(resolve(flutterTarget, 'flutter_bootstrap.js'), 'utf8')
// Flutter's loader registers one only when `load` is handed `serviceWorkerSettings`: the page's
// one call hands it nothing.
const flutterLoads = flutterBootstrap.match(/_flutter\.loader\.load\([^)]*\)/g) ?? []
if (flutterLoads.join() !== '_flutter.loader.load()') {
  throw new Error('the Flutter app must not register a service worker (web/flutter_bootstrap.js)')
}
// ...nor a renderer this copy leaves out.
if (/["']?(?:enableWimp|preferWebParagraph)["']?\s*:/.test(flutterBootstrap)) {
  throw new Error('the Flutter app asks for an experimental renderer, which is not copied')
}
// The engine comes from the page's own directory: no request to gstatic.com.
if (!/"useLocalCanvasKit"\s*:\s*true/.test(flutterBootstrap)) {
  throw new Error('the Flutter app must be built with --no-web-resources-cdn')
}
// A window left open learns of a newer build by the name in the page (scripts/flutter-app.mjs).
if (!/<meta name="app-build" content="[0-9a-f]{16}">/.test(flutterPage)) {
  throw new Error('the Flutter app’s page does not name its build (scripts/flutter-app.mjs)')
}
// Its manifest (an installed copy): scoped to /app-flutter/ and nothing wider.
const flutterManifest = JSON.parse(readFileSync(resolve(flutterTarget, 'manifest.json'), 'utf8'))
for (const key of ['id', 'scope', 'start_url']) {
  const at = new URL(flutterManifest[key] ?? '', `${SITE}${FLUTTER_BASE}manifest.json`)
  if (flutterManifest[key] === undefined || at.href !== `${SITE}${FLUTTER_BASE}`) {
    throw new Error(`apps/app-flutter/web/manifest.json: ${key} must resolve to ${FLUTTER_BASE}`)
  }
}
// The only other pages there are the OAuth redirects: the web build's (auth.html) and the phones'
// app link (oauth-native.html, served at /app-flutter/oauth-native) - never indexed, never in the
// sitemap.
const flutterPages = readdirSync(flutterTarget, { recursive: true })
  .map((f) => String(f).split('\\').join('/'))
  .filter((f) => f.endsWith('.html'))
  .sort()
if (flutterPages.join() !== 'auth.html,index.html,oauth-native.html') {
  throw new Error(`the Flutter app has pages the site does not know: ${flutterPages.join(', ')}`)
}
for (const page of ['auth.html', 'oauth-native.html']) {
  if (
    !/<meta[^>]+name="robots"[^>]+noindex/i.test(readFileSync(resolve(flutterTarget, page), 'utf8'))
  ) {
    throw new Error(`the Flutter app's ${page} (an OAuth redirect) must be noindex`)
  }
}
// The app link's page is what a browser shows WITHOUT the app: words only - no script, nothing
// loaded, no referrer (its address carries a code).
const appLinkPage = readFileSync(resolve(flutterTarget, 'oauth-native.html'), 'utf8')
if (
  /<script|<link|<img|<iframe|\bsrc=|url\(/i.test(appLinkPage) ||
  !/<meta name="referrer" content="no-referrer"/.test(appLinkPage)
) {
  throw new Error("the Flutter app's oauth-native.html must load nothing and send no referrer")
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
  '/app/voice /app/ 200',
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

// The pages Astro did not build - the demo, the Flutter app, the app and the Studio - are public
// pages of the site: indexable, each with its own canonical. A `noindex` here would hide one from
// search.
const MOUNTED = ['/demo/', '/app-flutter/', '/app/', '/studio/']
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
// lists. It must name itself, and the pages that sign in to MCP servers with it - the demo and
// Pipeline Studio, exactly the redirect address the React hooks compute there (origin + path).
// Nothing else: the Flutter app has a document of its own (below).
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

// The Flutter app's CIMD (public/oauth/app-flutter.json): its own name ("AI Agent by dudko.dev"),
// and its web build's sign-in page as its one redirect - the page's base + `auth.html`
// (apps/app-flutter/lib/main.dart); lib/oauth_client.dart names the document for that address only.
const flutterCimdUrl = `${SITE}/oauth/app-flutter.json`
const flutterCimdPath = resolve(dist, 'oauth/app-flutter.json')
if (!existsSync(flutterCimdPath))
  throw new Error('oauth/app-flutter.json is missing from the build')
const flutterCimd = JSON.parse(readFileSync(flutterCimdPath, 'utf8'))
const flutterRedirects = [`${SITE}${FLUTTER_BASE}auth.html`]
if (flutterCimd.client_id !== flutterCimdUrl) {
  throw new Error(`oauth/app-flutter.json: client_id must be its own address, ${flutterCimdUrl}`)
}
if (flutterCimd.client_name !== 'AI Agent by dudko.dev') {
  throw new Error('oauth/app-flutter.json: client_name must be the app’s, "AI Agent by dudko.dev"')
}
if (JSON.stringify(flutterCimd.redirect_uris) !== JSON.stringify(flutterRedirects)) {
  throw new Error(`oauth/app-flutter.json: redirect_uris must be ${flutterRedirects.join(', ')}`)
}
if (flutterCimd.token_endpoint_auth_method !== 'none') {
  throw new Error(
    'oauth/app-flutter.json: a page holds no secret - token_endpoint_auth_method "none"',
  )
}
const flutterOAuth = readFileSync(resolve(here, '../../app-flutter/lib/oauth_client.dart'), 'utf8')
for (const address of [flutterCimdUrl, ...flutterRedirects]) {
  if (!flutterOAuth.includes(`'${address}'`)) {
    throw new Error(`apps/app-flutter/lib/oauth_client.dart does not name ${address}`)
  }
}
if (!existsSync(resolve(dist, `.${FLUTTER_BASE}auth.html`))) {
  throw new Error(`oauth/app-flutter.json lists ${FLUTTER_BASE}auth.html, which is not in the site`)
}

// The Flutter app's NATIVE CIMD (public/oauth/app-flutter-native.json): the same name, a native
// client with no secret, and its two redirects - never a custom scheme (any app may claim one):
// the phones' https app link (Android App Links, iOS Universal Links) and the desktops' loopback
// listener without a port (RFC 8252: the authorization server takes any port there).
// lib/oauth_client.dart names the document for exactly these addresses.
const nativeCimdUrl = `${SITE}/oauth/app-flutter-native.json`
const nativeCimdPath = resolve(dist, 'oauth/app-flutter-native.json')
if (!existsSync(nativeCimdPath))
  throw new Error('oauth/app-flutter-native.json is missing from the build')
const nativeCimd = JSON.parse(readFileSync(nativeCimdPath, 'utf8'))
const appLinks = JSON.parse(readFileSync(resolve(here, '../../app-flutter/app-links.json'), 'utf8'))
const appLinkRedirect = `https://${appLinks.host}${appLinks.path}`
const nativeRedirects = [appLinkRedirect, 'http://127.0.0.1/callback']
if (nativeCimd.client_id !== nativeCimdUrl) {
  throw new Error(
    `oauth/app-flutter-native.json: client_id must be its own address, ${nativeCimdUrl}`,
  )
}
if (nativeCimd.client_name !== flutterCimd.client_name) {
  throw new Error(
    'oauth/app-flutter-native.json: client_name must be the app’s, as app-flutter.json',
  )
}
if (JSON.stringify(nativeCimd.redirect_uris) !== JSON.stringify(nativeRedirects)) {
  throw new Error(
    `oauth/app-flutter-native.json: redirect_uris must be ${nativeRedirects.join(', ')}`,
  )
}
if (nativeCimd.token_endpoint_auth_method !== 'none') {
  throw new Error(
    'oauth/app-flutter-native.json: an app holds no secret - token_endpoint_auth_method "none"',
  )
}
if (nativeCimd.application_type !== 'native') {
  throw new Error('oauth/app-flutter-native.json: application_type must be "native"')
}
for (const address of [nativeCimdUrl, ...nativeRedirects]) {
  if (!flutterOAuth.includes(`'${address}'`)) {
    throw new Error(`apps/app-flutter/lib/oauth_client.dart does not name ${address}`)
  }
}
// The app link's page is in the site, at the address Cloudflare serves it (no extension).
if (!existsSync(resolve(dist, `.${appLinks.path}.html`))) {
  throw new Error(`the app link ${appLinks.path} has no page in the site (web/oauth-native.html)`)
}
// Android catches exactly that address (an App Link, verified), and nothing of a custom scheme.
const androidManifest = readFileSync(
  resolve(here, '../../app-flutter/android/app/src/main/AndroidManifest.xml'),
  'utf8',
)
if (
  !androidManifest.includes(`<data android:host="${appLinks.host}"/>`) ||
  !androidManifest.includes(`<data android:path="${appLinks.path}"/>`) ||
  !androidManifest.includes('android:autoVerify="true"') ||
  /android:path(Prefix|Pattern|AdvancedPattern|Suffix)=|dudkoagent/.test(androidManifest)
) {
  throw new Error(`the Android manifest must catch ${appLinkRedirect} exactly, as an App Link`)
}
// The site vouches for the app at that path (/.well-known): only what the config can prove.
const { files: wellKnown, missing } = appLinkFiles(appLinks)
for (const [path, json] of Object.entries(wellKnown)) {
  mkdirSync(dirname(resolve(dist, path)), { recursive: true })
  writeFileSync(resolve(dist, path), `${JSON.stringify(json, null, 2)}\n`)
}
for (const what of missing) console.warn(`app links NOT configured - ${what}`)

// The VS Code extension's CIMD (public/oauth/vscode.json): names itself, the extension's ONE
// redirect - the loopback literal without a port, `http://127.0.0.1/callback` (RFC 8252: the
// extension listens on whatever port it got, and the authorization server takes any port there) -,
// no secret, a native client; and the extension names exactly this address and this redirect.
// No custom scheme (vscode://): it can be claimed by any app, and an authorization server may
// refuse the WHOLE document for one such entry (auth.dudko.dev does).
const vscodeCimdUrl = `${SITE}/oauth/vscode.json`
const vscodeCimdPath = resolve(dist, 'oauth/vscode.json')
if (!existsSync(vscodeCimdPath)) throw new Error('oauth/vscode.json is missing from the build')
const vscodeCimd = JSON.parse(readFileSync(vscodeCimdPath, 'utf8'))
const vscodeRedirects = ['http://127.0.0.1/callback']
if (vscodeCimd.client_id !== vscodeCimdUrl) {
  throw new Error(`oauth/vscode.json: client_id must be its own address, ${vscodeCimdUrl}`)
}
if (JSON.stringify(vscodeCimd.redirect_uris) !== JSON.stringify(vscodeRedirects)) {
  throw new Error(`oauth/vscode.json: redirect_uris must be ${vscodeRedirects.join(', ')}`)
}
for (const uri of vscodeCimd.redirect_uris) {
  const u = new URL(uri)
  if (!(u.protocol === 'https:' || (u.protocol === 'http:' && u.hostname === '127.0.0.1'))) {
    throw new Error(
      `oauth/vscode.json: ${uri} is neither https nor http on 127.0.0.1 - an authorization server may refuse the whole document`,
    )
  }
}
if (vscodeCimd.token_endpoint_auth_method !== 'none') {
  throw new Error('oauth/vscode.json: token_endpoint_auth_method must be "none"')
}
if (vscodeCimd.application_type !== 'native') {
  throw new Error('oauth/vscode.json: application_type must be "native"')
}
const vscodeLoopback = readFileSync(resolve(here, '../../vscode/src/mcp-loopback.ts'), 'utf8')
if (!vscodeLoopback.includes(`'${vscodeCimdUrl}'`)) {
  throw new Error(`apps/vscode/src/mcp-loopback.ts does not name ${vscodeCimdUrl}`)
}
if (
  !vscodeLoopback.includes("export const LOOPBACK_CALLBACK_PATH = '/callback'") ||
  !vscodeLoopback.includes("export const LOOPBACK_HOST = '127.0.0.1'") ||
  !vscodeLoopback.includes(
    'export const LOOPBACK_REDIRECT_URL = `http://${LOOPBACK_HOST}${LOOPBACK_CALLBACK_PATH}`',
  )
) {
  throw new Error(`apps/vscode/src/mcp-loopback.ts does not register ${vscodeRedirects[0]}`)
}

// The Chrome extension's CIMD (public/oauth/chrome.json): names itself, the store's name of the
// extension, no secret, and ONE redirect - the chromiumapp.org address of the published id (the
// item publish-chrome.yml uploads to). apps/chrome/src/oauth-client.ts names the document for
// that exact address only; any other build of the extension registers itself.
const chromeCimdUrl = `${SITE}/oauth/chrome.json`
const chromeCimdPath = resolve(dist, 'oauth/chrome.json')
if (!existsSync(chromeCimdPath)) throw new Error('oauth/chrome.json is missing from the build')
const chromeCimd = JSON.parse(readFileSync(chromeCimdPath, 'utf8'))
const chromeOAuth = readFileSync(resolve(here, '../../chrome/src/oauth-client.ts'), 'utf8')
const chromeId = /^export const STORE_EXTENSION_ID = '([a-p]{32})'$/m.exec(chromeOAuth)?.[1]
if (!chromeId) throw new Error('apps/chrome/src/oauth-client.ts: STORE_EXTENSION_ID not found')
const publishChrome = readFileSync(
  resolve(here, '../../../.github/workflows/publish-chrome.yml'),
  'utf8',
)
if (!publishChrome.includes(`vars.CWS_ITEM_ID || '${chromeId}'`)) {
  throw new Error(`publish-chrome.yml does not publish ${chromeId}, the id oauth/chrome.json lists`)
}
const chromeRedirects = [`https://${chromeId}.chromiumapp.org/mcp`]
const chromeManifest = JSON.parse(readFileSync(resolve(here, '../../chrome/manifest.json'), 'utf8'))
if (chromeCimd.client_id !== chromeCimdUrl) {
  throw new Error(`oauth/chrome.json: client_id must be its own address, ${chromeCimdUrl}`)
}
if (chromeCimd.client_name !== chromeManifest.name) {
  throw new Error(
    `oauth/chrome.json: client_name must be the extension's, "${chromeManifest.name}"`,
  )
}
if (JSON.stringify(chromeCimd.redirect_uris) !== JSON.stringify(chromeRedirects)) {
  throw new Error(`oauth/chrome.json: redirect_uris must be ${chromeRedirects.join(', ')}`)
}
if (chromeCimd.token_endpoint_auth_method !== 'none') {
  throw new Error(
    'oauth/chrome.json: an extension holds no secret - token_endpoint_auth_method "none"',
  )
}
if (chromeCimd.application_type !== 'web') {
  throw new Error('oauth/chrome.json: an https redirect - application_type must be "web"')
}
if (!chromeOAuth.includes(`'${chromeCimdUrl}'`)) {
  throw new Error(`apps/chrome/src/oauth-client.ts does not name ${chromeCimdUrl}`)
}

console.log(
  `assembled: the demo is under dist/demo/, the app under dist/app/, the Studio under dist/studio/, the Flutter app under dist/app-flutter/`,
)
