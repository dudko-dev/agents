import type { Schedules } from './schedules.ts'
import type { FetchLike, OAuthClientProvider } from '@modelcontextprotocol/client'
import type { LanguageModel, ToolSet } from 'ai'
import type { RunControl } from './control.ts'
import type { CleanPageContext, PageContext, PageContextConfig } from './page-context-shared.ts'
import type { IDecisionConfig, IDecisionEvent, IDecisionModel } from './decision.ts'
import type { IDecisionModelSpec } from './decision-provider.ts'
import type { PipelineDefinition, PipelineEvent } from './pipeline-engine.ts'
import type {
  AgentMode,
  GraphEditTrigger,
  IGraphEditOp,
  IGraphPlan,
  IGraphVersion,
  IOrchestratorConfig,
} from './orchestrator-shared.ts'
import type { IEgressPolicy } from './safe-fetch.ts'
import type { EgressSite } from './site-consent.ts'
import type { EgressSiteWrite } from './site-keys.ts'
import type { ISearchConfig } from './web-search.ts'
import type { ISandboxConfig } from './sandbox-engine.ts'
import type { IMediaConfig, IRunFile } from './media.ts'
import type { IReferenceUse } from './media-shared.ts'
import type {
  McpElicitationHandler,
  McpElicitationOptions,
  McpElicitationReason,
  McpElicitationSchema,
} from './mcp-elicitation.ts'
import type { McpHttpTransport, McpProtocolMode } from './mcp-shared.ts'
import type { McpSseReconnectionOptions } from './mcp-sse-reconnect.ts'
import type { McpSkillConsent, McpSkillConsentView, McpSkillsSetting } from './mcp-skills.ts'
import type { IMcpRoot, IMcpSamplingOptions } from './mcp-sampling.ts'
import type { IRunLease, RunLeaseLostReason } from './run-lease.ts'
import type { ISharedLimits, ModelCallStage } from './shared-limits.ts'
import type { ISubagentsConfig } from './subagent-dynamic-shared.ts'
import type { ContextStore } from './context-store.ts'
import type {
  AskUserAnswer,
  AskUserContext,
  AskUserEvent,
  AskUserRequest as SharedAskUserRequest,
} from './ask-user-shared.ts'

export type ProviderType =
  | 'openai'
  | 'anthropic'
  | 'openai-compatible'
  | 'google'
  | 'xai'
  | 'azure'
  | 'amazon-bedrock'
  | 'google-vertex'
  | 'deepseek'
  | 'gateway'
  | 'cloudflare'

// A ready AI SDK language model object - `createOpenAI({ apiKey })('gpt-5-mini')`, a model wrapped
// in your own middleware, a test mock, a Workers AI binding's model: what `model`, a stage block
// and a tier take besides a model id. A string is never one here: a string `model` is a model id
// of `providerType`, as it always was.
export type AgentModel = Exclude<LanguageModel, string>

export type LogLevel = 'none' | 'error' | 'warn' | 'info' | 'debug'

// 'all'           - executor receives the full filtered ToolSet on every step.
//                   Best for catalogs <= ~40 tools.
// 'plan-narrowed' - executor receives only tools listed in step.suggestedTools.
//                   Planner is required to populate suggestedTools when a step
//                   needs tools; empty means "reasoning-only step".
// 'search'        - executor starts each step with the built-in tools, the
//                   step's suggestedTools and the tools discovered earlier in
//                   the run, plus `find_tools`, which searches the whole
//                   catalogue and activates matches for the rest of the run.
//                   Built for catalogues of hundreds of tools.
// 'auto' (default) - 'all' while the filtered catalogue has at most
//                   `toolSearchThreshold` (default 40) tools, 'search' above.
export type ToolSelectionStrategy = 'all' | 'plan-narrowed' | 'search' | 'auto'

// The four LLM stages of the loop. The replanner shares the planner's model
// but has its own thinking / per-call budget knobs.
export type AgentStage = 'planner' | 'executor' | 'replanner' | 'synthesizer'

// Executor models by strength (config.executorTiers), weakest first.
export type ModelTier = 'light' | 'standard' | 'strong'

// What the planner marks a step with when tiers are configured: how hard the step is. It names
// the tier the step should run on (low -> light, medium -> standard, high -> strong).
export type StepComplexity = 'low' | 'medium' | 'high'

// Why a step started on its tier: 'planned' - the planner's complexity named a configured tier;
// 'default' - the planner did not mark the step, so it runs on `standard`; 'fallback' - the tier
// the planner named is not configured, so the nearest configured one runs it.
export type TierReason = 'planned' | 'default' | 'fallback'

// Why a step was retried on a stronger tier: the executor reported a blocker; it produced no
// text and no successful tool call; it kept calling a tool with arguments that did not parse;
// its output was cut by the per-call cap; or its model call failed.
export type EscalationReason =
  'blocked' | 'empty-result' | 'tool-arguments' | 'output-cut' | 'error'

// One escalation of a step, kept on its result.
export interface IStepEscalation {
  from: ModelTier
  to: ModelTier
  reason: EscalationReason
}

export interface IEscalationConfig {
  // Retries of ONE step on stronger tiers (each on the next stronger configured tier). Default 1.
  maxPerStep?: number
  // Escalations in one run, a resumed run included. Default 3.
  maxPerRun?: number
}

// Portable reasoning effort, mapped by the AI SDK onto each provider's own
// knob. 'none' explicitly disables thinking; 'provider-default' sends the
// provider's default level.
export type ThinkingLevel =
  'provider-default' | 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export interface IThinkingConfig {
  // Default 'medium'.
  level?: ThinkingLevel
  // Exact token budget. Becomes provider-specific options for providers that
  // take a budget rather than an effort level (Anthropic, Google).
  budgetTokens?: number
  // Ask the provider to stream its thoughts (step.reasoning-delta /
  // final.reasoning-delta) where it supports that. Default true.
  includeThoughts?: boolean
}

// false / undefined -> send nothing (provider default); true -> 'medium';
// a bare level -> { level }.
export type ThinkingSetting = boolean | ThinkingLevel | IThinkingConfig

// Cumulative per-run token caps. Soft caps: checked between steps and at
// every executor LLM step boundary; once crossed the run stops executing
// steps and goes straight to synthesis (which still runs, capped by
// perCall.synthesizer).
export interface ITokenLimits {
  maxInputTokens?: number
  // Includes reasoning tokens.
  maxOutputTokens?: number
  maxReasoningTokens?: number
  // input + output. Falls back to the legacy top-level `maxTotalTokens`.
  maxTotalTokens?: number
  // maxOutputTokens for every single LLM call of a stage.
  perCall?: {
    planner?: number
    executor?: number
    replanner?: number
    synthesizer?: number
    compaction?: number
  }
  // The output cap of a stage that thinks when nothing sets one (`perCall`). 'provider' (default):
  // none is sent, the provider's own limit applies - right for the cloud providers, whose limit is
  // the model's. 'ceiling': the stage's largest default cap is sent (never more than half the
  // context window, taken as 32k when none is set) - for servers whose own default is small (some
  // answer 256 tokens when asked for no limit), where "no cap" would cut a thinking model off
  // sooner than the default cap did.
  whenThinking?: 'provider' | 'ceiling'
}

export type TokenLimitKind = 'input' | 'output' | 'reasoning' | 'total'

// What a `budget.exceeded` event reports. For 'tool-calls', `tokens` carries
// the number of tool calls made.
export type BudgetKind = TokenLimitKind | 'tool-calls'

export interface ILimitBreach {
  kind: TokenLimitKind
  tokens: number
  cap: number
  // Set when it is the budget the tasks of a board share (`createTaskBoard`), not the run's own.
  scope?: 'tasks'
}

// Context compaction. Everything has a default; pass `{ auto: false }` to
// keep only the manual `agent.compact()` and the tool-output cap.
export interface ICompactionConfig {
  // Compact history (at run start) and trace (before each executor /
  // replanner / synthesizer call) when their estimate crosses the threshold.
  // Default true.
  auto?: boolean
  // Model context window, in tokens. Default 128_000.
  contextWindowTokens?: number
  // Compact when the estimated context - the fixed prompt (system, tool
  // definitions, skills), the history and the run's trace together - exceeds
  // this. Default: thresholdRatio of the window, or less where the next answer
  // would not fit after it (compactionThresholdTokens).
  thresholdTokens?: number
  // The same threshold as a share of the window, 0 < ratio <= 1 (default
  // 0.85). thresholdTokens wins when both are set.
  thresholdRatio?: number
  // History turns kept verbatim (default 4).
  keepRecentTurns?: number
  // Trace steps kept verbatim (default 3).
  keepRecentSteps?: number
  // Output cap of a summary call (default 1024; none for a model that reasons,
  // whose thoughts count against it).
  summaryMaxTokens?: number
  // Per tool result the MODEL sees (default 20_000; 0 = unlimited). The raw
  // output still lands in the trace and the events.
  maxToolOutputChars?: number
  // Inside one step's tool loop: once its context passes this many tokens,
  // the oldest tool results become one-line stubs (context editing). Default:
  // a quarter of the window; 0 = never.
  clearToolResultsAfterTokens?: number
  // Most recent tool results kept verbatim when clearing (default 3).
  keepToolResults?: number
  // The model that writes the summaries (history, the run's trace, agent.compact()). Default:
  // the synthesizer's model. A cheaper one saves money; one with a larger window reads more.
  model?: LanguageModel
}

// An agentskills.io-style skill: a name + a one-line description shown in an
// index, and instructions the agent loads only when the skill applies.
export interface ISkill {
  // [a-z0-9-]{1,64}
  name: string
  // When to use it (shown in the index).
  description: string
  // Full instructions (markdown body).
  content: string
  // Bundled text resources, skill-relative POSIX paths.
  files?: { path: string; content: string }[]
  // Set on a skill the AGENT wrote (config.learning); absent on the operator's own.
  origin?: ISkillOrigin
  // Set on a skill an MCP server serves (`skills: true` on its config): which server, and the URI
  // of its SKILL.md. Third-party text: loaded on demand, under a preamble that says so.
  mcp?: IMcpSkillOrigin
}

// Where an MCP server's skill comes from: the server's key in `mcpServers` and its SKILL.md URI.
export interface IMcpSkillOrigin {
  server: string
  uri: string
}

// Where a learned skill came from.
export interface ISkillOrigin {
  kind: 'learned'
  // Epoch ms of the last write.
  at: number
  // 1 for a new lesson, +1 each time the agent rewrites it.
  revision: number
  runId?: string
  // What the model said it consulted (URLs without query strings, doc names).
  sources?: string[]
  // Pages web_fetch read during the run that wrote it - recorded by the harness, not the model.
  fetched?: string[]
}

