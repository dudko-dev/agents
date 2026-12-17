import {
  auth,
  Client,
  SdkError,
  SdkErrorCode,
  SSEClientTransport,
  SseError,
  StreamableHTTPClientTransport,
  ProtocolError,
  UnauthorizedError,
  type CallToolResult,
  type ClientOptions,
  type FetchLike,
  type JsonSchemaType,
  type JsonSchemaValidator,
  type OAuthClientProvider,
  type Transport,
} from '@modelcontextprotocol/client'
import { SkillsClient } from '@modelcontextprotocol/client/ext/skills'
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/client/validators/ajv'
import { CfWorkerJsonSchemaValidator } from '@modelcontextprotocol/client/validators/cf-worker'
import { dynamicTool, jsonSchema, type LanguageModel, type ToolSet } from 'ai'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { URL } from 'node:url'
import packageJson from '../package.json' with { type: 'json' }
import { markReadOnly } from './approval.ts'
import { getCurrentRunSandbox, runContext } from './context.ts'
import type { IRunState } from './internal.ts'
import {
  createMcpElicitationSession,
  MCP_INPUT_REQUIRED_MAX_ROUNDS,
  McpElicitationError,
  resolveMcpElicitationOptions,
  type McpElicitationCallInfo,
  type McpElicitationEvent,
  type McpElicitationHandler,
  type McpElicitationOptions,
  type McpElicitationSession,
} from './mcp-elicitation.ts'
import {
  checkMcpRoots,
  createMcpSampler,
  McpSamplingError,
  mcpServerRequestMethods,
  type IMcpSampler,
  type IMcpSamplingOptions,
  type IMcpServerRequestScope,
} from './mcp-sampling.ts'
import { createMcpListenSupervisor, type McpListenSupervisor } from './mcp-listen.ts'
import {
  createMcpSseReconnector,
  MCP_SSE_RECONNECTION_DEFAULTS,
  mcpSseReconnectionOf,
  McpSseUnavailableError,
  type McpSseReconnector,
} from './mcp-sse-reconnect.ts'
import { assertSecureOAuthUrl } from './mcp-oauth.ts'
import {
  cleanMcpInstructions,
  dropStructuredDuplicates,
  isStructuredContent,
  markMcpTool,
  MCP_MODERN_REFUSED_HINT,
  mcpInputRequiredMessage,
  mcpHttpTransportOf,
  mcpProtocolMode,
  mcpVersionNegotiation,
  outputSchemaNote,
  withStructuredContent,
  type McpServerInstructions,
  type McpServerProtocol,
} from './mcp-shared.ts'
import {
  createMcpSkillCatalog,
  markMcpSkills,
  MCP_SKILLS_EXTENSION,
  mcpSkillsSettingOf,
  type McpSkillSource,
  type McpSkillsClientLike,
} from './mcp-skills.ts'
import { ATTR, withSpan } from './tracing.ts'
import type { EventHandler, IMcpServerConfig } from './types.ts'

const isStdioConfig = (
  cfg: IMcpServerConfig,
): cfg is Extract<IMcpServerConfig, { command: string }> => 'command' in cfg && !!cfg.command

const isHttpConfig = (cfg: IMcpServerConfig): cfg is Extract<IMcpServerConfig, { url: string }> =>
  'url' in cfg && !!cfg.url

const CLIENT_VERSION = (packageJson as { version: string }).version

// Provider-side tool-name limit. OpenAI rejects tool names longer than 64
// chars (regex: ^[a-zA-Z0-9_-]{1,64}$); Anthropic and Gemini are at most as
// permissive. We enforce the same cap on the prefixed `serverName__toolName`
// so a single misconfigured server can't poison the whole run with an
// invalid tool name.
const MAX_TOOL_NAME_LEN = 64

// The same providers also reject anything outside [a-zA-Z0-9_-], and MCP names
// are free to contain dots, slashes or spaces. Map them into the allowed
// alphabet; callTool still uses the ORIGINAL name from the server.
const sanitizeName = (s: string): string => s.replace(/[^a-zA-Z0-9_-]/g, '_')

// Sanitizing can collapse two distinct names onto one key ("a.b" and "a/b" both
// become "a_b"). Suffix instead of dropping: a tool the model cannot see is a
// silent capability loss.
const uniqueKey = (base: string, taken: ToolSet): string => {
  if (!taken[base]) {
    return base
  }
  for (let n = 2; n < 100; n++) {
    const suffix = `_${n}`
    const candidate = base.slice(0, MAX_TOOL_NAME_LEN - suffix.length) + suffix
    if (!taken[candidate]) {
      return candidate
    }
  }
  return ''
}

/**
 * Raised for a tool result carrying `isError`. `toJSON` matters: the AI SDK
 * puts the thrown value verbatim on the tool-error part, which ends up in
 * `IStepResult.toolCalls[].output` and therefore in whatever an `IPersistence`
 * serialises — and `JSON.stringify(new Error('boom'))` is `{}`, losing the one
 * piece of information the server sent.
 */
export class McpToolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'McpToolError'
  }

  toJSON(): string {
    return this.message
  }
}

// The subset of the MCP tool descriptor we mount from.
interface IMcpToolDescriptor {
  name: string
  description?: string
  inputSchema: unknown
  outputSchema?: unknown
  annotations?: { readOnlyHint?: boolean }
}

// Default connect + tools/list budget per server.
export const DEFAULT_MCP_CONNECT_TIMEOUT_MS = 30_000
// tools/list pagination cap: a server returning a cursor forever must not
// hang the connect.
export const MAX_TOOL_LIST_PAGES = 100
// `protocol: 'auto' | 'modern'` over stdio: how long the `server/discover`
// probe waits. A 2025 stdio server may never answer a request it does not know
// before `initialize`; the SDK reads that silence as "legacy" - after this long
// (its own default is the request timeout, a minute: past the connect budget).
export const MCP_STDIO_PROBE_TIMEOUT_MS = 5_000
// 2026-07-28: how long the `subscriptions/listen` stream may take to be
// acknowledged before the connect goes on without tool-list change notices.
export const MCP_LISTEN_ACK_TIMEOUT_MS = 10_000
// The longest delay a timer takes (2^31 - 1 ms): the SDK's own request timeout is set to it for
// a 2025 tool call that may ask the user something, whose time is kept by the elicitation
// session instead (it does not count the time a question waits).
const MAX_TIMER_MS = 2_147_483_647

// The run's count of questions asked of the user, kept on the state of the run the HOST started:
// a helper's calls count on the same number.
const elicitationCounter = (state: IRunState | undefined): { count: number } | undefined => {
  if (!state) {
    return undefined
  }
  let root = state
  while (root.spawn?.parent) {
    root = root.spawn.parent
  }
  root.elicitations ??= { count: 0 }
  return root.elicitations
}

/** The SDK's typed error with this code (by name too: a second copy of the SDK is another class). */
const isSdkError = (err: unknown, code: SdkErrorCode): boolean =>
  (err instanceof SdkError || (err instanceof Error && err.name === 'SdkError')) &&
  (err as { code?: unknown }).code === code

/**
 * Every tool of a server, following `nextCursor` (up to MAX_TOOL_LIST_PAGES
 * pages; a repeated cursor ends the walk).
 *
 * Page by page through `client.request`, not `client.listTools()`: called
 * without a cursor, the typed verb of the 2.x SDK walks every page itself,
 * throws past its own page cap, answers without asking when the server did not
 * advertise the tools capability, and fills the cache that switches on the
 * SDK's output-schema check in `callTool` (which this module does itself, see
 * `outputSchemaViolation`). The raw request does none of that.
 */
export const listAllTools = async (
  client: Pick<Client, 'request'>,
  onTruncated?: () => void,
): Promise<IMcpToolDescriptor[]> => {
  const all: IMcpToolDescriptor[] = []
  let cursor: string | undefined
  const seen = new Set<string>()
  for (let page = 0; page < MAX_TOOL_LIST_PAGES; page++) {
    const r = await client.request({
      method: 'tools/list',
      params: cursor ? { cursor } : undefined,
    })
    all.push(...(r.tools as IMcpToolDescriptor[]))
    const next = typeof r.nextCursor === 'string' && r.nextCursor ? r.nextCursor : undefined
    if (!next || seen.has(next)) {
      return all
    }
    seen.add(next)
    cursor = next
  }
  onTruncated?.()
  return all
}

/** The longest compile error repeated in a refusal (the SDK clips at the same length). */
const OUTPUT_SCHEMA_ERROR_MAX_CHARS = 200

