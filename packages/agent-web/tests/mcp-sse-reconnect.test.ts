// `transport: 'sse'`: a dropped HTTP+SSE stream opened again (`src/mcp/sse-reconnect.ts`, the
// Node sibling's names and rules) against the test server's real `/sse` endpoint and its
// `sseFaults`: a new session (initialize again), the mounted names kept, a listing that differs
// announced as a list change, a call in flight failed and never sent again, a call made while
// reconnecting waiting for it, the server given up on after the retries, a new connection still
// working, nothing after close.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { startLocalMcpServer } from '@dudko.dev/test-servers'
import { connectMcpHttp, McpSseUnavailableError, mcpSseReconnectDelay } from '../dist/mcp.js'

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

test('sse reconnect: the backoff is the reconnection options, attempt by attempt', () => {
  const o = {
    initialReconnectionDelay: 1000,
    maxReconnectionDelay: 30_000,
    reconnectionDelayGrowFactor: 1.5,
    maxRetries: 5,
  }
  assert.deepEqual(
    [0, 1, 2, 3, 9].map((n) => mcpSseReconnectDelay(o, n)),
    [1000, 1500, 2250, 3375, 30_000],
  )
})

test('sse reconnect: a dropped stream is a new session - initialize again, the same names, calls work', async () => {
  const server = await startLocalMcpServer({ sse: true })
  const logs: string[] = []
  const changed: string[] = []
  const mcp = await connectMcpHttp(
    { old: { url: server.sseUrl!, transport: 'sse', reconnection: fast } },
    { onLog: (_l, m) => logs.push(m), onToolsChanged: (s) => changed.push(s) },
  )
  try {
    assert.equal(initializes(server), 1)
    const names = Object.keys(mcp.tools)
    assert.equal(server.dropSseStreams(), 1)
    await until(() => server.sseStreams() === 1 && initializes(server) === 2)
    assert.deepEqual(Object.keys(mcp.tools), names)
    assert.match(JSON.stringify(await callTool(mcp.tools, 'old__echo', { text: 'b' })), /echo:b/)
    // The same listing: nothing to announce.
    assert.deepEqual(changed, [])
    assert.ok(logs.some((m) => /HTTP\+SSE stream dropped/.test(m)))
    assert.ok(logs.some((m) => /reconnected over HTTP\+SSE/.test(m)))
  } finally {
    await mcp.close()
    await server.close()
  }
})

test('sse reconnect: a call in flight fails clearly and is never sent again', async () => {
  const server = await startLocalMcpServer({ sse: true })
  const mcp = await connectMcpHttp({
    old: { url: server.sseUrl!, transport: 'sse', reconnection: fast },
  })
  try {
    server.sseFaults.dropOnCall = 'echo'
    const err = await callTool(mcp.tools, 'old__echo', { text: 'lost' }).then(
      () => assert.fail('the call should fail'),
      (e: unknown) => e,
    )
    assert.ok(err instanceof McpSseUnavailableError)
    assert.equal((err as McpSseUnavailableError).reason, 'dropped')
    assert.match((err as Error).message, /was in flight; the call was not sent again/)
    // Back on a new session; the lost call was not sent again on it.
    assert.match(JSON.stringify(await callTool(mcp.tools, 'old__echo', { text: 'ok' })), /echo:ok/)
    assert.deepEqual(server.calls, [{ name: 'echo', args: { text: 'ok' } }])
    const sent = server.requests.filter((r) => r.method === 'tools/call').length
    assert.equal(sent, 2)
  } finally {
    await mcp.close()
    await server.close()
  }
})

test('sse reconnect: a call made while reconnecting waits for it; one past the wait fails', async () => {
  const logs: string[] = []
  const server = await startLocalMcpServer({ sse: true })
  const mcp = await connectMcpHttp(
    {
      old: {
        url: server.sseUrl!,
        transport: 'sse',
        reconnection: { initialReconnectionDelay: 300, maxRetries: 3 },
      },
    },
    { connectTimeoutMs: 5000, onLog: (_l, m) => logs.push(m) },
  )
  try {
    server.dropSseStreams()
    await until(() => logs.some((m) => /HTTP\+SSE stream dropped/.test(m)))
    // Made while reconnecting: the reconnection is 300 ms away.
    assert.match(JSON.stringify(await callTool(mcp.tools, 'old__echo', { text: 'w' })), /echo:w/)
    assert.equal(initializes(server), 2)
  } finally {
    await mcp.close()
    await server.close()
  }
  const slowLogs: string[] = []
  const slow = await startLocalMcpServer({ sse: true })
  const short = await connectMcpHttp(
    {
      old: {
        url: slow.sseUrl!,
        transport: 'sse',
        reconnection: { initialReconnectionDelay: 2000, maxRetries: 1 },
        connectTimeoutMs: 100,
      },
    },
    { onLog: (_l, m) => slowLogs.push(m) },
  )
  try {
    slow.dropSseStreams()
    await until(() => slowLogs.some((m) => /HTTP\+SSE stream dropped/.test(m)))
    const err = await callTool(short.tools, 'old__echo', { text: 'x' }).then(
      () => assert.fail('the call should fail'),
      (e: unknown) => e,
    )
    assert.equal((err as McpSseUnavailableError).reason, 'reconnecting')
    assert.match((err as Error).message, /did not come back within 100 ms; the call was not sent/)
    assert.deepEqual(slow.calls, [])
  } finally {
    await short.close()
    await slow.close()
  }
})

