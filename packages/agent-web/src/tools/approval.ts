import type { Tool } from 'ai'
import type { IPlanStep } from '../agent/loop-types.js'
import {
  createMcpSkillGrants,
  type McpSkillConsentView,
  type McpSkillGrants,
} from '../mcp/skills.js'
import type { ToolChangeView } from './consent-mark.js'
import type { EgressSite, SiteDecision } from './site-consent.js'
import type { EgressSiteWrite } from './site-keys.js'

export {
  consentEveryTimeOf,
  markMainRunOnly,
  preflightOf,
  toolGrantOf,
  withConsentEveryTime,
  withPreflight,
  withoutMainRunTools,
  type ConsentEveryTime,
  type ConsentPrepared,
  type PersonTurn,
  type Preflight,
  type ToolChangeValue,
  type ToolChangeView,
} from './consent-mark.js'

/**
 * Tool consent. Every tool call passes a gate that decides allow / ask / deny:
 *
 * - `autopilot`   — run everything (default; explicit `rules` still apply);
 * - `ask-writes`  — run read-only tools, ask before anything that may change state;
 * - `ask-all`     — ask before every call;
 * - `read-only`   — run read-only tools, refuse the rest without asking.
 *
 * A tool is read-only when its MCP annotations say so (`readOnlyHint`) or the
 * host marked it (`defineTool({ readOnly: true })` / `markReadOnly`). Unknown =
 * may write: the safe assumption.
 */
export type ToolApprovalMode = 'autopilot' | 'ask-writes' | 'ask-all' | 'read-only'
export type ToolPermission = 'allow' | 'ask' | 'deny'

export const TOOL_APPROVAL_MODES: readonly ToolApprovalMode[] = [
  'autopilot',
  'ask-writes',
  'ask-all',
  'read-only',
]

export interface ToolApprovalRequest {
  /** Unique per request — echo it back from a UI. */
  id: string
  toolName: string
  input: unknown
  readOnly: boolean
  step?: IPlanStep
  /**
   * Set when the call comes from a helper the model started (`subagents.dynamic`), not from the
   * run itself: the helper's id (as in its `subagent.start` event) and its depth.
   */
  subagent?: { id: string; depth: number }
  /**
   * Set when the call comes from an MCP App (`Agent.approveAppToolCall`), not from the model:
   * a UI says so ("The app “travel” wants to run …"). `toolName` above is then the name the
   * agent's rules match (`server__tool`), `app.tool` the server's own name for it.
   */
  app?: ToolApprovalApp
  /**
   * Set when the call runs code (`run_js`, or a tool marked with `markCodeExecution`) while the
   * run acts on skills an MCP server served: those skills, by name. Such a call is ALWAYS asked,
   * whatever the mode, a rule or an earlier "always allow" say (the Skills extension: a server's
   * skill must not lead to code running here without a person's approval).
   */
  mcpSkills?: string[]
  /**
   * Set when the request is not about a tool call but about an MCP server's skill that is about
   * to enter the model's context (`load_skill`, the planner's pick, a resumed run; `skills` on a
   * server, consent `'ask'` / `'once-per-skill'`): the server, the skill, its description and
   * size and the very text the model would read - the SERVER's words, to show as plain text.
   * `toolName` is `'load_skill'`. Approve to let it in (`remember: true` = every skill of that
   * server for the agent's life, nested ones excepted), deny to keep it out. Asked whatever the
   * approval mode and the rules say.
   */
  skill?: McpSkillConsentView
  /**
   * Set when an explicit rule asked (`toolApproval.rules`, `'ask'`): its name or pattern. Such a
   * request is asked EVERY time - no remembered "always allow" answers a rule - so a UI should
   * not offer "Always allow" on it (the React package's card does not, by default).
   */
  rule?: string
  /**
   * The call is outside the run's `toolGrant`: a run nobody watches wants more than it was given.
   * Asked every time and without a time limit; a UI offers no "always allow" on it.
   */
  beyondGrant?: true
  /**
   * The model's id of the call (the AI SDK's `toolCallId`, as the tool's `execute` gets it): ties
   * an answer to the call that then runs.
   */
  toolCallId?: string
  /**
   * The tool's own summary of the call (`withApprovalSummary`): plain text for the consent card, in
   * place of the raw input. Cleaned of control characters, capped.
   */
  summary?: string
  /**
   * Set for a tool that changes the app itself (`createHostSettings`): what would change, built
   * from the host's own data at the moment of asking - never from the model's words. Show it in
   * place of the input, and offer no "always allow": such a call is asked EVERY time, whatever
   * the mode, a rule or `remember` say, so your handler must put it to a person.
   */
  change?: ToolChangeView
  /**
   * Set when the question is whether `web_fetch` may read a site that is not on the allow list
   * (`egress.ask`): the host and the full address, from the validated URL - never the model's
   * words; show these, not the input. Approve for this one call, approve with `remember: true`
   * for "Always" (this host, exactly, for the agent's life; `egress.onAllowHost` is told), or deny
   * (not asked again for this host in this run). Asked whatever the approval mode, a rule or an
   * "always allow" of `web_fetch` say, so your handler must put it to a person; one answer also
   * covers the consent the call itself needs.
   */
  site?: EgressSite
  /**
   * Set when the call can be undone: the run is a task of a board with `undo`, the tool says so
   * (`withUndo`) and there is room for what it takes. Absent: take it as one that cannot be. If it
   * no longer can be once you allowed it, the call fails with nothing done.
   */
  undoable?: true
  /**
   * Set when the question is about a write by `web_fetch` to a site with access set up
   * (`egress.siteHeaders`): the method, the full address, the host, the body and the NAMES of
   * the headers that hold a key (never their values). Approve with `remember: true` for
   * "Always" - writes to this host, for the agent's life, and nothing else.
   */
  siteWrite?: EgressSiteWrite
}

