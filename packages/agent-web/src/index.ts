// ── Agent ──────────────────────────────────────────────────────────────────
export { appGrantKey, createAgent } from './agent/runner.js'
export type {
  Agent,
  AppSamplingOptions,
  AppSamplingRequest,
  AppToolCallOptions,
  AppToolCallRequest,
  CompactOptions,
  CompactResult,
  RunOptions,
  RunResult,
} from './agent/runner.js'
// Steer a run while it goes: send a message, stop one subagent.
export { createRunControl } from './agent/control.js'
export type { RunControl, RunControlSendOptions, SubagentInfo } from './agent/control.js'
export {
  createTaskBoard,
  DEFAULT_KEEP_FINISHED_TASKS,
  DEFAULT_MAX_CONCURRENT_TASKS,
  DEFAULT_MAX_QUEUED_TASKS,
} from './agent/tasks.js'
export type {
  TaskAgent,
  TaskBoard,
  TaskBoardLimits,
  TaskBoardOptions,
  TaskInfo,
  TaskOutcome,
  TaskStartOptions,
} from './agent/tasks.js'
export {
  renderTaskSummary,
  TASK_MAX_ACTIONS,
  TASK_STEP_TITLE_CHARS,
} from './agent/task-progress.js'
export type {
  TaskAction,
  TaskPending,
  TaskProgress,
  TaskState,
  TaskToolName,
} from './agent/task-progress.js'
export { createTaskDispatcher } from './agent/task-dispatcher.js'
export type {
  TaskCallCounts,
  TaskCallDigest,
  TaskDispatcher,
  TaskDispatcherError,
  TaskDispatcherOpenReport,
  TaskDispatcherOpenTask,
  TaskDispatcherEvent,
  TaskDispatcherOptions,
  TaskDispatcherResult,
  TaskDispatcherSchedules,
  TaskDispatcherTool,
  TaskReport,
  TaskTrouble,
  TaskUndoAnswer,
} from './agent/task-dispatcher.js'
// Schedules: what the person asked for later, again, or when a task is over.
export {
  createMemoryScheduleStore,
  createSchedules,
  SCHEDULE_GRACE_MS,
  SCHEDULE_LEASE_MS,
  SCHEDULE_MAX_ACTIVE,
  SCHEDULE_TOKENS_PER_RUN,
  SCHEDULE_TOKENS_TOTAL,
} from './agent/schedules.js'
export type {
  ScheduleBoard,
  ScheduleCaller,
  ScheduleClock,
  ScheduleEndReason,
  ScheduleEvent,
  SchedulePrepared,
  ScheduleReport,
  Schedules,
  SchedulesOptions,
  ScheduleStore,
  ScheduleTask,
} from './agent/schedules.js'
export {
  readScheduleRecord,
  SCHEDULE_CANCEL_TOOL,
  SCHEDULE_DEFAULT_LIFE_MS,
  SCHEDULE_LIST_TOOL,
  SCHEDULE_MIN_STEP_MS,
  SCHEDULE_SET_TOOL,
} from './agent/schedules-shared.js'
export type {
  ScheduleAction,
  ScheduleError,
  ScheduleOutcome,
  ScheduleRecord,
  ScheduleToolResult,
  ScheduleView,
} from './agent/schedules-shared.js'
export type { ScheduleWhen } from './agent/schedule-time-shared.js'
// Undoing what a background task did.
export {
  renderTaskUndo,
  TASK_UNDO_WORDS,
  taskUndoQuestion,
  withUndo,
} from './agent/task-undo-shared.js'
export type {
  TaskDispatcherUndo,
  TaskUndoIrreversible,
  TaskUndoItem,
  TaskUndone,
  TaskUndoOptions,
  TaskUndoPlan,
  TaskUndoReport,
  TaskUndoRequest,
  ToolUndo,
  UndoableChange,
  UndoCheck,
  UndoMade,
  UndoOutcome,
  UndoRecord,
  UndoRoom,
  UndoSubject,
  UndoWorkspace,
} from './agent/task-undo-shared.js'
export { toolUndoOf } from './tools/wrap.js'
export {
  cleanPageContext,
  PAGE_CONTEXT_CLIPPED,
  PAGE_CONTEXT_DEFAULT_MAX_CHARS,
  PAGE_CONTEXT_HEADING,
  PAGE_CONTEXT_MAX_CHARS_LIMIT,
  PAGE_CONTEXT_MAX_ENTRIES,
  PAGE_CONTEXT_MAX_KEY_CHARS,
  PAGE_CONTEXT_MAX_VALUE_CHARS,
  PAGE_CONTEXT_PREAMBLE,
  pageContextKeys,
  pageContextNote,
  renderPageContext,
  withPageContextNote,
} from './page-context-shared.js'
export type {
  CleanPageContext,
  PageContext,
  PageContextConfig,
  PageContextValue,
} from './page-context-shared.js'
export type {
  EscalationConfig,
  EscalationReason,
  IPlan,
  IPlanStep,
  IStepEscalation,
  IStepResult,
  IToolCall,
  IUsage,
  ModelTier,
  StepComplexity,
  TierReason,
} from './agent/loop-types.js'
export {
  PlanSchema,
  PlanStepSchema,
  ReplanSchema,
  TieredPlanSchema,
  TieredPlanStepSchema,
} from './agent/schemas.js'
// Model tiers and escalation: the pure rules (which tier, when to escalate), for hosts and tests.
export {
  escalationReasonOf,
  isEscalatableError,
  isReplayedToolOutput,
  MODEL_TIERS,
  nextStrongerTier,
  pickTier,
  REPLAY_NOTE,
  resolveEscalation,
} from './tiers.js'
export type { PlanShape, ReplanShape } from './agent/schemas.js'
// Phase functions + helpers, for hosts building a custom loop.
export { createPlan } from './agent/planner.js'
export {
  CUT_STEP_NOTE,
  TIMED_OUT_STEP_NOTE,
  executeStep,
  replanWanted,
  shouldReplan,
  splitBlocker,
} from './agent/executor.js'
export { decideReplan } from './agent/replanner.js'
export { synthesizeAnswer } from './agent/synthesizer.js'
export type { AgentContext, EffectiveToolStrategy } from './agent/internal.js'

