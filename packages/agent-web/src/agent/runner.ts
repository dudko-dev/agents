import {
  cleanPageContext,
  pageContextKeys,
  pageContextNote,
  renderPageContext,
  resolvePageContextConfig,
  withPageContextNote,
  type CleanPageContext,
  type PageContext,
} from '../page-context-shared.js'
import type { LanguageModel, ToolSet } from 'ai'
import { resolveCaching } from '../caching.js'
import type { BrowserAgentConfig } from '../config.js'
import type { ThinkingSetting } from '../thinking.js'
import {
  automaticThreshold,
  noteStageModels,
  summaryCallOptions,
  summaryTokens,
  resolveBudgets,
  resolveConfig,
  stageOutputCap,
  withRunThinking,
} from '../config.js'
import type { AgentEvent, AgentEventHandler, UsagePhase } from '../events.js'
import { checkLimits, type LimitBreach } from '../limits.js'
import {
  contextWindowOf,
  fitCompactionToWindow,
  promptOverheadTokens,
  TOOL_SEARCH_WINDOW_SHARE,
  toolDefinitionTokens,
} from '../context-window.js'
import {
  clipForLog,
  directDescription,
  normalizeUsage,
  timeoutSignal,
  usageOfError,
} from '../llm/util.js'
import {
  compactSteps,
  compressHistory,
  estimateMessagesTokens,
  estimateTokens,
} from '../memory/compress.js'
import { reachableThreshold } from '../memory/compaction-shared.js'
import {
  ACTION_NO_TOOLS,
  actionEffectsNote,
  createActionRecorder,
  neutralizeActionRecords,
  withActionRecord,
  type ActionFileOp,
} from '../memory/action-record.js'
import type { StoredMessage } from '../memory/store.js'
import { fileToolBindingOf } from '../files/tools.js'
import { buildModelFromStage, resolveStage } from '../providers/registry.js'
import {
  defaultPrompts,
  hasAttachedMark,
  NO_ATTACHMENT_NOTE,
  readAloudNote,
  SPOKEN_REQUEST_NOTE,
  type Prompts,
} from '../prompts.js'
import {
  createMcpSkills,
  createSkillTools,
  defineSkill,
  isMcpSkill,
  isMcpSkillAllowed,
  prepareMcpSkills,
  renderActiveSkills,
  renderSkillIndex,
  SKILL_TOOL_NAMES,
  type McpSkillConsentScope,
  type Skill,
} from '../skills.js'
import {
  askMcpSkillConsent,
  createApprovalState,
  gateToolCall,
  isReadOnlyCall,
  type PersonTurn,
  toolGrantOf,
  type ToolApprovalMode,
  TOOL_APPROVAL_MODES,
  withDeadline,
  withoutMainRunTools,
} from '../tools/approval.js'
import {
  AppSamplingError,
  appSamplingRequestOf,
  appSamplingStopReason,
  createAppSamplingLimiter,
  resolveAppSampling,
  type AppSamplingResult,
  type AppSamplingView,
} from '../app-sampling.js'
import { generate } from '../llm/generate.js'
import { decideClosed, type IClosedQuestion, type IDecideOptions } from './decide.js'
import { createScheduleTools } from './schedule-tools.js'
import { createLearning } from '../learning.js'
import { createEgressTools } from '../tools/egress.js'
import { createSiteRun } from '../tools/site-consent.js'
import { createSearchTools } from '../tools/web-search.js'
import { createMedia } from '../tools/media.js'
import { createGeneratedPictures, GENERATE_IMAGE_TOOL } from '../tools/media-shared.js'
import { selectToolMode } from '../tools/mode.js'
import { renderCatalog } from '../tools/prompted.js'
import {
  createFindToolsTool,
  FIND_TOOLS_NAME,
  renderSearchCatalog,
  toolCatalogOf,
  type ToolCatalogEntry,
} from '../tools/search.js'
import type { AgentToolSet } from '../tools/types.js'
import { createCallCounter, schemaHintOf, wrapToolsForRun } from '../tools/wrap.js'
import { createRunApprovals, type RunApproval } from '../tools/run-approval.js'
import { runLanguageModel, type ModelRunContext } from '../model-run.js'
import { callerOf } from '../tools/run-caller.js'
import { createWaitClock } from '../wait-clock.js'
import {
  askUserRouteOf,
  createAskUserTool,
  toolResultForLog,
  type AskUserChannel,
} from '../tools/ask-user.js'
import { ASK_USER_TOOL, resolveAskUser } from '../tools/ask-user-shared.js'

import {
  createRunControl,
  portOf,
  type QueuedMessage,
  type RunControl,
  type RunControlPort,
} from './control.js'
import {
  CUT_STEP_NOTE,
  executeStep,
  isStepTimeout,
  replanWanted,
  TIMED_OUT_STEP_NOTE,
} from './executor.js'
import { capNotice } from './internal.js'
import type {
  AgentContext,
  EffectiveToolStrategy,
  ExecutorTier,
  ExecutorTiers,
} from './internal.js'
import {
  addUsage,
  emptyUsage,
  type IPlan,
  type IPlanStep,
  type IStepEscalation,
  type IStepResult,
  type IToolCall,
  type IUsage,
  type ModelTier,
} from './loop-types.js'
import {
  assertSafeRunId,
  recordResume,
  resolveResume,
  refuseServerOnlyConfig,
  refuseServerOnlyRunOptions,
  resolveRunId,
  resumeAttemptOf,
  type RunSnapshot,
  type RunStatus,
} from './persistence.js'
import { createPlan, type PlanOutcome } from './planner.js'
import type { IDecisionModel } from '../decision.js'
import { resolveDecisionModel } from '../decision-provider.js'
import { decideReplan, decideReplanWithDecisionModel } from './replanner.js'
import { synthesizeAnswer } from './synthesizer.js'
import {
  modeOfTriage,
  triageMode,
  triageRun,
  type IChooseModeOptions,
  type IModeChoice,
} from './triage.js'
import {
  createGraphPlan,
  createGraphReviser,
  isTierWorker,
  orchestratorResources,
  runAgentNode,
  runOrchestratedGraph,
  runSubagentNode,
  singleTerminal,
  type OrchestratedRun,
  type OrchestratorNodeDeps,
} from './orchestrator.js'
import {
  graphAsPlan,
  renderGraphFailure,
  resolveAgentMode,
  resolveOrchestrator,
  type AgentMode,
} from './orchestrator-shared.js'
import type { OrchestratorSnapshot } from './persistence.js'
import type { ISpawnReservation } from '../subagent/dynamic-shared.js'
import { createLogger } from '../logger.js'
import { splitComplexityTag } from '../parse.js'
import {
  createStepWrites,
  escalationReasonOf,
  failedStepNote,
  isEscalatableError,
  MODEL_TIERS,
  nextStrongerTier,
  pickTier,
  REPLAY_NOTE,
  resolveEscalation,
  type IEarlierAttempt,
  type IStepWrites,
} from '../tiers.js'
import { collectMcpInstructions, renderMcpInstructions } from '../mcp/shared.js'
import {
  collectMcpSkillSources,
  createMcpSkillRunConsent,
  createMcpSkillSnapshotMemory,
  isMcpSkillName,
  mcpSkillConsentOf,
  resolveMcpSkillConsent,
  type McpSkillSource,
} from '../mcp/skills.js'
import {
  AttachmentsNotSupportedError,
  attachmentKind,
  modelLabel,
  unsupportedAttachment,
  type AttachmentKind,
  type RunFile,
  type RunImage,
} from '../images.js'
import { supportsImages, supportsPdf } from '../providers/capabilities.js'
import { createDynamicSubagentTool, createSpawnRun, spawnSeedOf } from '../subagent/dynamic.js'
import { resolveDynamicSubagents, SPAWN_SUBAGENT_TOOL } from '../subagent/dynamic-shared.js'
import {
  acquireSessionLock,
  SESSION_LOCK_MODES,
  sessionLockName,
  sessionLocksOf,
  startSessionRelay,
  type SessionHold,
  type SessionRelay,
} from '../sync/session.js'
import { currentTab, lockManager } from '../sync/tab.js'

/** `askUser` resolved, with its handler (the agent's own). */
type AskUserSettingsOf = NonNullable<ReturnType<typeof resolveAskUser>>

/**
 * The plan of a run without a planner (`planning: false`): one step that is the whole goal.
 * `direct` gives it every tool under 'plan-narrowed' too and makes the executor's prompt ask for
 * the answer itself, not for a step report. The step's description is the goal itself (one line,
 * clipped): what a UI shows on the step's row, in the user's own words and language - the
 * executor's prompt does not use it. A new object per run: a checkpoint keeps it.
 */
export const directPlan = (goal: string): IPlan => {
  return {
    thought: 'Planning is off: one step carries out the request.',
    steps: [
      {
        id: 'direct',
        description: directDescription(goal),
        expectedOutcome: "The complete answer to the user's request.",
        requiresTools: true,
        direct: true,
      },
    ],
  }
}

/** What the stages are told of THIS message, when there is anything to tell. */
const messageNoteOf = (notes: readonly string[]): { messageNote?: string } => {
  const messageNote = notes.filter(Boolean).join('\n')
  return messageNote ? { messageNote } : {}
}

export interface RunOptions {
  onEvent?: AgentEventHandler
  signal?: AbortSignal
  /** Override the config's sessionId for this run. */
  sessionId?: string
  /**
   * Continue a checkpointed run instead of starting one (needs `persistence.loadRun`). The
   * saved goal, plan, finished steps and counters win — whatever `goal` is passed, and without
   * planning again. Attachments are not stored: pass them again if the run needs them.
   */
  resumeFromRunId?: string
  /**
   * A fresh run's id, in place of a random one: a host that keys runs by ids of its own (a
   * session and a turn) gives one, so that a retry finds the same run. 1-128 letters, digits,
   * `_` or `-`, as every run id. Refused - thrown before anything of the run - together with
   * `resumeFromRunId`, and when `persistence.loadRun` has a snapshot for it (resume that run
   * instead): a run on record is never written over.
   */
  runId?: string
  /**
   * Steer the run while it goes: `control.send(text)` puts a message in front of the model
   * at the next boundary, `control.stopSubagent(id)` stops one subagent. Make it with
   * `createRunControl()`; one control per run.
   */
  control?: RunControl
  /**
   * Images sent with the goal (pasted screenshots, photos). They reach the
   * planner, the executor and the synthesizer of a vision-capable model; a
   * model known not to take images ends the run at once with
   * ImagesNotSupportedError's message (see `capabilities.images`).
   */
  images?: RunImage[]
  /**
   * Other attachments: PDFs and files the provider reads natively, as data or
   * as an http(s) URL. Same rules as `images`, per kind (`capabilities.pdf`,
   * `capabilities.files`).
   */
  files?: RunFile[]
  /**
   * What the user is looking at, given by the host (a flat record of strings, numbers,
   * booleans): `{ path: '/docs', title: 'Docs' }`. Cleaned and capped (`config.pageContext`),
   * shown to the planner, the executor, the replanner and the synthesizer in the USER prompt, fenced and
   * labelled as data the page supplied - never instructions, never a policy input. The session
   * memory keeps one short line of it (`(page: <title or path>)`), never the values. Ignored on
   * resume (the checkpoint's context wins, like its goal). See docs/capabilities.md, "Page context".
   */
  context?: PageContext
  /**
   * This run with or without the planner, whatever `config.planning` says (a host that plans a
   * hard request and answers a simple one at once). Ignored on resume: the plan is the
   * checkpoint's.
   */
  planning?: boolean | 'auto'
  /**
   * This run in another mode than `config.mode` ('plan' | 'orchestrator' | 'auto'). Ignored on
   * resume: a run resumes in the mode it started in.
   */
  mode?: AgentMode
  /**
   * This run's thinking (reasoning effort), in place of `config.thinking`: a level (`'none'`,
   * `'low'`, `'medium'`, `'high'`, ...), `true`, an object, or `false` for the provider's own
   * default. A stage with its own `config.stageThinking` entry keeps it; the other stages follow
   * this value. The helpers the run starts (`subagents.dynamic`, the Orchestrator mode's nodes)
   * think as the run does; a subagent the host defined keeps its own config. Undefined (the
   * default): the config decides. Applies on resume too (it is not part of the checkpoint).
   */
  thinking?: ThinkingSetting
  /**
   * This run's consent mode, its own: in place of the agent's, and without changing the agent's.
   * A STRICTER `setToolApprovalMode` chosen while the run waits or goes applies to it too; a
   * looser one only when it names this run, or is made with no `options` at all while this is
   * the one run there is. Without it, the run begins with the agent's mode (`toolApprovalMode`)
   * as it was when the run was asked for, under the same rule; a host that answers several chats
   * passes its chat's mode on every run. Its helpers are gated as it is; a subagent the host
   * defined keeps its own config (the host tools given to it go through this run's gate). Applies
   * on resume too (it is not part of the checkpoint).
   */
  toolApprovalMode?: ToolApprovalMode
  /**
   * What the PERSON said that began this run, word for word: their message, never text of a page, a
   * file, a task or a schedule. Only a run with it may set, change or cancel a schedule
   * (`config.schedules`). When it is not the whole input, or text of others reaches the model
   * (a tool's result, a page context, an attachment), the person is asked first. Not kept: give it
   * again on a resume.
   */
  personWords?: string
  /**
   * The tools this run may use without the person, by name. It never widens anything: a call must
   * pass the mode, the rules and the catalogue as they are now, and one outside this list is asked in
   * EVERY mode, whatever a rule or an "always allow" says (the request has `beyondGrant`), without a
   * time limit. Its helpers share it; a subagent the host defined keeps its own config - the call to
   * it is what is judged. Kept in the snapshot: a resume cannot lose it. For runs nobody watches (a
   * schedule's).
   */
  toolGrant?: readonly string[]
  /**
   * The person said yes to this `toolGrant`: the approval mode's own question is not asked for its
   * tools. Rules (`ask`, `deny`), `read-only`, what is asked every time, a question about a site
   * and a write with a site's key still hold. Not kept for a resume.
   */
  toolGrantApproved?: boolean
  /**
   * The goal is what the person SAID, turned into text by speech recognition and sent as their own
   * message: the planner, the executor and the synthesizer are told that it is their request and
   * that words may be misheard. Not kept for a resume.
   */
  byVoice?: boolean
  /**
   * The reading aloud of the previous answer was stopped by the person: the last words they heard
   * ('' for none of it), so that "what was next?" can be answered. Shown to the same stages as
   * quoted data. Not kept for a resume.
   */
  readAloudUpTo?: string
}

export interface RunResult {
  /** Names this run for `persistence` / `resumeFromRunId`. */
  runId: string
  goal: string
  final: string
  plan: IPlan
  trace: IStepResult[]
  steps: number
  /** Total successful tool calls across the run. */
  applied: number
  stopped: boolean
  usage: IUsage
  /** Skills whose instructions were active in this run. */
  skills: string[]
  /** The limit that stopped the run early, if any. */
  budgetExceeded?: LimitBreach
  /**
   * Set when the run was given a `control`: the messages sent with it that the run never got
   * to show the model (they arrived while the answer was being written, or after the run was
   * stopped or ended). Send them as the next run. Empty when everything was delivered.
   */
  undelivered?: string[]
  /**
   * The runner's record of what the run DID - `[done: ...]`: each tool it called and how the calls
   * ended, the files written or deleted, the media made (and whether generate_image's reference
   * pictures were used), the helpers, whether a question was answered - as the session memory keeps
   * it on the assistant's message (see `withActionRecord`). Absent when no tool ran. A stopped or
   * failed run has it too: what it did before it ended.
   */
  actionRecord?: string
  /**
   * The one short line the session memory kept of the run's page context, `(page: <title or
   * path>)`. Absent without a context, or when it had neither a title nor a path.
   */
  pageNote?: string
}

export interface CompactOptions {
  /** Session to compact (default: the config's sessionId). */
  sessionId?: string
  signal?: AbortSignal
  /** Compact even when below the threshold (default true for a manual call). */
  force?: boolean
  /**
   * With a session lock (`sessionLock`, a shared `memory`): wait for a run of the session that is
   * going (default true; `signal` ends the wait), or `false` - throw `SessionBusyError` at once.
   */
  wait?: boolean
}

export interface CompactResult {
  compacted: boolean
  beforeTokens: number
  afterTokens: number
  usage: IUsage
}

