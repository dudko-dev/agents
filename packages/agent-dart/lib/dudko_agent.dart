/// A plan -> execute -> replan -> synthesize LLM agent in pure Dart: the port of the
/// `@dudko.dev/agent-web` core (the same config fields, event names and semantics).
library;

export 'src/abort.dart';
export 'src/agent/control.dart' show RunControl, createRunControl, SubagentInfo;
export 'src/agent/executor.dart' show shouldReplan, splitBlocker, cutStepNote, timedOutStepNote;
export 'src/agent/persistence.dart';
export 'src/agent/internal.dart' show ContextWindowExceededError, contextOverflowOf;
export 'src/agent/orchestrator.dart'
    show
        graphPlanSchema,
        graphEditSchema,
        orchestratorResources,
        createGraphPlan,
        GraphPlanOutcome,
        visitAsStep,
        singleTerminal,
        isTierWorker;
export 'src/agent/decide.dart' show ClosedQuestion;
export 'src/agent/orchestrator_shared.dart';
export 'src/agent/runner.dart';
export 'src/app_sampling.dart';
export 'src/agent/triage.dart'
    show
        ModeChoice,
        triageRun,
        triageQuestion,
        triageContext,
        triageOptions,
        triageGraphOptions,
        orchestratorTriageOption,
        triageWordOf,
        TriageOutcome;
export 'src/config.dart'
    hide withRunThinking, automaticThreshold, summaryCallOptions, summaryTokens;
export 'src/context_window.dart';
export 'src/decision.dart';
export 'src/decision_logprobs.dart';
export 'src/decision_provider.dart';
export 'src/events.dart';
export 'src/files/tools.dart';
export 'src/files/vfs.dart' hide fileStoreOf;
export 'src/images.dart';
export 'src/json.dart' show asObject, toJsonValue, jsonStringify, asJson, jsonCopy;
export 'src/learning.dart';
export 'src/agent/task_progress.dart' hide TaskTracker, taskToolLabels;
export 'src/agent/task_dispatcher.dart';
export 'src/agent/task_undo_shared.dart'
    show
        TaskDispatcherUndo,
        TaskUndoIrreversible,
        TaskUndoItem,
        TaskUndoOptions,
        TaskUndoPlan,
        TaskUndoReport,
        TaskUndoRequest,
        TaskUndone,
        ToolUndo,
        UndoCheck,
        UndoMade,
        UndoOutcome,
        UndoRecord,
        UndoRoom,
        UndoStillBusyError,
        UndoSubject,
        UndoWorkspace,
        UndoableChange,
        renderTaskUndo,
        taskUndoQuestion,
        taskUndoWords,
        withUndo;
export 'src/agent/tasks.dart';
export 'src/limits.dart' hide SharedRunBudget;
export 'src/llm/context_editing.dart';
export 'src/llm/generate.dart';
export 'src/llm/model.dart';
export 'src/llm/preserved_thinking.dart';
export 'src/llm/tool_loop.dart';
export 'src/logger.dart';
export 'src/loop_types.dart';
export 'src/mcp/apps.dart';
export 'src/mcp/connect.dart';
export 'src/mcp/elicitation.dart';
export 'src/mcp/jws.dart' show generateEs256PrivateJwk, jwsSign, publicJwkOf;
export 'src/mcp/listen.dart';
export 'src/mcp/oauth.dart';
export 'src/mcp/shared.dart';
export 'src/mcp/skills.dart';
export 'src/mcp/skills_client.dart';
export 'src/mcp/sse_reconnect.dart';
export 'src/mcp/transport.dart'
    show
        McpTransport,
        McpRpcError,
        McpHttpError,
        McpUnauthorizedError,
        McpInsufficientScopeError,
        McpMessageTooLargeError,
        McpInputRequiredError,
        McpAuthChallenge,
        McpTransportAuth,
        McpHandshake,
        McpListenSubscription,
        McpNotificationHandler,
        McpServerRequestHandler,
        mcpDefaultRequestTimeoutMs,
        mcpMaxMessageBytes,
        mcpListenAckTimeoutMs;
