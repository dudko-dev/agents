/**
 * The real MCP server of `@dudko.dev/test-servers` on loopback, as the browser tests use it. The
 * package is TypeScript source run as it is, under its own compiler options; it is loaded by name
 * at run time (as apps/app/e2e/servers.ts does), so the Studio's stricter typecheck reads what is
 * declared here and does not walk into its files. Keep the declarations to what `e2e/` calls.
 */
export interface LocalMcpServer {
  /** The MCP endpoint. */
  url: string
  /** Tool calls the server received. */
  calls: { name: string; args: unknown }[]
  close: () => Promise<void>
}

interface TestServers {
  startLocalMcpServer: (options?: { cors?: string }) => Promise<LocalMcpServer>
}

const PACKAGE: string = '@dudko.dev/test-servers'
const load = (): Promise<TestServers> => import(PACKAGE) as Promise<TestServers>

/** A real MCP server (tools `echo`, `secret`, `boom`, ...) that lets `cors` call it. */
export const startLocalMcpServer = async (options: { cors?: string } = {}) =>
  (await load()).startLocalMcpServer(options)
