//! The agent's config (`config.ts`): the same fields as the TypeScript cores, in snake_case, with
//! the same defaults - and the per-call output caps derived from the context window.

use crate::context_window::fit_compaction_to_window;
use crate::error::{Error, Result};
use crate::limits::{TokenLimits, WhenThinking};
use crate::loop_types::StepResult;
use crate::memory::compaction_shared::{thinking_tokens, threshold_with_reserve};
use crate::memory::compress::{
    CompactionConfig, CompressOptions, ResolvedCompaction, resolve_compaction,
};
use crate::memory::store::ContextStore;
use crate::prompts::Prompts;
use crate::providers::http_util::HttpSettings;
use crate::providers::registry::{CredentialStore, ModelRef, StageModel};
use crate::thinking::{Stage, ThinkingConfig, resolve_thinking, thinking_for};
use crate::tools::approval::ToolApprovalConfig;
use crate::tools::ask_user::AskUserConfig;
use crate::tools::mode::ToolMode;
use crate::tools::tool::ToolSet;
use crate::util::js_round;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

/// Whether a run plans first.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Planning {
    /// Plan, then execute the steps.
    #[default]
    On,
    /// No planner: the request is one step.
    Off,
    /// One cheap call decides (`triage.decided`).
    Auto,
}

/// Whether a synthesizer writes the final answer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Synthesize {
    #[default]
    On,
    /// The steps' own words are the answer.
    Off,
    /// Skipped for a run without planning whose one step answered in words.
    Auto,
}

/// Which tools a step is offered.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum ToolSelectionStrategy {
    /// `Search` for a large catalogue, `All` otherwise.
    #[default]
    Auto,
    All,
    /// Only the tools the planner suggested for the step (and the built-ins).
    PlanNarrowed,
    /// `find_tools` first: tools become callable as they are found.
    Search,
}

impl ToolSelectionStrategy {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::All => "all",
            Self::PlanNarrowed => "plan-narrowed",
            Self::Search => "search",
        }
    }
}

/// When the replanner is asked after a step.
#[derive(Clone, Default)]
pub enum ReplanAfter {
    /// After a step that was blocked or had a failed tool call it did not recover from.
    #[default]
    Failure,
    Always,
    Predicate(Arc<dyn Fn(&StepResult) -> bool + Send + Sync>),
}

/// Executor models by tier (`executorTiers`). Off unless `light` or `strong` is set; `standard`
/// is the agent's own model unless given here. With tiers on, the planner marks every step with
/// a `complexity` and the executor runs it on that tier's model (low -> light, medium ->
/// standard, high -> strong); a tier that is not configured falls back to the nearest one.
#[derive(Clone, Default)]
pub struct ExecutorTiersConfig {
    pub light: Option<StageModel>,
    pub standard: Option<StageModel>,
    pub strong: Option<StageModel>,
}

/// Prompt caching beyond on / off (`promptCaching: { ttl, key }`).
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct PromptCacheOptions {
    /// Anthropic's cache lifetime: `5m` (the default there) or `1h`.
    pub ttl: Option<String>,
    /// OpenAI's prompt cache key, in place of `<client name>:<stage>`.
    pub key: Option<String>,
}

/// Where the agent's log lines go: `(level, message)`, `level` one of `error` | `warn` | `info`
/// | `debug`.
pub type LoggerSink = Arc<dyn Fn(&str, &str) + Send + Sync>;

const LOG_LEVELS: [&str; 5] = ["silent", "error", "warn", "info", "debug"];

/// Whether a line of `level` passes `log_level` (unknown or absent = `warn`).
pub fn log_passes(log_level: Option<&str>, level: &str) -> bool {
    let rank = |l: &str| LOG_LEVELS.iter().position(|x| *x == l);
    let max = log_level.and_then(rank).unwrap_or(2);
    rank(level).is_some_and(|r| r > 0 && r <= max)
}

