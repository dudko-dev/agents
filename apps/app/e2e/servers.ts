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
  requests: { method: string; era?: 'legacy' | 'modern' }[]
  /** Bearer tokens the server accepts (with `requireAuth`). */
  validTokens: Set<string>
  /** What each `initialize` declared as the client's capabilities (2025 revisions). */
  initializeCapabilities: Record<string, unknown>[]
  /** With `elicitationTools`: `quietResult` keeps the answers out of the tool's result. */
  elicitationFaults: { quietResult?: boolean }
  /** With `elicitationTools`: every round of every question - what the client answered. */
  elicitations: { era?: string; responses?: Record<string, unknown> }[]
  /** With `skills`: every `resources/read` / `skills/get` URI a client asked for. */
  skillReads: string[]
  skillGets: string[]
  /**
   * Add a tool (it answers `<name>:ok`) to the list from now on - with the `annotations` and
   * `_meta` a server would send (`{ ui: { resourceUri, visibility } }` for an MCP App) - and tell
   * the listening clients the list changed.
   */
  addTool: (
    name: string,
    options?: {
      annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; title?: string }
      meta?: Record<string, unknown>
    },
  ) => void
  /** Take a tool `addTool` added out of the list again. */
  removeTool: (name: string) => void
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
  /** The revisions it speaks (default `'legacy'`; `'dual'`: 2025 and 2026-07-28). */
  protocol?: 'legacy' | 'dual' | 'modern'
  /** The `elicit_*` tools: each asks the client a question during its call. */
  elicitationTools?: boolean
  /** The Skills extension (2026-07-28): `<server>/git-workflow`, `pdf-processing`, … */
  skills?: boolean
  /** MCP Apps: the "travel" tools (`flights.search` with its app `ui://travel/results.html`, …). */
  /** `look`: how the app draws itself against the host's colour scheme (`'themed'`: dark by
   * default, a transparent body, `data-theme` from the host). */
  appTools?: boolean | { look?: 'opaque' | 'themed' | 'schemeless' }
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
