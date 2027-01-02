import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import test from 'node:test'
import { gzipSync } from 'node:zlib'

// What the built files carry and import: React INSIDE (a page without React), the core and the
// ui package OUTSIDE in the npm build (one core and one ui package on a page - its entries, the
// `./controller` the bundled useAgent wraps among them), only the core outside in the browser
// build; never the MCP SDK or the core's ./mcp.

const dist = new URL('../dist/', import.meta.url)
const read = (path: string) => readFileSync(new URL(path, dist), 'utf8')
const js = (dir: string) =>
  readdirSync(new URL(dir, dist))
    .filter((f) => f.endsWith('.js'))
    .map((f) => `${dir}${f}`)

// `<dd-pipeline-editor>`'s own entries (`./pipeline`, `browser/pipeline-editor.js`): the editor
// checks a definition with the core's `validatePipeline`, so they import the core statically. The
// chat's files below must not - the rules of the chat are checked on everything else.
const PIPELINE_ENTRIES = ['pipeline.js', 'browser/pipeline-editor.js']
const chatFiles = (dir: string) => js(dir).filter((f) => !PIPELINE_ENTRIES.includes(f))

/** The bare specifiers a file imports (static and dynamic). */
const importsOf = (code: string): string[] => {
  const out = new Set<string>()
  const spec = `["']([@a-z][\\w@.\\/-]*)["']`
  for (const re of [
    new RegExp(`\\bfrom\\s*${spec}`, 'g'),
    new RegExp(`\\bimport\\s*\\(\\s*${spec}\\s*\\)`, 'g'),
    new RegExp(`(?:^|[;\\n}])\\s*import\\s*${spec}`, 'g'),
  ])
    for (const m of code.matchAll(re)) out.add(m[1])
  return [...out]
}

test('npm build: imports only the ui package (React bundled; the core through the ui package)', () => {
  const files = chatFiles('')
  assert.ok(files.includes('index.js') && files.includes('element.js'))
  const all = new Set(files.flatMap((f) => importsOf(read(f))))
  for (const spec of all)
    assert.match(
      spec,
      /^@dudko\.dev\/agent-web(-ui(\/(locales|markdown|mcp-app|controller|zip|voice-session))?)?$/,
      spec,
    )
  // The core is not named here at all: what the chat needs of it at run time is the ui package's
  // (its copies, and `loadAgentCore` for an agent built in the page).
  assert.ok(!all.has('@dudko.dev/agent-web'))
  assert.ok(all.has('@dudko.dev/agent-web-ui'))
})

test('browser build: one entry, only the core imported; languages are chunks beside it', () => {
  const files = js('browser/')
  assert.ok(files.includes('browser/agent-web-element.js'))
  const all = new Set(files.flatMap((f) => importsOf(read(f))))
  assert.deepEqual([...all], ['@dudko.dev/agent-web'])
  // Russian is a chunk of its own, not in the entry.
  const entry = read('browser/agent-web-element.js')
  assert.ok(!entry.includes('Отправить'))
  assert.ok(files.some((f) => /\/ru-[A-Z0-9]+\.js$/.test(f) && read(f).includes('Отправить')))
})