// ── Pipelines: a graph of agents with conditions and loops, in plain JSON ────
export {
  createPipeline,
  createPipelineControl,
  nodeResolver,
  pickPipelineRoute,
  PIPELINE_CHECK_RETRIES,
  PIPELINE_NOTE_MAX_CHARS,
  withPipelineNote,
} from './pipeline/index.js'
export type {
  NodeResolverOptions,
  Pipeline,
  PipelineBeforeNode,
  PipelineCheckAnswer,
  PipelineCheckNode,
  PipelineControl,
  PipelineOptions,
  PipelineRouteOptions,
  PipelineRouteResult,
  PipelineRunOptions,
  PipelineVisitStart,
} from './pipeline/index.js'
export {
  matchPipelineRoute,
  normalizePipeline,
  normalizePipelineProblems,
  PIPELINE_CHECK_LIMITS,
  PIPELINE_LIMITS,
  PIPELINE_ROUTER_SYSTEM,
  pipelineRouteReason,
  PipelineNodeError,
  PipelineValidationError,
  preparePipeline,
  renderPipelineCheckRequest,
  renderPipelineNodeInput,
  renderPipelineRoutePrompt,
  renderPipelineVisitLimits,
  runPipelineGraph,
  testPipelineCondition,
  validatePipeline,
  withPipelineCheckNote,
} from './pipeline/engine.js'
export type {
  PipelineAbortBehaviour,
  PipelineClosedRoute,
  PipelineCondition,
  PipelineDefinition,
  PipelineEdge,
  PipelineEvent,
  PipelineGraphRunOptions,
  PipelineIssue,
  PipelineLimitAction,
  PipelineNode,
  PipelineNodeContext,
  PipelineNodeEvent,
  PipelineNodeInput,
  PipelineNodeOutput,
  PipelineNodeRunner,
  PipelineNodeSource,
  PipelinePlan,
  PipelineResult,
  PipelineRoute,
  PipelineStart,
  PipelineStop,
  PipelineTraceEntry,
  PipelineUsage,
  PipelineValidation,
} from './pipeline/engine.js'

