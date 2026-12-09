// MCP Apps' FIXTURES for Flutter, generated from @dudko.dev/agent-web-ui (never typed by hand):
// test/generated/mcp_app_cases.json - the security core of an MCP App's frame (`./mcp-app`: the
// sandbox target, the proxy URL and its policy token, the shell, the CSP, links, messages,
// downloads, display modes, the bridge's allow-list and checks) and the input protection of every
// "yes" (`createPromptArming`) run on fixed inputs and on scripted conversations - each case the
// function's name, its arguments and what the TypeScript answered. `test/mcp_app_test.dart` runs
// the Dart port (lib/src/mcp/mcp_app.dart) on the same arguments and compares.
//
//   node tool/gen_mcp_app_fixtures.mjs           # write them (needs agent-web-ui built: dist/)
//   node tool/gen_mcp_app_fixtures.mjs --check   # fail when they are stale (the test runs it)
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const pkg = join(here, '..')
const dist = join(pkg, '..', 'agent-web-ui', 'dist')
const CHECK = process.argv.includes('--check')

if (!existsSync(join(dist, 'mcp-app.js'))) {
  console.error('agent-web-ui is not built: pnpm nx build @dudko.dev/agent-web-ui')
  process.exit(2)
}
const imp = (p) => import(pathToFileURL(join(dist, p)).href)
const A = await imp('mcp-app.js')
const { createPromptArming, PROMPT_ARM_MS } = await imp('index.js')
const S = await imp('mcp-app-sandbox.js')

// JSON for the fixtures: undefined → absent (null at the top), bytes → base64.
const plain = (v) =>
  JSON.parse(
    JSON.stringify(v ?? null, (_k, x) =>
      x instanceof Uint8Array ? Buffer.from(x).toString('base64') : x,
    ),
  )

const cases = []
const add = (fn, ...args) => {
  const f = A[fn] ?? S[fn]
  if (typeof f !== 'function') throw new Error(`no function ${fn}`)
  let out
  try {
    out = { value: plain(f(...args)) }
  } catch (err) {
    out = { throws: String(err?.message ?? err) }
  }
  cases.push({ fn, args: plain(args), out })
}

// ── constants ─────────────────────────────────────────────────────────────────
const constants = {}
for (const k of Object.keys(A).sort()) {
  const v = A[k]
  if (typeof v !== 'function' && k !== 'MCP_APP_RELAY') constants[k] = plain(v)
}
for (const k of Object.keys(S).sort()) {
  const v = S[k]
  if (typeof v !== 'function' && !(k in constants) && /^MCP_APP_/.test(k)) constants[k] = plain(v)
}
constants.PROMPT_ARM_MS = PROMPT_ARM_MS

// ── heights ───────────────────────────────────────────────────────────────────
for (const h of [-5, 0, 1, 99, 266, 267, 300, 399, 650, 1000, 1999, 2000, 2500, 12345, null]) {
  add('appHeightCap', h)
}
for (const [c, h] of [
  [800, 300],
  [1200, 300],
  [1200, 900],
  [9000, 300],
  [800, 3000],
  [5000, 1000],
]) {
  add('nextAppHeightCap', c, h)
}
for (const [h, m] of [
  [0, 800],
  [50, 800],
  [119.4, 800],
  [120.5, 800],
  [360, 800],
  [799.5, 800],
  [900, 800],
  [900, 2000],
  [7000, 9000],
  [500, 50],
  [2.5, 800],
  [-1, 800],
]) {
  add('clampAppHeight', h, m)
}

