import type { PageContextConfig } from './page-context-shared.js'
import type { AgentMode, IOrchestratorConfig } from './agent/orchestrator-shared.js'
import type { EscalationConfig, IStepResult, ModelTier } from './agent/loop-types.js'
import type { RunPersistence } from './agent/persistence.js'
import type { PromptCachingSetting } from './caching.js'
import type { TokenLimits } from './limits.js'
import { fitCompactionToWindow } from './context-window.js'
import { thinkingTokens, thresholdWithReserve } from './memory/compaction-shared.js'
import {
  resolveCompaction,
  type CompactionConfig,
  type CompressOptions,
  type ResolvedCompaction,
} from './memory/compress.js'
import type { ContextStore } from './memory/store.js'
import type { SessionLockMode } from './sync/session.js'
import type { AgentLoggerSink, LogLevel } from './logger.js'
import type { ModelInput, StageInput } from './providers/types.js'
import type { Prompts } from './prompts.js'
import type { CredentialStore } from './secrets/store.js'
import type { LearningConfig } from './learning.js'
import type { Schedules } from './agent/schedules.js'
import type { SandboxConfig } from './sandbox/index.js'
import type { ISubagentsConfig } from './subagent/dynamic-shared.js'
import type { Skill } from './skills.js'
import type { McpSkillConsent } from './mcp/skills.js'
import type { IEgressPolicy } from './tools/egress.js'
import type { ISearchConfig } from './tools/web-search.js'
import type { IMediaConfig } from './tools/media.js'
import type { IDecisionConfig, IDecisionModel } from './decision.js'
import type { IDecisionModelSpec } from './decision-provider.js'
import {
  reasonsByDefault,
  resolveThinking,
  thinkingFor,
  type ThinkingSetting,
  type ThinkingStage,
} from './thinking.js'
import type { ToolApprovalConfig } from './tools/approval.js'
import type { AskUserConfig } from './tools/ask-user.js'
import type { AppSamplingSettings } from './app-sampling.js'
import type { AgentToolSet } from './tools/types.js'

/** Force a tool-calling strategy, or let the agent pick per model ('auto'). */
export type ToolMode = 'auto' | 'native' | 'prompted'

/**
 * When to consult the replanner after an executed step (given `replan` is on):
 * 'failure' — after a blocked step or a failed tool call (default);
 * 'always'  — after every step, so the replanner can react to problems the host
 *             surfaces via `describeState` (one extra model call per step);
 * predicate — decides per step result; closes over host state if needed, and
 *             falls back to 'failure' behaviour if it throws.
 */
export type ReplanTrigger =
  'failure' | 'always' | ((result: IStepResult) => boolean | Promise<boolean>)

/**
 * 'all'           — the executor sees the full ToolSet on every step.
 * 'plan-narrowed' — the executor sees only a step's suggestedTools (the planner
 *                   must populate them). Empty means a reasoning-only step.
 * 'search'        — for large catalogues: the executor starts with the step's
 *                   suggestedTools plus a `find_tools` meta-tool that activates
 *                   more on demand; the planner sees a condensed catalogue.
 * 'auto'          — 'all' up to `toolSearchThreshold` tools, 'search' above (default).
 */
export type ToolSelectionStrategy = 'all' | 'plan-narrowed' | 'search' | 'auto'

/** Per-phase generation budgets (max output tokens). */
export interface PhaseBudgets {
  planner?: number
  executor?: number
  replanner?: number
  synthesizer?: number
}

export interface BrowserAgentConfig {
  /** The default (executor) model: a ready AI SDK model, or a ProviderModelSpec to resolve. */
  model: ModelInput
  /** Optional per-stage model overrides. A partial override inherits base provider/creds. */
  planner?: StageInput
  synthesizer?: StageInput
  /**
   * Executor models by tier. Off unless `light` or `strong` is set: with neither, nothing about a
   * run changes. Each is a stage input like `planner` (a model, a spec, or a partial override of
   * the base); `standard` is `model` unless overridden here. With tiers on, the planner marks
   * every step with a `complexity` and the executor runs it on that tier's model (low -> light,
   * medium -> standard, high -> strong); a tier that is not configured falls back to the nearest
   * configured one (the stronger of two equally near). Every step is fitted to the SMALLEST
   * window among the models in play (a local model's is read from it; state a cloud model's in
   * `compaction.contextWindowTokens`).
   */
  executorTiers?: Partial<Record<ModelTier, StageInput>>
  /**
   * When a step fails in a way a stronger model could fix (a blocker, no result, tool arguments
   * that keep failing to parse, output cut by the cap, a failed model call), retry it on the next
   * stronger configured tier BEFORE the replanner is consulted. The retry continues the step: it
   * is shown what the first attempt already did, and a write that already succeeded is not
   * executed again. Never on a stop, refused credentials (401 / 403), a rate limit (429), a spent
   * budget or a tool the user denied. Default: on when `executorTiers` is on (`false` turns it
   * off); without tiers it does nothing.
   */
  escalation?: boolean | EscalationConfig
  /** Fetches API keys for ProviderModelSpec models. Default: none (inline keys only). */
  credentials?: CredentialStore
  /** Propagated to the openai-compatible provider name and the MCP client. */
  clientName?: string