// ── Subagents (in-process or Web Worker) ─────────────────────────────────────
export { createSubagentTool } from './subagent/tool.js'
export type { SubagentProfile, SubagentToolOptions, SubagentWorkerConfig } from './subagent/tool.js'
export { serveSubagentWorker } from './subagent/worker.js'
export type { ServeSubagentOptions } from './subagent/worker.js'
export type {
  MessageEndpoint,
  WorkerLike,
  ParentToWorker,
  WorkerToParent,
  ProxiedToolSpec,
} from './subagent/protocol.js'
// Dynamic subagents: helpers the model starts itself (`subagents.dynamic`).
export {
  adoptSubagentEvent,
  resolveDynamicSubagents,
  SPAWN_INPUT_SCHEMA,
  SPAWN_SUBAGENT_TOOL,
  SUBAGENT_DEFAULTS,
  SUBAGENT_MAX_DEPTH_LIMIT,
  SubagentSpawnError,
} from './subagent/dynamic-shared.js'
export type {
  IDynamicSubagentsConfig,
  IResolvedDynamicSubagents,
  ISubagentsConfig,
  SubagentDefaultTools,
} from './subagent/dynamic-shared.js'

// ── Images, files ────────────────────────────────────────────────────────────
export {
  AttachmentsNotSupportedError,
  ImagesNotSupportedError,
  attachmentKind,
  isAttachmentRefusal,
  isImageRefusal,
  mediaTypeOf,
  toFilePart,
  toImagePart,
} from './images.js'
export type { AttachmentKind, RunFile, RunImage } from './images.js'
export {
  VirtualFileSystem,
  normalizePath,
  mimeFromPath,
  isTextMime,
  bytesToBase64,
} from './files/vfs.js'
export type {
  VirtualFile,
  VirtualFileInfo,
  VirtualFileSystemOptions,
  VfsListener,
} from './files/vfs.js'
export { IndexedDBVfsStore, MemoryVfsStore } from './files/store.js'
export type { IndexedDBVfsStoreOptions, VfsStore } from './files/store.js'
export { createFileTools, fileToolBindingOf } from './files/tools.js'
export type { FileToolBinding, FileToolsOptions } from './files/tools.js'
// Sandbox (`config.sandbox`, the run_js tool): types only - its code is loaded when it is
// switched on, and the worker side is the `./sandbox-worker` entry.
export type { SandboxConfig, SandboxWorkerLike } from './sandbox/index.js'
export type {
  ISandboxConfig,
  ISandboxError,
  ISandboxLimits,
  ISandboxResult,
} from './sandbox/engine.js'

// ── Thinking, limits, caching ────────────────────────────────────────────────
export { reasonsByDefault, resolveThinking, thinkingFor, mergeProviderOptions } from './thinking.js'
export type {
  ThinkingConfig,
  ThinkingLevel,
  ThinkingSetting,
  ThinkingStage,
  ResolvedThinking,
  ProviderOptionsMap,
} from './thinking.js'
export { checkLimits, ToolBudgetError } from './limits.js'
export type { TokenLimits, LimitBreach, LimitKind } from './limits.js'
export { resolveCaching, withRollingBreakpoint } from './caching.js'
export type { PromptCachingSetting, ResolvedCaching } from './caching.js'

// ── Skills ───────────────────────────────────────────────────────────────────
export {
  defineSkill,
  parseSkillMarkdown,
  loadSkillFromUrl,
  renderSkillIndex,
  renderActiveSkills,
  createSkillTools,
  learnedPreamble,
  skillPreamble,
  SKILL_TOOL_NAMES,
} from './skills.js'
export type { Skill, SkillOrigin, McpSkillOrigin, LoadSkillOptions } from './skills.js'
// MCP skills (`skills: true` on a server of `./mcp`, experimental): the extension's id, the
// caps and the pure rules (no SDK behind them).
export {
  MCP_SKILLS_EXTENSION,
  MCP_SKILL_BODY_MAX_CHARS,
  MCP_SKILL_DESCRIPTION_MAX_CHARS,
  MCP_SKILL_FILE_MAX_CHARS,
  MCP_SKILL_MAX_RESOURCES,
  MCP_SKILL_MAX_TOTAL_BYTES,
  MCP_SKILLS_MAX_PER_SERVER,
  MCP_SKILLS_MAX_TOTAL,
  MCP_SKILL_CONSENTS,
  MCP_SKILL_CONSENT_DEFAULT,
  MCP_SKILL_URI_MAX_CHARS,
  MCP_SKILL_DIRECTORY_ENTRIES_MAX,
  MCP_SKILL_SNAPSHOT_MAX_DIRECTORIES,
  MCP_SKILL_SNAPSHOT_MAX_DEPTH,
  MCP_SKILL_SNAPSHOTS_MAX_BYTES,
  mcpSkillEntryRefusal,
  mcpSkillPreamble,
  mcpSkillUriRefusal,
  type McpSkillConsent,
  type McpSkillConsentView,
  type McpSkillsOptions,
  type McpSkillsSetting,
  type SkillDirectoryListing,
} from './mcp/skills.js'

