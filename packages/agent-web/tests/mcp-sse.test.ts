// `transport: 'sse'` (the Node sibling's name and rules): the deprecated HTTP+SSE transport
// against the test server's real `/sse` endpoint - listed and called, static headers on the
// stream and the messages, the configuration errors said before anything starts.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { startLocalMcpServer } from '@dudko.dev/test-servers'
import { connectMcpHttp } from '../dist/mcp.js'

const callTool = (tools: Record<string, unknown>, name: string, args: unknown = {}) =>
  (tools[name] as { execute: (a: unknown, o: unknown) => Promise<unknown> }).execute(args, {})

test('sse: a server over HTTP+SSE is listed and called', async () => {
  const server = await startLocalMcpServer({ sse: true })
  const mcp = await connectMcpHttp({ old: { url: server.sseUrl!, transport: 'sse' } })
  try {
    assert.equal(mcp.results[0]?.connected, true)
    assert.ok(mcp.catalog.some((t) => t.name === 'old__echo'))
    assert.match(JSON.stringify(await callTool(mcp.tools, 'old__echo', { text: 'hi' })), /echo:hi/)
  } finally {
    await mcp.close()
    await server.close()
  }
})

test('sse: static headers reach the stream and the messages (a Bearer token)', async () => {
  const server = await startLocalMcpServer({ sse: true, requireAuth: true })
  server.validTokens.add('k3y')
  const refused = await connectMcpHttp(
    { old: { url: server.sseUrl!, transport: 'sse' } },
    { connectTimeoutMs: 5000 },
  )
  const mcp = await connectMcpHttp({
    old: { url: server.sseUrl!, transport: 'sse', headers: { Authorization: 'Bearer k3y' } },
  })
  try {
    assert.equal(refused.results[0]?.connected, false)
    assert.equal(mcp.results[0]?.connected, true)
    assert.match(JSON.stringify(await callTool(mcp.tools, 'old__echo', { text: 'x' })), /echo:x/)
  } finally {
    await refused.close()
    await mcp.close()
    await server.close()
  }
})

test('sse: with protocol modern, or an unknown transport, that server fails - not the others', async () => {
  const server = await startLocalMcpServer({ sse: true })
  const mcp = await connectMcpHttp({
    bad: { url: server.sseUrl!, transport: 'sse', protocol: 'modern' },
    odd: { url: server.url, transport: 'websocket' as never },
    good: { url: server.url },
  })
  try {
    const by = (n: string) => mcp.results.find((r) => r.name === n)
    assert.equal(by('bad')?.connected, false)
    assert.match(by('bad')?.error ?? '', /2025 revisions only/)
    assert.equal(by('odd')?.connected, false)
    assert.match(by('odd')?.error ?? '', /transport must be/)
    assert.equal(by('good')?.connected, true)
  } finally {
    await mcp.close()
    await server.close()
  }
})

test('sse: an enterprise authProvider carries its transport fetch, as on Streamable HTTP', async () => {
  const server = await startLocalMcpServer({ sse: true, requireAuth: true })
  server.validTokens.add('ent3rprise')
  let wrapped = 0
  const provider = {
    // The shape the core reads as the enterprise provider: no human step, its own transport fetch.
    extension: 'urn:test:enterprise',
    authorize: async () => {},
    transportFetch: (base: typeof fetch | undefined) => (url: string | URL, init?: RequestInit) => {
      wrapped++
      return (base ?? fetch)(url, init)
    },
    get redirectUrl() {
      return undefined
    },
    get clientMetadata() {
      return { redirect_uris: [] }
    },
    clientInformation: () => ({ client_id: 'c' }),
    tokens: () => ({ access_token: 'ent3rprise', token_type: 'Bearer' }),
    saveTokens: () => {},
    redirectToAuthorization: () => {},
    saveCodeVerifier: () => {},
    codeVerifier: () => '',
  }
  const mcp = await connectMcpHttp({
    old: { url: server.sseUrl!, transport: 'sse', authProvider: provider as never },
  })
  try {
    assert.equal(mcp.results[0]?.connected, true, mcp.results[0]?.error)
    assert.match(JSON.stringify(await callTool(mcp.tools, 'old__echo', { text: 'e' })), /echo:e/)
    assert.ok(wrapped > 0, "the SSE transport's requests went through the provider's fetch")
  } finally {
    await mcp.close()
    await server.close()
  }
})