  /**
   * Requests the MODEL may make (the `web_fetch` tool). Off unless set: with it off there is no
   * way to fetch. `true` = any public host over https; an object narrows or widens that (allow /
   * deny lists, ...) - see `IEgressPolicy`. A browser cannot pin DNS: prefer an `allow` list, or a
   * `fetch` that goes through a server-side safe fetch. Not the provider's own calls, MCP servers
   * or tools you pass yourself - those are your configuration, not the model's.
   */
  egress?: boolean | IEgressPolicy
  /**
   * Let the model SEARCH the web (the `web_search` tool: a short list of title / url / snippet).
   * Off unless set. The library ships no key: pass a function (`engine` - any search API) or
   * name the built-in provider (`provider: 'google'` + `credentialRef` - Google Search through
   * Gemini grounding, which spends model tokens; the key stays in `credentials`, never here).
   * The provider's request reaches that API's host only, through the guarded fetch; with
   * `egress` set, results the model could not fetch are left out. Works without `egress` (then
   * there is no `web_fetch` to open a link) - see `ISearchConfig`.
   */
  search?: ISearchConfig
  /**
   * Image generation, speech and transcription, each as a tool that exists only when its model
   * is set: `imageModel` -> `generate_image`, `speechModel` -> `generate_speech`,
   * `transcriptionModel` -> audio attachments transcribed once (the model reads the text) and,
   * with a file system, `transcribe_audio`. Off unless set. Generated files are written to the
   * virtual file system (`media.files`, else the one of the mounted file tools) and the model
   * gets a path, never the bytes. Each call is a write for tool approval, counts in
   * `usage.mediaCalls`, and a run may make `media.maxCalls` of them (default 8). Prompts, spoken text
   * and audio leave for the provider of that model; a key is named by `credentialRef`, never
   * written here. See `IMediaConfig`.
   */
  media?: IMediaConfig
  /**
   * A decision model: a small, fast model that answers a closed question with one option and a
   * probability instead of writing text. Off unless set. Where it is confident it replaces the
   * replanner's continue / finish call and a pipeline node's route call; below
   * `decision.confidenceThreshold`, on an error, a timeout or an answer that is not an option,
   * the ordinary model call runs exactly as without it. Never consulted for tool approval or
   * egress. Either an object with `decide` (yours), or a spec of a hosted decision API a page
   * can call (`{ providerType: 'google', model: 'gemini-decision-1', credentialRef }` - the key
   * stays in `credentials`, never here).
   */
  decisionModel?: IDecisionModel | IDecisionModelSpec
  /** The threshold (default 0.8), the timeout (default 5000 ms) and which questions it is asked. */
  decision?: IDecisionConfig
  /**
   * Let the agent RUN JavaScript it wrote (the `run_js` tool) and read the output. Off unless
   * set: with it off the tool does not exist and the engine is never loaded. `true` = the
   * defaults, on the page's thread; an object sets the limits and - recommended - a `worker`
   * factory, so the guest runs in a Web Worker that is terminated at the deadline. The guest
   * runs in QuickJS compiled to WebAssembly (the optional peer `quickjs-emscripten`): no network,
   * no DOM, no page globals. When the agent has file tools (`createFileTools`) the guest can
   * import / require workspace files and use `fs` through the same file system and the same
   * consent rules (`files: false` switches that off). A run is a write for tool approval.
   */
  sandbox?: boolean | SandboxConfig
  /**
   * Let the agent set schedules for the person (`schedule_set`, `schedule_list`, `schedule_cancel`):
   * what `createSchedules` made, which also carries them out. Off unless set. The tools follow the
   * approval mode and the rules as any other; they work only in a run with `personWords`.
   */
  schedules?: Schedules
  /**
   * Subagents the MODEL starts itself. `dynamic: true` (or an object of limits) mounts the
   * `spawn_subagent` tool: the model gives a sub-task, an optional role and optionally a subset of
   * its own tools by name; a helper agent runs the normal loop on it and its answer is the tool
   * result. Off unless set: with it off the tool does not exist and no prompt mentions it. A
   * helper can only have LESS than the run that starts it (its tools, a share of what is left of
   * its budgets, the same models, approval mode and rules); its spend counts against this run's
   * limits. Subagents the HOST defines are tools (`createSubagentTool`) and need no switch. See
   * `IDynamicSubagentsConfig` and docs/capabilities.md.
   */
  subagents?: ISubagentsConfig
  /** Host tools the executor may call (an AI SDK ToolSet; use defineTool). */
  tools?: AgentToolSet
  /** Whitelist: only these tool names from `tools` are mounted (default: all). */
  availableTools?: string[]
  /** Blacklist: these tool names are removed after the whitelist is applied. */
  excludedTools?: string[]
  /** Force native/prompted tool-calling; 'auto' picks per model (default 'auto'). */
  toolMode?: ToolMode
  /** How the executor sees the tool catalogue (default 'auto'). */
  toolSelectionStrategy?: ToolSelectionStrategy
  /** Catalogue size above which 'auto' switches to 'search' (default 40). */
  toolSearchThreshold?: number
  /** Consent policy for tool calls: autopilot, ask before writes, ask always, read-only. */
  toolApproval?: ToolApprovalConfig
  /**
   * Let the MODEL ask the person a closed question with buttons (the `ask_user` tool: one short
   * question, 2-6 options, optionally several picks or an answer in their own words) instead of
   * guessing. Off unless set: with it off there is no tool and no prompt mentions it. The tool
   * exists only when someone can answer - `onQuestion`, or (for a subagent `createSubagentTool`
   * runs in-process) the run that called it; `true` / `{}` without a handler is "on, the handler
   * comes later" (`useAgent` supplies one). The host decides, never the model; at most
   * `maxPerRun` questions per run (default 3), each bounded by `timeoutMs` (default 5 minutes;
   * the step's time limit stops while it waits), a stop ends the wait at once. The question and
   * options are the MODEL's text, cleaned: show them as plain text. See docs/capabilities.md,
   * "Asking the user".
   */
  askUser?: boolean | AskUserConfig
  /**
   * How much of a page context (`run(goal, { context })`, `control.send(text, { context })`) the
   * agent takes: `maxChars` (keys and values together, default 2000), `include` / `exclude`
   * (exact key names). The context itself is off until the host passes one; this only narrows
   * it. It is UNTRUSTED data in the user prompt, never a policy input. See
   * docs/capabilities.md, "Page context".
   */
  pageContext?: PageContextConfig
  /**
   * MCP Apps asking this agent's model for a completion (`Agent.sampleForApp`, the app's
   * `sampling/createMessage`): the caps - `maxTokens` per request (1024), `maxRequestsPerMinute`
   * (5) and `maxRequests` (30) per app, `maxInputChars` (16 000) - or `false` to refuse every
   * request. Nothing happens unless a host calls `sampleForApp`, and each request is put to the
   * host's consent callback first. See docs/capabilities.md, "An app asks the model".
   */
  appSampling?: false | AppSamplingSettings