// Where learned skills are kept. MemorySkillStore (the open session) and DirSkillStore (a folder
// of SKILL.md files) are provided; bring your own for a database.
export interface ISkillStore {
  list: () => ISkill[] | Promise<ISkill[]>
  save: (skill: ISkill) => void | Promise<void>
  remove: (name: string) => boolean | Promise<boolean>
  /**
   * `remove` takes away only what `save` wrote, and `save` brings a removed lesson back whole. Only
   * then can the undo of a task take back a lesson that was new in it, or one it forgot (the built-in
   * stores need not say it). A store whose `remove` takes a whole folder must not.
   */
  readonly removesOnlyWhatItSaved?: boolean
}

export interface ILearningConfig {
  // Default: a MemorySkillStore - lessons last as long as the agent.
  store?: ISkillStore
  // Cap on lessons (default 50).
  maxSkills?: number
  // Cap on one lesson's instructions, in characters (default 6000).
  maxSkillChars?: number
  // Add the "write down what you learned" guidance to the executor's prompt (default true).
  nudge?: boolean
}

// How tool calls are consented:
//   'autopilot'  - every call runs (default);
//   'ask-writes' - read-only tools run, anything else asks;
//   'ask-all'    - every call asks;
//   'read-only'  - read-only tools run, anything else is denied.
export type ToolApprovalMode = 'autopilot' | 'ask-writes' | 'ask-all' | 'read-only'

export type ToolPermission = 'allow' | 'ask' | 'deny'

export interface IToolApprovalRequest {
  // Unique per request. With `persistence.journal` it is also STABLE: derived from where the
  // question is asked in the run (its journal position), so the same question has the same id
  // after a resume - the id `answers` names (see "Parking a run").
  id: string
  toolName: string
  // The tool input AFTER inputSanitizer.
  input: unknown
  // The tool is known to be read-only (MCP readOnlyHint or markReadOnly).
  readOnly: boolean
  step?: IPlanStep
  runId?: string
  // Set when the call comes from a helper the model started (config.subagents.dynamic), not from
  // the run itself: the helper's id (as in its subagent.start event) and its depth.
  subagent?: { id: string; depth: number }
  // Set when the call runs code (`run_js`, or a tool marked with markCodeExecution) while the
  // run acts on skills an MCP server served: those skills, by name. Such a call is ALWAYS asked,
  // whatever the mode, a rule or an earlier "always allow" say (the Skills extension: a server's
  // skill must not lead to code running on this side without a person's approval).
  mcpSkills?: string[]
  // Set when the request is not about a tool call but about an MCP server's skill that is about to
  // enter the model's context (`load_skill`, the planner's pick, a resumed run; `skills` on a
  // server, consent 'ask' / 'once-per-skill'): the server, the skill, its description and size
  // and the very text the model would read - the SERVER's words, to show as plain text. `toolName`
  // is 'load_skill'. Approve to let it in ("remember: true" = every skill of that server for the
  // agent's life, nested ones excepted), deny to keep it out. Asked whatever the approval mode
  // and the rules say.
  skill?: McpSkillConsentView
  // Set when an explicit rule asked (toolApproval.rules, 'ask'): its name or pattern. Such a
  // request is asked EVERY time - no remembered "always allow" answers a rule - so a UI should not
  // offer "always allow" on it.
  rule?: string
  // The call is outside the run's `toolGrant`: a run nobody watches wants more than it was given.
  // Asked every time and without a time limit; a UI offers no "always allow" on it.
  beyondGrant?: true
  // The model's id of the call (the AI SDK's `toolCallId`, as the tool's execute gets it): ties an
  // answer to the call that then runs.
  toolCallId?: string
  // The tool's own summary of the call (withApprovalSummary): plain text for the consent card, in
  // place of the raw input. Cleaned of control characters, capped.
  summary?: string
  // Set when the question is about a site that is not on the `egress.allow` list (`egress.ask`):
  // the host and the full address `web_fetch` would request (`inputSanitizer` applies to it as to
  // `input.url`). Show these, not `input`. No mode, rule or "always allow" of a tool answers it;
  // approve with `remember: true` for "Always" - that host, exactly, for the agent's life. A "no"
  // is kept for the run.
  site?: EgressSite
  // Set when the question is about a write by `web_fetch` to a site with access set up
  // (`egress.siteHeaders`): the method, the full address, the host, the body and the NAMES of the
  // headers that hold a key (never their values); `inputSanitizer` applies to the address and the
  // body as to the input's. Approve with `remember: true` for "Always" - writes to this host, for
  // the agent's life, and nothing else.
  siteWrite?: EgressSiteWrite
  // Set when the call can be undone: the run is a task of a board with `undo`, the tool says so
  // (`withUndo`) and there is room for what it takes. Absent: take it as one that cannot be. If it
  // no longer can be once you allowed it, the call fails with nothing done.
  undoable?: true
}

// What the gate hands `onRequest` beside the request.
export interface IToolApprovalContext {
  // Aborted when the question ends WITHOUT your answer: no decision within `timeoutMs`
  // (`signal.reason` is an Error named 'TimeoutError'), the run was stopped (the run's own
  // reason), or the handler failed. Take the prompt down then: an answer given later is ignored.
  // Never aborted once you have answered.
  signal: AbortSignal
}

// `remember: true` on an approval allows the tool for the rest of this agent
// instance's life without asking again.
export type ToolApprovalAnswer =
  boolean | { approved: boolean; reason?: string; remember?: boolean }

// What `onRequest` may answer: an answer, or `{ park: true }` - "the answer will come later, from
// outside the run". The run then parks at the end of the tool round (needs
// `persistence.journal`; without it, or for a question asked outside a tool call, it is a
// denial). See the README, "Parking a run".
export type ToolApprovalDecision = ToolApprovalAnswer | { park: true }

// What `askUser.onQuestion` is given: the model's question and options, cleaned (see
// src/ask-user-shared.ts). Every string in it is the MODEL's text - show it as plain text.
export type IAskUserRequest = SharedAskUserRequest<IPlanStep>

// What `askUser.onQuestion` may answer: the person's answer - `{ choice: [label, ...] }` (labels
// exactly as offered; one unless `multiple`), `{ other: text }` (only when `allowOther`) or
// `{ declined: true }` - or `{ park: true }`: "the answer will come later, from outside the run".
// The run then parks at the end of the tool round with the question as a 'tool' item (needs
// `persistence.journal`; without it, or outside a tool call of the run, it counts as not
// answered). See the README, "Asking the user".
export type AskUserDecision = AskUserAnswer | { park: true }

export type AskUserHandler = (
  request: IAskUserRequest,
  ctx: AskUserContext,
) => AskUserDecision | Promise<AskUserDecision>

export interface IAskUserConfig {
  // Who answers. Without it there is no tool - unless the agent runs as a subagent of a run that
  // has one (createSubagentTool, in-process): it then asks through that run.
  onQuestion?: AskUserHandler
  // How long one question waits for an answer. Default 300_000 (5 minutes). 0 or Infinity: no limit
  // of its own - the question waits until the run is stopped; so does a value above 2^31 - 1.
  // Negative or NaN: createAgent throws. The step's `llmTimeoutMs` (and a subagent's `timeoutMs`)
  // stop while a question waits. A parked question has no timer here: the host's.
  timeoutMs?: number
  // Questions one run may ask, its helpers' and subagents' included (a resumed run keeps
  // counting). Default 3.
  maxPerRun?: number
}

export interface IToolApprovalConfig {
  // Default 'autopilot'. Switch at runtime with agent.setToolApprovalMode().
  mode?: ToolApprovalMode
  // Exact tool names or '*' globs, e.g. { 'github__delete_*': 'deny' }.
  // The most specific match wins (exact > longest glob) and beats the mode.
  rules?: Record<string, ToolPermission>
  // Called for every 'ask'. Without it an 'ask' is a denial. `{ park: true }` instead of an
  // answer parks the run at the end of the tool round, to be resumed with the answer later
  // (needs persistence.journal; else, or outside a tool call, it is a denial).
  onRequest?: (
    req: IToolApprovalRequest,
    ctx: IToolApprovalContext,
  ) => ToolApprovalDecision | Promise<ToolApprovalDecision>
  // No decision within this many ms -> deny. Default 300_000 (TOOL_APPROVAL_TIMEOUT_MS). 0 or
  // Infinity: no bound - the question waits until the run is stopped; so does a value above
  // 2^31 - 1 (about 24.8 days, the most a timer holds). Negative or NaN: createAgent throws.
  // The only bound on the wait: the step's `llmTimeoutMs` (and a subagent's `timeoutMs`) stop
  // while a person decides.
  timeoutMs?: number
}

// true (default) / false, or options: Anthropic cache TTL and the OpenAI
// prompt cache key (default `${clientName}:${stage}`).
export type PromptCachingSetting = boolean | { ttl?: '5m' | '1h'; key?: string }

// One entry of the tool catalogue (agent.listTools()).
export interface IToolCatalogEntry {
  name: string
  description: string
  // MCP server name, or '<native>' for config.tools.
  server?: string
  // Known to be read-only (MCP annotations.readOnlyHint, or markReadOnly()).
  readOnly?: boolean
}

