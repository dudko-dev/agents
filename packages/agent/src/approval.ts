import { randomUUID } from 'node:crypto'
import { runContext } from './context.ts'
import type { IRunState } from './internal.ts'
import {
  isParkDecision,
  journalQuestion,
  RunParkedSignal,
  type IJournalQuestion,
} from './journal.ts'
import {
  createMcpSkillGrants,
  isMcpSkillName,
  type McpSkillConsentView,
  type McpSkillGrants,
} from './mcp-skills.ts'
import {
  createSiteRun,
  settleSite,
  type EgressSite,
  type SiteConsent,
  type SiteDecision,
  type SiteRun,
  type SiteVerdict,
} from './site-consent.ts'
import { SITE_MASK, type EgressSiteWrite } from './site-keys.ts'
import type {
  EventHandler,
  IToolApprovalConfig,
  IToolApprovalContext,
  IToolApprovalRequest,
  ToolApprovalDecision,
  ToolApprovalMode,
  ToolPermission,
} from './types.ts'

const MODES: ReadonlySet<string> = new Set<ToolApprovalMode>([
  'autopilot',
  'ask-writes',
  'ask-all',
  'read-only',
])

export const isToolApprovalMode = (v: unknown): v is ToolApprovalMode =>
  typeof v === 'string' && MODES.has(v)

/**
 * Thrown from inside a tool's execute when the call was not approved. The AI
 * SDK records it as a failed tool call (`ok: false`), so the replanner sees
 * it; `toJSON` keeps the message when a trace is serialised.
 */
export class ToolDeniedError extends Error {
  readonly reason?: string

  constructor(reason?: string) {
    super(
      `Tool call denied by the user${reason ? `: ${reason}` : ''}. Do not retry it; continue without it, or report what is blocked.`,
    )
    this.name = 'ToolDeniedError'
    this.reason = reason
  }

  toJSON(): string {
    return this.message
  }
}

// Read-only metadata on a tool object. MCP tools get it from
// annotations.readOnlyHint; native tools opt in with markReadOnly(tool).
export const markReadOnly = <T extends object>(tool: T, readOnly = true): T => {
  ;(tool as { readOnly?: boolean }).readOnly = readOnly
  return tool
}

export const isReadOnlyTool = (tool: unknown): boolean =>
  Boolean(tool) && typeof tool === 'object' && (tool as { readOnly?: unknown }).readOnly === true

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
   * What the request says of the call (`IToolApprovalRequest.siteWrite`). Throws when the call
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
export const isReadOnlyCall = (tool: unknown, input: unknown): boolean =>
  callConsentSourceOf(tool)?.(input).readOnly ?? isReadOnlyTool(tool)

// Code-execution metadata on a tool object: the call runs code (the sandbox's run_js has it; a
// host marks its own with markCodeExecution). While a run acts on skills an MCP server served,
// such a call is always asked (decideToolPermission).
export const markCodeExecution = <T extends object>(tool: T, codeExecution = true): T => {
  ;(tool as { codeExecution?: boolean }).codeExecution = codeExecution
  return tool
}

// An approval summary on a tool object: what a person reads on the consent card for a call, in
// place of the raw input (a write's path and line counts, a commit's message). The host's own
// words about the call - computed from the input (after inputSanitizer) before the question is
// asked; a summary that fails or is empty is left out (the input is shown as before). It never
// changes what is decided or what runs.
export type ApprovalSummarizer = (
  input: unknown,
) => string | undefined | Promise<string | undefined>
export const withApprovalSummary = <T extends object>(
  tool: T,
  summarize: ApprovalSummarizer,
): T => {
  ;(tool as { approvalSummary?: ApprovalSummarizer }).approvalSummary = summarize
  return tool
}
export const approvalSummaryOf = (tool: unknown): ApprovalSummarizer | undefined => {
  const f =
    Boolean(tool) && typeof tool === 'object'
      ? (tool as { approvalSummary?: unknown }).approvalSummary
      : undefined
  return typeof f === 'function' ? (f as ApprovalSummarizer) : undefined
}
/** Whose turn a tool is called in, as the host stated it (`personWords`). */
export interface PersonTurn {
  /** The chat (session) of the run. */
  chat: string
  /** What the person said that began the turn; only in the run the host started, never a helper's. */
  words?: string
  /** Text the person did not write has reached the model in this run. */
  foreign: boolean
  /** The model has earlier turns of the chat in front of it. */
  earlier?: boolean
  /** The person read the card of the call being made and said yes: that card's `shown`. */
  approved?: string
}