/// The host's redaction of what a tool hands the model (`outputSanitizer`): the tool's name
/// and its output in, the output the model may see out. It must be idempotent. An `Err`
/// replaces the output with [`OUTPUT_SANITIZER_PLACEHOLDER`].
pub type OutputSanitizer = Arc<
    dyn Fn(
            &str,
            serde_json::Value,
        ) -> futures::future::BoxFuture<'static, Result<serde_json::Value>>
        + Send
        + Sync,
>;

/// The host's redaction of a tool's input (`inputSanitizer`): the tool's name and its input
/// in, the input that may be shown and sent out. Applied to an MCP tool's arguments before they
/// are sent, and to the input every event, trace entry, approval request and parked item shows.
/// It must be IDEMPOTENT (it is applied more than once to one call). An `Err` replaces what was
/// shown with [`INPUT_SANITIZER_PLACEHOLDER`] (and an MCP call's arguments with
/// `{"_redacted": "inputSanitizer failed"}`). A native tool runs on the raw input.
pub type InputSanitizer = OutputSanitizer;

/// What a sanitizer that failed leaves in place of a shown input (the Node core's words).
pub const INPUT_SANITIZER_PLACEHOLDER: &str = "[input redacted: sanitizer failed]";

/// What a sanitizer that failed leaves in place of the output (the Node core's words).
pub const OUTPUT_SANITIZER_PLACEHOLDER: &str = "[output redacted: sanitizer failed]";

/// The directory of the run the host started, as a run inside it is given it.
#[derive(Debug, Clone)]
pub(crate) struct RunDir {
    pub(crate) path: std::path::PathBuf,
    /// Set once the run that owns it has removed it.
    pub(crate) removed: Arc<std::sync::atomic::AtomicBool>,
}