// ── Learning: the agent's notebook of lessons (skills it wrote itself) ───────
export {
  createLearning,
  MemorySkillStore,
  VfsSkillStore,
  findSecret,
  normalizeSkillName,
  SAVE_SKILL_TOOL,
  FORGET_SKILL_TOOL,
} from './learning.js'
export type { Learning, LearningConfig, SaveSkillInput, SkillStore } from './learning.js'

// ── Config ───────────────────────────────────────────────────────────────────
export {
  compactionThresholdTokens,
  outputCapNotice,
  resolveBudgets,
  resolveConfig,
  stageOutputCap,
  stageReasons,
} from './config.js'
export type {
  BrowserAgentConfig,
  OutputCap,
  ResolvedConfig,
  PhaseBudgets,
  ReplanTrigger,
  ToolMode,
  ToolSelectionStrategy,
} from './config.js'

// ── Providers / models ───────────────────────────────────────────────────────
export {
  buildMediaModelFromSpec,
  buildModelFromStage,
  resolveStage,
  resolveModel,
} from './providers/registry.js'
export type { MediaModelKind } from './providers/registry.js'
export {
  createWebLLMModel,
  preloadWebLLMModel,
  unloadWebLLMModel,
  isWebGPUAvailable,
} from './providers/webllm.js'
export type { WebLLMModelOptions } from './providers/webllm.js'
export {
  ContextWindowExceededError,
  contextOverflowOf,
  contextWindowOf,
  fitCompactionToWindow,
  toolDefinitionTokens,
  TOOL_SEARCH_WINDOW_SHARE,
  WEBLLM_DEFAULT_CONTEXT_WINDOW,
  webLLMContextWindow,
  withWebLLMContextWindow,
} from './context-window.js'
export type { WebLLMAppConfigLike } from './context-window.js'
export { runErrorOf } from './run-errors.js'
export type { RunErrorInfo } from './run-errors.js'
export {
  supportsNativeTools,
  supportsStructuredOutput,
  directBrowserOk,
  supportsImages,
  supportsPdf,
} from './providers/capabilities.js'
export { isDirectModel, isProviderSpec } from './providers/types.js'
export type {
  ProviderType,
  ProviderModelSpec,
  ModelInput,
  StageInput,
  StageOverride,
  ResolvedStage,
} from './providers/types.js'

// ── Secrets (encrypted token vault) ──────────────────────────────────────────
export { IndexedDBVault } from './secrets/vault.js'
export type { VaultOptions } from './secrets/vault.js'
export { VaultCredentialStore, MemoryCredentialStore } from './secrets/store.js'
export type { CredentialStore } from './secrets/store.js'
export { getOrCreateVaultKey, encryptJSON, decryptJSON } from './secrets/crypto.js'
export type { EncryptedBlob } from './secrets/crypto.js'

// ── Storage (shared IndexedDB owner) ─────────────────────────────────────────
export {
  openAgentWebDB,
  KEYS_STORE,
  SECRETS_STORE,
  SESSIONS_STORE,
  FILES_STORE,
  RUNS_STORE,
} from './storage/db.js'
export type { AgentWebDBOptions } from './storage/db.js'

