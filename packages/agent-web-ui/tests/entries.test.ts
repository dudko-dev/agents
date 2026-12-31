import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import * as main from '../dist/index.js'

// What each entry of this package may carry, at the bundle level - the same rules the React
// package's tests/entries.test.ts holds its own entries to, for this package's entries:
// - no entry imports React, a framework, the MCP SDK or anything but the core (a peer) and its
//   own chunks; `./mcp-app-sandbox` and `./canvas` import nothing at all;
// - the main entry, and every chunk it loads, never mentions the core's `./mcp` subpath (a
//   bundler follows even a dynamic import into the optional SDK), and carries nothing of the
//   pipeline (`./pipeline`) or of the MCP Apps frame (`./mcp-app`).

const read = (file: string): string =>
  readFileSync(new URL(`../dist/${file}`, import.meta.url), 'utf8')

const jsFiles = (): string[] =>
  readdirSync(new URL('../dist/', import.meta.url)).filter((f) => /\.(js|cjs)$/.test(f))

const graphOf = (entry: string): string[] => {
  const seen = new Set<string>([entry])
  const queue = [entry]
  while (queue.length) {
    for (const [, chunk] of read(queue.pop() as string).matchAll(/from\s*["']\.\/([^"']+)["']/g)) {
      if (!seen.has(chunk)) {
        seen.add(chunk)
        queue.push(chunk)
      }
    }
  }
  return [...seen]
}