/// Everything an agent is made of. Only `model` is required.
#[derive(Clone)]
pub struct AgentConfig {
    /// The model of every stage that names none of its own.
    pub model: ModelRef,
    pub planner: Option<StageModel>,
    pub synthesizer: Option<StageModel>,
    /// Where `credential_ref`s are looked up.
    pub credentials: Option<Arc<dyn CredentialStore>>,
    pub tools: ToolSet,
    /// Only these tools of `tools` (by name).
    pub available_tools: Option<Vec<String>>,
    /// Never these tools.
    pub excluded_tools: Option<Vec<String>>,
    /// Put before every stage's system prompt.
    pub system_prompt: Option<String>,
    /// Describes the host's current state for the prompts (`STATE:`), asked before each stage.
    pub describe_state: Option<Arc<dyn Fn() -> Option<String> + Send + Sync>>,
    pub client_name: Option<String>,
    pub session_id: Option<String>,
    pub tool_mode: ToolMode,
    pub tool_selection_strategy: ToolSelectionStrategy,
    /// A catalogue above this many tools is searched (default 40).
    pub tool_search_threshold: Option<usize>,
    /// Steps of one run at most (default 8).
    pub max_iterations: Option<u32>,
    /// Model rounds of one step at most (default 4).
    pub max_steps_per_task: Option<u32>,
    /// Plan revisions of one run at most (default 2).
    pub max_revisions: Option<u32>,
    /// Tool calls of one run at most (default 0 = unlimited).
    pub max_tool_calls: Option<u32>,
    /// Steps of a plan at most (default 8).
    pub max_plan_steps: Option<usize>,
    /// The time limit of one model call, and of one step, in ms (default 120000).
    pub chat_timeout_ms: Option<u64>,
    pub limits: Option<TokenLimits>,
    pub temperature: Option<f64>,
    pub planning: Planning,
    /// `false`: never ask the replanner.
    pub replan: bool,
    pub replan_after: ReplanAfter,
    pub synthesize: Synthesize,
    pub compaction: Option<CompactionConfig>,
    /// Without `compaction`: the conversation is summarised above this many characters after a
    /// run (default 12000; 0 = never).
    pub compress_after_chars: Option<usize>,
    pub thinking: Option<ThinkingConfig>,
    /// A stage's own thinking; `None` as a value switches it off for that stage.
    pub stage_thinking: HashMap<Stage, Option<ThinkingConfig>>,
    pub memory: Option<Arc<dyn ContextStore>>,
    pub tool_approval: Option<ToolApprovalConfig>,
    pub ask_user: Option<AskUserConfig>,
    /// Helpers the model starts itself (`spawn_subagent`).
    pub subagents: Option<crate::subagent::DynamicSubagentsConfig>,
    /// Instructions the model reads when a task needs them (`load_skill`).
    pub skills: Vec<crate::skills::Skill>,
    /// The agent's notebook of lessons (`save_skill` / `forget_skill`).
    pub learning: Option<crate::learning::LearningConfig>,
    /// Outbound requests the MODEL may make: the `web_fetch` tool (`egress`). Off (`None`) unless
    /// set; `Some(EgressPolicy::default())` is the Node core's `egress: true` - any public host
    /// over https on 443, GET / HEAD. Every request goes through the safe fetch: its own DNS
    /// lookup inside the connect, private / metadata ranges refused, allow / deny, redirects
    /// judged again, size and time bounded. A tool of the same name in `tools` wins. A helper
    /// the model starts, or a graph node, never mounts a `web_fetch` of its own: it reaches the
    /// network only through its caller's tools, picked by name.
    pub egress: Option<crate::tools::safe_fetch::EgressPolicy>,
    /// Let the model SEARCH the web (the `web_search` tool: a short list of title / url /
    /// snippet). Off (`None`) unless set. The library ships no key: pass a function (`engine` -
    /// any search API) or name the built-in provider (`google`: Google Search through Gemini
    /// grounding, its key named by `credential_ref` in `credentials`, read at each call). Its
    /// request goes through the safe fetch, pinned to the search API; results the model could
    /// not fetch under `egress` are left out. A tool of the same name in `tools` wins; a helper
    /// or a graph node never mounts one of its own.
    pub search: Option<crate::tools::web_search::SearchConfig>,
    /// Let the model RUN JavaScript it wrote (the `run_js` tool, `config.sandbox`; cargo feature
    /// `sandbox`). Off (`None`) unless set; `Some(SandboxConfig::default())` is the cores'
    /// `sandbox: true`. Each call runs in a fresh QuickJS runtime on a thread of its own, under
    /// the time, memory, stack and output limits: no files, no network, no process, no
    /// environment. A tool of the same name in `tools` wins; a helper or a graph node never
    /// mounts one of its own (it may be given the caller's).
    #[cfg(feature = "sandbox")]
    pub sandbox: Option<crate::sandbox::SandboxConfig>,
    /// How much of a page context (`RunOptions::context`, `RunControl::send_with_context`) the
    /// agent takes, and which keys. A context is untrusted DATA in the user prompt of the
    /// stages, fenced and quoted; it never decides a policy. Default: every key, 2000
    /// characters. Checked by `create_agent`.
    pub page_context: Option<crate::page_context::PageContextConfig>,
    pub prompts: Prompts,
    /// Mark the system prompt as a cache breakpoint, roll one over a step's tool loop and send
    /// OpenAI a prompt cache key per stage (default true).
    pub prompt_caching: Option<bool>,
    /// The cache's lifetime and key, when prompt caching is on.
    pub prompt_cache: Option<PromptCacheOptions>,
    /// A small, fast model that answers closed questions (`decisionModel`): asked before the
    /// replanner's continue / finish, the triage of `planning: auto` and a pipeline node's route;
    /// below its threshold, on an error or a timeout the ordinary model call runs. Never a
    /// security control.
    pub decision_model: Option<Arc<dyn crate::decision::DecisionModel>>,
    /// `decisionModel` given as a provider spec: built by `create_agent` (a spec that cannot work
    /// is a configuration error there) into `decision_model`. Not both.
    pub decision_model_spec: Option<crate::decision_provider::DecisionModelSpec>,
    /// Its threshold, time limit and the questions it is asked (`decision`).
    pub decision: Option<crate::decision::DecisionConfig>,
    /// What the executor model takes besides text: a `Some(false)` refuses that kind of
    /// attachment before a token is spent.
    pub inputs: Option<crate::attachments::AgentInputs>,
    /// The older switch for pictures (`inputs.images` wins).
    pub vision: Option<bool>,
    /// Executor models by tier.
    pub executor_tiers: Option<ExecutorTiersConfig>,
    /// Retries of a failed step on a stronger tier. On when `executor_tiers` is on.
    pub escalation: Option<crate::tiers::EscalationConfig>,
    /// `silent` | `error` | `warn` (the default) | `info` | `debug`: what reaches `logger`.
    pub log_level: Option<String>,
    /// The agent's log lines (`None`: dropped; warnings still reach `on_warning`).
    pub logger: Option<LoggerSink>,
    /// Instructions of connected MCP servers, added to the planner's and the executor's system
    /// prompt. `None`: rendered from the mounted MCP tools (each carries its server's);
    /// `Some("")`: off; any other text is used as it is.
    pub mcp_instructions: Option<String>,
    /// MCP servers' skills (`skills` on a server's config): when a person is asked before one
    /// enters the model's context, for the servers that do not say (`None`: once per skill).
    pub mcp_skills: Option<crate::mcp::skills::McpSkillsOptions>,
    /// MCP servers the AGENT connects (`mcpServers`): remote ones over HTTP, local ones started
    /// as child processes (stdio). Connected by `create_agent`, their tools mounted as
    /// `server__tool` beside `tools`, closed by `Agent::close` (and when the agent is dropped).
    /// A server that fails does not fail the others: `Agent::mcp_results` says which connected.
    /// A host that wants the connection for itself calls `connect_mcp_http` /
    /// `connect_mcp_servers` and passes `tools`, as before.
    pub mcp_servers: indexmap::IndexMap<String, crate::mcp::McpServerConfig>,
    /// The connect + listing deadline of each of `mcp_servers` without one of its own
    /// (`mcpConnectTimeoutMs`; default 30 000).
    pub mcp_connect_timeout_ms: Option<u64>,
    /// Fail `create_agent` when `mcp_servers` names servers and none of them connected
    /// (`failOnNoTools`).
    pub fail_on_no_tools: bool,
    /// Who answers a question one of `mcp_servers` asks in the middle of a tool call
    /// (`onElicitation`). Without it no capability is declared and a server cannot ask.
    pub on_elicitation: Option<crate::mcp::McpElicitationHandler>,
    /// The caps and the time limit of those questions (`elicitation`).
    pub elicitation: Option<crate::mcp::McpElicitationOptions>,
    /// MCP sampling for `mcp_servers` (`mcpSampling`): a server may ask the agent's model for a
    /// completion, each time with the HOST's consent (`on_request`). Its `model` left `None` is
    /// the agent's own (`model`). Without it no capability is declared and a server cannot ask.
    pub mcp_sampling: Option<crate::mcp::McpSamplingOptions>,
    /// The host's redaction of tool output (`outputSanitizer`, see [`OutputSanitizer`]): an MCP
    /// tool's result (its content and its structured content, each in a call of its own, before
    /// the content is flattened) and a parked call's answer (after it is cleaned, before it is
    /// recorded and shown). Native tools bypass it, as in the Node core. A failure replaces the
    /// output with [`OUTPUT_SANITIZER_PLACEHOLDER`]; an MCP failure stays a failure.
    pub output_sanitizer: Option<OutputSanitizer>,
    /// The host's redaction of tool input (`inputSanitizer`, see [`InputSanitizer`]).
    pub input_sanitizer: Option<InputSanitizer>,
    /// How the built-in providers send requests (the HTTP client, the retries).
    pub http: HttpSettings,
    /// Warnings of the agent (`None`: dropped).
    pub on_warning: Option<Arc<dyn Fn(&str) + Send + Sync>>,
    /// Three optional modalities as tools (`generate_image`, `generate_speech`,
    /// `transcribe_audio`) and the transcription of audio a run is given (`media`). Each exists
    /// only when its model is set; with none, nothing is created and no prompt changes.
    pub media: Option<crate::media::MediaConfig>,
    /// The root of the runs' own directories: each run gets `<sandbox_root>/<run_id>/`, made the
    /// first time a tool writes there (`sandboxRoot`). Default `<temp dir>/agent-sandbox`.
    pub sandbox_root: Option<std::path::PathBuf>,
    /// Keep a run's directory after it ends (`keepSandbox`). Default false: removed.
    pub keep_sandbox: bool,
    /// How a run is carried out: a plan of steps (the default), a graph of agents, or decided
    /// per request (`Auto`).
    pub mode: crate::orchestrator::AgentMode,
    /// The Orchestrator mode's settings.
    pub orchestrator: Option<crate::orchestrator::OrchestratorConfig>,
    /// Checkpoints of a run (`on_run_start`, `on_step_complete`, `on_run_complete`) and what
    /// `RunOptions::resume_from_run_id` reads. A helper's run and a graph node's write none.
    pub persistence: Option<Arc<dyn crate::agent::RunPersistence>>,
    /// Scale-out hook: one worker at a time owns a run. The host's lease is acquired before a
    /// run - fresh or resumed - does anything, renewed every `ttl_ms / 3` while it goes and
    /// released at the end. A refused acquire ends the run before it starts
    /// (`Error::RunLease`, `lost: false`, nothing persisted); a renew that answers `false`,
    /// fails or does not answer before the lease runs out stops the run at once and every
    /// persistence write after it (`Error::RunLease`, `lost: true`, a `lease.lost` event).
    /// Helpers, graph nodes and in-process subagents run under their caller's lease: one in
    /// their config is dropped. Off unless set.
    pub run_lease: Option<Arc<dyn crate::run_lease::RunLease>>,
    /// Scale-out hook: limits shared by many workers (a provider's rate limit, a tenant's
    /// budget). `before_model_call` is asked before EVERY language-model call - the stages,
    /// compaction summaries, a graph's route call, helpers, graph nodes, in-process subagents,
    /// escalated tiers - and may wait or refuse (`Error::ModelCallRefused`, never retried);
    /// `after_model_call` is told the call's usage. Decision models and the search grounding
    /// call do not go through it. Off unless set: without it the models are not even wrapped.
    pub shared_limits: Option<Arc<dyn crate::shared_limits::SharedLimits>>,
    /// The run this agent runs inside (a helper, a graph node, an in-process subagent): its
    /// root run's id and its hooks. Out of band, like the seed.
    pub(crate) outer_run: Option<crate::shared_limits::OuterRun>,
    /// For a run inside another (a helper, a graph node, a subagent): the directory of the run
    /// the host started. Its files are written there and that run alone removes it, so that what
    /// one made is still there for its caller. Out of band, like the seed.
    pub(crate) run_dir: Option<RunDir>,
    pub(crate) seed: Option<crate::subagent::SpawnSeed>,
    /// The question channel of the run that called this agent as a host-defined subagent
    /// (`routeAskUser`): used instead of a channel of its own when `ask_user` is set. Out of
    /// band, like the seed: a host cannot write a channel into a config.
    pub(crate) ask_route: Option<crate::tools::ask_user::AskUserChannel>,
}

