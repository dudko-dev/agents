import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const DIST = join(ROOT, 'dist')
const manifest = JSON.parse(readFileSync(join(ROOT, 'manifest.json'), 'utf8'))

test('minimal permissions: no site at install - sites are asked for at run time', () => {
  assert.equal(manifest.manifest_version, 3)
  assert.deepEqual([...manifest.permissions].sort(), [
    'activeTab',
    'debugger',
    'scripting',
    'sidePanel',
    'storage',
    'tabs',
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

test('the pages run only the package’s own scripts', () => {
  const csp: string = manifest.content_security_policy.extension_pages
  assert.match(csp, /script-src 'self';/)
  assert.doesNotMatch(csp, /unsafe-eval|unsafe-inline|https?:|wasm-unsafe-eval/)
  assert.match(csp, /object-src 'none'/)
})

test('the build is an unpacked extension: every file the manifest names, no remote script', () => {
  assert.ok(existsSync(join(DIST, 'manifest.json')), 'build first')
  const built = JSON.parse(readFileSync(join(DIST, 'manifest.json'), 'utf8'))
  assert.deepEqual(built, manifest)
  for (const path of [
    built.background.service_worker,
    built.side_panel.default_path,
    ...Object.values(built.icons as Record<string, string>),
    ...Object.values(built.action.default_icon as Record<string, string>),
  ])
    assert.ok(existsSync(join(DIST, path)), path)
  const html = readFileSync(join(DIST, 'sidepanel.html'), 'utf8')
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc="sidepanel\.js")/)
  assert.doesNotMatch(html, /https?:\/\/[^"]*\.(js|css)/)
  // No bundle loads code from the network, and no import is left to an import map, except the
  // core's optional peers the extension never configures. (Minified code: an import statement
  // follows punctuation directly; text in a string or a comment does not match.)
  const files = [
    'background.js',
    'sidepanel.js',
    'page-agent.js',
    'page-context.js',
    ...readdirSync(join(DIST, 'chunks')).map((f) => `chunks/${f}`),
  ]
  const allowedBare = new Set([
    // The core's decision model names Google's SDK in a variable that esbuild folds into a literal;
    // reached only with `decisionModel` set, which the panel never sets (it builds its models
    // itself: `src/providers.ts`).
    '@ai-sdk/google',
    '@browser-ai/web-llm',
    '@mlc-ai/web-llm',
    'quickjs-emscripten',
    '@modelcontextprotocol/client',
    '@modelcontextprotocol/client/ext/skills',
  ])
  for (const f of files) {
    const js = readFileSync(join(DIST, f), 'utf8')
    assert.doesNotMatch(js, /importScripts\(|import\(["']https?:/, f)
    for (const m of js.matchAll(
      /(?<=^|[;{}(,=?:&|!]|\breturn |\bawait )(?:import|[\w$]*from)\s*\(?\s*["']([@a-z][\w@./-]*)["']/gm,
    ))
      assert.ok(allowedBare.has(m[1]), `${f} imports ${m[1]}`)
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
