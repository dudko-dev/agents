import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
// @ts-expect-error - a plain .mjs script, no types
import { STORAGE_SWITCH } from '../scripts/storage-switch.mjs'
import { PANEL_PATH } from '../src/protocol.ts'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const DIST = join(ROOT, 'dist')
const manifest = JSON.parse(readFileSync(join(ROOT, 'manifest.json'), 'utf8'))

/** Every file under a folder of dist/, by its path in dist/. */
const filesOf = (dir: string): string[] =>
  readdirSync(join(DIST, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? filesOf(join(dir, e.name)) : [join(dir, e.name)],
  )

test('minimal permissions: no site at install - sites are asked for at run time', () => {
  assert.equal(manifest.manifest_version, 3)
  assert.deepEqual([...manifest.permissions].sort(), [
    'activeTab',
    'debugger',
    'identity',
    'scripting',
    'sidePanel',
    'storage',
    'tabs',
    // No warning of its own at install or update; it keeps Chrome from removing the panel's data
    // when the disk fills, and lets the move of the data see the real free space.
    'unlimitedStorage',
  ])
  assert.equal(manifest.host_permissions, undefined)
  // `debugger` cannot be optional (Chrome drops it from optional_permissions): granted at install,
  // used only while the person's own switch is on (DEVTOOLS_KEY, read by the worker).
  assert.equal(manifest.optional_permissions, undefined)
  // Asked for in the panel, on the person's click: a site at a time.
  assert.deepEqual(manifest.optional_host_permissions, ['https://*/*', 'http://*/*'])
  // The page-context script is registered at run time, only while the person shares something.
  assert.equal(manifest.content_scripts, undefined)
  // No web page may message the extension, nor load a file of it.
  assert.equal(manifest.externally_connectable, undefined)
  assert.equal(manifest.web_accessible_resources, undefined)
  assert.doesNotMatch(JSON.stringify(manifest), /<all_urls>|\*:\/\/|file:/)
})

test('the pages run only the package’s own scripts, and WebAssembly (the app’s SQLite and QuickJS)', () => {
  const csp: string = manifest.content_security_policy.extension_pages
  assert.match(csp, /script-src 'self' 'wasm-unsafe-eval';/)
  assert.doesNotMatch(csp, /'unsafe-eval'|unsafe-inline|https?:/)
  assert.match(csp, /object-src 'none'/)
})

test('the build is an unpacked extension: every file the manifest names; the panel is the app', () => {
  assert.ok(existsSync(join(DIST, 'manifest.json')), 'build first')
  const built = JSON.parse(readFileSync(join(DIST, 'manifest.json'), 'utf8'))
  assert.deepEqual(built, manifest)
  // The side panel is the app built with this extension's host; the worker answers that page only.
  assert.equal(`/${built.side_panel.default_path}`, PANEL_PATH)
  for (const path of [
    built.background.service_worker,
    built.side_panel.default_path,
    ...Object.values(built.icons as Record<string, string>),
    ...Object.values(built.action.default_icon as Record<string, string>),
  ])
    assert.ok(existsSync(join(DIST, path)), path)
  const html = readFileSync(join(DIST, 'app/index.html'), 'utf8')
  // ONE script that runs: the build's own entry, by a relative path (JSON-LD is data, not run).
  const running = [...html.matchAll(/<script\b([^>]*)>/g)]
    .map((m) => m[1])
    .filter((attrs) => !/type="application\/ld\+json"/.test(attrs))
  assert.equal(running.length, 1, running.join(' | '))
  assert.match(running[0], /type="module"/)
  assert.match(running[0], /\bsrc="\.\/assets\/main-[\w-]+\.js"/)
  assert.doesNotMatch(html, /(src|href)="https?:\/\/[^"]*\.(js|css|mjs)"/)
  // No PWA: no service worker, no web app manifest.
  assert.ok(!existsSync(join(DIST, 'app/sw.js')))
  assert.ok(!existsSync(join(DIST, 'app/manifest.webmanifest')))
  assert.doesNotMatch(html, /rel="manifest"/)
  // No source maps in what is packed.
  assert.deepEqual(
    filesOf('.').filter((f) => f.endsWith('.map')),
    [],
  )
})

test('no code from the network: no remote import, no import left to an import map but the core’s unused optional peers', () => {
  const allowedBare = new Set([
    // The core's own optional peers, imported by name only when its config asks for them: the
    // app builds its models itself and never configures WebLLM through the core ("Chat on this
    // device" is not in this build at all).
    '@ai-sdk/google',
    '@browser-ai/web-llm',
    '@mlc-ai/web-llm',
  ])
  for (const f of filesOf('.').filter((name) => name.endsWith('.js'))) {
    const js = readFileSync(join(DIST, f), 'utf8')
    assert.doesNotMatch(js, /importScripts\(\s*["'`]https?:|import\(\s*["'`]https?:/, f)
    // Minified code: an import statement follows punctuation directly; text in a string or a
    // comment does not match. Rolldown writes some specifiers in backquotes.
    for (const m of js.matchAll(
      /(?<=^|[;{}(,=?:&|!]|\breturn |\bawait )(?:import|[\w$]*from)\s*\(?\s*["'`]([@a-z][\w@./-]*)["'`]/gm,
    ))
      assert.ok(allowedBare.has(m[1]), `${f} imports ${m[1]}`)
  }
})

test('no remote code by address: no script, module or WebAssembly URL on the network, no code CDN (mutation: transformers.js\u2019 jsDelivr default left in → fails)', () => {
  // A URL a runtime could load code from: any http(s) address of a .wasm or .mjs file, and any
  // address on a host that serves packages' code. Documentation links (github.com, huggingface.co
  // pages) are text, not code: the hosts below are what is refused, whatever the path.
  const CODE_URL = /https?:\/\/[^\s"'`)]+\.(?:wasm|mjs)\b/
  const CODE_HOST =
    /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|esm\.sh|cdn\.skypack\.dev|ga\.jspm\.io|raw\.githubusercontent\.com)\b/
  for (const f of filesOf('.').filter((name) => /\.(m?js|html)$/.test(name))) {
    const code = readFileSync(join(DIST, f), 'utf8')
    assert.doesNotMatch(code, CODE_URL, f)
    assert.doesNotMatch(code, CODE_HOST, f)
  }
})

test('left out: PDF → Markdown and raster → SVG (licensed to agent.dudko.dev/app/ only) and WebLLM; in: the on-device models\u2019 runtime, bundled (mutation: the web app\u2019s dist → fails)', () => {
  const files = filesOf('app')
  // The WebAssembly: run_sql's SQLite, run_js's QuickJS and onnxruntime-web's (the models on this
  // device) - every one a file of the package.
  assert.deepEqual(
    files
      .filter((f) => f.endsWith('.wasm'))
      .map((f) => f.replace(/-[\w-]{8}\.wasm$/, '.wasm'))
      .sort(),
    [
      'app/assets/emscripten-module.wasm',
      'app/assets/ort-wasm-simd-threaded.wasm',
      'app/assets/sqlite3.wasm',
    ],
  )
  assert.ok(files.some((f) => /device-models\.worker-[\w-]+\.js$/.test(f)))
  for (const f of files) {
    assert.doesNotMatch(
      f,
      /(pdf|scan|vectorize|device-chat)\.worker|pdf_to_md|vectorize_core|catalogue|OnDeviceSetup/i,
      f,
    )
    if (!/\.(js|wasm)$/.test(f)) continue
    const code = readFileSync(join(DIST, f), 'latin1')
    assert.doesNotMatch(code, /pdf_to_md|vectorize_core|MLCEngine|tvmjs|binary-mlc-llm-libs/, f)
  }
})

test('the scripts injected into pages are classic scripts that import nothing and carry no agent', () => {
  for (const f of ['page-agent.js', 'page-context.js']) {
    const js = readFileSync(join(DIST, f), 'utf8')
    assert.doesNotMatch(js, /\bimport\s*[("'{*]|\bexport\s/, f)
    assert.doesNotMatch(js, /generativelanguage|indexedDB|AES-GCM|createAgent/, f)
    assert.ok(js.length < 60_000, `${f} is ${js.length} bytes`)
  }
})

test('the service worker bundle carries no model, no key handling and no agent', () => {
  const js = readFileSync(join(DIST, 'background.js'), 'utf8')
  assert.doesNotMatch(js, /generativelanguage|api\.anthropic|api\.openai|openrouter/)
  assert.doesNotMatch(js, /indexedDB|AES-GCM/)
})

test('the package holds the storage switch only when its build said so', () => {
  // The web app's build moves a person's data to the new storage (apps/app's vite.config.ts); the
  // extension's does when `scripts/storage-switch.mjs` (or CHROME_STORAGE_SWITCH) says `on`.
  // These are what only that module says (apps/app tests/switch-off). Mutation: a host build with
  // the switch nobody asked for fails.
  const on = (process.env.CHROME_STORAGE_SWITCH || STORAGE_SWITCH) === 'on'
  const marks = [
    'agent-app-old-data',
    'agent-app-answer',
    'agent-app-move',
    'reload-shut-out',
    'storage-stay',
    'Moving your data to the new storage',
  ]
  const scripts = filesOf('.').filter((name) => /\.m?js$/.test(name))
  assert.ok(scripts.length > 10, `only ${scripts.length} scripts`)
  const texts = scripts.map((f) => [f, readFileSync(join(DIST, f), 'utf8')] as const)
  for (const mark of marks) {
    const found = texts.find(([, text]) => text.includes(mark))?.[0]
    if (on) assert.ok(found, `not in the build: ${mark}`)
    else assert.equal(found, undefined, `${found}: ${mark}`)
  }
})