impl AgentConfig {
    pub fn new(model: impl Into<ModelRef>) -> Self {
        AgentConfig {
            model: model.into(),
            planner: None,
            synthesizer: None,
            credentials: None,
            tools: ToolSet::new(),
            available_tools: None,
            excluded_tools: None,
            system_prompt: None,
            describe_state: None,
            client_name: None,
            session_id: None,
            tool_mode: ToolMode::Auto,
            tool_selection_strategy: ToolSelectionStrategy::Auto,
            tool_search_threshold: None,
            max_iterations: None,
            max_steps_per_task: None,
            max_revisions: None,
            max_tool_calls: None,
            max_plan_steps: None,
            chat_timeout_ms: None,
            limits: None,
            temperature: None,
            planning: Planning::On,
            replan: true,
            replan_after: ReplanAfter::Failure,
            synthesize: Synthesize::On,
            compaction: None,
            compress_after_chars: None,
            thinking: None,
            stage_thinking: HashMap::new(),
            memory: None,
            tool_approval: None,
            ask_user: None,
            subagents: None,
            skills: vec![],
            learning: None,
            egress: None,
            search: None,
            #[cfg(feature = "sandbox")]
            sandbox: None,
            page_context: None,
            prompts: Prompts::default(),
            prompt_caching: None,
            prompt_cache: None,
            decision_model: None,
            decision_model_spec: None,
            decision: None,
            inputs: None,
            vision: None,
            executor_tiers: None,
            escalation: None,
            log_level: None,
            logger: None,
            mcp_instructions: None,
            mcp_skills: None,
            mcp_servers: indexmap::IndexMap::new(),
            mcp_connect_timeout_ms: None,
            fail_on_no_tools: false,
            on_elicitation: None,
            elicitation: None,
            mcp_sampling: None,
            output_sanitizer: None,
            input_sanitizer: None,
            http: HttpSettings::default(),
            on_warning: None,
            media: None,
            sandbox_root: None,
            keep_sandbox: false,
            mode: Default::default(),
            orchestrator: None,
            persistence: None,
            run_lease: None,
            shared_limits: None,
            outer_run: None,
            run_dir: None,
            seed: None,
            ask_route: None,
        }
    }
}