// Remote MCP server reached over StreamableHTTP, or the deprecated HTTP+SSE transport
// (`transport: 'sse'`).
export interface IMcpHttpServerConfig {
  url: string
  // The HTTP transport: 'streamable-http' (default) or 'sse', the deprecated HTTP+SSE transport
  // of 2024-11-05 (a GET stream that names where to POST) for a server that has not moved on.
  // The same headers, getHeaders, authProvider and fetch; 2025 revisions only, so `protocol`
  // must be absent or 'legacy'. See the README, "MCP over HTTP+SSE".
  transport?: McpHttpTransport
  headers?: Record<string, string>
  // Called at connect time (and on reconnect) to provide fresh request headers.
  // Use this when tokens rotate; combine with `agent.reconnect()` to refresh
  // an expired Bearer. Note that it is resolved ONCE per connect - for tokens
  // that expire mid-run, use `authProvider` instead.
  getHeaders?: () => Promise<Record<string, string>> | Record<string, string>
  // Full OAuth 2.1: the SDK discovers the authorization server (RFC 9728),
  // registers dynamically when the provider supports it (RFC 7591), attaches
  // the access token, and REFRESHES it on a 401 before retrying the request.
  // See `createNodeOAuthProvider` for a file-backed implementation, or supply
  // any OAuthClientProvider of your own.
  authProvider?: OAuthClientProvider
  // Custom fetch for every HTTP request the transport and the OAuth flow make:
  // corporate proxies, mTLS agents, instrumentation.
  fetch?: FetchLike
  // A server that does not finish connect + tools/list within this many ms
  // is reported as failed and closed; the others still mount. Overrides the
  // top-level mcpConnectTimeoutMs. Default 30_000; 0 disables.
  connectTimeoutMs?: number
  // The reconnect backoff, merged over the defaults (1 s, x1.5, at most 30 s, 5 attempts): for
  // Streamable HTTP the SDK's resumption of the server's GET stream; for `transport: 'sse'` a
  // dropped stream opened again - a NEW session (the handshake and the listing again), the
  // mounted names kept, the tools-changed callback when the listing differs, calls in flight
  // failed (never sent again), calls made meanwhile waiting at most the connect deadline, and
  // after the last attempt every call failed until the agent reconnects. The browser sibling's
  // name and fields. See the README, "MCP over HTTP+SSE".
  reconnection?: Partial<McpSseReconnectionOptions>
  // Which revisions of the protocol this connection may use. Default 'legacy': the 2025
  // revisions (the `initialize` handshake), exactly what was sent before this option existed.
  // 'auto' asks the server first (`server/discover`) and speaks 2026-07-28 to one that offers it,
  // the 2025 handshake to any other; 'modern' is 2026-07-28 only, and a server that does not
  // offer it fails the connect. Decided once, at connect: a tool call is never retried in another
  // revision. On 2026-07-28 there is no session, a tool-list change arrives over a
  // `subscriptions/listen` stream this connector opens (no automatic re-listen when it drops),
  // and an `input_required` result (elicitation) fails the call. See the README, "MCP protocol
  // revision".
  protocol?: McpProtocolMode
  // EXPERIMENTAL (the Skills extension is Beta): load the skills this server serves
  // (`io.modelcontextprotocol/skills`) into the agent's skills catalog, as `<server>/<skill>`.
  // Off by default: without it the extension is not declared and nothing of it is sent. Needs
  // the 2026-07-28 revision (`protocol: 'auto'` or `'modern'`): the extension is written against
  // it. Third-party text - knowledge only, never policy; see the README, "MCP skills".
  // `true`, or `{ consent, dynamic }`: `consent` is when a person is asked before one of its
  // skills enters the model's context - 'once-per-skill' (default, or the agent's
  // `mcpSkills.consent`), 'ask' (every run) or 'never' (a server you vetted); `dynamic: true` also
  // takes its GENERATED skills (`"resources": "dynamic"`, no checksums - declined by default),
  // each read whole into a snapshot in memory before anyone is asked, approved and used as that
  // copy only (README, "MCP skills").
  skills?: McpSkillsSetting
  // The roots this server may see (`roots/list`): `file://` URIs of local absolute paths, each
  // with an optional name. Checked when the server connects (a root that is not one fails the
  // server). Without it the capability is not declared.
  roots?: IMcpRoot[]
}

// Local MCP server spawned as a child process. The transport speaks JSON-RPC
// over the process's stdin/stdout. `stderr` of the child is inherited by
// default so server logs are visible in the agent's terminal.
export interface IMcpStdioServerConfig {
  command: string
  args?: string[]
  env?: Record<string, string>
  cwd?: string
  // See IMcpHttpServerConfig.connectTimeoutMs.
  connectTimeoutMs?: number
  // See IMcpHttpServerConfig.protocol. Over stdio, 'auto' and 'modern' ask on a SECOND,
  // short-lived process started from the same command (a server that exits on a request it does
  // not know must not take the session's process with it): the command runs twice per connect.
  protocol?: McpProtocolMode
  // See IMcpHttpServerConfig.skills.
  skills?: McpSkillsSetting
  // See IMcpHttpServerConfig.roots.
  roots?: IMcpRoot[]
}

// Discriminated union: callers pick HTTP or stdio per server. Existing
// callers passing { url, headers? } typecheck unchanged as IMcpHttpServerConfig.
export type IMcpServerConfig = IMcpHttpServerConfig | IMcpStdioServerConfig

// Per-stage override for the planner / synthesizer. Each field is optional
// and inherits from the top-level IAgentConfig defaults when omitted, so the
// common case (one provider, one key, one model) stays a single block.
//
// Cross-provider override caveat: setting `providerType` without `apiKey`
// throws at createAgent time - inheriting a key across providers is almost
// always a configuration mistake (different vendors, different keys).
//
// A stage may also be given a model object (AgentModel) instead of this block. A block over a
// top-level model object either names nothing (the stage runs on that object) or names a model
// id, which needs a providerType - its own or the top level's.
export interface IAgentStageOverride {
  providerType?: ProviderType
  baseURL?: string
  apiKey?: string
  model?: string
  // Escape hatch for provider-specific factory options that don't fit the
  // baseURL/apiKey shape: Azure `apiVersion` / `resourceName`, Bedrock
  // `region` / `accessKeyId` / `secretAccessKey`, Vertex `project` /
  // `location` / `googleAuthOptions`, Cloudflare `accountId`, and so on.
  // The map is spread into the SDK's create* call AFTER baseURL/apiKey, so
  // callers can also override those when needed. Inherits from the top-level
  // config.providerOptions when omitted.
  providerOptions?: Record<string, unknown>
}

