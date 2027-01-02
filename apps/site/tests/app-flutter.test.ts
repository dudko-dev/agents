// The Flutter app at /app-flutter/ (apps/app-flutter, built by scripts/flutter-app.mjs and
// mounted by scripts/assemble.mjs): the ONE pin of the Flutter SDK, what the BUILT site holds
// there (nx builds it before `test`), its headers, its OAuth redirect, and that nothing of Flutter
// reaches the other pages.
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { stampBuild } from '../scripts/flutter-app.mjs'

const SITE = 'https://agent.dudko.dev'
const root = fileURLToPath(new URL('../../..', import.meta.url))
const dist = fileURLToPath(new URL('../dist', import.meta.url))
const here = join(dist, 'app-flutter')
const read = (path: string) => readFileSync(join(root, path), 'utf8')

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })

test('guard: one pin of the Flutter SDK - every workflow that names a version names this one', () => {
  const pin = JSON.parse(read('apps/app-flutter/flutter-sdk.json'))
  assert.match(pin.version, /^\d+\.\d+\.\d+$/)
  assert.equal(pin.channel, 'stable')
  const linux = pin.archives['linux-x64']
  assert.equal(linux.path, `stable/linux/flutter_linux_${pin.version}-stable.tar.xz`)
  assert.match(linux.sha256, /^[0-9a-f]{64}$/)
  assert.ok(Number.isInteger(linux.bytes) && linux.bytes > 0)
  const workflows = join(root, '.github/workflows')
  const named: string[] = []
  for (const file of readdirSync(workflows)) {
    const text = readFileSync(join(workflows, file), 'utf8')
    for (const m of text.matchAll(/^\s*FLUTTER_VERSION:\s*['"]?([^'"\s#]+)/gm)) {
      assert.equal(
        m[1],
        pin.version,
        `${file}: FLUTTER_VERSION is ${m[1]}, the pin is ${pin.version}`,
      )
      named.push(file)
    }
  }
  // Workflows that install Flutter themselves (other runners, a publish) may repeat the version,
  // held to the pin above; ci.yml, which builds the site, reads the pin and names none.
  assert.ok(!named.includes('ci.yml'), 'ci.yml names a Flutter version of its own')
  // The SDK is checked before it is unpacked, and comes from the SDK's own bucket.
  const sdk = read('apps/site/scripts/flutter-sdk.mjs')
  assert.match(sdk, /https:\/\/storage\.googleapis\.com\/flutter_infra_release\/releases/)
  assert.ok(sdk.indexOf('sha !== archive.sha256') < sdk.indexOf('unpack(file, staging)'))
})

test("the site's build compiles the app itself: for /app-flutter/, wasm, no CDN, the lockfile", () => {
  const script = read('apps/site/scripts/flutter-app.mjs')
  for (const flag of ["'--wasm'", "'--release'", "'--base-href'", "'--no-web-resources-cdn'"]) {
    assert.ok(script.includes(flag), flag)
  }
  assert.match(script, /'pub', 'get', '--enforce-lockfile'/)
  assert.match(script, /export const BASE = '\/app-flutter\/'/)
  // A failure is a failed build, never a site without the app.
  assert.match(script, /process\.exit\(1\)/)
  const pkg = JSON.parse(read('apps/site/package.json'))
  assert.deepEqual(pkg.nx.targets.build.dependsOn, ['^build', 'flutter-app'])
  assert.equal(pkg.nx.targets['flutter-app'].command, 'node scripts/flutter-app.mjs')
  // No built Flutter output is committed.
  assert.match(read('apps/app-flutter/.gitignore'), /^\/build\/$/m)
})

test('a build names itself in its page, by every file of it', () => {
  const made = (main: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'flutter-build-'))
    try {
      mkdirSync(join(dir, 'ort'))
      writeFileSync(join(dir, 'index.html'), '<html><head></head><body></body></html>')
      writeFileSync(join(dir, 'ort/worker.js'), 'worker')
      writeFileSync(join(dir, 'main.dart.wasm'), main)
      writeFileSync(join(dir, '.last_build_id'), String(Math.random()))
      const build = stampBuild(dir)
      const page = readFileSync(join(dir, 'index.html'), 'utf8')
      assert.equal(page.match(/<meta name="app-build"/g)?.length, 1)
      assert.ok(page.includes(`<meta name="app-build" content="${build}">\n</head>`))
      return build
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
  assert.match(made('one'), /^[0-9a-f]{16}$/)
  assert.equal(made('one'), made('one'))
  assert.notEqual(made('two'), made('one'))
})

test('the built page: its base, its words without the canvas, no service worker, a local engine', () => {
  const page = readFileSync(join(here, 'index.html'), 'utf8')
  assert.ok(page.includes('<base href="/app-flutter/">'))
  assert.match(page, /<meta name="app-build" content="[0-9a-f]{16}">/)
  assert.match(page, /<html lang="en">/)
  assert.match(page, /<h1>AI Agent by dudko.dev: /)
  assert.match(page, /<noscript><p>[^<]*JavaScript and WebAssembly/)
  assert.match(page, /id="intro-status" role="status">Loading the app/)
  // The links a reader without the app can follow.
  for (const href of [`${SITE}/`, 'https://pub.dev/packages/dudko_agent_flutter']) {
    assert.ok(page.includes(`href="${href}"`), href)
  }
  // A separate app: it sends nobody to the web demo, the app or its own old address.
  assert.doesNotMatch(page, /href="[^"]*\/(demo|app|demo-flutter)\/"/)
  const bootstrap = readFileSync(join(here, 'flutter_bootstrap.js'), 'utf8')
  // Flutter's loader registers a service worker only when `load` is handed settings for one.
  assert.deepEqual(bootstrap.match(/_flutter\.loader\.load\([^)]*\)/g), ['_flutter.loader.load()'])
  assert.match(bootstrap, /"useLocalCanvasKit"\s*:\s*true/)
  assert.match(bootstrap, /flutter-first-frame/)
  for (const file of ['main.dart.wasm', 'main.dart.mjs', 'main.dart.js', 'canvaskit/skwasm.wasm'])
    assert.ok(existsSync(join(here, file)), file)
  // The runtime of the models on the device (search by meaning, speech to text, reading aloud),
  // served from the app's own origin: the workers and onnxruntime-web's files tool/ort_worker.mjs
  // pins (never a CDN).
  for (const file of [
    'ort/e5-worker.js',
    'ort/stt-worker.js',
    'ort/tts-worker.js',
    'ort/ort.wasm.bundle.min.mjs',
    'ort/ort-wasm-simd-threaded.wasm.gz',
    // Pictures on the graphics chip: the picture worker and onnxruntime-web's WebGPU build's
    // WebAssembly (tool/picture_worker.mjs, its pinned copy).
    'pictures/picture-worker.js',
    'pictures/ort-wasm-simd-threaded.asyncify.wasm.gz',
    // Chat on this device from WebLLM's catalogue: the web app's device-chat worker and its page
    // module (tool/device_chat_worker.mjs, WebLLM pinned).
    'device-chat/device-chat-worker.js',
    'device-chat/device-chat-page.js',
  ])
    assert.ok(existsSync(join(here, file)), file)
})

test('guard: the manifest stays inside /app-flutter/ (the app at /app/ has its own scope)', () => {
  const manifest = JSON.parse(readFileSync(join(here, 'manifest.json'), 'utf8'))
  for (const key of ['id', 'scope', 'start_url']) {
    assert.equal(
      new URL(manifest[key], `${SITE}/app-flutter/manifest.json`).href,
      `${SITE}/app-flutter/`,
      key,
    )
  }
  for (const icon of manifest.icons) assert.ok(existsSync(join(here, icon.src)), icon.src)
})

test('guard: what is deployed has a budget - no debug symbols, every file far under the host limit', () => {
  const files = walk(here)
  const sizes = files.map((f) => [relative(here, f), statSync(f).size] as const)
  for (const [name] of sizes) assert.doesNotMatch(name, /\.symbols$|\.js\.map$/, name)
  // The engine's experimental renderers: only a page that asks for one loads it, and this does not.
  for (const [name] of sizes) assert.doesNotMatch(name, /canvaskit\/(webparagraph|wimp)/, name)
  const total = sizes.reduce((n, [, size]) => n + size, 0)
  // Measured: 38 MB in all (three renderers' engines; a visitor loads one), and 5.2 MB more for
  // the PDF engine (pdfrx's pdfium.wasm, loaded only when a PDF is attached), 3.8 MB for search
  // by meaning's runtime on the device (ort/: onnxruntime-web's WebAssembly gzipped, loaded only
  // when the model first runs; the model itself is never part of the build), 2.8 MB for reading
  // aloud's English phonemes (assets/g2p/: misaki-js' tagger and spaCy's tokenizer rules, gzipped;
  // the voice models themselves are downloaded on request) - 54.9 MB measured locally with it,
  // 56.5 MB in CI's build -, and 6.8 MB for pictures on the graphics chip (pictures/: the picture
  // worker and onnxruntime-web's WebGPU WebAssembly gzipped, loaded only when such a model first
  // runs; the models themselves are downloaded on request) - about 63.4 MB -, and 6.3 MB for chat
  // on the graphics chip (device-chat/: WebLLM's worker, loaded only at a download or a chat, and
  // its page module, loaded when that connect screen first opens) - about 69.7 MB locally, 73.2 MB
  // in CI's build. onnxruntime-web 1.31.1 adds 0.7 MB to both runtimes (search 3.9 MB, pictures
  // 7.4 MB): 72.3 MiB measured locally. The budget
  // leaves room for the next on-device stage, not for drift.
  // Cloudflare's limit is 25 MiB a file. The app's own code is main.dart.wasm: 7.99 MiB before
  // several servers of the person's own, 8.05 MiB with them, 8.94 MiB with several chats at once
  // and sites with keys, 9.1 MiB with MCP permissions and lesson cards (the words of 33 languages
  // are in it). About a third of that is sent (brotli). The budget leaves room for talking.
  assert.ok(total < 76 * 2 ** 20, `/app-flutter/ is ${(total / 2 ** 20).toFixed(1)} MB`)
  for (const [name, size] of sizes)
    assert.ok(size < 12 * 2 ** 20, `${name} is ${(size / 2 ** 20).toFixed(1)} MB`)
  const wasm = statSync(join(here, 'main.dart.wasm')).size
  assert.ok(wasm < 10 * 2 ** 20, `main.dart.wasm is ${(wasm / 2 ** 20).toFixed(1)} MB`)
})

const headers = read('apps/site/public/_headers')
const block = (rule: string) =>
  new RegExp(
    `^${rule.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}\\n((?:[ \\t]+\\S.*(?:\\n|$))+)`,
    'm',
  ).exec(headers)?.[1] ?? ''

test('guard: headers - Flutter’s unhashed files are revalidated, never immutable; no isolation', () => {
  assert.match(block('/app-flutter/*'), /^\s+Cache-Control: public, max-age=0, must-revalidate$/m)
  for (const line of headers.split('\n')) {
    if (/^\/app-flutter\//.test(line)) {
      assert.doesNotMatch(block(line.trim()), /immutable/, line)
    }
  }
  assert.match(block('/app-flutter/manifest.json'), /Content-Type: application\/manifest\+json/)
  for (const rule of [
    '/app-flutter/auth.html',
    '/app-flutter/auth',
    '/app-flutter/oauth-native.html',
    '/app-flutter/oauth-native',
  ])
    assert.match(block(rule), /^\s+X-Robots-Tag: noindex$/m, rule)
  for (const rule of ['/app-flutter/oauth-native.html', '/app-flutter/oauth-native'])
    assert.match(block(rule), /^\s+Referrer-Policy: no-referrer$/m, rule)
  // Cross-origin isolation would cut the sign-in pop-up's way back (window.opener).
  const rules = headers.split('\n').filter((l) => !l.trim().startsWith('#'))
  assert.doesNotMatch(rules.join('\n'), /Cross-Origin-(Opener|Embedder)-Policy/i)
})

test('guard: headers - no rule for a whole path caches for long: the 404 of a missing file is kept too', () => {
  const wide = headers.split('\n').filter((l) => /^\/.*\*/.test(l))
  for (const rule of wide)
    assert.doesNotMatch(block(rule.trim()), /Cache-Control:.*(immutable|max-age=[1-9])/i, rule)
  for (const rule of ['/_astro/*', '/demo/assets/*', '/app/assets/*', '/studio/assets/*'])
    assert.match(block(rule), /^\s+Cache-Control: public, max-age=0, must-revalidate$/m, rule)
})

test('guard: the OAuth redirect - the app’s own client document lists the page it comes back to', () => {
  const redirect = `${SITE}/app-flutter/auth.html`
  const own = `${SITE}/oauth/app-flutter.json`
  const cimd = JSON.parse(readFileSync(join(dist, 'oauth/app-flutter.json'), 'utf8'))
  assert.equal(cimd.client_id, own)
  assert.equal(cimd.client_name, 'AI Agent by dudko.dev')
  assert.equal(cimd.client_uri, `${SITE}/app-flutter/`)
  assert.deepEqual(cimd.redirect_uris, [redirect])
  assert.equal(cimd.token_endpoint_auth_method, 'none')
  // The web demo's document is the demo's and Studio's only: never the app's page or name.
  const demo = JSON.parse(readFileSync(join(dist, 'oauth/client.json'), 'utf8'))
  assert.ok(!demo.redirect_uris.some((uri: string) => uri.includes('/app-flutter/')))
  assert.notEqual(demo.client_name, cimd.client_name)
  const dart = read('apps/app-flutter/lib/oauth_client.dart')
  assert.ok(dart.includes(`'${redirect}'`) && dart.includes(`'${own}'`))
  assert.ok(!dart.includes(`'${SITE}/oauth/client.json'`))
  assert.match(block('/oauth/app-flutter.json'), /Content-Type: application\/json/)
  // The page is there, hands the address back to this origin only, and is not for search.
  const auth = readFileSync(join(here, 'auth.html'), 'utf8')
  assert.match(auth, /name="robots" content="noindex"/)
  assert.match(auth, /postMessage\(message, window\.location\.origin\)/)
  assert.doesNotMatch(auth, /postMessage\([^)]*['"]\*['"]\)/)
  // Cloudflare answers /auth.html with a redirect to /auth: the registered address is handed back.
  assert.match(auth, /here\.pathname \+= '\.html'/)
})

test('guard: the native builds’ client document lists the app link and the loopback, no scheme', () => {
  const own = `${SITE}/oauth/app-flutter-native.json`
  const appLink = `${SITE}/app-flutter/oauth-native`
  const loopback = 'http://127.0.0.1/callback'
  const cimd = JSON.parse(readFileSync(join(dist, 'oauth/app-flutter-native.json'), 'utf8'))
  const web = JSON.parse(readFileSync(join(dist, 'oauth/app-flutter.json'), 'utf8'))
  assert.equal(cimd.client_id, own)
  assert.equal(cimd.client_name, web.client_name)
  assert.equal(cimd.client_uri, web.client_uri)
  assert.equal(cimd.logo_uri, web.logo_uri)
  assert.deepEqual(cimd.redirect_uris, [appLink, loopback])
  assert.equal(cimd.application_type, 'native')
  assert.equal(cimd.token_endpoint_auth_method, 'none')
  // What the app registers, and the document it names for it.
  const dart = read('apps/app-flutter/lib/oauth_client.dart')
  for (const address of [own, appLink, loopback]) assert.ok(dart.includes(`'${address}'`), address)
  assert.match(block('/oauth/app-flutter-native.json'), /Content-Type: application\/json/)
  // The app link's page: there, for nobody's search, loading nothing.
  const page = readFileSync(join(here, 'oauth-native.html'), 'utf8')
  assert.match(page, /name="robots" content="noindex"/)
  assert.match(page, /name="referrer" content="no-referrer"/)
  assert.doesNotMatch(page, /<script|<link|<img|<iframe|\bsrc=/i)
  // The well-known files: JSON, and only what the config proves (scripts/app-links.mjs).
  for (const rule of ['/.well-known/apple-app-site-association', '/.well-known/assetlinks.json'])
    assert.match(block(rule), /Content-Type: application\/json/, rule)
  const config = JSON.parse(read('apps/app-flutter/app-links.json'))
  assert.equal(
    existsSync(join(dist, '.well-known/apple-app-site-association')),
    config.appleTeamId !== '',
  )
  if (config.appleTeamId) {
    const aasa = JSON.parse(
      readFileSync(join(dist, '.well-known/apple-app-site-association'), 'utf8'),
    )
    const appID = `${config.appleTeamId}.dev.dudko.agent`
    assert.deepEqual(aasa.applinks.details, [
      {
        appIDs: [appID],
        components: [{ '/': '/app-flutter/oauth-native', comment: 'the MCP sign-in' }],
      },
    ])
    assert.deepEqual(aasa.webcredentials, { apps: [appID] })
  }
  assert.equal(
    existsSync(join(dist, '.well-known/assetlinks.json')),
    config.androidSha256CertFingerprints.length > 0,
  )
})

test('guard: nothing of Flutter loads on the other pages; the home page and the footer link it', () => {
  const pages = walk(dist).filter(
    (f) => f.endsWith('.html') && !relative(dist, f).startsWith('app-flutter'),
  )
  assert.ok(pages.length > 20)
  for (const file of pages) {
    const html = readFileSync(file, 'utf8')
    for (const m of html.matchAll(/<(?:script|link|img|iframe|source)\b[^>]*>/gi)) {
      // A docs page's own picture is at its path in the repository (/docs-media/apps/app-flutter/...).
      assert.doesNotMatch(
        m[0].replace(/(?<=\ssrc=")\/docs-media\/[^"?#]+\.png(?=")/, ''),
        /app-flutter|flutter_bootstrap|main\.dart|canvaskit/,
        `${file}: ${m[0]}`,
      )
    }
  }
  // And the site links it from the home page (in its text) and from the site's footer (every page
  // with it, once) - nowhere else: not the docs (their own footer), the app, the demo or the Studio.
  let footers = 0
  for (const file of pages) {
    const html = readFileSync(file, 'utf8')
    const footer = /<nav class="footer__links"[\s\S]*?<\/nav>/.exec(html)?.[0] ?? ''
    if (footer) {
      footers += 1
      assert.equal(footer.match(/href="\/app-flutter\/"/g)?.length, 1, `${file}: the footer`)
    }
    const rest = footer ? html.replace(footer, '') : html
    const want = relative(dist, file) === 'index.html' ? 1 : 0
    // The app's own address; a source file's on GitHub ("Edit page") is not it.
    const links = rest.match(/href="(?!https:\/\/github\.com\/)[^"]*\/app-flutter\//g)
    assert.equal(links?.length ?? 0, want, file)
  }
  assert.ok(footers > 3, 'the site footer is on the site pages')
})

test('guard: the old address /demo-flutter/ is gone, with no redirect - the site 404s there', () => {
  // The Flutter app moved to /app-flutter/; the owner chose no redirect from the old path.
  assert.ok(!existsSync(join(dist, 'demo-flutter')), 'dist/demo-flutter/ must not be built')
  assert.doesNotMatch(read('apps/site/public/_redirects'), /demo-flutter/)
  assert.doesNotMatch(read('apps/site/public/_headers'), /demo-flutter/)
  for (const file of walk(dist).filter((f) => /\.(html|xml|txt|json)$/.test(f))) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /\/demo-flutter\b/, file)
  }
})
