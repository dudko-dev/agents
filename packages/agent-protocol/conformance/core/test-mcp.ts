// The repository's test MCP servers (`packages/test-servers`, private) for the scenarios that have
// `mcp`. Not part of the published package, and not in its manifest: loaded by path, through a
// specifier the compiler does not follow (that package's source is checked by its own tsconfig).
import type {
  ICoreMcpEnterpriseHandle,
  ICoreMcpServerHandle,
  ICoreMcpStarters,
} from '../../src/core-conformance.ts'

const TEST_SERVERS: string = '../../../test-servers/src'

export const testMcp: ICoreMcpStarters = {
  server: async (opts) => {
    const mod = (await import(`${TEST_SERVERS}/index.ts`)) as {
      startLocalMcpServer: (o: typeof opts) => Promise<ICoreMcpServerHandle>
    }
    return mod.startLocalMcpServer(opts)
  },
  // The IdP, the enterprise authorization server and the MCP server behind it (the test servers'
  // CLI setup: client secrets on both hops).
  enterprise: async (protocol) => {
    const mod = (await import(`${TEST_SERVERS}/cli.ts`)) as {
      parseCliArgs: (argv: string[]) => unknown
      startFromCli: (args: unknown) => Promise<ICoreMcpEnterpriseHandle>
    }
    return mod.startFromCli(mod.parseCliArgs(['--idp', '--as', '--mcp', '--protocol', protocol]))
  },
}