/**
 * Why a tool result does not follow the `outputSchema` its tool declared, or
 * `undefined` when it does. The rule and the wording are those of the SDK's
 * `Client.callTool`: a tool with an output schema must answer with
 * `structuredContent`, and that value must validate. An `isError` result is
 * not checked.
 *
 * The check is made here, on a result that was received, instead of inside
 * `callTool`, which throws on a violation and takes the result with it: the
 * call RAN on the server, so its result goes to the model with a note.
 */
export const outputSchemaViolation = (
  toolName: string,
  result: Pick<CallToolResult, 'structuredContent' | 'isError'>,
  validate: JsonSchemaValidator<unknown>,
): string | undefined => {
  if (result.isError === true) {
    return undefined
  }
  if (result.structuredContent === undefined) {
    return `Tool ${toolName} has an output schema but did not return structured content`
  }
  try {
    const checked = validate(result.structuredContent)
    return checked.valid
      ? undefined
      : `Structured content does not match the tool's output schema: ${checked.errorMessage}`
  } catch (err) {
    return `Failed to validate structured content: ${err instanceof Error ? err.message : String(err)}`
  }
}

interface IServerConnect {
  name: string
  client?: Client
  // What the server said in its initialize result ('' when nothing).
  instructions?: string
  // The revision the connection negotiated.
  protocol?: Omit<McpServerProtocol, 'server'>
  listed?: IMcpToolDescriptor[]
  // `skills: true` on a 2026-07-28 connection to a server that offers the extension.
  skills?: { source: McpSkillSource; refresh: () => Promise<void> }
  error?: string
  needsAuthorization?: boolean
}

/**
 * The enterprise-managed provider (`mcp-enterprise-oauth.ts`), recognised by
 * shape so a host's own subclass or a copy from another realm still counts.
 */
type EnterpriseLog = (level: 'info' | 'warn' | 'error', message: string) => void

interface EnterpriseProviderShape {
  extension: string
  authorize: (opts: { fetch?: FetchLike; onLog?: EnterpriseLog }) => Promise<void>
  transportFetch: (base?: FetchLike, log?: EnterpriseLog) => FetchLike
}

const asEnterpriseProvider = (
  provider: OAuthClientProvider,
): EnterpriseProviderShape | undefined => {
  const p = provider as Partial<Record<keyof EnterpriseProviderShape, unknown>>
  return typeof p.extension === 'string' &&
    typeof p.authorize === 'function' &&
    typeof p.transportFetch === 'function'
    ? (provider as unknown as EnterpriseProviderShape)
    : undefined
}

/** Thrown by the refresh-only view when the SDK reaches for a redirect. */
class RefreshOnlyAbort extends Error {}

/**
 * A view of the provider that can renew a token but can never start an
 * interactive authorization.
 *
 * `auth()` has no refresh-only mode: when a refresh fails for a reason it deems
 * recoverable (a 5xx from the token endpoint, a network blip) it falls straight
 * through to a brand-new authorization — issuing a state and a PKCE verifier,
 * overwriting the stored pair, and calling `redirectToAuthorization`. So a
 * 30-second outage at the authorization server would tell an operator to
 * re-authorize a session whose refresh token is perfectly good, and the
 * transport's own `auth()` on the first 401 would then overwrite that state
 * again, leaving the operator with a code the stored pair cannot verify.
 * Blocking the three redirect-path methods aborts the escalation before
 * anything is overwritten.
 */
const refreshOnly = (p: OAuthClientProvider): OAuthClientProvider => ({
  // Must stay truthy: `auth()` reads a missing redirectUrl as "non-interactive
  // grant" and would try to fetch a token without one.
  get redirectUrl() {
    return p.redirectUrl
  },
  get clientMetadata() {
    return p.clientMetadata
  },
  get clientMetadataUrl() {
    return p.clientMetadataUrl
  },
  // The second argument is the authorization server the SDK resolved: a
  // provider that keeps credentials per issuer reads and writes by it.
  clientInformation: (ctx) => p.clientInformation(ctx),
  saveClientInformation: p.saveClientInformation?.bind(p),
  tokens: (ctx) => p.tokens(ctx),
  saveTokens: (t, ctx) => p.saveTokens(t, ctx),
  invalidateCredentials: p.invalidateCredentials?.bind(p),
  addClientAuthentication: p.addClientAuthentication?.bind(p),
  validateResourceURL: p.validateResourceURL?.bind(p),
  // What a refresh request is made of, when the provider says so.
  scopeForRefresh: p.scopeForRefresh?.bind(p),
  dpop: p.dpop?.bind(p),
  codeVerifier: () => p.codeVerifier(),
  state: () => {
    throw new RefreshOnlyAbort()
  },
  saveCodeVerifier: () => {
    throw new RefreshOnlyAbort()
  },
  redirectToAuthorization: () => {
    throw new RefreshOnlyAbort()
  },
})

/**
 * An access token that is already expired produces a guaranteed 401 on the
 * first request. When the provider can tell us so AND we hold a refresh token,
 * renew before connecting: one round-trip saved, and a run doesn't open with a
 * spurious auth failure.
 *
 * Best-effort by design — anything that goes wrong here is left to the
 * transport's own 401 handling, which is the single owner of asking a human to
 * authorize again.
 */
const refreshIfExpired = async (
  provider: OAuthClientProvider,
  serverUrl: string,
  fetchFn: FetchLike | undefined,
  log: (level: 'info' | 'warn' | 'error', message: string) => void,
  name: string,
): Promise<void> => {
  const check = (provider as { isAccessTokenExpired?: () => boolean | Promise<boolean> })
    .isAccessTokenExpired
  if (typeof check !== 'function') {
    return
  }
  if (!(await check.call(provider))) {
    return
  }
  const enterprise = asEnterpriseProvider(provider)
  if (enterprise) {
    // No human step and no refresh token (the ID-JAG replaces it): get the
    // token now. A refusal by the IdP or the authorization server is final -
    // asking again through the 401 path would only repeat the exchange - so it
    // fails this server with the error that names who refused. Only a
    // discovery failure is left to the transport: the server's 401 may say
    // where its metadata lives, or it may need no authorization at all.
    try {
      await enterprise.authorize({ fetch: fetchFn, onLog: log })
    } catch (err) {
      if ((err as { hop?: unknown })?.hop !== 'discovery') {
        throw err
      }
      log('info', `[mcp] ${name}: ${(err as Error).message}; continuing`)
    }
    return
  }
  const tokens = await provider.tokens()
  if (!tokens?.refresh_token) {
    return
  }
  try {
    await auth(refreshOnly(provider), { serverUrl, fetchFn })
  } catch (err) {
    log(
      'info',
      err instanceof RefreshOnlyAbort
        ? `[mcp] ${name}: the stored token could not be refreshed; a new authorization is needed`
        : `[mcp] ${name}: proactive token refresh failed (${(err as Error).message}); continuing`,
    )
  }
}

export interface IConnectedMcp {
  // Live, mutable maps. When a server pushes notifications/tools/list_changed
  // and the agent calls refreshServer(), entries for that server are rewritten
  // in place. Callers should always read through these references rather than
  // caching their own snapshot.
  tools: ToolSet
  catalog: { name: string; description: string; server: string; readOnly?: boolean }[]
  close: () => Promise<void>
  // Per-server connect outcome so the caller can decide whether to fail hard
  // (e.g. when every configured server failed and the agent would otherwise
  // start with zero tools). `needsAuthorization` marks the one failure a host
  // can actually act on: the server wants OAuth and the configured
  // authProvider has no usable token yet.
  results: { name: string; connected: boolean; error?: string; needsAuthorization?: boolean }[]
  // The `instructions` each connected server returned in its initialize
  // result, in declaration order; servers that sent none are absent. Read once
  // per connection: a transport-level reconnect does not change it. Third-party
  // text - render it with renderMcpInstructions, never as the operator's own.
  instructions: McpServerInstructions[]
  // The protocol revision negotiated with each connected server, in
  // declaration order: `2025-…` after the `initialize` handshake (always, for
  // a server without `protocol`), `2026-07-28` when `protocol: 'auto'` or
  // `'modern'` found a server that offers it. Fixed for the life of the
  // connection.
  protocols: McpServerProtocol[]
  // Re-fetch one server's tool list and rewrite its entries in tools/catalog.
  // Throws if the server is not connected.
  refreshServer: (name: string) => Promise<void>
}

// The validator a tool's `outputSchema` is compiled with. Ajv compiles a schema to code
// (`new Function`), which a runtime that forbids code generation from strings refuses - Cloudflare
// Workers (workerd) does, and so does `node --disallow-code-generation-from-strings`: every
// structured tool would then fail as having an invalid outputSchema. There the SDK's code-free
// validator (`@cfworker/json-schema`, what the browser sibling uses; the same dialects) is used
// instead. Asked once per process; Node as it ships keeps Ajv.
let codeGeneration: boolean | undefined
export const codeGenerationAllowed = (): boolean => {
  if (codeGeneration === undefined) {
    try {
      codeGeneration = new Function('return true')() === true
    } catch {
      codeGeneration = false
    }
  }
  return codeGeneration
}