  /** Reusable instruction bundles (SKILL.md) the planner/executor can pull in. */
  skills?: Skill[]

  /**
   * Let the agent write down lessons as skills (`save_skill` / `forget_skill`) for the rest of the
   * session: `true` keeps them in memory; `{ store: new VfsSkillStore(vfs) }` keeps them in the
   * file system across sessions. Off by default. Knowledge only - see `learning.ts`.
   */
  learning?: boolean | LearningConfig

  /**
   * Show the model the `instructions` an MCP server returned in its `initialize` result (read from
   * the tools `connectMcpHttp` mounted): planner and executor system prompts, under a preamble
   * that marks them as third-party text, capped per server and in total. Default true. Set false
   * for servers you do not trust to write into a system prompt (see docs/security.md).
   */
  mcpInstructions?: boolean

  /**
   * The MCP servers' skills (`skills` on a server of `./mcp`, experimental). `consent`: when a
   * person is asked before a skill's text enters the model's context, for every server whose own
   * `skills: { consent }` does not say - `'once-per-skill'` (default: the first time per skill in
   * the agent's life, again when its entry changes), `'ask'` (in every run that loads it) or
   * `'never'` (no question: servers you vetted). Asked through `toolApproval.onRequest`, the
   * request carrying `skill`; without a handler such a skill is not loaded. Autopilot does not
   * skip it. See the README, "MCP skills".
   */
  mcpSkills?: { consent?: McpSkillConsent }

  /** Prepended to every phase's system prompt. */
  systemPrompt?: string
  /** Override any phase prompt builder. */
  prompts?: Partial<Prompts>
  /** Serialize the host's current world state into prompt context (grounding). */
  describeState?: () => string | Promise<string>