// ── origins, policies, tokens ─────────────────────────────────────────────────
const originInputs = [
  'https://api.example.com',
  'https://API.Example.com/',
  ' https://cdn.example.com ',
  'https://*.example.com',
  'https://*.com',
  'https://example.com:8443',
  'https://example.com:123456',
  'wss://socket.example.com',
  'http://example.com',
  'http://localhost:3000',
  'http://127.0.0.1',
  'ws://[::1]:9000',
  'http://[::1]',
  'https://example.com/path',
  'https://exa_mple.com',
  'https://-bad.example.com',
  'data:',
  "'self'",
  '*',
  'https://' + 'a'.repeat(64) + '.com',
  'https://' + 'a'.repeat(63) + '.com',
  'https://example.com;script-src *',
  'https://example.com https://evil.com',
  42,
  null,
  'x'.repeat(301),
  // A valid origin, longer than 300 characters.
  'https://' + Array.from({ length: 5 }, () => 'a'.repeat(60)).join('.') + '.com',
]
for (const o of originInputs) add('mcpAppPolicyOrigin', o)
const csps = [
  undefined,
  {},
  { connectDomains: ['https://api.example.com'] },
  { resourceDomains: ['https://cdn.example.com', 'https://cdn.example.com/', 'bad'] },
  {
    connectDomains: ['https://api.example.com', 'wss://ws.example.com', "'unsafe-eval'"],
    resourceDomains: ['https://*.cdn.example.com', 'http://localhost:5173'],
    frameDomains: ['https://frames.example.com'],
    baseUriDomains: ['https://base.example.com'],
  },
  { connectDomains: originInputs.filter((x) => typeof x === 'string') },
]
for (const c of csps) {
  add('mcpAppCsp', c)
  add('grantedAppCsp', c)
  add('mcpAppHostCapabilities', c)
  add('mcpAppHostCapabilities', c, { downloadFile: true })
  add('mcpAppHostCapabilities', c, { sampling: true, downloadFile: false })
}
add('mcpAppPolicy', { connect: [], resources: [] })
add('mcpAppPolicy', { connect: ['https://a.example.com'], resources: ['https://b.example.com'] })
const tokenPolicies = [
  { connect: [], resources: [] },
  { connect: ['https://api.example.com'], resources: [] },
  { connect: ['https://api.example.com', 'wss://ws.example.com'], resources: ['https://cdn.x.io'] },
  { connect: ['https://é.example.com'], resources: [] },
  { connect: Array.from({ length: 32 }, (_, i) => `https://h${i}.example.com`), resources: [] },
  {
    connect: Array.from({ length: 32 }, (_, i) => `https://${'h'.repeat(60)}${i}.example.com`),
    resources: Array.from({ length: 32 }, (_, i) => `https://${'r'.repeat(60)}${i}.example.com`),
  },
]
for (const p of tokenPolicies) add('mcpAppPolicyToken', p)
const b64u = (s) => Buffer.from(s).toString('base64url')
const tokens = [
  ...tokenPolicies.map((p) => A.mcpAppPolicyToken(p)).filter(Boolean),
  '',
  '!!',
  'eyJjIjpbXSwiciI6W119',
  'eyJjIjpbXSwiciI6W119=',
  b64u('{"c":[],"r":[]}'),
  b64u('{"r":[],"c":[]}'),
  b64u('{"c":[],"r":[],"x":1}'),
  b64u('{"c":["https://API.example.com"],"r":[]}'),
  b64u('{"c":["https://a.example.com","https://a.example.com"],"r":[]}'),
  b64u('{"c":["*"],"r":[]}'),
  b64u('{"c":"https://a.example.com","r":[]}'),
  b64u('[1,2]'),
  b64u('{"c":[], "r":[]}'),
  b64u(JSON.stringify({ c: Array.from({ length: 33 }, (_, i) => `https://h${i}.x.io`), r: [] })),
  'A',
  'AB',
  'ABC',
  'a'.repeat(4097),
]
for (const t of tokens) add('mcpAppPolicyOfToken', t)
add('mcpAppPolicyOfToken', 12)

// ── links and messages ────────────────────────────────────────────────────────
const links = [
  'https://example.com',
  'https://example.com/a/b?c=d#e',
  'HTTPS://EXAMPLE.COM/Path',
  'http://example.com:80/',
  'https://example.com:443/x',
  'https://example.com:8443/x',
  'https://user:pass@example.com/',
  'https://user@example.com/',
  'https://@example.com/',
  'https://:@example.com/',
  'javascript:alert(1)',
  'data:text/html,hi',
  'ftp://example.com',
  'mailto:a@example.com',
  '/relative',
  'https://',
  'https://münchen.de/straße',
  'https://пример.рф/',
  'https://xn--e1afmkfd.xn--p1ai/',
  'https://例え.jp/パス',
  'https://example.com/a b',
  'https://example.com/?q=a b&x="y"',
  "https://example.com/?q='x'",
  'https://example.com/#a b',
  'https://example.com/{x}',
  'https://example.com/a\\b',
  'https://example.com/?a\\b',
  '  https://example.com/  ',
  'https://exa\tmple.com/',
  'https:example.com',
  'https:///example.com',
  'https://127.0.0.1:8080/',
  'http://[::1]:3000/',
  'https://EXAMPLE.com./',
  'https://example.com/%7e',
  'https://example.com/a?b#c?d',
  'https://ex_ample.com/',
  'https://example.com:/',
  'https://example.com:65536/',
  'https://exam ple.com/',
  'x'.repeat(2049),
  'https://example.com/' + 'a'.repeat(2020),
  'https://example.com/' + 'a'.repeat(2029),
  'https://example.com/' + 'a'.repeat(2028),
  42,
  null,
]
for (const l of links) add('appLinkOf', l)
// What the port refuses although a browser takes it (stricter, never looser): the test allows
// exactly these to be refused by Dart.
const strictLinks = [
  'https://example.com/a/../b',
  'https://example.com/./a',
  'https://0x7f.1/',
  'https://127.1/',
  'https://ＥＸＡＭＰＬＥ.com/',
  'https://example。com/',
]
for (const l of strictLinks) add('appLinkOf', l)