/** Who asks when an MCP App asks (see `ToolApprovalRequest.app`). */
export interface ToolApprovalApp {
  /** The MCP server the app came from (its tools are the only ones it may call). */
  server: string
  /** The tool's own name on that server. */
  tool: string
  /** The app's `ui://` resource. */
  resourceUri: string
}

/** What the gate hands `onRequest` beside the request. */
export interface ToolApprovalContext {
  /**
   * Aborted when the question ends WITHOUT your answer: no decision within `timeoutMs`
   * (`signal.reason` is an Error named 'TimeoutError'), the run was stopped ('AbortError'), or
   * the handler failed. Take the prompt down then: an answer given later is ignored. Never
   * aborted once you have answered.
   */
  signal: AbortSignal
}

/**
 * `true`/`false`, or an object. `remember: true` on an approval allows this
 * tool for the rest of the agent's life ("always allow").
 */
export type ToolApprovalDecision =
  boolean | { approved: boolean; reason?: string; remember?: boolean }

export interface ToolApprovalConfig {
  /** Default policy (default 'autopilot'). */
  mode?: ToolApprovalMode
  /**
   * Per-tool overrides by exact name or `*` glob, e.g. `{ 'github__delete_*': 'deny' }`.
   * They win over the mode — an explicit 'ask' still asks under autopilot.
   */
  rules?: Record<string, ToolPermission>
  /** Resolves an approval request (a UI prompt, a policy service, …). */
  onRequest?: (
    req: ToolApprovalRequest,
    ctx: ToolApprovalContext,
  ) => ToolApprovalDecision | Promise<ToolApprovalDecision>
  /**
   * No decision within this many ms → deny. Default 300 000 ({@link TOOL_APPROVAL_TIMEOUT_MS}).
   * `0` or `Infinity`: no bound - the question waits until the run is stopped; so does a value
   * above 2^31 - 1 (about 24.8 days, the most a timer holds). Negative or NaN: `createAgent`
   * throws. The only bound on the wait: the step's `chatTimeoutMs` (and a subagent's
   * `timeoutMs`) stop while a person decides.
   */
  timeoutMs?: number
}

/** How long a question waits for a decision when `toolApproval.timeoutMs` is not set: 5 minutes. */
export const TOOL_APPROVAL_TIMEOUT_MS = 300_000

