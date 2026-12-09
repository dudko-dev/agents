// A dropped HTTP+SSE stream opened again (src/mcp-sse-reconnect.ts, a copy of the browser
// package's src/mcp/sse-reconnect.ts): the rules on fakes (the attempt is a function the test
// answers, the timers a list the test fires), then the connector's wiring against the test
// server's real `/sse` endpoint and its `sseFaults` (the browser package's
// tests/mcp-sse-reconnect.test.ts drives its own connector the same way).
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { startLocalMcpServer } from '@dudko.dev/test-servers'
import { connectMcpServers } from '../src/mcp.ts'
import {
  createMcpSseReconnector,
  MCP_SSE_RECONNECTION_DEFAULTS,
  mcpSseReconnectDelay,
  mcpSseReconnectionOf,
  McpSseUnavailableError,
  type McpSseReconnectionOptions,
} from '../src/mcp-sse-reconnect.ts'

const here = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url))

test('mcp-sse-reconnect: the browser package carries the same file, byte for byte', () => {
  const sibling = here('../../agent-web/src/mcp/sse-reconnect.ts')
  // Only in the monorepo: the published package has no sibling to compare with.
  if (!existsSync(sibling)) return
  assert.equal(
    readFileSync(here('../src/mcp-sse-reconnect.ts'), 'utf8'),
    readFileSync(sibling, 'utf8'),
    'mcp-sse-reconnect.ts and agent-web/src/mcp/sse-reconnect.ts must stay identical',
  )
})

