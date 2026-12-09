// The test enterprise IdP, MCP authorization server (enterprise mode: the jwt-bearer grant with
// an ID-JAG only) and MCP server of `packages/test-servers` - the TypeScript cores' own - started
// for the Dart tests: `node --experimental-strip-types enterprise_servers.ts '<options JSON>'`
// (`clientAuth`: 'secret' | 'private_key_jwt', `assertionProfile`, `protocol`). Prints ONE JSON
// line (the CLI's: URLs and the credentials generated for this run), then answers one JSON command
// per stdin line with one JSON line: `idToken` (a fresh ID token of the test user), `state` (what
// the servers saw: the IdP's exchanges by parameter NAME and auth method, the token requests, the
// initialize capabilities), `misbehave` (the IdP's switches), `faults` (the authorization
// server's), `revokeTokens`. Loopback only, like the servers themselves.
import { createInterface } from 'node:readline'
import { parseCliArgs, startFromCli } from '../../../test-servers/src/cli.ts'

const options = JSON.parse(process.argv[2] ?? '{}') as {
  clientAuth?: string
  assertionProfile?: string
  protocol?: string
}
const argv = ['--idp', '--as', '--mcp']
if (options.clientAuth) argv.push('--client-auth', options.clientAuth)
if (options.assertionProfile) argv.push('--assertion-profile', options.assertionProfile)
if (options.protocol) argv.push('--protocol', options.protocol)
const servers = await startFromCli(parseCliArgs(argv))
const { idp, as, mcp } = servers
if (!idp || !as || !mcp) throw new Error('the three servers did not start')

process.stdout.write(`${JSON.stringify(servers.info)}\n`)

const lines = createInterface({ input: process.stdin })
lines.on('line', (line) => {
  void (async () => {
    const cmd = JSON.parse(line) as { cmd: string; value?: unknown }
    let out: unknown = { ok: true }
    switch (cmd.cmd) {
      case 'idToken':
        out = { idToken: idp.issueIdToken() }
        break
      case 'state':
        out = {
          exchanges: idp.exchanges.map((e) => ({
            params: Object.keys(e.params).sort(),
            audience: e.params.audience,
            resource: e.params.resource,
            authMethod: e.authMethod,
            status: e.status,
          })),
          issuedIdJags: idp.issuedIdJags.length,
          tokenRequests: as.tokenRequests().map((r) => ({
            grant: r.params.grant_type,
            authMethod: r.authMethod,
            resource: r.params.resource,
            error: r.error,
          })),
          initializeCapabilities: mcp.initializeCapabilities,
          validTokens: [...as.validTokens],
        }
        break
      case 'misbehave':
        for (const key of Object.keys(idp.misbehave)) {
          delete (idp.misbehave as Record<string, unknown>)[key]
        }
        Object.assign(idp.misbehave, cmd.value)
        break
      case 'faults':
        for (const key of Object.keys(as.faults)) {
          delete (as.faults as Record<string, unknown>)[key]
        }
        Object.assign(as.faults, cmd.value)
        break
      case 'revokeTokens':
        as.validTokens.clear()
        break
      case 'close':
        await servers.close()
        process.exit(0)
    }
    process.stdout.write(`${JSON.stringify(out)}\n`)
  })().catch((err: unknown) => {
    process.stdout.write(`${JSON.stringify({ error: String(err) })}\n`)
  })
})
lines.on('close', () => {
  void servers.close().then(() => process.exit(0))
})