  /**
   * Persist the transcript (e.g. new IndexedDBStore()). The last few messages
   * are also read back into the planner prompt, so follow-up goals can refer
   * to earlier turns.
   */
  memory?: ContextStore
  sessionId?: string
  /**
   * Checkpoint runs so a reload or a crashed tab does not lose finished work:
   * `new IndexedDBRunStore()` survives a reload, `new MemoryRunStore()` does not.
   * `run(goal, { resumeFromRunId })` then continues from the last checkpoint —
   * see `RunSnapshot` for exactly what is, and is not, kept.
   */
  persistence?: RunPersistence
  /**
   * One session, one runner across the origin's tabs. With a `memory` the tabs share
   * (`IndexedDBStore` - its `dbName`), a run holds the session's Web Lock for its whole duration,
   * and the tab holding it relays the run to the other tabs (`watchSession`). A second run of the
   * same session - in another tab, or in this one:
   * - `'wait'` (default): waits for the first to end - `session.busy` says so (and where it runs),
   *   `session.acquired` when it may go; it reads the session's memory only then. Stopping the run
   *   ends the wait.
   * - `'fail'`: `run()` throws `SessionBusyError` at once; nothing of the run happens.
   * - `'off'`: no lock and no relay - two tabs may run one session at once (the last write wins).
   *
   * Without a shared `memory` (an in-memory store, or none) nothing is locked. Without
   * `navigator.locks` nothing is locked either (one warning). A subagent of the run that uses the
   * same session runs under the run's hold. See docs/capabilities.md, "Several tabs".
   */
  sessionLock?: SessionLockMode
  /**
   * What the tab that holds a session's lock offers the site's other tabs (`watchSession`).
   * Default `{ control: true }`: the run is relayed - its events, once a tab asks (nothing is
   * posted before), and a replay for a tab that joins late - and another tab may send it a message
   * (marked `origin: 'another-tab'` on `message.queued` / `message.delivered`) or stop it, through
   * the run's `control` (a run without one takes no message). `{ control: false }`: watched, never
   * steered. `false`: the lock only, nothing relayed. See docs/security.md, "Several tabs".
   */
  sessionRelay?: false | { control?: boolean }

  /** Hard cap on executed steps incl. replans (default 8). */
  maxIterations?: number
  /** Cap on tool-calling rounds inside one executor call, both modes (default 4). */
  maxStepsPerTask?: number
  /** Cap on replanner "revise" decisions per run (default 2). */
  maxRevisions?: number
  /** Cap on tool calls per run (default: unlimited). */
  maxToolCalls?: number
  /** Cap on the steps of one plan (default 8). */
  maxPlanSteps?: number
  /**
   * Per-call timeout so a hang can't freeze a run (default 120000) - for the executor, of a
   * whole step: its rounds and its tool calls. It does not run while a tool call of the step
   * waits for a person (a tool approval, an MCP elicitation): the step goes on with the time it
   * had left once the person has answered. Those waits have bounds of their own
   * (`toolApproval.timeoutMs`, `elicitation.timeoutMs`), and stopping the run ends them at once.
   */
  chatTimeoutMs?: number
  /** Legacy per-phase output caps; `limits.perCall` wins when both are set. */
  budgets?: PhaseBudgets
  /** Run-level token budgets (input / output / thinking / total) + per-call output caps. */
  limits?: TokenLimits
  temperature?: number

  /** Thinking for every stage: true, a level ('low'…'max'), or { level, budgetTokens }. */
  thinking?: ThinkingSetting
  /** Per-stage thinking; a stage entry wins over `thinking`. */
  stageThinking?: Partial<Record<ThinkingStage, ThinkingSetting>>
  /**
   * Whether the model accepts images. Default: inferred (`supportsImages`) —
   * local/prompted models are text-only; unknown models are tried and a
   * refusal is reported as ImagesNotSupportedError.
   */
  vision?: boolean
  /** Per-kind override of what the model takes as attachments (`images` wins over `vision`). */
  inputs?: { images?: boolean; pdf?: boolean; files?: boolean }
  /** Provider prompt caching (default true): stable system prefixes + Anthropic breakpoints. */
  promptCaching?: PromptCachingSetting
  /** Context compaction (auto + manual `agent.compact()`); see CompactionConfig. */
  compaction?: CompactionConfig

