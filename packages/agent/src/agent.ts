import type { LanguageModel, ToolSet } from 'ai'
import { resolveDecisionModel } from './decision-provider.ts'
import { createApprovalController, isReadOnlyTool } from './approval.ts'
import {
  compactionThresholdTokens,
  noteStageModels,
  historyThreshold,
  summaryCallOptions,
  withRunThinking,
} from './call-options.ts'
import { compactHistory, resolveCompaction } from './compaction.ts'
import { assertContextStore, DEFAULT_SESSION_ID, SessionLog, sessionIdOf } from './context-store.ts'
import type { IAgentInternalContext, IExecutorTiers } from './internal.ts'
import { runContext } from './context.ts'
import { connectMcpServers, filterTools } from './mcp.ts'
import { collectMcpInstructions, renderMcpInstructions } from './mcp-shared.ts'
import { buildModelFromStage, resolveStageModel, stageModelId } from './provider.ts'
import { runAgentLoop } from './runner.ts'
import { resolveRunLease } from './run-lease.ts'
import { checkSharedLimits, stageModel } from './shared-limits.ts'
import { checkJournal } from './journal.ts'
import { createLearning } from './learning.ts'
import { MODEL_TIERS, resolveEscalation } from './tiers.ts'
import { createSandboxTools, RUN_JS_TOOL } from './sandbox.ts'
import { createScheduleTools } from './schedule-tools.ts'
import { createDynamicSubagentTool } from './subagent-dynamic.ts'
import { resolveAgentMode, resolveOrchestrator } from './orchestrator-shared.ts'
import {
  chooseMode,
  planGraph,
  proposeGraphEdit,
  type GraphEditProposal,
  type GraphPlanResult,
  type IChooseModeOptions,
  type IModeChoice,
  type IPlanGraphOptions,
  type IProposeGraphEditOptions,
} from './orchestrator-api.ts'
import { resolveDynamicSubagents, SPAWN_SUBAGENT_TOOL } from './subagent-dynamic-shared.ts'
import {
  collectMcpSkillSources,
  createMcpSkillSnapshotMemory,
  mcpSkillConsentOf,
  mcpSkillsSettingOf,
  resolveMcpSkillConsent,
  type McpSkillSource,
} from './mcp-skills.ts'
import {
  createMcpSkills,
  createSkillTools,
  isMcpSkill,
  mcpSkillConsentScope,
  releaseMcpSkills,
  validateSkills,
} from './skills.ts'
import { createEgressTools } from './web-fetch.ts'
import { createSearchTools } from './web-search.ts'
import { createMedia } from './media.ts'
import { createFindToolsTool, FIND_TOOLS_TOOL } from './tool-search.ts'
import { accumulateUsage, normalizeUsage } from './utils.ts'
import { wrapTool, wrapToolSet, type IToolWrapDeps } from './tool-wrap.ts'
import {
  answerParkedAskUser,
  askUserRouteOf,
  countReplayedQuestion,
  createAskUserTool,
} from './ask-user.ts'
import { ASK_USER_TOOL, resolveAskUser } from './ask-user-shared.ts'
import { resolvePageContextConfig } from './page-context-shared.ts'
import type {
  AgentEvent,
  AskUserHandler,
  EventHandler,
  IAgentConfig,
  IAgentRunOptions,
  IAgentRunResult,
  IConversationTurn,
  ISkill,
  IToolCatalogEntry,
  IUsage,
  LogLevel,
  ToolApprovalMode,
} from './types.ts'

export interface ICloseOptions {
  // When true, close() polls until activeRuns reaches 0 (or timeoutMs elapses)
  // before tearing down MCP connections. Default false: close immediately and
  // let active runs fail mid-flight (the legacy behavior).
  waitForRuns?: boolean
  // Cap, in ms, applied to the entire close() call:
  //   1. when waitForRuns is true: max time spent waiting for active runs to
  //      drain;
  //   2. ALWAYS: max time spent on the underlying MCP transport teardown
  //      (some HTTP/SSE transports can hang on close if the peer is
  //      unresponsive). After this elapses close() resolves anyway and the
  //      transport is abandoned to GC. Default 30s.
  timeoutMs?: number
}

export interface ICompactOptions {
  // The turns to compact. Without them: the stored session (config.memory), rewritten in place.
  history?: IConversationTurn[]
  // With config.memory and no `history`: the session to compact, over config.sessionId.
  sessionId?: string
  signal?: AbortSignal
  // Compact even below the threshold. Default false for a `history`, true for a stored session.
  force?: boolean
}

export interface ICompactResult {
  // The compacted history (the input array itself when nothing changed).
  history: IConversationTurn[]
  summary?: string
  beforeTokens: number
  afterTokens: number
  compacted: boolean
}

