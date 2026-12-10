export { connectMcpHttp, diagnoseMcpCors, flattenContent } from './http.js'
// Re-exported so a host that only depends on this package can identify an
// authorization failure: `err instanceof UnauthorizedError`. The 2.x SDK's
// class is branded, so the check also holds for an error made by ANOTHER copy
// of the SDK (two bundles, or the ESM and the CJS build on one page), and it
// sets `name` to 'UnauthorizedError' (the 1.x class did neither).
export { UnauthorizedError } from '@modelcontextprotocol/client'
export {
  MCP_INSTRUCTIONS_MAX_CHARS_PER_SERVER,
  MCP_INSTRUCTIONS_MAX_CHARS_TOTAL,
  MCP_MODERN_PROTOCOL_VERSION,
  MCP_MODERN_REQUEST_HEADERS,
  renderMcpInstructions,
} from './shared.js'
export type {
  McpHttpTransport,
  McpProtocolMode,
  McpServerInstructions,
  McpServerProtocol,
} from './shared.js'
// HTTP+SSE: a dropped stream opened again (`McpHttpServerConfig.reconnection`); a call that failed
// for it throws `McpSseUnavailableError` (`reason`: 'dropped' | 'reconnecting' | 'down').
export {
  MCP_SSE_RECONNECTION_DEFAULTS,
  McpSseUnavailableError,
  mcpSseReconnectDelay,
} from './sse-reconnect.js'
export type { McpSseReconnectionOptions, McpSseUnavailableReason } from './sse-reconnect.js'
export {
  MCP_ELICITATION_MAX_PER_RUN,
  MCP_ELICITATION_MAX_PER_TOOL_CALL,
  MCP_ELICITATION_TIMEOUT_MS,
  normalizeMcpElicitationSchema,
  validateMcpElicitationContent,
} from './elicitation.js'
export type {
  McpElicitationContent,
  McpElicitationContext,
  McpElicitationFieldSchema,
  McpElicitationHandler,
  McpElicitationOptions,
  McpElicitationReason,
  McpElicitationRequest,
  McpElicitationResult,
  McpElicitationSchema,
} from './elicitation.js'
export type {
  McpHttpServerConfig,
  McpCatalogEntry,
  McpListedTool,
  McpServerResult,
  ConnectedMcp,
  ConnectMcpOptions,
  McpAppsConnection,
  McpAppTool,
} from './http.js'
export {
  MCP_APP_DEFAULT_VISIBILITY,
  MCP_APP_MAX_DOMAINS,
  MCP_APP_MAX_DOWNLOAD_BYTES,
  MCP_APP_MAX_HTML_CHARS,
  MCP_APP_MAX_RESULT_CHARS,
  MCP_APP_MIME_TYPE,
  MCP_APPS_EXTENSION,
  McpAppResourceError,
  isMcpAppMimeType,
  isMcpAppUri,
  mcpAppCspOf,
  mcpAppDownloadOf,
  mcpAppOrigin,
  mcpAppPermissionsOf,
  mcpAppResourceOf,
  mcpAppToolMeta,
  mcpAppToolResultOf,
  mcpAppsModeOf,
} from './apps.js'
export type {
  McpAppCsp,
  McpAppDownloadResource,
  McpAppPermissions,
  McpAppResource,
  McpAppToolMeta,
  McpAppToolResult,
  McpAppVisibility,
  McpAppsMode,
} from './apps.js'
export {
  BrowserOAuthProvider,
  MemoryOAuthStorage,
  VaultOAuthStorage,
  beginMcpOAuth,
  checkAuthorizationResponseIssuer,
  finishMcpOAuth,
  readOAuthCallback,
} from './oauth.js'
export type {
  BrowserOAuthProviderOptions,
  McpOAuthCallback,
  McpOAuthRegistration,
  McpOAuthRegistrationKind,
  McpOAuthRequestOptions,
  McpOAuthStorage,
} from './oauth.js'
export {
  BrowserEnterpriseOAuthProvider,
  createEnterpriseOAuthProvider,
  ENTERPRISE_MANAGED_AUTHORIZATION_EXTENSION,
  EnterpriseOAuthError,
} from './enterprise-oauth.js'
export type {
  EnterpriseAssertionAlgorithm,
  EnterpriseAssertionAudience,
  EnterpriseAssertionType,
  EnterpriseIdpOptions,
  EnterpriseOAuthHop,
  EnterpriseOAuthLog,
  EnterpriseOAuthProviderOptions,
  EnterprisePrivateKey,
} from './enterprise-oauth.js'