  /**
   * Make a plan with the planner (default true). With `false` the planner is never called: the
   * run starts at once on ONE step that is the whole goal, with every tool the agent has, and
   * that step's reply is written as the answer to the user (`plan.created` still fires, with
   * that one step, marked `direct`). For question answering over a knowledge base, RAG, a chat
   * bot with a few tools. What a plan gave is gone: the planner's pick of skills (`load_skill`
   * still works), the narrowing of 'plan-narrowed' (the step gets every tool), a `complexity`
   * for the tiers (the step runs on `standard`) and the planner's own answer to a message that
   * needs no tool. The replanner is as it was (`replan`, `replanAfter`, a message from the
   * user). `run(goal, { planning })` overrides it for one run. The Node sibling's name.
   *
   * `'auto'`: decided per request, before the run starts, by one short question - is this one
   * piece of work, or does it need a plan? - asked of `decisionModel` when there is one
   * (`decision.triage`), else of a language model (the light tier of `executorTiers` when it
   * names one, else the planner's model; its usage in phase 'plan'). `triage.decided` says what
   * was decided, by whom and why. A question nobody could answer is "plan": the safe side.
   */
  planning?: boolean | 'auto'
  /**
   * How a run is carried out (default 'plan'): 'plan' is the plan → execute → replan → synthesize
   * loop; 'orchestrator' lays the work out as a GRAPH of agents over this agent's workers, tools,
   * MCP servers and skills and runs it on the pipeline engine (`orchestrator`, the README's
   * "Orchestrator mode"); 'auto' asks the triage, which picks one direct step, a plan or a graph.
   * A graph that cannot be laid out falls back to the plan (`orchestrator.fallback`).
   * `run(goal, { mode })` overrides it for one run. The Node sibling's name.
   */
  mode?: AgentMode
  /** The Orchestrator mode's caps and settings (all optional; see `IOrchestratorConfig`). */
  orchestrator?: IOrchestratorConfig & {
    /**
     * A message sent to the run (`RunControl.send`) also reaches the nodes AT WORK, each at its own
     * next tool-calling round (default false). The graph editor weighs it at the wave's boundary
     * either way (`reviseOn`). OFF because several models then read one message: each is told to
     * change only its own task and leave new work to the editor, but a small model may still do what
     * it asks, so "send it to Ivan too" can be sent more than once. Turn it on where the nodes' tools
     * are safe to run twice, or are asked.
     */
    steerNodes?: boolean
  }
  /** Master switch for the replan phase (default true). */
  replan?: boolean
  /** What triggers the replanner when it is on (default 'failure'). */
  replanAfter?: ReplanTrigger
  /**
   * Write a final natural-language summary (default true). `'auto'`: the answering call is
   * skipped only when the whole run was ONE direct step (no planner - `planning: false`, or
   * 'auto' that decided so - and no steps added after it) that said something: that step was
   * asked for the answer itself. Any other run is answered as with `true`.
   */
  synthesize?: boolean | 'auto'
  /**
   * Legacy: compress stored history past this many chars after each run
   * (0 = off). Used only when `compaction` is not set.
   */
  compressAfterChars?: number

  /** Verbosity: 'silent' | 'error' | 'warn' (default) | 'info' | 'debug'. */
  logLevel?: LogLevel
  /** Console-like sink the logs go to (default: the global console). */
  logger?: AgentLoggerSink
}

export interface ResolvedConfig {
  clientName: string
  sessionId: string
  toolMode: ToolMode
  toolSelectionStrategy: ToolSelectionStrategy
  toolSearchThreshold: number
  maxIterations: number
  maxStepsPerTask: number
  maxRevisions: number
  maxToolCalls: number
  maxPlanSteps: number
  chatTimeoutMs: number
  /**
   * Effective per-call output caps (limits.perCall over budgets, else a share of the window).
   * `0` = no cap for that stage: the host turned it off, or the stage thinks (see
   * `stageOutputCap`).
   */
  budgets: Required<PhaseBudgets> & { compaction: number }
  limits: TokenLimits
  temperature: number | undefined
  planning: boolean | 'auto'
  replan: boolean
  replanAfter: ReplanTrigger
  synthesize: boolean | 'auto'
  compressAfterChars: number
  compaction: ResolvedCompaction
  logLevel: LogLevel
}

// The default output cap of one call per phase is a share of the context window, so a small local
// model gets small caps (its window cannot hold a 3000-token answer next to the prompt) and a
// large one gets room. These shares give the long-standing numbers at the default 128k window:
// planner 800, executor 1200, replanner 400, synthesizer 3000, compaction 1024.
const BUDGET_SHARES = {
  planner: { num: 1, den: 160, min: 256, max: 2000 },
  executor: { num: 3, den: 320, min: 384, max: 8192 },
  replanner: { num: 1, den: 320, min: 192, max: 1500 },
  synthesizer: { num: 3, den: 128, min: 512, max: 8192 },
  compaction: { num: 1, den: 125, min: 256, max: 4096 },
} as const

const share = (window: number, s: { num: number; den: number; min: number; max: number }) =>
  Math.min(s.max, Math.max(s.min, Math.round((window * s.num) / s.den)))

