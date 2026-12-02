// `transport: 'sse'`: the deprecated HTTP+SSE transport (2024-11-05) against the test server's
// real `/sse` endpoint - tools listed and called, static headers on the stream and the POSTs,
// and the configuration errors said before anything is started.
import assert from 'node:assert/strict'
import test from 'node:test'
import { startLocalMcpServer } from '@dudko.dev/test-servers'
import { connectMcpServers } from '../src/mcp.ts'
import { mcpHttpTransportOf } from '../src/mcp-shared.ts'

const callTool = (tools: Record<string, unknown>, name: string, args: unknown = {}) =>
  (tools[name] as { execute: (a: unknown, o: unknown) => Promise<unknown> }).execute(args, {})

test('sse: a server over HTTP+SSE is listed and called', async () => {
  const server = await startLocalMcpServer({ sse: true })
  const mcp = await connectMcpServers(
    { old: { url: server.sseUrl!, transport: 'sse' } },
    () => {},
    'agent-test',
  )
  try {
    assert.deepEqual(mcp.results, [{ name: 'old', connected: true }])
    assert.ok(mcp.catalog.some((t) => t.name === 'old__echo'))
    assert.match(JSON.stringify(await callTool(mcp.tools, 'old__echo', { text: 'hi' })), /echo:hi/)
    assert.ok(
      mcp.protocols[0]?.version.startsWith('2025') || mcp.protocols[0]?.version.startsWith('2024'),
    )
  } finally {
    await mcp.close()
    await server.close()
  }
})

test('sse: static headers reach the stream and the messages (a Bearer token)', async () => {
  const server = await startLocalMcpServer({ sse: true, requireAuth: true })
  server.validTokens.add('k3y')
  const refused = await connectMcpServers(
    { old: { url: server.sseUrl!, transport: 'sse', connectTimeoutMs: 5000 } },
    () => {},
    'agent-test',
  )
  const mcp = await connectMcpServers(
    {
      old: {
        url: server.sseUrl!,
        transport: 'sse',
        headers: { Authorization: 'Bearer k3y' },
      },
    },
    () => {},
    'agent-test',
  )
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

test('sse: the transport is checked before anything starts', () => {
  assert.equal(mcpHttpTransportOf(undefined, 'legacy', 's'), 'streamable-http')
  assert.equal(mcpHttpTransportOf('streamable-http', 'modern', 's'), 'streamable-http')
  assert.equal(mcpHttpTransportOf('sse', 'legacy', 's'), 'sse')
  assert.throws(() => mcpHttpTransportOf('websocket', 'legacy', 's'), /transport must be/)
  assert.throws(() => mcpHttpTransportOf('sse', 'modern', 's'), /2025 revisions only/)
  assert.throws(() => mcpHttpTransportOf('sse', 'auto', 's'), /2025 revisions only/)
})

test('sse: protocol modern with sse fails that server, not the others', async () => {
  const server = await startLocalMcpServer({ sse: true })
  const mcp = await connectMcpServers(
    {
      bad: { url: server.sseUrl!, transport: 'sse', protocol: 'modern' },
      good: { url: server.url },
    },
    () => {},
    'agent-test',
  )
  try {
    const bad = mcp.results.find((r) => r.name === 'bad')
    assert.equal(bad?.connected, false)
    assert.match(bad?.error ?? '', /2025 revisions only/)
    assert.equal(mcp.results.find((r) => r.name === 'good')?.connected, true)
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
  const mcp = await connectMcpServers(
    { old: { url: server.sseUrl!, transport: 'sse', authProvider: provider as never } },
    () => {},
    'agent-test',
  )
  try {
    assert.equal(mcp.results[0]?.connected, true, mcp.results[0]?.error)
    assert.match(JSON.stringify(await callTool(mcp.tools, 'old__echo', { text: 'e' })), /echo:e/)
    assert.ok(wrapped > 0, "the SSE transport's requests went through the provider's fetch")
  } finally {
    await mcp.close()
    await server.close()
  }
})