/** A STATIC import of the core (`from "…"`, or a bare `import "…"`); `import("…")` is not one. */
const staticCoreImport = /(?:\bfrom\s*|(?:^|[;\n}])\s*import\s*)["']@dudko\.dev\/agent-web["']/

test('the core is only a dynamic import: a page with `backend` never loads the in-browser agent', () => {
  // The chat on a server (`backend`) needs nothing of the core at run time; the agent built in
  // the page (`config`) imports it when it is built (the ui package's `loadAgentCore`). A static
  // import would put the core - the AI SDK, zod, the providers - into every page's first chunk.
  for (const f of [...chatFiles(''), ...chatFiles('browser/')]) {
    assert.doesNotMatch(read(f), staticCoreImport, `${f} imports the core statically`)
  }
  // ... and it is still imported, dynamically, for the agent built in the page.
  assert.ok(
    js('browser/').some((f) => /import\(\s*["']@dudko\.dev\/agent-web["']\s*\)/.test(read(f))),
  )
})

test('the pipeline editor: its entries import only the core and the ui package; no chat entry imports them', () => {
  for (const f of PIPELINE_ENTRIES) {
    for (const spec of importsOf(read(f)))
      assert.match(
        spec,
        /^@dudko\.dev\/agent-web(-ui(\/(canvas|pipeline|pipeline-format))?)?$/,
        `${f}: ${spec}`,
      )
  }
  // The chat's files - entries and chunks - never carry the editor (a chat page has no canvas).
  for (const f of [...chatFiles(''), ...chatFiles('browser/')]) {
    assert.doesNotMatch(read(f), /pipeline-editor|awr-canvas__world/, f)
  }
})

test('no file names the MCP SDK or the core’s ./mcp, or a model provider', () => {
  for (const f of [...js(''), ...js('browser/')]) {
    const code = read(f)
    assert.doesNotMatch(code, /["']@modelcontextprotocol\//, f)
    assert.doesNotMatch(code, /["']@dudko\.dev\/agent-web\/mcp["']/, f)
    assert.doesNotMatch(code, /["']@ai-sdk\//, f)
  }
})

test('React is inside, in production mode; no process.env left for a page without a bundler', () => {
  for (const [file] of [
    ['browser/agent-web-element.js'],
    ['browser/pipeline-editor.js'],
    [js('').find((f) => f.startsWith('chunk-') && read(f).includes('Symbol.for("react.'))!],
  ]) {
    const code = read(file)
    assert.ok(
      code.includes('react.transitional.element') || code.includes('Symbol.for("react.'),
      file,
    )
    assert.doesNotMatch(code, /process\.env\.NODE_ENV/, file)
  }
})

test('sizes (printed for the README; a bound so growth is noticed)', () => {
  const entry = 'browser/agent-web-element.js'
  const bytes = statSync(new URL(entry, dist)).size
  const gz = gzipSync(readFileSync(new URL(entry, dist))).length
  console.log(`${entry}: ${(bytes / 1024).toFixed(0)} KiB min, ${(gz / 1024).toFixed(0)} KiB gzip`)
  assert.ok(gz < 400 * 1024, `the browser entry grew to ${gz} bytes gzip`)
})

test('voice is a chunk of its own: a chat without the `voice` property loads none of it', () => {
  for (const dir of ['', 'browser/']) {
    const files = chatFiles(dir)
    const layers = files.filter((f) => /(^|\/)voice-layer-[A-Z0-9]+\.js$/.test(f))
    assert.equal(layers.length, 1, `${dir}: ${layers.join(', ')}`)
    const layer = layers[0]!
    const name = layer.slice(dir.length)
    // Named by a dynamic import only, never a static one.
    const users = files.filter((f) => f !== layer && read(f).includes(name))
    assert.ok(users.length > 0, `${dir}: nothing loads ${name}`)
    for (const f of users) {
      const code = read(f)
      assert.ok(
        new RegExp(`import\\(\\s*["']\\./${name.replace('.', '\\.')}["']\\s*\\)`).test(code),
        `${f} loads it`,
      )
      assert.ok(
        !new RegExp(`from\\s*["']\\./${name.replace('.', '\\.')}["']`).test(code),
        `${f} imports it statically`,
      )
    }
    // The voice engine (the ui package's `./voice-session`) is imported by that chunk alone.
    if (dir === '') {
      assert.ok(importsOf(read(layer)).includes('@dudko.dev/agent-web-ui/voice-session'))
      for (const f of files.filter((f) => f !== layer))
        assert.ok(!importsOf(read(f)).includes('@dudko.dev/agent-web-ui/voice-session'), f)
    }
  }
})