/** The output cap of one call of a stage, and where it came from. */
export interface OutputCap {
  /** The cap in force; undefined = none (the provider's own maximum applies). */
  tokens?: number
  /** true when it came from the window, false when the host set it (or turned it off with 0). */
  derived: boolean
  /** true when it is the cap of a stage that thinks (`limits.whenThinking: 'ceiling'`). */
  thinking?: true
}

// The stages of an agent (keyed by its config object) that think with no `thinking` in the
// config: the model is known to reason by default (`noteStageModels`, at createAgent), or a call
// was SEEN to reason (its usage reported reasoning tokens). Gemini 2.5+, GPT-5, Claude 5 and
// others think by default, so "a stage that thinks" cannot be read from the config alone.
// A run's view of its agent's config (`withRunThinking`) shares what the agent learnt about its
// stages: keyed by the config the host gave, never by the view.
const reasoningStages = new WeakMap<object, Set<ThinkingStage>>()
const runViews = new WeakMap<object, BrowserAgentConfig>()
const stagesKey = (c: BrowserAgentConfig): object => runViews.get(c) ?? c

/**
 * The config a run sees when `RunOptions.thinking` overrides the config's: the run's value in
 * place of the top-level `thinking` (`false` = the provider's default), `stageThinking`'s own
 * entries kept - a stage with its own entry is the host's decision, the run changes the rest.
 * Returns `c` itself when the run sets nothing. Internal.
 */
export const withRunThinking = (
  c: BrowserAgentConfig,
  thinking: ThinkingSetting | undefined,
): BrowserAgentConfig => {
  if (thinking === undefined) return c
  const { thinking: _top, ...rest } = c
  void _top
  const view: BrowserAgentConfig = thinking === false ? rest : { ...rest, thinking }
  runViews.set(view, runViews.get(c) ?? c)
  return view
}

/** True once a call of `stage` reported reasoning tokens (see `observeReasoning`). */
export const stageReasons = (c: BrowserAgentConfig, stage: ThinkingStage): boolean =>
  reasoningStages.get(stagesKey(c))?.has(stage) === true

/**
 * Tell the caps which models the agent's stages run on, before the first call - the same rule as
 * the Node sibling's. A stage whose model reasons by default (`reasonsByDefault`: Claude 5, the
 * o-series, GPT-5, Gemini 2.5+ ...) with nothing about thinking in the config is marked as one
 * that thinks, exactly as a call seen to reason would mark it - so its FIRST call has no default
 * cap either, instead of being cut off by the reasoning and made again (`withReasoningRoom`).
 * That repeat cost one call per stage per agent, and a pipeline builds an agent per node: one
 * wasted call per node. A stage whose thinking the config sets (on, or `'none'`) is left to the
 * config. Called by `createAgent`.
 */
export const noteStageModels = (
  c: BrowserAgentConfig,
  models: Partial<Record<ThinkingStage, readonly unknown[]>>,
): void => {
  for (const [stage, list] of Object.entries(models) as [ThinkingStage, readonly unknown[]][]) {
    if (resolveThinking(thinkingFor(stage, c.thinking, c.stageThinking)).reasoning !== undefined) {
      continue
    }
    if (list.some(reasonsByDefault)) {
      const seen = reasoningStages.get(stagesKey(c)) ?? new Set<ThinkingStage>()
      seen.add(stage)
      reasoningStages.set(stagesKey(c), seen)
    }
  }
}

/**
 * Tell the caps what a call of `stage` showed - the same rule as the Node sibling's. A call
 * that spent reasoning tokens marks the stage as one that thinks: from then on it has no
 * default cap for this agent (`stageOutputCap`). Returns true when that very call was cut off
 * (`finishReason: 'length'`) by a DEFAULT cap: the reasoning ate the room the answer needed, and
 * the caller repeats the call once, now without the cap. A cap the host set is the host's: it
 * stays, and the call is not repeated.
 */
export const observeReasoning = (
  c: BrowserAgentConfig,
  stage: ThinkingStage,
  contextWindowTokens: number,
  finishReason: string | undefined,
  reasoningTokens: number | undefined,
  reasoned = false,
): boolean => {
  // `reasoned`: the answer carried reasoning text, or the call was cut off before it wrote a
  // word. Servers that return the reasoning as text (`reasoning_content`) often report no
  // reasoning tokens, and the cap is spent on it all the same.
  if (!(typeof reasoningTokens === 'number' && reasoningTokens > 0) && !reasoned) return false
  const cap = stageOutputCap(c, stage, contextWindowTokens)
  const seen = reasoningStages.get(stagesKey(c)) ?? new Set<ThinkingStage>()
  seen.add(stage)
  reasoningStages.set(stagesKey(c), seen)
  return finishReason === 'length' && cap.derived && cap.tokens !== undefined
}

