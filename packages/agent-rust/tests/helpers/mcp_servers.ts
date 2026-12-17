// The real MCP server and authorization server the TypeScript cores' tests use
// (`packages/test-servers`), started for the Rust tests: `node --experimental-strip-types
// mcp_servers.ts '<options JSON>'`. Prints ONE JSON line (the URLs, the secret), then answers
// one JSON command per stdin line with one JSON line: `state` (what the servers saw), `notify`
// (a tool list change), `addTool` / `removeTool`, `set` (a switch: `advertised`, `faults`,
// `listenFaults`, `structuredFaults`), `revokeTokens`, `addToken` (a bearer the MCP server takes),
// `dropListen`, `closeListen`, `dropSse` (cut every HTTP+SSE stream; `set` `sseFaults` too). Loopback only, like the servers themselves.
import { createInterface } from 'node:readline'
import { startLocalMcp } from '../../../test-servers/src/index.ts'

const options = JSON.parse(process.argv[2] ?? '{}')
const mcp = await startLocalMcp(options)

const state = () => ({
  calls: mcp.calls,
  requests: mcp.requests,
  registrations: mcp.registrations(),
  grants: mcp.grants(),
  tokenClientIds: mcp.tokenClientIds(),
  tokenRequests: mcp.tokenRequests().map((r) => ({ params: r.params, authMethod: r.authMethod })),
  cimdFetches: mcp.cimdFetches,
  validTokens: [...mcp.validTokens],
  heldListens: mcp.heldListens(),
  initializeCapabilities: mcp.initializeCapabilities,
  elicitations: mcp.elicitations,
  clientRequests: mcp.clientRequests,
  skillReads: mcp.skillReads,
  skillGets: mcp.skillGets,
  skillDirectoryReads: mcp.skillDirectoryReads,
  sseStreams: mcp.sseStreams(),
})

process.stdout.write(
  `${JSON.stringify({
    url: mcp.url,
    sseUrl: mcp.sseUrl,
    origin: mcp.origin,
    issuer: mcp.issuer,
    tokenEndpoint: mcp.tokenEndpoint,
    secret: mcp.secret,
  })}\n`,
)

const lines = createInterface({ input: process.stdin })
lines.on('line', (line) => {
  void (async () => {
    const cmd = JSON.parse(line) as { cmd: string; name?: string; key?: string; value?: unknown }
    let out: unknown = { ok: true }
    switch (cmd.cmd) {
      case 'state':
        out = state()
        break
      case 'notify':
        mcp.notifyToolsChanged()
        break
      case 'addTool':
        mcp.addTool(cmd.name ?? 'extra', (cmd.value as never) ?? undefined)
        break
      case 'removeTool':
        mcp.removeTool(cmd.name ?? 'extra')
        break
      case 'addSkill': {
        const v = (cmd.value ?? {}) as { description?: string; body?: string; listed?: boolean }
        await mcp.addSkill(cmd.name ?? 'added', v.description ?? 'An added skill', v.body ?? '', {
          listed: v.listed ?? true,
        })
        break
      }
      case 'set': {
        const target = (mcp as unknown as Record<string, Record<string, unknown>>)[cmd.key ?? '']
        Object.assign(target, cmd.value)
        break
      }
      case 'revokeTokens':
        mcp.validTokens.clear()
        break
      case 'addToken':
        mcp.validTokens.add(cmd.name ?? '')
        break
      case 'dropListen':
        out = { dropped: mcp.dropListenStreams() }
        break
      case 'dropSse':
        out = { dropped: mcp.dropSseStreams() }
        break
      case 'closeListen':
        out = { closed: await mcp.closeListenStreams() }
        break
      case 'close':
        await mcp.close()
        process.exit(0)
    }
    process.stdout.write(`${JSON.stringify(out)}\n`)
  })().catch((err: unknown) => {
    process.stdout.write(`${JSON.stringify({ error: String(err) })}\n`)
  })
})
lines.on('close', () => {
  void mcp.close().then(() => process.exit(0))
})
