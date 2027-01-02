//! `dudko-agent`: a tool-using planning agent (plan -> execute -> replan -> synthesize), the Rust
//! port of the `@dudko.dev` agent core. See the README for what is in it and what is not yet.
//!
//! ```no_run
//! use dudko_agent::{AgentConfig, ProviderModelSpec, RunOptions, create_agent};
//!
//! # async fn demo() -> dudko_agent::Result<()> {
//! let spec = ProviderModelSpec::new("openai-compatible", "llama3.2")
//!     .base_url("http://localhost:11434/v1");
//! let agent = create_agent(AgentConfig::new(spec)).await?;
//! let result = agent.run("What is the capital of France?", RunOptions::default()).await?;
//! println!("{}", result.final_text);
//! # Ok(())
//! # }
//! ```

pub mod agent;
pub mod attachments;
pub mod config;
pub mod context_window;
pub mod decision;
pub mod decision_logprobs;
pub mod decision_provider;
pub mod error;
pub mod events;
pub mod files;
#[cfg(feature = "gateway")]
pub mod gateway;
pub mod learning;
pub mod limits;
pub mod llm;
pub mod loop_types;
pub mod mcp;
pub mod media;
pub mod memory;
pub mod orchestrator;
pub mod page_context;
pub mod parse;
pub mod pipeline;
pub mod prompts;
pub mod providers;
pub mod run_lease;
#[cfg(feature = "sandbox")]
pub mod sandbox;
pub mod shared_limits;
pub mod skills;
pub mod storage;
pub mod subagent;
mod texts;
pub mod thinking;
pub mod tiers;
pub mod tools;
pub mod undo;
pub mod util;

pub use agent::{
    Agent, CloseOptions, ConversationTurn, JournalAnswerEntry, JournalApproval, JournalEntry,
    JournalError, JournalModelEntry, JournalPart, JournalPendingEntry, JournalResponse,
    JournalTold, JournalToolEntry, MemoryRunJournal, MemoryRunStore, ParkedItem, ParkedRun,
    QueuedMessage, RunControl, RunJournal, RunOptions, RunPersistence, RunResult, RunSnapshot,
    RunStatus, SubagentInfo, UserUpdate, create_agent, create_run_control, defer_result,
    park_answer_problem,
};
pub use attachments::{AgentInputs, AttachmentKind, RunFile, RunFileData};
pub use config::{
    AgentConfig, ExecutorTiersConfig, INPUT_SANITIZER_PLACEHOLDER, InputSanitizer, LoggerSink,
    OUTPUT_SANITIZER_PLACEHOLDER, OutputSanitizer, Planning, PromptCacheOptions, ReplanAfter,
    Synthesize, ToolSelectionStrategy, compaction_threshold_tokens,
};
pub use decision::{
    ApiDecisionOptions, DecisionAnswer, DecisionApiAnswer, DecisionApiCall, DecisionApiModel,
    DecisionApiQuestion, DecisionApiResult, DecisionConfig, DecisionModel, DecisionOption,
    DecisionQuestion, DecisionUsage, FunctionDecisionModel, decision_model_from_api,
};
pub use decision_provider::{DecisionModelSpec, parse_decision_model_spec, resolve_decision_model};
pub use error::{Error, Result};
pub use events::{AgentEvent, EventEnvelope, NodeTag};
pub use learning::{LearningConfig, MemorySkillStore, SkillStore};
pub use limits::{LimitBreach, PerCallLimits, TokenLimits, WhenThinking};
pub use llm::model::LanguageModel;
pub use loop_types::{Plan, PlanStep, StepResult, ToolCall, Usage};
pub use memory::action_record::{
    ActionRecorder, action_record_of, carried_action_records, clean_action_text,
    neutralize_action_records, with_action_record,
};
pub use memory::compress::CompactionConfig;
pub use memory::store::{ContextStore, MemoryStore, StoredMessage};
pub use orchestrator::{
    AgentMode, GraphEditTrigger, NodePlanning, OrchestratorConfig, OrchestratorDefaultTools,
};
pub use page_context::{CleanPageContext, PageContext, PageContextConfig};
pub use pipeline::{
    HumanStepView, Pipeline, PipelineBeforeNode, PipelineControl, PipelineDocument, PipelineError,
    PipelineNodeInput, PipelineNodeOutput, PipelineOptions, PipelineResult, PipelineRunOptions,
    PipelineVisitStart, create_pipeline, create_pipeline_control, document_to_definition,
    node_resolver, prepare_pipeline, run_pipeline_graph, validate_pipeline,
    validate_pipeline_document,
};
pub use providers::anthropic::AnthropicModel;
pub use providers::bedrock::{AwsCredentials, BedrockAuth, BedrockModel};
pub use providers::google::GoogleModel;
pub use providers::openai_compatible::OpenAICompatibleModel;
pub use providers::registry::{
    CredentialStore, MapCredentialStore, ModelRef, ProviderBuild, ProviderFactory,
    ProviderModelSpec, StageModel, StageOverride, provider_types, register_provider,
    unregister_provider,
};
pub use run_lease::{RunLease, RunLeaseLostReason, RunLeaseOptions};
pub use shared_limits::{ModelCall, SharedLimits};
pub use skills::Skill;
pub use subagent::DynamicSubagentsConfig;
pub use subagent::{
    REMOTE_SUBAGENT_LIMITS, RemoteSubagentContext, RemoteSubagentDispatch, RemoteSubagentResult,
    RemoteSubagentTask, SubagentIsolation, SubagentProfile, SubagentToolOptions,
    assert_worker_safe_config, create_subagent_tool,
};
pub use thinking::{Stage, ThinkingConfig};
pub use tiers::{EscalationConfig, ModelTier, StepEscalation};
pub use tools::approval::{
    ToolApprovalConfig, ToolApprovalDecision, ToolApprovalMode, ToolApprovalRequest, ToolPermission,
};
pub use tools::ask_user::{AskUserAnswer, AskUserConfig, AskUserRequest};
pub use tools::mode::ToolMode;
pub use tools::safe_fetch::{
    EgressError, EgressErrorCode, EgressPolicy, EgressProtocol, FetchError, FetchInit,
    RedirectMode, ResolvedAddress, SafeFetch, SafeResponse, create_safe_fetch,
};
pub use tools::site_consent::EgressSite;
pub use tools::site_keys::{EgressSiteHeaders, EgressSiteWrite, SiteHeadersFn, SiteHeadersSource};
pub use tools::tool::{AgentTool, ModelOutputArgs, ToolCallContext, ToolSet, define_tool};
pub use tools::web_fetch::{
    WEB_FETCH_TOOL, WebFetchFn, WebFetchOptions, create_egress_tools, create_web_fetch_tool,
    html_to_text,
};
pub use tools::web_search::{
    SearchConfig, SearchEngine, SearchFreshness, SearchOptions, SearchResult, WEB_SEARCH_TOOL,
    WebSearchOptions, create_search_tools, create_web_search_tool,
};
pub use undo::{
    TaskUndoIrreversible, TaskUndoItem, TaskUndoJournal, TaskUndoKind, TaskUndoOptions,
    TaskUndoPlan, TaskUndoReport, TaskUndone, ToolUndo, UndoCheck, UndoDenies, UndoDesk, UndoFn,
    UndoJoin, UndoMade, UndoOutcome, UndoRecord, UndoRoom, UndoWorkspace, UndoableChange,
    create_undo_desk, render_task_undo, render_task_undone, tool_undo_of, with_undo,
};

/// The README's example, compiled with the doc tests.
#[cfg(doctest)]
#[doc = include_str!("../README.md")]
struct ReadmeDoctests;