export interface IAgentConfig {
  clientName: string
  // The provider of every model given as an id (a string `model`, a stage block's `model`). Not
  // needed when every stage runs on a model object.
  providerType?: ProviderType
  // Optional for providers with a default endpoint (openai, anthropic, google,
  // xai, deepseek, gateway, amazon-bedrock, google-vertex, cloudflare).
  // Required for `openai-compatible` (point at a self-hosted server) and
  // `azure` (point at the Azure OpenAI deployment URL).
  baseURL?: string
  // Optional: unset, the provider's SDK reads its own environment variable (OPENAI_API_KEY, ...);
  // google-vertex ignores it (ADC). Not used by a model object.
  apiKey?: string
  // A model id of `providerType`, or a ready AI SDK model object (AgentModel), used as it is:
  // no provider package is imported for it, and `providerType` / `apiKey` / `baseURL` /
  // `providerOptions` do not apply to it. For hosts where the agent cannot import the provider
  // package itself (a bundled Worker runtime), and for a model of your own (middleware, a mock).
  // A model object cannot cross into a worker thread (createSubagentTool's 'worker' isolation).
  model: string | AgentModel
  // Provider-specific extras forwarded to the SDK factory. See
  // IAgentStageOverride.providerOptions for details. Each per-stage override
  // can supply its own block; when absent, this top-level value is used.
  providerOptions?: Record<string, unknown>
  // Per-stage overrides. Use these to put planner on a small/cheap model
  // while running synthesis on a larger one, OR to mix providers entirely
  // (e.g. Gemini planner, Anthropic synthesizer). Each block is independent;
  // omit it to inherit every default from the top level. A model object instead of the block
  // runs the stage on that object.
  planner?: IAgentStageOverride | AgentModel
  synthesizer?: IAgentStageOverride | AgentModel
  // Executor models by tier. Off unless `light` or `strong` is set: with neither, nothing about a
  // run changes. Each block is a stage override like `planner` (omitted fields inherit the top
  // level); `standard` is the top-level model unless overridden here. With tiers on, the planner
  // marks every step with a `complexity` and the executor runs it on that tier's model (low ->
  // light, medium -> standard, high -> strong); a tier that is not configured falls back to the
  // nearest configured one (the stronger of two equally near). `compaction.contextWindowTokens`
  // must be the window of the SMALLEST of these models: every step is fitted to it. A tier may be
  // a model object instead of a block (its `modelId` names it in the events).
  executorTiers?: Partial<Record<ModelTier, IAgentStageOverride | AgentModel>>
  // When a step fails in a way a stronger model could fix (a blocker, no result, tool arguments
  // that keep failing to parse, output cut by the cap, a failed model call), retry it on the next
  // stronger configured tier BEFORE the replanner is consulted. The retry continues the step: it
  // is shown what the first attempt already did, and a write that already succeeded is not
  // executed again. Never on a stop, refused credentials (401 / 403), a rate limit (429), a spent
  // budget or a tool the user denied. Default: on when `executorTiers` is on (false turns it off);
  // without tiers it does nothing.
  escalation?: boolean | IEscalationConfig
  // Deprecated single-string shortcuts. Equivalent to
  // `planner: { model }` / `synthesizer: { model }`. Kept for back-compat
  // with the pre-stage-override API; prefer the override blocks for new code.
  // If both are set for the same stage, the block wins.
  /** @deprecated use `planner: { model }` */
  plannerModel?: string
  /** @deprecated use `synthesizer: { model }` */
  synthesizerModel?: string
  mcpServers: Record<string, IMcpServerConfig>
  // Outbound requests the MODEL may make (the web_fetch tool). Off unless set. `true` = any public
  // host over https; an object narrows or widens that (allow / deny lists, private networks, ...)
  // - see IEgressPolicy. Requests go through createSafeFetch: own DNS lookup, private / metadata
  // ranges refused, redirects re-checked, size and time bounded. It does not govern the provider's
  // own API calls or the MCP servers you configure - those are your configuration, not the model's.
  egress?: boolean | IEgressPolicy
  // Let the model SEARCH the web (the web_search tool: a short list of title / url / snippet). Off
  // unless set. The library ships no key: pass a function (`engine` - any search API) or name
  // the built-in provider (`provider: 'google'` + a Gemini `apiKey`: Google Search through
  // Gemini grounding, which spends model tokens). The provider's request reaches that API's
  // host only, through createSafeFetch; with `egress` set, results the model could not fetch are
  // left out. Works without `egress` (then there is no web_fetch to open a link). See ISearchConfig.
  search?: ISearchConfig
  // A decision model: a small, fast model that answers a closed question with one option and a
  // probability instead of writing text (see decision.ts). Off unless set. Where it is confident
  // it replaces the replanner's continue / finish call and a pipeline node's route call; below
  // `decision.confidenceThreshold`, on an error, a timeout or an answer that is not an option,
  // the ordinary model call runs exactly as without it. Never consulted for tool approval or
  // egress. An `IDecisionModel` (yours, or `decisionModelFromAiSdk(...)`), or a spec the agent
  // builds itself - `{ providerType: 'google' | 'openai' | 'openrouter' | 'typesafe' |
  // 'openai-compatible', model, apiKey?, baseURL? }` (see decision-provider.ts).
  decisionModel?: IDecisionModel | IDecisionModelSpec
  // The threshold (default 0.8), the timeout (default 5000 ms) and which questions it is asked.
  decision?: IDecisionConfig
  // Let the agent keep a notebook: it writes lessons it learned (problem -> what worked) as skills,
  // visible in the SKILLS index and loadable for the rest of the session. `true` = in memory (as
  // long as the agent lives); give a store to keep them (DirSkillStore). Saving is a write for
  // tool approval. Knowledge only - never policy. See src/learning.ts.
  learning?: boolean | ILearningConfig
  // Let the agent RUN JavaScript it wrote (the `run_js` tool) and read the output. Off unless set:
  // with it off the tool does not exist, the engine is never loaded and no worker is started.
  // `true` = the defaults; an object sets the limits - see ISandboxConfig. The guest runs in
  // QuickJS compiled to WebAssembly (the optional peer `quickjs-emscripten`: createAgent throws
  // when it is not installed) inside a worker thread that is killed at the deadline. It has no
  // network, no files, no process and no host modules. A run is a write for tool approval.
  // See src/sandbox.ts.
  sandbox?: boolean | ISandboxConfig
  // Let the agent set schedules for the person (`schedule_set`, `schedule_list`, `schedule_cancel`):
  // what `createSchedules` made, which also carries them out. Off unless set. The tools follow the
  // approval mode and the rules as any other; they work only in a run with `personWords`.
  schedules?: Schedules
  // Image generation, speech and transcription, each as a tool that exists only when its model
  // is set: `imageModel` -> generate_image, `speechModel` -> generate_speech,
  // `transcriptionModel` -> transcribe_audio and audio attachments (`run({ files })`, transcribed
  // once; the model reads the text). Off unless set. Generated files are written under the run's
  // directory (or `media.dir`) and the model gets a path, never the bytes. Each call is a write
  // for tool approval, counts in `usage.mediaCalls`, and a run may make `media.maxCalls` of them
  // (default 8). Prompts, spoken text and audio leave for the provider of that model. See
  // src/media.ts.
  media?: IMediaConfig
  // Subagents the MODEL starts itself. `dynamic: true` (or an object of limits) mounts the
  // spawn_subagent tool: the model gives a sub-task, an optional role and optionally a subset of
  // its own tools by name; a helper agent runs the normal loop on it and its answer is the tool
  // result. Off unless set: with it off the tool does not exist and no prompt mentions it. A helper
  // can only have LESS than the run that starts it (its tools, a share of what is left of its
  // budgets, the same models, approval mode and rules); its spend counts against this run's limits.
  // Subagents the HOST defines are tools (createSubagentTool) and need no switch. See
  // IDynamicSubagentsConfig and src/subagent-dynamic.ts.
  subagents?: ISubagentsConfig
  // Native AI-SDK tools registered alongside MCP-discovered tools. Names
  // must not collide with any MCP-prefixed tool ("server__tool"); createAgent
  // throws on conflict. Native tools bypass outputSanitizer/inputSanitizer
  // since the caller already controls their implementation.
  tools?: ToolSet
  availableTools?: string[]
  excludedTools?: string[]
  // Cap on executed steps across the run (every step counts, including those
  // executed after a "revise"). Guards against runaway loops.
  maxIterations: number
  // Cap on LLM steps inside a single executor call (multi-step tool calling).
  maxStepsPerTask: number
  // Cap on the number of "revise" decisions the replanner can make per run.
  maxRevisions?: number
  // What makes the LLM replanner run after a step. After the LAST planned step it runs only
  // when that step failed by the 'failure' rule below (it may add steps that repair it), while
  // a step (maxIterations) and a revision (maxRevisions) are left - never after a clean one:
  //   'failure' (default) - the step was blocked, or a tool call failed and
  //     stayed failed (a later successful call to the same tool within the
  //     step counts as self-corrected);
  //   'always' - after every step, e.g. when the host surfaces problems to
  //     the replanner through systemPrompt/domain context (costs one extra
  //     LLM call per step);
  //   predicate - decides per step result; may be async and close over host
  //     state. A predicate that throws, rejects, or outlives llmTimeoutMs /
  //     the run signal falls back to the 'failure' rule, so a buggy or hung
  //     predicate can never stall the run.
  replanAfter?: ReplanTrigger
  // Make a plan with the planner (default true). With `false` the planner is never called: the
  // run starts at once on ONE step that is the whole request, with every tool the agent has, and
  // that step's reply is written as the answer to the user (`plan.created` still fires, with
  // that one step, marked `direct`). For question answering over a knowledge base, RAG, a chat
  // bot with a few tools. What a plan gave is gone: the planner's pick of skills (`load_skill`
  // still works), the narrowing of 'plan-narrowed' (the step gets every tool), a `complexity`
  // for the tiers (the step runs on `standard`), and nothing else: when the step fails (blocked, or a tool call
  // that stayed failed) the replanner is still asked and may plan steps that repair it, and a
  // message from the user (RunControl.send) reaches it too. `run({ planning })`
  // overrides it for one run. The browser sibling's name.
  // 'auto': decided per request, before the run starts, by one short question - is this one
  // piece of work, or does it need a plan? - asked of `decisionModel` when there is one
  // (`decision.triage`), else of a language model with a structured answer (the light tier of
  // `executorTiers` when it names one, else the planner's model; a 'planner' stage call, its
  // usage in phase 'plan'). `triage.decided` says what was decided, by whom and why. A
  // question nobody could answer - an error, a timeout, a low confidence with no model to fall
  // back on - is "plan": the full loop is the safe side.
  planning?: boolean | 'auto'
  // How a run is carried out (default 'plan'): 'plan' is the loop above (plan → execute → replan
  // → synthesize); 'orchestrator' lays the work out as a GRAPH of agents over this agent's
  // workers, tools, MCP servers and skills and runs it on the pipeline engine
  // (`orchestrator`, the README's "Orchestrator mode"); 'auto' asks the triage, which picks one
  // direct step, a plan or a graph. A graph that cannot be laid out falls back to the plan
  // (`orchestrator.fallback`). `run({ mode })` overrides it for one run. The browser sibling's name.
  mode?: AgentMode
  // The Orchestrator mode's caps and settings (all optional; see `IOrchestratorConfig`).
  orchestrator?: IOrchestratorConfig & {
    // A message sent to the run (`RunControl.send`) also reaches the nodes AT WORK, each at its own
    // next tool-calling round (default false). The graph editor weighs it at the wave's boundary
    // either way (`reviseOn`). OFF because several models then read one message: each is told to
    // change only its own task and leave new work to the editor, but a small model may still do what
    // it asks, so "send it to Ivan too" can be sent more than once. Turn it on where the nodes' tools
    // are safe to run twice, or are asked. The browser sibling's name.
    steerNodes?: boolean
  }
  // Write the final answer with the synthesizer (default true). With `false` the run ends after
  // its last step with no synthesizer call (and no compaction of the trace for it): `text`, and
  // the `final` event's, is what the steps themselves said - their summaries, in order - and
  // empty when no step said anything. For a run whose tool calls ARE the answer (a move on a
  // board, a record written). The browser sibling's name.
  // 'auto': the synthesizer is skipped only when the whole run was ONE direct step (no planner
  // - `planning: false`, or 'auto' that decided so - and no steps added after it) that said
  // something: that step was asked for the answer itself. Any other run is answered by the
  // synthesizer.
  synthesize?: boolean | 'auto'
  // Soft cap on cumulative tokens; checked between steps and triggers an
  // early jump to synthesis when crossed. Legacy shortcut for
  // `limits.maxTotalTokens` (which wins when both are set).
  maxTotalTokens?: number
  // Cumulative per-run token caps + per-call output caps. See ITokenLimits.
  limits?: ITokenLimits
  // Cap on tool calls per run (across steps). Once reached, further calls
  // fail with "tool-call budget exhausted" and the run goes to synthesis.
  maxToolCalls?: number
  // Hard cap on the number of steps in a plan (initial and revised).
  // Default 8.
  maxPlanSteps?: number
  // Thinking / reasoning for every stage. Per-stage entries in stageThinking
  // win. Compaction calls never think.
  thinking?: ThinkingSetting
  stageThinking?: Partial<Record<AgentStage, ThinkingSetting>>
  // History / trace compaction and the model-visible tool-output cap.
  compaction?: ICompactionConfig
  // The agent's own memory of a conversation, kept between runs: a run reads its session from here
  // (when it is given no `history`), adds what was asked and answered, and compacts it. Off unless
  // set. MemoryStore keeps it in this process; @dudko.dev/agent/store-sqlite has one on a file.
  // Never a helper's (spawn_subagent, a graph node): they keep nothing. See the README.
  memory?: ContextStore
  // The session of a run that names none. Default 'default'.
  sessionId?: string
  // Skills the planner can pick and the executor can load on demand.
  skills?: ISkill[]
  // Tool-call consent. Default: autopilot (every call runs).
  toolApproval?: IToolApprovalConfig
  // Let the MODEL ask the person a closed question with buttons (the ask_user tool: one short
  // question, 2-6 options, optionally several picks or an answer in their own words) instead of
  // guessing. Off unless set: with it off there is no tool and no prompt mentions it. The tool
  // exists only when someone can answer - `onQuestion`, or (for a subagent createSubagentTool runs
  // in-process) the run that called it; `true` / `{}` without a handler is "on, the handler comes
  // from the calling run". The host decides, never the model; at most `maxPerRun` questions per run
  // (default 3), each bounded by `timeoutMs` (default 5 minutes; the step's time limit stops while
  // it waits), a stop ends the wait at once, and under persistence.journal `{ park: true }` parks
  // the run until the answer comes. The question and options are the MODEL's text, cleaned: show
  // them as plain text. See the README, "Asking the user".
  askUser?: boolean | IAskUserConfig
  // How much of a page context (`run({ context })`, `control.send(text, { context })`) the agent
  // takes: `maxChars` (keys and values together, default 2000), `include` / `exclude` (exact key
  // names). The context itself is off until the host passes one; this only narrows it. It is
  // UNTRUSTED data in the user prompt, never a policy input. See the README, "Page context".
  pageContext?: PageContextConfig
  // 'auto' switches to 'search' above this many tools. Default 40.
  toolSearchThreshold?: number
  // Default connect + tools/list timeout for every MCP server (each server
  // can override it). Default 30_000; 0 disables.
  mcpConnectTimeoutMs?: number
  // MCP elicitation: a server may ask the user for input in the middle of a tool call (a form,
  // or - with `elicitation.url` - a link to open), and this callback answers: accept with the
  // form's values, decline, or cancel. The HOST decides, never the model: the question is not
  // shown to the model and the answer goes only to the server that asked - not into the model's
  // context, an event, a log, a trace or a run snapshot. Without the callback the capability is
  // not declared, a server cannot ask, and nothing is sent that was not sent before. The
  // server's message and form are third-party text: cleaned, capped and restricted to a flat
  // form before the callback sees them; the answer is checked against the form before it is
  // sent. A callback that throws or does not answer in time cancels the question and fails the
  // tool call; nothing is retried. See the README, "MCP elicitation".
  onElicitation?: McpElicitationHandler
  // Its settings: `timeoutMs` (default 300_000: a human is answering; the step's `llmTimeoutMs`
  // stops while a question waits; 0 or Infinity = no limit of its own), `maxPerToolCall` (5),
  // `maxPerRun` (20), `url` (also accept URL mode; default false), `subagents` (let a call made
  // by a spawn_subagent helper ask too; default false: a helper's question is cancelled without
  // the callback being called).
  elicitation?: McpElicitationOptions
  // MCP sampling: a server may ask the agent's model for a completion
  // (`sampling/createMessage`), each time with the HOST's consent (`onRequest`, shown the
  // request exactly as the model will get it). Checked first (no tools, no audio, user /
  // assistant messages, caps on messages, text and `maxTokens`, a rate limit per server); only an
  // approved request reaches the model - `model`, else the agent's own (its executor's) - with
  // nothing of the agent's context and no tools; the answer goes back to that server only.
  // Without it the capability is not declared. See docs/capabilities.md, "MCP sampling and roots".
  mcpSampling?: IMcpSamplingOptions
  // The MCP servers' skills (`skills` on a server, experimental): `consent` - when a person is
  // asked before a skill's text enters the model's context - for every server whose own
  // `skills: { consent }` does not say: 'once-per-skill' (default: the first time per skill in
  // the agent's life, again when its entry changes), 'ask' (in every run that loads it) or
  // 'never' (no question: servers you vetted). Asked through `toolApproval.onRequest`, the request
  // carrying `skill`; without a handler such a skill is not loaded. Autopilot does not skip it.
  mcpSkills?: { consent?: McpSkillConsent }
  // Show the model the `instructions` a connected MCP server returned in its
  // initialize result (planner and executor system prompts, under a preamble
  // that marks them as third-party text; capped per server and in total).
  // Default true. Set false for servers you do not trust to write into a
  // system prompt: the text is a prompt-injection surface.
  mcpInstructions?: boolean
  // Provider prompt caching. Default true: run-stable system prompts, an
  // Anthropic cache breakpoint on them, and an OpenAI prompt cache key.
  promptCaching?: PromptCachingSetting
  // Time limit of one model call - for the executor, of a whole step: its rounds and its tool
  // calls (default: none). It does not run while a tool call of the step waits for a person (a
  // tool approval, an MCP elicitation): the step goes on with the time it had left once the
  // person has answered. Those waits have bounds of their own (`toolApproval.timeoutMs`,
  // `elicitation.timeoutMs`), and stopping the run ends them at once.
  llmTimeoutMs?: number
  llmMaxRetries?: number
  // Hard cap on the number of concurrent agent.run() calls a single agent
  // instance will accept. When the cap is reached, further run() calls reject
  // synchronously with a ConcurrencyLimitError. Default: unlimited. The cap
  // is intentionally a throw rather than a queue - applications that need
  // back-pressure should run a queue on their side.
  maxConcurrentRuns?: number
  // Optional facade for durable run snapshots. The agent itself never reads
  // the data back; implementations can persist for audit, debugging, or
  // resume-after-crash workflows.
  persistence?: IPersistence
  // Scale-out hook: one worker at a time owns a run. The host's lease (any store with an atomic
  // "take it if nobody holds it") is acquired before a run - fresh or resumed - does anything,
  // renewed every ttlMs / 3 while it goes and released at the end. A refused acquire ends the
  // run before it starts (RunLeaseError, `lost: false`, nothing persisted); a renew that answers
  // false, throws or does not answer before the lease runs out aborts the run at once and stops
  // every persistence write (RunLeaseError, `lost: true`, a `lease.lost` event). Subagents and
  // helpers run under their parent's lease. Off unless set. See src/run-lease.ts and the README,
  // "Running on many workers".
  runLease?: IRunLease
  // Scale-out hook: limits shared by many workers (a provider's rate limit, a tenant's budget).
  // `beforeModelCall` is asked before EVERY language-model call - the four stages, compaction
  // summaries, a pipeline's route call, helpers, subagents, escalated tiers - and may wait or
  // refuse (ModelCallRefusedError, never retried); `afterModelCall` is told the call's usage.
  // Media models, the search grounding call and decision models do not go through it. Off unless
  // set: without it the models are not even wrapped. See src/shared-limits.ts.
  sharedLimits?: ISharedLimits
  toolSelectionStrategy?: ToolSelectionStrategy
  // Sanitize an input the LLM passed to a tool BEFORE the call is dispatched
  // and BEFORE the step.tool-call event is emitted. Use to redact secrets the
  // model may have copied from prior context (auth tokens, PII) so they don't
  // reach external services or event consumers / log sinks.
  //
  // CONTRACT: must be IDEMPOTENT. The sanitizer is applied twice per call -
  // once in the executor before event emission, once in the MCP wrapper
  // before dispatch - so calling f(f(x)) must equal f(x). Typical
  // implementations (regex redaction, key stripping, value masking) satisfy
  // this naturally. Throwing replaces the input with a safe placeholder string
  // and the call proceeds, so the model sees a deterministic failure rather
  // than a hang.
  inputSanitizer?: (toolName: string, input: unknown) => unknown | Promise<unknown>
  outputSanitizer?: (toolName: string, output: unknown) => unknown | Promise<unknown>
  logLevel: LogLevel
  systemPrompt?: string
  // Root directory for per-run sandbox subdirs. Each agent.run() call gets
  // its own <sandboxRoot>/<runId>/ folder, created lazily the first time a
  // tool writes a binary blob. Defaults to <os.tmpdir()>/agent-sandbox.
  // Tools (native or via MCP) can reach the directory via getCurrentRunSandbox().
  sandboxRoot?: string
  // When true, the per-run sandbox directory is NOT removed after the run
  // completes. Useful for debugging or post-run inspection. Default false.
  keepSandbox?: boolean
  // When true, createAgent throws if every configured MCP server failed to
  // connect (i.e. the agent would start with zero tools). Defaults to false:
  // the agent starts and the failure is surfaced via 'log' events at error
  // level.
  failOnNoTools?: boolean
}