export 'src/caching.dart';
export 'src/memory/compress.dart';
export 'src/memory/action_record.dart';
export 'src/memory/runs.dart';
export 'src/memory/store.dart';
export 'src/models/choice.dart';
export 'src/models/classify.dart';
export 'src/models/families.dart';
export 'src/models/fitness.dart';
export 'src/models/order.dart' show localeCompare;
export 'src/models/quick.dart';
export 'src/models/rank.dart';
export 'src/models/roles.dart';
export 'src/models/tiers.dart';
export 'src/parse.dart';
export 'src/pipeline/engine.dart';
export 'src/pipeline/pipeline.dart';
export 'src/prompts.dart';
export 'src/providers/anthropic.dart';
export 'src/providers/anthropic_structured.dart';
export 'src/providers/capabilities.dart';
export 'src/providers/gateway.dart';
export 'src/providers/gateway_media.dart';
export 'src/providers/google.dart';
export 'src/providers/google_thinking.dart';
export 'src/providers/listing.dart';
export 'src/providers/model_info.dart';
export 'src/providers/on_device.dart';
export 'src/providers/openai_compatible.dart';
export 'src/providers/openai_reasoning.dart';
export 'src/providers/reasoning.dart';
export 'src/providers/registry.dart';
export 'src/providers/server.dart' hide parseAddress;
export 'src/run_errors.dart';
export 'src/sandbox/engine.dart';
export 'src/sandbox/files.dart';
export 'src/sandbox/sandbox.dart';
export 'src/sandbox/workers.dart';
export 'src/skills.dart';
export 'src/sync/memory_sync.dart';
export 'src/sync/notices.dart';
export 'src/sync/session.dart'
    hide WatcherMessage, watcherMessageOf, HolderMessage, holderMessageOf;
export 'src/sync/tab.dart' hide untilAborted, isRecord;
export 'src/subagent/dynamic.dart' show HelperAgent, saveSkillTool, forgetSkillTool;
export 'src/subagent/dynamic_shared.dart'
    show
        SubagentsConfig,
        DynamicSubagentsConfig,
        ResolvedDynamicSubagents,
        resolveDynamicSubagents,
        SubagentSpawnError,
        spawnSubagentTool,
        subagentDefaults,
        subagentMaxDepthLimit,
        cleanSpawnInput,
        narrowSubagentTools,
        shareSubagentBudget,
        assertSpawnAllowed,
        adoptSubagentEvent,
        renderSubagentTask,
        SpawnInput,
        SpawnToolEntry,
        SpawnParentBudget,
        SpawnReservation,
        SpawnBudget,
        createSpawnGate;
export 'src/subagent/protocol.dart';
export 'src/subagent/worker.dart';
export 'src/subagent/workers.dart';
export 'src/subagent/tool.dart'
    show createSubagentTool, SubagentToolOptions, SubagentProfile, subagentWorkerOf;
export 'src/thinking.dart';
export 'src/tiers.dart' hide beginWrite, failedStepNote;
export 'src/tools/approval.dart'
    hide CallConsent, CallConsentSource, withCallConsent, callConsentSourceOf, isReadOnlyCall;
export 'src/tools/consent_mark.dart' show ToolChangeValue, ToolChangeView, ToolChangeLine;
export 'src/tools/ask_user.dart';
export 'src/tools/egress.dart' hide siteToAsk, egressFollowsRedirects, isDeclinedSite;
export 'src/tools/site_consent.dart' show EgressSite;
export 'src/tools/site_keys.dart'
    show
        siteEntryProblem,
        SiteEntryProblem,
        siteHeaderNameProblem,
        SiteHeaderNameProblem,
        siteHeaderValueProblem,
        SiteHeaderValueProblem,
        siteHeaderMaxChars,
        siteHeadersMax;
export 'src/tools/mode.dart';
export 'src/tools/schema.dart';
export 'src/tools/search.dart';
export 'src/tools/tool.dart' hide strippedInput;
export 'src/tools/web_search.dart';
export 'src/tools/media.dart';
export 'src/tools/media_shared.dart';
export 'src/tools/media_fit.dart';
export 'src/providers/media_models.dart';
export 'src/page_context.dart';
export 'src/tools/wrap.dart'
    show ToolRunContext, toolRunContextOf, toolUndoOf, limitModelOutput, CallCounter;
export 'src/wait_clock.dart';
