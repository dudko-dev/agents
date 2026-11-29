/**
 * The test servers of `@dudko.dev/test-servers` (a real MCP server, and the authorization server
 * that guards it, on loopback), as the browser tests use them.
 *
 * The package is TypeScript source run as it is (no build, no `.d.ts`), written under its own
 * compiler options; it is loaded by name at run time, so the app's stricter typecheck reads what
 * is declared here and does not walk into its files. Keep the declarations to what `e2e/` calls.
 */
export interface LocalMcpServer {
  /** The MCP endpoint. */
  url: string
  origin: string
  /** Tool calls the server received. */
  calls: { name: string; args: unknown }[]
  /** Every JSON-RPC request and notification it received, in order (its method). */
  requests: { method: string }[]
  /** Bearer tokens the server accepts (with `requireAuth`). */
  validTokens: Set<string>
  close: () => Promise<void>
}

export interface LocalMcp extends LocalMcpServer {
  /** The authorization server's issuer. */
  issuer: string
  registrations: () => number
  grants: () => string[]
}

export interface LocalMcpOptions {
  /** Answer CORS for this origin (`'*'`: any). Left out: no CORS header at all. */
  cors?: string
  requireAuth?: boolean
}

interface TestServers {
  startLocalMcpServer: (options?: LocalMcpOptions) => Promise<LocalMcpServer>
  startLocalMcp: (options?: LocalMcpOptions) => Promise<LocalMcp>
}

const PACKAGE = '@dudko.dev/test-servers'
const load = (): Promise<TestServers> => import(PACKAGE) as Promise<TestServers>

/** An MCP server (tools `echo`, `secret` - read-only -, `boom`). */
export const startLocalMcpServer = async (options?: LocalMcpOptions): Promise<LocalMcpServer> =>
  (await load()).startLocalMcpServer(options)

/** An MCP server that wants a token, with the authorization server that issues it. */
export const startLocalMcp = async (options?: LocalMcpOptions): Promise<LocalMcp> =>
  (await load()).startLocalMcp(options)
