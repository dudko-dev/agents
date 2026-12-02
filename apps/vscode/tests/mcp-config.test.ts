// The person's MCP servers (`src/mcp-config.ts`, `agentConfig`): what of the setting is taken, what
// a changed definition means for the consent, and where their tools are mounted and how they are
// asked. Each guard with a mutation check.
import assert from 'node:assert/strict'
import test from 'node:test'
import { agentConfig } from '../src/agent-runner.ts'
import {
  checkMcpUrl,
  describeServer,
  fingerprintOf,
  readMcpServers,
  type McpServer,
} from '../src/mcp-config.ts'
import { fsHost } from './helpers/fs-host.ts'
import { scriptedModel } from './helpers/scripted-model.ts'

test('a stdio and an HTTP server are read; enabled unless said otherwise', () => {
  const r = readMcpServers({
    files: { command: 'npx', args: ['-y', 'server-files', '/tmp'], env: { TOKEN: 'x' } },
    docs: { url: 'https://docs.example.com/mcp', oauth: true, enabled: false },
  })
  assert.deepEqual(r.skipped, [])
  assert.deepEqual(r.servers, [
    {
      name: 'files',
      kind: 'stdio',
      enabled: true,
      command: 'npx',
      args: ['-y', 'server-files', '/tmp'],
      env: { TOKEN: 'x' },
    },
    {
      name: 'docs',
      kind: 'http',
      enabled: false,
      url: 'https://docs.example.com/mcp',
      oauth: true,
    },
  ])
})

test('guard: an HTTP server is https (or http on this machine), without credentials or headers', () => {
  assert.equal(checkMcpUrl('https://a.example/mcp'), 'https://a.example/mcp')
  assert.equal(checkMcpUrl('http://localhost:3000/mcp'), 'http://localhost:3000/mcp')
  for (const bad of [
    'http://a.example/mcp',
    'http://localhost.evil.example/mcp',
    'https://user:pw@a.example/mcp',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'not a url',
  ]) {
    assert.equal(checkMcpUrl(bad), undefined, bad)
  }
  const r = readMcpServers({
    a: { url: 'http://a.example/mcp' },
    b: { url: 'https://b.example/mcp', headers: { authorization: 'Bearer secret' } },
  })
  assert.equal(r.servers.length, 0)
  // A literal secret in settings.json is refused; a reference to the environment is taken.
  assert.match(r.skipped[1]!, /must take its secret from the environment/)
  const ok = readMcpServers({
    b: { url: 'https://b.example/mcp', headers: { Authorization: 'Bearer ${env:B_TOKEN}' } },
  })
  assert.deepEqual(ok.skipped, [])
  assert.deepEqual(ok.servers[0], {
    name: 'b',
    kind: 'http',
    enabled: true,
    url: 'https://b.example/mcp',
    oauth: false,
    headers: { Authorization: 'Bearer ${env:B_TOKEN}' },
  })
})

test('guard: names, arguments, environment and folder are checked; anything odd skipped and said', () => {
  const r = readMcpServers({
    'bad name!': { command: 'x' },
    noCommand: {},
    badArgs: { command: 'x', args: ['ok', 'two\nlines'] },
    badEnv: { command: 'x', env: { 'NOT-A-NAME': 'v' } },
    relCwd: { command: 'x', cwd: 'relative/dir' },
    nl: { command: 'x\ny' },
  })
  assert.equal(r.servers.length, 0)
  assert.equal(r.skipped.length, 6)
  assert.deepEqual(readMcpServers('not an object').servers, [])
  // Bounded: at most 20 servers.
  const many = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`s${i}`, { command: 'x' }]))
  assert.equal(readMcpServers(many).servers.length, 20)
})

test('guard: any change to what runs or where data goes is a new server (asked again)', () => {
  const base: McpServer = {
    name: 'files',
    kind: 'stdio',
    enabled: true,
    command: 'npx',
    args: ['-y', 'server-files'],
    env: { TOKEN: 'a' },
  }
  const fp = fingerprintOf(base)
  assert.equal(fingerprintOf({ ...base, enabled: false }), fp, 'the switch is not the definition')
  for (const changed of [
    { ...base, command: 'bash' },
    { ...base, args: ['-y', 'other'] },
    { ...base, env: { TOKEN: 'b' } },
    { ...base, env: { TOKEN: 'a', MORE: '1' } },
    { ...base, cwd: '/tmp' },
    { ...base, name: 'files2' },
  ] as McpServer[]) {
    assert.notEqual(fingerprintOf(changed), fp, JSON.stringify(changed))
  }
  const http: McpServer = {
    name: 'd',
    kind: 'http',
    enabled: true,
    url: 'https://a/mcp',
    oauth: false,
  }
  assert.notEqual(fingerprintOf({ ...http, url: 'https://b/mcp' }), fingerprintOf(http))
  // The hash keeps an env value out of what is stored.
  assert.doesNotMatch(fp, /a$/)
  assert.equal(describeServer(base), 'npx -y server-files  (env: TOKEN=••••)')
})

const config = (over: Record<string, unknown>) => {
  const { model } = scriptedModel(() => ({ text: 'x' }))
  return agentConfig({ executor: model, planner: model, synthesizer: model }, 4, {
    host: fsHost([]),
    mcpServers: { files: { command: 'npx', args: ['server'] } },
    ...over,
  })
}

test('guard: MCP servers only trusted, "ask-writes" and "Write code"; every call of theirs asked', () => {
  const on = config({ trusted: true, mode: 'ask-writes', workMode: 'write' })
  assert.deepEqual(Object.keys(on.mcpServers), ['files'])
  // A server's readOnlyHint is its own claim: a rule asks every call of its tools.
  assert.equal(on.toolApproval?.rules?.['files__*'], 'ask')
  for (const over of [
    { trusted: false, mode: 'ask-writes', workMode: 'write' },
    { trusted: true, mode: 'read-only', workMode: 'write' },
    { trusted: true, mode: 'ask-writes', workMode: 'review' },
    { trusted: true, mode: 'ask-writes', workMode: 'study' },
    { trusted: true, mode: 'ask-writes', workMode: 'fix-test' },
  ]) {
    assert.deepEqual(config(over).mcpServers, {}, JSON.stringify(over))
  }
})

test('the context window reaches the core as its compaction window; none: the core default', () => {
  assert.equal(config({ trusted: true, mode: 'ask-writes' }).compaction, undefined)
  assert.deepEqual(config({ trusted: true, mode: 'ask-writes', contextWindow: 32768 }).compaction, {
    contextWindowTokens: 32768,
  })
})