export const newOutputSchemaValidator = (
  canGenerate = codeGenerationAllowed(),
): AjvJsonSchemaValidator | CfWorkerJsonSchemaValidator =>
  canGenerate ? new AjvJsonSchemaValidator() : new CfWorkerJsonSchemaValidator()

export const connectMcpServers = async (
  servers: Record<string, IMcpServerConfig>,
  log: (level: 'info' | 'warn' | 'error', message: string) => void,
  clientName: string,
  outputSanitizer?: (toolName: string, output: unknown) => unknown | Promise<unknown>,
  // Fires when an MCP server pushes notifications/tools/list_changed. The
  // handler MUST NOT mutate tools/catalog directly (a run may be in flight
  // and reading ctx.tools); instead it should schedule a deferred
  // refreshServer() call from a safe quiescent point.
  onToolsChanged?: (server: string) => void,
  // Sanitizes args before they reach the MCP server (and after the executor
  // already sanitized them for event emission - idempotency is documented
  // and required).
  inputSanitizer?: (toolName: string, input: unknown) => unknown | Promise<unknown>,
  options: {
    // Default per-server connect + tools/list budget (a server's own
    // connectTimeoutMs wins). Default 30_000; 0 disables.
    connectTimeoutMs?: number
    // Elicitation: a server may ask the user for input during a tool call, and
    // this callback answers. Without it nothing is declared and nothing is
    // sent that was not sent before (see mcp-elicitation.ts).
    onElicitation?: McpElicitationHandler
    elicitation?: McpElicitationOptions
    // Where the elicitation events of a tool called outside a run go.
    emit?: EventHandler
    // Sampling: a server may ask the model for a completion, with the host's consent each time
    // (mcp-sampling.ts). `model` is asked for the model when a request is approved and the
    // options name none. Without it nothing is declared.
    sampling?: { options: IMcpSamplingOptions; model: () => Promise<LanguageModel> }
  } = {},
): Promise<IConnectedMcp> => {
  // Read first: a setting that is not a usable number is a configuration error.
  const elicitationOptions = resolveMcpElicitationOptions(options.elicitation)
  const elicitationDeps = options.onElicitation
    ? { handler: options.onElicitation, options: elicitationOptions, log }
    : undefined
  // Read first too: caps that are not whole numbers of at least 1 are a configuration error.
  const sampler: IMcpSampler | undefined = options.sampling
    ? createMcpSampler(options.sampling.options, options.sampling.model, log)
    : undefined
  // Per server, the `roots/list` result: checked when the server connects.
  const rootsOf = (name: string): ReturnType<typeof checkMcpRoots> | undefined => {
    const roots = servers[name]?.roots
    return roots === undefined ? undefined : checkMcpRoots(name, roots)
  }
  // Per server, the tool calls in flight: a 2025 request names no call, so it stops the clocks
  // of every call to that server while the host decides.
  const inFlight = new Map<string, Set<IMcpServerRequestScope>>()
  const scopeOf = (name: string): IMcpServerRequestScope => {
    const calls = [...(inFlight.get(name) ?? [])]
    return {
      ...(calls.length === 1 && calls[0]?.tool ? { tool: calls[0].tool } : {}),
      pauses: calls.flatMap((c) => c.pauses),
      ...(calls.length === 1 && calls[0]?.signal ? { signal: calls[0].signal } : {}),
    }
  }
  // A server's request besides elicitation: answered only when offered (`-32601` otherwise).
  const answerServerRequest = async (
    name: string,
    method: string,
    params: unknown,
    scope: IMcpServerRequestScope,
  ): Promise<unknown> => {
    const roots = rootsOf(name)
    if (method === 'roots/list' && roots) {
      return roots
    }
    if (method === 'sampling/createMessage' && sampler) {
      return sampler.answer(name, params, scope)
    }
    throw new McpSamplingError(-32601, 'Method not found')
  }
  const offeredOf = (name: string): string[] =>
    mcpServerRequestMethods(sampler !== undefined, servers[name]?.roots !== undefined)
  // 2026-07-28: the input requests this client offers (sampling, roots) are answered here, and
  // the call sent again with the answers and the server's state; anything else is handed on (an
  // elicitation to its session, which sends our answers with its own on the next leg). A
  // refusal fails the call: nothing is sent again.
  const withOwnAnswers = (
    name: string,
    toolName: string,
    scope: IMcpServerRequestScope,
    send: (retry: Record<string, unknown> | undefined) => Promise<CallToolResult>,
  ): ((retry?: Record<string, unknown>) => Promise<CallToolResult>) => {
    const offered = offeredOf(name)
    let carried: Record<string, unknown> | undefined
    return async (retry) => {
      let next: Record<string, unknown> | undefined = carried
        ? {
            ...retry,
            inputResponses: {
              ...carried,
              ...((retry?.inputResponses as Record<string, unknown> | undefined) ?? {}),
            },
          }
        : retry
      carried = undefined
      for (let round = 0; ; round += 1) {
        const result = await send(next)
        const raw = result as unknown as Record<string, unknown>
        if (raw.resultType !== 'input_required' || offered.length === 0) {
          return result
        }
        const requests = (raw.inputRequests ?? {}) as Record<string, { method?: unknown }>
        const entries = Object.entries(requests)
        const mine = entries.filter(
          ([, e]) => typeof e?.method === 'string' && offered.includes(e.method),
        )
        if (mine.length === 0) {
          return result
        }
        if (round >= MCP_INPUT_REQUIRED_MAX_ROUNDS) {
          throw new McpToolError(mcpInputRequiredMessage(toolName))
        }
        const responses: Record<string, unknown> = {}
        for (const [key, entry] of mine) {
          try {
            responses[key] = await answerServerRequest(
              name,
              entry.method as string,
              (entry as { params?: unknown }).params,
              scope,
            )
          } catch (err) {
            throw new McpToolError(
              `MCP tool "${toolName}" did not finish: the client refused the server's ${String(entry.method)} (${(err as Error).message}). The call was not repeated.`,
            )
          }
        }
        const rest = entries.filter(([key]) => !(key in responses))
        if (rest.length > 0) {
          carried = responses
          return { ...raw, inputRequests: Object.fromEntries(rest) } as unknown as CallToolResult
        }
        next = {
          inputResponses: responses,
          ...(typeof raw.requestState === 'string' ? { requestState: raw.requestState } : {}),
        }
      }
    }
  }
  // One per server, made before its client: the capability it declares is part
  // of the handshake.
  const elicitationSessions = new Map<string, McpElicitationSession>()
  const elicitationSessionOf = (name: string): McpElicitationSession | undefined => {
    if (!elicitationDeps) {
      return undefined
    }
    let session = elicitationSessions.get(name)
    if (!session) {
      session = createMcpElicitationSession(name, elicitationDeps)
      elicitationSessions.set(name, session)
    }
    return session
  }
  const clients = new Map<string, Client>()
  const tools: ToolSet = {}
  const catalog: IConnectedMcp['catalog'] = []
  const results: IConnectedMcp['results'] = []
  const instructions: McpServerInstructions[] = []
  const instructionsOf = new Map<string, string>()
  const protocols: McpServerProtocol[] = []
  // 2026-07-28, with `onToolsChanged`: per server, what keeps its listen stream open
  // (mcp-listen.ts). Stopped before its client is closed, whichever way that happens.
  const listeners = new Map<string, McpListenSupervisor>()
  const stopListening = (name: string): void => {
    listeners.get(name)?.stop()
    listeners.delete(name)
  }
  // server name -> the tool keys it currently owns, so a refresh removes
  // exactly its own entries.
  const mountedKeys = new Map<string, string[]>()
  // server name -> its skills (`skills: true`, 2026-07-28, the server offers the extension).
  const skillCatalogs = new Map<string, NonNullable<IServerConnect['skills']>>()
  // HTTP+SSE (`transport: 'sse'`): per connected server, what opens a dropped stream again
  // (mcp-sse-reconnect.ts), and the listing its tools were mounted from - a reconnection that
  // lists something else is announced as a list change.
  const reconnectors = new Map<string, McpSseReconnector>()
  const mountedListings = new Map<string, string>()
  let closed = false
  const waitMsOf = (name: string): number => {
    const configured = servers[name]?.connectTimeoutMs ?? options.connectTimeoutMs
    return typeof configured === 'number' && Number.isFinite(configured) && configured > 0
      ? configured
      : DEFAULT_MCP_CONNECT_TIMEOUT_MS
  }
  // A drop of the current client's stream; a stale client's (a connect that failed, one already
  // replaced) is nobody's business.
  const onSseDrop = (name: string, client: Client, why: string): void => {
    if (closed || clients.get(name) !== client) {
      return
    }
    reconnectors.get(name)?.dropped(why)
  }
  const reconnectSse = async (name: string): Promise<void> => {
    const next = await openConnection(name, servers[name])
    if (!next.client || !next.listed) {
      throw new Error(next.error ?? 'the connect failed')
    }
    if (closed || reconnectors.get(name)?.state() !== 'reconnecting') {
      // Closed (or given up on) while this attempt was on its way: nobody will use it.
      await next.client.close().catch(() => {})
      throw new Error('the connection is closed')
    }
    clients.set(name, next.client)
    // The mounted names stay as they are; a listing that differs is announced the way a
    // `notifications/tools/list_changed` is, and `refreshServer` mounts it.
    if (JSON.stringify(next.listed) !== mountedListings.get(name)) {
      log('info', `[mcp] ${name}: the reconnected server lists other tools; announced as a change`)
      try {
        onToolsChanged?.(name)
      } catch (err) {
        log(
          'warn',
          `[mcp] ${name}: the tool list change callback failed - ${(err as Error).message}`,
        )
      }
    }
  }
  // The client a request of `name` goes through: for a server over HTTP+SSE, once it is not
  // reconnecting (bounded by the connect deadline; McpSseUnavailableError when it is down or does
  // not come back in time).
  const readyClient = async (
    name: string,
    fallback: Client,
    signal: AbortSignal | undefined,
  ): Promise<Client> => {
    const reconnector = reconnectors.get(name)
    if (!reconnector) {
      return fallback
    }
    await reconnector.ready(waitMsOf(name), signal)
    return clients.get(name) ?? fallback
  }

  const mountServerTools = (name: string, client: Client, listed: IMcpToolDescriptor[]): void => {
    mountedListings.set(name, JSON.stringify(listed))
    const serverPrefix = `${sanitizeName(name)}__`
    // Drop existing entries for this server before re-listing. We mutate in
    // place so external references to `tools` and `catalog` stay valid.
    //
    // Delete the keys this server actually mounted, NOT everything sharing its
    // prefix: sanitizing can make two server names collapse onto one prefix
    // ("a.b" and "a/b"), and one server's prefix can nest inside another's
    // ("a" and "a__b"). A prefix sweep would unmount a DIFFERENT server's
    // tools while leaving its catalogue rows behind.
    for (const k of mountedKeys.get(name) ?? []) {
      delete tools[k]
    }
    for (let i = catalog.length - 1; i >= 0; i--) {
      if (catalog[i].server === name) {
        catalog.splice(i, 1)
      }
    }
    const keys: string[] = []
    // The SDK's own validator (Ajv, dialect by `$schema` - or its code-free one
    // where code generation is off: newOutputSchemaValidator), one per mount: a
    // schema with an `$id` is remembered by the instance that compiled it, so
    // it is never shared between servers nor kept across a refresh.
    let schemaValidator: AjvJsonSchemaValidator | CfWorkerJsonSchemaValidator | undefined

    let mounted = 0
    let skipped = 0
    for (const t of listed) {
      const candidate = serverPrefix + sanitizeName(t.name)
      if (candidate.length > MAX_TOOL_NAME_LEN) {
        log(
          'warn',
          `[mcp] ${name}: tool "${t.name}" prefixed name (${candidate.length} chars) exceeds the ${MAX_TOOL_NAME_LEN}-char limit enforced by major LLM providers; skipping`,
        )
        skipped++
        continue
      }
      const prefixed = uniqueKey(candidate, tools)
      if (!prefixed) {
        log('warn', `[mcp] ${name}: no free name left for tool "${t.name}"; skipping`)
        skipped++
        continue
      }
      if (prefixed !== candidate) {
        log(
          'warn',
          `[mcp] ${name}: tool name "${candidate}" already taken; mounted as "${prefixed}"`,
        )
      }
      const description = t.description ?? ''
      const readOnly = t.annotations?.readOnlyHint === true
      // Compiled on the first call, as the SDK does, and once per mount.
      let outputValidator: JsonSchemaValidator<unknown> | undefined
      const outputValidatorOf = (): JsonSchemaValidator<unknown> | undefined => {
        if (!t.outputSchema || outputValidator) {
          return outputValidator
        }
        try {
          schemaValidator ??= newOutputSchemaValidator()
          outputValidator = schemaValidator.getValidator(t.outputSchema as JsonSchemaType)
        } catch (err) {
          // Before anything is sent, so nothing ran on the server: a schema
          // that cannot be compiled is refused as the SDK refuses it, and never
          // silently skipped.
          const reason = (err instanceof Error ? err.message : String(err)).slice(
            0,
            OUTPUT_SCHEMA_ERROR_MAX_CHARS,
          )
          throw new McpToolError(`Tool '${t.name}' has an invalid outputSchema: ${reason}`)
        }
        return outputValidator
      }
      tools[prefixed] = dynamicTool({
        description,
        inputSchema: jsonSchema(t.inputSchema as Parameters<typeof jsonSchema>[0]),
        execute: async (args, opts) =>
          withSpan(
            'agent.tool_call',
            { [ATTR.TOOL_NAME]: prefixed },
            async (span): Promise<unknown> => {
              let toSend: Record<string, unknown> = (args ?? {}) as Record<string, unknown>
              if (inputSanitizer) {
                try {
                  const sanitized = await inputSanitizer(prefixed, toSend)
                  // The sanitizer can return any shape; coerce non-objects to a
                  // wrapper so the MCP "arguments" field stays a JSON object.
                  toSend =
                    sanitized && typeof sanitized === 'object' && !Array.isArray(sanitized)
                      ? (sanitized as Record<string, unknown>)
                      : { value: sanitized }
                } catch (err) {
                  log(
                    'warn',
                    `[mcp] ${prefixed}: inputSanitizer threw - ${(err as Error).message}; input replaced with placeholder`,
                  )
                  toSend = { _redacted: 'inputSanitizer failed' }
                }
              }
              let validate: JsonSchemaValidator<unknown> | undefined
              let result: CallToolResult
              const elicitation = elicitationSessionOf(name)
              const reconnector = reconnectors.get(name)
              let drops: number | undefined
              // While the host decides on a server's request in this call (sampling), the step's
              // clock stands still.
              const store0 = runContext.getStore()
              const requestScope: IMcpServerRequestScope = {
                tool: prefixed,
                pauses: store0?.state?.clock ? [store0.state.clock.pause] : [],
                ...(opts?.abortSignal ? { signal: opts.abortSignal } : {}),
              }
              const offered = offeredOf(name).length > 0
              if (offered) {
                const calls = inFlight.get(name) ?? new Set()
                calls.add(requestScope)
                inFlight.set(name, calls)
              }
              try {
                validate = outputValidatorOf()
                // HTTP+SSE: wait while the server reconnects; a drop while this call is in
                // flight fails it - never sent again.
                const current = await readyClient(name, client, opts?.abortSignal)
                drops = reconnector?.drops()
                const modernEra = (current.getProtocolEra() ?? 'legacy') === 'modern'
                const callTool = (
                  retry: Record<string, unknown> | undefined,
                  extra: { signal?: AbortSignal; timeout?: number; allowInputRequired?: boolean },
                ) =>
                  current.request(
                    {
                      method: 'tools/call',
                      params: { name: t.name, arguments: toSend, ...retry },
                    },
                    extra,
                  ) as Promise<CallToolResult>
                // `client.request`, not `client.callTool`: the typed verb also
                // checks the result against the tool's outputSchema and throws
                // when it does not fit - taking with it a result that DID
                // arrive. The request is the same on the wire, in both eras:
                // on 2026-07-28 the transport derives `Mcp-Method` and
                // `Mcp-Name` from the message itself, whoever built it. Only
                // the `Mcp-Param-*` headers are the typed verb's own - a
                // mirror of arguments a tool marked with `x-mcp-header`, for
                // intermediaries; this client does not send them.
                if (elicitation) {
                  // The server may ask the user something during this call
                  // (`onElicitation`). The session answers - on the 2025
                  // revisions a request of the server's own, on 2026-07-28 an
                  // `input_required` result followed by the same call sent
                  // again with the answers and the server's state - and keeps
                  // the caps; see mcp-elicitation.ts.
                  const store = runContext.getStore()
                  const emit = store?.emit ?? options.emit
                  const step = store?.currentStep
                  const scope = store?.state?.spawn
                  const run = elicitationCounter(store?.state)
                  const era = current.getProtocolEra() ?? 'legacy'
                  const info: McpElicitationCallInfo = {
                    tool: prefixed,
                    toolName: t.name,
                    ...(opts?.abortSignal ? { signal: opts.abortSignal } : {}),
                    ...(emit
                      ? {
                          emit: (event: McpElicitationEvent) =>
                            emit(
                              event.type === 'mcp.elicitation-requested' && step
                                ? { ...event, step }
                                : event,
                            ),
                        }
                      : {}),
                    ...(store?.runId ? { runId: store.runId } : {}),
                    // A call made by a helper the model started says so: it may
                    // ask the user only when the host allowed that.
                    ...(scope?.id ? { subagent: { id: scope.id, depth: scope.depth } } : {}),
                    ...(run ? { run } : {}),
                    // While the user is asked, the step's time limit does not run.
                    ...(store?.state?.clock ? { pause: store.state.clock.pause } : {}),
                  }
                  // Sampling / roots in the same call (2026-07-28) are answered on the way, by
                  // one driver for the whole call: its answers ride with the session's.
                  let legExtra: Parameters<typeof callTool>[1] = {}
                  const own =
                    modernEra && offered
                      ? withOwnAnswers(name, t.name, requestScope, (r) => callTool(r, legExtra))
                      : undefined
                  result = await elicitation.call(era, info, (leg) => {
                    legExtra = {
                      ...(leg.signal ? { signal: leg.signal } : {}),
                      ...(leg.ownTimeout ? { timeout: MAX_TIMER_MS } : {}),
                      // Hand an `input_required` result back instead of
                      // failing on it: the session answers it.
                      ...(era === 'modern' ? { allowInputRequired: true } : {}),
                    }
                    const retry = leg.retry as Record<string, unknown> | undefined
                    return own ? own(retry) : callTool(retry, legExtra)
                  })
                } else if (modernEra && offered) {
                  const extra = {
                    ...(opts?.abortSignal ? { signal: opts.abortSignal } : {}),
                    allowInputRequired: true,
                  }
                  result = await withOwnAnswers(name, t.name, requestScope, (r) =>
                    callTool(r, extra),
                  )()
                  // Something this client does not offer (an elicitation without
                  // `onElicitation`): the call is not repeated.
                  if ((result as { resultType?: unknown }).resultType === 'input_required') {
                    throw new McpToolError(mcpInputRequiredMessage(t.name))
                  }
                } else {
                  result = await current.request(
                    { method: 'tools/call', params: { name: t.name, arguments: toSend } },
                    opts?.abortSignal ? { signal: opts.abortSignal } : undefined,
                  )
                }
              } catch (err) {
                // The request itself failed (transport, protocol, abort), or
                // was never sent: there is no result. The AI SDK records the
                // throw as a failed call.
                span.setAttribute(ATTR.TOOL_OK, false)
                if (reconnector && drops !== undefined && reconnector.drops() !== drops) {
                  throw new McpSseUnavailableError(name, 'dropped', { tool: t.name })
                }
                // 2026-07-28: the server answered `input_required` (it wants
                // the user asked something, or the call sent again with a
                // state). Not supported here, and the call is not repeated.
                if (isSdkError(err, SdkErrorCode.UnsupportedResultType)) {
                  throw new McpToolError(mcpInputRequiredMessage(t.name))
                }
                // A question of this call was answered without the host
                // deciding (a guard, a cap, a timeout, a failed handler): the
                // call fails with the reason, and was not sent again.
                if (err instanceof McpElicitationError) {
                  throw new McpToolError(err.message)
                }
                throw err
              } finally {
                inFlight.get(name)?.delete(requestScope)
              }
              // A result arrived. When it does not follow the tool's
              // outputSchema (no structuredContent, or one that does not
              // match) it is passed on with a note rather than reported as a
              // failure - a tool the model is told failed is a tool it calls
              // again, and this one may write.
              let schemaNote: string | undefined
              const violation = validate && outputSchemaViolation(t.name, result, validate)
              if (violation) {
                schemaNote = outputSchemaNote(t.name, violation)
                log(
                  'warn',
                  `[mcp] ${prefixed}: result does not follow the declared outputSchema - ${violation}; passed on with a note`,
                )
              }
              // outputSanitizer runs BEFORE flattenContent so the user can
              // redact the raw MCP content (including image/audio base64 data
              // that would otherwise be spilled to disk before sanitisation).
              // Caller wanting post-spill redaction can sanitise the file path
              // they receive in the model-facing output - this order favors
              // privacy by default.
              // An MCP failure is a NORMAL response carrying isError, not a
              // transport error. It has to end in a throw so the AI SDK records
              // a failed tool call (ok: false) instead of feeding the error
              // text to the model as a successful result — which is also what
              // keeps replanAfter: 'failure' able to see it. Read the flag
              // before sanitisation, so a sanitizer that throws cannot turn a
              // failure back into a success.
              const isError = result.isError === true
              // structuredContent is read for a successful result only: an
              // error keeps reaching the model as the text it always was.
              let structured: unknown =
                !isError && isStructuredContent(result.structuredContent)
                  ? result.structuredContent
                  : undefined
              // A server that returns structured content also sends it
              // serialized as text (the specification's backwards-compatible
              // form); the model must not get the same data twice.
              let raw: unknown =
                structured === undefined
                  ? result.content
                  : dropStructuredDuplicates(result.content, structured)
              if (outputSanitizer) {
                try {
                  // The structured value is model-facing output too: it goes
                  // through the sanitizer in a call of its own (an object, not
                  // the content array), or it would be a way around redaction.
                  if (structured === undefined || !(Array.isArray(raw) && raw.length === 0)) {
                    raw = await outputSanitizer(prefixed, raw)
                  }
                  if (structured !== undefined) {
                    structured = await outputSanitizer(prefixed, structured)
                  }
                } catch (err) {
                  log(
                    'warn',
                    `[mcp] ${prefixed}: outputSanitizer threw - ${(err as Error).message}; output replaced with placeholder`,
                  )
                  span.setAttribute(ATTR.TOOL_OK, false)
                  if (isError) {
                    throw new McpToolError('[output redacted: sanitizer failed]')
                  }
                  return '[output redacted: sanitizer failed]'
                }
              }
              const flat = await flattenContent(raw, {
                toolName: prefixed,
                // Resolved per-call so concurrent runs spill into their own
                // per-runId subdirs. undefined when called outside of a run
                // (defensive; in practice every tool call sits inside runAgentLoop).
                // Failed calls never spill: the files would be orphaned, since
                // the model only ever sees the thrown message.
                sandboxDir: isError ? undefined : getCurrentRunSandbox(),
              })
              if (isError) {
                span.setAttribute(ATTR.TOOL_OK, false)
                const text = typeof flat === 'string' ? flat : JSON.stringify(flat)
                throw new McpToolError(
                  text && text !== '[]'
                    ? text
                    : `MCP tool "${t.name}" reported an error with no content`,
                )
              }
              span.setAttribute(ATTR.TOOL_OK, true)
              return withStructuredContent(flat, structured, schemaNote)
            },
          ),
      })
      if (readOnly) {
        markReadOnly(tools[prefixed])
      }
      // Which server the tool came from, and that server's instructions: the
      // agent shows the notes of the servers whose tools it actually mounts.
      markMcpTool(tools[prefixed], name, instructionsOf.get(name))
      // And its skills (`skills: true`): they come with its tools, like its instructions.
      const skillSource = skillCatalogs.get(name)?.source
      if (skillSource) {
        markMcpSkills(tools[prefixed], skillSource)
      }
      catalog.push({ name: prefixed, description, server: name, readOnly })
      keys.push(prefixed)
      mounted++
    }
    mountedKeys.set(name, keys)
    if (skipped > 0) {
      log('info', `[mcp] ${name}: ${mounted} tools mounted, ${skipped} skipped (length cap)`)
    } else {
      log('info', `[mcp] ${name}: ${mounted} tools mounted`)
    }
  }

  const listServerTools = (name: string, client: Client): Promise<IMcpToolDescriptor[]> =>
    listAllTools(client, () =>
      log(
        'warn',
        `[mcp] ${name}: tools/list still paginating after ${MAX_TOOL_LIST_PAGES} pages; the rest is ignored`,
      ),
    )

  const registerServerTools = async (name: string, client: Client): Promise<void> => {
    mountServerTools(name, client, await listServerTools(name, client))
  }

  const openConnection = async (name: string, cfg: IMcpServerConfig): Promise<IServerConnect> => {
    const configured = cfg.connectTimeoutMs ?? options.connectTimeoutMs
    const timeoutMs =
      typeof configured === 'number' && Number.isFinite(configured) && configured >= 0
        ? configured
        : DEFAULT_MCP_CONNECT_TIMEOUT_MS
    // `client` is shared with the watchdog below: a connect that times out
    // closes whatever client it got as far as creating, and an attempt that
    // completes AFTER the timeout closes its own client instead of mounting.
    let client: Client | undefined
    let timedOut = false
    const attempt = connectOnce(
      name,
      cfg,
      (c) => {
        client = c
      },
      () => timedOut,
      timeoutMs,
    )
    try {
      return await (timeoutMs > 0
        ? withConnectTimeout(attempt, timeoutMs, () => {
            timedOut = true
          })
        : attempt)
    } catch (err) {
      // The client may be live even though we ended up here (listTools failing
      // after a successful connect, or the watchdog firing). Close it, or the
      // transport - an SSE stream or a spawned child process - outlives the
      // failed connect.
      stopListening(name)
      if (client) {
        await (client as Client).close().catch(() => {})
      }
      let message = timedOut ? `connect timed out after ${timeoutMs}ms` : (err as Error).message
      // `protocol: 'modern'` against a server that did not offer the revision:
      // the SDK's sentence, plus which option to turn.
      if (
        !timedOut &&
        cfg.protocol === 'modern' &&
        isSdkError(err, SdkErrorCode.EraNegotiationFailed)
      ) {
        message = `${message} - ${MCP_MODERN_REFUSED_HINT}`
      }
      const needsAuthorization = !timedOut && err instanceof UnauthorizedError
      log(
        'error',
        needsAuthorization
          ? `[mcp] ${name}: authorization required - complete the OAuth flow and reconnect`
          : `[mcp] ${name}: failed to connect - ${message}`,
      )
      return { name, error: message, needsAuthorization }
    }
  }

  // 2026-07-28: ask the server for tool-list change notices, and ask again while the connection
  // is open (mcp-listen.ts: backoff, final errors, the re-list once a stream is back). Best effort
  // - a server that does not announce them, or a stream that cannot be opened, leaves a
  // connection whose tools still work; `refreshServer` still re-lists.
  const listenForToolChanges = async (
    name: string,
    client: Client,
    announce: () => void,
    skills: boolean,
  ): Promise<void> => {
    if (!client.getServerCapabilities()?.tools?.listChanged) {
      log('info', `[mcp] ${name}: the server does not announce tool list changes`)
      return
    }
    // `skills: true`: a change of the server's skills comes as a resource list change (the
    // extension is built on resources), on the same stream.
    const resources = skills && client.getServerCapabilities()?.resources?.listChanged === true
    const listener = createMcpListenSupervisor({
      server: name,
      listen: (signal) =>
        client.listen(
          { toolsListChanged: true, ...(resources ? { resourcesListChanged: true } : {}) },
          { timeout: MCP_LISTEN_ACK_TIMEOUT_MS, signal },
        ),
      log,
      // Changes made while no stream was open: the path a notice takes, so the caller sees what a
      // notice causes.
      onResubscribed: announce,
    })
    listeners.set(name, listener)
    await listener.start()
  }

  const connectOnce = async (
    name: string,
    cfg: IMcpServerConfig,
    onClient: (client: Client) => void,
    isTimedOut: () => boolean,
    timeoutMs: number,
  ): Promise<IServerConnect> => {
    // Read first: a `protocol` that is none of the three names is a
    // configuration error, said before anything is started.
    const mode = mcpProtocolMode(cfg.protocol, name)
    const httpTransport = isHttpConfig(cfg)
      ? mcpHttpTransportOf(cfg.transport, mode, name)
      : 'streamable-http'
    let client: Client | undefined
    const bail = async (): Promise<void> => {
      if (isTimedOut()) {
        await client?.close().catch(() => {})
        throw new Error('connect timed out')
      }
    }
    try {
      let transport: Transport
      if (isStdioConfig(cfg)) {
        // stdio: spawn the configured executable; the SDK pipes JSON-RPC
        // over the child's stdin/stdout.
        //
        // Env merge: the SDK replaces (does NOT merge) when `env` is given,
        // which means a user passing { DEBUG: '1' } loses PATH, HOME, etc.
        // and the child can't find binaries on PATH. We merge here on top
        // of getDefaultEnvironment() (the safe inheritance subset) so user
        // additions are additive, not replacing.
        const mergedEnv = cfg.env ? { ...getDefaultEnvironment(), ...cfg.env } : undefined
        transport = new StdioClientTransport({
          command: cfg.command,
          args: cfg.args,
          env: mergedEnv,
          cwd: cfg.cwd,
        })
      } else if (isHttpConfig(cfg)) {
        if (cfg.headers && cfg.getHeaders) {
          throw new Error(`MCP server "${name}": specify either headers or getHeaders, not both`)
        }
        const headers = cfg.getHeaders ? await cfg.getHeaders() : cfg.headers
        if (cfg.authProvider) {
          if (headers && 'Authorization' in headers) {
            log(
              'warn',
              `[mcp] ${name}: an explicit Authorization header shadows the OAuth token from authProvider`,
            )
          }
          // The provider guards its own serverUrl, but the transport talks to
          // cfg.url — guard that too, or a config pairing an https provider
          // with an http endpoint posts bearer tokens in cleartext.
          assertSecureOAuthUrl(cfg.url, `MCP server "${name}"`)
          await refreshIfExpired(cfg.authProvider, cfg.url, cfg.fetch, log, name)
        }
        // The enterprise provider reports a refused grant itself: a short typed error for the
        // caller, the server's words (redacted) to the log. Both transports.
        const transportFetch =
          (cfg.authProvider &&
            asEnterpriseProvider(cfg.authProvider)?.transportFetch(cfg.fetch, log)) ||
          cfg.fetch
        // The deprecated HTTP+SSE transport (2024-11-05): the same headers, OAuth and fetch;
        // the stream's own GET carries the headers too (`eventSourceInit` is built from
        // `requestInit` by the SDK). The SDK's SSE transport has no `onInsufficientScope`: a
        // 403 `insufficient_scope` fails the call, never a new authorization.
        transport =
          httpTransport === 'sse'
            ? new SSEClientTransport(new URL(cfg.url), {
                requestInit: headers ? { headers } : undefined,
                authProvider: cfg.authProvider,
                fetch: transportFetch,
              })
            : new StreamableHTTPClientTransport(new URL(cfg.url), {
                requestInit: headers ? { headers } : undefined,
                // With an authProvider the SDK attaches the access token, refreshes
                // it on a 401 and retries the request - the one thing a static
                // header can never do.
                authProvider: cfg.authProvider,
                // A 403 `insufficient_scope` in the middle of a session. A provider
                // without a human step (no `redirectUrl`: the enterprise one, client
                // credentials) may ask again for the wider scope, once per request -
                // the SDK's cap. One WITH a human step never does: the SDK would
                // skip the refresh and start a new authorization from inside a tool
                // call, replacing the stored state and PKCE verifier each time the
                // model tried the tool again. The call fails with the scope the
                // server asked for, and the host decides.
                onInsufficientScope: cfg.authProvider?.redirectUrl ? 'throw' : 'reauthorize',
                fetch: transportFetch,
                // Built-in reconnect for transient SSE drops. Defaults are conservative;
                // production deployments should tune via direct transport access if needed.
                reconnectionOptions: {
                  maxReconnectionDelay: MCP_SSE_RECONNECTION_DEFAULTS.maxReconnectionDelay,
                  initialReconnectionDelay: MCP_SSE_RECONNECTION_DEFAULTS.initialReconnectionDelay,
                  reconnectionDelayGrowFactor:
                    MCP_SSE_RECONNECTION_DEFAULTS.reconnectionDelayGrowFactor,
                  maxRetries: MCP_SSE_RECONNECTION_DEFAULTS.maxRetries,
                  ...cfg.reconnection,
                },
              })
      } else {
        throw new Error(
          `MCP server "${name}": config must specify either { url } (HTTP) or { command } (stdio)`,
        )
      }
      // 'auto' asks a question a 2025 server answers with an HTTP error: that
      // answer is the expected "no", not a fault of the connection.
      let probing = mode === 'auto'
      // HTTP+SSE: once connected, an error of the GET stream is the stream gone - and the
      // session with it (mcp-sse-reconnect.ts). The connector is told first (it counts the
      // drop), then the transport is closed: the SDK's EventSource would otherwise open a stream
      // of its own, a new session nobody initialized, and every request in flight would wait for
      // an answer that cannot come. Closing fails them at once.
      let connected = false
      const sseTransport = transport
      transport.onerror = (err) => {
        if (connected && httpTransport === 'sse' && SseError.isInstance(err)) {
          connected = false
          if (client) {
            onSseDrop(name, client, err.message)
          }
          void sseTransport.close().catch(() => {})
          return
        }
        if (probing) {
          log('info', `[mcp] ${name}: version probe (server/discover) - ${err.message}`)
        } else {
          log('warn', `[mcp] ${name}: transport error - ${err.message}`)
        }
      }
      transport.onclose = () => log('warn', `[mcp] ${name}: transport closed`)

      await bail()
      const enterprise =
        isHttpConfig(cfg) && cfg.authProvider ? asEnterpriseProvider(cfg.authProvider) : undefined
      // Without `protocol` (or with 'legacy') nothing is added here: the
      // client is built with exactly the options it always had.
      const negotiation = mcpVersionNegotiation(
        mode,
        // Over stdio a silent server is a 2025 one, after this long.
        isStdioConfig(cfg)
          ? Math.min(MCP_STDIO_PROBE_TIMEOUT_MS, timeoutMs > 0 ? timeoutMs / 2 : Infinity)
          : undefined,
      )
      // Only with `onElicitation`: without a handler no capability is declared,
      // and a server cannot ask.
      const elicitation = elicitationSessionOf(name)
      // Sampling only with `mcpSampling`, roots only with the server's `roots` (checked here,
      // before anything is sent: a root that is not a local file URI fails the server).
      const roots = rootsOf(name)
      const offersSampling = sampler !== undefined
      // `skills: true` (experimental): the Skills extension is written against 2026-07-28, so
      // it is declared only where that revision may be spoken; never on a 'legacy' connection.
      const skillsSetting = mcpSkillsSettingOf(cfg.skills, name)
      const skillsWanted = skillsSetting.on && mode !== 'legacy'
      if (skillsSetting.on && mode === 'legacy') {
        log(
          'warn',
          `[mcp] ${name}: skills: true needs protocol 'auto' or 'modern' (the Skills extension is written against 2026-07-28); no skills are requested`,
        )
      }
      const clientOptions: ClientOptions | undefined =
        enterprise || negotiation || elicitation || skillsWanted || offersSampling || roots
          ? {
              // An extension is opt-in: it is declared only by the client that uses it.
              ...(enterprise || elicitation || skillsWanted || offersSampling || roots
                ? {
                    capabilities: {
                      ...(enterprise || skillsWanted
                        ? {
                            extensions: {
                              ...(enterprise ? { [enterprise.extension]: {} } : {}),
                              ...(skillsWanted ? { [MCP_SKILLS_EXTENSION]: {} } : {}),
                            },
                          }
                        : {}),
                      ...(elicitation ? { elicitation: elicitation.capability } : {}),
                      ...(offersSampling ? { sampling: {} } : {}),
                      ...(roots ? { roots: {} } : {}),
                    },
                  }
                : {}),
              ...(negotiation
                ? {
                    versionNegotiation: negotiation,
                    // 2026-07-28: an `input_required` result is NOT answered and
                    // the call is NOT sent again by the SDK (its default would
                    // try both). Without `onElicitation` it fails the tool call;
                    // with it, `execute` answers it through the session, which
                    // keeps the caps the SDK's own loop does not have.
                    inputRequired: { autoFulfill: false },
                  }
                : {}),
            }
          : undefined
      client = new Client({ name: clientName, version: CLIENT_VERSION }, clientOptions)
      if (elicitation) {
        // 2025 revisions: the server's question is a request of its own. (On
        // 2026-07-28 the SDK drops inbound requests; the question is then the
        // tool call's `input_required` result.)
        client.setRequestHandler('elicitation/create', (request) =>
          elicitation.onRequest(request.params),
        )
      }
      // 2025 revisions: sampling and roots are requests of the server's own too (on 2026-07-28
      // `input_required` entries, answered in `execute`). A refusal is the JSON-RPC error.
      const asProtocolError = async (answer: () => Promise<unknown>) => {
        try {
          return (await answer()) as never
        } catch (err) {
          throw err instanceof McpSamplingError
            ? new ProtocolError(err.code, err.message)
            : new ProtocolError(-32603, 'the client could not answer')
        }
      }
      if (offersSampling) {
        client.setRequestHandler('sampling/createMessage', (request) =>
          asProtocolError(() =>
            answerServerRequest(name, 'sampling/createMessage', request.params, scopeOf(name)),
          ),
        )
      }
      if (roots) {
        client.setRequestHandler('roots/list', () => asProtocolError(async () => roots))
      }
      onClient(client)
      await client.connect(transport)
      probing = false
      connected = true
      await bail()
      const era = client.getProtocolEra() ?? 'legacy'
      const version = client.getNegotiatedProtocolVersion() ?? ''
      if (mode !== 'legacy') {
        log(
          'info',
          `[mcp] ${name}: protocol ${version} (${era === 'modern' ? 'modern: stateless, no session' : 'legacy: the initialize handshake'}; configured '${mode}')`,
        )
      }

      // `skills: true`: only on 2026-07-28 (the revision the extension is written against), and
      // only from a server that declares it. Listed here; nothing of a skill is read yet.
      let skills: IServerConnect['skills']
      if (skillsWanted) {
        if (era !== 'modern') {
          log(
            'info',
            `[mcp] ${name}: skills: true, but the connection uses ${version} - the Skills extension needs 2026-07-28; no skills`,
          )
        } else {
          const skillsClient = new SkillsClient(client, { skipInvalid: true })
          if (!skillsClient.supported) {
            log('info', `[mcp] ${name}: the server does not offer skills (${MCP_SKILLS_EXTENSION})`)
          } else {
            // A directory read that shows a skill changed on the server (`directoryRead`) asks
            // for the same deferred refresh a resource list change does: between runs.
            skills = createMcpSkillCatalog(
              name,
              skillsClient as unknown as McpSkillsClientLike,
              (level, message) => log(level, message),
              {
                ...(skillsSetting.consent ? { consent: skillsSetting.consent } : {}),
                ...(skillsSetting.dynamic ? { dynamic: true } : {}),
                ...(onToolsChanged ? { onChanged: () => onToolsChanged(name) } : {}),
              },
            )
            await skills.refresh()
            await bail()
          }
        }
      }

      // Subscribe BEFORE the first list call: a server that mutates its tool
      // set during init would otherwise lose the notification in the small
      // window between connect() and listTools().
      if (onToolsChanged) {
        const announce = (): void => onToolsChanged(name)
        client.setNotificationHandler('notifications/tools/list_changed', announce)
        // A change of the server's skills is a resource list change: the refresh re-lists both.
        if (skills) {
          client.setNotificationHandler('notifications/resources/list_changed', announce)
        }
        // 2026-07-28 has no stream a server may write to unasked: the notice
        // above arrives only on a `subscriptions/listen` stream the client
        // opens, and opens again when it ends. (The 2025 revisions send it on
        // the GET stream the transport opens, and resumes, by itself.)
        if (era === 'modern') {
          await listenForToolChanges(name, client, announce, Boolean(skills))
          await bail()
        }
      }

      const listed = await listServerTools(name, client)
      await bail()
      // Read once, here: the text is fixed for the life of this connection.
      return {
        name,
        client,
        listed,
        instructions: cleanMcpInstructions(client.getInstructions()),
        protocol: { version, era },
        ...(skills ? { skills } : {}),
      }
    } catch (err) {
      stopListening(name)
      if (client) {
        await client.close().catch(() => {})
      }
      throw err
    }
  }

  // Servers connect concurrently (a slow or hanging server no longer delays
  // every server after it), but mount in declaration order so the resulting
  // tool set and catalogue stay deterministic.
  const opened = await Promise.all(
    Object.entries(servers).map(([name, cfg]) => openConnection(name, cfg)),
  )

  for (const server of opened) {
    if (!server.client || !server.listed) {
      results.push({
        name: server.name,
        connected: false,
        error: server.error,
        ...(server.needsAuthorization ? { needsAuthorization: true } : {}),
      })
      continue
    }
    clients.set(server.name, server.client)
    if (server.instructions) {
      log(
        'info',
        `[mcp] ${server.name}: the server sent instructions (${server.instructions.length} chars)`,
      )
      instructions.push({ server: server.name, instructions: server.instructions })
      instructionsOf.set(server.name, server.instructions)
    }
    if (server.protocol) {
      protocols.push({ server: server.name, ...server.protocol })
    }
    if (server.skills) {
      skillCatalogs.set(server.name, server.skills)
    }
    mountServerTools(server.name, server.client, server.listed)
    const cfg = servers[server.name]
    if (isHttpConfig(cfg) && cfg.transport === 'sse') {
      reconnectors.set(
        server.name,
        createMcpSseReconnector({
          server: server.name,
          options: mcpSseReconnectionOf(cfg.reconnection),
          reconnect: () => reconnectSse(server.name),
          log,
        }),
      )
    }
    results.push({ name: server.name, connected: true })
  }

  return {
    tools,
    catalog,
    results,
    instructions,
    protocols,
    close: async () => {
      closed = true
      // The listen streams and the HTTP+SSE reconnections first: a pending retry or an attempt
      // in flight must not outlive (or be logged against) a client that is going away.
      for (const reconnector of reconnectors.values()) {
        reconnector.stop()
      }
      for (const name of [...listeners.keys()]) {
        stopListening(name)
      }
      await Promise.allSettled([...clients.values()].map((c) => c.close()))
    },
    refreshServer: async (name: string) => {
      const held = clients.get(name)
      if (!held) {
        throw new Error(`MCP server "${name}" is not connected`)
      }
      const client = await readyClient(name, held, undefined)
      // Its skills too (`skills: true`): a change of them reaches here the way a tool change does.
      await skillCatalogs.get(name)?.refresh()
      await registerServerTools(name, client)
    },
  }
}