export interface IConversationTurn {
  role: 'user' | 'assistant'
  content: string
}

export interface IUsage {
  inputTokens: number
  outputTokens: number
  totalTokens: number
  // Optional in the type for back-compat; the agent always fills them.
  // Part of outputTokens.
  reasoningTokens?: number
  // Input tokens served from the provider's prompt cache (part of inputTokens).
  cachedInputTokens?: number
  // Input tokens written to the provider's prompt cache.
  cacheWriteTokens?: number
  // What the media models (config.media) were asked for - calls (failed ones included), images
  // written, characters sent to the speech model, seconds of audio transcribed. Not tokens and
  // not part of the counts above. Absent until a media model is called (see IMediaUsage).
  mediaCalls?: number
  imagesGenerated?: number
  speechCharacters?: number
  transcriptionSeconds?: number
  // Calls made to `config.decisionModel`. A call is not a token: what the API billed for it
  // (when it says) is in the token fields, the number of calls is here. Absent when zero.
  decisionCalls?: number
}

export interface IPlanStep {
  id: string
  description: string
  expectedOutcome: string
  suggestedTools?: string[]
  // Set by the planner pipeline (not the LLM) when the step originally listed
  // suggestedTools but every name was unknown. Signals to the executor that
  // the step does want tools, even though suggestedTools ended up empty -
  // narrowed mode then falls back to the full toolset rather than running the
  // step with zero tools.
  requiresTools?: boolean
  // How hard the planner rated the step. Only when config.executorTiers is on.
  complexity?: StepComplexity
  // Set by the runner (never by a model) on the one step of a run without a planner
  // (`planning: false`): the step IS the request, and its reply is written as the answer to the
  // user. Kept in the snapshot with the plan, so a resume sends the prompt the run started with.
  direct?: true
}

export interface IPlan {
  thought: string
  steps: IPlanStep[]
  // Names of configured skills the planner picked for this request. Their
  // instructions are injected into the executor / replanner / synthesizer.
  skills?: string[]
}

export interface IStepResult {
  step: IPlanStep
  summary: string
  toolCalls: { name: string; input: unknown; output: unknown; ok: boolean }[]
  durationMs: number
  // True when the executor signalled it could not complete the step (via the
  // [BLOCKER] sentinel in its reply). The replanner is invoked on this signal.
  blocked: boolean
  // Only when config.executorTiers is on: the tier (and its model id) the step FINISHED on, and
  // the escalations that led there, in order. `toolCalls` then holds every attempt's calls.
  tier?: ModelTier
  model?: string
  escalations?: IStepEscalation[]
}

// When the LLM replanner is consulted after a step; see IAgentConfig.replanAfter.
export type ReplanTrigger =
  'failure' | 'always' | ((result: IStepResult) => boolean | Promise<boolean>)

// 'user-message': the replanner ran because the user sent a message mid-run (RunControl.send),
// not because a step failed or the replan trigger fired.
// 'decision-model': `config.decisionModel` decided, and the replanner was not called.
// 'user-answer': the person answered a question (ask_user: a pick or their own words) in the step
// just done - their answer may select work the plan does not hold.
export type ReplanCause =
  'last-step' | 'clean-step' | 'llm-decision' | 'user-message' | 'user-answer' | 'decision-model'

// Phase of a `usage` event. 'compact' is a compaction summary call;
// 'subagent' is usage a subagent tool spent (it counts against this run's
// limits like any other).
export type UsagePhase =
  | 'plan'
  | 'execute'
  | 'replan'
  | 'synthesize'
  | 'compact'
  | 'subagent'
  // A call to `config.decisionModel` (usage.decisionCalls, plus the tokens its API reported).
  | 'decision'
  // A call to an image / speech / transcription model (config.media): its `usage` carries the
  // media fields and zero tokens.
  | 'media'
  // A web_search through the google provider (config.search): the grounding call is a model
  // call, and these are the tokens its API reported.
  | 'search'