const messages = [
  { type: 'text', text: 'hello' },
  [
    { type: 'text', text: 'one' },
    { type: 'text', text: 'two' },
  ],
  [],
  undefined,
  null,
  { type: 'image', data: 'x' },
  [{ type: 'text', text: 'ok' }, { type: 'image' }],
  { type: 'text', text: '   ' },
  { type: 'text', text: 'a‮b​c\u0007d\u0000' },
  { type: 'text', text: 'x'.repeat(4000) },
  { type: 'text', text: 'x'.repeat(4001) },
  { type: 'text', text: '  padded\n' },
  Array.from({ length: 21 }, () => ({ type: 'text', text: 'x' })),
  Array.from({ length: 20 }, () => ({ type: 'text', text: 'x' })),
  { type: 'text', text: 5 },
  'plain',
]
for (const m of messages) add('appMessageTextOf', m)

// ── display modes ─────────────────────────────────────────────────────────────
for (const requested of ['inline', 'fullscreen', 'pip']) {
  for (const current of ['inline', 'fullscreen']) {
    for (const host of [['inline'], ['inline', 'fullscreen']]) {
      for (const app of [undefined, [], ['fullscreen'], ['pip', 'fullscreen']]) {
        add('appDisplayModeAllowed', { requested, current, host, app })
      }
    }
  }
}

// ── downloads ─────────────────────────────────────────────────────────────────
const mimes = [
  'text/plain',
  'Text/CSV; charset=utf-8',
  'image/svg+xml',
  'application/vnd.foo+xml',
  'text/html',
  'application/octet-stream',
  'nonsense',
  'a/b/c',
  '',
  7,
]
for (const m of mimes) add('appMimeTypeOf', m)
const names = [
  'report.json',
  'file:///x/report.json',
  'https://example.com/a/b/data.csv?x=1#y',
  '..\\..\\evil.txt',
  'a%2Fb%2Fc.txt',
  'bad%E0%A4%A.txt',
  '.hidden',
  'trailing. . ',
  'con',
  'CON.txt',
  'lpt1.log',
  'a<b>c:d"e|f?g*h.txt',
  'tab\there.txt',
  'multi   space.txt',
  'zero​width‮.txt',
  '',
  '...',
  'x'.repeat(150) + '.json',
  'x'.repeat(150) + '.thisisaverylongext',
  'y'.repeat(200),
  'résumé.pdf',
  null,
]
for (const n of names) add('appFileNameOf', n)
for (const n of ['a.TXT', 'noext', '.bashrc', 'a.b.c', 'x.']) add('appFileExtensionOf', n)
for (const [n, m] of [
  ['a.txt', undefined],
  ['a.exe', undefined],
  ['a.EXE', 'text/plain'],
  ['page.html', 'text/plain'],
  ['a.txt', 'text/html'],
  ['a.txt', 'application/rss+xml'],
  ['a.svg', undefined],
  ['a.json', 'application/json'],
  ['run.sh', undefined],
  ['a.txt', 'application/x-msdownload; x=y'],
]) {
  add('appDownloadRefusal', n, m)
}
const res = (resource) => ({ contents: [{ type: 'resource', resource }] })
const downloads = [
  undefined,
  {},
  { contents: [] },
  { contents: [1] },
  {
    contents: [
      { type: 'text', text: 'x' },
      { type: 'text', text: 'y' },
    ],
  },
  res({ uri: 'file:///report.txt', mimeType: 'text/plain', text: 'hello, мир' }),
  res({ uri: 'report.dat', blob: Buffer.from([0, 1, 2, 255]).toString('base64') }),
  res({ uri: 'report.dat', blob: 'AAEC/w' }),
  res({ uri: 'report.dat', blob: 'AAEC/w=' }),
  res({ uri: 'report.dat', blob: 'A' }),
  res({ uri: 'report.dat', blob: 'AA EC\n/w==' }),
  res({ uri: 'report.dat', blob: 'AB==' }),
  res({ uri: 'report.dat', blob: 'not base64!' }),
  res({ uri: 'report.dat', blob: '=AAA' }),
  res({ uri: 'page.html', text: '<script>' }),
  res({ uri: 'x.txt', mimeType: 'image/svg+xml', text: '<svg/>' }),
  res({ uri: 'x.txt' }),
  res({ uri: 'has space.txt', text: 'x' }),
  res({ uri: '', text: 'x' }),
  res({ text: 'x' }),
  { contents: [{ type: 'resource_link', uri: 'ui://srv/files/data.csv', mimeType: 'text/csv' }] },
  { contents: [{ type: 'resource_link', uri: 'ui://srv/', name: 'Named.txt' }] },
  { contents: [{ type: 'resource_link', uri: 'ui://srv/', name: 'evil.exe' }] },
  { contents: [{ type: 'resource_link', uri: 'ui://srv/x.js' }] },
  { contents: [{ type: 'resource_link', uri: 'line\nbreak' }] },
  { contents: [{ type: 'resource_link' }] },
]
for (const d of downloads) add('appDownloadOf', d)
add('appDownloadOf', res({ uri: 'big.txt', text: 'x'.repeat(11) }), 10)
add('appDownloadOf', res({ uri: 'big.dat', blob: Buffer.alloc(11).toString('base64') }), 10)
add('appDownloadOf', res({ uri: 'big.dat', blob: Buffer.alloc(30).toString('base64') }), 10)
add('appDownloadOf', res({ uri: 'ok.dat', blob: Buffer.alloc(10).toString('base64') }), 10)