// Race a connect attempt against a watchdog. The attempt keeps running in
// the background after a timeout (its own checks close the client), so its
// eventual rejection is swallowed here.
const withConnectTimeout = <T>(
  attempt: Promise<T>,
  timeoutMs: number,
  onTimeout: () => void,
): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      onTimeout()
      reject(new Error(`connect timed out after ${timeoutMs}ms`))
    }, timeoutMs)
    attempt.then(
      (v) => {
        clearTimeout(timer)
        resolve(v)
      },
      (err: unknown) => {
        clearTimeout(timer)
        reject(err)
      },
    )
  })

// Map common MCP mimeTypes to file extensions. Falls back to a generic
// extension keyed by the part kind so the file at least carries a hint for
// downstream tools.
const FALLBACK_EXT = { image: '.bin', audio: '.bin', resource: '.bin' } as const

const extFromMime = (mime: string | undefined, kind: keyof typeof FALLBACK_EXT): string => {
  if (!mime) {
    return FALLBACK_EXT[kind]
  }
  const slash = mime.indexOf('/')
  const sub = slash >= 0 ? mime.slice(slash + 1) : mime
  const cleaned = sub.split(';')[0].trim().toLowerCase()
  if (!cleaned || /[^a-z0-9.+-]/.test(cleaned)) {
    return FALLBACK_EXT[kind]
  }
  // Common subtypes carry vendor prefixes (e.g. "vnd.openxmlformats..."); we
  // keep the simple short form for the popular ones, fallback to the cleaned
  // subtype for the rest.
  const map: Record<string, string> = {
    jpeg: '.jpg',
    jpg: '.jpg',
    png: '.png',
    gif: '.gif',
    webp: '.webp',
    svg: '.svg',
    'svg+xml': '.svg',
    mp3: '.mp3',
    mpeg: '.mp3',
    wav: '.wav',
    'x-wav': '.wav',
    ogg: '.ogg',
    pdf: '.pdf',
    json: '.json',
    plain: '.txt',
    html: '.html',
    csv: '.csv',
  }
  return map[cleaned] ?? `.${cleaned.replace(/\+/g, '-')}`
}