/**
 * What a tool says of a call before the consent gate: the answer (nothing is asked, nothing runs),
 * or whether a person must be asked even where the mode or a rule would let it through, and the
 * words of the card. It never loosens anything: a refusal of the gate stays one.
 */
export type Preflight = (
  input: unknown,
  turn: PersonTurn,
) => Promise<{ answer: unknown } | { ask: boolean; summary?: string; shown?: string }>
export const withPreflight = <T extends object>(tool: T, preflight: Preflight): T => {
  ;(tool as { preflight?: Preflight }).preflight = preflight
  return tool
}
export const preflightOf = (tool: unknown): Preflight | undefined => {
  const f = (tool as { preflight?: unknown } | undefined)?.preflight
  return typeof f === 'function' ? (f as Preflight) : undefined
}

/** `toolGrant` as a set; a value that is no list of names is a mistake, said at once. */
export const toolGrantOf = (value: unknown): ReadonlySet<string> | undefined => {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || !value.every((name) => typeof name === 'string')) {
    throw new Error('toolGrant must be a list of tool names')
  }
  return new Set(value as string[])
}

/** Characters of a summary shown. */
export const APPROVAL_SUMMARY_CHARS = 4000
// Control characters (newlines and tabs kept) out, capped.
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
  Boolean(tool) &&
  typeof tool === 'object' &&
  (tool as { codeExecution?: unknown }).codeExecution === true

const globCache = new Map<string, RegExp>()
const globToRegExp = (glob: string): RegExp => {
  let re = globCache.get(glob)
  if (!re) {
    const body = glob
      .split('*')
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*')
    re = new RegExp(`^${body}$`)
    globCache.set(glob, re)
  }
  return re
}

/**
 * The most specific rule matching `name`: an exact key wins, then the
 * longest matching '*' glob (ties: the first declared). Pure.
 */
export const matchToolRule = (
  rules: Record<string, ToolPermission> | undefined,
  name: string,
): { pattern: string; permission: ToolPermission } | undefined => {
  if (!rules) {
    return undefined
  }
  if (Object.hasOwn(rules, name) && !name.includes('*')) {
    return { pattern: name, permission: rules[name] }
  }
  let best: { pattern: string; permission: ToolPermission } | undefined
  for (const [pattern, permission] of Object.entries(rules)) {
    if (!pattern.includes('*')) {
      continue
    }
    if (globToRegExp(pattern).test(name) && (!best || pattern.length > best.pattern.length)) {
      best = { pattern, permission }
    }
  }
  return best
}

export interface IToolDecisionInput {
  name: string
  readOnly: boolean
  mode: ToolApprovalMode
  rules?: Record<string, ToolPermission>
  remembered?: ReadonlySet<string>
  // What `remembered` holds for this call, when not the tool's name (CallConsent.grant).
  grant?: string
  // Built-in tools (load_skill, read_skill_file, find_tools) are always allowed.
  builtIn?: boolean
  // The tool runs code (isCodeExecutionTool).
  codeExecution?: boolean
  // The run (or a run above it) acts on skills an MCP server served: their names.
  mcpSkills?: readonly string[]
  // The call is outside the run's toolGrant.
  beyondGrant?: boolean
  // The tool itself wants a person asked about this call (withPreflight).
  everyTime?: boolean
}

export interface IToolDecision {
  permission: ToolPermission
  source: 'builtin' | 'remembered' | 'rule' | 'mode' | 'mcp-skill' | 'grant' | 'tool'
  // The matched rule pattern (source 'rule').
  rule?: string
}

/**
 * Decide one call. Pure. Order: built-in -> the most specific RULE ('deny' refuses, 'ask' asks
 * EVERY time - no remembered "always allow" answers a rule -, 'allow' runs) -> the mode refusing
 * the call (read-only, a tool that may write: no grant outranks it) -> a remembered "always
 * allow" -> the mode's default (autopilot: allow; read-only: allow if readOnly else deny;
 * ask-writes: allow if readOnly else ask; ask-all: ask). The browser sibling's order.
 * Then rules that only ever tighten: a call outside the run's `toolGrant`, or one its tool wants a
 * person asked about, is asked when it would have been allowed; and a call that runs code while the run acts on an MCP
 * server's skill is asked when it would have been allowed - by the mode, a rule or an "always
 * allow" alike (the Skills extension: no code runs here on a server's skill without a person's
 * approval). A deny stays a deny.
 */