/** What `runCore` hands its wrapper so a run is closed out in ONE place, not at every `return`. */
interface RunTrack {
  /** Set once the run has a checkpoint: writes `onRunComplete`. */
  complete?: (result: RunResult | undefined) => Promise<void>
  /** What the run reads its messages from: the host's control, or its own (a resume's). */
  port?: RunControlPort
  /** Set when the run ended on an error rather than a result. */
  error?: string
  /** Set while the run holds its session's lock: tells the other tabs it is over, then frees it. */
  end?: (stopped: boolean) => Promise<void>
  /** Set while the run shares a budget (`RunControlPort.budget`): nothing of it is in flight now. */
  settle?: () => void
}

const newRunId = (): string =>
  globalThis.crypto?.randomUUID?.() ??
  `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

export interface Agent {
  run(goal: string, opts?: RunOptions): Promise<RunResult>
  /** Summarise the stored transcript (needs `memory`); returns the before/after size. */
  compact(opts?: CompactOptions): Promise<CompactResult>
  /**
   * Switch the consent policy — e.g. the "autopilot" toggle. It applies to the next tool call of
   * the runs that are going:
   *
   * - the run `options.runId` names (none, when it names no run that is going or waiting) takes
   *   it as it is; without `options`, the one run there is, when there is just one;
   * - every other run takes only what is STRICTER (more is asked or refused) than both the
   *   agent's mode was and the named run's was. A looser or repeated mode changes nothing for
   *   them: with several runs, choosing 'autopilot' in one chat never runs another's next call
   *   unseen.
   *
   * The agent's own mode is what a run with no `toolApprovalMode` of its own begins with, a
   * resumed one too, and what `approveAppToolCall` asks by when told neither a run nor a mode.
   * Only a choice made with no `options` sets it. One made with `options` - a `runId`, or `{}`
   * or `{ runId: undefined }` from a chat with no run - only ever tightens it: a looser one
   * reaches no further than the run it names. A stricter one stays in it when that chat goes
   * back to a looser one the same way: a choice with no `options`, or a mode per run, undoes it.
   *
   * A host that answers several chats at once passes `{ runId }` of the chat the mode was chosen
   * in, also when that is undefined (the chat has no run), and passes each chat's mode on its
   * runs (`RunOptions.toolApprovalMode`) and its app's calls.
   */
  setToolApprovalMode(mode: ToolApprovalMode, options?: { runId?: string | undefined }): void
  /** The agent's own mode, as it judges a write. */
  readonly toolApprovalMode: ToolApprovalMode
  /**
   * The mode a write of that run is judged by now (`readOnly`: a read - they can differ once both
   * `ask-all` and `read-only` were chosen). Undefined: no run of the agent's, going or waiting,
   * has this id.
   */
  toolApprovalModeOf(runId: string, readOnly?: boolean): ToolApprovalMode | undefined
  /** The tool catalogue (host + MCP tools after filtering). */
  listTools(): ToolCatalogEntry[]
  /**
   * The effective tool selection ('auto' resolved by the catalogue's size: its
   * count, or its definitions' share of the context window).
   */
  readonly toolStrategy: EffectiveToolStrategy
  /**
   * Tokens this agent has spent - on every run and manual compaction, stopped or failed ones
   * included - since it was built or `resetUsage()` was called. A snapshot (a copy).
   */
  readonly usage: IUsage
  /** The same for one memory session (default: the agent's `sessionId`). A snapshot. */
  sessionUsage(sessionId?: string): IUsage
  /** Zero the counters (the whole agent and every session). */
  resetUsage(): void
  /**
   * The context window the agent fits its runs into: the configured one, never
   * more than the model's own (read from local WebLLM models).
   */
  readonly contextWindowTokens: number
  /**
   * The estimated size of a prompt past which a run compacts it (`compactionThresholdTokens`): it
   * can come down once a model is seen to reason.
   */
  readonly compactionThresholdTokens: number
  /** Skills (name + description) - the host's, and the agent's own lessons, marked `learned`. Live. */
  readonly skills: { name: string; description: string; learned?: true; server?: string }[]
  /** The agent's own lessons (`config.learning`), with where each came from. Empty without it. */
  listLearnedSkills(): Skill[]
  /**
   * Delete one of the agent's own lessons (a stale one). false when there is no such lesson.
   * Pass `onEvent` to receive the `skill.forgotten` event.
   */
  forgetSkill(name: string, onEvent?: (event: AgentEvent) => void): Promise<boolean>
  /**
   * Read the lessons' store again - another tab wrote to it (a `skills` notice, see
   * `onStorageChange`): the agent's own lessons are added, replaced or dropped to match it; a
   * host's skill is never touched. Resolves with the lessons (`listLearnedSkills()`). Without
   * `config.learning`: an empty list.
   */
  reloadLearnedSkills(): Promise<Skill[]>
  /**
   * Ask this agent's consent gate about a tool call an MCP App wants to make (`./mcp` with
   * `apps: true`: the app's `tools/call`), not the model. The same `toolApproval` - its mode,
   * its rules, its handler (`onRequest`), its timeout - as the model's calls: 'autopilot' asks
   * nothing (writes and destructive tools included: the mode the person chose), an explicit
   * rule still wins ('ask' asks, 'deny' refuses), 'ask-writes' / 'ask-all' / 'read-only' as for
   * the model. "Always allow" given to an app is remembered for apps only, apart from the
   * model's, and for that app only (`appGrantKey`: the server's identity on its connection, the
   * tool and the app's resource) - in `options.remembered` when the host passes a set (so it
   * outlives this agent: a host that builds a new agent keeps it), else in a set of this
   * agent's. It never outranks a refusal: a rule's 'deny' and 'read-only' are decided first.
   * `onEvent` receives `tool.approval-requested` (with `app`) and `tool.approval-resolved`; a UI
   * shows the request as the app's. Resolves when the call may go; throws `ToolDeniedError`.
   * Make the call afterwards with `ConnectedMcp.apps.callAppTool`.
   */
  approveAppToolCall(
    call: AppToolCallRequest,
    onEvent?: (event: AgentEvent) => void,
    signal?: AbortSignal,
    options?: AppToolCallOptions,
  ): Promise<void>
  /**
   * Answer a completion an MCP App asks for (its `sampling/createMessage`) with this agent's
   * synthesizer model - outside any run, with no tools and none of the agent's context. The
   * request (MCP `CreateMessageRequest.params`) is checked (`appSamplingRequestOf`: text, images
   * only for a model that reads them, no tools, caps), counted against the app's rate limit
   * (`config.appSampling`), and put to `options.approve` with what the model will get; only on
   * `true` is it sent. Its tokens are charged to `usage` (and `sessionUsage`) and reported to
   * `options.onEvent` as a `usage` event of phase `'app'` - the ONLY event: the answer goes to
   * the caller, never into memory, an event or a run. Throws {@link AppSamplingError}
   * (`rpcCode` is what the app is told), or the model's error.
   */
  sampleForApp(request: AppSamplingRequest, options: AppSamplingOptions): Promise<AppSamplingResult>
  /**
   * What the executor model can take, per attachment kind: true / false, or
   * undefined when unknown (the run tries, and a provider refusal becomes a
   * clear error).
   */
  readonly capabilities: {
    images: boolean | undefined
    pdf: boolean | undefined
    files: boolean | undefined
  }
  /**
   * `mode: 'auto'`'s question for a host that runs the stages itself: is this request worth a
   * graph of agents (`'orchestrator'`) or the plan mode (`'plan'`)? The same function a run in
   * `mode: 'auto'` asks - the decision model first (`config.decisionModel`, the `decision` event,
   * `usage.decisionCalls`), the language model when its answer is not accepted, `'plan'` when
   * everything fails. Its usage counts in `usage` / `sessionUsage`. Only a stop throws.
   */
  chooseMode(options: IChooseModeOptions): Promise<IModeChoice>
  /**
   * A closed question about a text, outside any run, for a host's own judgement:
   * `config.decisionModel` first, else the light tier's model (`executorTiers`), else the
   * planner's; no tools, no memory, nothing of the agent's context. Its tokens count in `usage` /
   * `sessionUsage` and reach `onEvent` as `usage` events of phase `'app'`. Resolves with the id of
   * the chosen option, or undefined: an answer that is none, a failure, a stop or the time up.
   */
  decide(question: IClosedQuestion, options?: IDecideOptions): Promise<string | undefined>
  /** `config.decisionModel`, resolved (a spec built into a model). Absent when the feature is off. */
  readonly decisionModel?: IDecisionModel
  /** The resolved models, for hosts that want to reuse them (e.g. warm-up). */
  readonly models: {
    planner: LanguageModel
    executor: LanguageModel
    synthesizer: LanguageModel
    /** The executor models by tier, when `config.executorTiers` is on (`standard` is `executor`). */
    tiers?: Partial<Record<ModelTier, LanguageModel>>
  }
}

/** A completion an MCP App asks for (see `Agent.sampleForApp`). */
export interface AppSamplingRequest {
  /** The server whose app asks. */
  server: string
  /** The app's `ui://` resource: with `server`, the key of its rate limit. */
  resourceUri: string
  /** The app's `sampling/createMessage` params, as they arrived: checked here. */
  params: unknown
}

export interface AppSamplingOptions {
  /**
   * The user's consent: shown exactly what the model will get (the cleaned messages, the system
   * prompt, the tokens it may write). `true` sends it. Bounded by `toolApproval.timeoutMs` (no
   * answer = refused) and `signal`.
   */
  approve: (view: AppSamplingView, signal?: AbortSignal) => boolean | Promise<boolean>
  signal?: AbortSignal
  /** Receives the `usage` event (phase `'app'`) of the call. */
  onEvent?: (event: AgentEvent) => void
  /** The memory session whose `sessionUsage` is charged (default `config.sessionId`). */
  sessionId?: string
}

/** How `Agent.approveAppToolCall` keeps an app's "always allow". */
export interface AppToolCallOptions {
  /**
   * What apps were given "always allow" for, by `appGrantKey` (the server's identity on its
   * connection, the tool, the app's resource - opaque to the host). The gate reads it and adds to
   * it; a host that keeps one set for the page's life (the React package's `useAgent` does) keeps
   * the grant across new agents. Absent: a set of this agent's.
   */
  remembered?: Set<string>
  /**
   * The run of the chat the app is shown in: while it goes or waits, the call is judged by that
   * run's consent mode.
   */
  runId?: string | undefined
  /**
   * The mode of that chat, for when `runId` names no run. With neither, the call is judged by the
   * agent's own mode: what was last chosen without `options`, tightened by whatever stricter was
   * chosen since - never loosened by a choice made for one chat.
   */
  mode?: ToolApprovalMode | undefined
}

/**
 * What an app's "always allow" is kept under: the server's identity on its connection
 * (`serverId`, else its name), the tool (`server__tool`) and the app's resource. So it is that
 * app's alone - another app of the server, or another server given the same name later (another
 * connection), is asked again.
 */
export const appGrantKey = (call: AppToolCallRequest): string =>
  JSON.stringify([
    typeof call.serverId === 'string' && call.serverId ? call.serverId : `name:${call.server}`,
    call.tool,
    call.resourceUri,
  ])

/** A tool call an MCP App asks for (see `Agent.approveAppToolCall`). */
export interface AppToolCallRequest {
  /** The name the consent rules match: the tool's key, `server__tool` (`McpAppTool.key`). */
  tool: string
  /** The tool's own name on its server. */
  toolName: string
  /** The server the app came from. */
  server: string
  /** The app's `ui://` resource. */
  resourceUri: string
  input: unknown
  /** The server marked the tool read-only (`McpAppTool.readOnly`). */
  readOnly: boolean
  /**
   * The server's identity on its connection (`McpAppTool.serverId`): "always allow" is kept
   * under it, so a server removed and another added under the same name inherits nothing.
   * Absent (an older host): the server's name.
   */
  serverId?: string
}

const errMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** A model's id, for the tier events. */
const modelIdOf = (model: LanguageModel): string =>
  typeof model === 'string' ? model : ((model as { modelId?: string }).modelId ?? 'unknown')

/** A call the tool wrapper answered from an earlier attempt instead of running it. */
const isReplayed = (call: IToolCall): boolean =>
  typeof call.output === 'string' && call.output.startsWith(REPLAY_NOTE)

/** Apply the config's availableTools whitelist and excludedTools blacklist. */
const filterTools = (
  all: AgentToolSet,
  available?: string[],
  excluded?: string[],
): AgentToolSet => {
  let entries = Object.entries(all)
  if (available && available.length > 0) entries = entries.filter(([n]) => available.includes(n))
  if (excluded && excluded.length > 0) entries = entries.filter(([n]) => !excluded.includes(n))
  return Object.fromEntries(entries)
}

const asJson = (v: unknown): string => {
  if (typeof v === 'string') return v
  try {
    return JSON.stringify(v) ?? String(v)
  } catch {
    return String(v)
  }
}

// Budget of the tool-result excerpts the synthesizer answers from.
const FINDING_CHARS = 600
const FINDINGS_BUDGET = 6_000

/**
 * Create a headless plan → execute → replan → synthesize agent. Models are
 * resolved eagerly (dynamic provider imports + vault key fetch), so this is
 * async. Each `run` streams typed AgentEvents for any UI to render.
 */