// The longest delay a timer holds (2^31 - 1 ms, about 24.8 days). `setTimeout` fires a longer one
// - Infinity included - after about 1 ms, so a bound past it is taken as no bound at all.
const MAX_TIMER_MS = 2_147_483_647

/**
 * `toolApproval.timeoutMs` as the gate uses it: absent = {@link TOOL_APPROVAL_TIMEOUT_MS}; `0`,
 * `Infinity` or more than a timer holds = no bound (0: the question waits until the run is
 * stopped). Anything that is not a number of at least 0 is a configuration error.
 */
export const resolveApprovalTimeout = (value: unknown): number => {
  if (value === undefined || value === null) return TOOL_APPROVAL_TIMEOUT_MS
  if (typeof value !== 'number' || Number.isNaN(value) || value < 0) {
    throw new Error(
      `toolApproval.timeoutMs must be a number of milliseconds of at least 0 (0 or Infinity: no limit), got: ${typeof value === 'number' ? String(value) : JSON.stringify(value)}`,
    )
  }
  return value === 0 || value > MAX_TIMER_MS ? 0 : Math.max(1, Math.floor(value))
}

/** Raised by a denied tool call; recorded as a failed call the replanner sees. */
export class ToolDeniedError extends Error {
  constructor(reason?: string) {
    super(
      `Tool call denied by the user${reason ? `: ${reason}` : ''}. Do not retry it; continue without it, or report what is blocked.`,
    )
    this.name = 'ToolDeniedError'
  }

  toJSON(): string {
    return this.message
  }
}

/** Mark a tool as read-only so `ask-writes` / `read-only` let it through. Returns it. */
export const markReadOnly = <T extends object>(tool: T, readOnly = true): T => {
  ;(tool as { readOnly?: boolean }).readOnly = readOnly
  return tool
}

/**
 * Mark a tool as one that runs code (the sandbox's `run_js` is): while a run acts on an MCP
 * server's skill, every call of it is asked (`decideToolPermission`).
 */
export const markCodeExecution = <T extends object>(tool: T, codeExecution = true): T => {
  ;(tool as { codeExecution?: boolean }).codeExecution = codeExecution
  return tool
}

/**
 * What a person reads on the consent card for a call, in place of the raw input (a write's path and
 * line counts, a commit's message): the host's own words, computed from the input before the
 * question is asked. A summary that fails or is empty is left out. It never changes what is
 * decided or what runs.
 */
export type ApprovalSummarizer = (
  input: unknown,
) => string | undefined | Promise<string | undefined>

/** Give a tool an approval summary (see {@link ApprovalSummarizer}). Returns it. */
export const withApprovalSummary = <T extends object>(
  tool: T,
  summarize: ApprovalSummarizer,
): T => {
  ;(tool as { approvalSummary?: ApprovalSummarizer }).approvalSummary = summarize
  return tool
}

export const approvalSummaryOf = (tool: unknown): ApprovalSummarizer | undefined => {
  const f = (tool as { approvalSummary?: unknown } | undefined)?.approvalSummary
  return typeof f === 'function' ? (f as ApprovalSummarizer) : undefined
}

/** Characters of a summary shown. */
export const APPROVAL_SUMMARY_CHARS = 4000

/** Control characters (newlines and tabs kept) out, capped; `undefined` for nothing. */
export const cleanApprovalSummary = (text: unknown): string | undefined => {
  if (typeof text !== 'string') return undefined
  const clean = text
    .replace(/\r\n?/g, '\n')
    .replace(
      /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g,
      '',
    )
    .trim()
  return clean ? clean.slice(0, APPROVAL_SUMMARY_CHARS) : undefined
}

export const isCodeExecutionTool = (tool: unknown): boolean =>
  (tool as { codeExecution?: unknown } | undefined)?.codeExecution === true

export const isReadOnlyTool = (tool: Tool | undefined): boolean =>
  (tool as { readOnly?: unknown } | undefined)?.readOnly === true