// ── Low-level LLM helpers (simple generation, tool loop) ─────────────────────
export { generate, stream, generateStructured } from './llm/generate.js'
export type { GenerateOptions, StructuredResult } from './llm/generate.js'
export { runToolLoop } from './llm/tool-loop.js'
export type { ToolLoopOptions, ToolLoopResult, ToolLoopCallbacks } from './llm/tool-loop.js'
export { normalizeUsage } from './llm/util.js'

// ── Tools ────────────────────────────────────────────────────────────────────
export { defineTool } from './tools/define.js'
// Egress: what the model may fetch (the browser sibling of the server's createSafeFetch).
export {
  createGuardedFetch,
  createWebFetchTool,
  createEgressTools,
  EgressError,
  classifyAddress,
  checkEgressUrl,
  hostMatches,
  htmlToText,
  resolveEgressPolicy,
  WEB_FETCH_TOOL,
} from './tools/egress.js'
export type {
  EgressErrorCode,
  GuardedFetch,
  IEgressPolicy,
  IResolvedEgressPolicy,
  IWebFetchOptions,
} from './tools/egress.js'
export type { EgressSite, SiteRunSource } from './tools/site-consent.js'
// A site's own headers (`egress.siteHeaders`): access the library sends and the model never sees.
export type { EgressSiteWrite, IEgressSiteHeaders, SiteHeadersSource } from './tools/site-keys.js'
// Its rules, judged without throwing: for a settings form (also `./site-headers`, without the agent).
export {
  SITE_HEADERS_MAX,
  SITE_HEADER_MAX_CHARS,
  siteEntryProblem,
  siteHeaderNameProblem,
  siteHeaderValueProblem,
  type SiteEntryProblem,
} from './tools/site-keys.js'
// Search: the web_search tool (the host's function, or Google Search via Gemini grounding through the guarded fetch).
export {
  askDecisionModel,
  DEFAULT_DECISION_CONFIDENCE_THRESHOLD,
  DEFAULT_DECISION_TIMEOUT_MS,
} from './decision.js'
export { decisionModelFromAiSdk } from './decision-run.js'
export type {
  DecisionFallbackReason,
  DecisionPoint,
  IAiSdkDecisionOptions,
  IDecisionAnswer,
  IDecisionCallOptions,
  IDecisionConfig,
  IDecisionEvent,
  IDecisionModel,
  IDecisionOption,
  IDecisionOutcome,
  IDecisionQuestion,
} from './decision.js'
// Triage (`planning: 'auto'`): the question a decision model is asked, for a host that tunes one.
export { TRIAGE_GRAPH_OPTIONS, TRIAGE_OPTIONS, triageQuestion } from './agent/triage.js'
export {
  GraphEdgeSchema,
  GraphEditSchema,
  GraphNodeSchema,
  GraphPlanSchema,
} from './agent/orchestrator.js'
export {
  ORCHESTRATOR_CEILINGS,
  ORCHESTRATOR_DEFAULTS,
  applyGraphEdit,
  checkOrchestratorGraph,
  graphAsPlan,
  graphDiff,
  graphEditWidens,
  renderGraphDiff,
  graphToPipeline,
  normalizeGraph,
  renderOrchestratorCatalog,
  resolveAgentMode,
  resolveOrchestrator,
} from './agent/orchestrator-shared.js'
export type {
  AgentMode,
  GraphEditOpName,
  GraphEditTrigger,
  GraphEdgeWhen,
  GraphNodeKind,
  IAppliedGraphEdit,
  IGraphDiff,
  IGraphEdge,
  IGraphEdit,
  IGraphEditOp,
  IGraphIssue,
  IGraphNode,
  IGraphPlan,
  IGraphVersion,
  IOrchestratorConfig,
  IOrchestratorResources,
  IResolvedOrchestrator,
} from './agent/orchestrator-shared.js'
export type { IClosedQuestion, IDecideOptions } from './agent/decide.js'
export type { IChooseModeOptions, IModeChoice, Triage } from './agent/triage.js'
export {
  decisionEgressPolicy,
  resolveDecisionModel,
  DECISION_PROVIDERS,
} from './decision-provider.js'
export type { IDecisionModelSpec } from './decision-provider.js'
export {
  logprobsDecisionModel,
  logprobsDecisionPrompt,
  LOGPROBS_DECISION_LETTERS,
} from './decision-logprobs.js'
export type { ILogprobsDecisionOptions } from './decision-logprobs.js'
export { createWebSearchTool, createSearchTools, searchEgressPolicy } from './tools/web-search.js'
export type { ISearchConfig, IWebSearchOptions } from './tools/web-search.js'
export {
  buildSearchRequest,
  parseSearchResponse,
  sanitizeSearchResults,
  searchEngineAnswer,
  searchStatusMessage,
  searchToolResult,
  searchUsageOf,
  SEARCH_API_BASE_URL,
  SEARCH_DEFAULT_MAX_RESULTS,
  SEARCH_GOOGLE_DEFAULT_MODEL,
  SEARCH_GOOGLE_NOTE,
  SEARCH_MAX_QUERY_CHARS,
  SEARCH_MAX_RESULTS,
  SEARCH_MAX_NOTE_CHARS,
  SEARCH_MAX_SNIPPET_CHARS,
  SEARCH_MAX_SUMMARY_CHARS,
  SEARCH_MAX_TITLE_CHARS,
  SEARCH_MAX_TOTAL_CHARS,
  SEARCH_MAX_URL_CHARS,
  SEARCH_PROVIDERS,
  WEB_SEARCH_TOOL,
} from './tools/web-search-shared.js'
export type {
  ISanitizedSearch,
  ISearchAnswer,
  ISearchEngineAnswer,
  ISearchOptions,
  ISearchRequest,
  ISearchResult,
  ISearchToolResult,
  ISearchUsage,
  SearchEngine,
  SearchFreshness,
  SearchProvider,
} from './tools/web-search-shared.js'
// Media: generate_image / generate_speech / transcribe_audio, and audio attachments as text.
export { createMedia } from './tools/media.js'
export type {
  IMedia,
  IMediaConfig,
  IMediaFile,
  IMediaModelSpec,
  IMediaOptions,
  IMediaRun,
  ITranscription,
  MediaImageModel,
  MediaSpeechModel,
  MediaTranscriptionModel,
} from './tools/media.js'
export {
  acceptMedia,
  acceptReference,
  acceptReferenceSource,
  GENERATE_IMAGE_TOOL,
  GENERATE_SPEECH_TOOL,
  MEDIA_AUDIO_TYPES,
  MEDIA_DEFAULT_MAX_CALLS,
  MEDIA_FIT_TIMEOUT_MS,
  MEDIA_FOLDER,
  MEDIA_IMAGE_TYPES,
  MEDIA_MAX_ATTACHED_AUDIO,
  MEDIA_MAX_AUDIO_INPUT_BYTES,
  MEDIA_MAX_IMAGE_BYTES,
  MEDIA_MAX_PROMPT_CHARS,
  MEDIA_MAX_REFERENCE_BYTES,
  MEDIA_MAX_REFERENCE_IMAGES,
  MEDIA_MAX_REFERENCE_SIDE,
  MEDIA_MAX_REFERENCE_SOURCE_BYTES,
  MEDIA_MAX_REFERENCE_SOURCE_PIXELS,
  MEDIA_MAX_REFERENCE_TOTAL_BYTES,
  MEDIA_MAX_SPEECH_BYTES,
  MEDIA_MAX_SPEECH_CHARS,
  MEDIA_MAX_TRANSCRIPT_CHARS,
  MEDIA_REFERENCE_TYPES,
  MEDIA_TIMEOUT_MS,
  MediaBudgetError,
  MediaError,
  imageDimensions,
  mediaUsageOf,
  sniffMediaType,
  TRANSCRIBE_AUDIO_TOOL,
  wrapTranscript,
} from './tools/media-shared.js'
export type {
  IFitReferenceOptions,
  IFittedReference,
  IImageSize,
  IMediaUsage,
  IReferenceBounds,
  IReferencePicture,
  IReferenceUse,
  MediaFitReference,
  MediaKind,
} from './tools/media-shared.js'
export {
  fitReferenceImage,
  fitReferenceInWorker,
  serveFitReferenceWorker,
} from './tools/media-fit.js'
export type {
  FitReferenceWorker,
  FitReferenceWorkerScope,
  ServeFitReferenceOptions,
} from './tools/media-fit.js'
export { renderCatalog, dispatch } from './tools/prompted.js'
export { selectToolMode } from './tools/mode.js'
export { promptHintOf } from './tools/types.js'
export type { AgentTool, AgentToolSet } from './tools/types.js'
export {
  ToolDeniedError,
  markReadOnly,
  isReadOnlyTool,
  markCodeExecution,
  isCodeExecutionTool,
  matchRule,
  decideToolPermission,
  TOOL_APPROVAL_MODES,
  TOOL_APPROVAL_TIMEOUT_MS,
  APPROVAL_SUMMARY_CHARS,
  approvalSummaryOf,
  withApprovalSummary,
} from './tools/approval.js'
export type {
  ApprovalSummarizer,
  ToolChangeValue,
  ToolChangeView,
  ToolApprovalApp,
  ToolApprovalConfig,
  ToolApprovalContext,
  ToolApprovalDecision,
  ToolApprovalMode,
  ToolApprovalRequest,
  ToolPermission,
} from './tools/approval.js'
export {
  ASK_USER_DESCRIPTION_MAX_CHARS,
  ASK_USER_LABEL_MAX_CHARS,
  ASK_USER_MAX_OPTIONS,
  ASK_USER_MAX_PER_RUN,
  ASK_USER_MIN_OPTIONS,
  ASK_USER_OTHER_MAX_CHARS,
  ASK_USER_QUESTION_MAX_CHARS,
  ASK_USER_TIMEOUT_MAX_MS,
  ASK_USER_TIMEOUT_MS,
  ASK_USER_TOOL,
  AskUserInputError,
  checkAskUserAnswer,
  checkAskUserInput,
  cleanAskUserText,
} from './tools/ask-user-shared.js'
export type {
  AskUserAction,
  AskUserAnswer,
  AskUserCheckedAnswer,
  AskUserContext,
  AskUserOption,
  AskUserQuestion,
  AskUserReason,
} from './tools/ask-user-shared.js'
export type { AskUserConfig, AskUserHandler, AskUserRequest } from './tools/ask-user.js'
export {
  searchTools,
  renderSearchCatalog,
  toolCatalogOf,
  createFindToolsTool,
  tokenize,
  FIND_TOOLS_NAME,
} from './tools/search.js'
export type { ToolCatalogEntry, SearchToolsOptions } from './tools/search.js'
export { toolRunContextOf, schemaHintOf, limitModelOutput } from './tools/wrap.js'
export { createToolResultClearer } from './llm/context-editing.js'
export {
  createSignedThinkingGuard,
  isManualThinking,
  isSignedReasoningPart,
} from './llm/preserved-thinking.js'
export type { DroppedThinking } from './llm/preserved-thinking.js'
export type { ToolResultClearing, ClearedInfo } from './llm/context-editing.js'
export type { ToolRunContext } from './tools/wrap.js'
// Whose call a model, a search engine or its fetch is making (a host's middleware reads it).
export { modelRunContextOf } from './model-run.js'
export type { ModelRunContext } from './model-run.js'

