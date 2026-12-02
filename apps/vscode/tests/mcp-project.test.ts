// The project's MCP servers (`.mcp.json`, `.vscode/mcp.json`): read as configuration, every one
// OFF, variables filled only when it starts, the URL checked again. Each guard with a mutation check.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import path from 'node:path'
import test from 'node:test'
import {
  expandMcpValue,
  fingerprintOf,
  parseJsonc,
  readMcpServers,
  readProjectMcpServers,
  resolveMcpServer,
  type McpProjectFile,
} from '../src/mcp-config.ts'

const folder = path.resolve('/work/app')
const claude = (servers: unknown): McpProjectFile => ({
  file: path.join(folder, '.mcp.json'),
  folder,
  kind: 'claude',
  text: JSON.stringify({ mcpServers: servers }),
})
const vscodeFile = (text: string): McpProjectFile => ({
  file: path.join(folder, '.vscode', 'mcp.json'),
  folder,
  kind: 'vscode',
  text,
})

test("guard: a project's servers are all OFF, whatever the file says", () => {
  const r = readProjectMcpServers([
    claude({
      files: { command: 'npx', args: ['-y', 'srv'], enabled: true },
      docs: { type: 'http', url: 'https://docs.example/mcp', enabled: true },
    }),
  ])
  assert.deepEqual(r.skipped, [])
  assert.deepEqual(
    r.servers.map((s) => [s.name, s.enabled, s.project?.file]),
    [
      ['files', false, path.join(folder, '.mcp.json')],
      ['docs', false, path.join(folder, '.mcp.json')],
    ],
  )
})

test('the three transports, headers with a Bearer token, OAuth when it has no Authorization', () => {
  const r = readProjectMcpServers([
    claude({
      local: { type: 'stdio', command: 'node', args: ['server.js'], env: { K: '${env:K}' } },
      stream: { type: 'http', url: 'https://a.example/mcp' },
      old: { type: 'sse', url: 'https://b.example/sse', headers: { Authorization: 'Bearer x' } },
    }),
  ])
  assert.deepEqual(r.skipped, [])
  const [local, stream, old] = r.servers
  assert.equal(local!.kind, 'stdio')
  assert.equal(stream!.kind === 'http' && stream!.transport, undefined)
  assert.equal(stream!.kind === 'http' && stream!.oauth, true)
  assert.equal(old!.kind === 'http' && old!.transport, 'sse')
  assert.equal(old!.kind === 'http' && old!.oauth, false)
  assert.deepEqual(old!.kind === 'http' && old!.headers, { Authorization: 'Bearer x' })
})

test("VS Code's .vscode/mcp.json: JSONC, servers and promptString inputs", () => {
  const r = readProjectMcpServers([
    vscodeFile(`{
      // a comment
      "inputs": [
        { "type": "promptString", "id": "gh-token", "description": "GitHub token", "password": true },
      ],
      "servers": {
        "github": {
          "type": "http",
          "url": "https://api.githubcopilot.com/mcp/",
          "headers": { "Authorization": "Bearer \${input:gh-token}" }, /* trailing */
        },
      },
    }`),
  ])
  assert.deepEqual(r.skipped, [])
  assert.deepEqual(r.servers[0]!.inputs, [
    { id: 'gh-token', description: 'GitHub token', password: true },
  ])
  assert.equal(parseJsonc('{ "a": "// not a comment", }') !== undefined, true)
  assert.deepEqual(parseJsonc('{ "a": "// not a comment", }'), { a: '// not a comment' })
})

test('guard: names taken by the setting or an earlier file, odd shapes, undeclared inputs - skipped and said', () => {
  const r = readProjectMcpServers(
    [
      claude({
        mine: { command: 'x' },
        dup: { command: 'x' },
        'bad.name': { command: 'x' },
        plainHttp: { url: 'http://a.example/mcp' },
        noInput: { url: 'https://a.example/mcp', headers: { A: '${input:nope}' } },
        envFile: { command: 'x', envFile: '.env' },
        badType: { type: 'websocket', url: 'wss://a.example' },
      }),
      vscodeFile('{ "servers": { "dup": { "command": "y" } } }'),
      vscodeFile('not json'),
    ],
    new Set(['mine']),
  )
  assert.deepEqual(
    r.servers.map((s) => s.name),
    ['dup'],
  )
  for (const want of [
    /mine: your settings have a server of that name/,
    /bad\.name: a name is/,
    /plainHttp: the URL must be https/,
    /noInput: \$\{input:nope\} is not one of its file's "inputs"/,
    /envFile: "envFile" is not read/,
    /badType: "type" must be/,
    /dup: \.mcp\.json already has a server of that name/,
    /not read - it needs an object "servers"/,
  ]) {
    assert.ok(
      r.skipped.some((s) => want.test(s)),
      `${want} in ${JSON.stringify(r.skipped)}`,
    )
  }
})

