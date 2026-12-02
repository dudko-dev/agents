// The executor's secrets store (`PIPELINE_SECRET_<NAME>`) and a node's secret MCP headers
// (`settings.mcpHeaders`): names only through the API, every rule refused by name - never a value.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  isAllowedHeaderName,
  isSafeTransport,
  strayingSecrets,
  nodeMcpHeaders,
  runDefinitionOf,
  secretStoreOf,
  withMcpHeaders,
} from '../src/secrets.ts'
import { testApi } from './helpers/api.ts'

const VALUE = 'not-a-real-key-value-for-tests'
const store = secretStoreOf({
  PIPELINE_SECRET_DOCS_KEY: VALUE,
  PIPELINE_SECRET_EMPTY: '',
  PIPELINE_SECRET_bad: 'x',
  PIPELINE_SECRET_BROKEN: 'a\r\nX-Injected: 1',
  OTHER: 'y',
  PIPELINE_SECRET_NUM: 42,
  PIPELINE_SECRET_CTRL: 'abc\u0007def',
  PIPELINE_SECRET_OTHER_KEY: 'other-value-not-real',
  PIPELINE_SECRETS_SCOPE: JSON.stringify({
    DOCS_KEY: ['docs'],
    BROKEN: ['docs'],
    CTRL: ['docs'],
    OTHER_KEY: ['other'],
  }),
})
const SERVERS = { docs: 'https://docs.example/mcp', other: 'https://other.example/mcp' }

const node = (o: Record<string, unknown> = {}) => ({
  id: 'publish',
  mcpServers: ['docs'],
  secrets: ['DOCS_KEY'],
  settings: { mcpHeaders: { docs: { Authorization: { $secret: 'DOCS_KEY' } } } },
  ...o,
})

test('store: PIPELINE_SECRET_<NAME> strings with a valid name and a value; the rest is not a secret', () => {
  assert.deepEqual(store.names, ['BROKEN', 'CTRL', 'DOCS_KEY', 'OTHER_KEY'])
  assert.deepEqual(store.servers('DOCS_KEY'), ['docs'])
  assert.deepEqual(secretStoreOf({ PIPELINE_SECRETS_SCOPE: 'not json' }).servers('DOCS_KEY'), [])
  assert.equal(store.get('DOCS_KEY'), VALUE)
  assert.equal(store.get('EMPTY'), undefined)
  assert.equal(store.get('OTHER'), undefined)
})

test('headers: a secret of the node, for a server it mounts, becomes the header', () => {
  const r = nodeMcpHeaders(node(), store, SERVERS)
  assert.deepEqual(r, { headers: { docs: { Authorization: VALUE } }, problems: [] })
  // A server named by a tool counts as mounted.
  const viaTool = nodeMcpHeaders(node({ mcpServers: [], tools: ['docs__search'] }), store, SERVERS)
  assert.deepEqual(viaTool.problems, [])
  assert.deepEqual(nodeMcpHeaders(node({ settings: {} }), store, SERVERS).headers, {})
})