/**
 * The output cap of one call of `stage` — the same rules as the Node sibling's `stageOutputCap`.
 * What the host set (`limits.perCall`, then the legacy `budgets`) wins, and `0` is an explicit
 * "no cap". Otherwise a share of the context window — except for a stage that thinks: on OpenAI
 * and Gemini the reasoning counts against the cap, so a default sized for the answer alone would
 * leave a thinking model no room to write it (or to finish a tool call's arguments). A stage that
 * thinks keeps the provider's own limit unless the host sets one. A stage thinks when the config
 * says so (`thinking` / `stageThinking`), when its model reasons by default (`noteStageModels`),
 * or when a call of it was seen to (`observeReasoning`: a model the table does not know).
 */
export const stageOutputCap = (
  c: BrowserAgentConfig,
  stage: ThinkingStage,
  contextWindowTokens: number,
): OutputCap => {
  const set = c.limits?.perCall?.[stage] ?? c.budgets?.[stage]
  if (typeof set === 'number' && Number.isFinite(set)) {
    return { ...(set > 0 ? { tokens: Math.floor(set) } : {}), derived: false }
  }
  const thinking = resolveThinking(thinkingFor(stage, c.thinking, c.stageThinking))
  if ((thinking.reasoning && thinking.reasoning !== 'none') || stageReasons(c, stage)) {
    if (c.limits?.whenThinking !== 'ceiling') return { derived: false }
    // Never more than half the window, as in the Node sibling: a server refuses a request that
    // cannot fit its context.
    const tokens = Math.min(BUDGET_SHARES[stage].max, Math.floor(contextWindowTokens / 2))
    return { tokens, derived: false, thinking: true }
  }
  return { tokens: share(contextWindowTokens, BUDGET_SHARES[stage]), derived: true }
}

/**
 * The notice for a call the output cap cut off (`finishReason: 'length'`), else undefined. A
 * truncated answer is silent otherwise — the model just stops, and a tool call whose arguments
 * were cut fails to parse — and a default cap makes that a thing a host can hit without ever
 * having set a limit.
 */
export const outputCapNotice = (
  c: BrowserAgentConfig,
  stage: ThinkingStage,
  contextWindowTokens: number,
  finishReason: string | undefined,
): string | undefined => {
  if (finishReason !== 'length') return undefined
  const cap = stageOutputCap(c, stage, contextWindowTokens)
  if (!cap.tokens) return undefined
  if (cap.thinking)
    return `[${stage}] the model's output was cut off at ${cap.tokens} tokens, the cap for a stage that thinks (limits.whenThinking); set limits.perCall.${stage} to raise it`
  return cap.derived
    ? `[${stage}] the model's output was cut off at ${cap.tokens} tokens, the default cap for this stage (a share of the ${contextWindowTokens}-token window); raise limits.perCall.${stage}, or set it to 0 for no cap`
    : `[${stage}] the model's output was cut off at limits.perCall.${stage} (${cap.tokens} tokens); raise it`
}

/**
 * The effective per-call output caps: what the host set (`limits.perCall`, then the legacy
 * `budgets`) wins; every other phase gets its share of the window, and a stage that thinks gets
 * none. `0` in the result means "no cap" (see `stageOutputCap`).
 */
export const resolveBudgets = (
  c: BrowserAgentConfig,
  contextWindowTokens: number,
): ResolvedConfig['budgets'] => ({
  planner: stageOutputCap(c, 'planner', contextWindowTokens).tokens ?? 0,
  executor: stageOutputCap(c, 'executor', contextWindowTokens).tokens ?? 0,
  replanner: stageOutputCap(c, 'replanner', contextWindowTokens).tokens ?? 0,
  // The final answer is the one call whose text the user reads: 400 cut a normal answer short.
  synthesizer: stageOutputCap(c, 'synthesizer', contextWindowTokens).tokens ?? 0,
  compaction:
    c.limits?.perCall?.compaction ??
    c.compaction?.summaryMaxTokens ??
    share(contextWindowTokens, BUDGET_SHARES.compaction),
})

const STAGES: readonly ThinkingStage[] = ['planner', 'executor', 'replanner', 'synthesizer']