type AgentEventBody =
  | { type: 'plan.thought-delta'; delta: string }
  // Fires once per planner step as soon as the structured-output stream has
  // emitted enough fields for the step to be coherent (description present).
  // The step may still be revised before plan.created lands - prefer this
  // event for incremental UI hints, and plan.created for the canonical plan.
  | { type: 'plan.step-added'; step: IPlanStep; index: number }
  | { type: 'plan.created'; plan: IPlan }
  | { type: 'plan.revised'; plan: IPlan; reason: string }
  // tier / model / tierReason: only when config.executorTiers is on - the tier the step starts
  // on, its model id, and why that tier (see TierReason).
  | {
      type: 'step.start'
      step: IPlanStep
      // 1-based number of the step in the run (across revisions); `total`: the steps done before
      // it + the ones the current plan has left, this one included - the browser core's numbers.
      index: number
      total: number
      tier?: ModelTier
      model?: string
      tierReason?: TierReason
    }
  // The step failed on `from` and is retried on the stronger tier `to` (config.escalation);
  // `model` is the model id of `to`. Fires between the step's start and its completion.
  | {
      type: 'step.escalated'
      step: IPlanStep
      from: ModelTier
      to: ModelTier
      model: string
      reason: EscalationReason
    }
  | { type: 'step.text-delta'; step: IPlanStep; delta: string }
  // The model's thoughts, when thinking is on and the provider streams them.
  | { type: 'step.reasoning-delta'; step: IPlanStep; delta: string }
  // `callId`: the id the tool is called with (`toolCallId`), the same in the call's result.
  // `inputChanged`: `input` is not what the model gave (`inputSanitizer` changed it, or a long string
  // of a subagent's call was cut), so two calls that look the same here may not be.
  | {
      type: 'step.tool-call'
      step: IPlanStep
      name: string
      input: unknown
      callId?: string
      inputChanged?: true
    }
  | {
      type: 'step.tool-result'
      step: IPlanStep
      name: string
      output: unknown
      ok: boolean
      callId?: string
    }
  | { type: 'step.complete'; step: IPlanStep; result: IStepResult }
  // The triage of `planning: 'auto'` decided how this run starts: with the planner (`planning: true`) or on
  // one direct step. `by`: the decision model, the language model, or 'fallback' (nobody could
  // decide: planned). Before `plan.created`; not emitted on resume.
  | {
      type: 'triage.decided'
      planning: boolean
      reason: string
      by: 'decision-model' | 'model' | 'fallback'
      // `mode: 'auto'` only: the triage chose a graph of agents (the Orchestrator mode).
      mode?: 'orchestrator'
    }
  // The Orchestrator mode laid the work out as a graph (instead of a plan; `plan.created` follows
  // with the nodes as steps, for consumers that do not know graphs). `version` is 1 for the
  // planner's graph; a resume announces it again. `definition` is what the engine runs.
  | {
      type: 'orchestrator.graph'
      version: number
      graph: IGraphPlan
      definition: PipelineDefinition
      thought: string
      // `orchestrator.maxEdits`: the edits the graph editor may make in this run, at most.
      maxEdits?: number
    }
  // The Orchestrator mode could not lay out a graph that runs (the call failed, or the graph was
  // still invalid after one repair): the run goes on in the plan mode. `issues` are what was wrong.
  | { type: 'orchestrator.fallback'; reason: string; issues?: string[] }
  // The graph editor decided at a pause between waves (`orchestrator.reviseOn`): an edit that was
  // `applied` (the graph is now `version`), `refused` (it broke a rule - `issues` - or the person
  // said no), or `pending-approval` (it widens what the run does, or follows untrusted input, and
  // waits for the person: `widens`, `tainted`, `diff`). 'finish' ends the graph. A replay of a
  // resumed run announces its applied edits again.
  | {
      type: 'orchestrator.edit'
      version: number
      mode: 'edit' | 'finish'
      ops: IGraphEditOp[]
      reason: string
      trigger: GraphEditTrigger
      status: 'applied' | 'refused' | 'pending-approval'
      graph?: IGraphPlan
      definition?: PipelineDefinition
      diff?: string[]
      issues?: string[]
      widens?: string[]
      tainted?: boolean
    }
  | {
      type: 'replan.decision'
      mode: 'continue' | 'revise' | 'finish'
      reason: string
      cause: ReplanCause
      // Set when the replanner call itself failed (unparseable output, a schema mismatch, the
      // provider down after its retries) and `mode: 'continue'` is the fallback, not the model's
      // decision. The failure is the `error` event (phase 'replan') just before this one.
      failed?: true
      // Set with cause 'decision-model': the probability the decision model gave its choice.
      confidence?: number
    }
  // `config.decisionModel` was asked a question: its answer was used (`accepted`), or the
  // ordinary model call ran and `reason` says why.
  | IDecisionEvent
  | { type: 'final.text-delta'; delta: string }
  | { type: 'final.reasoning-delta'; delta: string }
  | { type: 'final'; text: string }
  | { type: 'log'; level: LogLevel; message: string }
  | { type: 'usage'; phase: UsagePhase; usage: IUsage }
  | {
      type: 'retry'
      phase: 'plan' | 'execute' | 'replan' | 'synthesize'
      attempt: number
      error: string
    }
  // A run-level cap was crossed; the run stops executing steps and
  // synthesizes. For kind 'tool-calls', `tokens` is the tool-call count.
  // `scope: 'tasks'`: the budget the tasks of a board share (`createTaskBoard`), not the run's own.
  | { type: 'budget.exceeded'; kind: BudgetKind; tokens: number; cap: number; scope?: 'tasks' }
  | {
      type: 'context.compacted'
      // tool-results = stale results inside a step's tool loop.
      scope: 'history' | 'trace' | 'tool-results'
      beforeTokens: number
      afterTokens: number
      // No summary could be written: the older part was shortened without one.
      fallback?: true
    }
  // `server`: the MCP server the skill came from (a skill served with `skills: true`).
  | { type: 'skill.activated'; name: string; by: 'plan' | 'tool'; server?: string }
  // find_tools found and activated these tools (search strategy).
  | { type: 'tools.discovered'; step: IPlanStep; query: string; names: string[] }
  // Only when the agent actually asks (onRequest is called).
  | {
      type: 'tool.approval-requested'
      id: string
      name: string
      input: unknown
      readOnly: boolean
      step?: IPlanStep
      // Set when a helper the model started is asking (see IToolApprovalRequest.subagent).
      subagent?: { id: string; depth: number }
      // See IToolApprovalRequest.mcpSkills.
      mcpSkills?: string[]
      // See IToolApprovalRequest.skill: the request is about an MCP server's skill.
      skill?: McpSkillConsentView
      // See IToolApprovalRequest.rule: an explicit 'ask' rule asked (its name or pattern).
      rule?: string
      // See IToolApprovalRequest.beyondGrant.
      beyondGrant?: true
      // See IToolApprovalRequest.summary: the tool's own words about the call, for the card.
      summary?: string
      // See IToolApprovalRequest.site: the request is about a site off the allow list.
      site?: EgressSite
      // See IToolApprovalRequest.siteWrite: a write to a site with access set up - method,
      // address, body and header names.
      siteWrite?: EgressSiteWrite
      // See IToolApprovalRequest.undoable: the call can be undone.
      undoable?: true
    }
  // automatic: true for rule / mode / timeout denials nobody decided on.
  // Automatic ALLOWs emit nothing, to keep the stream quiet.
  | {
      type: 'tool.approval-resolved'
      id: string
      name: string
      approved: boolean
      reason?: string
      automatic: boolean
      // The question was not answered: `onRequest` said `{ park: true }` (or a resumed run has no
      // answer for it yet), and the run parks at the end of the tool round with it.
      parked?: true
    }
  // The model asked the person a question (ask_user, config.askUser): `onQuestion` is being called.
  // `question` and the options are the MODEL's text, cleaned - show them as plain text. `subagent`:
  // a helper or a subagent of the run asks. With persistence.journal the id is the id of the item
  // the run parks on, if it parks (stable across attempts). Then 'user.question-answered' with the
  // same id: `action` 'choice' (the labels picked in `choice`), 'other' (the person's own words:
  // they go to the model as the tool's result and NEVER into an event), 'declined', 'timeout' or
  // 'stopped'; `automatic` when nobody decided (`reason`). A question the run parks on is
  // answered in the attempt that resumes it - nothing is emitted when it parks.
  | AskUserEvent<IPlanStep>
  // An MCP server asked the user for input during a tool call (`onElicitation` is being called).
  // `message`, `requestedSchema` and `url` are the SERVER's text: cleaned and capped, for a UI
  // to show - never instructions.
  | {
      type: 'mcp.elicitation-requested'
      id: string
      server: string
      // The tool call that asks: the tool's name as the model called it.
      tool: string
      mode: 'form' | 'url'
      message: string
      requestedSchema?: McpElicitationSchema
      url?: string
      step?: IPlanStep
      // Set when a helper the model started is the one whose call asks.
      subagent?: { id: string; depth: number }
    }
  // The question was answered. Never carries a value the user entered: `fields` are the NAMES
  // of the fields an accepted form was answered with. automatic: true when nobody decided (a
  // guard, a cap, a timeout, a failed handler, a stopped run) - `reason` says which, the tool
  // call fails, and no 'mcp.elicitation-requested' may have preceded it.
  | {
      type: 'mcp.elicitation-answered'
      id: string
      server: string
      tool: string
      action: 'accept' | 'decline' | 'cancel'
      automatic: boolean
      reason?: McpElicitationReason
      fields?: string[]
    }
  // `profile` is set when the parent chose one of the subagent's named profiles for this call.
  // The tree: `parentId` is the id of the subagent that made the call, or the `runId` of the run
  // when the run itself made it; `depth` is 1 for the run's own subagents, 2 for theirs, ...
  // `dynamic` marks a helper the model started with spawn_subagent (config.subagents.dynamic):
  // `role` is what the model wrote for it, `tools` the tool names it was given.
  | {
      type: 'subagent.start'
      id: string
      name: string
      task: string
      profile?: string
      parentId?: string
      depth?: number
      dynamic?: true
      role?: string
      tools?: string[]
    }
  // A child event, forwarded verbatim (long strings clipped).
  | { type: 'subagent.event'; id: string; name: string; event: AgentEvent }
  | { type: 'subagent.complete'; id: string; name: string; text: string; usage: IUsage }
  // `stopped` is set when the user stopped this subagent (RunControl.stopSubagent), as
  // opposed to it failing.
  // `usage`: what a dynamic helper had spent when it failed (already charged to the parent).
  | {
      type: 'subagent.error'
      id: string
      name: string
      error: string
      stopped?: boolean
      usage?: IUsage
    }
  // A message sent with RunControl.send is waiting for the next boundary.
  | { type: 'message.queued'; id: string; text: string }
  // A page context reached the run: with the run ('run') or with a message sent while it went
  // ('message', when that message is delivered). The KEYS only, never the values; `dropped` =
  // entries the caps, the cleaning or config.pageContext left out.
  | { type: 'page.context'; keys: string[]; at: 'run' | 'message'; dropped?: number }
  // The message reached the model. 'round' = between tool-calling rounds inside a step, so
  // the rest of that step can act on it (the replanner weighs it at the end of the step);
  // 'step' = at a step boundary, where it forces the replanner to look at the plan (in a graph: at
  // the end of a wave, once the graph editor's decision about it is on record);
  // 'final' = just before the answer is written.
  | { type: 'message.delivered'; id: string; text: string; at: 'round' | 'step' | 'final' }
  // A request of the web_fetch tool, or of web_search to its search API: allowed or refused by the
  // egress policy. `url` is origin and path only (a query string can carry a secret or the query).
  | { type: 'egress.request'; url: string; allowed: boolean; status?: number; reason?: string }
  // The agent wrote (or rewrote) a lesson. `sources` = what it named plus the pages fetched that run.
  | {
      type: 'skill.learned'
      name: string
      description: string
      update: boolean
      chars: number
      sources: string[]
    }
  | { type: 'skill.forgotten'; name: string }
  // A media tool (config.media) wrote a file: `path` is where (absolute), `mediaType` what its
  // bytes are, `bytes` its size. `references`: a generate_image call with `images` - whether those
  // pictures were sent (`used`; false: the model takes none), how many and their paths. The bytes
  // themselves are in the files, never in an event.
  | {
      type: 'media.generated'
      kind: 'image' | 'speech'
      path: string
      mediaType: string
      bytes: number
      model: string
      references?: IReferenceUse
      step?: IPlanStep
    }
  // An audio file was transcribed: one the user attached to the run ('attachment') or one the
  // model asked about ('tool'). `text` is what the model reads of it (cleaned and capped).
  | {
      type: 'media.transcribed'
      source: 'attachment' | 'tool'
      name: string
      text: string
      language?: string
      durationInSeconds?: number
      model: string
    }
  | { type: 'revisions.exceeded'; cap: number }
  // config.runLease: a renew answered false (`refused`), threw (`error`, the message in `error`) or
  // did not answer before the lease ran out (`expired`). The run is aborted at once and persists
  // nothing more: another worker may own it now. Fires once, before the run rejects with a
  // RunLeaseError (`lost: true`).
  | { type: 'lease.lost'; owner: string; reason: RunLeaseLostReason; error?: string }
  // The run parked (persistence.journal): it stops without failing, its snapshot is 'waiting',
  // and `agent.run()` resolves with `result.parked`. `items` are what it waits for.
  | { type: 'run.parked'; items: ParkedItem[]; at: number }
  // A resumed run stopped replaying its journal: the request made at `position` is not the one
  // recorded there, so from here the run is live. Positions only, never content.
  | { type: 'journal.diverged'; position: string; kind: 'model' | 'tool'; stage?: ModelCallStage }
  | { type: 'error'; error: Error; phase: 'plan' | 'execute' | 'replan' | 'synthesize' | 'init' }
  // A pipeline's own events (createPipeline): the run, each node visit, each edge decision.
  | PipelineEvent