// ── Memory ───────────────────────────────────────────────────────────────────
export { MemoryStore } from './memory/store.js'
export type { ContextStore, StoredMessage } from './memory/store.js'
export { IndexedDBStore } from './memory/sessions.js'
// The runner's record of what a turn did, as memory keeps it on the assistant's message.
export {
  ACTION_RECORD_MAX_CHARS,
  ACTION_RECORD_NOTE,
  actionRecordOf,
  neutralizeActionRecords,
  withActionRecord,
} from './memory/action-record.js'
export type { IndexedDBStoreOptions } from './memory/sessions.js'
// Run persistence: checkpoint a run, resume it after a reload or a crash.
export { resolveResume } from './agent/persistence.js'
export type {
  GraphRevisionRecord,
  GraphVisitRecord,
  OrchestratorSnapshot,
  RunPersistence,
  RunSnapshot,
  RunStatus,
} from './agent/persistence.js'
export { IndexedDBRunStore, MemoryRunStore } from './memory/runs.js'
export type { IndexedDBRunStoreOptions, RunStoreOptions } from './memory/runs.js'
export {
  compressHistory,
  compactHistory,
  compactSteps,
  estimateTokens,
  estimateMessagesTokens,
  resolveCompaction,
  DEFAULT_COMPACTION_THRESHOLD_RATIO,
} from './memory/compress.js'
export type { CompressOptions, CompactionConfig, ResolvedCompaction } from './memory/compress.js'