export interface IAgent {
  // Multiple concurrent runs are supported on a single agent instance: each
  // call gets its own runId via AsyncLocalStorage, its own usage accumulator,
  // its own abort signal, and its own onEvent. Tools and models are shared.
  // Reconnect throws if runs are in flight; close optionally waits.
  run: (options: IAgentRunOptions) => Promise<IAgentRunResult>
  // The filtered tool catalogue (MCP + native; built-ins excluded).
  listTools: () => IToolCatalogEntry[]
  // Tokens this agent has spent - on every run and manual compaction, stopped or failed ones
  // included - since it was created or resetUsage() was called. Counted call by call as the usage
  // arrives, so a resumed run adds only what THIS process spent and a subagent's tokens (charged
  // to its parent run) count once. A snapshot (a copy).
  readonly usage: IUsage
  // Zero the counter.
  resetUsage: () => void
  // The estimated size of a prompt past which a run compacts it (compactionThresholdTokens): it can
  // come down once a model is seen to reason.
  readonly compactionThresholdTokens: number
  // Skills (name + description); `learned` marks the ones the agent wrote itself, `server` the
  // ones an MCP server serves (`skills: true` on its config).
  listSkills: () => { name: string; description: string; learned?: true; server?: string }[]
  // The agent's own lessons (config.learning), with where each came from.
  listLearnedSkills: () => ISkill[]
  // Delete one of them (e.g. from a UI). false when there is no such learned skill.
  forgetSkill: (name: string) => Promise<boolean>
  // Summarise all but the most recent turns of a history into one summary
  // turn (the synthesizer model writes it). Never throws; the input array is
  // never mutated. Without `force`, only above the compaction threshold.
  compact: (options?: ICompactOptions) => Promise<ICompactResult>
  // The Orchestrator mode for a host that runs the graph itself (a durable workflow): lay a
  // request out as a graph (`planGraph`), and ask the graph editor about one pause between waves
  // (`proposeGraphEdit`). The same planner, editor, checks and `config.orchestrator` as a run;
  // nothing is applied, approved or run - the host does that. Their usage counts in `agent.usage`.
  // `chooseMode` asks first whether a request is worth a graph: what `mode: 'auto'` asks before a
  // run (the decision model when configured, else the language model; 'plan' when both fail).
  chooseMode: (options: IChooseModeOptions) => Promise<IModeChoice>
  planGraph: (options: IPlanGraphOptions) => Promise<GraphPlanResult>
  proposeGraphEdit: (options: IProposeGraphEditOptions) => Promise<GraphEditProposal>
  // The "autopilot toggle": applies to the next tool call, including calls
  // of runs already in flight.
  setToolApprovalMode: (mode: ToolApprovalMode) => void
  getToolApprovalMode: () => ToolApprovalMode
  // Connects the MCP servers again with fresh headers (via getHeaders if configured) and drops
  // the old connections. Throws if any runs are in progress. When servers are configured and
  // none of them connects, it throws and the old connections and tools stay. When only some
  // fail, it succeeds: the agent goes on with the tools of those that connected, and the failed
  // ones have no tools until a later reconnect.
  reconnect: () => Promise<void>
  close: (options?: ICloseOptions) => Promise<void>
  activeRuns: () => number
  // With config.runLease: who this agent is to the lease (runLease.owner, or a random id made at
  // createAgent). Undefined without a lease.
  readonly leaseOwner?: string
}

const LEVEL_RANK: Record<LogLevel, number> = {
  none: 0,
  error: 1,
  warn: 2,
  info: 3,
  debug: 4,
}