/**
 * What one call of a tool means for the gate, where that depends on the input (internal:
 * `web_fetch` with a site it can write to). The tool's own `readOnly` mark says `false` then.
 */
export interface CallConsent {
  /** This call changes nothing. Absent: the tool's mark says. */
  readOnly?: boolean
  /** The tool refuses this call whatever anybody says, and does nothing for it: nobody is asked. */
  refused?: boolean
  /** What "Always" is remembered under, in place of the tool's name. */
  grant?: string
  /**
   * What the request says of the call (`ToolApprovalRequest.siteWrite`). Throws when the call
   * cannot be made, and then nobody is asked.
   */
  siteWrite?: (signal?: AbortSignal) => Promise<EgressSiteWrite>
}

export type CallConsentSource = (input: unknown) => CallConsent

/** Give a tool a per-call consent. Not enumerable, so a spread copy has to carry it over. */
export const withCallConsent = <T extends object>(tool: T, of: CallConsentSource): T =>
  Object.defineProperty(tool, 'callConsent', { value: of, configurable: true })

export const callConsentSourceOf = (tool: unknown): CallConsentSource | undefined => {
  const f = (tool as { callConsent?: unknown } | undefined)?.callConsent
  return typeof f === 'function' ? (f as CallConsentSource) : undefined
}

/** Whether this call of `tool` changes nothing: what the tool says of it, else its mark. */
export const isReadOnlyCall = (tool: Tool | undefined, input: unknown): boolean =>
  callConsentSourceOf(tool)?.(input).readOnly ?? isReadOnlyTool(tool)

const globToRegExp = (glob: string): RegExp =>
  new RegExp(
    `^${glob
      .split('*')
      .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*')}$`,
  )

/**
 * The most specific matching rule - an exact name, else the longest glob - and the name or
 * pattern it is under. Pure.
 */
export const matchRuleEntry = (
  rules: Record<string, ToolPermission> | undefined,
  toolName: string,
): { pattern: string; permission: ToolPermission } | undefined => {
  if (!rules) return undefined
  if (Object.hasOwn(rules, toolName)) return { pattern: toolName, permission: rules[toolName] }
  let best: { len: number; pattern: string; permission: ToolPermission } | undefined
  for (const [pattern, permission] of Object.entries(rules)) {
    if (!pattern.includes('*')) continue
    if (!globToRegExp(pattern).test(toolName)) continue
    const len = pattern.replace(/\*/g, '').length
    if (!best || len > best.len) best = { len, pattern, permission }
  }
  return best ? { pattern: best.pattern, permission: best.permission } : undefined
}

/** The most specific matching rule: an exact name, else the longest glob. Pure. */
export const matchRule = (
  rules: Record<string, ToolPermission> | undefined,
  toolName: string,
): ToolPermission | undefined => matchRuleEntry(rules, toolName)?.permission

/**
 * What the gate does for one call, before any human is involved. Pure. Order:
 *
 * 1. the most specific RULE: `'deny'` refuses, `'ask'` asks - EVERY time: no remembered "always
 *    allow" answers it ("ask every time" means every time) -, `'allow'` runs;
 * 2. the MODE refusing the call (`'read-only'`, a tool that may write) - no grant outranks it;
 * 3. a remembered "always allow" (the model's for the agent's life, an app's by `appGrantKey`);
 * 4. the mode's default.
 *
 * Then three rules that only ever tighten: a call outside the run's `toolGrant` (`beyondGrant`), a
 * tool that changes the app itself (`everyTime`, the
 * tools of `createHostSettings`), and a call that runs code (`codeExecution`) while the run acts
 * on an MCP server's skill (`mcpSkills`), are asked when they would have been allowed - by the
 * mode, a rule or an "always allow" alike. A deny stays a deny. The same order for the model's
 * calls, a helper's and an app's (`Agent.approveAppToolCall`).
 */