export const createAgent = async (config: BrowserAgentConfig): Promise<Agent> => {
  refuseServerOnlyConfig(config)
  const cfg = resolveConfig(config)
  // One session, one runner (`sessionLock`): only for a memory the origin's tabs share.
  const lockMode = config.sessionLock ?? 'wait'
  if (!SESSION_LOCK_MODES.includes(lockMode)) {
    throw new Error(`unknown sessionLock "${String(lockMode)}" (${SESSION_LOCK_MODES.join(' | ')})`)
  }
  const sharedDb =
    typeof config.memory?.dbName === 'string' && config.memory.dbName
      ? config.memory.dbName
      : undefined
  // The tab this agent lives in (its locks, its channels): fixed for the agent's life.
  const tab = currentTab()
  let warnedNoLocks = false
  let warnedBusy = false
  // `sessionRelay`: the running tab relays the run (default) and answers a message / a stop from
  // another tab (`control`, default true); `false` = a lock and nothing relayed.
  const relayOn = config.sessionRelay !== false
  const relayControl =
    typeof config.sessionRelay === 'object' && config.sessionRelay !== null
      ? config.sessionRelay.control !== false
      : true
  if (
    config.sessionRelay !== undefined &&
    config.sessionRelay !== false &&
    (typeof config.sessionRelay !== 'object' || config.sessionRelay === null)
  ) {
    throw new Error('sessionRelay must be false or { control?: boolean }')
  }
  // What `subagents.dynamic` switches on (spawn_subagent), and - when this agent IS a helper the
  // model started - what it takes over from the run that started it.
  const dynamicSubagents = resolveDynamicSubagents(config.subagents)
  const seed = spawnSeedOf(config)
  // A bad mode or orchestrator setting is a configuration error, here and not mid-run.
  resolveAgentMode(config.mode)
  const orchestratorSettings = resolveOrchestrator(config.orchestrator)
  // What `askUser` switches on (ask_user): only when somebody can answer - the host's handler, or
  // (a subagent the host defined, run in-process) the run that called it, or (a helper the model
  // started) its caller. Checked here: a value that is not usable is a configuration error.
  const askUserSettings = resolveAskUser(config.askUser)
  // config.pageContext checked here: a wrong value is a configuration error, said at once.
  const pageContextConfig = resolvePageContextConfig(config.pageContext)
  const askUserRoute = askUserRouteOf(config)
  const askUserOn = seed
    ? seed.askUser !== undefined
    : askUserSettings !== undefined &&
      (askUserRoute !== undefined || askUserSettings.onQuestion !== undefined)
  // Build the executor once; a stage without an override reuses it instead of
  // constructing a second identical model (for web-llm that would mean loading
  // the same weights into the GPU again).
  const buildStage = (override: BrowserAgentConfig['planner'], stageName: string) =>
    buildModelFromStage(
      resolveStage(config.model, override, stageName),
      config.credentials,
      cfg.clientName,
    )
  // The `standard` tier IS the executor: `model`, unless executorTiers.standard overrides it.
  // Tiers are in play only when a light or a strong model is named too.
  const tierInput = config.executorTiers ?? {}
  const executorP = buildStage(tierInput.standard, 'executor')
  const [executorModel, plannerModel, synthesizerModel, lightModel, strongModel] =
    await Promise.all([
      executorP,
      config.planner === undefined ? executorP : buildStage(config.planner, 'planner'),
      config.synthesizer === undefined ? executorP : buildStage(config.synthesizer, 'synthesizer'),
      tierInput.light === undefined
        ? undefined
        : buildStage(tierInput.light, 'executorTiers.light'),
      tierInput.strong === undefined
        ? undefined
        : buildStage(tierInput.strong, 'executorTiers.strong'),
    ])
  const tierModels: Partial<Record<ModelTier, LanguageModel>> | undefined =
    lightModel || strongModel
      ? {
          ...(lightModel ? { light: lightModel } : {}),
          standard: executorModel,
          ...(strongModel ? { strong: strongModel } : {}),
        }
      : undefined
  // Who writes the summaries: the host's `compaction.model`, else the synthesizer's model.
  const summaryModel: LanguageModel = config.compaction?.model ?? synthesizerModel

  // Off unless set. A spec is resolved here: the key from `credentials`, the request pinned to
  // the API's host.
  const decisionModel = await resolveDecisionModel(config.decisionModel, config.credentials)
  const plannerMode = selectToolMode(plannerModel, cfg.toolMode)
  const executorMode = selectToolMode(executorModel, cfg.toolMode)
  // The window every run must fit: the configured one, capped by the smallest
  // window of the models in play (a local model's is a few thousand tokens),
  // with the compaction sizes derived from it. Every executor tier is a model in play: a step
  // may land on any of them (by the plan, or by escalation), and the step log and transcript it
  // is handed were compacted before anyone knew which - so the SMALLEST tier's window governs.
  const modelWindows = [executorModel, plannerModel, synthesizerModel, lightModel, strongModel]
    .filter((m): m is LanguageModel => m !== undefined)
    .map(contextWindowOf)
    .filter((w): w is number => w !== undefined)
  const modelWindow = modelWindows.length ? Math.min(...modelWindows) : undefined
  cfg.compaction = fitCompactionToWindow(cfg.compaction, config.compaction, modelWindow)
  // The per-call output caps follow the window that is really in use (a 4k local model cannot
  // hold a 3000-token answer next to its prompt); what the host set explicitly still wins.
  // A stage on a model that reasons by default has no default cap from its first call (the
  // planner's stage also covers triage, which may run on the light tier).
  noteStageModels(config, {
    planner: [plannerModel, lightModel],
    replanner: [plannerModel],
    executor: [executorModel, lightModel, strongModel],
    synthesizer: [synthesizerModel],
  })
  cfg.budgets = resolveBudgets(config, cfg.compaction.contextWindowTokens)
  // Each tier's own tool-mode and output cap. The PROMPT of a step is fitted to the smallest
  // window (above); how much the step may WRITE follows the model that writes it: its own window
  // when that is known (a local model), else the window the host stated, else the run's. Never
  // less than the run's window - the prompt was sized for that one, so the room is there.
  const tiers: ExecutorTiers | undefined = tierModels
    ? {
        byTier: Object.fromEntries(
          MODEL_TIERS.filter((t) => tierModels[t] !== undefined).map((t) => {
            const model = tierModels[t] as LanguageModel
            const own = contextWindowOf(model)
            const stated = config.compaction?.contextWindowTokens
            const windowTokens = Math.max(
              cfg.compaction.contextWindowTokens,
              own !== undefined
                ? Math.min(own, stated ?? Infinity)
                : (stated ?? cfg.compaction.contextWindowTokens),
            )
            const tier: ExecutorTier = {
              model,
              mode: selectToolMode(model, cfg.toolMode),
              id: modelIdOf(model),
              windowTokens,
              outputCap: stageOutputCap(config, 'executor', windowTokens).tokens ?? 0,
            }
            return [t, tier]
          }),
        ),
        configured: new Set(MODEL_TIERS.filter((t) => tierModels[t] !== undefined)),
        escalation: resolveEscalation(config.escalation, true),
      }
    : undefined
  // A known small window means compacting by tokens even without a configured
  // `compaction` (the legacy chars threshold knows nothing of the window).
  const byTokens = Boolean(config.compaction) || modelWindow !== undefined
  // Declaration order, never re-sorted: the host merges its tool sets in a
  // fixed order (so the cached prefix is stable), and a server's own order is
  // what small models were measured against (see the Node sibling's live gate).
  const log = createLogger(cfg.logLevel, config.logger)
  // A helper the model started is given its caller's skills as they are - an MCP server's
  // among them (`isMcpSkill`: made by `createMcpSkills` only, never by a config).
  const skills: Skill[] = (config.skills ?? []).map((s) => (isMcpSkill(s) ? s : defineSkill(s)))
  const seenSkills = new Set<string>()
  for (const s of skills) {
    if (seenSkills.has(s.name)) throw new Error(`duplicate skill name "${s.name}"`)
    seenSkills.add(s.name)
  }
  // The agent's notebook (`config.learning`): lessons join `skills` (mutated in place, so every
  // prompt sees them at once) and the model writes them with tools of its own.
  const learning = config.learning
    ? await createLearning(config.learning === true ? {} : config.learning, skills, (m) =>
        log.warn(m),
      )
    : undefined
  // Read live: a lesson written mid-run is a skill the planner may pick and load_skill may load.
  const hasSkill = (name: string): boolean => skills.some((s) => s.name === name)
  // What `media` switches on (generate_image / generate_speech / transcribe_audio): only the
  // tools whose model is configured, nothing at all without one.
  const media = await createMedia({
    media: config.media,
    base: config.model,
    credentials: config.credentials,
    clientName: cfg.clientName,
    tools: config.tools,
  })
  // The Orchestrator mode's nodes run as helpers built from this agent's own pieces.
  const orchestratorDeps: OrchestratorNodeDeps = {
    config,
    limits: cfg,
    // Never the tools that change the app: they are the main run's alone.
    tools: () => withoutMainRunTools(baseTools),
    implicit: () => [...builtinTools],
    models: {
      executor: executorModel,
      planner: plannerModel,
      synthesizer: synthesizerModel,
      ...(tierModels ? { tiers: tierModels } : {}),
    },
    skills: () => skills,
    mcpSkillSources: () => mcpSkillSources,
    createAgent,
  }
  const hostTools: AgentToolSet = filterTools(
    // What `egress` switches on (web_fetch) and the notebook's tools; a tool of the same name in
    // `tools` wins.
    {
      ...createEgressTools(config.egress),
      // What `search` switches on (web_search): its own request is pinned to the search API.
      ...createSearchTools(config.search, config.egress, config.credentials),
      ...media?.tools,
      ...learning?.tools,
      // What `schedules` switches on (schedule_set / _list / _cancel).
      ...createScheduleTools(config.schedules),
      // What `subagents.dynamic` switches on. A helper has it only below the depth limit.
      ...(dynamicSubagents && (!seed || seed.maySpawn)
        ? {
            [SPAWN_SUBAGENT_TOOL]: createDynamicSubagentTool({
              settings: dynamicSubagents,
              config,
              limits: cfg,
              tools: () => withoutMainRunTools(baseTools),
              implicit: () => [...builtinTools],
              models: {
                executor: executorModel,
                planner: plannerModel,
                synthesizer: synthesizerModel,
                ...(tierModels ? { tiers: tierModels } : {}),
              },
              skills: () => skills,
              mcpSkillSources: () => mcpSkillSources,
              sandboxNotes: () => sandboxNotes,
              // Only if this agent's own spawn_subagent is the built-in one (not filtered out,
              // not replaced by a host tool of that name): a helper cannot have what it lacks.
              mayNest: () => spawnBuiltIn,
              createAgent,
            }),
          }
        : {}),
      ...config.tools,
    },
    config.availableTools,
    config.excludedTools,
  )
  // What `sandbox` switches on (run_js). Its module - and with it the engine - is loaded only
  // here, so an agent without the flag carries none of it. The file tools that are really
  // mounted are what binds the guest to the workspace.
  const sandbox = config.sandbox
    ? (await import('../sandbox/index.js')).createSandbox(
        config.sandbox === true ? {} : config.sandbox,
        hostTools,
        (m) => log.warn(m),
      )
    : undefined
  const baseTools: AgentToolSet = sandbox
    ? { ...filterTools(sandbox.tools, config.availableTools, config.excludedTools), ...hostTools }
    : hostTools
  // The tools that write or delete a workspace file, by their binding (any prefix): the action
  // record keeps the paths they wrote.
  const fileOp = (name: string): ActionFileOp | undefined => {
    const op = Object.hasOwn(baseTools, name) ? fileToolBindingOf(baseTools[name])?.op : undefined
    return op === 'write' || op === 'delete' ? op : undefined
  }
  // The prompts mention run_js only while it is the sandbox's own tool (not filtered out, not
  // replaced by a host tool of the same name).
  const sandboxNotes =
    sandbox && baseTools.run_js === sandbox.tools.run_js
      ? sandbox.notes
      : // A helper given the caller's run_js carries the caller's notes about it.
        seed?.sandboxNotes && baseTools.run_js
        ? seed.sandboxNotes
        : undefined
  // The prompts name spawn_subagent only while it is the built-in tool.
  const spawnBuiltIn =
    Boolean(dynamicSubagents) &&
    config.tools?.[SPAWN_SUBAGENT_TOOL] === undefined &&
    baseTools[SPAWN_SUBAGENT_TOOL] !== undefined

  // What the connected MCP servers said about using their tools, for the planner's and the
  // executor's system prompts. Read from the mounted tools (each MCP tool carries its server), once:
  // a host that reconnects mid-run cannot change a prompt under a run.
  const mcpInstructions =
    config.mcpInstructions === false ? '' : renderMcpInstructions(collectMcpInstructions(baseTools))
  // The skills of the MCP servers with `skills: true` (experimental), read from the mounted tools
  // the same way and at the same time: named `<server>/<skill>`, capped, loaded on demand. A
  // helper has its caller's (above), not a second copy - and the RUN's sources with them: its
  // MCP skills are judged on the servers the run has, not on the tools it was given (a node with
  // none of a server's tools loads that server's skill, asked in its own run; it mounts nothing).
  const mcpSkillSources: readonly McpSkillSource[] =
    seed?.mcpSkillSources ?? collectMcpSkillSources(baseTools)
  // What this agent's snapshots of generated skills (`skills: { dynamic: true }`) hold in memory,
  // together (a helper's count against its caller's: they are the caller's skills).
  const mcpSkillMemory = createMcpSkillSnapshotMemory()
  if (!seed) {
    skills.push(
      ...createMcpSkills(
        mcpSkillSources,
        skills.map((s) => s.name),
        (m) => log.warn(m),
        mcpSkillMemory,
      ),
    )
  }
  // When a person is asked before an MCP skill's text enters the context, for the servers whose
  // own `skills: { consent }` does not say (checked here: a wrong value is a configuration error).
  const mcpSkillConsent = mcpSkillConsentOf(config.mcpSkills?.consent, 'mcpSkills.consent')
  // Asked through toolApproval.onRequest: without one, nobody can say yes - said once, here.
  if (!seed && !config.toolApproval?.onRequest) {
    for (const source of mcpSkillSources) {
      const consent = resolveMcpSkillConsent(source.consent, mcpSkillConsent)
      if (consent !== 'never') {
        log.warn(
          `[mcp] ${source.server}: its skills are loaded only with a person's consent (consent '${consent}'), and there is no toolApproval.onRequest - every load of one will be refused; skills: { consent: 'never' } is for a server you vetted`,
        )
      }
    }
  }

  const catalog = toolCatalogOf(baseTools)
  // 'auto' searches instead of listing once the catalogue is long, or once its
  // definitions would take a large share of the window (a few MCP tools with
  // rich schemas can fill a local model's 4k window on their own).
  const toolDefTokens = await toolDefinitionTokens(baseTools)
  const toolTokens = cfg.toolSelectionStrategy === 'auto' ? toolDefTokens : 0
  const strategy: EffectiveToolStrategy =
    cfg.toolSelectionStrategy === 'auto'
      ? catalog.length > cfg.toolSearchThreshold ||
        toolTokens > cfg.compaction.contextWindowTokens * TOOL_SEARCH_WINDOW_SHARE
        ? 'search'
        : 'all'
      : cfg.toolSelectionStrategy

  const reserved = [
    ...(skills.length || learning ? SKILL_TOOL_NAMES : []),
    ...(strategy === 'search' ? [FIND_TOOLS_NAME] : []),
    ...(askUserOn ? [ASK_USER_TOOL] : []),
  ]
  for (const name of reserved) {
    if (Object.hasOwn(baseTools, name)) {
      throw new Error(
        `tool name "${name}" is reserved by the agent's built-in tools; rename your tool`,
      )
    }
  }
  const builtinTools = new Set<string>(reserved)
  // The question tool (one per agent): each run's channel reaches it through `agentRun.askUser`.
  const askUserTool = askUserOn
    ? createAskUserTool(
        (seed?.askUser ?? askUserRoute)?.settings ?? (askUserSettings as AskUserSettingsOf),
        (m) => log.warn(m),
      )
    : undefined
  // How much of the window the fixed part of every prompt takes (see promptOverheadTokens). The
  // skills are read live: a lesson the agent writes mid-run grows the index.
  const fixedPromptTokens = (active: Skill[]): number =>
    promptOverheadTokens({
      systemPrompt: config.systemPrompt,
      toolTokens: toolDefTokens,
      searching: strategy === 'search',
      mcpInstructions,
      skillsText: `${renderSkillIndex(skills)}\n${renderActiveSkills(active)}`,
    })
  // What the summariser is shown at most: a share of the window, so a long transcript is
  // summarised whole rather than cut to its last pages first.
  const summaryInputTokens = Math.floor(cfg.compaction.contextWindowTokens * 0.6)
  // The threshold for a compaction of the transcript (`reachableThreshold`): the recent messages
  // stay as they are, the rest is folded into one summary.
  const historyThreshold = (threshold: number, messages: StoredMessage[], fixed: number) => {
    const kept = estimateMessagesTokens(
      messages.slice(Math.max(0, messages.length - cfg.compaction.keepRecentTurns)),
    )
    return reachableThreshold(
      threshold,
      cfg.compaction.thresholdTokens,
      fixed + kept,
      estimateMessagesTokens(messages) - kept,
      summaryTokens(config, cfg.compaction.contextWindowTokens),
    )
  }

  // Parameter hints for prompted catalogues, derived once from the schemas.
  const hints = new Map<string, string>()
  await Promise.all(
    Object.entries(baseTools).map(async ([name, t]) => {
      const hint = await schemaHintOf(t)
      if (hint) hints.set(name, hint)
    }),
  )
  const toolHint = (name: string): string | undefined => hints.get(name)

  const plannerCatalog =
    strategy === 'search' ? renderSearchCatalog(catalog) : renderCatalog(baseTools, toolHint)
  const prompts: Prompts = { ...defaultPrompts, ...config.prompts }
  const caching = resolveCaching(config.promptCaching)
  // The prompted path is text-only; otherwise trust the host's `vision`, then
  // what is known about the model.
  const textOnly = executorMode === 'prompted'
  const accepts: Record<AttachmentKind, boolean | undefined> = {
    // A local vision model (the prompted path carries images too) says so by its id.
    image:
      config.inputs?.images ??
      config.vision ??
      (textOnly ? supportsImages(executorModel) === true : supportsImages(executorModel)),
    pdf: config.inputs?.pdf ?? (textOnly ? false : supportsPdf(executorModel)),
    file: config.inputs?.files ?? (textOnly ? false : undefined),
  }
  // A helper the model started shares the caller's consent state itself: one gate for the tree.
  const approval = seed?.approval ?? createApprovalState(config.toolApproval)
  // Each run judges its calls in a mode of its own (a helper: in its caller's, `approval`).
  const runApprovals = createRunApprovals(approval)
  const assertApprovalMode = (mode: ToolApprovalMode): void => {
    if (!TOOL_APPROVAL_MODES.includes(mode)) {
      throw new Error(`unknown tool approval mode "${mode}" (${TOOL_APPROVAL_MODES.join(' | ')})`)
    }
  }
  // "Always allow" an MCP App was given (`approveAppToolCall`): apart from the model's.
  const appRemembered = new Set<string>()
  // MCP Apps asking the model (`sampleForApp`): the caps, and each app's rate (server + resource).
  const appSampling = resolveAppSampling(config.appSampling)
  const samplingLimiter = createAppSamplingLimiter(
    appSampling.maxRequestsPerMinute,
    appSampling.maxRequests,
  )
  // An app's images go only to a model known to read them (the host's `inputs` / `vision` speak
  // for the executor; a synthesizer of its own is judged by what is known about it).
  const samplingImages =
    synthesizerModel === executorModel
      ? accepts.image === true
      : supportsImages(synthesizerModel) === true
  log.info(
    `agent ready — ${catalog.length} tool(s) (${strategy}, ~${toolTokens || '?'} tokens), window ${cfg.compaction.contextWindowTokens}${modelWindow ? ' (the model’s)' : ''}, skills: [${skills.map((s) => s.name).join(', ') || 'none'}], planner mode: ${plannerMode}, executor mode: ${executorMode}, approval: ${approval.mode}`,
  )
  // Seen reasoning in a sampling call: later calls give it room from the start.
  let samplingThinks = false

  // What this agent has spent, counted call by call as the usage arrives - so a run that is
  // stopped or fails still counts what it used, a resumed run adds only what THIS process spent,
  // and a subagent's tokens (charged to its parent run) are counted once. Whole agent and per session.
  let spentAll: IUsage = emptyUsage()
  const spentBySession = new Map<string, IUsage>()
  const charge = (sessionId: string, u: IUsage): void => {
    spentAll = addUsage(spentAll, u)
    spentBySession.set(sessionId, addUsage(spentBySession.get(sessionId) ?? emptyUsage(), u))
  }

  // What a run says before it is a run (it waits for its session): no `seq`, no `attempt`.
  const announce = (onEvent: RunOptions['onEvent'], event: AgentEvent): void => {
    try {
      onEvent?.(event)
    } catch {
      /* a bad handler must not break the run */
    }
  }

  /**
   * `sessionLock`: take the session's lock before the run reads or writes anything of it, so that
   * what the lookups below see is what the run before it left. Undefined when nothing is locked
   * (no shared memory, `'off'`, no Web Locks, or the caller already holds it - a subagent). Throws
   * `SessionBusyError` (`'fail'`) and an AbortError (stopped while it waited).
   */
  const noLocks = (why: string): undefined => {
    if (!warnedNoLocks) {
      warnedNoLocks = true
      log.warn(`sessionLock: ${why} - runs of one session in two tabs are not kept apart`)
    }
    return undefined
  }

  const lockSession = async (
    given: RunOptions,
    mode: 'wait' | 'fail' = lockMode === 'fail' ? 'fail' : 'wait',
  ): Promise<SessionHold | undefined> => {
    if (!sharedDb || lockMode === 'off') return undefined
    // A malformed id is refused before any wait, as without the lock.
    if (given.runId !== undefined) assertSafeRunId(given.runId, 'runId')
    const sessionId =
      given.resumeFromRunId !== undefined
        ? ((await resolveResume(config.persistence, given.resumeFromRunId)) as RunSnapshot)
            .sessionId
        : (given.sessionId ?? cfg.sessionId)
    const name = sessionLockName(sharedDb, sessionId)
    if (sessionLocksOf(given).includes(name)) return undefined
    const locks = lockManager()
    if (!locks) return noLocks('this browser has no Web Locks (navigator.locks)')
    const taken = await acquireSessionLock({
      locks,
      tab,
      name,
      sessionId,
      mode,
      signal: given.signal,
      onBusy: (heldBy) => {
        // Said once per agent where a host may not listen for `session.busy`: a run that waits
        // with nothing on screen looks hung.
        if (!warnedBusy) {
          warnedBusy = true
          log.warn(
            `session "${sessionId}" is already running ${heldBy === 'this-tab' ? 'in this tab' : 'in another tab'}: this run waits for it (sessionLock 'wait'; 'fail' refuses, 'off' runs both)`,
          )
        } else log.info(`session "${sessionId}" is running ${heldBy}; waiting for it`)
        announce(given.onEvent, { type: 'session.busy', sessionId, heldBy })
      },
    })
    // The lock manager refused this page (an opaque origin): as if there were none.
    if (taken.unavailable !== undefined || !taken.hold) {
      return noLocks(`the lock manager refused (${errMessage(taken.unavailable)})`)
    }
    if (taken.waitedMs !== undefined) {
      announce(given.onEvent, { type: 'session.acquired', sessionId, waitedMs: taken.waitedMs })
    }
    return taken.hold
  }

  const runCore = async (
    goal: string,
    given: RunOptions,
    track: RunTrack,
    hostPort: RunControlPort | undefined,
    consent: RunApproval | undefined,
  ): Promise<RunResult> => {
    let hold: SessionHold | undefined
    try {
      hold = await lockSession(given)
    } catch (err) {
      if (!given.signal?.aborted) throw err
      // Stopped while it waited: the run never started.
      announce(given.onEvent, { type: 'stopped' })
      return {
        runId: given.resumeFromRunId ?? given.runId ?? newRunId(),
        goal: goal.trim(),
        final: '',
        plan: { thought: '', steps: [] },
        trace: [],
        steps: 0,
        applied: 0,
        stopped: true,
        usage: emptyUsage(),
        skills: [],
      }
    }
    let relay: SessionRelay | undefined
    if (hold) {
      const held = hold
      track.end = (stopped) => {
        relay?.end(stopped)
        return held.release()
      }
    }
    // Validated BEFORE anything is emitted or spent: a bad id throws to the caller.
    const ownRunId = await resolveRunId(config.persistence, given.runId, given.resumeFromRunId)
    const resumed = await resolveResume(config.persistence, given.resumeFromRunId)
    // Messages the checkpoint of a graph still had queued (the last of its `userUpdates`): back in
    // the queue - of a control of the run's own when the host gave none.
    const saved = resumed?.userUpdates ?? []
    const queuedThen = resumed?.orchestrator?.queued?.slice(0, saved.length) ?? []
    const waiting = queuedThen.map((m, i) => ({
      text: saved[saved.length - queuedThen.length + i].text,
      ...(m.origin === 'another-tab' ? { origin: m.origin } : {}),
      ...(m.context ? { context: m.context } : {}),
    }))
    const port = hostPort ?? (waiting.length ? portOf(createRunControl()) : undefined)
    track.port = port
    // A resumed run is the SAME run: its goal, session and id come from the checkpoint.
    const sessionId = resumed?.sessionId ?? given.sessionId ?? cfg.sessionId
    const runId = resumed?.runId ?? ownRunId ?? newRunId()
    if (hold && sharedDb && sessionLockName(sharedDb, sessionId) !== hold.name) {
      throw new Error(
        `persistence changed the session of run "${runId}" while it waited for it; refusing to run it`,
      )
    }
    // The session's runner relays the run to the other tabs and answers them (a message, a stop).
    if (hold && sharedDb && relayOn) {
      relay = startSessionRelay({
        tab,
        dbName: sharedDb,
        sessionId,
        runId,
        remoteControl: relayControl,
        ...(given.control ? { control: given.control } : {}),
        ...(given.signal ? { signal: given.signal } : {}),
      })
    }
    const opts: RunOptions = relay ? { ...given, signal: relay.signal } : given
    // From here the run is one of those going: what a mode chosen now does to it is its own.
    consent?.start(runId, opts.signal)
    const runApproval = consent?.state ?? approval
    const toolGrant = toolGrantOf(resumed?.toolGrant ?? opts.toolGrant)
    // The yes was to the grant given now, not to one a snapshot kept.
    consent?.limit(toolGrant, resumed === undefined && opts.toolGrantApproved === true)
    // A run another one started (a helper, a subagent's) tells its tools the session of the run
    // the HOST started, not its own.
    const caller = seed?.caller ?? callerOf(given)
    const toolSessionId = caller?.sessionId ?? sessionId
    const runKey = caller?.runKey ?? {}
    // What this run's model calls and searches say of their run (`modelRunContextOf`): a run
    // another one started names the run the HOST started too.
    const modelRun: ModelRunContext = {
      runId,
      rootRunId: caller?.root?.rootRunId ?? runId,
      sessionId: caller?.root?.sessionId ?? toolSessionId,
    }
    // One count of the questions MCP servers ask the user per run the HOST started: a helper's
    // and a subagent's calls count on it too.
    const elicitations = seed?.elicitations ?? caller?.elicitations ?? { count: 0 }
    // One set of answers about sites (`egress.ask`) per run the HOST started, the same way.
    const sites = caller?.sites ?? createSiteRun()
    // What the run's subagents run under: its callers' locks and its own.
    const sessionLocks: readonly string[] = hold
      ? [...sessionLocksOf(given), hold.name]
      : sessionLocksOf(given)
    // Every event of the run, numbered: `attempt` is 1 for a fresh run and one more for every
    // resume, `seq` counts the events of one attempt from 1 - (attempt, seq) is their total order
    // across crashes and reloads.
    const attempt = resumed ? resumeAttemptOf(resumed) : 1
    // What the turn DID, read from its own events as they are emitted (and, resuming, from the
    // calls of the steps already done): the session memory keeps it with the answer.
    const actions = createActionRecorder({ fileOp })
    for (const done of resumed?.trace ?? []) for (const call of done.toolCalls) actions.add(call)
    let seq = 0
    // The person's own answers to the run's questions (`ask_user`: a pick or their words, never
    // one nobody gave - a time limit, a stop): a step in which they answered is weighed by the
    // replanner, so an answer that selects work leads to that work in the same run.
    let personAnswers = 0
    const emit = (event: AgentEvent): void => {
      if (
        event.type === 'user.question-answered' &&
        event.automatic === false &&
        (event.action === 'choice' || event.action === 'other')
      )
        personAnswers += 1
      actions.observe(event)
      const numbered = { ...event, seq: ++seq, attempt }
      try {
        opts.onEvent?.(numbered)
      } catch {
        /* a bad handler must not break the run */
      }
      relay?.event(numbered)
    }
    // The resumed attempt goes on record before it says anything: a crash before its first
    // checkpoint must not let the next resume reuse the number. A store that cannot record it
    // refuses the resume (it throws to the caller, nothing ran).
    if (resumed) await recordResume(config.persistence, resumed, attempt, (m) => log.warn(m))
    let text = (resumed?.goal ?? goal).trim()
    const startedAt = resumed?.startedAt ?? Date.now()
    let usage = resumed ? { ...resumed.usage } : emptyUsage()
    const result: RunResult = {
      runId,
      goal: text,
      final: '',
      plan: resumed ? resumed.plan : { thought: '', steps: [] },
      trace: resumed ? [...resumed.trace] : [],
      steps: resumed ? resumed.trace.length : 0,
      applied: resumed?.applied ?? 0,
      stopped: false,
      usage,
      skills: [],
    }
    if (!text) return result
    // The page context in force: a resume keeps the checkpoint's (like its goal), a fresh run
    // takes the one it was given, cleaned and capped; a message's replaces it when delivered.
    // Only the stage prompts read it - never approval, egress, tool choice or the sandbox.
    let pageContext: CleanPageContext | undefined = resumed
      ? resumed.pageContext
      : cleanPageContext(opts.context, pageContextConfig)
    const pageNote = pageContextNote(pageContext)
    if (pageNote) result.pageNote = pageNote

    const state = async (): Promise<string | undefined> =>
      config.describeState ? config.describeState() : undefined
    const isAborted = (): boolean => opts.signal?.aborted === true
    // The budget this run shares with others (a task board's): a helper's is its caller's.
    const sharedBudget = (port ?? seed?.control)?.budget
    if (sharedBudget) track.settle = () => sharedBudget.settle(track)
    // One attempt a run: once the summariser has written none, the rest of the run compacts
    // without asking it (and without paying for it again).
    let summaryFailed = false
    const bumpUsage = (u: IUsage, phase: UsagePhase): void => {
      // What the step had in flight is charged from here on, not counted twice.
      if (phase === 'execute') track.settle?.()
      usage = addUsage(usage, u)
      charge(sessionId, u)
      result.usage = usage
      emit({ type: 'usage', phase, usage: u })
    }
    const remember = async (msg: StoredMessage): Promise<void> => {
      if (!config.memory) return
      try {
        await config.memory.append(sessionId, msg)
      } catch {
        /* persistence is best-effort */
      }
    }
    // The assistant's turn as memory keeps it: the answer and, on its last line, the runner's
    // record of what the turn did. A turn that ended without an answer (stopped, failed) keeps its
    // record too - when a tool ran; with none there is nothing to keep.
    // Once a run: a stop noticed after the answer was kept adds nothing.
    let turnKept = false
    const rememberTurn = async (answer: string, ended?: 'stopped' | 'failed'): Promise<void> => {
      if (turnKept) return
      turnKept = true
      const record = actions.record()
      if (record) result.actionRecord = record
      if (!answer && !record) return
      await remember({ role: 'assistant', content: withActionRecord(answer, record, ended) })
    }

    // ── per-run tool state: skills, discovered tools, call budget, current step
    // Restored silently: `skill.activated` already fired in the run that activated them.
    const activeSkillNames = new Set<string>((resumed?.skills ?? []).filter(hasSkill))
    // The MCP skills this run let into its context, and refused (the person's consent).
    const skillRun = createMcpSkillRunConsent()
    result.skills = [...activeSkillNames]
    // Pages web_fetch reads in this run: provenance for any lesson the run writes.
    const fetched: string[] = []
    const activateSkill = (name: string, by: 'plan' | 'tool'): void => {
      if (activeSkillNames.has(name) || !hasSkill(name)) return
      const skill = skills.find((s) => s.name === name) as Skill
      // An MCP skill is active only once its instructions were read, verified and let into THIS
      // run's context (the person's consent).
      if (isMcpSkill(skill) && !isMcpSkillAllowed(skill, skillRun)) return
      // A lesson was written in an earlier turn: what it says is not the person's word of this one.
      if (skill.origin?.kind === 'learned') turn.earlier = true
      activeSkillNames.add(name)
      result.skills = [...activeSkillNames]
      emit({
        type: 'skill.activated',
        name,
        by,
        ...(skill.mcp ? { server: skill.mcp.server } : {}),
      })
    }
    // The MCP skills this run acts on, and those of the run that started it (a helper works for
    // its caller's skill too): while there is one, a tool that runs code is always asked.
    const mcpSkillsActing = (): string[] => [
      ...new Set([...[...activeSkillNames].filter(isMcpSkillName), ...(seed?.mcpSkills?.() ?? [])]),
    ]
    const discovered: string[] = [...(resumed?.discovered ?? [])]
    // What the user said mid-run (`control.send`), and whether it was weighed: by the replanner, or a
    // graph's editor.
    const userUpdates: { text: string; reconciled: boolean }[] = saved
      .slice(0, saved.length - waiting.length)
      .map((u) => ({ ...u }))
    let currentStep: IPlanStep | undefined
    // Escalations made so far in the run (`escalation.maxPerRun`), and the writes of the step in
    // flight while it may be escalated (the tool wrapper reads them: see `tiers.ts`).
    let escalationCount = resumed?.escalations ?? 0
    let stepWrites: IStepWrites | undefined
    // The run's clock: its step limit and the time limits of its subagents are deadlines of it,
    // and it stops while a tool call of the run (or of a subagent below it) waits for a person.
    const clock = createWaitClock()
    // A call waiting behind ANOTHER run's (`ToolRunContext.holdForTurn`) stops this run's clock
    // and the clock of every run above it: those are waiting for this call.
    const holdForTurn = (): (() => void) => {
      const own = clock.pause()
      const above = caller?.holdForTurn?.()
      return () => {
        own()
        above?.()
      }
    }
    // How an MCP skill's text gets in: the agent's consent, the session's grants (a helper shares
    // its caller's approval state, and so the grants), this run's record, and the question - the
    // same gate as a tool call's, the run's clock stopped while a person decides.
    const skillScope: McpSkillConsentScope = {
      ...(mcpSkillConsent ? { agentConsent: mcpSkillConsent } : {}),
      grants: approval.mcpSkillGrants,
      run: skillRun,
      ask: (input, skill, signal) =>
        askMcpSkillConsent(
          // The run's: it knows the grant, and a run with one waits for its person.
          runApproval,
          {
            input,
            skill,
            ...(currentStep ? { step: currentStep } : {}),
            ...(seed ? { subagent: seed.subagent } : {}),
          },
          {
            requested: (req) =>
              emit({
                type: 'tool.approval-requested',
                id: req.id,
                name: req.toolName,
                input: req.input,
                readOnly: req.readOnly,
                step: req.step,
                ...(req.subagent ? { subagent: req.subagent } : {}),
                ...(req.skill ? { skill: req.skill } : {}),
                ...(req.rule ? { rule: req.rule } : {}),
              }),
            resolved: (r) => emit({ type: 'tool.approval-resolved', ...r }),
            wait: clock.pause,
          },
          signal ?? opts.signal,
        ),
    }
    // A resumed run's MCP skills are read again (and verified, and let in) before they are active
    // again; one that cannot be is left out.
    if ([...activeSkillNames].some(isMcpSkillName)) {
      await prepareMcpSkills(skills, activeSkillNames, (m) => log.warn(m), skillScope, opts.signal)
      for (const name of [...activeSkillNames]) {
        const skill = skills.find((s) => s.name === name)
        if (skill && isMcpSkill(skill) && !isMcpSkillAllowed(skill, skillRun)) {
          activeSkillNames.delete(name)
        }
      }
      result.skills = [...activeSkillNames]
    }
    const counter = createCallCounter(cfg.maxToolCalls, resumed?.toolCalls)
    // A helper's call also counts on the run that started it, all the way up: it cannot make a
    // call its parent has no budget left for.
    const countCall = seed
      ? (): void => {
          if (counter.exhausted) counter.count()
          seed.countParent()
          counter.count()
        }
      : counter.count
    // The mode of this run: a helper never orchestrates (its config has no mode), a resume keeps
    // the mode it started in.
    const runMode: AgentMode = seed
      ? 'plan'
      : resumed
        ? resumed.orchestrator
          ? 'orchestrator'
          : 'plan'
        : resolveAgentMode(opts.mode ?? config.mode)
    const spawnRun =
      dynamicSubagents || seed || runMode !== 'plan'
        ? createSpawnRun(dynamicSubagents, seed, {
            ...(resumed?.subagentsSpawned ? { spawned: resumed.subagentsSpawned } : {}),
            usage: () => usage,
            toolCalls: () => counter.calls,
            countCall,
            stepWrites: () => stepWrites,
            ...(opts.thinking !== undefined ? { thinking: opts.thinking } : {}),
            approval: runApproval,
            caller: {
              sessionId: toolSessionId,
              holdForTurn,
              runKey,
              elicitations,
              sites,
              root: modelRun,
            },
          })
        : undefined
    const builtins: ToolSet = {}
    if (skills.length || learning) {
      Object.assign(
        builtins,
        createSkillTools(
          skills,
          (s) => activateSkill(s.name, 'tool'),
          mcpSkillSources.length
            ? { sources: mcpSkillSources, scope: skillScope, memory: mcpSkillMemory }
            : undefined,
        ),
      )
    }
    // The run's way to the person: a helper's is its caller's (one count for the whole tree), a
    // subagent's the calling run's (`routeAskUser`, marked), the host's run makes its own.
    const askChannel: AskUserChannel | undefined = !askUserTool
      ? undefined
      : seed
        ? seed.askUser
        : (askUserRoute ?? {
            handler: (askUserSettings as AskUserSettingsOf).onQuestion as AskUserChannel['handler'],
            settings: {
              timeoutMs: (askUserSettings as AskUserSettingsOf).timeoutMs,
              maxPerRun: (askUserSettings as AskUserSettingsOf).maxPerRun,
            },
            asked: { count: resumed?.questionsAsked ?? 0 },
          })
    if (askUserTool) builtins[ASK_USER_TOOL] = askUserTool
    if (strategy === 'search') {
      builtins[FIND_TOOLS_NAME] = createFindToolsTool(
        () => catalog,
        (query, names) => {
          for (const n of names) {
            const i = discovered.indexOf(n)
            if (i >= 0) discovered.splice(i, 1)
            discovered.push(n)
          }
          emit({ type: 'tools.discovered', step: currentStep, query, names })
        },
        toolHint,
      )
    }
    // media.viewGenerated: the pictures generate_image makes in this run, for its model.
    const pictureDesk =
      media?.pictures && baseTools[GENERATE_IMAGE_TOOL] ? createGeneratedPictures() : undefined
    const turn: PersonTurn = {
      chat: toolSessionId,
      // A helper, and a subagent of a run, was asked by a model.
      ...(opts.personWords === undefined || seed || caller ? {} : { words: opts.personWords }),
      // What a resumed run read before, what stands around the words, what came with them.
      foreign:
        resumed !== undefined ||
        goal.trim() !== opts.personWords?.trim() ||
        opts.context !== undefined ||
        Boolean(opts.images?.length || opts.files?.length),
    }
    const tools = wrapToolsForRun(
      { ...baseTools, ...builtins },
      {
        approval: runApproval,
        builtins: builtinTools,
        emit,
        step: () => currentStep,
        signal: opts.signal,
        addUsage: (u, phase) => bumpUsage(u, phase ?? 'subagent'),
        usage: () => usage,
        countCall,
        maxToolOutputChars: cfg.compaction.maxToolOutputChars,
        control: port ?? seed?.control,
        ...(spawnRun ? { spawn: spawnRun } : {}),
        ...(seed ? { subagent: seed.subagent } : {}),
        elicitations,
        sites,
        runId,
        modelRun,
        sessionId: toolSessionId,
        holdForTurn,
        runKey,
        fetched,
        stepWrites: () => stepWrites,
        clock,
        mcpSkills: mcpSkillsActing,
        sessionLocks: () => sessionLocks,
        ...(askChannel ? { askUser: askChannel } : {}),
        ...(pictureDesk ? { pictures: pictureDesk } : {}),
        turn,
      },
    )
    // A message of the user goes into the run's record (a resume keeps it); returns what says so.
    const record = (
      m: QueuedMessage,
      at: 'round' | 'step' | 'final',
      reconciled: boolean,
    ): (() => void) => {
      userUpdates.push({ text: m.text, reconciled })
      // A context sent with the message replaces the run's: only the latest one is shown.
      const sent = m.context ? cleanPageContext(m.context, pageContextConfig) : undefined
      if (sent) {
        pageContext = sent
        turn.foreign = true
      }
      return () => {
        emit({
          type: 'message.delivered',
          id: m.id,
          text: m.text,
          at,
          ...(m.origin ? { origin: m.origin } : {}),
        })
        log.info(`message from the user (delivered at ${at}):`, m.text)
        if (sent) {
          emit({
            type: 'page.context',
            keys: pageContextKeys(sent),
            at: 'message',
            ...(sent.dropped ? { dropped: sent.dropped } : {}),
          })
        }
        void remember({
          role: 'user',
          content: withPageContextNote(neutralizeActionRecords(m.text), sent),
        })
      }
    }
    // One still queued, as a checkpoint keeps it beside its text (its context cleaned, as the run's).
    const queuedRecord = (m: QueuedMessage): Omit<QueuedMessage, 'id' | 'text'> => {
      const context = m.context ? cleanPageContext(m.context, pageContextConfig) : undefined
      return {
        ...(m.origin ? { origin: m.origin } : {}),
        ...(context ? { context: Object.fromEntries(context.entries) } : {}),
      }
    }
    // Take what the user sent since the last boundary and hand it to the model: recorded (a
    // resume keeps it, and so does the session transcript), announced, returned as texts.
    const deliver = (at: 'round' | 'step' | 'final'): QueuedMessage[] => {
      if (!port) return []
      const taken = port.drain()
      for (const m of taken) record(m, at, false)()
      return taken
    }
    // A node of a graph at work is told what the person sent the run, at its own next round. It
    // needs no weighing here: the graph editor of the run weighs it at the wave's boundary.
    const steered = (steer: () => QueuedMessage[]): string[] =>
      steer().map((m) => {
        userUpdates.push({ text: m.text, reconciled: true })
        emit({
          type: 'message.delivered',
          id: m.id,
          text: m.text,
          at: 'round',
          ...(m.origin ? { origin: m.origin } : {}),
        })
        return m.text
      })
    const steer = seed?.steer

    let budgetExceeded: LimitBreach | undefined
    const breach = (extra?: IUsage): LimitBreach | undefined => {
      const b = checkLimits(extra ? addUsage(usage, extra) : usage, cfg.limits)
      if (b) return b
      if (counter.exhausted)
        return { kind: 'tool-calls', tokens: counter.calls, cap: cfg.maxToolCalls }
      return sharedBudget?.breach(track, extra)
    }

    emit({
      type: 'run.start',
      goal: text,
      runId,
      ...(resumed
        ? {
            resumed: {
              completedSteps: resumed.trace.length,
              remainingSteps: resumed.remaining.length,
            },
          }
        : {}),
    })
    if (!resumed && pageContext) {
      emit({
        type: 'page.context',
        keys: pageContextKeys(pageContext),
        at: 'run',
        ...(pageContext.dropped ? { dropped: pageContext.dropped } : {}),
      })
    }
    // From here a `send` is announced as it comes (and anything sent earlier, now).
    port?.attach(emit, waiting)
    let images = [...(opts.images ?? []), ...(opts.files ?? [])]
    // Audio the user attached is transcribed once, here, and travels as text from now on (a
    // resumed run's saved goal already carries it); the other attachments go on as before.
    if (media?.transcribes && !resumed && images.length) {
      try {
        const heard = await media.attach(text, images, {
          emit,
          signal: opts.signal,
          addUsage: (u) => bumpUsage(u, 'media'),
          usage: () => usage,
          runId,
          modelRun,
        })
        text = heard.goal
        images = heard.rest
      } catch (err) {
        if (isAborted()) {
          emit({ type: 'stopped' })
          result.stopped = true
          return result
        }
        // A file that cannot be transcribed ends the run with a message a user can act on.
        const message = errMessage(err)
        log.warn(message)
        emit({ type: 'error', phase: 'run', error: message })
        result.final = message
        return result
      }
    }
    const refused = images.map(attachmentKind).find((kind) => accepts[kind] === false)
    if (refused) {
      // Fail before spending a single token, with a message a user can act on.
      const err = unsupportedAttachment(
        modelLabel(executorModel),
        refused,
        textOnly ? 'it runs in the text-only prompted tool mode' : undefined,
      )
      log.warn(err.message)
      emit({ type: 'error', phase: 'run', error: err.message })
      result.final = err.message
      return result
    }
    // Read back the session transcript BEFORE appending the current goal, so
    // the planner can resolve references to earlier turns ("make it bigger").
    let history: StoredMessage[] = []
    if (config.memory && !resumed) {
      try {
        history = await config.memory.load(sessionId)
      } catch {
        /* persistence is best-effort */
      }
    }
    // Earlier turns are in front of the model: their answers are not the person's words.
    if (history.length) turn.earlier = true
    // So is a lesson the agent wrote to itself: every prompt lists it.
    if (skills.some((s) => s.origin?.kind === 'learned')) turn.earlier = true
    // Auto-compaction of a long transcript BEFORE planning, so the run starts
    // within the window (a configured `compaction`, or a model whose window is
    // known; the legacy compressAfterChars path compacts after the run).
    if (config.memory && byTokens && cfg.compaction.auto && history.length > 0) {
      const before = estimateMessagesTokens(history)
      // The window holds the fixed prompt as well as the transcript.
      const fixed = fixedPromptTokens(skills.filter((s) => activeSkillNames.has(s.name)))
      const threshold = historyThreshold(
        automaticThreshold(withRunThinking(config, opts.thinking), cfg.compaction),
        history,
        fixed,
      )
      if (before + fixed > threshold) {
        let fallback = false
        const compacted = await compressHistory(history, runLanguageModel(summaryModel, modelRun), {
          thresholdTokens: Math.max(1, threshold - fixed),
          keepRecent: cfg.compaction.keepRecentTurns,
          ...summaryCallOptions(config, cfg.compaction.contextWindowTokens),
          onSummaryFailed: () => (summaryFailed = true),
          onFallback: () => (fallback = true),
          maxInputTokens: summaryInputTokens,
          timeoutMs: cfg.chatTimeoutMs,
          abortSignal: opts.signal,
          onUsage: (u) => bumpUsage(u, 'compact'),
        })
        if (compacted !== history) {
          history = compacted
          // A fallback is for what this run sends: the stored transcript stays whole, so that a
          // later run summarises it.
          if (!fallback) await config.memory.replace(sessionId, compacted).catch(() => {})
          emit({
            type: 'context.compacted',
            scope: 'history',
            beforeTokens: before,
            afterTokens: estimateMessagesTokens(compacted),
            ...(fallback ? { fallback: true as const } : {}),
          })
        }
      }
    }

    const ctx: AgentContext = {
      config: cfg,
      // The run's thinking (`RunOptions.thinking`) in place of the config's.
      raw: withRunThinking(config, opts.thinking),
      modelRun,
      plannerModel,
      executorModel,
      ...(tiers ? { tiers } : {}),
      synthesizerModel,
      ...(decisionModel ? { decisionModel } : {}),
      plannerMode,
      executorMode,
      ...(pictureDesk
        ? {
            pictures: {
              desk: pictureDesk,
              setting: media?.pictures?.setting,
              // The executor's answer is the attachments' (the host's `inputs` / `vision`
              // included); a tier's model is judged the same way.
              readsImages: (model: LanguageModel) =>
                model === executorModel
                  ? accepts.image
                  : (config.inputs?.images ?? config.vision ?? supportsImages(model)),
            },
          }
        : {}),
      tools,
      toolCatalog: plannerCatalog,
      prompts,
      emit,
      log,
      signal: opts.signal,
      clock,
      state,
      history,
      strategy,
      caching,
      skills,
      activeSkills: () => skills.filter((s) => activeSkillNames.has(s.name)),
      ...(learning
        ? {
            learning: {
              nudge: typeof config.learning === 'object' ? config.learning.nudge !== false : true,
              tools: Object.keys(learning.tools),
            },
          }
        : {}),
      ...(sandboxNotes ? { sandbox: sandboxNotes } : {}),
      ...(spawnBuiltIn ? { subagents: true as const } : {}),
      ...(askChannel ? { askUser: true as const } : {}),
      ...(mcpInstructions ? { mcpInstructions } : {}),
      discovered: () => discovered,
      builtinTools,
      toolHint,
      usageSoFar: () => usage,
      overBudget: (extra) => breach(extra) !== undefined,
      setCurrentStep: (step) => {
        currentStep = step
      },
      images: images.length ? images : undefined,
      ...messageNoteOf([
        // No file now, but one in an earlier turn: the model is told, or it answers about a
        // picture it only read the name of.
        !images.length && history.some((m) => m.role === 'user' && hasAttachedMark(m.content))
          ? NO_ATTACHMENT_NOTE
          : '',
        opts.byVoice ? SPOKEN_REQUEST_NOTE : '',
        opts.readAloudUpTo === undefined ? '' : readAloudNote(opts.readAloudUpTo),
      ]),
      userUpdates: () => userUpdates.map((u) => u.text),
      pageContext: () => renderPageContext(pageContext),
      ...(port
        ? { takeRoundUpdates: () => deliver('round').map((m) => m.text) }
        : steer
          ? { takeRoundUpdates: () => steered(steer), updatesShared: true }
          : {}),
    }
    // Memory is text: an image is remembered by its name, not its pixels.
    if (!resumed)
      await remember({
        role: 'user',
        // Only the runner writes a "[done: ...]": the user's own look-alike is made harmless.
        // The page context's one line goes with it either way, before "[attached: ...]" (the
        // runner's mark stays the last line: prompts.ts keeps it when a message is clipped).
        content: images.length
          ? `${withPageContextNote(neutralizeActionRecords(text), pageContext)}\n[attached: ${images.map((f, i) => f.name ?? `${attachmentKind(f)} ${i + 1}`).join(', ')}]`
          : withPageContextNote(neutralizeActionRecords(text), pageContext),
      })
    log.info('run:', text, images.length ? `(+${images.length} image(s))` : '')

    // A stop keeps what the turn did before it (when a tool ran) in the session memory.
    const stop = async (): Promise<RunResult> => {
      emit({ type: 'stopped' })
      result.stopped = true
      await rememberTurn('', 'stopped')
      return result
    }

    try {
      // 1) PLAN — or, resuming, the plan already made: the planner does not run again.
      // `planning: false`: no planner call (no usage of phase 'plan') - one step is the goal.
      // 'auto': one short question first - does this request need a plan at all (triage.ts)?
      let orchestrator: OrchestratorSnapshot | undefined
      let planning = runMode !== 'plan' || (opts.planning ?? cfg.planning) !== false
      let graphFirst = runMode === 'orchestrator' && !resumed
      if (
        !resumed &&
        (runMode === 'auto' || (runMode === 'plan' && (opts.planning ?? cfg.planning) === 'auto'))
      ) {
        const triage = runMode === 'auto' ? await triageMode(ctx, text) : await triageRun(ctx, text)
        if (triage.decisionUsage) bumpUsage(triage.decisionUsage, 'decision')
        if (triage.usage.totalTokens > 0) bumpUsage(triage.usage, 'plan')
        if (isAborted()) return stop()
        emit({
          type: 'triage.decided',
          planning: triage.planning,
          reason: triage.reason,
          by: triage.by,
          ...(triage.mode ? { mode: triage.mode } : {}),
        })
        planning = triage.planning
        graphFirst = triage.mode === 'orchestrator'
      }
      // The Orchestrator mode: the graph this run runs (laid out here, or the checkpoint's).
      orchestrator = resumed?.orchestrator
        ? (JSON.parse(JSON.stringify(resumed.orchestrator)) as OrchestratorSnapshot)
        : undefined
      // Back in the queue already: a checkpoint says what is queued as it is written.
      if (orchestrator) delete orchestrator.queued
      const resources = () =>
        orchestratorResources({
          tools: withoutMainRunTools(baseTools),
          catalog,
          hidden: [...builtinTools],
          skills,
          ...(tiers
            ? {
                tiers: {
                  ...(tiers.byTier.light ? { light: tiers.byTier.light.id } : {}),
                  standard: tiers.byTier.standard?.id ?? '',
                  ...(tiers.byTier.strong ? { strong: tiers.byTier.strong.id } : {}),
                },
              }
            : {}),
        })
      let laidOut: PlanOutcome | undefined
      if (graphFirst) {
        const outcome = await createGraphPlan(ctx, text, resources(), orchestratorSettings)
        bumpUsage(outcome.usage, 'plan')
        if (isAborted()) return stop()
        if (outcome.kind === 'graph') {
          orchestrator = { graph: outcome.graph, definition: outcome.definition, visits: [] }
          laidOut = { plan: graphAsPlan(outcome.graph), usage: emptyUsage(), skills: [] }
        } else if (outcome.kind === 'empty') {
          laidOut = {
            plan: { thought: outcome.thought, steps: [] },
            usage: emptyUsage(),
            skills: [],
          }
        } else {
          log.warn('orchestrator: falling back to the plan mode -', outcome.reason)
          emit({
            type: 'orchestrator.fallback',
            reason: outcome.reason,
            ...(outcome.issues?.length ? { issues: outcome.issues } : {}),
          })
        }
      }
      let planned: PlanOutcome = resumed
        ? { plan: resumed.plan, usage: emptyUsage(), skills: [] }
        : (laidOut ??
          (planning
            ? await createPlan(ctx, text)
            : { plan: directPlan(text), usage: emptyUsage(), skills: [] }))
      if (!resumed && planning && !laidOut) bumpUsage(planned.usage, 'plan')
      if (isAborted()) return stop()

      // The planner produced nothing to read (no text, or text cut off): that is a failure, not
      // a decision that the message needs no tool - the run ends saying so.
      if (planned.failed) {
        log.warn('planner failed:', planned.failed)
        emit({ type: 'error', phase: 'run', error: planned.failed, code: 'no-plan' })
        result.final = planned.failed
        track.error = planned.failed
        return result
      }

      // Small models sometimes return an empty plan for a clearly actionable goal: the run
      // would then answer in words and never touch a tool. A planner in the PROMPTED mode (the
      // tiny local models) that has tools to plan with gets one nudged retry before the turn is
      // treated as conversational. A capable model's empty plan is taken as it is: asking
      // again would double the cost of every question that needs no tool.
      if (
        !laidOut &&
        planned.plan.steps.length === 0 &&
        plannerMode === 'prompted' &&
        catalog.length > 0 &&
        text.split(/\s+/).length > 2
      ) {
        log.warn(
          'planner returned no steps for a multi-word goal — retrying with a nudge. thought:',
          planned.plan.thought,
        )
        const retried = await createPlan(
          ctx,
          text,
          'NOTE: If the message above asks to build, add, change, clear, delete, find, check or look up ANYTHING the tools can do, you MUST output 1-6 concrete steps. Output an empty plan ONLY for a pure greeting or small talk.',
        )
        bumpUsage(retried.usage, 'plan')
        if (retried.plan.steps.length > 0) planned = retried
      }
      result.plan = planned.plan
      if (isAborted()) return stop()

      // Greeting / small talk / a question that needs no tool → no tools run, and the ANSWERING
      // stage writes the answer (streamed, from the message, the conversation and what is
      // attached). The planner's `thought` is its own note: it is never the answer.
      if (planned.plan.steps.length === 0) {
        log.info('no plan — answering directly (no tools will run)')
        deliver('final')
        let direct: Awaited<ReturnType<typeof synthesizeAnswer>>
        try {
          direct = await synthesizeAnswer(ctx, text, [], [], {
            direct: true,
            effects: ACTION_NO_TOOLS,
          })
        } catch (err) {
          if (isAborted()) return stop()
          throw err
        }
        bumpUsage(direct.usage, 'synthesize')
        if (isAborted()) return stop()
        if (!direct.text) {
          // No stock sentence in place of an answer: the run ends saying what happened.
          const message = direct.empty ?? '[synthesizer] the model returned no answer'
          log.warn(message)
          emit({ type: 'error', phase: 'run', error: message, code: 'no-answer' })
          result.final = message
          track.error = message
          return result
        }
        emit({ type: 'final', text: direct.text })
        await rememberTurn(direct.text)
        result.final = direct.text
        return result
      }
      log.info(
        `plan (${planned.plan.steps.length} steps):`,
        planned.plan.steps.map((s) => s.description),
      )
      // A consumer attaching mid-resume sees the plan as it stands: what is done, then what is left.
      const announced: IPlan = resumed
        ? {
            thought: planned.plan.thought,
            steps: [...resumed.trace.map((r) => r.step), ...resumed.remaining],
          }
        : planned.plan
      if (orchestrator) {
        emit({
          type: 'orchestrator.graph',
          version: 1,
          graph: orchestrator.graph,
          definition: orchestrator.definition,
          thought: orchestrator.graph.thought,
          maxEdits: orchestratorSettings.maxEdits,
        })
      }
      emit({ type: 'plan.created', plan: announced })
      announced.steps.forEach((step, index) => emit({ type: 'plan.step-added', step, index }))
      // An MCP server's skill is read (and verified) before it is activated.
      await prepareMcpSkills(skills, planned.skills, (m) => log.warn(m), skillScope, opts.signal)
      for (const name of planned.skills) activateSkill(name, 'plan')

      // 2) EXECUTE → REPLAN
      let done: string[] = resumed ? [...resumed.done] : []
      // Without a summary the older entries are shortened for this run's calls alone: `done`, and
      // the checkpoint with it, keeps them whole.
      let shortened: { entry: string; from: number } | undefined
      const sentLog = (): string[] =>
        shortened ? [shortened.entry, ...done.slice(shortened.from)] : done
      const findings: string[] = resumed ? [...resumed.findings] : []
      let remaining: IPlanStep[] = resumed ? [...resumed.remaining] : [...planned.plan.steps]
      let iter = resumed?.iterations ?? 0
      let revisions = resumed?.revisions ?? 0
      // The plan was rewritten in this run (by a failure or by a message): for `synthesize: 'auto'`.
      let revised = false
      // The steps whose model call itself failed (their "words" are the error), and the last error.
      let erred = 0
      let stepError: unknown
      // The step being executed, until its result is in the trace. A run that is stopped (or
      // fails) there is recorded as it stood at the step's start - the step still to run, and
      // not counted - so that a resume runs it, instead of skipping a step that never finished.
      let inFlight: IPlanStep | undefined

      // ── persistence: checkpoints at iteration boundaries, closed out in one place
      // What the person said that waits for the graph editor or the answer: a crash must not lose it.
      // Not with `steerNodes`, where nodes may have acted on it already, and not once the run is
      // over: it goes back to the host then (`undelivered`).
      const queuedNow = (status: RunStatus): readonly QueuedMessage[] =>
        orchestrator && status === 'executing' && config.orchestrator?.steerNodes !== true
          ? (port?.peek() ?? [])
          : []
      const buildSnapshot = (
        status: RunStatus,
        extra: Partial<RunSnapshot> = {},
        queued = queuedNow(status),
      ): RunSnapshot => ({
        runId,
        startedAt,
        status,
        goal: text,
        sessionId,
        plan: planned.plan,
        // Copies: a store that keeps the object must not watch the loop mutate it.
        remaining: inFlight ? [inFlight, ...remaining] : [...remaining],
        trace: [...result.trace],
        ...(orchestrator
          ? {
              orchestrator: {
                ...(JSON.parse(JSON.stringify(orchestrator)) as OrchestratorSnapshot),
                ...(queued.length ? { queued: queued.map(queuedRecord) } : {}),
              },
            }
          : {}),
        done: [...done],
        findings: [...findings],
        usage: { ...usage },
        iterations: inFlight ? iter - 1 : iter,
        revisions,
        toolCalls: counter.calls,
        ...(toolGrant ? { toolGrant: [...toolGrant] } : {}),
        applied: result.applied,
        skills: [...activeSkillNames],
        discovered: [...discovered],
        attachments: images.length,
        ...(userUpdates.length || queued.length
          ? {
              userUpdates: [
                ...userUpdates.map((u) => ({ ...u })),
                ...queued.map((m) => ({ text: m.text, reconciled: false })),
              ],
            }
          : {}),
        ...(pageContext ? { pageContext } : {}),
        ...(escalationCount ? { escalations: escalationCount } : {}),
        ...(spawnRun && !seed && spawnRun.root.spawned
          ? { subagentsSpawned: spawnRun.root.spawned }
          : {}),
        // The run's own count only: a helper's and a routed subagent's are their caller's.
        ...(askChannel && !seed && !askUserRoute && askChannel.asked.count
          ? { questionsAsked: askChannel.asked.count }
          : {}),
        attempt,
        ...extra,
      })
      const persist = async (
        hook: 'onRunStart' | 'onStepComplete' | 'onRunComplete',
        snapshot: RunSnapshot,
      ): Promise<void> => {
        const fn = config.persistence?.[hook]
        if (!fn) return
        try {
          await fn.call(config.persistence, snapshot)
        } catch (err) {
          // Observability, not a correctness boundary: a broken store must not end the run.
          log.warn(`persistence.${hook} threw — the run carries on`, err)
        }
      }
      if (config.persistence) {
        track.complete = async (res) => {
          const error = track.error
          const status: RunStatus = error ? 'failed' : res?.stopped ? 'cancelled' : 'complete'
          await persist(
            'onRunComplete',
            buildSnapshot(status, {
              ...(res ? { text: res.final } : {}),
              ...(error ? { error } : {}),
              completedAt: Date.now(),
            }),
          )
        }
        // The plan is in hand. A resumed run already announced its start.
        if (!resumed) await persist('onRunStart', buildSnapshot('executing'))
      }
      // The Orchestrator mode: the graph runs on the pipeline engine instead of the step loop.
      // Each finished visit is a step of the trace and a checkpoint; a resume answers those from
      // the checkpoint and runs the rest. A node that fails ends the graph, not the run: the
      // answer is written from what was done.
      let graphRun: OrchestratedRun | undefined
      if (orchestrator) {
        const graph = orchestrator
        remaining = []
        const graphResources = resources()
        const running: ISpawnReservation[] = []
        // Edits while it runs (orchestrator.reviseOn): the editor weighs the person's messages at
        // each pause between waves - decided first, then delivered; a risky edit passes the run's
        // consent gate as `orchestrator.edit`.
        const untrusted = new Set([
          ...graphResources.tools.filter((t) => t.untrusted).map((t) => t.name),
          ...graphResources.workers.filter((w) => w.kind === 'remote').map((w) => w.name),
        ])
        const untrustedSince = new Set<string>()
        // A stop does not wait for the snapshot's write (the store may hang, or be what stopped the
        // run): the decision is made, and the closing snapshot has it, so the messages are said to
        // be delivered at once.
        const onDecision = async (weighed: readonly QueuedMessage[]): Promise<void> => {
          const unsaid = (port?.drain(weighed) ?? []).map((m) => record(m, 'step', true))
          const say = (): void => {
            for (const one of unsaid.splice(0)) one()
          }
          if (isAborted()) say()
          opts.signal?.addEventListener('abort', say, { once: true })
          if (config.persistence) await persist('onStepComplete', buildSnapshot('executing'))
          opts.signal?.removeEventListener('abort', say)
          say()
        }
        const revise = createGraphReviser(ctx, {
          snapshot: graph,
          waitingMessages: () => port?.peek() ?? [],
          ...(config.orchestrator?.steerNodes === true
            ? { takeMessages: () => deliver('step') }
            : {}),
          onDecision,
          request: text,
          resources: graphResources,
          settings: orchestratorSettings,
          untrustedSince,
          approve: (input) =>
            gateToolCall(
              runApproval,
              { toolName: 'orchestrator.edit', input, readOnly: false },
              {
                requested: (req) =>
                  emit({
                    type: 'tool.approval-requested',
                    id: req.id,
                    name: req.toolName,
                    input: req.input,
                    readOnly: req.readOnly,
                    step: req.step,
                    ...(req.rule ? { rule: req.rule } : {}),
                    ...(req.beyondGrant ? { beyondGrant: req.beyondGrant } : {}),
                  }),
                resolved: (res) => emit({ type: 'tool.approval-resolved', ...res }),
                wait: clock.pause,
              },
              opts.signal,
            ),
          addUsage: (u) => bumpUsage(u, 'replan'),
        })
        const nodeRun = {
          scope: spawnRun as NonNullable<typeof spawnRun>,
          run: {
            ...((port ?? seed?.control) ? { control: port ?? seed?.control } : {}),
            steer: config.orchestrator?.steerNodes === true,
            runId,
            modelRun,
            elicitations,
            mcpSkills: mcpSkillsActing,
            ...(askChannel ? { askUser: askChannel } : {}),
            addUsage: (u: IUsage, phase?: UsagePhase) => bumpUsage(u, phase ?? 'subagent'),
          },
        }
        try {
          graphRun = await runOrchestratedGraph({
            input: text,
            definition: graph.definition,
            maxConcurrent: orchestratorSettings.maxConcurrent,
            done: [...graph.visits],
            runNode: (node, request, input, nodeEmit, signal) =>
              isTierWorker(node.model)
                ? runAgentNode(
                    orchestratorDeps,
                    nodeRun,
                    orchestratorSettings,
                    graphResources,
                    running,
                    node,
                    request,
                    input,
                    nodeEmit,
                    signal,
                  )
                : runSubagentNode(tools, node, request, signal, {} as never),
            onVisit: async (record, step) => {
              graph.visits.push(record)
              result.trace.push(step)
              iter += 1
              result.steps = result.trace.length
              result.applied += step.toolCalls.filter((c) => c.ok).length
              done.push(`${step.step.description} — ${clipForLog(step.summary, FINDING_CHARS)}`)
              for (const c of step.toolCalls) {
                if (!c.ok || builtinTools.has(c.name)) continue
                findings.push(`- ${c.name}: ${clipForLog(asJson(c.output), FINDING_CHARS)}`)
              }
              while (findings.join('\n').length > FINDINGS_BUDGET && findings.length > 1) {
                findings.shift()
              }
              if (config.persistence) await persist('onStepComplete', buildSnapshot('executing'))
            },
            emit,
            ...(opts.signal ? { signal: opts.signal } : {}),
            revise,
            untrusted,
            untrustedSince,
          })
        } catch (err) {
          if (isAborted()) return stop()
          throw err
        }
        if (graphRun.error) {
          log.warn('orchestrator: the graph failed -', graphRun.error.message)
          emit({ type: 'error', phase: 'execute', error: graphRun.error.message })
          // The answer says plainly which node failed, why, and what was never made.
          done.push(renderGraphFailure(graph.definition, graph.visits, graphRun.error))
        }
      }
      // The writes of a step that failed, for the step a revised plan puts in its place.
      let replaced: IStepWrites | undefined
      while (remaining.length > 0 && iter < cfg.maxIterations) {
        if (isAborted()) return stop()
        const hit = breach()
        if (hit) {
          budgetExceeded = hit
          result.budgetExceeded = hit
          log.warn(`${hit.kind} limit reached (${hit.tokens}/${hit.cap}) — writing the answer now`)
          emit({ type: 'budget.exceeded', ...hit })
          break
        }
        iter += 1
        const answersBefore = personAnswers
        const step = remaining.shift() as IPlanStep
        inFlight = step
        const stepNo = result.trace.length + 1
        const total = stepNo + remaining.length
        // With `config.executorTiers`: the tier the planner's rating names (or the nearest
        // configured one), announced with the step. Without: the event is what it always was.
        const routed = tiers ? pickTier(step.complexity, tiers.configured) : undefined
        emit({
          type: 'step.start',
          step,
          index: stepNo,
          total,
          ...(tiers && routed
            ? {
                tier: routed.tier,
                model: tiers.byTier[routed.tier]?.id,
                tierReason: routed.reason,
              }
            : {}),
        })

        let stepResult: IStepResult
        // What is known of the step should its last attempt throw: the calls that had already
        // been made and, with tiers, the tier it was on and how it got there.
        let reached: Pick<IStepResult, 'tier' | 'model' | 'escalations'> = {}
        let made: () => IToolCall[] = () => []
        // The step's writes (tiers.ts): what another attempt at it must not make again. A step
        // that takes the place of a failed one is such an attempt.
        const writes = replaced ?? createStepWrites()
        replaced = undefined
        stepWrites = writes
        // Set when the step fails: what its summary says of the writes it had made.
        let failedWrites: IStepWrites | undefined
        let lost = ''
        try {
          if (!tiers || !routed) {
            const calls: IToolCall[] = []
            made = () => calls
            const out = await executeStep(ctx, text, step, stepNo, total, sentLog(), { calls })
            bumpUsage(out.usage, 'execute')
            stepResult = out.result
          } else {
            // ESCALATION: an attempt that failed in a way a stronger model could fix is retried
            // on the next stronger configured tier, before the replanner hears of it. The retry
            // CONTINUES the step: it is shown the earlier attempts' tool calls and results, and
            // the tool wrapper does not execute again a write that already succeeded.
            let tier = routed.tier
            const earlier: IEarlierAttempt[] = []
            const escalations: IStepEscalation[] = []
            const mayEscalate = (): boolean =>
              tiers.escalation.enabled &&
              escalations.length < tiers.escalation.maxPerStep &&
              escalationCount < tiers.escalation.maxPerRun &&
              !isAborted() &&
              !breach()
            for (;;) {
              const calls: IToolCall[] = []
              reached = {
                tier,
                model: tiers.byTier[tier]?.id,
                ...(escalations.length ? { escalations: [...escalations] } : {}),
              }
              made = () => [...earlier.flatMap((a) => a.toolCalls), ...calls]
              let out: Awaited<ReturnType<typeof executeStep>> | undefined
              let failure: { error: unknown } | undefined
              try {
                out = await executeStep(ctx, text, step, stepNo, total, sentLog(), {
                  tier,
                  calls,
                  ...(earlier.length ? { earlier } : {}),
                })
                bumpUsage(out.usage, 'execute')
              } catch (err) {
                failure = { error: err }
              }
              const next = mayEscalate() ? nextStrongerTier(tier, tiers.configured) : undefined
              const reason = !next
                ? undefined
                : failure
                  ? !(failure.error instanceof AttachmentsNotSupportedError) &&
                    isEscalatableError(failure.error)
                    ? ('error' as const)
                    : undefined
                  : escalationReasonOf((out as NonNullable<typeof out>).outcome)
              if (!next || !reason) {
                if (failure) throw failure.error
                const last = (out as NonNullable<typeof out>).result
                stepResult = {
                  ...last,
                  // Every attempt's calls, in order: all of them happened.
                  toolCalls: [...earlier.flatMap((a) => a.toolCalls), ...last.toolCalls],
                  ...reached,
                }
                break
              }
              if (failure) {
                log.warn(
                  `the ${tier} model failed on step ${stepNo}, retrying on ${next}:`,
                  errMessage(failure.error),
                )
              }
              earlier.push({
                tier,
                reason,
                summary: failure
                  ? errMessage(failure.error)
                  : (out as NonNullable<typeof out>).result.summary,
                toolCalls: failure ? calls : (out as NonNullable<typeof out>).result.toolCalls,
              })
              escalations.push({ from: tier, to: next, reason })
              escalationCount += 1
              writes.attempt += 1
              log.info(`step ${stepNo} escalated ${tier} → ${next} (${reason})`)
              emit({
                type: 'step.escalated',
                step,
                from: tier,
                to: next,
                model: tiers.byTier[next]?.id ?? '',
                reason,
              })
              tier = next
            }
          }
        } catch (err) {
          // A user abort surfaces as a thrown AbortError — that is a stop, not
          // a step failure.
          if (isAborted()) return stop()
          // A model that refuses the attachments can't do any step: end the run.
          if (err instanceof AttachmentsNotSupportedError) throw err
          emit({ type: 'error', phase: 'execute', error: errMessage(err) })
          erred += 1
          stepError = err
          const toolCalls = made()
          // The replanner and the answer are told what the step had already changed.
          lost = failedStepNote(
            toolCalls.filter(
              (c) =>
                c.ok &&
                !isReplayed(c) &&
                (c.name === SPAWN_SUBAGENT_TOOL ||
                  (!builtinTools.has(c.name) &&
                    !(baseTools[c.name] && isReadOnlyCall(baseTools[c.name], c.input)))),
            ),
            [...writes.open],
          )
          stepResult = {
            step,
            // A step its time limit ended may have lost a write it was streaming: say so, as for
            // a step the output cap cut off.
            summary: [
              lost ? clipForLog(errMessage(err), FINDING_CHARS / 2) : errMessage(err),
              lost,
              isStepTimeout(err) ? TIMED_OUT_STEP_NOTE : '',
            ]
              .filter(Boolean)
              .join('\n'),
            toolCalls,
            blocked: true,
            ...reached,
          }
          failedWrites = writes
        } finally {
          currentStep = undefined
          stepWrites = undefined
        }

        result.trace.push(stepResult)
        inFlight = undefined
        // A call answered from an earlier attempt did not go through a second time.
        const applied = stepResult.toolCalls.filter((c) => c.ok && !isReplayed(c)).length
        const failed = stepResult.toolCalls.length - applied
        result.applied += applied
        result.steps = stepNo
        log.info(
          `step ${stepNo}/${total} "${step.description}" — ${stepResult.toolCalls.length} tool call(s), ${applied} ok${failed ? `, ${failed} FAILED` : ''}${stepResult.blocked ? ', BLOCKED' : ''}`,
        )
        if (stepResult.toolCalls.length === 0) {
          log.warn(`step ${stepNo} made no tool calls — nothing changed in this step`)
        }
        stepResult.toolCalls
          .filter((c) => !c.ok)
          .forEach((c) => log.warn(`tool ${c.name} failed:`, c.output))
        log.debug(`step ${stepNo} detail:`, {
          ...stepResult,
          toolCalls: stepResult.toolCalls.map((c) => ({
            ...c,
            output: toolResultForLog(c.name, c.output),
          })),
        })
        emit({ type: 'step.complete', step, result: stepResult })
        // The step's own summary carries the data later steps and the answer
        // need ("found 3 open issues: #12, #15, #19") — not just a count.
        const counts = stepResult.toolCalls.length
          ? ` [${applied} tool call(s) ok${failed ? `, ${failed} failed` : ''}]`
          : ''
        // The note of a failed step's writes is never what the clip takes out.
        done.push(
          `${step.description} — ${clipForLog(stepResult.summary, FINDING_CHARS + lost.length)}${counts}${stepResult.blocked ? ' [blocked]' : ''}`,
        )
        for (const c of stepResult.toolCalls) {
          if (!c.ok || builtinTools.has(c.name)) continue
          findings.push(`- ${c.name}: ${clipForLog(asJson(c.output), FINDING_CHARS)}`)
        }
        while (findings.join('\n').length > FINDINGS_BUDGET && findings.length > 1) findings.shift()

        // Auto-compaction of the run's step log when it outgrows the threshold.
        if (cfg.compaction.auto) {
          const before = estimateTokens(sentLog().join('\n'))
          // What the log may take: the threshold minus the fixed prompt and the transcript.
          const around =
            fixedPromptTokens(skills.filter((s) => activeSkillNames.has(s.name))) +
            estimateMessagesTokens(history)
          const kept = estimateTokens(
            done.slice(Math.max(0, done.length - cfg.compaction.keepRecentSteps)).join('\n'),
          )
          const summary = summaryTokens(config, cfg.compaction.contextWindowTokens)
          const threshold = reachableThreshold(
            automaticThreshold(ctx.raw, cfg.compaction),
            cfg.compaction.thresholdTokens,
            // The log is folded after any step: room for the summary, and for as many new steps
            // before the next one is due.
            around + kept + 2 * summary,
            estimateTokens(done.join('\n')) - kept,
            summary,
          )
          const room = Math.max(1, threshold - around)
          if (before > room) {
            let fallback = false
            const compacted = await compactSteps(done, runLanguageModel(summaryModel, modelRun), {
              thresholdTokens: room,
              keepRecent: cfg.compaction.keepRecentSteps,
              ...summaryCallOptions(config, cfg.compaction.contextWindowTokens),
              skipModel: summaryFailed,
              onSummaryFailed: () => (summaryFailed = true),
              onFallback: () => (fallback = true),
              maxInputTokens: summaryInputTokens,
              timeoutMs: cfg.chatTimeoutMs,
              abortSignal: opts.signal,
              onUsage: (u) => bumpUsage(u, 'compact'),
            })
            if (compacted !== done) {
              if (fallback) {
                const entry = compacted[0]!
                shortened = { entry, from: done.length - (compacted.length - 1) }
              } else done = compacted
              emit({
                type: 'context.compacted',
                scope: 'trace',
                beforeTokens: before,
                afterTokens: estimateTokens(sentLog().join('\n')),
                ...(fallback ? { fallback: true as const } : {}),
              })
            }
          }
        }

        // 2b) REPLAN — by default after a blocked / failed step; `replanAfter`
        // can widen the trigger ('always', or a host predicate reacting to
        // e.g. issues surfaced through describeState). Also runs when the
        // triggering step was the last one — 'revise' can add remedial steps.
        // A host predicate is watchdog- and abort-bounded; re-check abort after
        // it (it may await slow state) before spending a replanner call.
        //
        // A message from the user forces it, whatever the trigger: a plan made before the
        // user spoke may no longer be the right one. That call is not a revision of the
        // failure kind — it ignores `replan: false` and `maxRevisions`, and is not counted
        // against them; it still needs a step left to plan (`maxIterations`).
        deliver('step')
        const fresh = userUpdates.filter((u) => !u.reconciled).length
        const byUser = fresh > 0 && iter < cfg.maxIterations && !isAborted() && !breach()
        // The person answered a question in this step: what they chose may be work the plan does
        // not hold yet (a plan of "ask which" alone ends after the question otherwise). Not a
        // revision of the failure kind either, and bounded by the questions a run may ask.
        const byAnswer =
          !byUser &&
          personAnswers > answersBefore &&
          iter < cfg.maxIterations &&
          !isAborted() &&
          !breach()
        const wantReplan =
          byUser ||
          byAnswer ||
          (cfg.replan &&
            iter < cfg.maxIterations &&
            revisions < cfg.maxRevisions &&
            !isAborted() &&
            !breach() &&
            (await replanWanted(cfg.replanAfter, stepResult, {
              signal: ctx.signal,
              timeoutMs: cfg.chatTimeoutMs,
              onError: (err) =>
                log.warn('replanAfter predicate threw — using the failure rule', err),
            })))
        if (wantReplan && !isAborted()) {
          // A message from the user is weighed by the replanner itself: what the user wants now
          // is not a closed question.
          const quick =
            byUser || byAnswer
              ? undefined
              : await decideReplanWithDecisionModel(
                  ctx,
                  text,
                  sentLog(),
                  remaining.map((s) => s.description),
                  (u) => bumpUsage(u, 'decision'),
                )
          const decision =
            quick ??
            (await decideReplan(
              ctx,
              text,
              sentLog(),
              remaining.map((s) => s.description),
              fresh,
              byAnswer,
            ))
          if (!quick) bumpUsage(decision.usage, 'replan')
          // A replanner that could not be asked (both attempts failed) is not a reason to drop
          // the steps already done: the run carries on with the plan as it is, and says so.
          if (decision.failed) {
            log.warn('replanner failed — continuing with the existing plan:', decision.error)
            emit({ type: 'error', phase: 'replan', error: decision.error ?? decision.reason })
          }
          emit({
            type: 'replan.decision',
            mode: decision.decision,
            reason: decision.reason,
            ...(byUser ? { byUser: true } : {}),
            cause: byUser
              ? 'user-message'
              : byAnswer
                ? 'user-answer'
                : quick
                  ? 'decision-model'
                  : 'llm-decision',
            ...(decision.failed ? { failed: true } : {}),
            ...(decision.confidence !== undefined ? { confidence: decision.confidence } : {}),
          })
          // Weighed, whatever it decided: from here the messages are part of the run's story.
          // A replanner that failed weighed nothing: the next boundary asks it again.
          if (!decision.failed) for (const u of userUpdates) u.reconciled = true
          if (decision.decision === 'finish') break
          if (decision.decision === 'revise' && decision.plan.length > 0) {
            if (!byUser && !byAnswer) revisions += 1
            remaining = decision.plan
              .slice(0, Math.min(cfg.maxPlanSteps, cfg.maxIterations - iter))
              // With tiers a revised step may open with its rating: "[high] ...".
              .map((raw, i) => ({
                id: `r${iter}-${i + 1}`,
                ...(tiers ? splitComplexityTag(raw) : { description: raw }),
              }))
            revised = true
            emit({
              type: 'plan.revised',
              plan: { thought: planned.plan.thought, steps: remaining },
              reason: decision.reason,
            })
            // The first step of the revised plan stands in for the one that failed: an identical
            // write there is answered from what that one did.
            if (failedWrites) {
              failedWrites.attempt += 1
              replaced = failedWrites
            }
          }
        }
        // The checkpoint: a boundary a resume can pick up from. Not reached after a
        // `finish` (the run is over) — the closing snapshot covers that.
        if (config.persistence) await persist('onStepComplete', buildSnapshot('executing'))
      }
      // A limit reached on the very last step is still worth reporting.
      if (!budgetExceeded && remaining.length > 0) {
        const hit = breach()
        if (hit) {
          budgetExceeded = hit
          result.budgetExceeded = hit
          emit({ type: 'budget.exceeded', ...hit })
        }
      }

      if (isAborted()) return stop()

      // 3) SYNTHESIZE
      // Without a synthesizer (or when it fails) the answer is what the steps
      // themselves said — the model's own words — not a stock sentence.
      // A note the core adds for the model (a step cut off, or out of time) is not a word of it.
      const saidOf = (summary: string): string =>
        summary.replace(CUT_STEP_NOTE, '').replace(TIMED_OUT_STEP_NOTE, '').trim()
      const stepWords = result.trace
        .map((r) => saidOf(r.summary))
        .filter((t) => t && !/^(Executed \d+ tool call\(s\)\.|Step produced no output\.)$/.test(t))
      // Every step was cut off before it wrote a word or called a tool: the run has no answer,
      // and says why - never the note as if the assistant had said it.
      const allCut =
        !graphRun &&
        result.trace.length > 0 &&
        result.trace.every(
          (r) =>
            r.toolCalls.length === 0 && r.summary === `Step produced no output.\n${CUT_STEP_NOTE}`,
        )
      if (allCut) {
        throw new Error(
          capNotice(ctx, 'executor', 'length') ?? "[executor] the model's output was cut off",
        )
      }
      let summary = graphRun?.result?.text
        ? graphRun.result.text
        : stepWords.length
          ? stepWords.join('\n\n')
          : 'Done — the changes have been applied.'
      // 'auto': only a run that was one direct step - asked for the answer itself - and said
      // something goes without the answering call.
      const directOnly =
        result.trace.length === 1 &&
        !revised &&
        planned.plan.steps.length === 1 &&
        planned.plan.steps[0].direct === true
      const ownWordsOnly =
        orchestrator && graphRun
          ? cfg.synthesize === false ||
            (cfg.synthesize === 'auto' && singleTerminal(graphRun, orchestrator.definition))
          : cfg.synthesize === false ||
            (cfg.synthesize === 'auto' && directOnly && stepWords.length > 0)
      // Every step ended in its model's error and called nothing: the run has no answer. Its error
      // is the run's, never a `final` that quotes it as if the assistant had said it.
      const allErred =
        !graphRun &&
        erred > 0 &&
        erred === result.trace.length &&
        result.trace.every((r) => r.toolCalls.length === 0)
      if (allErred && ownWordsOnly) throw stepError
      if (!ownWordsOnly) {
        // Last chance to be heard before the answer is written.
        deliver('final')
        try {
          const synth = await synthesizeAnswer(ctx, text, sentLog(), findings, {
            // What the run changed, from its own calls: an answer never claims a file nobody wrote.
            ...(graphRun
              ? {}
              : {
                  effects: actionEffectsNote(
                    result.trace.flatMap((r) => r.toolCalls),
                    // "No file was written" only where a tool could have written one.
                    Object.keys(baseTools).some((n) => fileOp(n) === 'write') ? fileOp : undefined,
                  ),
                }),
          })
          bumpUsage(synth.usage, 'synthesize')
          if (synth.text) summary = synth.text
          else if (allErred) throw stepError
        } catch (err) {
          if (isAborted()) return stop()
          if (err instanceof AttachmentsNotSupportedError) throw err
          if (allErred) throw stepError
          /* keep the default */
        }
      }
      log.info(`done — ${result.applied} tool call(s) applied over ${result.steps} step(s)`)
      emit({ type: 'final', text: summary })
      await rememberTurn(summary)
      result.final = summary

      // 4) COMPACT persisted history (legacy chars threshold, or the configured
      // compaction's token threshold).
      // A run whose summariser wrote none has nothing to store: the next run tries again.
      const store = byTokens ? cfg.compaction.auto : cfg.compressAfterChars > 0
      if (config.memory && store && !summaryFailed) {
        try {
          const transcript = await config.memory.load(sessionId)
          const before = estimateMessagesTokens(transcript)
          const fixed = fixedPromptTokens(skills.filter((s) => activeSkillNames.has(s.name)))
          const summarizer = runLanguageModel(summaryModel, modelRun)
          let fallback = false
          const compacted = await compressHistory(transcript, summarizer, {
            // The share of the window, as it stands: nothing is sent now, and the next run
            // judges what it sends at its start, with its own thinking.
            ...(byTokens
              ? {
                  thresholdTokens: Math.max(1, cfg.compaction.thresholdTokens - fixed),
                  keepRecent: cfg.compaction.keepRecentTurns,
                  maxInputTokens: summaryInputTokens,
                }
              : { maxChars: cfg.compressAfterChars }),
            ...summaryCallOptions(config, cfg.compaction.contextWindowTokens),
            onFallback: () => (fallback = true),
            timeoutMs: cfg.chatTimeoutMs,
            abortSignal: opts.signal,
            onUsage: (u) => bumpUsage(u, 'compact'),
          })
          // The run is over: a fallback has nothing left to shorten.
          if (compacted !== transcript && !fallback) {
            await config.memory.replace(sessionId, compacted)
            emit({
              type: 'context.compacted',
              scope: 'history',
              beforeTokens: before,
              afterTokens: estimateMessagesTokens(compacted),
            })
          }
        } catch {
          /* best-effort */
        }
      }
      return result
    } catch (err) {
      if (isAborted()) return stop()
      emit({ type: 'error', phase: 'run', error: errMessage(err) })
      result.final = errMessage(err)
      track.error = errMessage(err)
      await rememberTurn('', 'failed')
      return result
    }
  }

  const run = async (goal: string, opts: RunOptions = {}): Promise<RunResult> => {
    refuseServerOnlyRunOptions(opts)
    if (opts.toolApprovalMode !== undefined) assertApprovalMode(opts.toolApprovalMode)
    // Before anything is spent: a hand-made object in place of createRunControl() is refused.
    const port = portOf(opts.control)
    const track: RunTrack = {}
    // Its consent mode, from now: a mode chosen while it waits for its session counts. A helper
    // has its caller's.
    const consent = seed
      ? undefined
      : runApprovals.open(opts.toolApprovalMode, opts.runId ?? opts.resumeFromRunId, opts.signal)
    let stopped = false
    try {
      let result: RunResult
      try {
        result = await runCore(goal, opts, track, port, consent)
      } catch (err) {
        // Unreachable by design (runCore reports its own failures), but a run with a checkpoint
        // must still be closed out, not left looking as if it is executing.
        ;(track.port ?? port)?.detach()
        track.error = err instanceof Error ? err.message : String(err)
        await track.complete?.(undefined)
        throw err
      }
      // The run is over: what it never showed the model goes back to the host.
      const read = track.port ?? port
      if (read) result.undelivered = read.detach()
      await track.complete?.(result)
      stopped = result.stopped
      return result
    } finally {
      consent?.end()
      track.settle?.()
      // Its last write is done: the other tabs hear it is over, and the session is free - before
      // run() resolves, so the next run of the session finds it free.
      await track.end?.(stopped)
    }
  }

  const compact = async (o: CompactOptions = {}): Promise<CompactResult> => {
    const empty: CompactResult = {
      compacted: false,
      beforeTokens: 0,
      afterTokens: 0,
      usage: emptyUsage(),
    }
    if (!config.memory) return empty
    const sessionId = o.sessionId ?? cfg.sessionId
    // A summary written over a run that is going (here or in another tab) would lose its turns:
    // it waits for the session like a run.
    // `wait: false`: refused at once (`SessionBusyError`) when a run of the session is going.
    const hold = await lockSession(
      { sessionId, ...(o.signal ? { signal: o.signal } : {}) },
      o.wait === false || lockMode === 'fail' ? 'fail' : 'wait',
    )
    try {
      return await compactSession(sessionId, o, empty)
    } finally {
      await hold?.release()
    }
  }

  const compactSession = async (
    sessionId: string,
    o: CompactOptions,
    empty: CompactResult,
  ): Promise<CompactResult> => {
    if (!config.memory) return empty
    const transcript = await config.memory.load(sessionId)
    const beforeTokens = estimateMessagesTokens(transcript)
    let usage = emptyUsage()
    let fallback = false
    const compacted = await compressHistory(transcript, summaryModel, {
      thresholdTokens: historyThreshold(automaticThreshold(config, cfg.compaction), transcript, 0),
      keepRecent: cfg.compaction.keepRecentTurns,
      ...summaryCallOptions(config, cfg.compaction.contextWindowTokens),
      onFallback: () => (fallback = true),
      maxInputTokens: summaryInputTokens,
      force: o.force ?? true,
      timeoutMs: cfg.chatTimeoutMs,
      abortSignal: o.signal,
      onUsage: (u) => {
        usage = addUsage(usage, u)
        charge(sessionId, u)
      },
    })
    // Never a fallback in the store: without a summary nothing was compacted.
    if (compacted === transcript || fallback)
      return { ...empty, beforeTokens, afterTokens: beforeTokens, usage }
    await config.memory.replace(sessionId, compacted)
    return {
      compacted: true,
      beforeTokens,
      afterTokens: estimateMessagesTokens(compacted),
      usage,
    }
  }

  return {
    run,
    compact,
    setToolApprovalMode: (mode: ToolApprovalMode, options?: { runId?: string | undefined }) => {
      assertApprovalMode(mode)
      runApprovals.choose(mode, options)
      log.info(`tool approval mode → ${mode}`)
    },
    get toolApprovalMode() {
      return approval.mode
    },
    toolApprovalModeOf: (runId: string, readOnly = false) => runApprovals.modeOf(runId, readOnly),
    listTools: () => catalog.map((e) => ({ ...e })),
    toolStrategy: strategy,
    get usage() {
      return { ...spentAll }
    },
    sessionUsage: (sessionId?: string) => ({
      ...(spentBySession.get(sessionId ?? cfg.sessionId) ?? emptyUsage()),
    }),
    resetUsage: () => {
      spentAll = emptyUsage()
      spentBySession.clear()
    },
    contextWindowTokens: cfg.compaction.contextWindowTokens,
    get compactionThresholdTokens() {
      return automaticThreshold(config, cfg.compaction)
    },
    get skills() {
      return skills.map((s) => ({
        name: s.name,
        description: s.description,
        ...(s.origin?.kind === 'learned' ? { learned: true as const } : {}),
        ...(s.mcp ? { server: s.mcp.server } : {}),
      }))
    },
    listLearnedSkills: () => (learning ? learning.learned().map((s) => ({ ...s })) : []),
    approveAppToolCall: async (call, onEvent, signal, options) => {
      const grants = options?.remembered instanceof Set ? options.remembered : appRemembered
      const readOnly = call.readOnly === true
      const key = appGrantKey(call)
      if (options?.mode !== undefined) assertApprovalMode(options.mode)
      // The mode of the run the app is shown beside, else the one named, else the agent's own.
      const mode =
        (options?.runId === undefined ? undefined : runApprovals.modeOf(options.runId, readOnly)) ??
        options?.mode ??
        runApprovals.ownMode(readOnly)
      // The agent's policy as it is ('autopilot' asks nothing, for an app too: the person's
      // choice), in the gate's one order (`decideToolPermission`): a rule - 'deny' refuses,
      // 'ask' asks every time -, then a refusal of the mode ('read-only' for a write), and only
      // then an "always allow" - so a grant kept for the page never answers a rule or outranks a
      // refusal added since. The grant is the app's (`appGrantKey`), apart from the model's.
      const remembered = new Set<string>(grants.has(key) ? [call.tool] : [])
      await gateToolCall(
        {
          mode,
          config: approval.config,
          timeoutMs: approval.timeoutMs,
          remembered,
          mcpSkillGrants: approval.mcpSkillGrants,
        },
        {
          toolName: call.tool,
          input: call.input,
          readOnly,
          app: { server: call.server, tool: call.toolName, resourceUri: call.resourceUri },
        },
        {
          requested: (req) =>
            onEvent?.({
              type: 'tool.approval-requested',
              id: req.id,
              name: req.toolName,
              input: req.input,
              readOnly: req.readOnly,
              ...(req.app ? { app: req.app } : {}),
              ...(req.rule ? { rule: req.rule } : {}),
            }),
          resolved: (r) => onEvent?.({ type: 'tool.approval-resolved', ...r }),
        },
        signal,
      )
      // "Always allow" chosen now: kept under the app's key.
      if (remembered.has(call.tool)) grants.add(key)
    },
    sampleForApp: async (request, options) => {
      if (!appSampling.enabled) {
        throw new AppSamplingError('disabled', 'This host does not answer sampling requests')
      }
      const server = String(request?.server ?? '')
      const resourceUri = String(request?.resourceUri ?? '')
      if (!server || !resourceUri) throw new AppSamplingError('invalid', 'no app named')
      const view: AppSamplingView = {
        server,
        resourceUri,
        ...appSamplingRequestOf(request.params, {
          maxTokens: appSampling.maxTokens,
          maxInputChars: appSampling.maxInputChars,
          images: samplingImages,
        }),
      }
      // Counted before the user is asked: an app cannot put more prompts in front of them.
      const limited = samplingLimiter.take(`${server}\u0000${resourceUri}`, Date.now())
      if (limited) {
        throw new AppSamplingError(
          'rate-limited',
          limited === 'minute'
            ? `Too many sampling requests: at most ${appSampling.maxRequestsPerMinute} a minute`
            : `Too many sampling requests: at most ${appSampling.maxRequests} for this app`,
        )
      }
      log.info(
        `app ${resourceUri} of ${server}: a sampling request (${view.messages.length} message(s), up to ${view.maxTokens} tokens)`,
      )
      let approved = false
      try {
        approved =
          (await withDeadline(
            Promise.resolve().then(() => options.approve(view, options.signal)),
            approval.timeoutMs,
            options.signal,
          )) === true
      } catch {
        approved = false
      }
      if (!approved) throw new AppSamplingError('denied', 'User rejected sampling request')
      const sessionId = options.sessionId ?? cfg.sessionId
      const spend = (u: IUsage): void => {
        charge(sessionId, u)
        try {
          options.onEvent?.({ type: 'usage', phase: 'app', usage: u })
        } catch {
          /* a bad handler must not lose the answer */
        }
      }
      const ask = async (maxOutputTokens: number) => {
        try {
          const r = await generate(synthesizerModel, {
            ...(view.systemPrompt ? { system: view.systemPrompt } : {}),
            messages: view.messages.map((m) =>
              m.role === 'assistant'
                ? { role: 'assistant' as const, content: m.text }
                : {
                    role: 'user' as const,
                    content: [
                      ...(m.text ? [{ type: 'text' as const, text: m.text }] : []),
                      ...m.images.map((i) => ({
                        type: 'file' as const,
                        data: i.data,
                        mediaType: i.mimeType,
                      })),
                    ],
                  },
            ),
            maxOutputTokens,
            ...(view.temperature !== undefined ? { temperature: view.temperature } : {}),
            ...(options.signal ? { abortSignal: options.signal } : {}),
            timeoutMs: cfg.chatTimeoutMs,
          })
          spend(normalizeUsage(r.usage))
          return r
        } catch (err) {
          // A failed call still cost what it cost.
          const u = usageOfError(err)
          if (u.totalTokens > 0) spend(u)
          throw err
        }
      }
      // The app's maxTokens is for the answer. On Gemini and OpenAI a model's reasoning counts
      // against the output cap, and some models think whatever they are told: a model seen
      // thinking gets `reasoningTokens` more. Until it has been seen, the first call asks for the
      // app's cap alone; cut off while it reasoned, the request is asked once more with the room.
      const room = appSampling.reasoningTokens
      let result = await ask(view.maxTokens + (samplingThinks ? room : 0))
      if (
        !samplingThinks &&
        room > 0 &&
        result.finishReason === 'length' &&
        (normalizeUsage(result.usage).reasoningTokens ?? 0) > 0
      ) {
        samplingThinks = true
        log.info(
          `app ${resourceUri} of ${server}: the model reasoned its way through the cap - asked again with ${room} tokens for reasoning`,
        )
        result = await ask(view.maxTokens + room)
      }
      return {
        role: 'assistant',
        content: { type: 'text', text: result.text },
        model: modelIdOf(synthesizerModel),
        stopReason: appSamplingStopReason(result.finishReason),
      }
    },
    decide: async (question, options = {}) => {
      const sessionId = options.sessionId ?? cfg.sessionId
      return decideClosed(
        {
          model: tiers?.byTier.light?.model ?? plannerModel,
          ...(decisionModel ? { decisionModel } : {}),
          ...(config.decision ? { decision: config.decision } : {}),
          temperature: cfg.temperature,
        },
        question,
        (usage) => {
          charge(sessionId, usage)
          try {
            options.onEvent?.({ type: 'usage', phase: 'app', usage })
          } catch {
            /* a bad handler must not lose the answer */
          }
        },
        timeoutSignal(options.signal, options.timeoutMs ?? cfg.chatTimeoutMs),
      )
    },
    chooseMode: async (options: IChooseModeOptions): Promise<IModeChoice> => {
      options.signal?.throwIfAborted()
      const sessionId = options.sessionId ?? cfg.sessionId
      let history = options.history
      if (!history && config.memory) {
        try {
          history = await config.memory.load(sessionId)
        } catch {
          /* persistence is best-effort */
        }
      }
      const events: AgentEvent[] = []
      const ctx = {
        config: cfg,
        raw: config,
        plannerModel,
        executorModel,
        ...(tiers ? { tiers } : {}),
        synthesizerModel,
        ...(decisionModel ? { decisionModel } : {}),
        plannerMode,
        executorMode,
        tools: baseTools,
        toolCatalog: '',
        prompts,
        emit: (event: AgentEvent) => {
          if (event.type !== 'usage') events.push(event)
        },
        log,
        ...(options.signal ? { signal: options.signal } : {}),
        state: async () => undefined,
        ...(history ? { history } : {}),
        caching,
        ...(mcpInstructions ? { mcpInstructions } : {}),
      } as AgentContext
      const triage = await triageMode(ctx, options.input)
      let usage = emptyUsage()
      for (const u of [triage.decisionUsage, triage.usage]) {
        if (u && (u.totalTokens > 0 || (u.decisionCalls ?? 0) > 0)) {
          usage = addUsage(usage, u)
          charge(sessionId, u)
        }
      }
      // A stop during the question: what it cost is counted, the answer is not given.
      options.signal?.throwIfAborted()
      events.push({
        type: 'triage.decided',
        planning: triage.planning,
        reason: triage.reason,
        by: triage.by,
        ...(triage.mode ? { mode: triage.mode } : {}),
      } as AgentEvent)
      return {
        mode: modeOfTriage(triage),
        planning: triage.planning,
        reason: triage.reason,
        by: triage.by,
        usage,
        events,
      }
    },
    forgetSkill: async (name: string, onEvent?: (event: AgentEvent) => void) =>
      learning ? learning.forget(name, onEvent) : false,
    reloadLearnedSkills: async () =>
      learning ? (await learning.reload()).map((s) => ({ ...s })) : [],
    capabilities: { images: accepts.image, pdf: accepts.pdf, files: accepts.file },
    models: {
      planner: plannerModel,
      executor: executorModel,
      synthesizer: synthesizerModel,
      ...(tierModels ? { tiers: tierModels } : {}),
    },
    ...(decisionModel ? { decisionModel } : {}),
  }
}