test('sse reconnect: given up after the retries - down, every call fails; a new connection works', async () => {
  const server = await startLocalMcpServer({ sse: true })
  const logs: { level: string; message: string }[] = []
  const mcp = await connectMcpHttp(
    { old: { url: server.sseUrl!, transport: 'sse', reconnection: fast } },
    { onLog: (level, message) => logs.push({ level, message }) },
  )
  try {
    server.sseFaults.refuse = true
    server.dropSseStreams()
    await until(() => logs.some((l) => /gave up reconnecting/.test(l.message)))
    assert.equal(logs.find((l) => /gave up reconnecting/.test(l.message))?.level, 'error')
    assert.equal(
      logs.filter((l) => /reconnection attempt \d of 3 failed/.test(l.message)).length,
      3,
    )
    const err = await callTool(mcp.tools, 'old__echo', { text: 'x' }).then(
      () => assert.fail('the call should fail'),
      (e: unknown) => e,
    )
    assert.equal((err as McpSseUnavailableError).reason, 'down')
    assert.match((err as Error).message, /is down: .* 3 reconnection attempt\(s\) failed/)
    // The server is back: nothing tries on its own any more; the host connects it again.
    server.sseFaults.refuse = false
    const before = server.requests.length
    await new Promise((r) => setTimeout(r, 150))
    assert.equal(server.requests.length, before)
    const again = await connectMcpHttp({ old: { url: server.sseUrl!, transport: 'sse' } })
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

test('sse reconnect: tools added while away are announced as a list change; refreshServer mounts them', async () => {
  const server = await startLocalMcpServer({ sse: true })
  const changed: string[] = []
  const mcp = await connectMcpHttp(
    { old: { url: server.sseUrl!, transport: 'sse', reconnection: fast } },
    { onToolsChanged: (s) => changed.push(s) },
  )
  try {
    const before = Object.keys(mcp.tools)
    // Cut first, then change the list: no stream carries the notice.
    server.sseFaults.refuse = true
    server.dropSseStreams()
    server.addTool('fresh')
    server.sseFaults.refuse = false
    await until(() => changed.length > 0)
    assert.deepEqual(changed, ['old'])
    // Nothing is remounted behind the host's back.
    assert.deepEqual(Object.keys(mcp.tools), before)
    await mcp.refreshServer('old')
    assert.ok(Object.keys(mcp.tools).includes('old__fresh'))
    assert.match(JSON.stringify(await callTool(mcp.tools, 'old__fresh')), /fresh:ok/)
  } finally {
    await mcp.close()
    await server.close()
  }
})

test('sse reconnect: close stops it - no attempt after close', async () => {
  const server = await startLocalMcpServer({ sse: true })
  const mcp = await connectMcpHttp({
    old: {
      url: server.sseUrl!,
      transport: 'sse',
      reconnection: { initialReconnectionDelay: 100, maxRetries: 3 },
    },
  })
  server.dropSseStreams()
  await mcp.close()
  const before = initializes(server)
  await new Promise((r) => setTimeout(r, 300))
  assert.equal(initializes(server), before)
  assert.equal(server.sseStreams(), 0)
  await server.close()
})

test('sse reconnect: a Streamable HTTP server is not touched by it', async () => {
  const server = await startLocalMcpServer({ sse: true })
  const mcp = await connectMcpHttp({ s: { url: server.url } })
  try {
    // The SSE switch cuts only HTTP+SSE streams; the Streamable HTTP server calls as before.
    server.sseFaults.dropOnCall = 'echo'
    assert.match(JSON.stringify(await callTool(mcp.tools, 's__echo', { text: 'n' })), /echo:n/)
  } finally {
    await mcp.close()
    await server.close()
  }
})