// ── the sandbox ───────────────────────────────────────────────────────────────
const page = 'https://agent.dudko.dev'
const targets = [
  ['https://agent-demo-apps.dudko.workers.dev/sandbox/v1', 'srv', page],
  ['https://agent-demo-apps.dudko.workers.dev/sandbox/v1/', 'srv', page],
  ['https://agent-demo-apps.dudko.workers.dev/sandbox/v1//', 'srv', page],
  ['https://{server}.apps.example.com/sandbox/v1', 'weather', page],
  ['https://{server}.apps.example.com/sandbox/v1', 'Weather', page],
  ['https://{server}.apps.example.com/sandbox/v1', 'a.b', page],
  ['https://{server}.apps.example.com/sandbox/v1', '-x', page],
  ['https://apps.example.com/{server}/v1', 'srv', page],
  ['https://{server}.{server}.example.com/', 'srv', page],
  ['https://{server}:8443/', 'srv', page],
  ['https://apps.example.com:{server}/', 'srv', page],
  ['http://localhost:5174/sandbox/v1', 'srv', 'http://localhost:5173'],
  ['http://127.0.0.1:5174/sandbox/v1', 'srv', 'http://localhost:5173'],
  ['http://localhost:5173/sandbox/v1', 'srv', 'http://localhost:5173'],
  ['http://[::1]:5174/sandbox/v1', 'srv', 'http://localhost:5173'],
  ['http://apps.example.com/sandbox/v1', 'srv', page],
  ['https://agent.dudko.dev/sandbox/v1', 'srv', page],
  ['https://AGENT.dudko.dev:443/sandbox/v1', 'srv', page],
  ['https://apps.example.com/sandbox/v1?x=1', 'srv', page],
  ['https://apps.example.com/sandbox/v1#x', 'srv', page],
  ['https://user@apps.example.com/sandbox/v1', 'srv', page],
  ['https://apps.example.com/sand box', 'srv', page],
  ['https://apps.example.com/sandbox/"x"', 'srv', page],
  ['https://apps.example.com/sandbox/v1', 'srv', undefined],
  ['https://apps.example.com/sandbox/v1', 'srv', 'null'],
  ['https://apps.example.com', 'srv', page],
  ['https://apps.example.com/sand!box', 'srv', page],
  ['https://apps.example.com/a(b)', 'srv', page],
  ['https://apps_x.example.com/', 'srv', page],
  ['https://apps.EXAMPLE.com/Sandbox', 'srv', page],
  ['https://xn--mnchen-3ya.de/sandbox', 'srv', page],
  ['notaurl', 'srv', page],
  ['', 'srv', page],
  ['https://apps.example.com/' + 'x'.repeat(2048), 'srv', page],
]
for (const [url, server, origin] of targets) add('mcpAppSandboxTarget', { url }, server, origin)
add('mcpAppSandboxTarget', undefined, 'srv', page)
const strictTargets = [['https://apps.example.com/a/../sandbox', 'srv', page]]
for (const [url, server, origin] of strictTargets) {
  add('mcpAppSandboxTarget', { url }, server, origin)
}
for (const c of csps) add('mcpAppSandboxProxyUrl', 'https://apps.example.com/sandbox/v1', c)
add('mcpAppSandboxProxyUrl', 'https://apps.example.com/sandbox/v1', {
  connectDomains: tokenPolicies[5].connect,
  resourceDomains: tokenPolicies[5].resources,
})
add('mcpAppSandboxShellCsp', 'https://apps.example.com/sandbox/v1/eyJjIjpbXSwiciI6W119')
for (const [u, s] of [
  ['https://apps.example.com/sandbox/v1/eyJjIjpbXSwiciI6W119', undefined],
  ['https://apps.example.com/sandbox/v1/eyJjIjpbXSwiciI6W119', 'dark'],
  ['http://localhost:5174/sandbox/v1/abc', 'light'],
  ['https://apps.example.com/sandbox/v1/eyJ', 'blue'],
  ['https://apps.example.com/x"onload="y', undefined],
  ['javascript:alert(1)', undefined],
  ['https://apps.example.com/sandbox?x=1', undefined],
]) {
  add('buildMcpAppSandboxShell', u, s)
}
for (const d of [
  { method: 'ui/notifications/sandbox-proxy-ready' },
  { method: 'ui/notifications/sandbox-anything' },
  { method: 'ui/notifications/initialized' },
  { method: 5 },
  null,
  'ui/notifications/sandbox-proxy-ready',
]) {
  add('isMcpAppSandboxMessage', d)
}
for (const v of ['light', 'dark', 'Dark', 'blue', undefined, 1]) add('mcpAppColorScheme', v)