// ── Several tabs: change notices, one runner per session, a run watched from another tab ──
export { onStorageChange, postStorageChange, STORAGE_CHANGE_KINDS } from './sync/notices.js'
export type { StorageChange, StorageChangeKind, StorageChangeOp } from './sync/notices.js'
export {
  RELAY_MAX_REPLAYS_PER_SECOND,
  RELAY_MAX_SEND_CHARS,
  RELAY_MAX_SENDS,
  RELAY_MAX_STRING,
  SESSION_LOCK_MODES,
  SessionBusyError,
  watchSession,
} from './sync/session.js'
export type {
  SessionHolder,
  SessionLockMode,
  SessionRunState,
  SessionWatch,
  WatchSessionOptions,
} from './sync/session.js'

// ── Prompts ──────────────────────────────────────────────────────────────────
export {
  defaultPrompts,
  NO_ATTACHMENT_NOTE,
  TASK_DISPATCHER_NOTE,
  TASK_DISPATCHER_PROMPT,
  withSystem,
} from './prompts.js'
export type {
  Prompts,
  PromptParts,
  ToolCallMode,
  PlannerPromptContext,
  ExecutorPromptContext,
  ReplannerPromptContext,
  SynthesizerPromptContext,
} from './prompts.js'

// ── Parsing (robust salvage — for custom loops / the prompted path) ──────────
export {
  parsePlannerResponse,
  parseExecutorResponse,
  parseReplannerResponse,
  parsePlainText,
  looksLikeJson,
  normalizeSteps,
} from './parse.js'
export type {
  RawAction,
  ReplanDecision,
  PlannerResult,
  ExecutorResult,
  ReplannerResult,
} from './parse.js'

