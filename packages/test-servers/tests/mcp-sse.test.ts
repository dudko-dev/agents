// The deprecated HTTP+SSE transport (`sse: true`), spoken by hand: the stream's `endpoint` event,
// a POST to it, the answer on the stream.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { startLocalMcpServer } from '../src/index.ts'

interface SseReader {
  next: () => Promise<{ event: string; data: string }>
  stop: () => void
}

const openSse = async (url: string, headers: Record<string, string> = {}): Promise<SseReader> => {
  const ctrl = new AbortController()
  const res = await fetch(url, {
    headers: { accept: 'text/event-stream', ...headers },
    signal: ctrl.signal,
  })
  assert.equal(res.status, 200)
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  return {
    next: async () => {
      for (;;) {
        const end = buffer.indexOf('\n\n')
        if (end >= 0) {
          const block = buffer.slice(0, end)
          buffer = buffer.slice(end + 2)
          const event = /^event: (.*)$/m.exec(block)?.[1] ?? 'message'
          const data = /^data: (.*)$/m.exec(block)?.[1] ?? ''
          return { event, data }
        }
        const { value, done } = await reader.read()
        if (done) throw new Error('the stream ended')
        buffer += value
      }
    },
    stop: () => ctrl.abort(),
  }
}

test('sse: the endpoint event, initialize and a tool call answered on the stream', async () => {
  const mcp = await startLocalMcpServer({ sse: true })
  try {
    assert.equal(mcp.sseUrl, `${mcp.origin}/sse`)
    const stream = await openSse(mcp.sseUrl!)
    const endpoint = await stream.next()
    assert.equal(endpoint.event, 'endpoint')
    assert.match(endpoint.data, /^\/messages\?sessionId=/)
    const post = (body: unknown) =>
      fetch(new URL(endpoint.data, mcp.origin), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    assert.equal(
      (
        await post({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2024-11-05',
            capabilities: {},
            clientInfo: { name: 't', version: '1' },
          },
        })
      ).status,
      202,
    )
    const init = JSON.parse((await stream.next()).data) as { id: number; result: unknown }
    assert.equal(init.id, 1)
    await post({ jsonrpc: '2.0', method: 'notifications/initialized' })
    await post({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'echo', arguments: { text: 'hi' } },
    })
    const call = JSON.parse((await stream.next()).data) as {
      id: number
      result: { content: { text: string }[] }
    }
    assert.equal(call.id, 2)
    assert.equal(call.result.content[0]!.text, 'echo:hi')
    stream.stop()
  } finally {
    await mcp.close()
  }
})

test('sse: off by default, an unknown session refused, requireAuth applies', async () => {
  const off = await startLocalMcpServer()
  try {
    assert.equal(off.sseUrl, undefined)
  } finally {
    await off.close()
  }
  const mcp = await startLocalMcpServer({ sse: true, requireAuth: true })
  try {
    const refused = await fetch(mcp.sseUrl!, { headers: { accept: 'text/event-stream' } })
    assert.equal(refused.status, 401)
    await refused.body?.cancel()
    mcp.validTokens.add('t0k')
    const stream = await openSse(mcp.sseUrl!, { authorization: 'Bearer t0k' })
    assert.equal((await stream.next()).event, 'endpoint')
    stream.stop()
    const unknown = await fetch(`${mcp.origin}/messages?sessionId=nope`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer t0k' },
      body: '{"jsonrpc":"2.0","id":1,"method":"ping"}',
    })
    assert.equal(unknown.status, 404)
  } finally {
    await mcp.close()
  }
})

test('sse: /sse is the stream only - a streamable-HTTP POST there is refused', async () => {
  const mcp = await startLocalMcpServer({ sse: true })
  try {
    const res = await fetch(mcp.sseUrl!, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: '{"jsonrpc":"2.0","id":1,"method":"ping"}',
    })
    assert.equal(res.status, 405)
  } finally {
    await mcp.close()
  }
})

// `sseFaults` / `dropSseStreams`: the stream cut, a call taken and never run, a server that does
// not come back. Off by default: the first test above runs without them.
const initializeOn = async (mcp: { origin: string }, stream: SseReader, endpoint: string) => {
  const post = (body: unknown) =>
    fetch(new URL(endpoint, mcp.origin), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  await post({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 't', version: '1' },
    },
  })
  await stream.next()
  await post({ jsonrpc: '2.0', method: 'notifications/initialized' })
  return post
}

test('sse: dropSseStreams cuts every open stream, and the session goes with it', async () => {
  const mcp = await startLocalMcpServer({ sse: true })
  try {
    assert.deepEqual(mcp.sseFaults, {})
    const stream = await openSse(mcp.sseUrl!)
    const endpoint = (await stream.next()).data
    assert.equal(mcp.sseStreams(), 1)
    assert.equal(mcp.dropSseStreams(), 1)
    await assert.rejects(stream.next())
    assert.equal(mcp.sseStreams(), 0)
    const after = await fetch(new URL(endpoint, mcp.origin), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"jsonrpc":"2.0","id":9,"method":"ping"}',
    })
    assert.equal(after.status, 404)
    assert.equal(mcp.dropSseStreams(), 0)
  } finally {
    await mcp.close()
  }
})

test('sse: dropOnCall takes the call, never runs it, cuts the stream once', async () => {
  const mcp = await startLocalMcpServer({ sse: true })
  try {
    mcp.sseFaults.dropOnCall = 'echo'
    const stream = await openSse(mcp.sseUrl!)
    const post = await initializeOn(mcp, stream, (await stream.next()).data)
    const taken = await post({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'echo', arguments: { text: 'lost' } },
    })
    assert.equal(taken.status, 202)
    await assert.rejects(stream.next())
    assert.deepEqual(mcp.calls, [])
    assert.equal(mcp.sseFaults.dropOnCall, undefined)
    // A new stream (a new session) works: the switch was one shot.
    const again = await openSse(mcp.sseUrl!)
    const post2 = await initializeOn(mcp, again, (await again.next()).data)
    await post2({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'echo', arguments: { text: 'back' } },
    })
    const call = JSON.parse((await again.next()).data) as { id: number }
    assert.equal(call.id, 3)
    assert.deepEqual(mcp.calls, [{ name: 'echo', args: { text: 'back' } }])
    again.stop()
  } finally {
    await mcp.close()
  }
})

test('sse: refuse answers every new stream 503 while it is set', async () => {
  const mcp = await startLocalMcpServer({ sse: true })
  try {
    mcp.sseFaults.refuse = true
    const refused = await fetch(mcp.sseUrl!, { headers: { accept: 'text/event-stream' } })
    assert.equal(refused.status, 503)
    await refused.body?.cancel()
    mcp.sseFaults.refuse = false
    const stream = await openSse(mcp.sseUrl!)
    assert.equal((await stream.next()).event, 'endpoint')
    stream.stop()
  } finally {
    await mcp.close()
  }
})