/// The config with its defaults filled in.
#[derive(Clone)]
pub struct ResolvedConfig {
    pub client_name: String,
    pub session_id: String,
    pub tool_search_threshold: usize,
    pub max_iterations: u32,
    pub max_steps_per_task: u32,
    pub max_revisions: u32,
    pub max_tool_calls: u32,
    pub max_plan_steps: usize,
    pub chat_timeout_ms: u64,
    pub limits: TokenLimits,
    pub compress_after_chars: usize,
    pub compaction: ResolvedCompaction,
    /// What a summary may take (see `summary_tokens`).
    pub compaction_budget: u32,
}

pub fn resolve_config(c: &AgentConfig) -> Result<ResolvedConfig> {
    let compaction = resolve_compaction(c.compaction.as_ref());
    if c.max_iterations == Some(0) {
        return Err(Error::Config("maxIterations must be at least 1".into()));
    }
    Ok(ResolvedConfig {
        client_name: c.client_name.clone().unwrap_or_else(|| "agent-rust".into()),
        session_id: c.session_id.clone().unwrap_or_else(|| "default".into()),
        tool_search_threshold: c.tool_search_threshold.unwrap_or(40),
        max_iterations: c.max_iterations.unwrap_or(8),
        max_steps_per_task: c.max_steps_per_task.unwrap_or(4),
        max_revisions: c.max_revisions.unwrap_or(2),
        max_tool_calls: c.max_tool_calls.unwrap_or(0),
        max_plan_steps: c.max_plan_steps.unwrap_or(8),
        chat_timeout_ms: c.chat_timeout_ms.unwrap_or(120_000),
        limits: c.limits.unwrap_or_default(),
        compress_after_chars: c.compress_after_chars.unwrap_or(12_000),
        compaction_budget: summary_tokens(c, compaction.context_window_tokens),
        compaction,
    })
}

