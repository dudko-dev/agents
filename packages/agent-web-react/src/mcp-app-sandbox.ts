// The `./mcp-app-sandbox` entry: the MCP Apps sandbox page for a SERVER (a Worker, Node, Deno, Bun).
// It lives in `@dudko.dev/agent-web-ui/mcp-app-sandbox` (no React, no core) and is re-exported here
// unchanged, so `@dudko.dev/agent-web-react/mcp-app-sandbox` keeps working. A new server can import
// the ui package's entry directly.
export {
  MCP_APP_POLICY_MAX_ORIGINS,
  MCP_APP_POLICY_TOKEN_MAX_CHARS,
  MCP_APP_SANDBOX_PERMISSIONS_POLICY,
  MCP_APP_SANDBOX_PROXY_READY,
  MCP_APP_SANDBOX_RESOURCE_READY,
  MCP_APP_SANDBOX_SCRIPT,
  MCP_APP_SCHEME_PARAM,
  isMcpAppSandboxHost,
  isMcpAppSandboxMessage,
  mcpAppColorScheme,
  mcpAppPolicy,
  mcpAppPolicyOfToken,
  mcpAppPolicyOrigin,
  mcpAppPolicyToken,
  mcpAppSandboxHeaders,
  mcpAppSandboxPage,
  mcpAppSandboxResponse,
  parseMcpAppSandboxHosts,
} from '@dudko.dev/agent-web-ui/mcp-app-sandbox'
export type {
  McpAppColorScheme,
  McpAppPolicyOrigins,
  McpAppSandboxHostPattern,
  McpAppSandboxHosts,
  McpAppSandboxServeOptions,
} from '@dudko.dev/agent-web-ui/mcp-app-sandbox'