// ── scripted: the sandbox link ────────────────────────────────────────────────
const ready = { jsonrpc: '2.0', method: 'ui/notifications/sandbox-proxy-ready' }
const linkScripts = [
  [
    { fromProxy: true, origin: 'https://apps.example.com', data: { jsonrpc: '2.0', id: 1 } },
    { fromProxy: false, origin: 'https://apps.example.com', data: ready },
    { fromProxy: true, origin: 'https://evil.example.com', data: ready },
    { fromProxy: true, origin: 'https://apps.example.com', data: { method: ready.method } },
    { fromProxy: true, origin: 'https://apps.example.com', data: ready },
    { send: { jsonrpc: '2.0', method: 'ping', id: 'h1' } },
    { fromProxy: true, origin: 'https://apps.example.com', data: { jsonrpc: '2.0', id: 2 } },
    {
      fromProxy: true,
      origin: 'https://apps.example.com',
      data: { jsonrpc: '2.0', method: 'ui/notifications/sandbox-resource-ready' },
    },
    { fromProxy: true, origin: 'https://apps.example.com', data: ready },
    { fromProxy: true, origin: 'https://apps.example.com', data: { jsonrpc: '2.0', id: 3 } },
    { send: { x: 1 } },
  ],
  [
    { close: true },
    { fromProxy: true, origin: 'https://apps.example.com', data: ready },
    { send: { x: 1 } },
  ],
]
const linkRuns = linkScripts.map((steps) => {
  const posts = []
  const link = new A.McpAppSandboxLink({
    origin: 'https://apps.example.com',
    html: '<p>app</p>',
    csp: csps[4],
    post: (message, targetOrigin) => posts.push({ message, targetOrigin }),
  })
  const proxy = {}
  const out = steps.map((step) => {
    posts.length = 0
    let result = null
    if (step.close) link.close()
    else if (step.send) link.post(step.send)
    else {
      result = link.receive(
        { source: step.fromProxy ? proxy : {}, origin: step.origin, data: step.data },
        proxy,
      )
    }
    return plain({ result, posts: [...posts], ready: link.ready, broken: link.broken })
  })
  return { steps: plain(steps), out }
})