// The ceiling of a summary's default cap.
const COMPACTION_MAX_TOKENS: u32 = 4096;

/// The compaction summary's default budget: a share of the window.
pub(crate) fn compaction_share(window: u64) -> u32 {
    share(window, 1, 125, 256, COMPACTION_MAX_TOKENS)
}

/// What a summary may take: its cap, else (none, or 0) the window's default share.
pub(crate) fn summary_tokens(c: &AgentConfig, window: u64) -> u32 {
    c.compaction
        .and_then(|k| k.summary_max_tokens)
        .filter(|t| *t > 0)
        .unwrap_or_else(|| compaction_share(window))
}

/// What a summary call is capped by and knows about its model: the host's cap, else the window's
/// share - and none for a model that thinks (under [`WhenThinking::Ceiling`], the largest default
/// one).
pub(crate) fn summary_call_options(c: &AgentConfig, window: u64) -> CompressOptions {
    let host = c.compaction.and_then(|k| k.summary_max_tokens);
    let ceiling = c
        .limits
        .is_some_and(|l| l.when_thinking == WhenThinking::Ceiling);
    CompressOptions {
        summary_max_tokens: host,
        default_max_tokens: Some(if host.is_none() {
            compaction_share(window)
        } else {
            0
        }),
        thinking_max_tokens: ceiling
            .then(|| (window / 2).min(u64::from(COMPACTION_MAX_TOKENS)) as u32),
        ..Default::default()
    }
}