export const decideToolPermission = (input: IToolDecisionInput): IToolDecision => {
  if (input.builtIn) {
    return { permission: 'allow', source: 'builtin' }
  }
  const decision = decideByPolicy(input)
  if (decision.permission === 'allow' && input.codeExecution && input.mcpSkills?.length) {
    return { permission: 'ask', source: 'mcp-skill' }
  }
  if (decision.permission === 'allow' && (input.beyondGrant || input.everyTime)) {
    return { permission: 'ask', source: input.beyondGrant ? 'grant' : 'tool' }
  }
  return decision
}

const decideByPolicy = (input: IToolDecisionInput): IToolDecision => {
  const rule = matchToolRule(input.rules, input.name)
  if (rule) {
    return { permission: rule.permission, source: 'rule', rule: rule.pattern }
  }
  const byMode = modeDecision(input.mode, input.readOnly)
  if (byMode !== 'deny' && input.remembered?.has(input.grant ?? input.name)) {
    return { permission: 'allow', source: 'remembered' }
  }
  return { permission: byMode, source: 'mode' }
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

export interface IApprovalGateOptions {
  /**
   * Called when a person was asked about this call and said yes. `earlier`: the answer is to a
   * question put on an earlier attempt, with the card that one had (none: it had none).
   */
  approvedByPerson?: (earlier?: { card: string | undefined }) => void
  // What the tool's preflight showed on this call's card: kept with a question that parks.
  card?: string
  readOnly: boolean
  builtIn?: boolean
  // The tool runs code (isCodeExecutionTool): asked while the run acts on an MCP server's skill.
  codeExecution?: boolean
  signal?: AbortSignal
  // The model's id of the call (the AI SDK's toolCallId): on the request, so a host can tie its
  // answer to the call that runs.
  toolCallId?: string
  // The tool's approval summary (withApprovalSummary).
  summarize?: ApprovalSummarizer
  // Can the call be undone? Asked only when a person is.
  canUndo?: () => boolean | Promise<boolean>
  // "Always" is remembered under this, not under the tool's name (CallConsent).
  grant?: string
  // What the request says of a write to a site with access set up (CallConsent).
  describeWrite?: CallConsent['siteWrite']
  // The tool refuses the call anyway (CallConsent): a rule may deny it, and nobody is asked.
  refused?: boolean
  // The question is not one of this run's tool calls (a write made for a subagent): it is not
  // journaled, and cannot park.
  unjournaled?: boolean
  // The tool wants a person asked about this call (withPreflight).
  everyTime?: boolean
}

// The grant of the run of this call: a helper's is its caller's.
const grantOf = (
  state: IRunState | undefined,
): { names: ReadonlySet<string>; approved: boolean } | undefined => {
  for (let s = state; s; s = s.spawn?.parent) {
    if (s.toolGrant) return { names: s.toolGrant, approved: s.toolGrantApproved === true }
  }
  return undefined
}

// The MCP skills the run of this call acts on - its own and those of every run above it (a
// helper the model started works for its caller's skill too). Skill names with a "/" are MCP
// skills: a host skill's or a lesson's name cannot hold one.
const mcpSkillsActing = (state: IRunState | undefined): string[] => {
  const names: string[] = []
  for (let s = state; s; s = s.spawn?.parent) {
    for (const name of s.activeSkills) {
      if (isMcpSkillName(name) && !names.includes(name)) {
        names.push(name)
      }
    }
  }
  return names
}

export interface IApprovalController {
  getMode: () => ToolApprovalMode
  setMode: (mode: ToolApprovalMode) => void
  // Whether a writing tool of that name is refused by the mode or a rule as things are.
  denies: (name: string) => boolean
  // Tools approved with remember: true (agent-instance lifetime).
  remembered: Set<string>
  // Resolves when the call may run; throws ToolDeniedError otherwise. `undoable`: the person was
  // told that it can be undone.
  gate: (name: string, input: unknown, opts: IApprovalGateOptions) => Promise<{ undoable?: true }>
  // What a person allowed of MCP servers' skills for the agent's life (shared by its helpers).
  mcpSkillGrants: McpSkillGrants
  // Ask the person whether an MCP server's skill may enter the model's context (the same
  // `onRequest`, `timeoutMs` and events as a tool call, the request carrying `skill`; the
  // approval mode and the rules play no part). Resolves with the answer - `by` says whether a
  // person gave it - and throws only when the run was stopped.
  askSkill: (
    input: unknown,
    skill: McpSkillConsentView,
    opts: { signal?: AbortSignal },
  ) => Promise<SiteDecision>
  // `egress.ask`: settle the site a tool call needs (`consent`), asking the person when it is one
  // nobody answered for in this run. The question is the same `onRequest`, with `site` in the
  // request; the mode, the rules and "always allow" never answer it - "Always" is the tool's, for
  // that host. A tool a rule or the mode denies is left to the gate, and nobody is asked.
  // `covered`: this call's own question was shown, or the site is refused - the gate is not put
  // on top of it.
  askSite: (
    name: string,
    consent: SiteConsent,
    input: unknown,
    opts: { readOnly: boolean; signal?: AbortSignal; toolCallId?: string },
  ) => Promise<{ covered: boolean; verdict?: SiteVerdict }>
}

// What the events say of a question the run parks on.
const PARKED_REASON = 'parked: the answer comes from outside the run'

// The journal's view of a question (persistence.journal), or why it cannot park.
const questionOf = (
  what: Parameters<typeof journalQuestion>[0],
): { q?: IJournalQuestion; refusal: string } => {
  const asked = journalQuestion(what)
  return 'id' in asked ? { q: asked, refusal: '' } : { refusal: asked.refusal }
}

const normalizeDecision = (
  d: ToolApprovalDecision | undefined,
): { approved: boolean; reason?: string; remember?: boolean } =>
  typeof d === 'boolean'
    ? { approved: d }
    : d && typeof d === 'object'
      ? {
          approved: (d as { approved?: unknown }).approved === true,
          reason: (d as { reason?: string }).reason,
          remember: (d as { remember?: boolean }).remember,
        }
      : { approved: false, reason: 'invalid approval decision' }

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
  if (value === undefined || value === null) {
    return TOOL_APPROVAL_TIMEOUT_MS
  }
  if (typeof value !== 'number' || Number.isNaN(value) || value < 0) {
    throw new Error(
      `toolApproval.timeoutMs must be a number of milliseconds of at least 0 (0 or Infinity: no limit), got: ${typeof value === 'number' ? String(value) : JSON.stringify(value)}`,
    )
  }
  return value === 0 || value > MAX_TIMER_MS ? 0 : Math.max(1, Math.floor(value))
}