const SAFE_NAME = /[^a-zA-Z0-9_-]/g

interface ISpilledRef {
  type: 'file'
  kind: 'image' | 'audio' | 'resource'
  path: string
  mimeType?: string
  bytes: number
  uri?: string
}

const spillBase64 = async (
  data: string,
  mimeType: string | undefined,
  kind: ISpilledRef['kind'],
  toolName: string,
  sandboxDir: string,
  ensureDir: () => Promise<void>,
): Promise<ISpilledRef> => {
  await ensureDir()
  const ext = extFromMime(mimeType, kind)
  const safe = toolName.replace(SAFE_NAME, '_').slice(0, 32) || 'tool'
  const id = randomUUID().slice(0, 8)
  const fullPath = path.join(sandboxDir, `${kind}-${safe}-${id}${ext}`)
  const buf = Buffer.from(data, 'base64')
  await writeFile(fullPath, buf)
  return { type: 'file', kind, path: fullPath, mimeType, bytes: buf.byteLength }
}

// Async because spilling binary parts to the sandbox involves disk I/O. Pure
// text content (the common case) returns synchronously-computed values via a
// resolved promise, so the await cost is negligible.
//
// Unknown / non-binary parts pass through unchanged: the previous behavior
// (text concatenation when ALL parts are text, otherwise array of unwrapped
// strings + raw objects) is preserved bit-for-bit.
export const flattenContent = async (
  content: unknown,
  context?: { toolName: string; sandboxDir?: string },
): Promise<unknown> => {
  if (!Array.isArray(content)) {
    return content
  }
  const parts = content as Array<Record<string, unknown>>
  const allText =
    parts.length > 0 && parts.every((p) => p?.type === 'text' && typeof p.text === 'string')
  if (allText) {
    return parts.map((p) => p.text as string).join('\n')
  }
  const sandboxDir = context?.sandboxDir
  const toolName = context?.toolName ?? 'tool'
  // mkdir-once: when a tool result has many binary parts, spillBase64 used
  // to mkdir() per part. Cache a single mkdir promise per flattenContent
  // call so we make at most one syscall regardless of part count.
  let mkdirOnce: Promise<void> | undefined
  const ensureDir = (): Promise<void> => {
    if (!sandboxDir) {
      return Promise.resolve()
    }
    if (!mkdirOnce) {
      mkdirOnce = mkdir(sandboxDir, { recursive: true }).then(() => undefined)
    }
    return mkdirOnce
  }
  const out: unknown[] = []
  for (const p of parts) {
    if (p?.type === 'text' && typeof p.text === 'string') {
      out.push(p.text)
      continue
    }
    if (sandboxDir && (p?.type === 'image' || p?.type === 'audio') && typeof p.data === 'string') {
      const ref = await spillBase64(
        p.data,
        typeof p.mimeType === 'string' ? p.mimeType : undefined,
        p.type as 'image' | 'audio',
        toolName,
        sandboxDir,
        ensureDir,
      )
      out.push(ref)
      continue
    }
    if (sandboxDir && p?.type === 'resource' && p.resource && typeof p.resource === 'object') {
      const r = p.resource as { blob?: unknown; text?: unknown; mimeType?: unknown; uri?: unknown }
      if (typeof r.blob === 'string') {
        const ref = await spillBase64(
          r.blob,
          typeof r.mimeType === 'string' ? r.mimeType : undefined,
          'resource',
          toolName,
          sandboxDir,
          ensureDir,
        )
        if (typeof r.uri === 'string') {
          ref.uri = r.uri
        }
        out.push(ref)
        continue
      }
      if (typeof r.text === 'string') {
        out.push(r.text)
        continue
      }
    }
    out.push(p)
  }
  return out
}