// What the next call of a run may produce: a stage's cap (its default share where it has none)
// plus the thoughts of one that thinks - a cap for a stage that thinks (`limits.when_thinking`)
// holds them.
fn reply_reserve(c: &AgentConfig, window: u64, reasoning: &HashSet<Stage>) -> u64 {
    [
        Stage::Planner,
        Stage::Executor,
        Stage::Replanner,
        Stage::Synthesizer,
    ]
    .into_iter()
    .map(|stage| {
        let cap = stage_output_cap(c, stage, window, reasoning);
        let setting = thinking_for(stage, c.thinking.as_ref(), &c.stage_thinking);
        let level = resolve_thinking(setting).reasoning;
        let thinks = level
            .as_deref()
            .map_or_else(|| reasoning.contains(&stage), |l| l != "none");
        let budget = setting.and_then(|t| t.budget_tokens);
        let thoughts = if thinks && !cap.thinking {
            thinking_tokens(level.as_deref(), budget)
        } else {
            0
        };
        u64::from(cap.tokens.unwrap_or_else(|| stage_share(window, stage))) + u64::from(thoughts)
    })
    .max()
    .unwrap_or(0)
}

/// The automatic threshold of resolved compaction settings: `threshold_tokens` as the host set
/// it, else the share of the window, lower where the next answer would not fit after it (at most
/// half the window is kept for it). `reasoning`: the stages seen to reason.
pub(crate) fn automatic_threshold(
    c: &AgentConfig,
    r: &ResolvedCompaction,
    reasoning: &HashSet<Stage>,
) -> u64 {
    if c.compaction
        .and_then(|k| k.threshold_tokens)
        .is_some_and(|t| t > 0)
    {
        return r.threshold_tokens;
    }
    threshold_with_reserve(
        r.threshold_tokens,
        r.context_window_tokens,
        reply_reserve(c, r.context_window_tokens, reasoning),
    )
}

/// The estimated size of a prompt past which a run of this config compacts it, in tokens.
/// `context_window_tokens`: the model's own window, when the host knows it. An agent's own number
/// is [`crate::Agent::compaction_threshold_tokens`].
pub fn compaction_threshold_tokens(c: &AgentConfig, context_window_tokens: Option<u64>) -> u64 {
    let resolved = fit_compaction_to_window(
        resolve_compaction(c.compaction.as_ref()),
        c.compaction.as_ref(),
        context_window_tokens,
    );
    automatic_threshold(c, &resolved, &HashSet::new())
}

fn share(window: u64, num: u64, den: u64, min: u32, max: u32) -> u32 {
    (js_round(window as f64 * num as f64 / den as f64) as u32).clamp(min, max)
}