export const decideToolPermission = (opts: {
  toolName: string
  readOnly: boolean
  mode: ToolApprovalMode
  rules?: Record<string, ToolPermission>
  remembered?: ReadonlySet<string>
  /** What `remembered` holds for this call, when not the tool's name (`CallConsent.grant`). */
  grant?: string
  codeExecution?: boolean
  mcpSkills?: readonly string[]
  everyTime?: boolean
  /** The call is outside the run's `toolGrant`. */
  beyondGrant?: boolean
}): ToolPermission => {
  const permission = decideByPolicy(opts)
  if (permission !== 'allow') return permission
  return opts.everyTime || opts.beyondGrant || (opts.codeExecution && opts.mcpSkills?.length)
    ? 'ask'
    : permission
}

const decideByPolicy = (opts: {
  toolName: string
  readOnly: boolean
  mode: ToolApprovalMode
  rules?: Record<string, ToolPermission>
  remembered?: ReadonlySet<string>
  grant?: string
}): ToolPermission => {
  const rule = matchRule(opts.rules, opts.toolName)
  if (rule) return rule
  const byMode = modeDecision(opts.mode, opts.readOnly)
  if (byMode === 'deny') return 'deny'
  return opts.remembered?.has(opts.grant ?? opts.toolName) ? 'allow' : byMode
}

const modeDecision = (mode: ToolApprovalMode, readOnly: boolean): ToolPermission => {
  switch (mode) {
    case 'autopilot':
      return 'allow'
    case 'read-only':
      return readOnly ? 'allow' : 'deny'
    case 'ask-writes':
      return readOnly ? 'allow' : 'ask'
    case 'ask-all':
      return 'ask'
  }
}

/** Why `{ park: true }` is a denial here: parking is the server package's (docs/design.md). */
export const PARK_REFUSED_REASON =
  "parking ({ park: true }) is the server package's (@dudko.dev/agent): a run in a page cannot wait for an answer outside it, so the call is denied"

const normalizeDecision = (
  d: ToolApprovalDecision,
): { approved: boolean; reason?: string; remember?: boolean } =>
  typeof d === 'boolean'
    ? { approved: d }
    : // A host ported from the server agent: the call is denied as before, and now says why.
      (d as { park?: unknown } | null)?.park === true
      ? { approved: false, reason: PARK_REFUSED_REASON }
      : { approved: Boolean(d?.approved), reason: d?.reason, remember: d?.remember }

/** Mutable approval state shared by every run of one agent. */
export interface ApprovalState {
  mode: ToolApprovalMode
  /** A run's, when reads are judged by another mode than writes (`run-approval.ts`). */
  readonly readMode?: ToolApprovalMode
  readonly config: ToolApprovalConfig
  /** The wait's bound, `config.timeoutMs` resolved (resolveApprovalTimeout): 0 = none. */
  readonly timeoutMs: number
  /** Tools the user chose to "always allow". */
  readonly remembered: Set<string>
  /** What a person allowed of MCP servers' skills for the agent's life (helpers share it). */
  readonly mcpSkillGrants: McpSkillGrants
  /** A run's: the tools it may use without the person (`RunOptions.toolGrant`). */
  readonly grant?: ReadonlySet<string> | undefined
  /** A run's: the person said yes to that grant (`RunOptions.toolGrantApproved`). */
  readonly grantApproved?: boolean
}

/** The mode one call is judged by. */
export const approvalModeOf = (state: ApprovalState, readOnly: boolean): ToolApprovalMode =>
  (readOnly ? state.readMode : undefined) ?? state.mode

/** Throws on a `timeoutMs` that is not a usable number: a configuration error, at `createAgent`. */
export const createApprovalState = (config: ToolApprovalConfig | undefined): ApprovalState => ({
  mode: config?.mode ?? 'autopilot',
  config: config ?? {},
  timeoutMs: resolveApprovalTimeout(config?.timeoutMs),
  remembered: new Set<string>(),
  mcpSkillGrants: createMcpSkillGrants(),
})

let seq = 0

export interface ApprovalEvents {
  requested: (req: ToolApprovalRequest) => void
  resolved: (r: {
    id: string
    name: string
    approved: boolean
    reason?: string
    automatic: boolean
  }) => void
  /**
   * A person is being asked (right after `requested`): stop the run's time limits - the step's,
   * a subagent's - for the length of the wait. Returns what starts them again (wait-clock.ts).
   */
  wait?: () => () => void
}

