import assert from 'node:assert/strict'
import test from 'node:test'

test('protocol: the core takes the field of McpHttpServerConfig and reports protocols, as mcp-types describes them', async () => {
  // The structural types in src/mcp-types.ts (`McpHttpServerConfig.protocol`,
  // `ConnectedMcp.protocols`) describe the core this package is built against:
  // checked here against the real thing, over real sockets.
  const { startLocalMcpServer } = await import('@dudko.dev/test-servers')
  const mod = (await import('@dudko.dev/agent-web/mcp')) as unknown as {
    connectMcpHttp: (servers: Record<string, unknown>) => Promise<{
      results: { name: string; connected: boolean; error?: string }[]
      protocols?: { server: string; version: string; era: string }[]
      close: () => Promise<void>
    }>
  }
  const server = await startLocalMcpServer({ protocol: 'dual' })
  try {
    const mcp = await mod.connectMcpHttp({
      unset: { url: server.url },
      auto: { url: server.url, protocol: 'auto' },
      modern: { url: server.url, protocol: 'modern' },
    })
    assert.deepEqual(
      mcp.results.map((r) => r.connected),
      [true, true, true],
    )
    assert.deepEqual(mcp.protocols, [
      { server: 'unset', version: '2025-11-25', era: 'legacy' },
      { server: 'auto', version: '2026-07-28', era: 'modern' },
      { server: 'modern', version: '2026-07-28', era: 'modern' },
    ])
    await mcp.close()
  } finally {
    await server.close()
  }
})

test("skills: the core takes McpHttpServerConfig.skills - the mounted tools carry the server's skills, off without it", async () => {
  // `skills: true` (mcp-types) reaches the core's connector, whose tools then carry the server's
  // skills to the agent (`<server>/<skill>`); without it nothing of the extension is there.
  const { startLocalMcpServer } = await import('@dudko.dev/test-servers')
  const mod = (await import('@dudko.dev/agent-web/mcp')) as unknown as {
    connectMcpHttp: (servers: Record<string, unknown>) => Promise<{
      tools: Record<string, object>
      close: () => Promise<void>
    }>
  }
  const MARK = Symbol.for('@dudko.dev/agent:mcp-skills')
  const server = await startLocalMcpServer({ protocol: 'modern', skills: true })
  try {
    const on = await mod.connectMcpHttp({
      docs: { url: server.url, protocol: 'modern', skills: true },
    })
    const off = await mod.connectMcpHttp({ docs: { url: server.url, protocol: 'modern' } })
    const source = (on.tools.docs__echo as Record<symbol, { skills: { uri: string }[] }>)[MARK]
    assert.deepEqual(
      source.skills.map((k) => k.uri),
      [
        'skill://git-workflow/SKILL.md',
        'skill://pdf-processing/SKILL.md',
        'skill://acme/billing/refunds/SKILL.md',
        'skill://acme/support/refunds/SKILL.md',
      ],
    )
    assert.equal((off.tools.docs__echo as Record<symbol, unknown>)[MARK], undefined)
    assert.deepEqual(server.skillReads, [], 'nothing of a skill is read at connect')
    await on.close()
    await off.close()
  } finally {
    await server.close()
  }
})