/// A stage's default cap: the share of the window (`num / den`), the floor and the ceiling.
fn budget_share(stage: Stage) -> (u64, u64, u32, u32) {
    match stage {
        Stage::Planner => (1, 160, 256, 2000),
        Stage::Executor => (3, 320, 384, 8192),
        Stage::Replanner => (1, 320, 192, 1500),
        Stage::Synthesizer => (3, 128, 512, 8192),
    }
}

fn stage_share(window: u64, stage: Stage) -> u32 {
    let (num, den, min, max) = budget_share(stage);
    share(window, num, den, min, max)
}

/// The output cap of one call of a stage, and where it came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OutputCap {
    /// The cap in force; `None` = none.
    pub tokens: Option<u32>,
    /// A share of the context window, not a number the host set.
    pub derived: bool,
    /// The cap of a stage that thinks (`limits.when_thinking`: [`WhenThinking::Ceiling`]).
    pub thinking: bool,
}

/// The cap of `stage`: the host's `limits.per_call` wins (0 = no cap); a stage that thinks - by
/// its setting, or because its model was seen to reason (`reasoning`) - has none (reasoning
/// counts against the cap on OpenAI and Gemini), or with `limits.when_thinking`
/// [`WhenThinking::Ceiling`] the stage's ceiling, never more than half the window; otherwise a
/// share of the context window between a floor and a ceiling. Never a fixed number: it would be wrong at one end of the range of
/// windows.
pub fn stage_output_cap(
    c: &AgentConfig,
    stage: Stage,
    context_window_tokens: u64,
    reasoning: &HashSet<Stage>,
) -> OutputCap {
    let set = c.limits.and_then(|l| l.per_call).and_then(|p| match stage {
        Stage::Planner => p.planner,
        Stage::Executor => p.executor,
        Stage::Replanner => p.replanner,
        Stage::Synthesizer => p.synthesizer,
    });
    if let Some(set) = set {
        return OutputCap {
            tokens: (set > 0).then_some(set),
            derived: false,
            thinking: false,
        };
    }
    let thinking = resolve_thinking(thinking_for(stage, c.thinking.as_ref(), &c.stage_thinking));
    if thinking.reasoning.is_some_and(|r| r != "none") || reasoning.contains(&stage) {
        let ceiling = c
            .limits
            .is_some_and(|l| l.when_thinking == WhenThinking::Ceiling);
        // Never more than half the window, as in the Node sibling: a server refuses a request
        // that cannot fit its context.
        let half = u32::try_from(context_window_tokens / 2).unwrap_or(u32::MAX);
        return OutputCap {
            tokens: ceiling.then(|| budget_share(stage).3.min(half)),
            derived: false,
            thinking: ceiling,
        };
    }
    OutputCap {
        tokens: Some(stage_share(context_window_tokens, stage)),
        derived: true,
        thinking: false,
    }
}

/// What to tell the host when a call was cut off at its cap (`finish_reason` `length`).
pub fn output_cap_notice(
    cap: OutputCap,
    stage: Stage,
    window: u64,
    finish_reason: Option<&str>,
) -> Option<String> {
    if finish_reason != Some("length") {
        return None;
    }
    let tokens = cap.tokens.filter(|t| *t > 0)?;
    let stage = stage.as_str();
    if cap.thinking {
        return Some(format!(
            "[{stage}] the model's output was cut off at {tokens} tokens, the cap for a stage that thinks (limits.whenThinking); set limits.perCall.{stage} to raise it"
        ));
    }
    Some(if cap.derived {
        format!(
            "[{stage}] the model's output was cut off at {tokens} tokens, the default cap for this stage (a share of the {window}-token window); raise limits.perCall.{stage}, or set it to 0 for no cap"
        )
    } else {
        format!(
            "[{stage}] the model's output was cut off at limits.perCall.{stage} ({tokens} tokens); raise it"
        )
    })
}