// runId is set on every event of a run. Consumers that multiplex events across concurrent runs
// on the same agent should filter by it.
// seq / attempt order a run's events, across crashes and resumes: `attempt` is 1 for a fresh run
// and one more for every resume, `seq` counts the events of one attempt from 1. Ordered by
// (attempt, seq) the events of a run are a total order. Delivery is at-least-once: the step a
// crash interrupted runs again under the next attempt, so its events come again, with that
// attempt's numbers. A subagent.event envelope is numbered in the parent run; the child event
// inside keeps its own numbers. Events outside a run (createAgent's logs, agent.compact(), a
// pipeline's own pipeline.* events) carry none.
// nodeId / visit are set on the events a pipeline forwards from a node's agent (and on the
// pipeline.node.* events themselves).
export type AgentEvent = AgentEventBody & {
  runId?: string
  seq?: number
  attempt?: number
  nodeId?: string
  visit?: number
}

export type EventHandler = (event: AgentEvent) => void

// Synchronous callback fired right before each plan step starts executing.
// The caller can call `abort()` to cancel JUST that step (the rest of the
// run continues - the cancelled step records as blocked, the replanner is
// invoked next). This is distinct from the run-level AbortSignal, which
// terminates the whole run.
export interface IStepStartInfo {
  step: IPlanStep
  index: number
  abort: () => void
}

export interface IAgentRunOptions {
  // Required for fresh runs; ignored when resumeFromRunId is set (the
  // snapshot's input wins so the resumed run is deterministic against the
  // original prompt).
  input: string
  history?: IConversationTurn[]
  // With config.memory: the session this run reads and adds to, over config.sessionId. A resumed
  // run keeps the session it was started in.
  sessionId?: string
  // Audio the user attached (needs config.media.transcriptionModel; anything else is refused):
  // each file is transcribed once and its text is put under the input, marked as the content of
  // the user's file. Ignored on resume (the saved input already carries the transcripts).
  files?: IRunFile[]
  signal?: AbortSignal
  onEvent?: EventHandler
  onStepStart?: (info: IStepStartInfo) => void
  // What the PERSON said that began this run, word for word: their message, never text of a page, a
  // file, a task or a schedule. Only a run with it may set, change or cancel a schedule
  // (`config.schedules`). When it is not the whole input, or text of others reaches the model
  // (a tool's result, a page context, an attachment), the person is asked first. Not kept: give it
  // again on a resume.
  personWords?: string
  // The tools this run may use without the person, by name. It never widens anything: a call must
  // pass the mode, the rules and the catalogue as they are now, and one outside this list is asked in
  // EVERY mode, whatever a rule or an "always allow" says (the request has `beyondGrant`), without a
  // time limit. Its helpers share it; a subagent the host defined keeps its own config - the call to
  // it is what is judged. Kept in the snapshot: a resume cannot lose it. For runs nobody watches (a
  // schedule's).
  toolGrant?: readonly string[]
  /**
   * The person said yes to this `toolGrant`: the approval mode's own question is not asked for its
   * tools. Rules (`ask`, `deny`), `read-only`, what is asked every time, a question about a site
   * and a write with a site's key still hold. Not kept for a resume.
   */
  toolGrantApproved?: boolean
  // Resume a previously persisted run. Requires config.persistence.loadRun
  // to be implemented and the snapshot to be in a non-terminal state (i.e.
  // not 'complete'). The runner re-uses the saved runId, plan, trace, and
  // counters; the saved sandbox dir is recreated lazily but its prior
  // contents are gone unless keepSandbox was true on the original run.
  resumeFromRunId?: string
  // A fresh run's id, in place of a random UUID: a host that keys runs by ids of its own (a
  // session and a turn) gives one, so that a retry finds the same run. The rule of every runId,
  // ^[a-zA-Z0-9_-]{1,128}$. Refused together with resumeFromRunId (a resume keeps the id it
  // names), and refused when the id is taken: persistence.loadRun has a snapshot for it (resume
  // that run instead), or persistence.journal has entries for it. Never written over.
  runId?: string
  // Steer the run while it goes: control.send(text) puts a message in front of the model at
  // the next boundary, control.stopSubagent(id) stops one subagent. Make it with
  // createRunControl(); one control per run.
  control?: RunControl
  // With resumeFromRunId, for a run that parked: the answers to its pending items, by item id.
  // An 'approval' item takes a ToolApprovalAnswer; a 'tool' item takes its result,
  // `{ output }` or `{ error }` (untrusted: checked, cleaned and capped like any tool result).
  // An id that is not pending is refused; an item left unanswered parks the run again. Needs
  // persistence.journal. See the README, "Parking a run".
  answers?: Record<string, ParkAnswer>
  // What the user is looking at, given by the host (a flat record of strings, numbers, booleans):
  // `{ path: '/docs', title: 'Docs' }`. Cleaned and capped (config.pageContext), shown to the
  // planner, the executor, the replanner and the synthesizer in the USER prompt, fenced and labelled as data
  // the page supplied - never instructions, never a policy input. Ignored on resume (the
  // snapshot's context wins, like its input). See the README, "Page context".
  context?: PageContext
  // This run with or without the planner, whatever config.planning says (a host that plans a
  // hard request and answers a simple one at once). Ignored on resume: the plan is the
  // snapshot's.
  planning?: boolean | 'auto'
  // This run in another mode than config.mode ('plan' | 'orchestrator' | 'auto'). Ignored on
  // resume: a run resumes in the mode it started in.
  mode?: AgentMode
  // This run's thinking (reasoning effort), in place of config.thinking: a level ('none', 'low',
  // 'medium', 'high', ...), true, an object, or false for the provider's own default. A stage
  // with its own config.stageThinking entry keeps it; the other stages follow this value. The
  // helpers the run starts (subagents.dynamic, the Orchestrator mode's nodes) think as the run
  // does; a subagent the host defined keeps its own config. Undefined (the default): the config
  // decides. Applies on resume too (it is not part of the snapshot).
  thinking?: ThinkingSetting
}

// The answer to a parked 'tool' item: the result the tool would have returned, or its failure.
export type ToolResultAnswer = { output: unknown } | { error: string }

export type ParkAnswer = ToolApprovalAnswer | ToolResultAnswer

// One thing a parked run waits for. `id` is stable: derived from the item's journal position, so
// the same item has the same id however often the run is resumed.
//   'approval' - a question of the approval gate: a tool call to allow, or an MCP server's skill to
//                let in (`request.skill`). Answer with a ToolApprovalAnswer.
//   'tool'     - a tool call whose result comes from outside (the tool returned deferResult()).
//                Answer with a ToolResultAnswer. An ask_user question the host parked on
//                (`askUser.onQuestion` said `{ park: true }`) is one too: `toolName` 'ask_user',
//                `note` the question and its options as plain text, `id` the id of its
//                'user.question-asked' event; answer with `{ output: { choice: [label] } }`,
//                `{ output: { other: text } }` or `{ output: { declined: true } }`.
export type ParkedItem =
  | { id: string; kind: 'approval'; request: IToolApprovalRequest }
  | {
      id: string
      kind: 'tool'
      toolName: string
      // The input AFTER inputSanitizer.
      input: unknown
      // What the tool said about the result to come (deferResult({ note })).
      note?: string
      step?: IPlanStep
      // Set when a helper the model started made the call.
      subagent?: { id: string; depth: number }
    }

// A parked run: which run, what it waits for, and since when (epoch ms).
export interface IParkedRun {
  runId: string
  items: ParkedItem[]
  at: number
}

export interface IAgentRunResult {
  // The run's id: options.runId, the resumed run's, or the UUID a fresh run was given - the id of
  // its events and snapshots, and what resumeFromRunId takes. agent.run always sets it; it is
  // optional only so that a result made by hand (a test double) stays valid.
  runId?: string
  text: string
  plan: IPlan
  trace: IStepResult[]
  iterations: number
  usage: IUsage
  // Set when the run compacted the history it was given (the caller's array
  // is never mutated). Persist it in place of the old history.
  compactedHistory?: IConversationTurn[]
  // Set when the run was given a `control`: the messages sent with it that the run never got
  // to show the model (they arrived while the answer was being written). Send them as the
  // next run. A run that throws (abort, failure) cannot return it - read control.pending().
  undelivered?: string[]
  // The runner's record of what the run DID - `[done: ...]`: each tool it called and how the calls
  // ended, the media made (and whether generate_image's reference pictures were used), the helpers,
  // whether a question was answered. Absent when no tool ran. Keep it with the answer in the
  // history you pass to the next run: `withActionRecord(result.text, result.actionRecord)`. A run
  // that throws (a stop, a failure) carries it on the error: `actionRecordOf(err)`.
  actionRecord?: string
  // The one short line a conversation keeps of the run's page context, `(page: <title or path>)`:
  // keep it under the user's turn in the history you pass to the next run (the values themselves
  // are not kept). Absent without a context, or when it had neither a title nor a path.
  pageNote?: string
  // Set when the run PARKED instead of finishing (persistence.journal): `text` is '' and the
  // run waits for `parked.items`. Resume it with `resumeFromRunId` and `answers`.
  parked?: IParkedRun
}