// ── scripted: the bridge ──────────────────────────────────────────────────────
// Every handler waits until a `release` step (so the in-flight cap is reachable); what it then
// answers comes from what it was asked.
const flush = () => new Promise((r) => setTimeout(r, 0))
const runBridge = async ({ options, steps }) => {
  const posts = []
  const calls = []
  const waiting = []
  const later = (fn) => new Promise((resolve, reject) => waiting.push(() => fn(resolve, reject)))
  const handlers = {
    callTool: (name, args) => {
      calls.push({ h: 'callTool', name, args })
      return later((ok, no) =>
        name === 'boom'
          ? no(new Error('the tool failed'))
          : name === 'rpc'
            ? no(new A.McpAppRpcError(-32099, 'custom'))
            : ok({ content: [{ type: 'text', text: `ran ${name}` }] }),
      )
    },
    openLink: (link) => {
      calls.push({ h: 'openLink', link })
      return later((ok) => ok(link.host !== 'deny.example.com'))
    },
    message: (text) => {
      calls.push({ h: 'message', text })
      return later((ok) => ok(text !== 'deny'))
    },
    resize: (height) => calls.push({ h: 'resize', height }),
  }
  if (options.displayMode) {
    handlers.displayMode = (mode) => {
      calls.push({ h: 'displayMode', mode })
      return Promise.resolve(mode === 'pip' ? 'bogus' : mode)
    }
  }
  if (options.download) {
    handlers.downloadFile = (file) => {
      calls.push({ h: 'downloadFile', file: plain(file) })
      return later((ok) => ok(file.name !== 'no.txt'))
    }
  }
  if (options.sample) {
    handlers.sample = (params) => {
      calls.push({ h: 'sample', params })
      return later((ok) => ok({ role: 'assistant', content: { type: 'text', text: 'hi' } }))
    }
  }
  const bridge = new A.McpAppBridge({
    post: (m) => posts.push(m),
    handlers,
    hostInfo: { name: 'host', version: '1' },
    hostCapabilities: A.mcpAppHostCapabilities(options.csp, {
      downloadFile: !!options.download,
      sampling: !!options.sample,
    }),
    hostContext: {
      theme: 'light',
      displayMode: 'inline',
      availableDisplayModes: options.hostModes ?? ['inline'],
    },
    toolInput: { city: 'Oslo' },
    ...(options.noResult ? {} : { toolResult: { content: [{ type: 'text', text: 'done' }] } }),
    ...(options.cancelledReason ? { cancelledReason: options.cancelledReason } : {}),
    ...(options.maxInFlight !== undefined ? { maxInFlight: options.maxInFlight } : {}),
  })
  const out = []
  for (const step of steps) {
    posts.length = 0
    calls.length = 0
    if (step.release) {
      const all = waiting.splice(0)
      for (const go of all) go()
    } else if (step.close) bridge.close()
    else if (step.teardown) bridge.teardown(step.teardown)
    else if (step.context) bridge.updateContext(step.context)
    else bridge.receive(step.in)
    for (let i = 0; i < 5; i++) await flush()
    out.push(
      plain({
        posts: [...posts],
        calls: [...calls],
        initialized: bridge.initialized,
        displayMode: bridge.displayMode,
        appDisplayModes: bridge.appDisplayModes ?? null,
      }),
    )
  }
  return { options: plain(options), steps: plain(steps), out }
}
const rq = (id, method, params) => ({
  in: { jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) },
})
const nt = (method, params) => ({
  in: { jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) },
})
const init = (modes) =>
  rq(1, 'ui/initialize', {
    appCapabilities: modes ? { availableDisplayModes: modes } : {},
    appInfo: { name: 'app', version: '1' },
  })