// The bound ran out. Named like `AbortSignal.timeout`'s reason: it is also the reason of the
// host's signal.
class ApprovalTimeout extends Error {
  constructor(timeoutMs: number) {
    super(`no decision within ${timeoutMs}ms`)
    this.name = 'TimeoutError'
  }
}

// `timeoutMs` is resolved (resolveApprovalTimeout): 0 = no bound, else what a timer can hold.
const awaitDecision = (
  pending: Promise<ToolApprovalDecision>,
  timeoutMs: number,
  signal: AbortSignal | undefined,
): Promise<ToolApprovalDecision> =>
  new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const done = (): void => {
      if (timer) {
        clearTimeout(timer)
      }
      signal?.removeEventListener('abort', onAbort)
    }
    function onAbort(): void {
      done()
      reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'))
    }
    if (signal?.aborted) {
      onAbort()
      return
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        done()
        reject(new ApprovalTimeout(timeoutMs))
      }, timeoutMs)
    }
    pending.then(
      (v) => {
        done()
        resolve(v)
      },
      (err: unknown) => {
        done()
        reject(err)
      },
    )
  })

/**
 * One controller per agent instance. The gate runs INSIDE each tool's
 * execute, so it covers native and MCP tools alike; it reads the run's
 * emit / current step / runId from the AsyncLocalStorage run context.
 */