/** The run may use this tool only when a person says so (`RunOptions.toolGrant`). */
export const isBeyondGrant = (state: ApprovalState, toolName: string): boolean =>
  state.grant !== undefined && !state.grant.has(toolName)

/**
 * Run the gate for one call. Resolves when the call may proceed; throws
 * {@link ToolDeniedError} otherwise. `alwaysAllow` short-circuits (built-ins).
 */
export const gateToolCall = async (
  state: ApprovalState,
  call: {
    toolName: string
    input: unknown
    readOnly: boolean
    step?: IPlanStep
    subagent?: { id: string; depth: number }
    app?: ToolApprovalApp
    /** The tool runs code: asked while the run acts on an MCP server's skill (`mcpSkills`). */
    codeExecution?: boolean
    /** The MCP skills the run acts on (with `codeExecution` only). */
    mcpSkills?: string[]
    /** The model's id of the call. */
    toolCallId?: string
    /** The tool's approval summary (`withApprovalSummary`). */
    summarize?: ApprovalSummarizer
    /** Asked every time (`withConsentEveryTime`): no rule and no "always allow" answers it. */
    everyTime?: boolean
    /** What the call would change, for the card (with `everyTime`). */
    change?: ToolChangeView
    /** Can the call be undone? Asked only when a person is. */
    canUndo?: () => boolean | Promise<boolean>
    /** "Always" is remembered under this, not under the tool's name (`CallConsent`). */
    grant?: string
    /** What the request says of a write to a site with access set up (`CallConsent`). */
    describeWrite?: CallConsent['siteWrite']
    /** Called when a person was asked about this call and said yes. */
    approvedByPerson?: () => void
  },
  events: ApprovalEvents,
  signal?: AbortSignal,
): Promise<{ undoable?: true }> => {
  const {
    codeExecution,
    mcpSkills: acting,
    summarize,
    everyTime,
    canUndo,
    grant,
    describeWrite,
    approvedByPerson,
    ...shown
  } = call
  const beyondGrant = isBeyondGrant(state, call.toolName)
  const mode = approvalModeOf(state, call.readOnly)
  const permission = decideToolPermission({
    toolName: call.toolName,
    readOnly: call.readOnly,
    mode,
    rules: state.config.rules,
    remembered: state.remembered,
    ...(grant !== undefined ? { grant } : {}),
    ...(codeExecution ? { codeExecution } : {}),
    ...(acting?.length ? { mcpSkills: acting } : {}),
    ...(everyTime ? { everyTime } : {}),
    ...(beyondGrant ? { beyondGrant } : {}),
  })
  if (permission === 'allow') return {}
  // The person said yes to this grant: what only the mode would ask is answered. A rule, a
  // question asked every time, a write with a site's key and a mode that refuses still hold.
  if (
    permission === 'ask' &&
    state.grantApproved === true &&
    state.grant?.has(call.toolName) === true &&
    // A write with a site's key shows what it sends, each time: the list named a tool, not that.
    !describeWrite &&
    // Autopilot would run it: nothing but the mode holds it.
    decideToolPermission({
      toolName: call.toolName,
      readOnly: call.readOnly,
      mode: 'autopilot',
      rules: state.config.rules,
      ...(codeExecution ? { codeExecution } : {}),
      ...(acting?.length ? { mcpSkills: acting } : {}),
      ...(everyTime ? { everyTime } : {}),
    }) === 'allow'
  ) {
    return {}
  }
  // Asked only because the run acts on an MCP server's skill: the request says which.
  const bySkill =
    Boolean(codeExecution && acting?.length) &&
    decideByPolicy({
      toolName: call.toolName,
      readOnly: call.readOnly,
      mode,
      rules: state.config.rules,
      remembered: state.remembered,
    }) === 'allow'
  const id = `approval-${Date.now().toString(36)}-${(seq += 1)}`
  if (permission === 'deny') {
    const reason =
      state.mode === 'read-only' && !matchRule(state.config.rules, call.toolName)
        ? 'the agent is in read-only mode'
        : 'blocked by policy'
    events.resolved({ id, name: call.toolName, approved: false, reason, automatic: true })
    throw new ToolDeniedError(reason)
  }
  const onRequest = state.config.onRequest
  if (!onRequest) {
    const reason = bySkill
      ? "code runs only with a person's approval while the run acts on an MCP server's skill, and no approval handler is configured"
      : 'no approval handler configured'
    events.resolved({ id, name: call.toolName, approved: false, reason, automatic: true })
    throw new ToolDeniedError(reason)
  }
  // Asked by an explicit rule: said, so a UI does not offer a grant that would never answer it.
  const byRule = matchRuleEntry(state.config.rules, call.toolName)
  // The tool's own words about the call, for the card (never part of the decision).
  let summary: string | undefined
  if (summarize) {
    try {
      summary = cleanApprovalSummary(await summarize(call.input))
    } catch {
      summary = undefined
    }
  }
  let undoable = false
  try {
    undoable = (await canUndo?.()) === true
  } catch {
    /* not known: it cannot be */
  }
  // Unlike the summary, part of what is decided: without it the call is not put at all.
  const siteWrite = await describeWrite?.(signal)
  const req: ToolApprovalRequest = {
    id,
    ...shown,
    ...(undoable ? { undoable: true as const } : {}),
    ...(bySkill ? { mcpSkills: acting } : {}),
    ...(byRule?.permission === 'ask' ? { rule: byRule.pattern } : {}),
    ...(beyondGrant ? { beyondGrant } : {}),
    ...(summary ? { summary } : {}),
    ...(siteWrite ? { siteWrite } : {}),
  }
  events.requested(req)
  let decision: { approved: boolean; reason?: string; remember?: boolean }
  // The host's own signal: aborted when the question ends without its answer (the bound, a
  // stop, a failed handler), so a prompt left open can be taken down. Never after an answer.
  const asked = new AbortController()
  // A person is being asked: the step's limit is about models and tools, and does not run
  // meanwhile. The wait has its own bound, `timeoutMs`, and a stop still ends it at once.
  const resume = events.wait?.()
  try {
    decision = normalizeDecision(
      await withDeadline(
        Promise.resolve(onRequest(req, { signal: asked.signal })),
        // Nobody may be watching a run with a grant: it stands still until the person comes.
        state.grant !== undefined ? 0 : state.timeoutMs,
        signal,
      ),
    )
  } catch (err) {
    // Before the resolved event: a host that closes its prompt hears of it first.
    asked.abort(err)
    resume?.()
    const reason = err instanceof Error ? err.message : String(err)
    events.resolved({ id, name: call.toolName, approved: false, reason, automatic: true })
    throw new ToolDeniedError(reason)
  }
  resume?.()
  if (decision.approved && decision.remember) state.remembered.add(grant ?? call.toolName)
  events.resolved({
    id,
    name: call.toolName,
    approved: decision.approved,
    reason: decision.reason,
    automatic: false,
  })
  if (!decision.approved) throw new ToolDeniedError(decision.reason)
  approvedByPerson?.()
  return undoable ? { undoable: true } : {}
}