test('guard headers: each rule refused by name, never the value', () => {
  const cases: [Record<string, unknown>, RegExp][] = [
    [{ secrets: [] }, /not in the node's secrets/],
    [{ mcpServers: [] }, /does not mount "docs"/],
    [
      { settings: { mcpHeaders: { missing: { Authorization: { $secret: 'DOCS_KEY' } } } } },
      /not an MCP server of this executor/,
    ],
    [{ settings: { mcpHeaders: { docs: { Authorization: 'Bearer x' } } } }, /only \{ "\$secret"/],
    [
      { settings: { mcpHeaders: { docs: { Authorization: { $secret: 'DOCS_KEY', x: 1 } } } } },
      /only \{ "\$secret"/,
    ],
    [{ settings: { mcpHeaders: { docs: { Host: { $secret: 'DOCS_KEY' } } } } }, /not a header/],
    [
      { settings: { mcpHeaders: { docs: { 'Mcp-Session-Id': { $secret: 'DOCS_KEY' } } } } },
      /not a header/,
    ],
    [
      { secrets: ['MISSING'], settings: { mcpHeaders: { docs: { X: { $secret: 'MISSING' } } } } },
      /not in this executor's store/,
    ],
    [
      { secrets: ['BROKEN'], settings: { mcpHeaders: { docs: { X: { $secret: 'BROKEN' } } } } },
      /not a header value/,
    ],
    [{ settings: { mcpHeaders: [] } }, /must be an object of servers/],
    [
      { secrets: ['CTRL'], settings: { mcpHeaders: { docs: { X: { $secret: 'CTRL' } } } } },
      /not a header value/,
    ],
    // A secret bound to another server never goes to this one.
    [
      {
        secrets: ['OTHER_KEY'],
        settings: { mcpHeaders: { docs: { X: { $secret: 'OTHER_KEY' } } } },
      },
      /may not go to "docs"/,
    ],
    [
      {
        settings: {
          mcpHeaders: {
            docs: { 'X-Key': { $secret: 'DOCS_KEY' }, 'x-key': { $secret: 'DOCS_KEY' } },
          },
        },
      },
      /the same header twice/,
    ],
  ]
  for (const [o, re] of cases) {
    const r = nodeMcpHeaders(node(o), store, SERVERS)
    if (!/twice/.test(re.source)) assert.deepEqual(r.headers, {}, JSON.stringify(o))
    assert.match(r.problems.join(), re, JSON.stringify(o))
    assert.ok(!r.problems.join().includes(VALUE), 'never the value')
  }
  for (const name of ['Content-Type', 'cookie', 'X Bad', '', 'a'.repeat(65), 'Transfer-Encoding'])
    assert.equal(isAllowedHeaderName(name), false, name)
  assert.equal(isAllowedHeaderName('X-Api-Key'), true)
})

test('guard transport: a secret goes over https, or http to this machine only', () => {
  const plain = nodeMcpHeaders(node(), store, { docs: 'http://docs.example/mcp' })
  assert.deepEqual(plain.headers, {})
  assert.match(plain.problems.join(), /not https/)
  for (const url of ['https://a.example/x', 'http://127.0.0.1:8787/mcp', 'http://localhost/mcp'])
    assert.equal(isSafeTransport(url), true, url)
  for (const url of ['http://a.example/x', 'ftp://a.example', 'nonsense'])
    assert.equal(isSafeTransport(url), false, url)
})

test('guard: a $secret anywhere else in the settings is named (this executor uses none there)', () => {
  assert.deepEqual(
    strayingSecrets({
      agent: { maxSteps: 2 },
      auth: { $secret: 'DOCS_KEY' },
      list: [{ deep: { $secret: 'X' } }],
      mcpHeaders: { docs: { A: { $secret: 'DOCS_KEY' } } },
    }),
    ['settings/auth', 'settings/list/0/deep'],
  )
  assert.deepEqual(strayingSecrets(undefined), [])
})

test("merge: the secret headers go with the server's own; another server or one without a url is untouched", () => {
  const config = {
    mcpServers: {
      docs: { url: 'https://docs.example/mcp', headers: { 'X-Team': 'a' } },
      other: { url: 'https://other.example/mcp' },
    },
  }
  const out = withMcpHeaders(config, { docs: { Authorization: VALUE } })
  assert.deepEqual(out.mcpServers.docs, {
    url: 'https://docs.example/mcp',
    headers: { 'X-Team': 'a', Authorization: VALUE },
  })
  // The node's header replaces the server's own of that name, whatever its case.
  const own = {
    mcpServers: { docs: { url: 'https://docs.example/mcp', headers: { authorization: 'op' } } },
  }
  assert.deepEqual(
    withMcpHeaders(own, { docs: { Authorization: VALUE } }).mcpServers.docs.headers,
    {
      Authorization: VALUE,
    },
  )
  assert.equal(out.mcpServers.other, config.mcpServers.other)
  assert.equal(withMcpHeaders(config, {}), config)
})

test("the run's definition keeps each node's secrets (the converter leaves them out)", () => {
  const def = runDefinitionOf({
    format: 'agent-pipeline',
    schemaVersion: 1,
    name: 'p',
    entry: 'a',
    nodes: [{ id: 'a', secrets: ['DOCS_KEY'] }, { id: 'b' }],
    edges: [{ id: 'ab', from: 'a', to: 'b' }],
  } as never)
  assert.deepEqual((def.nodes[0] as { secrets?: string[] }).secrets, ['DOCS_KEY'])
  assert.equal('secrets' in def.nodes[1]!, false)
})

const doc = (settings: Record<string, unknown>, secrets = ['DOCS_KEY']) => ({
  format: 'agent-pipeline',
  schemaVersion: 1,
  name: 'publishing',
  entry: 'publish',
  nodes: [{ id: 'publish', mcpServers: ['docs'], secrets, settings }],
  edges: [],
})

test('API: the store by name in capabilities; a run with a bad header refused before it starts', async () => {
  const api = testApi({ secrets: { DOCS_KEY: VALUE } })
  const caps = await api.json('/v1/capabilities')
  assert.equal(caps.body.secretsStore, true)
  assert.deepEqual(caps.body.secrets, ['DOCS_KEY'])
  assert.ok(!JSON.stringify(caps.body).includes(VALUE))

  const good = doc({ mcpHeaders: { docs: { Authorization: { $secret: 'DOCS_KEY' } } } })
  assert.equal((await api.json('/v1/pipelines', { method: 'POST', body: good })).status, 201)
  const ok = await api.json('/v1/pipelines/publishing/versions/1/runs', {
    method: 'POST',
    body: { input: 'go' },
  })
  assert.equal(ok.status, 201)
  assert.ok(!JSON.stringify(ok.body).includes(VALUE), 'the value is not in the run')

  const bad = doc({ mcpHeaders: { docs: { Host: { $secret: 'DOCS_KEY' } } } })
  assert.equal((await api.json('/v1/pipelines', { method: 'POST', body: bad })).status, 201)
  const refused = await api.json('/v1/pipelines/publishing/versions/2/runs', {
    method: 'POST',
    body: { input: 'go' },
  })
  assert.equal(refused.status, 422)
  assert.match(refused.body.error.message, /not a header a node may set/)

  const stray = doc({ auth: { $secret: 'DOCS_KEY' } })
  await api.json('/v1/pipelines', { method: 'POST', body: stray })
  const strayRun = await api.json('/v1/pipelines/publishing/versions/3/runs', {
    method: 'POST',
    body: { input: 'go' },
  })
  assert.equal(strayRun.status, 422)
  assert.match(strayRun.body.error.message, /only in settings.mcpHeaders/)
  assert.ok(!api.logs.join('\n').includes(VALUE), 'never logged')

  // A secret the store does not have: the reference is unresolved, as before.
  const missing = testApi()
  await missing.json('/v1/pipelines', { method: 'POST', body: good })
  const r = await missing.json('/v1/pipelines/publishing/versions/1/runs', {
    method: 'POST',
    body: { input: 'go' },
  })
  assert.equal(r.status, 422)
  assert.equal(r.body.error.code, 'unresolved_reference')
})