const statements = /^(?:import|export)\b[^;'"]*?from\s*["']([^"']+)["']/gm
const requiresOf = (file: string): string[] => [
  ...new Set([...read(file).matchAll(/require\(["']([^"']+)["']\)/g)].map((m) => m[1])),
]

const ENTRIES = [
  'index',
  'mcp-app',
  'mcp-app-sandbox',
  'pipeline',
  'pipeline-format',
  'canvas',
  'controller',
  'voice-session',
]

test('every entry imports the core and its own chunks only: no React, no framework', () => {
  const allowed = /^(@dudko\.dev\/agent-web|\.\/chunk-[\w-]+\.js)$/
  for (const entry of ENTRIES) {
    for (const file of graphOf(`${entry}.js`)) {
      for (const [, target] of read(file).matchAll(statements)) {
        assert.match(target, allowed, `${file} imports ${target}`)
      }
    }
    for (const target of requiresOf(`${entry}.cjs`)) {
      assert.match(target, /^@dudko\.dev\/agent-web$/, `${entry}.cjs requires ${target}`)
    }
  }
  for (const file of jsFiles()) {
    assert.doesNotMatch(
      read(file),
      /(?:from\s*|import\(\s*|require\(\s*)["'](?:react|react-dom|vue|@angular\/|svelte)/,
      `${file} must not import a UI framework`,
    )
  }
})

test('no entry but ./pipeline imports the core statically: a remote chat never loads it', () => {
  // A bundler that keeps ONE export of the core keeps all its top-level code - the AI SDK, zod,
  // the providers. The reducer, the file kinds, MCP Apps and the remote controller use copies
  // (src/core-copies.ts, mcpAppPolicyOrigin) or nothing; the local controller, the chat history
  // and the other-tab notices import the core when they need it (`loadAgentCore`, dynamic).
  const staticCore = /(?:\bfrom\s*|(?:^|[;\n}])\s*import\s*)["']@dudko\.dev\/agent-web["']/
  const files = new Set(
    [
      'index',
      'mcp-app',
      'mcp-app-sandbox',
      'pipeline-format',
      'canvas',
      'controller',
      'voice-session',
      'markdown',
      'locales/index',
    ].flatMap((entry) => graphOf(`${entry}.js`)),
  )
  for (const file of files) {
    assert.doesNotMatch(read(file), staticCore, `${file} imports the core statically`)
  }
  // The core is still there for the agent built in the page: one dynamic import of it.
  assert.ok([...files].some((f) => /import\(\s*["']@dudko\.dev\/agent-web["']\s*\)/.test(read(f))))
  // The pipeline editor's logic needs the core's pipeline API: its own entry, never the chat's.
  assert.match(read('pipeline.js'), staticCore)
})

test('main entry (ESM and CJS, and every chunk it loads) never references the core MCP subpath', () => {
  for (const file of [...graphOf('index.js'), 'index.cjs']) {
    assert.doesNotMatch(
      read(file),
      /agent-web\/mcp/,
      `${file} must not mention @dudko.dev/agent-web/mcp — a bundler would follow it into the optional SDK`,
    )
  }
})

test('no entry of this package names the MCP SDK: only the core imports it', () => {
  const files = jsFiles()
  for (const entry of ENTRIES) assert.ok(files.includes(`${entry}.js`), `${entry}.js is built`)
  for (const file of files) {
    assert.doesNotMatch(
      read(file),
      /(?:from\s*|import\(\s*|require\(\s*)["']@modelcontextprotocol\//,
      `${file} must not import the MCP SDK`,
    )
    // Nothing here loads the core's MCP connector either: that is the React package's `./mcp`.
    assert.doesNotMatch(read(file), /import\(\s*["']@dudko\.dev\/agent-web\/mcp/, file)
  }
})

test('main entry (and every chunk it loads) carries nothing of the pipeline editor', () => {
  for (const file of [...graphOf('index.js'), 'index.cjs']) {
    assert.doesNotMatch(
      read(file),
      /createPipeline|nodeResolver|validatePipeline|normalizePipeline|awr-pipeline|awr-canvas|awr-pnode/,
      `${file} must not reference the pipeline editor or the core's pipeline API`,
    )
  }
  for (const name of ['pipelineStateReducer', 'pipelineToCode', 'addNode', 'fitViewport']) {
    assert.equal(name in main, false, `${name} lives in ./pipeline or ./canvas`)
  }
})

test('main entry (and every chunk it loads) carries nothing of the MCP Apps frame or the sandbox page', () => {
  for (const file of [...graphOf('index.js'), 'index.cjs']) {
    assert.doesNotMatch(
      read(file),
      /McpAppBridge|buildMcpAppDocument|mcpAppSandboxPage|ui\/initialize|sandbox-resource-ready/,
      `${file} must not carry the MCP Apps code`,
    )
  }
  for (const name of ['mcpAppCsp', 'McpAppBridge', 'mcpAppSandboxResponse', 'isApprovalOfApp']) {
    assert.equal(name in main, false, `${name} lives in ./mcp-app or ./mcp-app-sandbox`)
  }
})

test('the main entry carries the headless seam, the labels and the pure helpers', () => {
  for (const name of [
    'agentStateReducer',
    'createInitialAgentState',
    'mergeLabels',
    'parseSlash',
    'withAttachments',
    'namedFilesOf',
    'followsAfterScroll',
    'rootOf',
    'activeElementOf',
    'isEventInside',
    'deepElementFromPoint',
    'createApprovalQueue',
    'createQuestionQueue',
    'createElicitationQueue',
    'elicitationFormAnswer',
    'createPromptArming',
    'fileKindOf',
    'downscaleImage',
    'ChatHistoryStore',
    'mergeChatRecord',
    'buildSandboxedDocument',
    'sandboxTokens',
    'startRecording',
    'createRecordingRecognizer',
    'speakableText',
    'createBrowserSpeaker',
    'errMessage',
  ]) {
    assert.ok(name in main, `${name} is exported`)
  }
  assert.equal(typeof main.defaultLabels, 'object')
})

test('the mcp-app entry carries the frame’s policy, shell and bridge', async () => {
  const apps = (await import('../dist/mcp-app.js')) as Record<string, unknown>
  for (const name of [
    'mcpAppCsp',
    'buildMcpAppDocument',
    'McpAppBridge',
    'mcpAppSandboxTarget',
    'buildMcpAppSandboxShell',
    'McpAppSandboxLink',
    'mcpAppPolicy',
    'mcpAppPolicyToken',
    'isApprovalOfApp',
  ]) {
    assert.equal(typeof apps[name], 'function', `${name} is exported`)
  }
})

test('the mcp-app-sandbox entry imports nothing but its own chunks (ESM and CJS)', async () => {
  for (const file of graphOf('mcp-app-sandbox.js')) {
    for (const [, target] of read(file).matchAll(statements)) {
      assert.match(target, /^\.\/chunk-[\w-]+\.js$/, `${file} imports ${target}`)
    }
    assert.doesNotMatch(read(file), /import\(/, `${file} has no dynamic import`)
  }
  assert.deepEqual(
    requiresOf('mcp-app-sandbox.cjs').filter((t) => !t.startsWith('./')),
    [],
    'the CJS build requires nothing',
  )
  const esm = (await import('../dist/mcp-app-sandbox.js')) as Record<string, unknown>
  const require = createRequire(import.meta.url)
  const cjs = require('../dist/mcp-app-sandbox.cjs') as Record<string, unknown>
  for (const name of [
    'mcpAppSandboxResponse',
    'mcpAppSandboxPage',
    'mcpAppSandboxHeaders',
    'parseMcpAppSandboxHosts',
    'mcpAppPolicyOfToken',
  ]) {
    assert.equal(typeof esm[name], 'function', name)
    assert.equal(typeof cjs[name], 'function', `${name} (CJS)`)
  }
  assert.equal(typeof esm.MCP_APP_SANDBOX_SCRIPT, 'string')
})

test('the canvas entry imports nothing: generic maths and strings', async () => {
  for (const file of graphOf('canvas.js')) {
    for (const [, target] of read(file).matchAll(statements)) {
      assert.match(target, /^\.\/chunk-[\w-]+\.js$/, `${file} imports ${target}`)
    }
  }
  assert.deepEqual(requiresOf('canvas.cjs'), [])
  const canvas = (await import('../dist/canvas.js')) as Record<string, unknown>
  for (const name of ['fitViewport', 'edgeCurve', 'hitNode', 'zoomAt']) {
    assert.equal(typeof canvas[name], 'function', name)
  }
  assert.equal(typeof canvas.defaultCanvasLabels, 'object')
})

test('the pipeline entry adds no runtime dependency: the core and its own chunks', async () => {
  for (const file of graphOf('pipeline.js')) {
    for (const [, target] of read(file).matchAll(statements)) {
      assert.match(
        target,
        /^(@dudko\.dev\/agent-web|\.\/chunk-[\w-]+\.js)$/,
        `${file} imports ${target}`,
      )
    }
  }
  assert.deepEqual(requiresOf('pipeline.cjs'), ['@dudko.dev/agent-web'])
  const pipeline = (await import('../dist/pipeline.js')) as Record<string, unknown>
  for (const name of [
    'pipelineStateReducer',
    'createInitialPipelineState',
    'pipelineToCode',
    'addNode',
    'removeNode',
    'addEdge',
    'setEntry',
    'autoLayout',
    'parsePipelineJson',
    'mergePipelineLabels',
  ]) {
    assert.equal(typeof pipeline[name], 'function', `${name} is exported`)
  }
  assert.equal(typeof pipeline.defaultPipelineLabels, 'object')
})

test('main entry (and every chunk it loads) builds no agent: the controller is ./controller', () => {
  for (const file of [...graphOf('index.js'), 'index.cjs']) {
    assert.doesNotMatch(
      read(file),
      /\bcreateAgent\b|\bcreateRunControl\b|createAgentController/,
      `${file} must not import the core's createAgent - that is ./controller`,
    )
  }
  for (const name of ['createAgentController', 'createInitialAgentSnapshot']) {
    assert.equal(name in main, false, `${name} lives in ./controller`)
  }
})

test('the controller entry: its own chunks (the core imported dynamically); createAgentController and its initial snapshot', async () => {
  for (const file of graphOf('controller.js')) {
    for (const [, target] of read(file).matchAll(statements)) {
      assert.match(
        target,
        /^(@dudko\.dev\/agent-web|\.\/chunk-[\w-]+\.js)$/,
        `${file} imports ${target}`,
      )
    }
  }
  // CommonJS too: no require of the core, only its dynamic import (when an agent is built).
  assert.deepEqual(requiresOf('controller.cjs'), [])
  assert.match(read('controller.cjs'), /import\(\s*["']@dudko\.dev\/agent-web["']\s*\)/)
  const controller = (await import('../dist/controller.js')) as Record<string, unknown>
  for (const name of ['createAgentController', 'createInitialAgentSnapshot']) {
    assert.equal(typeof controller[name], 'function', `${name} is exported`)
  }
})

test('the voice-session entry imports nothing, and the main entry carries none of it', async () => {
  for (const file of graphOf('voice-session.js')) {
    for (const [, target] of read(file).matchAll(statements)) {
      assert.match(target, /^\.\/chunk-[\w-]+\.js$/, `${file} imports ${target}`)
    }
  }
  assert.deepEqual(requiresOf('voice-session.cjs'), [])
  const voice = (await import('../dist/voice-session.js')) as Record<string, unknown>
  for (const name of [
    'createVoiceSession',
    'createChainedTransport',
    'createGeminiLiveTransport',
    'createOpenAIRealtimeTransport',
    'createElevenLabsSpeech',
    'createGeminiDuplexTransport',
    'createEndpointer',
    'createSentenceSegmenter',
    'createSpeechQueue',
    'createVoiceApprovals',
  ]) {
    assert.equal(typeof voice[name], 'function', `${name} is exported`)
    assert.equal(name in main, false, `${name} lives in ./voice-session`)
  }
  for (const file of [...graphOf('index.js'), 'index.cjs']) {
    assert.doesNotMatch(
      read(file),
      /createVoiceSession|createVoiceApprovals|createEndpointer/,
      file,
    )
  }
})

test('every entry loads as CommonJS too', () => {
  const require = createRequire(import.meta.url)
  for (const entry of ENTRIES) {
    const cjs = require(`../dist/${entry}.cjs`) as Record<string, unknown>
    assert.ok(Object.keys(cjs).length > 0, `${entry}.cjs exports`)
  }
})

test('package.json: every entry for both module systems, the stylesheets, peers and no dependencies', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    exports: Record<string, unknown>
    dependencies?: Record<string, string>
    peerDependencies?: Record<string, string>
    private?: boolean
    repository?: { url: string; directory: string }
  }
  for (const key of [
    '.',
    './mcp-app',
    './mcp-app-sandbox',
    './pipeline',
    './canvas',
    './controller',
    './voice-session',
    './zip',
  ]) {
    const entry = pkg.exports[key] as {
      import: { types: string; default: string }
      require: { types: string; default: string }
    }
    assert.ok(entry, `${key} is declared`)
    for (const target of [
      entry.import.types,
      entry.import.default,
      entry.require.types,
      entry.require.default,
    ]) {
      assert.ok(readFileSync(new URL(`../${target}`, import.meta.url)), `${target} exists`)
    }
  }
  for (const css of ['./styles.css', './pipeline.css']) {
    assert.ok(readFileSync(new URL(`../${pkg.exports[css] as string}`, import.meta.url)), css)
  }
  assert.equal(
    pkg.dependencies,
    undefined,
    'the package has a peer (the core), and no dependencies',
  )
  assert.deepEqual(Object.keys(pkg.peerDependencies ?? {}), ['@dudko.dev/agent-web'])
  assert.equal(pkg.private, false)
  assert.deepEqual(pkg.repository, {
    type: 'git',
    url: 'git+https://github.com/dudko-dev/agents.git',
    directory: 'packages/agent-web-ui',
  })
})

// ── ./markdown ───────────────────────────────────────────────────────────────
// The answers' Markdown as a tree: its own entry, importing nothing but its own chunks (no core,
// no framework), and nothing of it in the main entry - a host without Markdown does not carry it.

test('the markdown entry imports nothing but its own chunks (ESM and CJS)', async () => {
  for (const file of graphOf('markdown.js')) {
    for (const [, target] of read(file).matchAll(statements)) {
      assert.match(target, /^\.\/chunk-[\w-]+\.js$/, `${file} imports ${target}`)
    }
    assert.doesNotMatch(read(file), /import\(/, `${file} has no dynamic import`)
  }
  assert.deepEqual(
    requiresOf('markdown.cjs').filter((t) => !t.startsWith('./')),
    [],
    'the CJS build requires nothing',
  )
  const md = (await import('../dist/markdown.js')) as Record<string, unknown>
  const require = createRequire(import.meta.url)
  const cjs = require('../dist/markdown.cjs') as Record<string, unknown>
  for (const name of [
    'parseMarkdown',
    'parseMarkdownInline',
    'parseMarkdownStreaming',
    'emptyMarkdownStream',
    'markdownSettled',
    'parseMarkdownCached',
    'markdownPlainText',
    'markdownCellIsLong',
    'safeHref',
    'workspaceLinkPath',
  ]) {
    assert.equal(typeof md[name], 'function', name)
    assert.equal(typeof cjs[name], 'function', `${name} (CJS)`)
  }
})

test('main entry (and every chunk it loads) carries nothing of the Markdown parser', () => {
  for (const file of [...graphOf('index.js'), 'index.cjs']) {
    assert.doesNotMatch(
      read(file),
      /parseMarkdown|markdownSettled|LIST_NESTING_MAX|safeHref/,
      `${file} must not carry the Markdown parser`,
    )
  }
  for (const name of ['parseMarkdown', 'parseMarkdownStreaming', 'safeHref']) {
    assert.equal(name in main, false, `${name} lives in ./markdown`)
  }
})

test('package.json declares ./markdown for both module systems', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    exports: Record<
      string,
      { import: { types: string; default: string }; require: { types: string; default: string } }
    >
  }
  const entry = pkg.exports['./markdown']
  assert.ok(entry, './markdown is declared')
  for (const target of [
    entry.import.types,
    entry.import.default,
    entry.require.types,
    entry.require.default,
  ]) {
    assert.ok(readFileSync(new URL(`../${target}`, import.meta.url)), `${target} exists`)
  }
})

test('the pipeline-format entry imports nothing at all (ESM and CJS): an executor bundles it', () => {
  for (const file of graphOf('pipeline-format.js')) {
    for (const [, target] of read(file).matchAll(statements)) {
      assert.match(target, /^\.\/chunk-[\w-]+\.js$/, `${file} imports ${target}`)
    }
    assert.doesNotMatch(read(file), /import\(/, `${file} has no dynamic import`)
  }
  assert.deepEqual(
    requiresOf('pipeline-format.cjs').filter((t) => !t.startsWith('./')),
    [],
  )
})