const bridgeScripts = [
  {
    options: {},
    steps: [
      { in: null },
      { in: { jsonrpc: '1.0', id: 1, method: 'ping' } },
      { in: { jsonrpc: '2.0', id: 1, result: {} } },
      { in: { jsonrpc: '2.0', id: 7, method: '' } },
      { in: { jsonrpc: '2.0', id: 7, method: 5 } },
      { in: { jsonrpc: '2.0', id: 7, method: null } },
      { in: { jsonrpc: '2.0', id: 7, method: 'x'.repeat(101) } },
      { in: { jsonrpc: '2.0', method: 'x'.repeat(101) } },
      rq('', 'ping'),
      rq('x'.repeat(101), 'ping'),
      rq(null, 'ping'),
      rq({ a: 1 }, 'ping'),
      rq(1.5, 'ping'),
      rq(2, 'ping'),
      rq(3, 'tools/call', { name: 'get' }),
      rq(4, 'resources/read', { uri: 'x' }),
      rq(5, 'ui/download-file', { contents: [] }),
      rq(6, 'sampling/createMessage', {}),
      rq(7, 'ui/initialize', 'nope'),
      rq(8, 'ui/initialize', null),
      rq(9, 'x'.repeat(80)),
      nt('ui/notifications/initialized'),
      init(['fullscreen', 'bogus']),
      nt('ui/notifications/size-changed', { height: 432.5 }),
      nt('ui/notifications/size-changed', { height: -1 }),
      nt('ui/notifications/size-changed', { height: '400' }),
      nt('ui/notifications/size-changed'),
      nt('ui/notifications/message', { level: 'info' }),
      nt('ui/notifications/initialized'),
      nt('ui/notifications/initialized'),
      { context: { theme: 'dark' } },
      { teardown: 'gone' },
      { teardown: 'again' },
      { close: true },
      rq(10, 'ping'),
      { teardown: 'closed' },
    ],
  },
  {
    options: { noResult: true, cancelledReason: 'stopped' },
    steps: [{ context: { theme: 'dark' } }, init(), nt('ui/notifications/initialized')],
  },
  { options: { noResult: true }, steps: [init(), nt('ui/notifications/initialized')] },
  {
    options: {},
    steps: [
      { teardown: 'before it started' },
      init(),
      { teardown: 'not yet initialized' },
      rq(2, 'tools/call', { name: 'a' }),
      nt('ui/notifications/initialized'),
      rq(3, 'ui/open-link', { url: 'https://example.com/' }),
      { close: true },
      { release: true },
      { context: { theme: 'dark' } },
    ],
  },
  {
    options: { maxInFlight: 2 },
    steps: [
      init(),
      rq(2, 'tools/call', { name: 'a' }),
      rq(3, 'tools/call', { name: 'b', arguments: { x: 1 } }),
      rq(4, 'tools/call', { name: 'c' }),
      { release: true },
      rq(5, 'tools/call', { name: '' }),
      rq(6, 'tools/call', { name: 'x'.repeat(129) }),
      rq(7, 'tools/call', { name: 5 }),
      rq(8, 'tools/call', { name: 'a', arguments: [1] }),
      rq(9, 'tools/call', { name: 'a', arguments: null }),
      rq(10, 'tools/call', { name: 'a', arguments: { big: 'x'.repeat(64000) } }),
      rq(11, 'tools/call', { name: 'a', arguments: { big: 'x'.repeat(63980) } }),
      rq(12, 'tools/call', { name: 'boom' }),
      rq(13, 'tools/call', { name: 'rpc' }),
      { release: true },
    ],
  },
  {
    options: {},
    steps: [
      init(),
      rq(2, 'ui/open-link', { url: 'https://example.com/a?b=c' }),
      rq(3, 'ui/open-link', { url: 'https://deny.example.com/' }),
      rq(4, 'ui/open-link', { url: 'javascript:alert(1)' }),
      rq(5, 'ui/open-link', { url: 'https://u:p@example.com/' }),
      rq(6, 'ui/open-link', {}),
      { release: true },
      rq(7, 'ui/message', { role: 'user', content: { type: 'text', text: ' hi ' } }),
      rq(8, 'ui/message', { role: 'user', content: [{ type: 'text', text: 'deny' }] }),
      rq(9, 'ui/message', { role: 'assistant', content: { type: 'text', text: 'x' } }),
      rq(10, 'ui/message', { role: 'user', content: { type: 'image', data: '' } }),
      rq(11, 'ui/message', { role: 'user' }),
      { release: true },
      rq(12, 'ui/request-display-mode', { mode: 'fullscreen' }),
      rq(13, 'ui/request-display-mode', { mode: 'huge' }),
    ],
  },
  {
    options: { displayMode: true, hostModes: ['inline', 'fullscreen', 'pip'] },
    steps: [
      rq(1, 'ui/request-display-mode', { mode: 'fullscreen' }),
      init(['fullscreen', 'pip']),
      rq(2, 'ui/request-display-mode', { mode: 'fullscreen' }),
      { context: { displayMode: 'fullscreen' } },
      rq(3, 'ui/request-display-mode', { mode: 'pip' }),
      rq(4, 'ui/request-display-mode', { mode: 'inline' }),
      rq(5, 'ui/request-display-mode', {}),
    ],
  },
  {
    options: { displayMode: true, hostModes: ['inline', 'fullscreen'] },
    steps: [init(), rq(2, 'ui/request-display-mode', { mode: 'fullscreen' })],
  },
  {
    options: { displayMode: true, hostModes: ['inline'] },
    steps: [init(['fullscreen']), rq(2, 'ui/request-display-mode', { mode: 'fullscreen' })],
  },
  {
    options: { download: true, sample: true, csp: csps[4] },
    steps: [
      init(),
      rq(2, 'ui/download-file', {
        contents: [{ type: 'resource', resource: { uri: 'a.txt', text: 'hello' } }],
      }),
      rq(3, 'ui/download-file', {
        contents: [{ type: 'resource', resource: { uri: 'no.txt', text: 'x' } }],
      }),
      rq(4, 'ui/download-file', {
        contents: [{ type: 'resource', resource: { uri: 'evil.exe', text: 'x' } }],
      }),
      rq(5, 'ui/download-file', {
        contents: [{ type: 'resource_link', uri: 'ui://s/data.csv', mimeType: 'text/csv' }],
      }),
      { release: true },
      rq(6, 'sampling/createMessage', { messages: [], maxTokens: 10 }),
      { release: true },
    ],
  },
]
const bridgeRuns = []
for (const s of bridgeScripts) bridgeRuns.push(await runBridge(s))

