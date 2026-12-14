// The Flutter demo at /demo-flutter/ (apps/flutter-demo, built by scripts/flutter-demo.mjs and
// mounted by scripts/assemble.mjs): the ONE pin of the Flutter SDK, what the BUILT site holds
// there (nx builds it before `test`), its headers, its OAuth redirect, and that nothing of Flutter
// reaches the other pages.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const SITE = 'https://agent.dudko.dev'
const root = fileURLToPath(new URL('../../..', import.meta.url))
const dist = fileURLToPath(new URL('../dist', import.meta.url))
const here = join(dist, 'demo-flutter')
const read = (path: string) => readFileSync(join(root, path), 'utf8')

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })

test('guard: one pin of the Flutter SDK - every workflow that names a version names this one', () => {
  const pin = JSON.parse(read('apps/flutter-demo/flutter-sdk.json'))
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

test("the site's build compiles the demo itself: for /demo-flutter/, wasm, no CDN, the lockfile", () => {
  const script = read('apps/site/scripts/flutter-demo.mjs')
  for (const flag of ["'--wasm'", "'--release'", "'--base-href'", "'--no-web-resources-cdn'"]) {
    assert.ok(script.includes(flag), flag)
  }
  assert.match(script, /'pub', 'get', '--enforce-lockfile'/)
  assert.match(script, /export const BASE = '\/demo-flutter\/'/)
  // A failure is a failed build, never a site without the demo.
  assert.match(script, /process\.exit\(1\)/)
  const pkg = JSON.parse(read('apps/site/package.json'))
  assert.deepEqual(pkg.nx.targets.build.dependsOn, ['^build', 'flutter-demo'])
  assert.equal(pkg.nx.targets['flutter-demo'].command, 'node scripts/flutter-demo.mjs')
  // No built Flutter output is committed.
  assert.match(read('apps/flutter-demo/.gitignore'), /^\/build\/$/m)
})

test('the built page: its base, its words without the canvas, no service worker, a local engine', () => {
  const page = readFileSync(join(here, 'index.html'), 'utf8')
  assert.ok(page.includes('<base href="/demo-flutter/">'))
  assert.match(page, /<html lang="en">/)
  assert.match(page, /<h1>Flutter demo: /)
  assert.match(page, /<noscript><p>[^<]*JavaScript and WebAssembly/)
  assert.match(page, /id="intro-status" role="status">Loading the demo/)
  // The links a reader without the app can follow.
  for (const href of [
    `${SITE}/`,
    `${SITE}/demo/`,
    'https://pub.dev/packages/dudko_agent_flutter',
  ]) {
    assert.ok(page.includes(`href="${href}"`), href)
  }
  const bootstrap = readFileSync(join(here, 'flutter_bootstrap.js'), 'utf8')
  // Flutter's loader registers a service worker only when `load` is handed settings for one.
  assert.deepEqual(bootstrap.match(/_flutter\.loader\.load\([^)]*\)/g), ['_flutter.loader.load()'])
  assert.match(bootstrap, /"useLocalCanvasKit"\s*:\s*true/)
  assert.match(bootstrap, /flutter-first-frame/)
  for (const file of ['main.dart.wasm', 'main.dart.mjs', 'main.dart.js', 'canvaskit/skwasm.wasm'])
    assert.ok(existsSync(join(here, file)), file)
})

test('guard: the manifest stays inside /demo-flutter/ (the app at /app/ has its own scope)', () => {
  const manifest = JSON.parse(readFileSync(join(here, 'manifest.json'), 'utf8'))
  for (const key of ['id', 'scope', 'start_url']) {
    assert.equal(
      new URL(manifest[key], `${SITE}/demo-flutter/manifest.json`).href,
      `${SITE}/demo-flutter/`,
      key,
    )
  }
  for (const icon of manifest.icons) assert.ok(existsSync(join(here, icon.src)), icon.src)
})

test('guard: what is deployed has a budget - no debug symbols, every file far under the host limit', () => {
  const files = walk(here)
  const sizes = files.map((f) => [relative(here, f), statSync(f).size] as const)
  for (const [name] of sizes) assert.doesNotMatch(name, /\.symbols$|\.js\.map$/, name)
  const total = sizes.reduce((n, [, size]) => n + size, 0)
  // Measured: 38 MB in all (three renderers' engines; a visitor loads one). Cloudflare's limit is
  // 25 MiB a file; the app's own code is ~5 MB of wasm.
  assert.ok(total < 48 * 2 ** 20, `/demo-flutter/ is ${(total / 2 ** 20).toFixed(1)} MB`)
  for (const [name, size] of sizes)
    assert.ok(size < 12 * 2 ** 20, `${name} is ${(size / 2 ** 20).toFixed(1)} MB`)
  const wasm = statSync(join(here, 'main.dart.wasm')).size
  assert.ok(wasm < 8 * 2 ** 20, `main.dart.wasm is ${(wasm / 2 ** 20).toFixed(1)} MB`)
})

const headers = read('apps/site/public/_headers')
const block = (rule: string) =>
  new RegExp(
    `^${rule.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}\\n((?:[ \\t]+\\S.*(?:\\n|$))+)`,
    'm',
  ).exec(headers)?.[1] ?? ''

test('guard: headers - Flutter’s unhashed files are revalidated, never immutable; no isolation', () => {
  assert.match(block('/demo-flutter/*'), /^\s+Cache-Control: public, max-age=0, must-revalidate$/m)
  for (const line of headers.split('\n')) {
    if (/^\/demo-flutter\//.test(line)) {
      assert.doesNotMatch(block(line.trim()), /immutable/, line)
    }
  }
  assert.match(block('/demo-flutter/manifest.json'), /Content-Type: application\/manifest\+json/)
  for (const rule of ['/demo-flutter/auth.html', '/demo-flutter/auth'])
    assert.match(block(rule), /^\s+X-Robots-Tag: noindex$/m, rule)
  // Cross-origin isolation would cut the sign-in pop-up's way back (window.opener).
  const rules = headers.split('\n').filter((l) => !l.trim().startsWith('#'))
  assert.doesNotMatch(rules.join('\n'), /Cross-Origin-(Opener|Embedder)-Policy/i)
})

test('guard: the OAuth redirect - the client document lists the page the demo comes back to', () => {
  const redirect = `${SITE}/demo-flutter/auth.html`
  const cimd = JSON.parse(readFileSync(join(dist, 'oauth/client.json'), 'utf8'))
  assert.ok(cimd.redirect_uris.includes(redirect))
  const dart = read('apps/flutter-demo/lib/oauth_client.dart')
  assert.ok(dart.includes(`'${redirect}'`) && dart.includes(`'${SITE}/oauth/client.json'`))
  // The page is there, hands the address back to this origin only, and is not for search.
  const auth = readFileSync(join(here, 'auth.html'), 'utf8')
  assert.match(auth, /name="robots" content="noindex"/)
  assert.match(auth, /postMessage\(message, window\.location\.origin\)/)
  assert.doesNotMatch(auth, /postMessage\([^)]*['"]\*['"]\)/)
  // Cloudflare answers /auth.html with a redirect to /auth: the registered address is handed back.
  assert.match(auth, /here\.pathname \+= '\.html'/)
})

test('guard: nothing of Flutter loads on the other pages - they only link the demo', () => {
  const pages = walk(dist).filter(
    (f) => f.endsWith('.html') && !relative(dist, f).startsWith('demo-flutter'),
  )
  assert.ok(pages.length > 20)
  for (const file of pages) {
    const html = readFileSync(file, 'utf8')
    for (const m of html.matchAll(/<(?:script|link|img|iframe|source)\b[^>]*>/gi)) {
      assert.doesNotMatch(
        m[0],
        /demo-flutter|flutter_bootstrap|main\.dart|canvaskit/,
        `${file}: ${m[0]}`,
      )
    }
  }
  // And the site does link it: the footer of every page of the site, the 404 page, the docs.
  const home = readFileSync(join(dist, 'index.html'), 'utf8')
  assert.match(home, /<a href="\/demo-flutter\/"[^>]*>Flutter demo<\/a>/)
  assert.match(readFileSync(join(dist, '404.html'), 'utf8'), /href="\/demo-flutter\/"/)
  assert.match(readFileSync(join(dist, 'docs/index.html'), 'utf8'), /href="\/demo-flutter\/"/)
})