// What the next call of a run may produce: a stage's cap (its default share where it has none) plus
// the thoughts of one that thinks - a cap for a stage that thinks (limits.whenThinking) holds them.
const replyReserve = (c: BrowserAgentConfig, contextWindowTokens: number): number =>
  Math.max(
    ...STAGES.map((stage) => {
      const cap = stageOutputCap(c, stage, contextWindowTokens)
      const setting = thinkingFor(stage, c.thinking, c.stageThinking)
      const level = resolveThinking(setting).reasoning
      const thinks = level !== undefined ? level !== 'none' : stageReasons(c, stage)
      const budget = typeof setting === 'object' ? setting.budgetTokens : undefined
      return (
        (cap.tokens ?? share(contextWindowTokens, BUDGET_SHARES[stage])) +
        (thinks && !cap.thinking ? thinkingTokens(level, budget) : 0)
      )
    }),
  )

/**
 * The automatic threshold of resolved compaction settings: `thresholdTokens` as the host set it,
 * else the share of the window, lower where the next answer would not fit after it (at most half
 * the window is kept for it). Internal: hosts read `compactionThresholdTokens`.
 */
export const automaticThreshold = (c: BrowserAgentConfig, r: ResolvedCompaction): number =>
  c.compaction?.thresholdTokens !== undefined
    ? r.thresholdTokens
    : thresholdWithReserve(
        r.thresholdTokens,
        r.contextWindowTokens,
        replyReserve(c, r.contextWindowTokens),
      )

/**
 * The estimated size of a prompt past which a run of this config compacts it, in tokens.
 * `contextWindowTokens`: the model's own window, when the host knows it.
 */
export const compactionThresholdTokens = (
  c: BrowserAgentConfig,
  contextWindowTokens?: number,
): number =>
  automaticThreshold(
    c,
    fitCompactionToWindow(resolveCompaction(c.compaction), c.compaction, contextWindowTokens),
  )

/** What a summary may take: its cap, else (none, or 0) the window's default share. Internal. */
export const summaryTokens = (c: BrowserAgentConfig, contextWindowTokens: number): number =>
  (c.limits?.perCall?.compaction ?? c.compaction?.summaryMaxTokens) ||
  share(contextWindowTokens, BUDGET_SHARES.compaction)

// Agents whose summary calls were seen to reason (their ids did not say so).
const summaryReasoners = new WeakSet<object>()

/**
 * What a summary call of this agent is capped by and knows about its model: the host's cap, else
 * the window's share - and none for a model that thinks (under `limits.whenThinking: 'ceiling'`,
 * the largest default one). Internal.
 */
export const summaryCallOptions = (
  c: BrowserAgentConfig,
  contextWindowTokens: number,
): Pick<
  CompressOptions,
  'summaryMaxTokens' | 'defaultMaxTokens' | 'thinkingMaxTokens' | 'reasons' | 'onReasoned'
> => {
  const host = c.limits?.perCall?.compaction ?? c.compaction?.summaryMaxTokens
  return {
    ...(host !== undefined ? { summaryMaxTokens: host } : {}),
    defaultMaxTokens: host === undefined ? share(contextWindowTokens, BUDGET_SHARES.compaction) : 0,
    thinkingMaxTokens:
      c.limits?.whenThinking === 'ceiling'
        ? Math.min(BUDGET_SHARES.compaction.max, Math.floor(contextWindowTokens / 2))
        : 0,
    // The summaries are the synthesizer's model unless the host names another.
    reasons:
      summaryReasoners.has(stagesKey(c)) ||
      (!c.compaction?.model && stageReasons(c, 'synthesizer')),
    onReasoned: () => void summaryReasoners.add(stagesKey(c)),
  }
}

export const resolveConfig = (c: BrowserAgentConfig): ResolvedConfig => ({
  clientName: c.clientName ?? 'agent-web',
  sessionId: c.sessionId ?? 'default',
  toolMode: c.toolMode ?? 'auto',
  toolSelectionStrategy: c.toolSelectionStrategy ?? 'auto',
  toolSearchThreshold: c.toolSearchThreshold ?? 40,
  maxIterations: c.maxIterations ?? 8,
  maxStepsPerTask: c.maxStepsPerTask ?? 4,
  maxRevisions: c.maxRevisions ?? 2,
  maxToolCalls: c.maxToolCalls ?? 0,
  maxPlanSteps: c.maxPlanSteps ?? 8,
  chatTimeoutMs: c.chatTimeoutMs ?? 120_000,
  budgets: resolveBudgets(c, resolveCompaction(c.compaction).contextWindowTokens),
  limits: c.limits ?? {},
  temperature: c.temperature,
  planning: c.planning ?? true,
  replan: c.replan ?? true,
  replanAfter: c.replanAfter ?? 'failure',
  synthesize: c.synthesize ?? true,
  compressAfterChars: c.compressAfterChars ?? 12_000,
  compaction: resolveCompaction(c.compaction),
  logLevel: c.logLevel ?? 'warn',
})