// ── scripted: prompt arming ───────────────────────────────────────────────────
const armingScripts = [
  {
    delay: undefined,
    ops: [
      ['sample', 'a', 0],
      ['click', 1, 10],
      ['sample', 'a', 499],
      ['pointerDown', 450],
      ['sample', 'a', 500],
      ['click', 1, 501],
      ['pointerDown', 600],
      ['click', 1, 601],
      ['click', 1, 602],
      ['click', 0, 603],
      ['keyDown', 'Enter', false, 650],
      ['click', 0, 651],
      ['keyDown', 'Enter', true, 700],
      ['click', 0, 701],
      ['keyDown', 'a', false, 702],
      ['keyDown', 'Tab', true, 703],
      ['sample', 'b', 800],
      ['pointerDown', 801],
      ['click', 1, 802],
      ['sample', undefined, 900],
      ['sample', undefined, 2000],
      ['sample', 'b', 2100],
      ['sample', 'b', 2600],
      ['keyDown', ' ', false, 2700],
      ['click', 0, 2701],
      ['keyDown', 'Spacebar', false, 2800],
      ['click', 0, 2801],
    ],
  },
  {
    delay: 0,
    ops: [
      ['sample', 'x', 0],
      ['sample', 'x', 0],
      ['keyDown', 'Enter', false, 0],
      ['click', 0, 0],
    ],
  },
  {
    delay: 100,
    ops: [
      ['sample', 'k', 0],
      ['sample', 'k', 100],
      ['keyDown', 'Enter', false, 150],
      ['sample', 'moved', 160],
      ['sample', 'moved', 300],
      ['click', 0, 301],
    ],
  },
  {
    delay: -5,
    ops: [
      ['sample', 'x', 0],
      ['sample', 'x', 499],
      ['sample', 'x', 500],
    ],
  },
  {
    delay: 100,
    ops: [
      ['sample', 'p', 0],
      ['keyDown', 'Enter', false, 50],
      ['sample', 'p', 100],
      ['click', 0, 101],
    ],
  },
]
const armingRuns = armingScripts.map(({ delay, ops }) => {
  const arming = delay === undefined ? createPromptArming() : createPromptArming(delay)
  const out = ops.map(([op, a, b, c]) => {
    let r = null
    if (op === 'sample') r = arming.sample(a, b)
    else if (op === 'pointerDown') arming.pointerDown(a)
    else if (op === 'keyDown') r = arming.keyDown({ key: a, repeat: b }, c)
    else r = arming.click(a, b)
    return { r, armed: arming.armed }
  })
  return { delay: delay ?? null, ops: plain(ops), out }
})

// ── write or check ────────────────────────────────────────────────────────────
const text =
  JSON.stringify({
    constants,
    cases,
    strict: { links: strictLinks, targets: strictTargets.map(([u]) => u) },
    links: linkRuns,
    bridges: bridgeRuns,
    arming: armingRuns,
  }) + '\n'
const rel = 'test/generated/mcp_app_cases.json'
const path = join(pkg, rel)
if (CHECK) {
  if (!existsSync(path) || readFileSync(path, 'utf8') !== text) {
    console.error(`stale: ${rel} (run node tool/gen_mcp_app_fixtures.mjs)`)
    process.exit(1)
  }
} else {
  writeFileSync(path, text)
  console.log(`wrote ${rel}`)
}