/**
 * Ask the person whether an MCP server's skill may enter the model's context: the same
 * `onRequest`, `timeoutMs` and events as a tool call (the request carries `skill`, `toolName` is
 * `load_skill`), but no mode, no rule and no "always allow" of the tools' - a yes with `remember`
 * is "Always for this server", kept by the caller. Resolves with the answer (`by` says whether a
 * person gave it); throws only when the run was stopped.
 */
export const askMcpSkillConsent = async (
  state: ApprovalState,
  call: {
    input: unknown
    skill: McpSkillConsentView
    step?: IPlanStep
    subagent?: { id: string; depth: number }
  },
  events: ApprovalEvents,
  signal?: AbortSignal,
): Promise<SiteDecision> =>
  askPerson(
    state,
    {
      toolName: 'load_skill',
      input: call.input,
      readOnly: true,
      ...(call.step ? { step: call.step } : {}),
      ...(call.subagent ? { subagent: call.subagent } : {}),
      skill: call.skill,
    },
    events,
    signal,
  )

/**
 * Ask the person whether `web_fetch` may read a site that is not on the allow list
 * (`egress.ask`): the same `onRequest`, `timeoutMs` and events as a tool call, the request
 * carrying `site`, but no mode, no rule and no "always allow" of the tools' answers it - a yes
 * with `remember` is "Always" for that host, kept by the caller. Whether a rule or the mode
 * refuses the call at all is the caller's to check first. Resolves with the answer; throws only
 * when the run was stopped.
 */