// Snapshot of a run handed to IPersistence hooks. Each hook receives the
// fields most relevant at its lifecycle point; consumers should treat these
// as read-only.
//
// Resume semantics: stepIndex / iterations / revisions are the loop counters
// at the moment the snapshot was taken. On resume, the runner picks up at
// trace.length and inherits iterations/revisions so the per-run caps still
// apply across crashes.
export interface IRunSnapshot {
  runId: string
  startedAt: number
  // 'executing' and 'waiting' are the non-terminal statuses the runtime writes;
  // the others are written exactly once when the run resolves. ('planning' is
  // intentionally omitted - we never persist before the plan is in hand,
  // so there's no row in that state to query for.) 'waiting': the run parked
  // (persistence.journal) and waits for `parked.items`; resume it with `answers`.
  status: 'executing' | 'waiting' | 'complete' | 'failed' | 'cancelled'
  input: string
  history?: IConversationTurn[]
  // With config.memory: the run's session. A resume adds its answer there.
  sessionId?: string
  plan?: IPlan
  trace: IStepResult[]
  usage: IUsage
  // The Orchestrator mode: the graph, the definition the engine runs, and the visits that
  // finished, in the order they did (a resume answers them from here and runs the rest).
  orchestrator?: IOrchestratorSnapshot
  // Loop counters at snapshot time. iterations counts every executed step
  // (including those replaced by a revise), revisions counts replan revises.
  // stepIndex is the NEXT step index to execute within `plan.steps`; on
  // resume it should equal trace.length when the saved plan is still in play.
  stepIndex: number
  iterations: number
  revisions: number
  text?: string
  error?: string
  completedAt?: number
  // Running summary of trace[0, traceSummaryUpTo) once trace compaction has
  // kicked in; prompts render it in place of those steps.
  traceSummary?: string
  traceSummaryUpTo?: number
  // Skills activated so far (by the plan or by load_skill).
  activeSkills?: string[]
  // Tool calls made so far (counts against maxToolCalls on resume).
  toolCallCount?: number
  // IAgentRunOptions.toolGrant, if the run had one: it wins over the option of the resume.
  toolGrant?: string[]
  // What the user said while the run was going (RunControl.send), in order, and whether the
  // replanner has already weighed each. A resumed run keeps them: otherwise it would forget a
  // correction the user had already made. The last ones may still be waiting for the graph editor
  // (Orchestrator mode): `orchestrator.queued`.
  userUpdates?: { text: string; reconciled: boolean }[]
  // The page context in force (cleaned and capped: the latest one the run was given), so that a
  // resume prompts as the run did. Absent without one.
  pageContext?: CleanPageContext
  // Escalations so far (counts against escalation.maxPerRun on resume).
  escalations?: number
  // Helpers the model started so far (counts against subagents.dynamic.maxChildren on resume).
  subagentsSpawned?: number
  // Questions ask_user put to the person so far (counts against askUser.maxPerRun on resume).
  questionsAsked?: number
  // The attempt that wrote the snapshot: 1 for the run as first started, one more for every
  // resume (the `attempt` of its events). A resume records its attempt BEFORE any of its events
  // (onRunResume), so a crash at any point never lets two attempts share a number. Absent on a
  // snapshot written before the field existed: read as 1.
  attempt?: number
  // With config.runLease: the owner whose run wrote it (a store can refuse a write of anyone
  // else - fencing).
  leaseOwner?: string
  // Status 'waiting': what the run waits for. The rest of the snapshot is the run as it stood at
  // the start of the step that parked: a resume replays that step from the journal.
  parked?: IParkedRun
}

// Optional persistence facade. Write hooks fire at run start, after each
// step, and at run completion. Implementations decide what (if anything) to
// durably store. loadRun is consulted only when the caller asks for a resume
// via IAgentRunOptions.resumeFromRunId.
//
// Write hooks: errors are caught and logged at warn level - persistence
// failures must NEVER crash a run. Reads in loadRun, by contrast, propagate
// to the caller (a missing snapshot is a configuration / programmer error), and
// so does the resume write (onRunResume, or onStepComplete without it): a resume
// whose attempt is not on record is refused before it runs.
//
// A store must keep the LAST snapshot it was handed: a stopped Orchestrator-mode run does not wait
// for a checkpoint still being written, so its onRunComplete can come while onStepComplete is
// pending. The older snapshot must not replace the newer one: number the writes as they come, or
// make them one at a time.
export interface IPersistence {
  onRunStart?: (snapshot: IRunSnapshot) => void | Promise<void>
  onStepComplete?: (snapshot: IRunSnapshot) => void | Promise<void>
  onRunComplete?: (snapshot: IRunSnapshot) => void | Promise<void>
  // A resume is starting: the loaded snapshot with the NEW `attempt` (status 'executing'), written
  // before the resumed run emits anything, so that a crash before its first checkpoint still
  // leaves the attempt on record. Without it the same write goes to onStepComplete. Unlike the
  // other write hooks this one is NOT fail-open: a throw fails the resume (before anything ran) -
  // an attempt that is not on record would be reused by the next resume.
  onRunResume?: (snapshot: IRunSnapshot) => void | Promise<void>
  // The run parked: the snapshot with status 'waiting' and `parked`. Without it the same write
  // goes to onStepComplete. NOT fail-open: a throw fails the run - a park that is not on record
  // could not be resumed with its answers.
  onRunPark?: (snapshot: IRunSnapshot) => void | Promise<void>
  // Optional read hook used by agent.run({ resumeFromRunId }). Returns the
  // saved snapshot, or null when not found. Implementations that don't want
  // to support resume can simply omit this method.
  loadRun?: (runId: string) => IRunSnapshot | null | Promise<IRunSnapshot | null>
  // The call journal: every language-model response and every tool result of a run, appended as
  // it happens, so that a resume REPLAYS the step a crash (or a park) interrupted instead of
  // running it again: no request goes out for a recorded model call, no recorded tool call runs
  // twice. Needs loadRun. Appends are fail-closed: one that throws ends the run as failed. It
  // also makes parking possible. See src/journal.ts and the README, "Resume after crash".
  journal?: IRunJournal
}

// Where a run's journal is kept: an append-only list per run, read back whole on resume, in the
// order it was appended. Entries are plain JSON (bytes as base64, dates as ISO strings).
export interface IRunJournal {
  append: (runId: string, entry: IJournalEntry) => void | Promise<void>
  load: (runId: string) => IJournalEntry[] | Promise<IJournalEntry[]>
}

interface IJournalEntryBase {
  // Unique in the run: `a<attempt>:<kind>:<position>`.
  id: string
  // Where in the run the call was made, the same on every attempt: `<segment>.<n>` is the n-th
  // model call of a segment (`0` before the loop, `1`, `2`, ... the loop's iterations, `f` the
  // answer), `.t<i>` the i-th tool call of that model response, `.q<j>` a question asked inside
  // that tool call, `.m<k>` a model call made inside it, `/c<k>/` a run started inside it (a
  // helper, an in-process subagent).
  position: string
  // The attempt that appended it (IRunSnapshot.attempt).
  attempt: number
  // Epoch ms.
  at: number
}

// A language-model call and the response the run continued with.
export interface IJournalModelEntry extends IJournalEntryBase {
  kind: 'model'
  stage: ModelCallStage
  // sha256 of the request (prompt, tools, tool choice, response format), stable serialization.
  hash: string
  call: 'stream' | 'generate'
  // What the SDK needs to continue: the stream's parts (text, reasoning, tool calls, ...) or the
  // generated content, the finish reason and the provider's metadata.
  response: {
    parts?: Record<string, unknown>[]
    content?: Record<string, unknown>[]
    finishReason: unknown
    providerMetadata?: unknown
    meta?: { id?: string; modelId?: string; timestamp?: string }
  }
  // What the call cost when it ran. A replay is not charged again.
  usage: IUsage
}

// A tool call and its result, as the model saw it (after the output cap).
export interface IJournalToolEntry extends IJournalEntryBase {
  kind: 'tool'
  // The id of the model entry whose response asked for the call.
  parent: string
  tool: string
  // sha256 of the tool name and its arguments.
  hash: string
  ok: boolean
  // ok: what the model was shown, and the result itself when it is small.
  model?: unknown
  output?: unknown
  // !ok: the error the model was shown.
  error?: { name: string; message: string }
  // The result came from outside: the answer to a deferred call.
  answered?: true
}

// Something the run parked on: a question nobody answered yet, a tool call whose result comes
// from outside.
export interface IJournalPendingEntry extends IJournalEntryBase {
  kind: 'pending'
  parent: string
  hash: string
  item: ParkedItem
  // What a tool with a preflight showed on the card of this question (`schedule_set`): the
  // answer is to that card, whenever it comes.
  card?: string
}

// The answer to a question of the approval gate (from `onRequest`, or from `answers`).
export interface IJournalAnswerEntry extends IJournalEntryBase {
  kind: 'answer'
  parent: string
  hash: string
  itemId: string
  // IJournalPendingEntry.card, of the question this answers.
  card?: string
  answer: { approved: boolean; reason?: string; remember?: boolean }
}

export type IJournalEntry =
  IJournalModelEntry | IJournalToolEntry | IJournalPendingEntry | IJournalAnswerEntry

// What a run in the Orchestrator mode keeps in its snapshot.
export interface IOrchestratorSnapshot {
  // The planner's graph and its definition: a resume starts the engine from them.
  graph: IGraphPlan
  definition: PipelineDefinition
  visits: IGraphVisitRecord[]
  // The versions after the planner's (applied edits), and what the engine was handed for each, by
  // the wave it was applied before: a resume hands them again at the same waves.
  versions?: IGraphVersion[]
  revisions?: IGraphRevisionRecord[]
  // The last wave boundary the run passed: up to it a resume replays, never asking the editor.
  wave?: number
  // The person's messages the run had not taken yet: one entry for each of the LAST `userUpdates`,
  // whose texts they are. A resume puts them back in the queue, for the graph editor or the answer.
  // Only in a checkpoint of a run that is going: a run that ended gave them back as `undelivered`.
  queued?: { context?: PageContext }[]
}

// An applied edit as the engine was handed it.
export interface IGraphRevisionRecord {
  atWave: number
  version: number
  definition?: PipelineDefinition
  enqueue?: { nodeId: string; from: string[] }[]
  finish?: boolean
  reason?: string
}

// A finished visit of a node: a resume answers it from here instead of running it again.
export interface IGraphVisitRecord {
  nodeId: string
  visit: number
  text: string
  route?: string
  reason?: string
  // The visit failed (the graph's editor was asked).
  failed?: string
  // Tools it called that read what the run does not control (an edit after it is tainted).
  untrusted?: string[]
}