test('mcp-sse-reconnect: pure, no imports', () => {
  const source = readFileSync(here('../src/mcp-sse-reconnect.ts'), 'utf8')
  assert.doesNotMatch(source, /^\s*import\s/m)
  assert.doesNotMatch(source, /\brequire\(|\bimport\(/)
})

test('mcp-sse-reconnect: the backoff and the options', () => {
  const o = MCP_SSE_RECONNECTION_DEFAULTS
  assert.deepEqual(o, {
    initialReconnectionDelay: 1000,
    maxReconnectionDelay: 30_000,
    reconnectionDelayGrowFactor: 1.5,
    maxRetries: 5,
  })
  assert.deepEqual(
    [0, 1, 2, 3, 4, 20].map((n) => mcpSseReconnectDelay(o, n)),
    [1000, 1500, 2250, 3375, 5063, 30_000],
  )
  assert.deepEqual(mcpSseReconnectionOf(), o)
  assert.deepEqual(
    mcpSseReconnectionOf({
      initialReconnectionDelay: 10,
      maxRetries: 0,
      reconnectionDelayGrowFactor: 2,
      maxReconnectionDelay: 40,
    }),
    {
      initialReconnectionDelay: 10,
      maxReconnectionDelay: 40,
      reconnectionDelayGrowFactor: 2,
      maxRetries: 0,
    },
  )
  // Not a usable number: the default.
  assert.deepEqual(
    mcpSseReconnectionOf({
      initialReconnectionDelay: -1,
      maxReconnectionDelay: Number.NaN,
      reconnectionDelayGrowFactor: 0.5,
      maxRetries: 1.5,
    }),
    o,
  )
})

interface Fake {
  timers: { ms: number; fire: () => void; cancelled: boolean }[]
  logs: { level: string; message: string }[]
  attempts: number
  answer: () => Promise<void>
}

const fake = (options: Partial<McpSseReconnectionOptions> = {}) => {
  const f: Fake = { timers: [], logs: [], attempts: 0, answer: async () => {} }
  const r = createMcpSseReconnector({
    server: 's',
    options: { ...MCP_SSE_RECONNECTION_DEFAULTS, ...options },
    reconnect: () => {
      f.attempts += 1
      return f.answer()
    },
    log: (level, message) => f.logs.push({ level, message }),
    timer: (ms, fire) => {
      const t = { ms, fire, cancelled: false }
      f.timers.push(t)
      return { cancel: () => (t.cancelled = true) }
    },
  })
  // Fire the oldest live timer of `ms` and let the attempt settle.
  const fire = async (ms: number) => {
    const t = f.timers.find((x) => !x.cancelled && x.ms === ms)
    assert.ok(t, `a timer of ${ms} ms`)
    t.cancelled = true
    t.fire()
    for (let i = 0; i < 5; i++) await Promise.resolve()
  }
  return { f, r, fire }
}

test('mcp-sse-reconnect: a drop waits the first delay, one attempt, back to connected', async () => {
  const { f, r, fire } = fake()
  assert.equal(r.state(), 'connected')
  assert.equal(r.dropped('cut'), true)
  assert.equal(r.drops(), 1)
  assert.equal(r.state(), 'reconnecting')
  // Only while connected: a second drop report is ignored.
  assert.equal(r.dropped('again'), false)
  assert.equal(r.drops(), 1)
  assert.equal(f.attempts, 0)
  await fire(1000)
  assert.equal(f.attempts, 1)
  assert.equal(r.state(), 'connected')
  assert.ok(f.logs.some((l) => l.level === 'warn' && /stream dropped \(cut\)/.test(l.message)))
  assert.ok(f.logs.some((l) => l.level === 'info' && /reconnected over HTTP\+SSE/.test(l.message)))
})

test('mcp-sse-reconnect: failed attempts back off, then down after maxRetries', async () => {
  const { f, r, fire } = fake({ maxRetries: 3 })
  f.answer = async () => {
    throw new Error('refused')
  }
  r.dropped('cut')
  await fire(1000)
  await fire(1500)
  await fire(2250)
  assert.equal(f.attempts, 3)
  assert.equal(r.state(), 'down')
  // No fourth attempt is scheduled.
  assert.equal(f.timers.filter((t) => !t.cancelled).length, 0)
  assert.equal(f.logs.filter((l) => /attempt \d of 3 failed - refused/.test(l.message)).length, 3)
  assert.equal(f.logs.at(-1)?.level, 'error')
  assert.match(f.logs.at(-1)!.message, /gave up reconnecting .* after 3 attempt/)
  await assert.rejects(r.ready(1000), (e: unknown) => {
    assert.ok(e instanceof McpSseUnavailableError)
    assert.equal(e.reason, 'down')
    assert.match(e.message, /is down: .* 3 reconnection attempt\(s\) failed; the call was not sent/)
    assert.equal(JSON.stringify(e), JSON.stringify(e.message))
    return true
  })
  // Down is final for this connection: a drop report changes nothing.
  assert.equal(r.dropped('x'), false)
})

test('mcp-sse-reconnect: maxRetries 0 gives up at once', async () => {
  const { f, r } = fake({ maxRetries: 0 })
  r.dropped('cut')
  assert.equal(r.state(), 'down')
  assert.equal(f.attempts, 0)
  assert.ok(f.logs.some((l) => /no reconnection is tried/.test(l.message)))
})

test('mcp-sse-reconnect: the count starts afresh after a reconnection', async () => {
  const { f, r, fire } = fake({ maxRetries: 2 })
  let fail = true
  f.answer = async () => {
    if (fail) throw new Error('no')
  }
  r.dropped('one')
  await fire(1000)
  fail = false
  await fire(1500)
  assert.equal(r.state(), 'connected')
  fail = true
  r.dropped('two')
  // The first delay again, and two attempts again.
  await fire(1000)
  assert.equal(r.state(), 'reconnecting')
  await fire(1500)
  assert.equal(r.state(), 'down')
})

test('mcp-sse-reconnect: ready waits while reconnecting - resolves when back, bounded, abortable', async () => {
  const { f, r, fire } = fake()
  await r.ready(10)
  r.dropped('cut')
  let settled = false
  const waiting = r.ready(60_000).then(() => (settled = true))
  await Promise.resolve()
  assert.equal(settled, false)
  await fire(1000)
  await waiting
  assert.equal(settled, true)
  // The wait's own timer was taken down.
  assert.ok(f.timers.filter((t) => t.ms === 60_000).every((t) => t.cancelled))

  r.dropped('again')
  const bounded = r.ready(250)
  const t = f.timers.find((x) => !x.cancelled && x.ms === 250)!
  t.fire()
  await assert.rejects(bounded, (e: unknown) => {
    assert.ok(e instanceof McpSseUnavailableError)
    assert.equal(e.reason, 'reconnecting')
    assert.match(e.message, /did not come back within 250 ms; the call was not sent/)
    return true
  })
  const ctrl = new AbortController()
  const aborted = r.ready(60_000, ctrl.signal)
  ctrl.abort(new Error('stop'))
  await assert.rejects(aborted, /stop/)
  const pre = new AbortController()
  pre.abort(new Error('before'))
  await assert.rejects(r.ready(60_000, pre.signal), /before/)
})

test('mcp-sse-reconnect: a waiting call fails as down when the last attempt fails', async () => {
  const { f, r, fire } = fake({ maxRetries: 1 })
  f.answer = async () => {
    throw new Error('no')
  }
  r.dropped('cut')
  const waiting = r.ready(60_000)
  await fire(1000)
  await assert.rejects(waiting, (e: unknown) => (e as McpSseUnavailableError).reason === 'down')
})

test('mcp-sse-reconnect: stop takes the pending attempt down; nothing after it', async () => {
  const { f, r } = fake()
  r.dropped('cut')
  const waiting = r.ready(60_000)
  r.stop()
  await waiting
  assert.equal(r.state(), 'closed')
  assert.ok(f.timers.every((t) => t.cancelled))
  const logged = f.logs.length
  r.stop()
  assert.equal(r.dropped('late'), false)
  assert.equal(f.logs.length, logged)
  // An attempt that completes after stop is not taken as a reconnection.
  const { f: g, r: s, fire } = fake()
  let release!: () => void
  g.answer = () => new Promise<void>((res) => (release = res))
  s.dropped('cut')
  await fire(1000)
  s.stop()
  release()
  await Promise.resolve()
  assert.equal(s.state(), 'closed')
  assert.ok(!g.logs.some((l) => /reconnected/.test(l.message)))
})

test('mcp-sse-reconnect: the dropped sentence names the tool and says it was not sent again', () => {
  const e = new McpSseUnavailableError('docs', 'dropped', { tool: 'write' })
  assert.equal(e.name, 'McpSseUnavailableError')
  assert.equal(e.server, 'docs')
  assert.match(
    e.message,
    /^MCP server "docs": the HTTP\+SSE stream dropped while "write" was in flight; the call was not sent again/,
  )
})

// ── the connector, over real sockets ──

const callTool = (tools: Record<string, unknown>, name: string, args: unknown = {}) =>
  (tools[name] as { execute: (a: unknown, o: unknown) => Promise<unknown> }).execute(args, {})

const until = async (ok: () => boolean, ms = 10_000): Promise<void> => {
  const end = Date.now() + ms
  while (!ok()) {
    if (Date.now() > end) throw new Error('timed out waiting')
    await new Promise((r) => setTimeout(r, 10))
  }
}

const fast = { initialReconnectionDelay: 20, maxReconnectionDelay: 50, maxRetries: 3 }
const initializes = (server: { requests: { method: string }[] }): number =>
  server.requests.filter((r) => r.method === 'initialize').length

test('sse reconnect: a dropped stream is a new session; a call in flight fails, never sent again', async () => {
  const server = await startLocalMcpServer({ sse: true })
  const logs: string[] = []
  const changed: string[] = []
  const mcp = await connectMcpServers(
    { old: { url: server.sseUrl!, transport: 'sse', reconnection: fast } },
    (_l, m) => logs.push(m),
    'agent-test',
    undefined,
    (s) => changed.push(s),
  )
  try {
    const names = Object.keys(mcp.tools)
    server.sseFaults.dropOnCall = 'echo'
    const err = await callTool(mcp.tools, 'old__echo', { text: 'lost' }).then(
      () => assert.fail('the call should fail'),
      (e: unknown) => e,
    )
    assert.ok(err instanceof McpSseUnavailableError)
    assert.equal(err.reason, 'dropped')
    assert.match(JSON.stringify(await callTool(mcp.tools, 'old__echo', { text: 'ok' })), /echo:ok/)
    assert.equal(initializes(server), 2)
    assert.deepEqual(server.calls, [{ name: 'echo', args: { text: 'ok' } }])
    assert.deepEqual(Object.keys(mcp.tools), names)
    assert.deepEqual(changed, [])
  } finally {
    await mcp.close()
    await server.close()
  }
})

test('sse reconnect: tools added while away are announced; down after the retries; a new connection works', async () => {
  const server = await startLocalMcpServer({ sse: true })
  const logs: { level: string; message: string }[] = []
  const changed: string[] = []
  const mcp = await connectMcpServers(
    { old: { url: server.sseUrl!, transport: 'sse', reconnection: fast } },
    (level, message) => logs.push({ level, message }),
    'agent-test',
    undefined,
    (s) => changed.push(s),
  )
  try {
    server.sseFaults.refuse = true
    server.dropSseStreams()
    server.addTool('fresh')
    server.sseFaults.refuse = false
    await until(() => changed.length > 0)
    assert.deepEqual(changed, ['old'])
    assert.ok(!Object.keys(mcp.tools).includes('old__fresh'))
    await mcp.refreshServer('old')
    assert.match(JSON.stringify(await callTool(mcp.tools, 'old__fresh')), /fresh:ok/)

    server.sseFaults.refuse = true
    server.dropSseStreams()
    await until(() => logs.some((l) => /gave up reconnecting/.test(l.message)))
    const err = await callTool(mcp.tools, 'old__echo', { text: 'x' }).then(
      () => assert.fail('the call should fail'),
      (e: unknown) => e,
    )
    assert.equal((err as McpSseUnavailableError).reason, 'down')
    server.sseFaults.refuse = false
    const again = await connectMcpServers(
      { old: { url: server.sseUrl!, transport: 'sse' } },
      () => {},
      'agent-test',
    )
    try {
      assert.match(
        JSON.stringify(await callTool(again.tools, 'old__echo', { text: 'y' })),
        /echo:y/,
      )
    } finally {
      await again.close()
    }
  } finally {
    await mcp.close()
    await server.close()
  }
})

test('sse reconnect: a call made while reconnecting waits; close stops it', async () => {
  const server = await startLocalMcpServer({ sse: true })
  const logs: string[] = []
  const mcp = await connectMcpServers(
    {
      old: {
        url: server.sseUrl!,
        transport: 'sse',
        reconnection: { initialReconnectionDelay: 300, maxRetries: 3 },
      },
    },
    (_l, m) => logs.push(m),
    'agent-test',
  )
  try {
    server.dropSseStreams()
    await until(() => logs.some((m) => /HTTP\+SSE stream dropped/.test(m)))
    assert.match(JSON.stringify(await callTool(mcp.tools, 'old__echo', { text: 'w' })), /echo:w/)
    assert.equal(initializes(server), 2)
    server.dropSseStreams()
    await until(() => logs.filter((m) => /HTTP\+SSE stream dropped/.test(m)).length === 2)
  } finally {
    await mcp.close()
  }
  const before = initializes(server)
  await new Promise((r) => setTimeout(r, 500))
  assert.equal(initializes(server), before)
  await server.close()
})