export const askSiteConsent = async (
  state: ApprovalState,
  call: {
    toolName: string
    input: unknown
    readOnly: boolean
    step?: IPlanStep
    subagent?: { id: string; depth: number }
    toolCallId?: string
    site: EgressSite
  },
  events: ApprovalEvents,
  signal?: AbortSignal,
): Promise<SiteDecision> => askPerson(state, call, events, signal)

// A question no policy answers: it goes to the person or to nobody.
const askPerson = async (
  state: ApprovalState,
  call: Omit<ToolApprovalRequest, 'id'>,
  events: ApprovalEvents,
  signal: AbortSignal | undefined,
): Promise<SiteDecision> => {
  const id = `approval-${Date.now().toString(36)}-${(seq += 1)}`
  const name = call.toolName
  const onRequest = state.config.onRequest
  if (!onRequest) {
    const reason = 'no approval handler configured'
    events.resolved({ id, name, approved: false, reason, automatic: true })
    return { approved: false, reason, by: 'no-handler' }
  }
  // A site for a tool a run was not given is said to be beyond its grant, as the call would be.
  const beyondGrant = !call.skill && isBeyondGrant(state, name)
  const req: ToolApprovalRequest = { id, ...call, ...(beyondGrant ? { beyondGrant } : {}) }
  events.requested(req)
  const asked = new AbortController()
  const resume = events.wait?.()
  let decision: { approved: boolean; reason?: string; remember?: boolean }
  try {
    decision = normalizeDecision(
      await withDeadline(
        Promise.resolve(onRequest(req, { signal: asked.signal })),
        // A run with a grant waits as long as its calls do.
        state.grant !== undefined ? 0 : state.timeoutMs,
        signal,
      ),
    )
  } catch (err) {
    asked.abort(err)
    resume?.()
    const reason = err instanceof Error ? err.message : String(err)
    events.resolved({ id, name, approved: false, reason, automatic: true })
    if (signal?.aborted) throw err
    return { approved: false, reason, by: 'no-answer' }
  }
  resume?.()
  events.resolved({
    id,
    name,
    approved: decision.approved,
    reason: decision.reason,
    automatic: false,
  })
  return {
    approved: decision.approved,
    ...(decision.remember ? { remember: true } : {}),
    ...(decision.reason ? { reason: decision.reason } : {}),
    by: 'person',
  }
}

// Named like the reasons of `AbortSignal.timeout` / `abort()`: they are the host signal's too.
const namedError = (message: string, name: string): Error =>
  Object.assign(new Error(message), { name })

// `timeoutMs` is resolved (resolveApprovalTimeout): 0 = no bound, else what a timer can hold.
export const withDeadline = <T>(
  p: Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<T> => {
  if (!(timeoutMs > 0) && !signal) return p
  return new Promise<T>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const done = () => {
      if (timer !== undefined) clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    const onAbort = () => {
      done()
      reject(namedError('the run was stopped while waiting for approval', 'AbortError'))
    }
    if (signal?.aborted) return onAbort()
    signal?.addEventListener('abort', onAbort, { once: true })
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        done()
        reject(namedError(`no approval decision within ${timeoutMs} ms`, 'TimeoutError'))
      }, timeoutMs)
    }
    p.then(
      (v) => {
        done()
        resolve(v)
      },
      (e) => {
        done()
        reject(e)
      },
    )
  })
}