export const createApprovalController = (
  config: IToolApprovalConfig | undefined,
  deps: {
    // Applied to the input shown in the request (idempotent inputSanitizer).
    sanitize?: (name: string, input: unknown) => Promise<unknown>
    // Used when a tool is called outside of a run.
    fallbackEmit?: EventHandler
  } = {},
): IApprovalController => {
  let mode: ToolApprovalMode = config?.mode ?? 'autopilot'
  if (!isToolApprovalMode(mode)) {
    throw new Error(
      `toolApproval.mode must be ${[...MODES].join(' | ')}, got: ${JSON.stringify(mode)}`,
    )
  }
  const timeoutMs = resolveApprovalTimeout(config?.timeoutMs)
  const remembered = new Set<string>()

  // The write as a request shows it: what inputSanitizer takes out of an input's `url` or `body`
  // is taken out of it too. The method, the host and the header names are always the real ones.
  const shownWrite = async (
    name: string,
    input: unknown,
    write: EgressSiteWrite,
  ): Promise<EgressSiteWrite> => {
    if (!deps.sanitize) {
      return write
    }
    const clean = (await deps.sanitize(name, {
      ...(input as object),
      url: write.url,
      ...(write.body !== undefined ? { body: write.body } : {}),
    })) as { url?: unknown; body?: unknown } | null | undefined
    return {
      ...write,
      url: typeof clean?.url === 'string' ? clean.url : `${new URL(write.url).origin}/`,
      ...(write.body !== undefined
        ? { body: typeof clean?.body === 'string' ? clean.body : SITE_MASK }
        : {}),
    }
  }

  const gate = async (
    name: string,
    input: unknown,
    opts: IApprovalGateOptions,
  ): Promise<{ undoable?: true }> => {
    const store = runContext.getStore()
    const mcpSkills = opts.codeExecution && !opts.builtIn ? mcpSkillsActing(store?.state) : []
    const grant = opts.builtIn ? undefined : grantOf(store?.state)
    const beyondGrant = grant !== undefined && !grant.names.has(name)
    const asked: IToolDecisionInput = {
      name,
      readOnly: opts.readOnly,
      mode,
      rules: config?.rules,
      remembered,
      ...(opts.grant !== undefined ? { grant: opts.grant } : {}),
      builtIn: opts.builtIn,
      ...(opts.codeExecution ? { codeExecution: true } : {}),
      ...(mcpSkills.length ? { mcpSkills } : {}),
      ...(beyondGrant ? { beyondGrant } : {}),
      ...(opts.everyTime ? { everyTime: true } : {}),
    }
    const decision = decideToolPermission(asked)
    // A call the tool refuses anyway is left to it: a question about it would promise it.
    if (decision.permission === 'allow' || (decision.permission === 'ask' && opts.refused)) {
      return {}
    }
    // The person said yes to this grant: what only the mode would ask is answered. A rule, a
    // question asked every time, a server's skill, a write with a site's key and a mode that
    // refuses still hold.
    if (
      decision.permission === 'ask' &&
      grant?.approved &&
      // A write with a site's key shows what it sends, each time: the list named a tool, not that.
      !opts.describeWrite &&
      // Autopilot would run it: nothing but the mode holds it - a call beyond the grant included.
      decideToolPermission({ ...asked, mode: 'autopilot' }).permission === 'allow'
    ) {
      return {}
    }
    const emit: EventHandler = store?.emit ?? deps.fallbackEmit ?? (() => {})
    // persistence.journal: a question has a stable id (its place in the run) and may be on
    // record already - answered, or parked on - from an earlier attempt.
    const { q, refusal } =
      decision.permission === 'ask' && !opts.unjournaled
        ? questionOf({
            kind: 'tool',
            toolName: name,
            input,
            ...(opts.card !== undefined ? { card: opts.card } : {}),
          })
        : {
            q: undefined,
            refusal: opts.unjournaled ? 'a call made for a subagent cannot wait' : '',
          }
    const id = q?.id ?? randomUUID()
    const deny = (reason: string, automatic: boolean): never => {
      emit({ type: 'tool.approval-resolved', id, name, approved: false, reason, automatic })
      throw new ToolDeniedError(reason)
    }
    if (decision.permission === 'deny') {
      deny(
        decision.source === 'rule'
          ? `denied by rule "${decision.rule}"`
          : `"${mode}" mode allows read-only tools only`,
        true,
      )
    }
    // An answer on record or given with the resume, or a question parked on and still open:
    // nobody is asked.
    const known = q?.recorded ?? q?.given
    const onRequest = config?.onRequest
    if (!onRequest && known === undefined && !q?.pending) {
      deny(
        decision.source === 'mcp-skill'
          ? "code runs only with a person's approval while the run acts on an MCP server's skill, and no approval handler is configured"
          : 'no approval handler configured',
        true,
      )
      return {}
    }
    const shown = deps.sanitize ? await deps.sanitize(name, input) : input
    const step = store?.currentStep
    // A call made by a helper the model started says so: the same user is asked, and can see
    // that it is the helper asking.
    const scope = store?.state?.spawn
    const subagent = scope?.id ? { id: scope.id, depth: scope.depth } : undefined
    // Asked by an explicit rule: said (its name or pattern), so a UI offers no "always allow" -
    // no grant answers a rule.
    const askedByRule = decision.source === 'rule' ? decision.rule : undefined
    // The tool's own words about the call, for the card (never part of the decision).
    let summary: string | undefined
    if (opts.summarize) {
      try {
        summary = cleanApprovalSummary(await opts.summarize(shown))
      } catch {
        summary = undefined
      }
    }
    let undoable = false
    try {
      undoable = (await opts.canUndo?.()) === true
    } catch {
      // Not known: it cannot be.
    }
    // Unlike the summary, part of what is decided: without it the call is not put at all.
    const siteWrite = opts.describeWrite
      ? await shownWrite(name, input, await opts.describeWrite(opts.signal))
      : undefined
    emit({
      type: 'tool.approval-requested',
      id,
      name,
      input: shown,
      readOnly: opts.readOnly,
      ...(step ? { step } : {}),
      ...(subagent ? { subagent } : {}),
      ...(decision.source === 'mcp-skill' ? { mcpSkills } : {}),
      ...(askedByRule ? { rule: askedByRule } : {}),
      ...(beyondGrant ? { beyondGrant } : {}),
      ...(summary ? { summary } : {}),
      ...(undoable ? { undoable: true as const } : {}),
      ...(siteWrite ? { siteWrite } : {}),
    })
    const request: IToolApprovalRequest = {
      id,
      toolName: name,
      input: shown,
      readOnly: opts.readOnly,
      ...(opts.toolCallId ? { toolCallId: opts.toolCallId } : {}),
      ...(summary ? { summary } : {}),
      ...(step ? { step } : {}),
      ...(store?.runId ? { runId: store.runId } : {}),
      ...(subagent ? { subagent } : {}),
      ...(decision.source === 'mcp-skill' ? { mcpSkills } : {}),
      ...(askedByRule ? { rule: askedByRule } : {}),
      ...(undoable ? { undoable: true as const } : {}),
      ...(beyondGrant ? { beyondGrant } : {}),
      ...(siteWrite ? { siteWrite } : {}),
    }
    // The run parks at the end of the tool round with this question (journal.ts).
    const park = async (question: IJournalQuestion): Promise<never> => {
      await question.park(request)
      emit({
        type: 'tool.approval-resolved',
        id,
        name,
        approved: false,
        reason: PARKED_REASON,
        automatic: false,
        parked: true,
      })
      throw new RunParkedSignal()
    }
    let raw: ToolApprovalDecision
    if (q && (known !== undefined || q.pending)) {
      if (known === undefined) {
        return park(q)
      }
      raw = known
    } else {
      // The host's own signal: aborted when the question ends without its answer (the bound, a
      // stop, a failed handler), so a prompt left open can be taken down. Never after an answer.
      const asked = new AbortController()
      const ctx: IToolApprovalContext = { signal: asked.signal }
      // A person is being asked: the step's time limit (and a subagent's) is about models and
      // tools, and does not run meanwhile. The wait has its own bound, `timeoutMs`.
      const resume = store?.state?.clock?.pause()
      try {
        raw = await awaitDecision(
          Promise.resolve().then(() => (onRequest as NonNullable<typeof onRequest>)(request, ctx)),
          // Nobody may be watching a run with a grant: it stands still until the person comes.
          grant ? 0 : timeoutMs,
          opts.signal,
        )
      } catch (err) {
        // Before the resolved event: a host that closes its prompt hears of it first.
        asked.abort(err)
        if (err instanceof ApprovalTimeout) {
          deny(`no decision within ${timeoutMs}ms`, true)
        }
        if (opts.signal?.aborted) {
          emit({
            type: 'tool.approval-resolved',
            id,
            name,
            approved: false,
            reason: 'aborted',
            automatic: true,
          })
          throw err
        }
        deny(`approval handler failed: ${(err as Error)?.message ?? String(err)}`, true)
        return {}
      } finally {
        resume?.()
      }
      if (isParkDecision(raw)) {
        // Parking needs the journal and a tool call to come back to: elsewhere it is a denial.
        if (!q) {
          deny(`cannot park: ${refusal}`, true)
          return {}
        }
        return park(q)
      }
    }
    const d = normalizeDecision(raw)
    // On record before the call goes on: a crash after the answer does not ask again.
    if (q && q.recorded === undefined) {
      await q.record(d)
    }
    // An "always allow" given to a call asked because of an MCP skill is remembered as usual; it
    // does not lift the rule above, which asks again next time.
    if (d.approved && d.remember) {
      remembered.add(opts.grant ?? name)
    }
    emit({
      type: 'tool.approval-resolved',
      id,
      name,
      approved: d.approved,
      ...(d.reason ? { reason: d.reason } : {}),
      automatic: false,
    })
    if (!d.approved) {
      throw new ToolDeniedError(d.reason)
    }
    // From the journal or the resume's answers: to the card of then, not to what is shown now.
    opts.approvedByPerson?.(known !== undefined ? { card: q?.card } : undefined)
    return undoable ? { undoable: true } : {}
  }

  const mcpSkillGrants = createMcpSkillGrants()

  // The same question as a tool call's, about something else (a skill, a site): no mode, no
  // rule, no "always allow" of the tools' answers it, and a yes with remember is the caller's to
  // keep.
  const askPerson = async (
    what: {
      name: string
      // As the request and the event show it.
      input: unknown
      readOnly: boolean
      toolCallId?: string
      about: { skill: McpSkillConsentView } | { site: EgressSite }
      // What the journal knows the question by.
      question: Parameters<typeof journalQuestion>[0]
    },
    signal: AbortSignal | undefined,
  ): Promise<SiteDecision> => {
    const store = runContext.getStore()
    const emit: EventHandler = store?.emit ?? deps.fallbackEmit ?? (() => {})
    const { name, input, readOnly, about } = what
    // persistence.journal: the question's stable id, and what is on record for it.
    const { q, refusal } = questionOf(what.question)
    const id = q?.id ?? randomUUID()
    const known = q?.recorded ?? q?.given
    const onRequest = config?.onRequest
    if (!onRequest && known === undefined && !q?.pending) {
      const reason = 'no approval handler configured'
      emit({ type: 'tool.approval-resolved', id, name, approved: false, reason, automatic: true })
      return { approved: false, reason, by: 'no-handler' }
    }
    const step = store?.currentStep
    const scope = store?.state?.spawn
    const subagent = scope?.id ? { id: scope.id, depth: scope.depth } : undefined
    // A site for a tool a run was not given is said to be beyond its grant, as the call would be.
    const grant = 'site' in about ? grantOf(store?.state) : undefined
    const beyondGrant = grant !== undefined && !grant.names.has(name)
    emit({
      type: 'tool.approval-requested',
      id,
      name,
      input,
      readOnly,
      ...(step ? { step } : {}),
      ...(subagent ? { subagent } : {}),
      ...(beyondGrant ? { beyondGrant } : {}),
      ...about,
    })
    const request: IToolApprovalRequest = {
      id,
      toolName: name,
      input,
      readOnly,
      ...(what.toolCallId ? { toolCallId: what.toolCallId } : {}),
      ...(step ? { step } : {}),
      ...(store?.runId ? { runId: store.runId } : {}),
      ...(subagent ? { subagent } : {}),
      ...(beyondGrant ? { beyondGrant } : {}),
      ...about,
    }
    const park = async (question: IJournalQuestion): Promise<never> => {
      await question.park(request)
      emit({
        type: 'tool.approval-resolved',
        id,
        name,
        approved: false,
        reason: PARKED_REASON,
        automatic: false,
        parked: true,
      })
      throw new RunParkedSignal()
    }
    let raw: ToolApprovalDecision
    if (q && (known !== undefined || q.pending)) {
      if (known === undefined) {
        return park(q)
      }
      raw = known
    } else {
      const asked = new AbortController()
      const resume = store?.state?.clock?.pause()
      try {
        raw = await awaitDecision(
          Promise.resolve().then(() =>
            (onRequest as NonNullable<typeof onRequest>)(request, { signal: asked.signal }),
          ),
          // A run with a grant waits for its person, whatever it asks.
          grantOf(store?.state) ? 0 : timeoutMs,
          signal,
        )
      } catch (err) {
        asked.abort(err)
        if (signal?.aborted) {
          emit({
            type: 'tool.approval-resolved',
            id,
            name,
            approved: false,
            reason: 'aborted',
            automatic: true,
          })
          throw err
        }
        const reason =
          err instanceof ApprovalTimeout
            ? `no decision within ${timeoutMs}ms`
            : `approval handler failed: ${(err as Error)?.message ?? String(err)}`
        emit({ type: 'tool.approval-resolved', id, name, approved: false, reason, automatic: true })
        return { approved: false, reason, by: 'no-answer' }
      } finally {
        resume?.()
      }
      if (isParkDecision(raw)) {
        if (!q) {
          const reason = `cannot park: ${refusal}`
          emit({
            type: 'tool.approval-resolved',
            id,
            name,
            approved: false,
            reason,
            automatic: true,
          })
          return { approved: false, reason, by: 'no-answer' }
        }
        return park(q)
      }
    }
    const d = normalizeDecision(raw)
    if (q && q.recorded === undefined) {
      await q.record(d)
    }
    emit({
      type: 'tool.approval-resolved',
      id,
      name,
      approved: d.approved,
      ...(d.reason ? { reason: d.reason } : {}),
      automatic: false,
    })
    return {
      approved: d.approved,
      ...(d.remember ? { remember: true } : {}),
      ...(d.reason ? { reason: d.reason } : {}),
      by: 'person',
    }
  }

  const askSkill: IApprovalController['askSkill'] = (input, skill, opts) =>
    askPerson(
      {
        name: 'load_skill',
        input,
        readOnly: true,
        about: { skill },
        question: { kind: 'skill', toolName: 'load_skill', input, skill },
      },
      opts.signal,
    )

  // The address as a request shows it: what inputSanitizer takes out of an input's `url` is taken
  // out of this one too (with no `url` left, the origin is all that is shown). The host is
  // always the real one.
  const shownSite = async (name: string, input: unknown, site: EgressSite): Promise<EgressSite> => {
    if (!deps.sanitize) {
      return site
    }
    const clean = await deps.sanitize(name, { ...(input as object), url: site.url })
    const url = (clean as { url?: unknown } | null | undefined)?.url
    return { host: site.host, url: typeof url === 'string' ? url : `${new URL(site.url).origin}/` }
  }

  // One run's answers with no question shared between calls (persistence.journal).
  const unshared = (run: SiteRun): SiteRun => ({
    refused: run.refused,
    pending: new Map(),
    get declined() {
      return run.declined
    },
    set declined(n) {
      run.declined = n
    },
  })

  const askSite: IApprovalController['askSite'] = async (name, consent, input, opts) => {
    if (!consent.question(input)) {
      return { covered: false }
    }
    const { permission } = decideToolPermission({
      name,
      readOnly: opts.readOnly,
      mode,
      rules: config?.rules,
      remembered,
    })
    if (permission === 'deny') {
      return { covered: false }
    }
    const store = runContext.getStore()
    const run = store?.sites ?? createSiteRun()
    const { verdict, asked } = await settleSite({
      // Under the journal each call asks its own question, so that a parked one gets its own
      // answer back; the refusals are the run's all the same.
      run: store?.journal ? unshared(run) : run,
      // "Always" names the run that asked: with several runs at once the host cannot tell.
      consent: {
        question: consent.question,
        allow: (host) => consent.allow(host, store ? { runId: store.runId } : undefined),
      },
      input,
      ...(opts.signal ? { signal: opts.signal } : {}),
      wait: () => store?.state?.clock?.pause() ?? (() => {}),
      ask: async (site) =>
        askPerson(
          {
            name,
            input: deps.sanitize ? await deps.sanitize(name, input) : input,
            readOnly: opts.readOnly,
            ...(opts.toolCallId ? { toolCallId: opts.toolCallId } : {}),
            about: { site: await shownSite(name, input, site) },
            // Bound to the site: an answer about one is never taken for another.
            question: { kind: 'tool', toolName: name, input, site },
          },
          opts.signal,
        ),
    })
    if (!verdict) {
      return { covered: false }
    }
    // Answered by this call's own question, or refused: no other card. A yes given to another
    // call's question is for the site alone, and this call still passes the gate.
    return { covered: asked || 'refused' in verdict, verdict }
  }

  return {
    mcpSkillGrants,
    askSkill,
    askSite,
    getMode: () => mode,
    denies: (name) =>
      decideToolPermission({ name, readOnly: false, mode, rules: config?.rules }).permission ===
      'deny',
    setMode: (next) => {
      if (!isToolApprovalMode(next)) {
        throw new Error(
          `tool approval mode must be ${[...MODES].join(' | ')}, got: ${JSON.stringify(next)}`,
        )
      }
      mode = next
    },
    remembered,
    gate,
  }
}