export const createAgent = async (
  config: IAgentConfig,
  baseEventHandler?: EventHandler,
): Promise<IAgent> => {
  const debugMode = LEVEL_RANK[config.logLevel] >= LEVEL_RANK.debug

  const emit: EventHandler = (event: AgentEvent) => {
    if (baseEventHandler) {
      try {
        baseEventHandler(event)
      } catch (err) {
        if (debugMode) {
          // Surface handler errors only in debug mode; in normal mode they
          // are silently swallowed to keep the agent robust to bad consumers.
          // Write directly to console to avoid recursion via emit().
          console.error('[agent] event handler threw:', err)
        }
      }
    }
  }

  const log = (level: 'info' | 'warn' | 'error', message: string) => {
    if (LEVEL_RANK[config.logLevel] >= LEVEL_RANK[level]) {
      emit({ type: 'log', level, message })
    }
  }

  // ── skills, approval, built-in tools ────────────────────────────────────
  // Validated up front: a bad skill is a configuration error, not something
  // to discover mid-run.
  const skills = validateSkills(config.skills)
  // The scale-out hooks, checked before anything connects: a lease or a limiter that cannot work
  // is a configuration error.
  const lease = resolveRunLease(config.runLease)
  checkSharedLimits(config.sharedLimits)
  checkJournal(config.persistence)
  assertContextStore(config.memory)
  sessionIdOf(config.sessionId, 'config.sessionId')
  // The request shows the input AFTER inputSanitizer (idempotent by
  // contract); a throwing sanitizer redacts rather than leaks.
  const sanitizeForApproval = async (name: string, input: unknown): Promise<unknown> => {
    if (!config.inputSanitizer) {
      return input
    }
    try {
      return await config.inputSanitizer(name, input)
    } catch {
      return '[input redacted: sanitizer failed]'
    }
  }
  const approval = createApprovalController(config.toolApproval, {
    sanitize: sanitizeForApproval,
    fallbackEmit: emit,
  })
  const compaction = resolveCompaction(config.compaction)
  const wrapDeps: IToolWrapDeps = {
    approval,
    maxToolCalls: config.maxToolCalls,
    maxToolOutputChars: compaction.maxToolOutputChars,
    sanitize: sanitizeForApproval,
  }
  // The agent's notebook: lessons it writes join `skills` (mutated in place) and are tools of its own.
  const learning = config.learning
    ? await createLearning(config.learning === true ? {} : config.learning, skills, emit, (m) =>
        log('warn', m),
      )
    : undefined
  // `skills` on an MCP server (experimental): its skills join `skills` once it is connected (and
  // again after a refresh), so the skill tools exist from the start. The settings are checked
  // here, before anything connects: a wrong one is a configuration error.
  const mcpSkillServers = Object.entries(config.mcpServers)
    .filter(([name, s]) => mcpSkillsSettingOf(s.skills, `mcpServers.${name}`).on)
    .map(([name]) => name)
  const mcpSkillsOn = mcpSkillServers.length > 0
  const mcpSkillConsent = mcpSkillConsentOf(config.mcpSkills?.consent, 'mcpSkills.consent')
  // Asked through toolApproval.onRequest: without one, nobody can say yes - said once, here.
  if (!config.toolApproval?.onRequest) {
    for (const name of mcpSkillServers) {
      const own = mcpSkillsSettingOf(config.mcpServers[name].skills, `mcpServers.${name}`).consent
      const consent = resolveMcpSkillConsent(own, mcpSkillConsent)
      if (consent !== 'never') {
        log(
          'warn',
          `[mcp] ${name}: its skills are loaded only with a person's consent (consent '${consent}'), and there is no toolApproval.onRequest - every load of one will be refused; skills: { consent: 'never' } is for a server you vetted`,
        )
      }
    }
  }
  // The servers' skill sources, as the last connect / refresh left them.
  let mcpSkillSources: McpSkillSource[] = []
  // What this agent's snapshots of generated skills (`skills: { dynamic: true }`) hold in memory,
  // together: the skill objects a refresh drops give theirs back (releaseMcpSkills).
  const mcpSkillMemory = createMcpSkillSnapshotMemory()
  const builtinTools = wrapToolSet(
    createSkillTools(skills, {
      live: Boolean(learning) || mcpSkillsOn,
      ...(mcpSkillsOn
        ? {
            mcp: {
              servers: mcpSkillServers,
              sources: () => mcpSkillSources,
              // The run's consent record, from the run context: a person is asked through the
              // same gate as a tool call.
              scope: () =>
                mcpSkillConsentScope(
                  approval,
                  runContext.getStore()?.state?.mcpSkillConsent,
                  mcpSkillConsent,
                ),
              memory: mcpSkillMemory,
            },
          }
        : {}),
    }),
    wrapDeps,
    {
      builtIn: true,
    },
  )
  // What config.askUser switches on (ask_user): a built-in - no consent gate, no tool-call budget,
  // a cap of its own - whose answer the journal records and replays (a person is never asked twice
  // for one call) and which may park the run. Only when somebody can answer: the host's handler,
  // or (a subagent the host defined, run in-process) the run that called it.
  const askUserSettings = resolveAskUser(config.askUser)
  // A wrong config.pageContext is said at once, not at the first run with a context.
  resolvePageContextConfig(config.pageContext)
  const askUserRoute = askUserSettings ? askUserRouteOf(config) : undefined
  const askUserOwn = askUserSettings?.onQuestion
    ? {
        handler: askUserSettings.onQuestion as AskUserHandler,
        settings: { timeoutMs: askUserSettings.timeoutMs, maxPerRun: askUserSettings.maxPerRun },
      }
    : undefined
  const askUserChannel = askUserRoute ?? askUserOwn
  if (askUserChannel) {
    builtinTools[ASK_USER_TOOL] = wrapTool(
      ASK_USER_TOOL,
      createAskUserTool(askUserChannel.settings),
      wrapDeps,
      {
        builtIn: true,
        journaled: true,
        replayed: countReplayedQuestion,
        deferredAnswer: answerParkedAskUser,
      },
    )
  }
  // What config.egress switches on (web_fetch). A tool of the same name in config.tools wins.
  const egressTools = createEgressTools(config.egress)
  // What config.sandbox switches on (run_js). Off = nothing is created: no tool, no engine, no worker.
  const sandboxTools = createSandboxTools(config.sandbox)
  // What config.schedules switches on (schedule_set / _list / _cancel).
  const scheduleTools = createScheduleTools(config.schedules)
  // What config.search switches on (web_search): its own request is pinned to the search API.
  const searchTools = createSearchTools(config.search, config.egress)
  // What config.subagents.dynamic switches on (spawn_subagent). Off = nothing is created.
  const dynamicSubagents = resolveDynamicSubagents(config.subagents)
  // A bad mode or orchestrator setting is a configuration error, here and not mid-run.
  resolveAgentMode(config.mode)
  // A decision-model spec that cannot work is a configuration error, here and not mid-run.
  resolveDecisionModel(config.decisionModel)
  resolveOrchestrator(config.orchestrator)
  // The agent's context, for the helpers the model starts (ctx is assigned below).
  let ctxRef: (() => IAgentInternalContext) | undefined
  const subagentTools: ToolSet | undefined = dynamicSubagents
    ? {
        [SPAWN_SUBAGENT_TOOL]: createDynamicSubagentTool({
          settings: dynamicSubagents,
          ctx: () => (ctxRef as () => IAgentInternalContext)(),
          wrapBuiltin: (tools) => wrapToolSet(tools, wrapDeps, { builtIn: true }),
        }),
      }
    : undefined
  // What config.media switches on (generate_image / generate_speech / transcribe_audio): only
  // the tools whose model is configured; nothing at all without one.
  const media = await createMedia(config)
  const nativeTools: ToolSet | undefined =
    egressTools ||
    searchTools ||
    learning ||
    sandboxTools ||
    scheduleTools ||
    media ||
    subagentTools
      ? {
          ...egressTools,
          ...searchTools,
          ...sandboxTools,
          ...scheduleTools,
          ...media?.tools,
          ...learning?.tools,
          ...subagentTools,
          ...config.tools,
        }
      : config.tools
  // find_tools exists whenever the strategy can resolve to 'search'.
  const strategy = config.toolSelectionStrategy ?? 'auto'
  const searchPossible = strategy === 'search' || strategy === 'auto'
  let searchDisabled = false
  // Live catalogue reader for find_tools (ctx is assigned below).
  let catalogRef: () => IToolCatalogEntry[] = () => []
  const findTools = searchPossible
    ? wrapToolSet(
        createFindToolsTool(() => catalogRef()),
        wrapDeps,
        { builtIn: true },
      )
    : undefined

  // Built-in names are reserved: a host / MCP tool of the same name would
  // be shadowed silently. 'auto' degrades instead of failing (it only means
  // "search when the catalogue grows"), so existing configs keep working.
  const assertNoBuiltinCollision = (tools: ToolSet): void => {
    for (const name of Object.keys(builtinTools)) {
      if (tools[name]) {
        throw new Error(`Tool "${name}" collides with a built-in skill tool of the same name`)
      }
    }
    if (findTools && tools[FIND_TOOLS_TOOL]) {
      if (strategy === 'search') {
        throw new Error(
          `Tool "${FIND_TOOLS_TOOL}" collides with the built-in tool-search tool of the same name`,
        )
      }
      if (!searchDisabled) {
        searchDisabled = true
        log(
          'warn',
          `[tools] a tool named "${FIND_TOOLS_TOOL}" shadows the built-in tool search; 'auto' stays on 'all'`,
        )
      }
    }
  }

  // Forward declaration: connectMcpServers needs the onToolsChanged callback,
  // and the callback must enqueue refreshes that drain only when activeRuns
  // reaches zero. We set the impl after the run/close machinery is wired up.
  let onToolsChanged: ((server: string) => void) | undefined
  // Merge native tools (config.tools) into a freshly filtered MCP view.
  // Called both at startup and after a tools/list_changed refresh, so native
  // entries survive MCP catalog rebuilds.
  const mergeNativeTools = (
    f: {
      tools: ReturnType<typeof filterTools>['tools']
      catalog: ReturnType<typeof filterTools>['catalog']
    },
    onCollision: (name: string) => never,
  ): {
    tools: ReturnType<typeof filterTools>['tools']
    catalog: ReturnType<typeof filterTools>['catalog']
  } => {
    if (!nativeTools) {
      return f
    }
    const nativeCatalog: ReturnType<typeof filterTools>['catalog'] = []
    for (const [name, tool] of Object.entries(nativeTools)) {
      if (f.tools[name]) {
        onCollision(name)
      }
      // availableTools wins over native registration, mirroring the MCP
      // path: an explicit allowlist excludes everything not on it.
      if (config.availableTools?.length && !config.availableTools.includes(name)) {
        continue
      }
      if (
        !config.availableTools?.length &&
        config.excludedTools?.length &&
        config.excludedTools.includes(name)
      ) {
        continue
      }
      f.tools[name] = tool
      const rawDesc =
        typeof tool === 'object' && tool && 'description' in tool
          ? (tool as { description?: unknown }).description
          : ''
      nativeCatalog.push({
        name,
        description: typeof rawDesc === 'string' ? rawDesc : '',
        server: '<native>',
        readOnly: isReadOnlyTool(tool),
      })
    }
    return { tools: f.tools, catalog: [...f.catalog, ...nativeCatalog] }
  }

  // The prompt section for the instructions of the servers whose tools survived the filter
  // (read from the unwrapped tools: each MCP tool carries its server). '' when switched off.
  const mcpInstructionsFor = (mounted: ReturnType<typeof filterTools>['tools']): string =>
    config.mcpInstructions === false ? '' : renderMcpInstructions(collectMcpInstructions(mounted))

  // `mcpSampling` without a model of its own answers on the executor's model, built after the
  // first connect: a request waits for it (it can only come during a tool call, later).
  let resolveSamplingModel: (model: LanguageModel) => void = () => {}
  const samplingModel = {
    promise: new Promise<LanguageModel>((resolve) => {
      resolveSamplingModel = resolve
    }),
    resolve: (model: LanguageModel) => resolveSamplingModel(model),
  }
  const connect = async () => {
    const c = await connectMcpServers(
      config.mcpServers,
      log,
      config.clientName,
      config.outputSanitizer,
      (server) => onToolsChanged?.(server),
      config.inputSanitizer,
      {
        connectTimeoutMs: config.mcpConnectTimeoutMs,
        // Only with a callback: without one no capability is declared at all.
        ...(config.onElicitation ? { onElicitation: config.onElicitation } : {}),
        ...(config.elicitation ? { elicitation: config.elicitation } : {}),
        // Sampling on the agent's own model (built below, after the connect): asked for only
        // when a request is approved.
        ...(config.mcpSampling
          ? { sampling: { options: config.mcpSampling, model: () => samplingModel.promise } }
          : {}),
        emit,
      },
    )
    const f = filterTools(c.tools, c.catalog, config.availableTools, config.excludedTools, log)
    let merged: ReturnType<typeof mergeNativeTools>
    try {
      merged = mergeNativeTools(f, (name) => {
        throw new Error(
          `Native tool "${name}" collides with an MCP-registered tool of the same name`,
        )
      })
      assertNoBuiltinCollision(merged.tools)
    } catch (err) {
      // Tear the connection down so we don't leak open MCP transports when
      // the caller's misconfiguration crashes startup.
      void c.close().catch(() => {})
      throw err
    }
    return {
      connection: c,
      tools: wrapToolSet(merged.tools, wrapDeps),
      catalog: merged.catalog,
      mcpInstructions: mcpInstructionsFor(merged.tools),
      // Like the instructions, read from the unwrapped tools: a server's skills come with them.
      mcpSkills: collectMcpSkillSources(merged.tools),
    }
  }

  // The MCP servers' skills in `skills` (mutated in place, as the lessons are): replaced only
  // between runs - at start, after a refresh or a reconnect - never under one.
  const syncMcpSkills = (sources: McpSkillSource[]): void => {
    mcpSkillSources = sources
    for (let i = skills.length - 1; i >= 0; i--) {
      if (isMcpSkill(skills[i])) {
        releaseMcpSkills(skills.splice(i, 1))
      }
    }
    if (sources.length) {
      skills.push(
        ...createMcpSkills(
          sources,
          skills.map((s) => s.name),
          (m) => log('warn', m),
          mcpSkillMemory,
        ),
      )
    }
  }

  let connected: Awaited<ReturnType<typeof connect>>
  try {
    connected = await connect()
  } catch (err) {
    emit({
      type: 'error',
      error: err instanceof Error ? err : new Error(String(err)),
      phase: 'init',
    })
    throw err
  }

  // Hard fail when explicitly requested and every configured server failed
  // to connect. Without this, the agent would start with zero tools, the
  // planner would produce a no-tool plan, and the user only sees the
  // problem several seconds later when execution times out. We only
  // enforce this when servers were configured at all - an agent that runs
  // tool-less by design (mcpServers: {}) is a valid use case.
  const configuredServers = Object.keys(config.mcpServers).length
  if (config.failOnNoTools && configuredServers > 0) {
    const anyConnected = connected.connection.results.some((r) => r.connected)
    if (!anyConnected) {
      const reasons = connected.connection.results
        .filter((r) => !r.connected)
        .map((r) => `${r.name}: ${r.error ?? 'unknown'}`)
        .join('; ')
      await connected.connection.close().catch(() => {})
      const err = new Error(
        `All ${configuredServers} configured MCP server(s) failed to connect [${reasons}]`,
      )
      emit({ type: 'error', error: err, phase: 'init' })
      throw err
    }
  }

  // Executor always inherits the top-level config; planner / synthesizer can
  // override any field (provider, baseURL, apiKey, model) via the dedicated
  // override blocks. Legacy plannerModel / synthesizerModel still work as
  // model-only shortcuts when the override block is absent. A model object (top level, a
  // stage, a tier) is used as it is - nothing is imported or built for it.
  //
  // Provider SDKs are dynamically imported (peerDependencies, optional), so
  // model construction is async; build all three in parallel since they are
  // independent. On failure (e.g. missing peer dep) we MUST close the MCP
  // connection opened above - otherwise we leak open transports for what is
  // typically a misconfiguration retry-loop.
  let executorModel: LanguageModel
  let plannerModel: LanguageModel
  let synthesizerModel: LanguageModel
  let tiers: IExecutorTiers | undefined
  try {
    // The `standard` tier IS the executor: the top-level model unless executorTiers.standard
    // overrides it. Tiers are in play only when a light or a strong model is named too.
    const tierConfig = config.executorTiers ?? {}
    const executorStage = resolveStageModel(config, tierConfig.standard, undefined, 'executor')
    const plannerStage = resolveStageModel(config, config.planner, config.plannerModel, 'planner')
    const synthesizerStage = resolveStageModel(
      config,
      config.synthesizer,
      config.synthesizerModel,
      'synthesizer',
    )
    ;[executorModel, plannerModel, synthesizerModel] = await Promise.all([
      buildModelFromStage(config.clientName, executorStage),
      buildModelFromStage(config.clientName, plannerStage),
      buildModelFromStage(config.clientName, synthesizerStage),
    ])
    samplingModel.resolve(executorModel)
    if (tierConfig.light || tierConfig.strong) {
      const models: IExecutorTiers['models'] = { standard: executorModel }
      const ids: IExecutorTiers['ids'] = { standard: stageModelId(executorStage) }
      for (const tier of ['light', 'strong'] as const) {
        if (tierConfig[tier]) {
          const stage = resolveStageModel(
            config,
            tierConfig[tier],
            undefined,
            `executorTiers.${tier}`,
          )
          models[tier] = await buildModelFromStage(config.clientName, stage)
          ids[tier] = stageModelId(stage)
        }
      }
      tiers = {
        models,
        ids,
        configured: new Set(MODEL_TIERS.filter((t) => models[t] !== undefined)),
        escalation: resolveEscalation(config.escalation, true),
      }
    }
    // A stage on a model that reasons by default has no default output cap from its first call
    // (the planner's stage also covers triage, which may run on the light tier).
    noteStageModels(config, {
      planner: [plannerModel, tiers?.models.light],
      replanner: [plannerModel],
      executor: [executorModel, tiers?.models.light, tiers?.models.strong],
      synthesizer: [synthesizerModel],
    })
  } catch (err) {
    await connected.connection.close().catch(() => {})
    emit({
      type: 'error',
      error: err instanceof Error ? err : new Error(String(err)),
      phase: 'init',
    })
    throw err
  }

  const toEntries = (catalog: typeof connected.catalog): IToolCatalogEntry[] =>
    catalog.map((c) => ({
      name: c.name,
      description: c.description,
      server: c.server,
      readOnly: c.readOnly === true,
    }))

  // What this agent has spent (see IAgent.usage).
  const spent: IUsage = normalizeUsage(undefined)
  // config.memory, for what is asked outside a run.
  const sessionLog = (sessionId: string | undefined): SessionLog | undefined =>
    config.memory
      ? new SessionLog(
          config.memory,
          sessionIdOf(sessionId, 'sessionId') ?? config.sessionId ?? DEFAULT_SESSION_ID,
          (message) => log('warn', message),
        )
      : undefined
  // chooseMode and planGraph weigh a request with its conversation, as a run does.
  const withStoredHistory = async <T extends { history?: IConversationTurn[]; sessionId?: string }>(
    options: T,
  ): Promise<T> => {
    const stored =
      options.history === undefined ? await sessionLog(options.sessionId)?.read() : undefined
    return stored?.turns.length ? { ...options, history: stored.turns } : options
  }

  const ctx: IAgentInternalContext = {
    config,
    onUsage: (usage) => accumulateUsage(spent, usage),
    executorModel,
    ...(tiers ? { tiers } : {}),
    plannerModel,
    synthesizerModel,
    tools: connected.tools,
    toolCatalog: toEntries(connected.catalog),
    emit,
    ...(Object.keys(builtinTools).length ? { builtinTools } : {}),
    ...(skills.length || learning || mcpSkillsOn ? { skills } : {}),
    ...(learning
      ? {
          learning: {
            nudge: typeof config.learning === 'object' ? config.learning.nudge !== false : true,
            tools: Object.keys(learning.tools),
          },
        }
      : {}),
    approval,
    ...(mcpSkillConsent ? { mcpSkillConsent } : {}),
    ...(media ? { media } : {}),
    ...(lease ? { lease } : {}),
    ...(askUserChannel
      ? {
          askUser: {
            ...(askUserOwn ? { own: askUserOwn } : {}),
            ...(askUserRoute ? { route: askUserRoute } : {}),
          },
        }
      : {}),
  }
  // Only between runs (here, a refresh, a reconnect): a run keeps the text it started with.
  const syncMcpInstructions = (text: string): void => {
    if (text) {
      ctx.mcpInstructions = text
    } else {
      delete ctx.mcpInstructions
    }
  }
  syncMcpInstructions(connected.mcpInstructions)
  syncMcpSkills(connected.mcpSkills)
  // The prompts mention run_js only while it is really the sandbox's tool (not filtered out, not
  // replaced by a host tool of the same name).
  const syncSandbox = (): void => {
    if (sandboxTools && config.tools?.[RUN_JS_TOOL] === undefined && ctx.tools[RUN_JS_TOOL]) {
      ctx.sandbox = { files: false }
    } else {
      delete ctx.sandbox
    }
  }
  syncSandbox()
  ctxRef = () => ctx
  // The same for spawn_subagent: the prompts name it only while it is really the built-in one.
  const syncSubagents = (): void => {
    if (
      subagentTools &&
      config.tools?.[SPAWN_SUBAGENT_TOOL] === undefined &&
      ctx.tools[SPAWN_SUBAGENT_TOOL]
    ) {
      ctx.subagents = { dynamic: true }
    } else {
      delete ctx.subagents
    }
  }
  syncSubagents()
  // Read through ctx so find_tools always searches the live catalogue
  // (refresh / reconnect replace ctx.toolCatalog).
  catalogRef = () => ctx.toolCatalog
  const syncFindTools = (): void => {
    if (findTools && !searchDisabled) {
      ctx.findTools = findTools
    } else {
      delete ctx.findTools
    }
  }
  syncFindTools()

  let activeRuns = 0
  let closed = false
  let reconnecting = false
  let refreshing = false
  // Settled when the refresh in flight is over, applied or failed (see `refreshOver`).
  let refreshSettled: Promise<void> = Promise.resolve()
  // A refresh in flight is waited for, never reported to the caller: it starts by itself (a
  // server's notice, the end of a run), so a host cannot know one is going, and "retry shortly"
  // made two runs in a row fail at random. The wait ends with the refresh (each of its requests
  // has the MCP client's own timeout; close() ends it by closing the connection) or with the
  // caller's signal. Callers re-check the lifecycle flags afterwards, with no await in between.
  const refreshOver = async (signal?: AbortSignal): Promise<void> => {
    while (refreshing) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError')
      }
      await new Promise<void>((resolve) => {
        const done = (): void => {
          signal?.removeEventListener('abort', done)
          resolve()
        }
        signal?.addEventListener('abort', done, { once: true })
        void refreshSettled.then(done)
      })
    }
  }
  // Server names whose tools/list_changed has fired but whose refresh is
  // deferred because activeRuns > 0 or another lifecycle op is in flight.
  const pendingRefreshes = new Set<string>()

  const applyRefresh = async (server: string): Promise<void> => {
    await connected.connection.refreshServer(server)
    // Re-apply the availableTools/excludedTools filter to the freshly mutated
    // raw maps, then mutate ctx.tools in place so existing closures pick up
    // the new set. The synchronous delete+assign block runs without awaits,
    // so no run() can interleave once activeRuns has been gated to 0.
    const f = filterTools(
      connected.connection.tools,
      connected.connection.catalog,
      config.availableTools,
      config.excludedTools,
    )
    // Native tools must be merged back in: filterTools/refreshServer only
    // produce the MCP view, so without this they'd vanish from ctx.tools
    // until the next reconnect.
    const merged = mergeNativeTools(f, (name) => {
      throw new Error(`Native tool "${name}" collides with an MCP-registered tool of the same name`)
    })
    assertNoBuiltinCollision(merged.tools)
    const wrapped = wrapToolSet(merged.tools, wrapDeps)
    for (const k of Object.keys(ctx.tools)) {
      delete ctx.tools[k]
    }
    Object.assign(ctx.tools, wrapped)
    ctx.toolCatalog = toEntries(merged.catalog)
    syncMcpInstructions(mcpInstructionsFor(merged.tools))
    syncMcpSkills(collectMcpSkillSources(merged.tools))
    syncFindTools()
    log(
      'info',
      `[mcp] ${server}: tool list refreshed (${merged.catalog.length} tools total after filter)`,
    )
  }

  const drainPendingRefreshes = async (): Promise<void> => {
    if (refreshing || closed || reconnecting) {
      return
    }
    if (activeRuns > 0 || pendingRefreshes.size === 0) {
      return
    }
    refreshing = true
    let settle = (): void => {}
    refreshSettled = new Promise<void>((resolve) => {
      settle = resolve
    })
    try {
      while (pendingRefreshes.size > 0 && activeRuns === 0 && !closed && !reconnecting) {
        const next = pendingRefreshes.values().next().value as string
        pendingRefreshes.delete(next)
        try {
          await applyRefresh(next)
        } catch (err) {
          log('warn', `[mcp] ${next}: refresh failed - ${(err as Error).message}`)
        }
      }
    } finally {
      refreshing = false
      settle()
    }
  }

  // Wired up here so the closure captures the lifecycle flags and
  // pendingRefreshes set declared above.
  onToolsChanged = (server: string) => {
    pendingRefreshes.add(server)
    // Sync entry into drainPendingRefreshes runs to the first await before
    // returning, so the refreshing/activeRuns gating is observed atomically
    // from any run() call that lands after this notification.
    void drainPendingRefreshes()
  }

  return {
    run: async (options: IAgentRunOptions) => {
      // A run that arrives during a tool refresh waits for it and starts on the refreshed
      // tools; the checks below are made again after the wait.
      await refreshOver(options.signal)
      if (closed) {
        throw new Error('Agent is closed')
      }
      // Block new runs from racing into a mid-flight reconnect: the await on
      // connect() inside reconnect() opens a window during which ctx.tools is
      // about to be mutated. Accepting new runs in that window would let them
      // observe a half-deleted ToolSet.
      if (reconnecting) {
        throw new Error('Agent is reconnecting; retry shortly')
      }
      const cap = config.maxConcurrentRuns
      if (typeof cap === 'number' && cap > 0 && activeRuns >= cap) {
        // Synchronous reject: the caller should rate-limit on its side; we
        // intentionally avoid a queue so close()/reconnect() stay simple
        // (no pending-promises bookkeeping to drain).
        throw new Error(
          `maxConcurrentRuns reached (${activeRuns}/${cap}); rate-limit on the caller side or raise the cap`,
        )
      }
      activeRuns++
      try {
        // The run's thinking (options.thinking) in place of the config's: the run sees a view
        // of the config, the agent keeps its own.
        return await runAgentLoop(
          options.thinking === undefined
            ? ctx
            : { ...ctx, config: withRunThinking(ctx.config, options.thinking) },
          options,
        )
      } finally {
        activeRuns--
        // Drain deferred tool refreshes once we go quiescent. Fire-and-forget:
        // the next caller of run() waits for it (`refreshOver`) and sees the
        // refresh applied.
        void drainPendingRefreshes()
      }
    },
    listTools: () => ctx.toolCatalog.map((t) => ({ ...t })),
    listSkills: () =>
      skills.map((s) => ({
        name: s.name,
        description: s.description,
        ...(s.origin?.kind === 'learned' ? { learned: true as const } : {}),
        ...(s.mcp ? { server: s.mcp.server } : {}),
      })),
    get usage() {
      return { ...spent }
    },
    get compactionThresholdTokens() {
      return compactionThresholdTokens(config)
    },
    resetUsage: () => {
      Object.assign(spent, normalizeUsage(undefined))
    },
    listLearnedSkills: () => (learning ? learning.learned().map((s) => ({ ...s })) : []),
    forgetSkill: async (name: string) => (learning ? learning.forget(name) : false),
    chooseMode: async (options: IChooseModeOptions) =>
      chooseMode(ctx, await withStoredHistory(options)),
    planGraph: async (options: IPlanGraphOptions) =>
      planGraph(ctx, resolveOrchestrator(config.orchestrator), await withStoredHistory(options)),
    proposeGraphEdit: (options: IProposeGraphEditOptions) =>
      proposeGraphEdit(ctx, resolveOrchestrator(config.orchestrator), options),
    compact: async (options: ICompactOptions = {}): Promise<ICompactResult> => {
      // Without a history of the caller's: the stored session, rewritten in place.
      const session = options.history === undefined ? sessionLog(options.sessionId) : undefined
      const stored = await session?.read()
      const turns = stored?.turns ?? options.history ?? []
      const r = await compactHistory(
        turns,
        stageModel(ctx, 'compaction', ctx.config.compaction?.model ?? ctx.synthesizerModel),
        {
          thresholdTokens: historyThreshold(config, turns, 0),
          keepRecentTurns: compaction.keepRecentTurns,
          ...summaryCallOptions(config),
          maxInputTokens: Math.floor(compaction.contextWindowTokens * 0.6),
          force: options.force ?? (session ? true : undefined),
          signal: options.signal,
          timeoutMs: config.llmTimeoutMs,
          onUsage: (usage) => {
            accumulateUsage(spent, usage)
            emit({ type: 'usage', phase: 'compact', usage })
          },
        },
      )
      // A fallback would drop turns for good: without a summary nothing was compacted. And a
      // session that moved while it was summarised is left as it is.
      if (r.compacted && (r.fallback || (stored && !(await session?.rewrite(stored, r.history))))) {
        return {
          history: turns,
          beforeTokens: r.beforeTokens,
          afterTokens: r.beforeTokens,
          compacted: false,
        }
      }
      if (r.compacted) {
        emit({
          type: 'context.compacted',
          scope: 'history',
          beforeTokens: r.beforeTokens,
          afterTokens: r.afterTokens,
        })
      }
      return {
        history: r.history,
        ...(r.summary ? { summary: r.summary } : {}),
        beforeTokens: r.beforeTokens,
        afterTokens: r.afterTokens,
        compacted: r.compacted,
      }
    },
    setToolApprovalMode: (mode: ToolApprovalMode) => approval.setMode(mode),
    getToolApprovalMode: () => approval.getMode(),
    reconnect: async () => {
      // As in run(): a refresh that the last run left behind is waited for.
      await refreshOver()
      if (closed) {
        throw new Error('Agent is closed')
      }
      if (reconnecting) {
        throw new Error('Already reconnecting')
      }
      if (activeRuns > 0) {
        throw new Error(`Cannot reconnect with ${activeRuns} active run(s)`)
      }
      reconnecting = true
      // Drop any deferred per-server refreshes - the new connection comes
      // up with a fresh tool listing and its own subscriptions, so the
      // pending entries are stale and would only re-trigger work. They come
      // back if the old connection stays.
      const deferred = [...pendingRefreshes]
      pendingRefreshes.clear()
      let swapped = false
      try {
        const oldConnection = connected.connection
        const fresh = await connect()
        const refuse = async (message: string): Promise<never> => {
          await fresh.connection.close().catch(() => {})
          throw new Error(message)
        }
        // close() may have run during the connect: it closed the old connection only.
        if (closed) {
          await refuse('Agent is closed')
        }
        const { results } = fresh.connection
        if (results.length > 0 && !results.some((r) => r.connected)) {
          const reasons = results.map((r) => `${r.name}: ${r.error ?? 'unknown'}`).join('; ')
          await refuse(
            `Reconnect failed, the old connections are kept: none of the ${results.length} configured MCP server(s) connected [${reasons}]`,
          )
        }
        // Mutate ctx.tools in place so existing closures pick up new tools.
        // The reconnecting flag held above blocks new run() calls during the
        // await + mutation window, so no concurrent reader sees inconsistent
        // state.
        for (const k of Object.keys(ctx.tools)) {
          delete ctx.tools[k]
        }
        Object.assign(ctx.tools, fresh.tools)
        ctx.toolCatalog = toEntries(fresh.catalog)
        syncMcpInstructions(fresh.mcpInstructions)
        syncMcpSkills(fresh.mcpSkills)
        syncFindTools()
        syncSandbox()
        syncSubagents()
        connected = fresh
        swapped = true
        // Close old connections only after the new ones are wired up so a
        // failed reconnect doesn't leave the agent without tools.
        await oldConnection.close().catch(() => {})
      } finally {
        reconnecting = false
        if (!swapped) {
          for (const server of deferred) {
            pendingRefreshes.add(server)
          }
          void drainPendingRefreshes()
        }
      }
    },
    close: async (options?: ICloseOptions) => {
      closed = true
      const waitForRuns = options?.waitForRuns ?? false
      const timeoutMs = options?.timeoutMs ?? 30_000
      // Single budget shared by both phases: waiting for runs to drain (if
      // requested) and the MCP transport teardown. Whatever waitForRuns
      // consumes is subtracted from what's available to the close itself,
      // with a small floor so the transport always gets *some* chance.
      const deadline = Date.now() + timeoutMs
      if (waitForRuns && activeRuns > 0) {
        // Poll instead of using EventEmitter to avoid coupling close() to
        // event-handler ordering; activeRuns flips back to 0 after the run's
        // try/finally regardless.
        while (activeRuns > 0 && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 50))
        }
      }
      if (activeRuns > 0) {
        emit({
          type: 'log',
          level: 'warn',
          message: `[agent] close called with ${activeRuns} active run(s); they will fail mid-flight`,
        })
      }
      // Race the MCP teardown against the remaining budget. An unresponsive
      // HTTP/SSE peer can leave client.close() pending forever; the timeout
      // guarantees close() itself resolves so callers (CLIs, test fixtures)
      // never hang. Transports abandoned this way are GC'd when the agent is.
      //
      // Two tripwires we MUST get right:
      //   1. clearTimeout when MCP wins the race - otherwise the timer keeps
      //      the event loop alive for the FULL closeBudget after close()
      //      returned, and processes that called close() at the end of main
      //      visibly hang. Verified manually: with 5s budget the process
      //      exited 5s late before this clear.
      //   2. timeoutId.unref() - belt and suspenders so even an exception in
      //      the race body cannot pin the loop.
      //
      // No artificial floor: timeoutMs is a hard cap on the whole close()
      // call (per ICloseOptions docs). If waitForRuns already burned the
      // budget, we hand the teardown a 0ms slot - setTimeout(_, 0) still
      // schedules to the next tick, so transports that finish synchronously
      // can still win, but nothing here will exceed timeoutMs.
      const closeBudget = Math.max(deadline - Date.now(), 0)
      let timedOut = false
      let timeoutId: ReturnType<typeof setTimeout> | undefined
      await Promise.race([
        connected.connection.close().catch(() => {}),
        new Promise<void>((resolve) => {
          timeoutId = setTimeout(() => {
            timedOut = true
            resolve()
          }, closeBudget)
          timeoutId.unref?.()
        }),
      ])
      if (timeoutId) {
        clearTimeout(timeoutId)
      }
      if (timedOut) {
        emit({
          type: 'log',
          level: 'warn',
          message: `[agent] MCP teardown exceeded ${closeBudget}ms; abandoning transport(s)`,
        })
      }
    },
    activeRuns: () => activeRuns,
    ...(lease ? { leaseOwner: lease.owner } : {}),
  }
}