// ── Events ───────────────────────────────────────────────────────────────────
export type {
  AgentEvent,
  AgentEventHandler,
  ReplanMode,
  ReplanCause,
  Phase,
  UsagePhase,
} from './events.js'
// The types of the two `mcp.elicitation-*` events (the connector itself is the `./mcp` entry).
export type {
  McpElicitationFieldSchema,
  McpElicitationReason,
  McpElicitationSchema,
} from './mcp/elicitation.js'
// MCP Apps: the `mcp.app` event's types and the pure guards a UI re-applies (no SDK behind them;
// the connector is the `./mcp` entry).
export {
  MCP_APP_MAX_HTML_CHARS,
  MCP_APP_MAX_RESULT_CHARS,
  MCP_APP_MIME_TYPE,
  MCP_APPS_EXTENSION,
  mcpAppOrigin,
} from './mcp/apps.js'
export type {
  McpAppCsp,
  McpAppPermissions,
  McpAppResource,
  McpAppToolResult,
  McpAppVisibility,
} from './mcp/apps.js'
// MCP Apps asking the agent's model (`Agent.sampleForApp`): the rules, pure.
export {
  APP_SAMPLING_MAX_IMAGE_BYTES,
  APP_SAMPLING_MAX_IMAGES,
  APP_SAMPLING_MAX_INPUT_CHARS,
  APP_SAMPLING_MAX_MESSAGES,
  APP_SAMPLING_MAX_SYSTEM_CHARS,
  APP_SAMPLING_MAX_TOKENS,
  APP_SAMPLING_PER_APP,
  APP_SAMPLING_REASONING_TOKENS,
  APP_SAMPLING_PER_MINUTE,
  APP_SAMPLING_RPC_CODES,
  AppSamplingError,
  appSamplingRequestOf,
  appSamplingText,
  createAppSamplingLimiter,
  resolveAppSampling,
} from './app-sampling.js'
export type {
  AppSamplingErrorCode,
  AppSamplingImage,
  AppSamplingMessage,
  AppSamplingResult,
  AppSamplingSettings,
  AppSamplingView,
} from './app-sampling.js'

// ── Logging ──────────────────────────────────────────────────────────────────
export { createLogger } from './logger.js'
export type { AgentLogger, AgentLoggerSink, LogLevel } from './logger.js'