test('guard: a variable never decides the scheme or the host of a URL', () => {
  const r = readProjectMcpServers([
    claude({
      path: { url: 'https://a.example/${env:TENANT}/mcp' },
      host: { url: 'https://${env:HOST}/mcp' },
      whole: { url: '${env:MCP_URL}' },
    }),
  ])
  assert.deepEqual(
    r.servers.map((s) => s.name),
    ['path'],
  )
  // ...and once filled in it is checked again.
  const s = r.servers[0]!
  const filled = resolveMcpServer(s, { env: { TENANT: 't1' } })
  assert.ok('server' in filled && filled.server.kind === 'http')
  // Filled in past what a URL may be: refused, never sent.
  assert.deepEqual(resolveMcpServer(s, { env: { TENANT: 'x'.repeat(3000) } }), {
    problem: 'its URL, filled in, is not https:// (or http://localhost)',
  })
  assert.equal(
    'server' in filled && filled.server.kind === 'http' && filled.server.url,
    'https://a.example/t1/mcp',
  )
})

test('variables: env, defaults, workspaceFolder, userHome, inputs; missing ones named, nothing sent', () => {
  const vars = { env: { A: 'a' }, userHome: '/home/me', inputs: { tok: 's3cret' } }
  assert.deepEqual(expandMcpValue('${env:A}-${A}-${B:-dflt}', vars), {
    value: 'a-a-dflt',
    missing: [],
  })
  assert.deepEqual(expandMcpValue('${workspaceFolder}/x ${userHome}', vars, '/w'), {
    value: '/w/x /home/me',
    missing: [],
  })
  assert.deepEqual(expandMcpValue('Bearer ${input:tok}', vars).value, 'Bearer s3cret')
  assert.deepEqual(expandMcpValue('${env:NOPE} ${weird thing}', vars).missing, [
    '${env:NOPE}',
    '${weird thing}',
  ])
  assert.deepEqual(expandMcpValue('${env:NL}', { env: { NL: 'a\nb' } }).missing, [
    'a value with a line break',
  ])
  const [srv] = readProjectMcpServers([
    claude({ s: { command: 'tool', args: ['${env:NOPE}'], cwd: 'sub' } }),
  ]).servers
  const r = resolveMcpServer(srv!, { env: {} })
  assert.deepEqual(r, { problem: 'needs ${env:NOPE}' })
  const ok = resolveMcpServer(srv!, { env: { NOPE: 'v' } })
  assert.ok('server' in ok && ok.server.kind === 'stdio')
  assert.equal(
    'server' in ok && ok.server.kind === 'stdio' && ok.server.cwd,
    path.join(folder, 'sub'),
  )
  assert.deepEqual('server' in ok && ok.server.kind === 'stdio' && ok.server.args, ['v'])
})

test("guard: a project's stdio server starts in its folder by default", () => {
  const [srv] = readProjectMcpServers([claude({ s: { command: 'tool' } })]).servers
  const r = resolveMcpServer(srv!, { env: {} })
  assert.equal('server' in r && r.server.kind === 'stdio' && r.server.cwd, folder)
})

test('guard: a changed definition is a new server; the same file elsewhere is another; settings keep their answers', () => {
  const one = readProjectMcpServers([claude({ s: { command: 'a' } })]).servers[0]!
  const two = readProjectMcpServers([claude({ s: { command: 'b' } })]).servers[0]!
  const moved = readProjectMcpServers([
    { ...claude({ s: { command: 'a' } }), file: '/other/.mcp.json', folder: '/other' },
  ]).servers[0]!
  assert.notEqual(fingerprintOf(one), fingerprintOf(two))
  assert.notEqual(fingerprintOf(one), fingerprintOf(moved))
  const h1 = readProjectMcpServers([
    claude({ h: { url: 'https://a.example/mcp', headers: { X: '1' } } }),
  ]).servers[0]!
  const h2 = readProjectMcpServers([
    claude({ h: { url: 'https://a.example/mcp', headers: { X: '2' } } }),
  ]).servers[0]!
  const sse = readProjectMcpServers([claude({ h: { type: 'sse', url: 'https://a.example/mcp' } })])
    .servers[0]!
  assert.notEqual(fingerprintOf(h1), fingerprintOf(h2))
  assert.notEqual(fingerprintOf(h1), fingerprintOf(sse))
  // A server of the setting without the new fields hashes as it did before them (its answer kept).
  const user = readMcpServers({ d: { url: 'https://d.example/mcp', oauth: true } }).servers[0]!
  assert.equal(
    fingerprintOf(user),
    createHash('sha256').update('d\0http\0https://d.example/mcp\0oauth').digest('hex'),
  )
})