export const filterTools = (
  tools: ToolSet,
  catalog: IConnectedMcp['catalog'],
  available?: string[],
  excluded?: string[],
  log?: (level: 'info' | 'warn' | 'error', message: string) => void,
): { tools: ToolSet; catalog: IConnectedMcp['catalog'] } => {
  // Catalogue names are sanitized ("my.docs__files.read" mounts as
  // "my_docs__files_read"), so raw configured names would silently match
  // nothing: an allowlist would yield zero tools, and — worse — a denylist
  // would stop denying. Compare on the sanitized form, and say so when an
  // entry matches nothing at all.
  const allow = available?.length ? new Set(available.map(sanitizeName)) : null
  const deny = excluded?.length ? new Set(excluded.map(sanitizeName)) : null
  const matched = new Set<string>()

  const result: ToolSet = {}
  const filteredCatalog: IConnectedMcp['catalog'] = []

  for (const entry of catalog) {
    if (allow?.has(entry.name) || deny?.has(entry.name)) {
      matched.add(entry.name)
    }
    if (allow && !allow.has(entry.name)) {
      continue
    }
    if (!allow && deny?.has(entry.name)) {
      continue
    }
    const t = tools[entry.name]
    if (!t) {
      continue
    }
    result[entry.name] = t
    filteredCatalog.push(entry)
  }

  if (log) {
    for (const [kind, configured] of [
      ['availableTools', available],
      ['excludedTools', excluded],
    ] as const) {
      for (const raw of configured ?? []) {
        if (!matched.has(sanitizeName(raw))) {
          log('warn', `[mcp] ${kind}: "${raw}" matches no discovered tool`)
        }
      }
    }
  }
  return { tools: result, catalog: filteredCatalog }
}
