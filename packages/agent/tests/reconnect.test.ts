import assert from 'node:assert/strict'
import test from 'node:test'
import { startLocalMcpServer, type ILocalMcpServer } from '@dudko.dev/test-servers'
import { createAgent, type IAgent } from '../src/index.ts'

// agent.reconnect() when servers are briefly down, against real MCP servers over sockets.

const withAgent = async (
  names: string[],
  body: (agent: IAgent, servers: Record<string, ILocalMcpServer>) => Promise<void>,
): Promise<void> => {
  const servers: Record<string, ILocalMcpServer> = {}
  const down = new Set<ILocalMcpServer>()
  for (const name of names) {
    const server = await startLocalMcpServer({ structuredTools: true })
    const close = server.close
    server.close = async () => {
      if (!down.has(server)) {
        down.add(server)
        await close()
      }
    }
    servers[name] = server
  }
  let agent: IAgent | undefined
  try {
    agent = await createAgent({
      clientName: 'agent-reconnect-test',
      providerType: 'openai-compatible',
      baseURL: 'http://127.0.0.1:9',
      apiKey: 'not-a-real-key',
      model: 'scripted',
      mcpServers: Object.fromEntries(names.map((n) => [n, { url: servers[n].url }])),
      logLevel: 'none',
    } as never)
    await body(agent, servers)
  } finally {
    await agent?.close().catch(() => {})
    for (const server of Object.values(servers)) await server.close()
  }
}

const toolNames = (agent: IAgent): string[] => agent.listTools().map((t) => t.name)

test('reconnect: with every server down it fails and the working tools stay', async () => {
  await withAgent(['a', 'b'], async (agent, servers) => {
    const before = toolNames(agent)
    assert.ok(before.length > 0)
    await servers.a.close()
    await servers.b.close()
    await assert.rejects(() => agent.reconnect(), /old connections are kept.*a: .*b: /s)
    assert.deepEqual(toolNames(agent), before)
    // The agent is usable for another attempt.
    await assert.rejects(() => agent.reconnect(), /old connections are kept/)
  })
})

test('reconnect: with one server down it succeeds without that server`s tools', async () => {
  await withAgent(['a', 'b'], async (agent, servers) => {
    await servers.a.close()
    await agent.reconnect()
    const after = toolNames(agent)
    assert.ok(after.length > 0)
    assert.ok(after.every((name) => name.startsWith('b__')))
  })
})

test('reconnect: an agent closed during the connect stays closed', async () => {
  await withAgent(['a'], async (agent) => {
    const reconnecting = assert.rejects(() => agent.reconnect(), /closed/)
    await new Promise((resolve) => setImmediate(resolve))
    await agent.close()
    await reconnecting
  })
})
