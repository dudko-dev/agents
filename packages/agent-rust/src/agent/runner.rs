//! `create_agent` and the loop of one run (`runner.ts`).

use super::context::{ExecutorTiers, RunCtx, TierModel};
use super::control::{RunControl, Waiting};
use super::journal::{
    GRAPH_SEGMENT, JournalScope, JournaledModel, ParkedItem, ParkedRun, check_no_journal,
    load_journal,
};
use super::lifecycle::{AgentInner, AgentSlot, Carry, CloseOptions, Remake, tools_changed_handler};
use super::persistence::ConversationTurn;
use super::persistence::{
    RunPersistence, RunSnapshot, RunStatus, UserUpdate, assert_safe_run_id, record_resume,
    resolve_resume, resolve_run_id, resume_attempt_of,
};
use super::stages::{
    StepAttempt, create_plan, decide_replan, decide_replan_with_decision_model, execute_step,
    should_replan, synthesize_answer, triage,
};
use crate::agent::QueuedMessage;
use crate::attachments::{
    AttachmentKind, RunFile, accepts, attached_mark, attachment_kind, attachment_parts,
    has_attached_mark, unsupported_attachment,
};
use crate::config::{
    AgentConfig, Planning, ReplanAfter, ResolvedConfig, Synthesize, ToolSelectionStrategy,
    automatic_threshold, resolve_config, summary_call_options,
};
use crate::error::{Error, Result};
use crate::events::{AgentEvent, EventEnvelope, NodeTag, RunResumed, TaggedEmit};
use crate::learning::Notebook;
use crate::limits::{LimitBreach, check_limits};
use crate::llm::model::LanguageModel;
use crate::llm::model::model_label;
use crate::loop_types::{Plan, PlanStep, StepResult, ToolCall, Usage};
use crate::memory::action_record::{ActionRecorder, neutralize_action_records, with_action_record};
use crate::memory::compaction_shared::reachable_threshold;
use crate::memory::compress::{
    CompressNotice, CompressOptions, compact_steps, compress_history, estimate_messages_tokens,
    estimate_tokens,
};
use crate::memory::store::{ContextStore, StoredMessage};
use crate::orchestrator::{
    AgentMode, GraphMessages, GraphNote, GraphPlan, GraphReviser, GraphState, GraphVisit, NodeDeps,
    NodeRun, OrchestratedRun, ResolvedOrchestrator, create_graph_plan, failure_parts,
    graph_as_plan, orchestrator_resources, render_graph_failure, resolve_orchestrator,
    run_orchestrated_graph, single_terminal, visited_nodes,
};
use crate::page_context::{
    PageContextConfig, clean_page_context, page_context_keys, page_context_note,
    resolve_page_context_config, with_page_context_note,
};
use crate::prompts::HistoryMessage;
use crate::providers::registry::{build_model, resolve_stage};
use crate::run_lease::{
    FencedPersistence, HeldRunLease, OwnedLease, ResolvedRunLease, hold_run_lease,
    resolve_run_lease,
};
use crate::shared_limits::{OuterRun, limited};
use crate::skills::{
    LOAD_SKILL_TOOL, READ_SKILL_FILE_TOOL, SkillBook, SkillRunState, acquire_mcp_skill,
    create_load_skill_tool, create_read_skill_file_tool,
};
use crate::subagent::{
    SPAWN_SUBAGENT_TOOL, SpawnDeps, create_spawn_run, create_spawn_tool, resolve_dynamic_subagents,
};
use crate::texts::PROMPTS__NO_ATTACHMENT_NOTE;
use crate::texts::{
    EXECUTOR__CUT_STEP_NOTE, EXECUTOR__TIMED_OUT_STEP_NOTE, RUNNER__ACTION_NO_TOOLS,
    RUNNER__ACTION_NOTHING_DONE,
};
use crate::thinking::{Stage, ThinkingConfig, reasons_by_default};
use crate::tiers::{
    EarlierAttempt, ModelTier, StepEscalation, StepWrites, escalation_reason_of, failed_step_note,
    is_escalatable_error, is_replayed_tool_output, next_stronger_tier, pick_tier,
    resolve_escalation,
};
use crate::tools::approval::ApprovalState;
use crate::tools::ask_user::{ASK_USER_TOOL, AskUserChannel, create_ask_user_tool};
use crate::tools::mode::{ToolMode, select_tool_mode};
use crate::tools::search::{
    FIND_TOOLS_NAME, create_find_tools_tool, render_search_catalog, tool_catalog_of,
};
use crate::tools::tool::{ToolSet, render_catalog};
use crate::tools::wait_clock::WaitClock;
use crate::tools::wrap::{CallCounter, Emit, RunShared, ToolRun, wrap_tools_for_run};
use crate::undo::TaskUndoJournal;
use crate::util::{clip, clip_for_log, len16, now_ms, random_uuid};
use futures::FutureExt;
use futures::future::BoxFuture;
use regex::Regex;
use serde::Serialize;
use serde_json::{Value, json};
use std::borrow::Cow;
use std::collections::HashSet;
use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;
use tokio_util::sync::CancellationToken;

/// What `Agent::run` returns.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunResult {
    pub run_id: String,
    pub goal: String,
    /// The answer (or, after a failure, what went wrong).
    #[serde(rename = "final")]
    pub final_text: String,
    pub plan: Plan,
    /// One entry per step that ran.
    pub trace: Vec<StepResult>,
    pub steps: u32,
    /// Tool calls that succeeded.
    pub applied: u32,
    pub stopped: bool,
    pub usage: Usage,
    /// The skills that were active when the run ended.
    pub skills: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub budget_exceeded: Option<LimitBreach>,
    /// With `RunOptions::control`: the messages that came too late to be delivered.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub undelivered: Option<Vec<String>>,
    /// The runner's record of what the turn did ("[done: ...]"), kept in `memory` with the
    /// answer (`with_action_record`). `None` when no tool ran.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub action_record: Option<String>,
    /// The run parked (`persistence.journal`): what it waits for. Resume it with
    /// `resume_from_run_id` and `answers`; `final_text` is empty.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parked: Option<ParkedRun>,
    /// The line the conversation keeps of the page context the run was asked with
    /// (`(page: <title or path>)`), when it had one with a title or a path.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub page_note: Option<String>,
    /// The run failed with what another attempt cannot fix ([`Error::is_final`]): a refused
    /// call or refused credentials. A host that retries a failed run does not retry this one.
    #[serde(skip)]
    pub failed_final: bool,
}

/// The options of one run.
#[derive(Clone, Default)]
pub struct RunOptions {
    /// Every event of the run, numbered, as it happens.
    pub on_event: Option<Arc<dyn Fn(&EventEnvelope) + Send + Sync>>,
    /// Cancel it to stop the run: it ends with `stopped`.
    pub cancel: Option<CancellationToken>,
    /// The conversation in `memory` (default: the config's).
    pub session_id: Option<String>,
    /// This run's `planning`, over the config's.
    pub planning: Option<Planning>,
    /// Names this fresh run for `persistence` (1-128 letters, digits, `_`, `-`). Refused when
    /// a snapshot of that id exists, and together with `resume_from_run_id`.
    pub run_id: Option<String>,
    /// Continue a checkpointed run instead of starting one (needs `config.persistence`): its
    /// goal, session and id come from the checkpoint, the planner does not run again and a
    /// finished step is not repeated.
    pub resume_from_run_id: Option<String>,
    /// Steer the run while it goes: `control.send(text)`, `control.stop_subagent(id)`.
    pub control: Option<RunControl>,
    /// This run's `mode`, over the config's.
    pub mode: Option<AgentMode>,
    /// This run's thinking, in place of the config's top-level `thinking` (a stage's own entry
    /// in `stage_thinking` is kept). The run's helpers and graph nodes think as it does.
    pub thinking: Option<ThinkingConfig>,
    /// Pictures the user attached to this message: the planner, the executor and the
    /// synthesizer see them. A model known not to take pictures ends the run with a clear
    /// error before a token is spent. Checked first (count, size, media type, strict base64);
    /// a URL is passed to the provider, never fetched here.
    pub images: Vec<RunFile>,
    /// Other attachments (PDFs, text files), under the same rules, per kind.
    pub files: Vec<RunFile>,
    /// With `resume_from_run_id` of a parked run: the answers to what it waits for, by item id
    /// (`RunResult::parked`'s items) - an approval `{approved, reason?, remember?}`, a deferred
    /// tool call's result `{output}` or `{error}`. Checked before anything of the resume
    /// happens: an unknown id or a bad shape refuses it. Needs `config.persistence.journal`.
    pub answers: Option<HashMap<String, serde_json::Value>>,
    /// What the user is looking at as they send this message, e.g.
    /// `{"path": "/docs", "title": "Docs"}`: a flat object of primitives. Cleaned and capped
    /// (`config.page_context`), shown to the stages as DATA in the user prompt, fenced and
    /// quoted - never an instruction, never an input of a policy. A resume keeps its
    /// checkpoint's and ignores this one.
    pub context: Option<serde_json::Value>,
    /// The run works on a task whose changes can be undone: the journal the host opened for it
    /// on an [`crate::undo::UndoDesk`]. The journal takes what the run and its helpers and graph
    /// nodes change; `UndoDesk::undo` stops the run first. A resume of the run takes the same
    /// journal. Off by default: nothing is kept, and no tool or prompt differs either way.
    pub undo: Option<TaskUndoJournal>,
}

pub(crate) struct Core {
    pub(crate) config: Arc<AgentConfig>,
    r: Arc<ResolvedConfig>,
    planner_model: Arc<dyn LanguageModel>,
    executor_model: Arc<dyn LanguageModel>,
    synthesizer_model: Arc<dyn LanguageModel>,
    planner_prompted: bool,
    executor_prompted: bool,
    /// Every tool the agent mounts, built-ins included, not wrapped.
    pub(crate) tools: ToolSet,
    builtins: Vec<String>,
    notebook: Vec<String>,
    strategy: ToolSelectionStrategy,
    tool_catalog: String,
    tool_def_tokens: u64,
    reasoning: Arc<Mutex<HashSet<Stage>>>,
    summary_reasoner: Arc<AtomicBool>,
    /// The executor's tiers (models not journaled: a run wraps them).
    tiers: Option<Arc<ExecutorTiers>>,
    approval: Arc<ApprovalState>,
    spawn: Option<Arc<SpawnDeps>>,
    pub(crate) book: Option<Arc<SkillBook>>,
    learning_nudge: bool,
    usage: Arc<Mutex<Usage>>,
    /// The copies of generated MCP skills this agent holds.
    memory: Arc<crate::mcp::McpSkillSnapshotMemory>,
    orchestrator: ResolvedOrchestrator,
    /// What the nodes of this agent's graphs are built from (a helper lays out no graph).
    node_deps: Option<Arc<NodeDeps>>,
    /// `config.run_lease`, checked (a helper, a node and an in-process subagent have none: they
    /// run under their caller's).
    lease: Option<ResolvedRunLease>,
    /// `config.page_context`, checked.
    page_context_config: PageContextConfig,
    /// What `config.media` switched on (its tools are among `tools`).
    pub(crate) media: Option<Arc<crate::media::Media>>,
    /// The smallest window of the models in play that know their own.
    model_window: Option<u64>,
}

impl Core {
    /// What a rebuilt core of the same agent keeps.
    pub(crate) fn carry(&self) -> Carry {
        Carry {
            approval: self.approval.clone(),
            usage: self.usage.clone(),
            reasoning: self.reasoning.clone(),
            summary_reasoner: self.summary_reasoner.clone(),
            memory: self.memory.clone(),
        }
    }
}

/// A configured agent. Cheap to clone; runs may overlap.
#[derive(Clone)]
pub struct Agent {
    inner: Arc<AgentInner>,
}

impl std::fmt::Debug for Agent {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Agent")
            .field("tools", &self.tool_names())
            .finish_non_exhaustive()
    }
}

fn filter_tools(tools: ToolSet, only: Option<&[String]>, never: Option<&[String]>) -> ToolSet {
    tools
        .into_iter()
        .filter(|(n, _)| {
            only.is_none_or(|o| o.contains(n)) && !never.is_some_and(|x| x.contains(n))
        })
        .collect()
}

/// Build an agent: connect its MCP servers, resolve the models, mount the tools, check the
/// config.
pub async fn create_agent(mut config: AgentConfig) -> Result<Agent> {
    // A wrong `page_context` is said at once, not at the first run with a context.
    resolve_page_context_config(config.page_context.as_ref())?;
    // The scale-out hooks, checked before anything connects: a lease that cannot work is a
    // configuration error. Its owner is made once, here: a rebuilt core keeps it.
    if let Some(lease) = resolve_run_lease(config.run_lease.as_ref())? {
        config.run_lease = Some(Arc::new(OwnedLease(lease)));
    }
    // `decision_model_spec`: checked and built here, so a spec that cannot work fails now and
    // not mid-run; what the agent keeps is the model.
    if let Some(spec) = config.decision_model_spec.take() {
        if config.decision_model.is_some() {
            return Err(Error::Config(
                "decisionModel: give a DecisionModel or a DecisionModelSpec, not both".into(),
            ));
        }
        config.decision_model = Some(
            crate::decision_provider::resolve_decision_model(&spec, config.credentials.as_deref())
                .await?,
        );
    }
    // `mcp_servers`: connected here, by the agent, and closed with it. Taken out of the config
    // the agent keeps, so a helper or a graph node built from that config never connects (or
    // starts a server's process) again - it gets the mounted tools, as every other tool.
    let servers = std::mem::take(&mut config.mcp_servers);
    if servers.is_empty() || config.seed.is_some() {
        let core = build_core(config, None).await?;
        return Ok(Agent {
            inner: AgentInner::new(core, None, None, None),
        });
    }
    // The notebook outlives a rebuilt core (a refresh, a reconnect): its store is the agent's.
    if let Some(learning) = &mut config.learning
        && learning.store.is_none()
    {
        learning.store = Some(Arc::new(crate::learning::MemorySkillStore::new()));
    }
    let configured = servers.len();
    let warn = config.on_warning.clone();
    let on_log: crate::mcp::McpLog = Arc::new(move |level: &str, message: &str| {
        if let (Some(w), "warn" | "error") = (&warn, level) {
            w(message)
        }
    });
    // A server's changed tool list: re-listed between runs (`lifecycle`).
    let slot: AgentSlot = Arc::default();
    let options = crate::mcp::ConnectMcpOptions {
        client_name: config.client_name.clone(),
        on_log: Some(on_log),
        on_tools_changed: Some(tools_changed_handler(slot.clone())),
        connect_timeout_ms: config.mcp_connect_timeout_ms,
        on_elicitation: config.on_elicitation.clone(),
        elicitation: config.elicitation,
        sampling: sampling_of(&config).await?,
        output_sanitizer: config.output_sanitizer.clone(),
        input_sanitizer: config.input_sanitizer.clone(),
        ..Default::default()
    };
    let mcp = crate::mcp::connect_mcp_servers(servers.clone(), options.clone()).await;
    let results = mcp.results();
    let base = config.clone();
    let refusal = if config.fail_on_no_tools && results.iter().all(|r| !r.connected) {
        let reasons: Vec<String> = results
            .iter()
            .map(|r| format!("{}: {}", r.name, r.error.as_deref().unwrap_or("unknown")))
            .collect();
        Some(format!(
            "All {configured} configured MCP server(s) failed to connect [{}]",
            reasons.join("; ")
        ))
    } else {
        let mounted = mcp.tools();
        let clash = mounted.keys().find(|name| config.tools.contains_key(*name));
        let refusal = clash.map(|name| {
            format!("Native tool \"{name}\" collides with an MCP-registered tool of the same name")
        });
        if refusal.is_none() {
            config.tools.extend(mounted);
        }
        refusal
    };
    let built = match refusal {
        Some(message) => Err(Error::Config(message)),
        None => build_core(config, None).await,
    };
    match built {
        Ok(core) => Ok(Agent {
            inner: AgentInner::new(
                core,
                Some(mcp),
                Some(Remake {
                    base,
                    servers,
                    options,
                }),
                Some(&slot),
            ),
        }),
        // A config that cannot be built must not leave a connection or a process behind.
        Err(e) => {
            mcp.close().await;
            Err(e)
        }
    }
}

/// `mcp_sampling` with its model: the host's, or the agent's own (`model`, as the executor's is
/// built - outside a run, so neither the journal nor the shared limits see these calls; the
/// sampler's caps bound them).
async fn sampling_of(config: &AgentConfig) -> Result<Option<crate::mcp::McpSamplingOptions>> {
    let Some(mut sampling) = config.mcp_sampling.clone() else {
        return Ok(None);
    };
    if sampling.model.is_none() {
        let r = resolve_config(config)?;
        let warn = config.on_warning.clone();
        let warn = move |m: &str| {
            if let Some(w) = &warn {
                w(m)
            }
        };
        let resolved = resolve_stage(&config.model, None, "model")?;
        sampling.model = Some(
            build_model(
                &resolved,
                config.credentials.as_deref(),
                &r.client_name,
                &config.http,
                &warn,
            )
            .await?,
        );
    }
    Ok(Some(sampling))
}

/// The agent's parts over `config`. `carry`: what a rebuilt core of the same agent keeps (the
/// approval state, the usage, the models' reasoning, the copies of generated skills).
pub(crate) async fn build_core(mut config: AgentConfig, carry: Option<&Carry>) -> Result<Core> {
    // The instructions of the MCP servers behind the mounted tools, once (`None`: rendered from
    // the tools; `Some("")`: off; any other text: the host's own).
    if config.mcp_instructions.is_none() {
        let text = crate::mcp::shared::render_mcp_instructions(
            &crate::mcp::shared::collect_mcp_instructions(&config.tools),
        );
        if !text.is_empty() {
            config.mcp_instructions = Some(text);
        }
    }
    let mut r = resolve_config(&config)?;
    let page_context_config = resolve_page_context_config(config.page_context.as_ref())?;
    let orchestrator = resolve_orchestrator(config.orchestrator.as_ref())?;
    // Two layers with the configs that drop it: a run inside another runs under that run's lease.
    let lease = match (&config.seed, &config.outer_run) {
        (None, None) => resolve_run_lease(config.run_lease.as_ref())?,
        _ => None,
    };
    let warn = config.on_warning.clone();
    let warn = move |m: &str| {
        if let Some(w) = &warn {
            w(m)
        }
    };
    let creds = config.credentials.as_deref();
    let build = |stage: Option<&crate::providers::registry::StageModel>, name: &'static str| {
        let resolved = resolve_stage(&config.model, stage, name);
        let (client, http, warn) = (&r.client_name, &config.http, &warn);
        async move { build_model(&resolved?, creds, client, http, warn).await }
    };
    let executor_model = build(None, "model").await?;
    let planner_model = match &config.planner {
        Some(p) => build(Some(p), "planner").await?,
        None => executor_model.clone(),
    };
    let synthesizer_model = match &config.synthesizer {
        Some(s) => build(Some(s), "synthesizer").await?,
        None => executor_model.clone(),
    };
    // Executor tiers: on once `light` or `strong` names a model; `standard` is the agent's own
    // model unless given.
    let tiers = match config
        .executor_tiers
        .as_ref()
        .filter(|t| t.light.is_some() || t.strong.is_some())
    {
        None => None,
        Some(t) => {
            let mut by_tier = BTreeMap::new();
            for (tier, stage, name) in [
                (ModelTier::Light, &t.light, "executorTiers.light"),
                (ModelTier::Standard, &t.standard, "executorTiers.standard"),
                (ModelTier::Strong, &t.strong, "executorTiers.strong"),
            ] {
                let model = match (stage, tier) {
                    (Some(stage), _) => build(Some(stage), name).await?,
                    (None, ModelTier::Standard) => executor_model.clone(),
                    (None, _) => continue,
                };
                by_tier.insert(
                    tier,
                    TierModel {
                        prompted: select_tool_mode(&*model, config.tool_mode) == ToolMode::Prompted,
                        id: model.model_id().to_string(),
                        // Set below, once the run's window is known.
                        window_tokens: 0,
                        model,
                    },
                );
            }
            Some(by_tier)
        }
    };
    // The window every run must fit: the configured one, capped by the smallest window of the
    // models in play that know theirs, with the compaction sizes derived from it. Every executor
    // tier is a model in play: a step may land on any of them, and the step log and transcript it
    // is handed were compacted before anyone knew which - so the SMALLEST tier's window governs.
    let model_window = [&executor_model, &planner_model, &synthesizer_model]
        .into_iter()
        .chain(tiers.iter().flat_map(|t| t.values().map(|m| &m.model)))
        .filter_map(|m| crate::context_window::context_window_of(&**m))
        .min();
    if model_window.is_some() {
        r.compaction = crate::context_window::fit_compaction_to_window(
            r.compaction,
            config.compaction.as_ref(),
            model_window,
        );
        r.compaction_budget =
            crate::config::summary_tokens(&config, r.compaction.context_window_tokens);
    }
    // Each tier's own window: the PROMPT of a step is fitted to the smallest window (above); how
    // much the step may WRITE follows the model that writes it (`tier_window`).
    let tiers = tiers.map(|mut by_tier| {
        let stated = config.compaction.and_then(|c| c.context_window_tokens);
        for m in by_tier.values_mut() {
            m.window_tokens = crate::context_window::tier_window(
                r.compaction.context_window_tokens,
                crate::context_window::context_window_of(&*m.model),
                stated,
            );
        }
        Arc::new(ExecutorTiers {
            configured: by_tier.keys().copied().collect(),
            by_tier,
            escalation: resolve_escalation(config.escalation.as_ref(), true),
        })
    });
    let mut reasoning = HashSet::new();
    let memory = carry.map_or_else(
        || Arc::new(crate::mcp::McpSkillSnapshotMemory::default()),
        |c| c.memory.clone(),
    );
    // A tier whose model reasons by default: the executor gets no default output cap.
    if let Some(t) = &tiers
        && t.by_tier
            .values()
            .any(|m| reasons_by_default(m.model.model_id()))
    {
        reasoning.insert(Stage::Executor);
    }
    for (stage, model) in [
        (Stage::Planner, &planner_model),
        (Stage::Replanner, &planner_model),
        (Stage::Executor, &executor_model),
        (Stage::Synthesizer, &synthesizer_model),
    ] {
        if reasons_by_default(model.model_id()) {
            reasoning.insert(stage);
        }
    }
    let seed = config.seed.clone();
    let dynamic = config
        .subagents
        .as_ref()
        .map(resolve_dynamic_subagents)
        .transpose()?;
    let ask_user_on = match &seed {
        Some(s) => s.ask_user.is_some(),
        None => config.ask_user.is_some(),
    };
    let ask_max = match (&seed, &config.ask_user) {
        (Some(s), _) => s.ask_user.as_ref().map(|c| c.max_per_run),
        (None, Some(c)) => match &config.ask_route {
            Some(route) => Some(route.max_per_run),
            None => Some(AskUserChannel::new(c)?.max_per_run),
        },
        _ => None,
    };
    let approval = match (&seed, carry) {
        (Some(s), _) => s.approval.clone(),
        (None, Some(c)) => c.approval.clone(),
        (None, None) => Arc::new(ApprovalState::new(config.tool_approval.clone())),
    };
    // The skills of the MCP servers behind the mounted tools (`skills` on a server's config).
    let skill_sources = crate::mcp::shared::collect_mcp_skill_sources(&config.tools);
    // A helper (a dynamic subagent, a graph's node) is given its caller's skills as they are now,
    // the lessons and the MCP servers' among them, and a skill by URI from the RUN's servers:
    // judged on the run's scope, not on the tools the helper was given (it mounts nothing).
    let book = if let Some(caller) = seed.as_ref().and_then(|s| s.skills.as_ref()) {
        caller.for_helper().map(Arc::new)
    } else if config.skills.is_empty() && config.learning.is_none() && skill_sources.is_empty() {
        None
    } else {
        Some(Arc::new(SkillBook::with_mcp(
            config.skills.clone(),
            &skill_sources,
            config.mcp_skills.and_then(|m| m.consent),
            memory.clone(),
            &warn,
        )?))
    };
    // Asked through toolApproval.onRequest: without one, nobody can say yes - said once, here.
    if seed.is_none()
        && carry.is_none()
        && config
            .tool_approval
            .as_ref()
            .is_none_or(|a| a.on_request.is_none())
        && let Some(book) = &book
    {
        for (server, consent) in book.mcp_consents() {
            if consent != crate::mcp::skills::McpSkillConsent::Never {
                warn(&format!(
                    "[mcp] {server}: its skills are loaded only with a person's consent (consent '{}'), and there is no toolApproval.onRequest - every load of one will be refused; skills: {{ consent: 'never' }} is for a server you vetted",
                    consent.as_str()
                ));
            }
        }
    }
    // A helper has no notebook: lessons stay with the run that started it.
    let learning = match (&seed, &config.learning, &book) {
        (None, Some(l), Some(book)) => Some(Notebook::open(l, book.clone(), &warn).await?),
        _ => None,
    };

    // The host's tools: helpers, the notebook, then the config's own.
    let mut host = ToolSet::new();
    if let Some(d) = &dynamic
        && seed.as_ref().is_none_or(|s| s.may_spawn)
    {
        host.insert(
            SPAWN_SUBAGENT_TOOL.to_string(),
            create_spawn_tool(d.default_tools),
        );
    }
    let mut notebook = vec![];
    if let Some(l) = &learning {
        for (name, tool) in l.tools() {
            notebook.push(name.clone());
            host.insert(name, tool);
        }
    }
    // A site's headers that cannot work as configured fail here, not at the first call.
    if let Some(egress) = &config.egress {
        crate::tools::safe_fetch::check_egress_policy(egress).map_err(Error::Config)?;
    }
    // What `egress` switches on (web_fetch); a tool of the same name in `tools` wins. Never for
    // a helper or a graph node (`seed`): they reach the network through their caller's tools.
    if seed.is_none()
        && let Some(tools) = crate::tools::web_fetch::create_egress_tools(config.egress.as_ref())
    {
        host.extend(tools);
    }
    // What `media` switches on (generate_image, generate_speech, transcribe_audio): only the
    // tools whose model is set. A helper and a graph node take their caller's tool objects by
    // name, as with web_fetch, and never build models of their own.
    let media = if seed.is_none() {
        crate::media::create_media(
            config.media.as_ref(),
            &config.model,
            config.credentials.clone(),
        )?
        .map(Arc::new)
    } else {
        None
    };
    if let Some(m) = &media {
        host.extend(m.tools.clone());
    }
    // What `search` switches on (web_search): its own request is pinned to the search API.
    if seed.is_none()
        && let Some(tools) = crate::tools::web_search::create_search_tools(
            config.search.as_ref(),
            config.egress.as_ref(),
            config.credentials.as_ref(),
        )?
    {
        host.extend(tools);
    }
    // What `sandbox` switches on (run_js). Off = nothing is created: no tool, no engine, no
    // thread. Never for a helper or a graph node: they may be given the caller's run_js.
    #[cfg(feature = "sandbox")]
    if seed.is_none()
        && let Some(tools) = crate::sandbox::create_sandbox_tools_with(
            config.sandbox.as_ref(),
            // File tools the agent mounts bind the guest to their workspace.
            &filter_tools(
                config.tools.clone(),
                config.available_tools.as_deref(),
                config.excluded_tools.as_deref(),
            ),
        )
    {
        host.extend(tools);
    }
    let spawn_built_in =
        host.contains_key(SPAWN_SUBAGENT_TOOL) && !config.tools.contains_key(SPAWN_SUBAGENT_TOOL);
    for (name, tool) in &config.tools {
        host.insert(name.clone(), tool.clone());
    }
    let base = filter_tools(
        host,
        config.available_tools.as_deref(),
        config.excluded_tools.as_deref(),
    );
    let spawn_built_in = spawn_built_in && base.contains_key(SPAWN_SUBAGENT_TOOL);

    let catalog = tool_catalog_of(&base);
    let tool_def_tokens: u64 = base
        .iter()
        .map(|(name, t)| {
            estimate_tokens(
                &json!({"name": name, "description": t.description, "parameters": t.input_schema})
                    .to_string(),
            )
        })
        .sum();
    let strategy = match config.tool_selection_strategy {
        ToolSelectionStrategy::Auto => {
            if catalog.len() > r.tool_search_threshold
                || tool_def_tokens as f64 > r.compaction.context_window_tokens as f64 * 0.25
            {
                ToolSelectionStrategy::Search
            } else {
                ToolSelectionStrategy::All
            }
        }
        other => other,
    };

    // The built-ins: never gated, never counted.
    let mut builtin: Vec<(String, crate::tools::tool::AgentTool)> = vec![];
    if ask_user_on && let Some(max) = ask_max {
        builtin.push((ASK_USER_TOOL.to_string(), create_ask_user_tool(max)));
    }
    if let Some(book) = &book {
        builtin.push((
            LOAD_SKILL_TOOL.to_string(),
            create_load_skill_tool(book.clone()),
        ));
        // A file of a skill: only an MCP server's skills bundle any here.
        if book.has_files() {
            builtin.push((
                READ_SKILL_FILE_TOOL.to_string(),
                create_read_skill_file_tool(book.clone()),
            ));
        }
    }
    if strategy == ToolSelectionStrategy::Search {
        let on_found = Arc::new(
            |query: &str, names: &[String], ctx: &crate::tools::tool::ToolCallContext| {
                let Some(run) = &ctx.run else { return };
                {
                    let mut found = run.shared.discovered.lock().unwrap();
                    found.retain(|n| !names.contains(n));
                    found.extend(names.iter().cloned());
                }
                run.emit(AgentEvent::ToolsDiscovered {
                    step: run.step.clone(),
                    query: query.to_string(),
                    names: names.to_vec(),
                });
            },
        );
        builtin.push((
            FIND_TOOLS_NAME.to_string(),
            create_find_tools_tool(Arc::new(catalog.clone()), on_found),
        ));
    }
    let builtins: Vec<String> = builtin.iter().map(|(n, _)| n.clone()).collect();
    for name in &builtins {
        if config.tools.contains_key(name) {
            return Err(Error::Config(format!(
                "tool name \"{name}\" is reserved by the agent's built-in tools; rename your tool"
            )));
        }
    }
    if seed.is_none()
        && let Some(approval) = &config.tool_approval
        && approval.on_request.is_none()
        && approval
            .rules
            .values()
            .any(|p| *p == crate::tools::approval::ToolPermission::Ask)
    {
        warn(
            "[agent-rust] toolApproval has \"ask\" rules but no onRequest handler: those calls will be denied",
        );
    }
    let tool_catalog = if strategy == ToolSelectionStrategy::Search {
        render_search_catalog(&catalog, 12_000)
    } else {
        render_catalog(base.iter())
    };
    let spawn = match (&dynamic, spawn_built_in) {
        (Some(settings), true) => Some(Arc::new(SpawnDeps {
            settings: *settings,
            config: config.clone(),
            limits: r.limits,
            max_tool_calls: r.max_tool_calls,
            max_iterations: r.max_iterations,
            tools: base.clone(),
            implicit: builtins.clone(),
            executor: executor_model.clone(),
            planner: planner_model.clone(),
            synthesizer: synthesizer_model.clone(),
            tiers: tiers.clone(),
            approval: approval.clone(),
            book: book.clone(),
        })),
        _ => None,
    };
    let node_deps = seed.is_none().then(|| {
        Arc::new(NodeDeps {
            config: config.clone(),
            limits: r.limits,
            max_tool_calls: r.max_tool_calls,
            max_iterations: r.max_iterations,
            tools: base.clone(),
            implicit: builtins.clone(),
            executor: executor_model.clone(),
            planner: planner_model.clone(),
            synthesizer: synthesizer_model.clone(),
            tiers: tiers.clone(),
            approval: approval.clone(),
            book: book.clone(),
        })
    });
    let mut tools = base;
    tools.extend(builtin);
    Ok(Core {
        planner_prompted: select_tool_mode(&*planner_model, config.tool_mode) == ToolMode::Prompted,
        executor_prompted: select_tool_mode(&*executor_model, config.tool_mode)
            == ToolMode::Prompted,
        config: Arc::new(config),
        r: Arc::new(r),
        planner_model,
        executor_model,
        synthesizer_model,
        tools,
        builtins,
        notebook,
        strategy,
        tool_catalog,
        tool_def_tokens,
        reasoning: carry.map_or_else(|| Arc::new(Mutex::new(reasoning)), |c| c.reasoning.clone()),
        summary_reasoner: carry.map_or_else(Arc::default, |c| c.summary_reasoner.clone()),
        tiers,
        approval,
        spawn,
        learning_nudge: learning.as_ref().is_some_and(|l| l.nudge),
        book,
        usage: carry.map_or_else(Arc::default, |c| c.usage.clone()),
        memory,
        orchestrator,
        node_deps,
        lease,
        page_context_config,
        media,
        model_window,
    })
}

/// The run the host started (this run, or the one an outer run names) and the shared limits in
/// force: the agent's own, else the outer run's.
fn outer_of(config: &AgentConfig, run_id: &str) -> OuterRun {
    let outer = config.outer_run.as_ref();
    OuterRun {
        root_run_id: outer.map_or_else(|| run_id.to_string(), |o| o.root_run_id.clone()),
        shared_limits: config
            .shared_limits
            .clone()
            .or_else(|| outer.and_then(|o| o.shared_limits.clone())),
        // Per tool call: set where a run is started from one.
        journal: None,
        sites: outer.map_or_else(Arc::default, |o| o.sites.clone()),
    }
}

/// A warning of a model wrapper, as a `log` event of the run.
fn warn_of(emit: &Emit) -> Arc<dyn Fn(String) + Send + Sync> {
    let emit = emit.clone();
    Arc::new(move |message: String| {
        emit(AgentEvent::Log {
            level: "warn".into(),
            message,
        })
    })
}

static WS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s+").unwrap());
static STOCK: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(Executed \d+ tool call\(s\)\.|Step produced no output\.)$").unwrap()
});
/// What a step's summary says in the model's own words: a note the core adds for the model (the
/// step was cut off, or ran out of time) is not one of them.
fn said_of(summary: &str) -> String {
    summary
        .replacen(EXECUTOR__CUT_STEP_NOTE, "", 1)
        .replacen(EXECUTOR__TIMED_OUT_STEP_NOTE, "", 1)
        .trim()
        .to_string()
}
/// Tools whose calls are not "something done" for the final answer.
const QUIET_TOOLS: [&str; 4] = [
    FIND_TOOLS_NAME,
    "load_skill",
    "read_skill_file",
    ASK_USER_TOOL,
];

/// The plan of a run without planning: one step that carries out the request.
pub fn direct_plan(goal: &str) -> Plan {
    let flat = WS.replace_all(goal, " ").trim().to_string();
    let description = if flat.is_empty() {
        "Carry out the user's request.".to_string()
    } else if len16(&flat) > 160 {
        format!("{}…", crate::util::take16(&flat, 160))
    } else {
        flat
    };
    Plan {
        thought: "Planning is off: one step carries out the request.".into(),
        steps: vec![PlanStep {
            id: "direct".into(),
            description,
            expected_outcome: Some("The complete answer to the user's request.".into()),
            suggested_tools: None,
            requires_tools: Some(true),
            complexity: None,
            direct: Some(true),
        }],
    }
}

fn done_line(r: &StepResult, note: usize) -> String {
    let ok = r.tool_calls.iter().filter(|c| c.ok).count();
    let failed = r.tool_calls.len() - ok;
    let counts = if r.tool_calls.is_empty() {
        String::new()
    } else if failed > 0 {
        format!(" [{ok} tool call(s) ok, {failed} failed]")
    } else {
        format!(" [{ok} tool call(s) ok]")
    };
    format!(
        "{} — {}{counts}{}",
        r.step.description,
        clip_for_log(&r.summary, 600 + note),
        if r.blocked { " blocked" } else { "" }
    )
}

/// Set by a compaction's notice.
#[derive(Default)]
struct Raised(Arc<AtomicBool>);

impl Raised {
    fn notice(&self) -> CompressNotice {
        let flag = self.0.clone();
        CompressNotice::new(move || flag.store(true, Ordering::SeqCst))
    }

    fn raised(&self) -> bool {
        self.0.load(Ordering::SeqCst)
    }
}

struct Run<'a> {
    core: &'a Core,
    ctx: RunCtx,
    session: String,
    memory: Option<Arc<dyn ContextStore>>,
    usage: Arc<Mutex<Usage>>,
    counter: Arc<CallCounter>,
    person_answers: Arc<AtomicU64>,
    fixed: u64,
    summary_input: u64,
    /// The model of the compaction summaries (the synthesizer's), behind the run's shared
    /// limits and its journal as the `compaction` stage.
    summary_model: Arc<dyn LanguageModel>,
    /// The planner's model as a graph's route call makes it (the `route` stage).
    route_model: Arc<dyn LanguageModel>,
    mode: AgentMode,
    thinking: Option<ThinkingConfig>,
    /// The checkpoint this run continues, when it is a resume.
    resumed: Option<RunSnapshot>,
    persistence: Option<Arc<dyn RunPersistence>>,
    started_at: u64,
    attempt: u32,
    /// The goal as the run carries it (a resume's is its checkpoint's).
    goal: String,
    /// What the user said while the run was going, and whether the replanner weighed each.
    updates: Arc<Mutex<Vec<UserUpdate>>>,
    /// Takes the queued messages at a boundary (`round` | `step` | `final`).
    deliver: Arc<dyn Fn(&str) -> Vec<QueuedMessage> + Send + Sync>,
    record: RecordMessage,
    /// The control the host gave the run.
    port: Option<crate::agent::RunControl>,
    /// The run's call journal, when its store keeps one.
    journal: Option<Arc<JournalScope>>,
    /// With a journal: the run as it stood when the step in flight began. A run that stops or
    /// fails inside a step is recorded as this, so that a resume replays the step from its
    /// first call with the counts it had then.
    boundary: Option<RunSnapshot>,
    /// The mark a stored user message carries for this run's attachments ("" without any).
    attached_mark: String,
    /// Escalations made in this run (a resume starts from its checkpoint's).
    escalations: u32,
    /// What the turn did, from its events: kept in memory with the answer.
    actions: Arc<Mutex<ActionRecorder>>,
    /// The assistant's turn is in memory (once a run).
    turn_kept: AtomicBool,
    /// The checkpoint's write a stop did not wait for.
    late_write: Mutex<Option<BoxFuture<'static, Result<()>>>>,
}

/// How long the closing record of a stopped run waits for a checkpoint still being written.
const LATE_WRITE_WAIT: Duration = Duration::from_secs(1);

/// Where the step loop stands: what a checkpoint is made of.
#[derive(Default)]
struct Progress {
    /// Set once the plan is in hand: from then on the run has a record to close.
    started: bool,
    plan: Plan,
    remaining: Vec<PlanStep>,
    /// The step being executed, until its result is in the trace. A run stopped (or failed)
    /// there is recorded as it stood at the step's start - the step still to run, not counted.
    in_flight: Option<PlanStep>,
    done: Vec<String>,
    /// Without a summary the older entries are shortened for this run's calls alone: the entry
    /// that stands for them and where it ends in `done`. `done`, and the checkpoint with it,
    /// keeps them whole.
    shortened: Option<(String, usize)>,
    findings: Vec<String>,
    /// The writes of failed steps that the plan was revised after: the steps that replace
    /// them get those results back instead of writing again.
    held: Option<StepWrites>,
    iter: u32,
    revisions: u32,
    /// The Orchestrator mode's part of the record (the graph, its visits and edits): shared with
    /// the graph's reviser, which keeps its edits there.
    graph: Option<GraphState>,
}

impl Progress {
    /// The step log as the calls of this run are sent it.
    fn sent_log(&self) -> Cow<'_, [String]> {
        match &self.shortened {
            Some((entry, from)) => Cow::Owned(
                std::iter::once(entry)
                    .chain(&self.done[*from..])
                    .cloned()
                    .collect(),
            ),
            None => Cow::Borrowed(&self.done),
        }
    }
}

/// Puts a message of the person into the run's record (its text, whether it was weighed, its page
/// context), and hands back what says that it is delivered (`at`).
type RecordMessage =
    Arc<dyn Fn(&QueuedMessage, &str, bool) -> Box<dyn FnOnce() + Send> + Send + Sync>;

impl Core {
    /// `orchestrator.steer_nodes`: the graph's nodes at work read the messages.
    fn steer_nodes(&self) -> bool {
        let set = self.config.orchestrator.as_ref();
        set.and_then(|o| o.steer_nodes) == Some(true)
    }
}

/// The messages the checkpoint of a graph still had queued (the last of its `user_updates`), with
/// their page context; and the updates before them.
fn queued_of(snapshot: Option<&RunSnapshot>) -> (Vec<UserUpdate>, Vec<Waiting>) {
    let mut taken = snapshot
        .and_then(|s| s.user_updates.clone())
        .unwrap_or_default();
    let marks = snapshot
        .and_then(|s| s.orchestrator.as_ref()?.get("queued")?.as_array().cloned())
        .unwrap_or_default();
    let queued = taken.split_off(taken.len().saturating_sub(marks.len()));
    let waiting = queued
        .into_iter()
        .zip(marks)
        .map(|(u, mark)| (u.text, mark["context"].as_object().cloned()))
        .collect();
    (taken, waiting)
}

impl Run<'_> {
    /// A checkpoint of the run as it stands. Copies: a store that keeps it does not watch the
    /// loop change it.
    fn snapshot(&self, p: &Progress, result: &RunResult, status: RunStatus) -> RunSnapshot {
        let shared = &self.ctx.shared;
        let top = self.core.config.seed.is_none();
        let updates = self.updates.lock().unwrap().clone();
        let spawned = shared
            .spawn
            .as_ref()
            .map_or(0, |s| s.root.load(Ordering::SeqCst));
        let asked = shared
            .ask_user
            .as_ref()
            .map_or(0, |c| c.asked.load(Ordering::Relaxed));
        RunSnapshot {
            run_id: shared.run_id.clone(),
            started_at: self.started_at,
            status,
            goal: self.goal.clone(),
            session_id: self.session.clone(),
            history: self.journal.as_ref().map(|_| {
                self.ctx
                    .history
                    .iter()
                    .map(|m| ConversationTurn {
                        role: m.role.clone(),
                        content: m.content.clone(),
                    })
                    .collect()
            }),
            plan: p.plan.clone(),
            remaining: p.in_flight.iter().chain(&p.remaining).cloned().collect(),
            trace: result.trace.clone(),
            orchestrator: p.graph.as_ref().map(|g| g.lock().unwrap().clone()),
            done: p.done.clone(),
            findings: p.findings.clone(),
            held_writes: p.held.as_ref().map(StepWrites::records),
            usage: self.usage(),
            iterations: if p.in_flight.is_some() {
                p.iter.saturating_sub(1)
            } else {
                p.iter
            },
            revisions: p.revisions,
            tool_calls: self.counter.calls(),
            applied: result.applied,
            skills: shared
                .skills
                .as_ref()
                .map(|s| s.active_names())
                .unwrap_or_default(),
            discovered: shared.discovered.lock().unwrap().clone(),
            attachments: self.ctx.attachments.len() as u32,
            user_updates: (!updates.is_empty()).then_some(updates),
            escalations: (self.escalations > 0).then_some(self.escalations),
            subagents_spawned: (top && spawned > 0).then_some(spawned),
            questions_asked: (top && asked > 0).then_some(asked),
            page_context: self.ctx.page_context.lock().unwrap().clone(),
            attempt: Some(i64::from(self.attempt)),
            lease_owner: None,
            text: None,
            error: None,
            completed_at: None,
            parked: None,
        }
    }

    /// A note of the graph taken into the run's record. What it returns says the messages it
    /// decided about are delivered.
    fn take_note(
        &self,
        p: &mut Progress,
        result: &mut RunResult,
        state: &GraphState,
        note: GraphNote,
    ) -> Vec<Box<dyn FnOnce() + Send>> {
        match note {
            GraphNote::Visit(visit) => {
                let GraphVisit { record, step } = *visit;
                if let Some(v) = state.lock().unwrap()["visits"].as_array_mut() {
                    v.push(record);
                }
                self.take_visit(p, result, step);
                vec![]
            }
            GraphNote::Decision(weighed) => {
                let taken = self.port.as_ref().map(|c| c.drain_only(&weighed));
                let taken = taken.unwrap_or_default();
                taken
                    .iter()
                    .map(|m| (self.record)(m, "step", true))
                    .collect()
            }
        }
    }

    /// A record of a run that is going. A message to a graph nobody decided about yet is on it as
    /// queued: a run that dies here is resumed with it.
    fn going(&self, p: &Progress, result: &RunResult) -> RunSnapshot {
        let mut snapshot = self.snapshot(p, result, RunStatus::Executing);
        let steered = self.core.steer_nodes();
        let waiting = self.port.as_ref().filter(|_| !steered).map(|c| c.peek());
        if let (Some(waiting), Some(graph)) = (
            waiting.filter(|w| !w.is_empty()),
            &mut snapshot.orchestrator,
        ) {
            // Its context cleaned, as the run's.
            let config = &self.core.page_context_config;
            graph["queued"] = waiting
                .iter()
                .map(|m| {
                    let context = m.context.as_ref()?;
                    clean_page_context(&serde_json::Value::Object(context.clone()), Some(config))
                })
                .map(|context| match context {
                    Some(c) => {
                        let entries = c.entries.into_iter().map(|(k, v)| (k, v.into()));
                        let entries: serde_json::Map<_, _> = entries.collect();
                        serde_json::json!({"context": entries})
                    }
                    None => serde_json::json!({}),
                })
                .collect();
            let updates = snapshot.user_updates.get_or_insert_default();
            updates.extend(waiting.into_iter().map(|m| UserUpdate {
                text: m.text,
                reconciled: false,
            }));
        }
        snapshot
    }

    /// A checkpoint while the graph runs. A stop does not wait for the write: the run's closing
    /// record has what it had, and is written after it ([`Run::late_write_done`]).
    async fn graph_checkpoint(&self, p: &Progress, result: &RunResult) {
        let Some(store) = self.persistence.clone().filter(|_| !self.ctx.aborted()) else {
            return;
        };
        let snapshot = self.going(p, result);
        let mut write = async move { store.on_step_complete(&snapshot).await }.boxed();
        tokio::select! {
            biased;
            written = &mut write => {
                if let Err(err) = written {
                    self.ctx
                        .warn_event(&format!("[persistence] onStepComplete threw: {err}"));
                }
            }
            _ = self.ctx.cancel.cancelled() => *self.late_write.lock().unwrap() = Some(write),
        }
    }

    /// The write a stop went past, ended before the run's last record is written: landing after
    /// it, it would say that the run still goes on. A store that hangs is not waited for longer.
    async fn late_write_done(&self) {
        let late = self.late_write.lock().unwrap().take();
        if let Some(write) = late {
            let _ = tokio::time::timeout(LATE_WRITE_WAIT, write).await;
        }
    }

    /// Hand a checkpoint to the store. Observability, not a correctness boundary: a store that
    /// fails is reported and the run carries on.
    async fn persist(&self, hook: &str, snapshot: RunSnapshot) {
        let Some(store) = &self.persistence else {
            return;
        };
        let written = match hook {
            "onRunStart" => store.on_run_start(&snapshot).await,
            "onRunComplete" => store.on_run_complete(&snapshot).await,
            _ => store.on_step_complete(&snapshot).await,
        };
        if let Err(err) = written {
            self.ctx
                .warn_event(&format!("[persistence] {hook} threw: {err}"));
        }
    }

    async fn checkpoint(&self, p: &Progress, result: &RunResult) {
        if self.persistence.is_some() {
            self.persist("onStepComplete", self.going(p, result)).await;
        }
    }

    /// A graph's visit that finished live, as a step of the run: the trace, the step log, the
    /// findings.
    fn take_visit(&self, p: &mut Progress, result: &mut RunResult, step: StepResult) {
        p.iter += 1;
        result.applied += step.tool_calls.iter().filter(|c| c.ok).count() as u32;
        p.done.push(format!(
            "{} — {}",
            step.step.description,
            clip_for_log(&step.summary, 600)
        ));
        for c in step.tool_calls.iter().filter(|c| c.ok) {
            if self.core.builtins.contains(&c.name) {
                continue;
            }
            p.findings.push(format!(
                "- {}: {}",
                c.name,
                clip_for_log(&c.output.to_string(), 600)
            ));
        }
        while p.findings.len() > 1 && len16(&p.findings.join("\n")) > 6000 {
            p.findings.remove(0);
        }
        result.trace.push(step);
        result.steps = result.trace.len() as u32;
    }

    fn bump(&self, usage: &Usage, phase: &str) {
        (self.ctx.shared.add_usage)(usage, phase);
        // What the replayed calls cost when they were made is part of the run's total (its
        // limits count it) - not spent again, so no `usage` event and not the agent's total.
        if let Some(replayed) = self.journal.as_ref().and_then(|j| j.take_replayed_usage()) {
            self.usage.lock().unwrap().add(&replayed);
        }
    }

    fn usage(&self) -> Usage {
        *self.usage.lock().unwrap()
    }

    fn breach(&self, extra: Option<&Usage>) -> Option<LimitBreach> {
        let mut usage = self.usage();
        if let Some(e) = extra {
            usage.add(e);
        }
        if let Some(b) = check_limits(&usage, Some(&self.core.r.limits)) {
            return Some(b);
        }
        self.counter.exhausted().then(|| LimitBreach {
            kind: "tool-calls".into(),
            tokens: u64::from(self.counter.calls()),
            cap: u64::from(self.core.r.max_tool_calls),
        })
    }

    async fn remember(&self, role: &str, content: &str) {
        if let Some(memory) = &self.memory {
            // Persistence is best-effort.
            let _ = memory
                .append(&self.session, StoredMessage::new(role, content))
                .await;
        }
    }

    /// The assistant's turn as memory keeps it: the answer and, on its last line, the runner's
    /// record of what the turn did. A turn that ended without an answer (stopped, failed) keeps
    /// its record too - when a tool ran; with none there is nothing to keep. Once a run.
    async fn remember_turn(&self, answer: &str, ended: Option<&str>) -> Option<String> {
        let record = self.actions.lock().unwrap().record();
        if self.turn_kept.swap(true, Ordering::SeqCst) {
            return record;
        }
        if !answer.is_empty() || record.is_some() {
            self.remember(
                "assistant",
                &with_action_record(answer, record.as_deref(), ended),
            )
            .await;
        }
        record
    }

    /// What a summary call of this run is made with.
    fn summary_options(&self) -> CompressOptions {
        let core = self.core;
        let seen = core.summary_reasoner.clone();
        // The summaries are the synthesizer's model.
        let synthesizer = self
            .ctx
            .reasoning
            .lock()
            .unwrap()
            .contains(&Stage::Synthesizer);
        CompressOptions {
            reasons: seen.load(Ordering::SeqCst) || synthesizer,
            on_reasoned: Some(CompressNotice::new(move || {
                seen.store(true, Ordering::SeqCst)
            })),
            timeout_ms: Some(core.r.chat_timeout_ms),
            cancel: self.ctx.cancel.clone(),
            ..summary_call_options(&core.config, core.r.compaction.context_window_tokens)
        }
    }

    /// The options of a compaction of the conversation: over `room` estimated tokens, or without
    /// it over the configured characters.
    fn compress_options(&self, room: Option<u64>) -> CompressOptions {
        let r = &self.core.r;
        let options = self.summary_options();
        match room {
            Some(room) => CompressOptions {
                threshold_tokens: Some(room),
                keep_recent: Some(r.compaction.keep_recent_turns),
                max_input_tokens: Some(self.summary_input),
                ..options
            },
            None => CompressOptions {
                max_chars: Some(r.compress_after_chars),
                ..options
            },
        }
    }

    /// The threshold that leaves room for the answer of this run's next call.
    fn reserve_threshold(&self) -> u64 {
        automatic_threshold(
            &self.ctx.config,
            &self.core.r.compaction,
            &self.ctx.reasoning.lock().unwrap(),
        )
    }

    /// The threshold for a compaction of the transcript (`reachable_threshold`): the recent
    /// messages stay as they are, the rest is folded into one summary.
    fn history_threshold(&self, messages: &[StoredMessage]) -> u64 {
        let r = &self.core.r;
        let from = messages
            .len()
            .saturating_sub(r.compaction.keep_recent_turns);
        let kept = estimate_messages_tokens(&messages[from..]);
        reachable_threshold(
            self.reserve_threshold(),
            r.compaction.threshold_tokens,
            self.fixed + kept,
            estimate_messages_tokens(messages).saturating_sub(kept),
            u64::from(r.compaction_budget),
        )
    }
}

impl Agent {
    fn core(&self) -> Arc<Core> {
        self.inner.core()
    }

    /// The estimated size of a prompt past which a run compacts it
    /// ([`crate::config::compaction_threshold_tokens`]): it can come down once a model is seen to
    /// reason.
    pub fn compaction_threshold_tokens(&self) -> u64 {
        let core = self.core();
        automatic_threshold(
            &core.config,
            &core.r.compaction,
            &core.reasoning.lock().unwrap(),
        )
    }

    /// The tokens of every run of this agent so far.
    pub fn usage(&self) -> Usage {
        *self.core().usage.lock().unwrap()
    }

    /// One outcome per server of `mcp_servers`, in declaration order: which connected, why one
    /// did not, whether it needs an authorization. Empty without `mcp_servers`.
    pub fn mcp_results(&self) -> Vec<crate::mcp::McpServerResult> {
        self.inner.mcp().map(|m| m.results()).unwrap_or_default()
    }

    /// The connection to `mcp_servers` (its catalogue, protocols, a stdio server's process
    /// id), when the agent made one - the one in use now (a reconnect replaces it).
    pub fn mcp(&self) -> Option<Arc<crate::mcp::ConnectedMcp>> {
        self.inner.mcp()
    }

    /// How many runs are in flight.
    pub fn active_runs(&self) -> usize {
        self.inner.active_runs()
    }

    /// Connect `mcp_servers` again and mount their tools afresh (the Node core's
    /// `reconnect`): between runs only - it fails while a run is going, while the agent is
    /// closed or another reconnect is in flight. The old connections are closed once the new
    /// ones are in place; a reconnect that fails leaves the agent as it was. What the agent
    /// carries (approvals, usage, its copies of generated skills) is kept.
    pub async fn reconnect(&self) -> Result<()> {
        super::lifecycle::reconnect(&self.inner).await
    }

    /// Close the agent at once ([`Agent::close_with`] with the defaults: no wait for runs,
    /// a 30 s budget for the teardown).
    pub async fn close(&self) {
        self.close_with(CloseOptions::default()).await
    }

    /// Close the agent: no run starts after it; its MCP connections are closed - sessions
    /// ended, streams given up, a stdio server's process ended (SIGTERM, then killed after a
    /// moment). With `wait_for_runs` the runs in flight are waited for first; `timeout_ms` caps
    /// the whole call (a teardown past it is abandoned, said). A run still going fails at its
    /// next call of a server's tool. Safe to call twice. Dropping the last handle of the agent
    /// ends a stdio server's process too, without the orderly goodbye.
    pub async fn close_with(&self, options: CloseOptions) {
        super::lifecycle::close(&self.inner, options).await
    }

    /// The names of the tools the agent mounted, built-ins included.
    pub fn tool_names(&self) -> Vec<String> {
        self.core().tools.keys().cloned().collect()
    }

    /// The strategy in force (`Auto` resolved).
    pub fn tool_selection_strategy(&self) -> ToolSelectionStrategy {
        self.core().strategy
    }

    /// What a pipeline's route call takes from the node's agent: its config, its planner's
    /// model and what the agent learnt about its stages' reasoning.
    #[allow(clippy::type_complexity)]
    pub(crate) fn route_parts(
        &self,
    ) -> (
        Arc<AgentConfig>,
        Arc<ResolvedConfig>,
        Arc<dyn LanguageModel>,
        Arc<Mutex<HashSet<Stage>>>,
    ) {
        let core = self.core();
        // The route call is a language-model call too: behind the agent's shared limits (or,
        // for an agent inside a run, the run's).
        let outer = core.config.outer_run.as_ref();
        let hooks = core
            .config
            .shared_limits
            .clone()
            .or_else(|| outer.and_then(|o| o.shared_limits.clone()));
        let warn: Arc<dyn Fn(String) + Send + Sync> = {
            let w = core.config.on_warning.clone();
            Arc::new(move |m: String| {
                if let Some(w) = &w {
                    w(&m)
                }
            })
        };
        let model = limited(
            &core.planner_model,
            "route",
            hooks.as_ref(),
            outer.map(|o| o.root_run_id.as_str()),
            warn,
        );
        (
            core.config.clone(),
            core.r.clone(),
            model,
            core.reasoning.clone(),
        )
    }

    /// The gate's state: read or change the approval mode between runs.
    pub fn approval(&self) -> Arc<ApprovalState> {
        self.core().approval.clone()
    }

    /// Carry out `goal`. Never fails: a failure is an `error` event and the result's text.
    /// A run that arrives while the agent re-lists a server's tools waits for it and starts on
    /// the new tools; a closed agent, or one that is reconnecting, refuses it.
    pub async fn run(&self, goal: &str, options: RunOptions) -> Result<RunResult> {
        let _active = super::lifecycle::enter(&self.inner, options.cancel.as_ref()).await?;
        let core = self.core();
        self.run_on(core, goal, options).await
    }

    /// With `config.run_lease`: who this agent is to the lease (its `owner`, or a random id made
    /// at `create_agent`). `None` without a lease.
    pub fn lease_owner(&self) -> Option<String> {
        self.core().lease.as_ref().map(|l| l.owner.clone())
    }

    /// A run under the run's lease, when the agent has one: taken before anything of the run
    /// happens (its snapshot is read under it), released however it ends. A run whose lease was
    /// lost fails with the lease's error, whatever it looked like on its way out.
    async fn run_on(
        &self,
        core_arc: Arc<Core>,
        goal: &str,
        options: RunOptions,
    ) -> Result<RunResult> {
        let Some(lease) = core_arc.lease.clone() else {
            return self.run_attempt(core_arc, goal, options, None).await;
        };
        // The run's id, settled before the lease is taken: a refusal leaves no trace.
        let run_id = match (&options.run_id, &options.resume_from_run_id) {
            (Some(_), Some(_)) => {
                return Err(Error::Config(
                    "runId names a fresh run and cannot be combined with resumeFromRunId: a resume keeps the id of the run it resumes".into(),
                ));
            }
            (Some(id), None) => {
                assert_safe_run_id(id, "runId")?;
                id.clone()
            }
            (None, Some(id)) => {
                assert_safe_run_id(id, "resumeFromRunId")?;
                id.clone()
            }
            (None, None) => random_uuid(),
        };
        let held = hold_run_lease(&lease, &run_id).await?;
        let out = self
            .run_attempt(
                core_arc.clone(),
                goal,
                options,
                Some((run_id, held.clone())),
            )
            .await;
        // Lost at the very end, after the last await of the run: it still does not count as
        // done here.
        let lost = held.lost();
        let warn = core_arc.config.on_warning.clone();
        held.release(&move |m: String| {
            if let Some(w) = &warn {
                w(&m)
            }
        })
        .await;
        match lost {
            Some(err) => Err(err),
            None => out,
        }
    }

    async fn run_attempt(
        &self,
        core_arc: Arc<Core>,
        goal: &str,
        options: RunOptions,
        leased: Option<(String, Arc<HeldRunLease>)>,
    ) -> Result<RunResult> {
        let core = &*core_arc;
        // The run's thinking in place of the config's: every stage without an entry of its own.
        let viewed;
        let config = match &options.thinking {
            Some(thinking) => {
                let mut view = (*core.config).clone();
                view.thinking = Some(thinking.clone());
                viewed = Arc::new(view);
                &viewed
            }
            None => &core.config,
        };
        // The attachments, checked before anything is emitted or spent: a bad one is the
        // caller's error.
        // Audio among the files is transcribed (`media.transcription_model`) and travels as text
        // from then on; without that model it is refused here, before anything is spent.
        let (audio, other_files): (Vec<RunFile>, Vec<RunFile>) = options
            .files
            .iter()
            .cloned()
            .partition(crate::media::looks_like_audio);
        if !audio.is_empty() {
            if core.media.as_ref().is_none_or(|m| !m.transcribes()) {
                return Err(crate::media::no_transcription_error());
            }
            crate::media::check_attached_audio(&audio)?;
        }
        let files: Vec<RunFile> = options.images.iter().chain(&other_files).cloned().collect();
        let attachments = Arc::new(attachment_parts(&files)?);
        let attachment_kinds: Arc<Vec<AttachmentKind>> =
            Arc::new(files.iter().map(attachment_kind).collect());
        let s3_attachment = files
            .iter()
            .position(crate::attachments::is_s3_attachment)
            .map(|i| attachment_kinds[i]);
        let seed = config.seed.clone();
        // A helper's run and a graph node's write no checkpoint: the run that started them does.
        let persistence = match (&seed, &leased) {
            (Some(_), _) => None,
            // Under the run's lease: once it is lost, nothing more is written.
            (None, Some((_, held))) => config.persistence.clone().map(|inner| {
                Arc::new(FencedPersistence {
                    inner,
                    held: held.clone(),
                }) as Arc<dyn RunPersistence>
            }),
            (None, None) => config.persistence.clone(),
        };
        let resume_id = options.resume_from_run_id.as_deref();
        // Validated BEFORE anything is emitted or spent: a bad id is the caller's error.
        let own_run_id =
            resolve_run_id(persistence.as_deref(), options.run_id.as_deref(), resume_id).await?;
        let resumed = resolve_resume(persistence.as_deref(), resume_id).await?;
        // A resumed run is the SAME run: its goal, session and id come from the checkpoint.
        let run_id = match (&resumed, own_run_id) {
            (Some(r), _) => r.run_id.clone(),
            (None, Some(id)) => id,
            (None, None) => leased
                .as_ref()
                .map_or_else(random_uuid, |(id, _)| id.clone()),
        };
        // `attempt` is 1 for a fresh run and one more for every resume; `seq` counts the events
        // of one attempt from 1 - (attempt, seq) is their total order across crashes.
        let attempt = resumed.as_ref().map_or(1, resume_attempt_of);
        let goal_text = resumed
            .as_ref()
            .map_or(goal, |r| r.goal.as_str())
            .trim()
            .to_string();
        let goal = goal_text.as_str();
        let mut result = RunResult {
            run_id: run_id.clone(),
            goal: goal.to_string(),
            final_text: String::new(),
            plan: Plan::default(),
            trace: vec![],
            steps: 0,
            applied: 0,
            stopped: false,
            usage: Usage::default(),
            skills: vec![],
            budget_exceeded: None,
            undelivered: None,
            action_record: None,
            parked: None,
            page_note: None,
            failed_final: false,
        };
        if goal.is_empty() {
            return Ok(result);
        }
        // The page context: the checkpoint's on a resume, else this run's, cleaned against the
        // config. Never a policy input: only the prompts read it.
        let page_context = Arc::new(Mutex::new(match &resumed {
            Some(r) => r.page_context.clone(),
            None => options
                .context
                .as_ref()
                .and_then(|c| clean_page_context(c, Some(&core.page_context_config))),
        }));
        let page_note = page_context_note(page_context.lock().unwrap().as_ref());
        if !page_note.is_empty() {
            result.page_note = Some(page_note);
        }
        // The call journal: read BEFORE the attempt is recorded - a store that cannot hand the
        // journal over refuses the resume, and an answer that cannot be taken refuses it too:
        // the refused resume leaves no trace. A run started from a tool call of a journaled run
        // (a helper, an in-process subagent) gets a scope of its own in that run's journal.
        let outer_call = config.outer_run.as_ref().and_then(|o| o.journal.clone());
        let journal_hook = match &outer_call {
            Some(_) => None,
            None => persistence.as_ref().and_then(|p| p.journal()),
        };
        if journal_hook.is_none() && outer_call.is_none() {
            check_no_journal(
                &run_id,
                resumed
                    .as_ref()
                    .is_some_and(|r| r.status == RunStatus::Waiting),
                options.answers.as_ref(),
            )?;
        }
        let recorded = match (&journal_hook, &resumed) {
            (Some(hook), Some(r)) => {
                let warn = config.on_warning.clone();
                load_journal(&**hook, &r.run_id, &move |m: &str| {
                    if let Some(w) = &warn {
                        w(m)
                    }
                })
                .await?
            }
            _ => vec![],
        };
        let host_cancel = options.cancel.clone().unwrap_or_default();
        // The journal of the task the run works on: its own, or that of the run that started it.
        let undo = options
            .undo
            .clone()
            .or_else(|| seed.as_ref().and_then(|s| s.undo.clone()));
        // With a journal the run has a token of its own under the host's: an append that fails
        // or a park stops the run without cancelling what the host passed.
        // So has a run under a lease: a lost lease stops the run at once, its tools included.
        // And one on a task's undo journal: an undo stops it.
        let cancel = match (&journal_hook, &outer_call, &leased) {
            (None, None, None) if undo.is_none() => host_cancel.clone(),
            _ => host_cancel.child_token(),
        };
        // Listed until the run returns: an undo of the task stops it and waits for it. A helper
        // and a node end with the run that started them.
        let _running = options.undo.as_ref().map(|u| u.running(cancel.clone()));
        let journal = match (journal_hook, &outer_call) {
            (_, Some(call)) => Some(Arc::new(JournalScope::nested(call, cancel.clone()))),
            (Some(hook), None) => {
                let parked = resumed
                    .as_ref()
                    .filter(|r| r.status == RunStatus::Waiting)
                    .and_then(|r| r.parked.as_ref())
                    .map_or(&[][..], |p| p.items.as_slice());
                Some(Arc::new(
                    JournalScope::open(
                        hook,
                        &run_id,
                        attempt,
                        recorded,
                        parked,
                        options.answers.as_ref(),
                        cancel.clone(),
                    )?
                    .with_output_sanitizer(config.output_sanitizer.clone()),
                ))
            }
            (None, None) => None,
        };
        // The resumed attempt goes on record before it says anything: a crash before its first
        // checkpoint must not let the next resume reuse the number.
        if let (Some(store), Some(r)) = (&persistence, &resumed) {
            record_resume(&**store, r, attempt).await?;
        }
        if let Some(r) = &resumed {
            result.trace = r.trace.clone();
            result.steps = r.trace.len() as u32;
            result.applied = r.applied;
            result.plan = r.plan.clone();
        }
        let person_answers = Arc::new(AtomicU64::new(0));
        let seq = Arc::new(AtomicU64::new(0));
        // What the turn DID, read from its own events as they are emitted (and, resuming, from
        // the calls of the steps already done): memory keeps it with the answer.
        // The tools that write or delete a workspace file, by their binding (any prefix): the
        // action record keeps the paths they wrote.
        let file_ops: HashMap<String, &'static str> = core
            .tools
            .iter()
            .filter_map(|(name, t)| {
                t.file_binding
                    .as_ref()
                    .filter(|b| b.op == "write" || b.op == "delete")
                    .map(|b| (name.clone(), b.op))
            })
            .collect();
        let file_op: Option<crate::memory::action_record::ActionFileOp> = (!file_ops.is_empty())
            .then(|| {
                Arc::new(move |name: &str| file_ops.get(name).copied())
                    as crate::memory::action_record::ActionFileOp
            });
        let actions = Arc::new(Mutex::new(ActionRecorder::new(file_op)));
        if let Some(r) = &resumed {
            let mut a = actions.lock().unwrap();
            for call in r.trace.iter().flat_map(|t| &t.tool_calls) {
                a.add(call);
            }
        }
        let emit_tagged: TaggedEmit = {
            let (on_event, answers) = (options.on_event.clone(), person_answers.clone());
            let actions = actions.clone();
            Arc::new(move |event: AgentEvent, tag: Option<&NodeTag>| {
                actions.lock().unwrap().observe(&event);
                if let AgentEvent::UserQuestionAnswered {
                    automatic: false,
                    action,
                    ..
                } = &event
                    && (action == "choice" || action == "other")
                {
                    answers.fetch_add(1, Ordering::SeqCst);
                }
                let envelope =
                    EventEnvelope::new(event, seq.fetch_add(1, Ordering::SeqCst) + 1, attempt)
                        .tagged(tag);
                if let Some(f) = &on_event {
                    f(&envelope)
                }
            })
        };
        let emit: Emit = {
            let tagged = emit_tagged.clone();
            Arc::new(move |event: AgentEvent| tagged(event, None))
        };
        if let Some((_, held)) = &leased {
            let (emit, cancel) = (emit.clone(), cancel.clone());
            held.on_lost(Box::new(move |event: &AgentEvent| {
                emit(event.clone());
                cancel.cancel();
            }));
        }
        let usage = Arc::new(Mutex::new(
            resumed.as_ref().map(|r| r.usage).unwrap_or_default(),
        ));
        let add_usage: Arc<dyn Fn(&Usage, &str) + Send + Sync> = {
            let (usage, emit, agent) = (usage.clone(), emit.clone(), core_arc.clone());
            Arc::new(move |u: &Usage, phase: &str| {
                usage.lock().unwrap().add(u);
                agent.usage.lock().unwrap().add(u);
                emit(AgentEvent::Usage {
                    phase: phase.to_string(),
                    usage: *u,
                });
            })
        };
        let counter = Arc::new(CallCounter::resumed(
            core.r.max_tool_calls,
            seed.as_ref().map(|s| s.count_parent.clone()),
            resumed.as_ref().map_or(0, |r| r.tool_calls),
        ));
        let ask_channel = match (&seed, &config.ask_route) {
            (Some(s), _) => s.ask_user.clone(),
            // A host-defined subagent that may ask asks through the run that called it.
            (None, Some(route)) if config.ask_user.is_some() => Some(route.clone()),
            (None, _) => config
                .ask_user
                .as_ref()
                .map(AskUserChannel::new)
                .transpose()?,
        };
        if let (Some(r), Some(channel), None, None) =
            (&resumed, &ask_channel, &seed, &config.ask_route)
        {
            channel
                .asked
                .store(r.questions_asked.unwrap_or(0), Ordering::Relaxed);
        }
        let spawn = core.spawn.clone().map(|deps| {
            let usage = usage.clone();
            Arc::new(create_spawn_run(
                deps,
                seed.as_ref(),
                Arc::new(move || *usage.lock().unwrap()),
                options.thinking.clone(),
            ))
        });
        if let (Some(r), Some(spawn), None) = (&resumed, &spawn, &seed) {
            spawn
                .root
                .store(r.subagents_spawned.unwrap_or(0), Ordering::SeqCst);
        }
        // The run's control: the host's, or - for a helper - the one of the run that started it.
        // Resumed with a message that still waits, and no control of the host's: it needs a queue.
        let (had, waiting) = queued_of(resumed.as_ref());
        let port = options
            .control
            .clone()
            .or_else(|| (!waiting.is_empty()).then(crate::agent::RunControl::new));
        let steer = seed.as_ref().and_then(|s| s.steer.clone());
        let control = port
            .clone()
            .or_else(|| seed.as_ref().and_then(|s| s.control.clone()));
        // The run's own directory: made by the first tool that writes there, removed at the end.
        // A run inside another one writes into that run's instead, and leaves it.
        let owner = config.run_dir.as_ref();
        let sandbox_removed = owner.map(|o| o.removed.clone()).unwrap_or_default();
        let sandbox_dir = owner.map(|o| o.path.clone()).unwrap_or_else(|| {
            config
                .sandbox_root
                .clone()
                .filter(|r| !r.as_os_str().is_empty())
                .unwrap_or_else(|| std::env::temp_dir().join("agent-sandbox"))
                .join(&run_id)
        });
        let usage_now: Arc<dyn Fn() -> Usage + Send + Sync> = {
            let usage = usage.clone();
            Arc::new(move || *usage.lock().unwrap())
        };
        let shared = Arc::new(RunShared {
            undo,
            input_sanitizer: config.input_sanitizer.clone(),
            sandbox_dir: Some(sandbox_dir.clone()),
            sandbox_removed: sandbox_removed.clone(),
            media: Arc::default(),
            usage_now,
            emit: emit.clone(),
            step: Mutex::new(None),
            cancel: cancel.clone(),
            run_id: run_id.clone(),
            approval: core.approval.clone(),
            counter: counter.clone(),
            clock: seed
                .as_ref()
                .map(|s| s.clock.clone())
                .unwrap_or_else(|| Arc::new(WaitClock::new())),
            ask_user: ask_channel.clone(),
            subagent: seed.as_ref().map(|s| s.subagent.clone()),
            add_usage,
            builtins: core.builtins.iter().cloned().collect(),
            discovered: Mutex::new(
                resumed
                    .as_ref()
                    .map(|r| r.discovered.clone())
                    .unwrap_or_default(),
            ),
            spawn,
            skills: core
                .book
                .as_ref()
                .map(|_| Arc::new(SkillRunState::default())),
            // One count of the questions asked of the user per run the HOST started.
            elicitations: seed
                .as_ref()
                .map(|s| s.elicitations.clone())
                .unwrap_or_else(|| Arc::new(AtomicU32::new(0))),
            control,
            parent_mcp_skills: seed.as_ref().map(|s| s.mcp_skills.clone()),
            journal: journal.clone(),
            max_tool_output_chars: core.r.compaction.max_tool_output_chars,
            step_writes: Mutex::new(None),
            fetched: Mutex::new(vec![]),
            outer: outer_of(config, &run_id),
        });
        if let Some(journal) = &journal {
            journal.attach(emit.clone());
        }
        // A stage's model: behind the run's shared limits (asked with the stage the call is
        // for), then behind its journal (outside: a replayed call never reaches the limits).
        let limits = shared
            .outer
            .shared_limits
            .clone()
            .map(|hooks| (hooks, shared.outer.root_run_id.clone()));
        let journaled =
            |model: &Arc<dyn LanguageModel>, limit_stage: &'static str, stage: &'static str| {
                let model = match &limits {
                    Some((hooks, root)) => {
                        limited(model, limit_stage, Some(hooks), Some(root), warn_of(&emit))
                    }
                    None => model.clone(),
                };
                match &journal {
                    Some(scope) => Arc::new(JournaledModel {
                        inner: model,
                        stage,
                        scope: scope.clone(),
                        inside: None,
                    }) as Arc<dyn LanguageModel>,
                    None => model,
                }
            };
        let memory = config.memory.clone();
        let session = match &resumed {
            Some(r) => r.session_id.clone(),
            None => options
                .session_id
                .clone()
                .unwrap_or_else(|| core.r.session_id.clone()),
        };
        // What the user says while the run goes: taken at a boundary, recorded in the run's
        // state (and its snapshots), announced, and kept in the conversation.
        let updates: Arc<Mutex<Vec<UserUpdate>>> = Arc::new(Mutex::new(had));
        let record: RecordMessage = {
            let (updates, emit) = (updates.clone(), emit.clone());
            let (memory, session) = (memory.clone(), session.clone());
            let (page_context, page_config) =
                (page_context.clone(), core.page_context_config.clone());
            Arc::new(move |m: &QueuedMessage, at: &str, reconciled: bool| {
                updates.lock().unwrap().push(UserUpdate {
                    text: m.text.clone(),
                    reconciled,
                });
                // A context sent with the message replaces the run's: only the latest one is
                // shown.
                let sent = m.context.as_ref().and_then(|c| {
                    clean_page_context(&serde_json::Value::Object(c.clone()), Some(&page_config))
                });
                if let Some(sent) = &sent {
                    *page_context.lock().unwrap() = Some(sent.clone());
                }
                let (m, at, emit) = (m.clone(), at.to_string(), emit.clone());
                let (memory, session) = (memory.clone(), session.clone());
                Box::new(move || {
                    emit(AgentEvent::MessageDelivered {
                        id: m.id,
                        text: m.text.clone(),
                        at,
                    });
                    if let Some(sent) = &sent {
                        emit(AgentEvent::PageContext {
                            keys: page_context_keys(Some(sent)),
                            at: "message".to_string(),
                            dropped: sent.dropped,
                        });
                    }
                    if let Some(memory) = memory {
                        let text = with_page_context_note(&m.text, sent.as_ref());
                        // Persistence is best-effort.
                        tokio::spawn(async move {
                            let _ = memory
                                .append(&session, StoredMessage::new("user", &text))
                                .await;
                        });
                    }
                })
            })
        };
        let deliver: Arc<dyn Fn(&str) -> Vec<QueuedMessage> + Send + Sync> = {
            let (port, record) = (port.clone(), record.clone());
            Arc::new(move |at: &str| {
                let Some(port) = &port else { return vec![] };
                let taken = port.drain();
                for m in &taken {
                    record(m, at, false)();
                }
                taken
            })
        };
        let skills_state = shared.skills.clone();
        let run_shared = shared.clone();
        let active_skills: Arc<dyn Fn() -> Option<String> + Send + Sync> = {
            let (state, book) = (skills_state.clone(), core.book.clone());
            Arc::new(move || match (&state, &book) {
                (Some(s), Some(b)) => b.render_active(s),
                _ => None,
            })
        };
        let skills_index = core.book.as_ref().and_then(|b| b.index());
        let fixed = 1500
            + estimate_tokens(config.mcp_instructions.as_deref().unwrap_or(""))
            + estimate_tokens(config.system_prompt.as_deref().unwrap_or(""))
            + if core.strategy == ToolSelectionStrategy::Search {
                core.tool_def_tokens.min(3000)
            } else {
                core.tool_def_tokens
            }
            + estimate_tokens(&format!("{}\n", skills_index.as_deref().unwrap_or("")));
        // A graph's node that is told the person's messages, or was on the attempt it resumes.
        let told = port.is_none()
            && seed.is_some()
            && (steer.is_some() || journal.as_ref().is_some_and(|j| j.was_told()));
        let ctx = RunCtx {
            config: config.clone(),
            r: core.r.clone(),
            planner_model: journaled(&core.planner_model, "planner", "planner"),
            replanner_model: journaled(&core.planner_model, "replanner", "planner"),
            executor_model: journaled(&core.executor_model, "executor", "executor"),
            synthesizer_model: journaled(&core.synthesizer_model, "synthesizer", "synthesizer"),
            planner_prompted: core.planner_prompted,
            executor_prompted: core.executor_prompted,
            tools: wrap_tools_for_run(&core.tools, &shared),
            tool_catalog: core.tool_catalog.clone(),
            strategy: core.strategy,
            builtins: core.builtins.clone(),
            notebook: core.notebook.clone(),
            subagents: core.spawn.is_some(),
            ask_user: ask_channel.is_some() && core.tools.contains_key(ASK_USER_TOOL),
            // The prompts mention run_js only while it is the sandbox's own tool (not filtered
            // out, not replaced by a host's tool of the same name); a helper or a graph node
            // given the caller's run_js gets the sentences with it.
            sandbox: core
                .tools
                .get(crate::texts::ENGINE__RUN_JS_TOOL)
                .is_some_and(|t| t.sandbox),
            sandbox_files: core
                .tools
                .get(crate::texts::ENGINE__RUN_JS_TOOL)
                .is_some_and(|t| t.sandbox && t.sandbox_files),
            learning_nudge: core.learning_nudge,
            book: core.book.clone(),
            active_skills,
            emit: emit.clone(),
            emit_tagged,
            cancel: cancel.clone(),
            shared,
            history: vec![],
            reasoning: core.reasoning.clone(),
            user_updates: {
                let updates = updates.clone();
                Arc::new(move || {
                    let said = updates.lock().unwrap();
                    said.iter().map(|u| u.text.clone()).collect()
                })
            },
            updates_shared: told,
            take_round_updates: if port.is_some() {
                let deliver = deliver.clone();
                Some(Arc::new(move || {
                    deliver("round").into_iter().map(|m| m.text).collect()
                }))
            } else if told {
                // A node of a graph at work is told what the person sent the run, at its own next
                // round. It needs no weighing here: the graph editor of the run weighs it at the
                // wave's boundary.
                let (updates, emit, journal) = (updates.clone(), emit.clone(), journal.clone());
                Some(Arc::new(move || {
                    let live = || match &steer {
                        Some(steer) => steer.take(),
                        None => vec![],
                    };
                    let said = match &journal {
                        Some(journal) => journal.tell(live),
                        None => live(),
                    };
                    for m in &said {
                        updates.lock().unwrap().push(UserUpdate {
                            text: m.text.clone(),
                            reconciled: true,
                        });
                        emit(AgentEvent::MessageDelivered {
                            id: m.id.clone(),
                            text: m.text.clone(),
                            at: "round".to_string(),
                        });
                    }
                    said.into_iter().map(|m| m.text).collect()
                }))
            } else {
                None
            },
            attachments,
            attachment_kinds: attachment_kinds.clone(),
            attachments_note: None,
            page_context: page_context.clone(),
            executor_window: None,
            tiers: core.tiers.as_ref().map(|t| {
                Arc::new(ExecutorTiers {
                    by_tier: t
                        .by_tier
                        .iter()
                        .map(|(tier, m)| {
                            (
                                *tier,
                                TierModel {
                                    model: journaled(&m.model, "executor", "executor"),
                                    prompted: m.prompted,
                                    id: m.id.clone(),
                                    window_tokens: m.window_tokens,
                                },
                            )
                        })
                        .collect(),
                    configured: t.configured.clone(),
                    escalation: t.escalation,
                })
            }),
        };
        let mut run = Run {
            core,
            ctx,
            session,
            memory,
            usage: usage.clone(),
            counter,
            person_answers,
            fixed,
            summary_input: (core.r.compaction.context_window_tokens as f64 * 0.6).floor() as u64,
            summary_model: journaled(&core.synthesizer_model, "compaction", "compaction"),
            route_model: journaled(&core.planner_model, "route", "planner"),
            // A helper never orchestrates; a resume keeps the mode it started in (a checkpoint
            // this core resumes is a plan's).
            mode: match (&seed, &core.node_deps, &resumed) {
                (None, Some(_), None) => options.mode.unwrap_or(config.mode),
                _ => AgentMode::Plan,
            },
            thinking: options.thinking.clone(),
            started_at: resumed.as_ref().map_or_else(now_ms, |r| r.started_at),
            resumed,
            persistence,
            attempt,
            goal: goal.to_string(),
            updates,
            deliver,
            record,
            port: port.clone(),
            journal: journal.clone(),
            boundary: None,
            attached_mark: attached_mark(&files),
            escalations: 0,
            actions: actions.clone(),
            turn_kept: AtomicBool::new(false),
            late_write: Mutex::default(),
        };
        run.escalations = run
            .resumed
            .as_ref()
            .and_then(|r| r.escalations)
            .unwrap_or(0);
        emit(AgentEvent::RunStart {
            goal: goal.to_string(),
            run_id: Some(run_id),
            resumed: run.resumed.as_ref().map(|r| RunResumed {
                completed_steps: r.trace.len(),
                remaining_steps: r.remaining.len(),
            }),
        });
        if run.resumed.is_none() {
            let start = page_context.lock().unwrap().clone();
            if let Some(start) = start {
                emit(AgentEvent::PageContext {
                    keys: page_context_keys(Some(&start)),
                    at: "run".to_string(),
                    dropped: start.dropped,
                });
            }
        }
        if let Some(r) = &run.resumed {
            run.ctx.log(
                "info",
                &format!(
                    "[resume] continuing run {} from step {}/{} (iterations={}, revisions={})",
                    r.run_id,
                    r.trace.len(),
                    r.trace.len() + r.remaining.len(),
                    r.iterations,
                    r.revisions
                ),
            );
        }
        if let Some(port) = &port {
            // What still waited for the graph editor when the resumed run was cut off waits for
            // it again.
            port.attach(emit.clone(), waiting);
        }
        let planning = options.planning.unwrap_or(config.planning);
        let mut progress = Progress::default();
        // What the executor model takes: a kind it is known (or said) not to take ends the run
        // here, before a token is spent, with a message a person can act on.
        let text_only = core.executor_prompted;
        let executor = &*core.executor_model;
        // An s3:// location is read by Amazon Bedrock only: every model that sees the
        // attachments (planner, executor and its tiers, synthesizer) must be one.
        let not_s3 = s3_attachment.and_then(|kind| {
            let mut models: Vec<&Arc<dyn LanguageModel>> = vec![
                &core.planner_model,
                &core.executor_model,
                &core.synthesizer_model,
            ];
            if let Some(t) = &core.tiers {
                models.extend(t.by_tier.values().map(|m| &m.model));
            }
            models
                .into_iter()
                .find(|m| !crate::attachments::reads_s3(m.as_ref()))
                .map(|m| (kind, model_label(m.as_ref())))
        });
        let refused = attachment_kinds.iter().copied().find(|kind| {
            accepts(
                *kind,
                config.inputs.as_ref(),
                config.vision,
                executor,
                text_only,
            ) == Some(false)
        });
        // The audio the user attached, transcribed once, here (a resumed run's saved goal
        // already carries it).
        let attached = match (&core.media, audio.is_empty() || run.resumed.is_some()) {
            (Some(media), false) if refused.is_none() && not_s3.is_none() => {
                let tool_run = ToolRun {
                    run_id: result.run_id.clone(),
                    step: None,
                    subagent: None,
                    shared: run_shared.clone(),
                    journal: None,
                    item_id: None,
                    site: None,
                    undo: None,
                    files: Arc::default(),
                };
                Some(media.attach(goal, &audio, Some(&tool_run), &cancel).await)
            }
            _ => None,
        };
        let goal_with_audio;
        let outcome = match (refused, attached) {
            _ if not_s3.is_some() => {
                let (kind, label) = not_s3.unwrap_or((AttachmentKind::File, String::new()));
                Err(unsupported_attachment(
                    &label,
                    kind,
                    Some("an s3:// location is read by Amazon Bedrock only"),
                ))
            }
            (Some(kind), _) => Err(unsupported_attachment(
                &model_label(executor),
                kind,
                text_only.then_some("it runs in the text-only prompted tool mode"),
            )),
            (None, Some(Err(err))) => Err(err),
            (None, attached) => {
                let goal = match attached {
                    Some(Ok(g)) => {
                        goal_with_audio = g;
                        run.goal = goal_with_audio.clone();
                        result.goal = goal_with_audio.clone();
                        goal_with_audio.as_str()
                    }
                    _ => goal,
                };
                run.run_core(goal, planning, &mut result, &mut progress)
                    .await
            }
        };
        // The run's directory goes with the run, unless the host keeps it. A run inside another
        // leaves it to the owner; one that outlived the owner may have made it again.
        let goes = match owner {
            None => !config.keep_sandbox,
            Some(owner) => owner.removed.load(Ordering::SeqCst),
        };
        if goes {
            sandbox_removed.store(true, Ordering::SeqCst);
            let _ = tokio::fs::remove_dir_all(&sandbox_dir).await;
        }
        result.usage = *usage.lock().unwrap();
        if let Some(state) = &skills_state {
            result.skills = state.active_names();
        }
        let mut failure = None;
        // A journal that could not be written ended the run: a failure, not a stop.
        let outcome = match journal.as_ref().and_then(|j| j.fatal()) {
            Some(err) => Err(err),
            None => outcome,
        };
        let journal_failed = matches!(&outcome, Err(Error::Journal(_)));
        if !journal_failed && let Some(j) = &journal {
            // A run inside a tool call that parked just ends: the call above it parks the run.
            if j.is_nested() && j.scope_parked() {
                return Err(Error::RunParked);
            }
            if let Some(items) = j.parked_items() {
                result.usage = *usage.lock().unwrap();
                let mut parked = run.park(items, &progress, result).await;
                if let (Some(port), Ok(r)) = (&port, &mut parked) {
                    r.undelivered = Some(port.detach());
                }
                return parked;
            }
        }
        match outcome {
            Ok(()) => {}
            Err(_) if !journal_failed && cancel.is_cancelled() => {
                emit(AgentEvent::Stopped {});
                result.stopped = true;
            }
            Err(err) => {
                emit(AgentEvent::Error {
                    phase: "run".into(),
                    error: err.to_string(),
                    code: None,
                });
                result.final_text = err.to_string();
                result.failed_final = err.is_final();
                failure = Some(err.to_string());
            }
        }
        // A run that ended without its answer keeps what it did in memory too.
        if result.stopped || failure.is_some() {
            let ended = if result.stopped { "stopped" } else { "failed" };
            result.action_record = run.remember_turn("", Some(ended)).await;
        }
        // The run is over: whatever is still queued comes back to the caller.
        if let Some(port) = &port {
            result.undelivered = Some(port.detach());
        }
        // The record is closed in one place, however the run ended.
        if progress.started && run.persistence.is_some() {
            let status = match (&failure, result.stopped) {
                (Some(_), _) => RunStatus::Failed,
                (None, true) => RunStatus::Cancelled,
                (None, false) => RunStatus::Complete,
            };
            // Stopped or failed inside a step, with a journal: the record is the run as it
            // stood when that step began - the resume replays the step from its first call.
            let mut closing = match (run.boundary.take(), &progress.in_flight, status) {
                (Some(mut at), Some(_), RunStatus::Failed | RunStatus::Cancelled) => {
                    at.status = status;
                    at
                }
                _ => run.snapshot(&progress, &result, status),
            };
            closing.text = Some(result.final_text.clone());
            closing.error = failure;
            closing.completed_at = Some(now_ms());
            run.late_write_done().await;
            run.persist("onRunComplete", closing).await;
        }
        Ok(result)
    }
}

impl Run<'_> {
    /// The run parks: what its round waits for goes on record (status `waiting`, the run as it
    /// stood when the step began), and `run()` returns with it. A park that is not on record
    /// could not be resumed with its answers: then the run fails.
    async fn park(
        &mut self,
        items: Vec<ParkedItem>,
        p: &Progress,
        mut result: RunResult,
    ) -> Result<RunResult> {
        let run_id = result.run_id.clone();
        let parked = ParkedRun {
            run_id: run_id.clone(),
            items,
            at: now_ms(),
        };
        let mut snapshot = self
            .boundary
            .take()
            .unwrap_or_else(|| self.snapshot(p, &result, RunStatus::Executing));
        snapshot.status = RunStatus::Waiting;
        snapshot.text = None;
        snapshot.error = None;
        snapshot.completed_at = None;
        // What the user said during the step is kept: forgetting it would be worse than a
        // replay that diverges on it.
        let updates = self.updates.lock().unwrap().clone();
        snapshot.user_updates = (!updates.is_empty()).then_some(updates);
        snapshot.parked = Some(parked.clone());
        // (No checkpoint is still being written: a stop went past it, and a stopped graph never
        // comes to the boundary it would park at.)
        if let Some(store) = &self.persistence
            && let Err(err) = store.on_run_park(&snapshot).await
        {
            let message = format!(
                "[park] persistence.onRunPark threw while parking run {run_id}; the run could not park: {err}"
            );
            (self.ctx.emit)(AgentEvent::Error {
                phase: "execute".into(),
                error: message.clone(),
                code: None,
            });
            let mut failed = snapshot.clone();
            failed.status = RunStatus::Failed;
            failed.parked = None;
            failed.error = Some(message.clone());
            failed.completed_at = Some(now_ms());
            self.persist("onRunComplete", failed).await;
            return Err(Error::msg(message));
        }
        if let Some(journal) = &self.journal {
            for id in journal.unused_answers() {
                self.ctx.log("warn", &format!(
                    "[resume] the answer for \"{id}\" was not used: the run did not come to that item again (its replay diverged before it)"
                ));
            }
        }
        (self.ctx.emit)(AgentEvent::RunParked {
            items: parked.items.clone(),
            at: parked.at,
        });
        result.trace = snapshot.trace.clone();
        result.steps = result.trace.len() as u32;
        result.final_text = String::new();
        result.parked = Some(parked);
        Ok(result)
    }

    fn check_abort(&self) -> Result<()> {
        if self.ctx.aborted() {
            Err(Error::aborted())
        } else {
            Ok(())
        }
    }

    async fn run_core(
        &mut self,
        goal: &str,
        planning: Planning,
        result: &mut RunResult,
        p: &mut Progress,
    ) -> Result<()> {
        let core = self.core;
        let r = &core.r;
        // A known small window means compacting by tokens even without a configured
        // `compaction` (the characters threshold knows nothing of the window).
        let by_tokens = core.config.compaction.is_some() || core.model_window.is_some();
        let summary_model = self.summary_model.clone();
        let emit = self.ctx.emit.clone();

        // The conversation so far, compacted first when it no longer fits.
        let resumed = self.resumed.clone();
        let deliver = self.deliver.clone();
        // A resumed run picks its steps up where they stood: the conversation is not read again.
        // With a journal the checkpoint carries the conversation its prompts were written with:
        // a replayed call is asked with the same prompt.
        let mut history = match (&self.memory, &resumed) {
            (Some(m), None) => m.load(&self.session).await.unwrap_or_default(),
            (_, Some(at)) => at
                .history
                .iter()
                .flatten()
                .map(|t| StoredMessage::new(&t.role, &t.content))
                .collect(),
            _ => vec![],
        };
        // One attempt a run: once the summariser has written none, the rest of the run compacts
        // without asking it (and without paying for it again).
        let summary_failed = Raised::default();
        if resumed.is_none() && by_tokens && r.compaction.auto && !history.is_empty() {
            let before = estimate_messages_tokens(&history);
            let threshold = self.history_threshold(&history);
            if before + self.fixed > threshold {
                let fallback = Raised::default();
                let options = CompressOptions {
                    on_summary_failed: Some(summary_failed.notice()),
                    on_fallback: Some(fallback.notice()),
                    ..self.compress_options(Some(threshold.saturating_sub(self.fixed).max(1)))
                };
                let (compacted, spent) =
                    compress_history(history.clone(), &*summary_model, &options).await;
                if let Some(u) = &spent {
                    self.bump(u, "compact");
                }
                if compacted != history {
                    history = compacted;
                    // A fallback is for what this run sends: the stored transcript stays whole,
                    // so that a later run summarises it.
                    if !fallback.raised()
                        && let Some(m) = &self.memory
                    {
                        let _ = m.replace(&self.session, history.clone()).await;
                    }
                    emit(AgentEvent::ContextCompacted {
                        scope: "history".into(),
                        before_tokens: before,
                        after_tokens: estimate_messages_tokens(&history),
                        fallback: fallback.raised(),
                    });
                }
            }
        }
        self.check_abort()?;
        self.ctx.history = history
            .iter()
            .map(|m| HistoryMessage {
                role: m.role.clone(),
                content: m.content.clone(),
            })
            .collect();
        // No file now, but one in an earlier turn: the model is told, or it answers about a
        // file it cannot see.
        if self.ctx.attachments.is_empty()
            && history
                .iter()
                .any(|m| m.role == "user" && has_attached_mark(&m.content))
        {
            self.ctx.attachments_note = Some(PROMPTS__NO_ATTACHMENT_NOTE.to_string());
        }
        if resumed.is_none() {
            let said = format!(
                "{}{}",
                with_page_context_note(
                    &neutralize_action_records(goal),
                    self.ctx.page_context.lock().unwrap().as_ref()
                ),
                self.attached_mark
            );
            self.remember("user", &said).await;
        }
        // A resumed run's skills are active again; an MCP server's is read (verified, let in)
        // first, and one that cannot be is left out.
        if let (Some(r), Some(book), Some(state)) = (&resumed, &core.book, &self.ctx.shared.skills)
        {
            for name in &r.skills {
                if let Err(e) = acquire_mcp_skill(
                    book,
                    name,
                    Some(&self.ctx.shared),
                    None,
                    &self.ctx.shared.cancel,
                )
                .await
                {
                    self.check_abort()?;
                    self.ctx
                        .warn_event(&format!("[skills] {name} is not loaded: {e}"));
                    continue;
                }
                book.activate(state, name);
            }
        }

        let mode = self.mode;
        let mut plan_first = mode != AgentMode::Plan || planning != Planning::Off;
        let mut graph_first = mode == AgentMode::Orchestrator;
        if resumed.is_none()
            && (mode == AgentMode::Auto || (mode == AgentMode::Plan && planning == Planning::Auto))
        {
            let names: Vec<String> = core.tools.keys().cloned().collect();
            let decided =
                triage(&self.ctx, goal, &history, &names, mode == AgentMode::Auto).await?;
            if let Some(spent) = &decided.decision_usage {
                self.bump(spent, "decision");
            }
            if decided.usage.total_tokens > 0 {
                self.bump(&decided.usage, "plan");
            }
            emit(AgentEvent::TriageDecided {
                planning: decided.planning,
                reason: decided.reason,
                by: decided.by.into(),
                mode: decided.mode.map(str::to_string),
            });
            plan_first = decided.planning;
            graph_first = decided.mode == Some("orchestrator");
        }
        self.check_abort()?;

        // The Orchestrator mode: the graph this run runs, laid out here.
        let mut resources =
            orchestrator_resources(&core.tools, &core.builtins, core.tiers.as_deref());
        // The skills a node may load (the agent's own, its lessons and its servers'): a graph names
        // them, a node is told to load them.
        resources.skills = core
            .book
            .as_ref()
            .map(|b| b.list())
            .unwrap_or_default()
            .into_iter()
            .map(|s| crate::orchestrator::shared::NamedResource {
                name: s.name,
                description: s.description,
            })
            .collect();
        // A resumed graph is the checkpoint's: its graph, its visits and its edits.
        let mut graph: Option<(serde_json::Value, serde_json::Value)> = None;
        if let Some(o) = resumed.as_ref().and_then(|r| r.orchestrator.as_ref()) {
            if core.node_deps.is_none() {
                return Err(Error::msg(
                    "this run ran in the Orchestrator mode, which a helper does not run",
                ));
            }
            graph = Some((o["graph"].clone(), o["definition"].clone()));
            let mut o = o.clone();
            // Back in the queue already: a checkpoint says what is queued as it is written.
            if let Some(o) = o.as_object_mut() {
                o.remove("queued");
            }
            p.graph = Some(Arc::new(Mutex::new(o)));
        }
        let mut laid_out: Option<Plan> = None;
        if graph_first {
            let (outcome, spent) =
                create_graph_plan(&self.ctx, goal, &resources, &core.orchestrator).await?;
            self.bump(&spent, "plan");
            self.check_abort()?;
            match outcome {
                GraphPlan::Graph {
                    graph: laid,
                    definition,
                } => {
                    laid_out = Some(graph_as_plan(&laid));
                    p.graph = Some(Arc::new(Mutex::new(serde_json::json!({
                        "graph": laid,
                        "definition": definition,
                        "visits": [],
                    }))));
                    graph = Some((laid, definition));
                }
                GraphPlan::Empty { thought } => {
                    laid_out = Some(Plan {
                        thought,
                        steps: vec![],
                    });
                }
                GraphPlan::Fallback { reason, issues } => {
                    self.ctx.warn(&format!(
                        "orchestrator: falling back to the plan mode - {reason}"
                    ));
                    emit(AgentEvent::OrchestratorFallback { reason, issues });
                }
            }
        }

        let plan = if let Some(r) = &resumed {
            // The planner does not run again: the plan is the checkpoint's.
            r.plan.clone()
        } else if let Some(plan) = laid_out {
            plan
        } else if plan_first {
            let planned = create_plan(&self.ctx, goal).await?;
            self.bump(&planned.usage, "plan");
            if let Some(why) = planned.failed {
                emit(AgentEvent::Error {
                    phase: "run".into(),
                    error: why.clone(),
                    code: Some("no-plan".into()),
                });
                result.final_text = why;
                return Ok(());
            }
            if let (Some(book), Some(state)) = (&core.book, &self.ctx.shared.skills) {
                for name in &planned.skills {
                    // An MCP skill the planner picked is let in first (the person's consent);
                    // one that cannot be is reported and left out.
                    if let Err(e) = acquire_mcp_skill(
                        book,
                        name,
                        Some(&self.ctx.shared),
                        None,
                        &self.ctx.shared.cancel,
                    )
                    .await
                    {
                        self.check_abort()?;
                        self.ctx
                            .warn_event(&format!("[skills] {name} is not loaded: {e}"));
                    }
                    if book.activate(state, name) {
                        emit(AgentEvent::SkillActivated {
                            name: name.clone(),
                            by: "plan".into(),
                            server: book.mcp_server(name),
                        });
                    }
                }
            }
            planned.plan
        } else {
            direct_plan(goal)
        };
        result.plan = plan.clone();
        self.check_abort()?;

        if resumed.is_none() && plan.steps.is_empty() {
            // Nothing to do with tools: the answer is written straight away.
            deliver("final");
            let direct = synthesize_answer(
                &self.ctx,
                goal,
                &[],
                &[],
                true,
                Some(RUNNER__ACTION_NO_TOOLS),
            )
            .await?;
            self.bump(&direct.usage, "synthesize");
            if let Some(why) = direct.empty {
                emit(AgentEvent::Error {
                    phase: "run".into(),
                    error: why.clone(),
                    code: Some("no-answer".into()),
                });
                result.final_text = why;
                return Ok(());
            }
            emit(AgentEvent::Final {
                text: direct.text.clone(),
            });
            result.action_record = self.remember_turn(&direct.text, None).await;
            result.final_text = direct.text;
            return Ok(());
        }
        if let Some((laid, definition)) = &graph {
            emit(AgentEvent::OrchestratorGraph {
                version: 1,
                graph: laid.clone(),
                definition: definition.clone(),
                thought: laid["thought"].as_str().unwrap_or_default().to_string(),
                max_edits: Some(core.orchestrator.max_edits),
            });
        }
        // A consumer attaching mid-resume sees the plan as it stands: what is done, then what is
        // left.
        let announced = match &resumed {
            Some(r) => Plan {
                thought: plan.thought.clone(),
                steps: r
                    .trace
                    .iter()
                    .map(|t| t.step.clone())
                    .chain(r.remaining.iter().cloned())
                    .collect(),
            },
            None => plan.clone(),
        };
        emit(AgentEvent::PlanCreated {
            plan: announced.clone(),
        });
        for (index, step) in announced.steps.iter().enumerate() {
            emit(AgentEvent::PlanStepAdded {
                step: step.clone(),
                index,
            });
        }

        let max_iterations = r.max_iterations;
        p.plan = plan.clone();
        p.remaining = match (&resumed, &graph) {
            (Some(r), _) => r.remaining.clone(),
            (None, Some(_)) => vec![],
            (None, None) => plan.steps.clone(),
        };
        if let Some(r) = &resumed {
            p.done = r.done.clone();
            p.findings = r.findings.clone();
            p.held = r.held_writes.as_deref().map(StepWrites::of_records);
            p.iter = r.iterations;
            p.revisions = r.revisions;
        }
        let mut revised = false;
        // The steps whose model call itself failed (their "words" are the error), and the last
        // error.
        let mut erred = 0usize;
        let mut step_error: Option<Error> = None;
        // The plan is in hand: the run has a record from here on. A resumed run already
        // announced its start (its attempt is on record).
        p.started = true;
        if resumed.is_none()
            && let Some(store) = &self.persistence
        {
            let first = self.going(p, result);
            if self.journal.is_some() {
                // With a journal the first snapshot is what a resume replays against: a run
                // that cannot write it does not go on to make calls nobody could replay.
                store.on_run_start(&first).await.map_err(|err| {
                    Error::Journal(format!(
                        "persistence.onRunStart threw; a run with a call journal does not go on without its first snapshot: {err}"
                    ))
                })?;
            } else {
                self.persist("onRunStart", first).await;
            }
        }

        // The Orchestrator mode: the graph runs on the pipeline engine instead of the step loop.
        // Each finished visit is a step of the trace. A node that fails ends the graph, not the
        // run: the answer is written from what was p.done.
        let mut graph_run: Option<OrchestratedRun> = None;
        if let (Some((_, definition)), Some(deps), Some(state)) =
            (&graph, &core.node_deps, p.graph.clone())
        {
            if let Some(journal) = &self.journal {
                journal.start_segment(GRAPH_SEGMENT);
            }
            let shared = &self.ctx.shared;
            let usage = self.usage.clone();
            let steered = core.steer_nodes();
            let node_run = Arc::new(NodeRun {
                deps: deps.clone(),
                settings: core.orchestrator.clone(),
                resources: resources.clone(),
                run_id: shared.run_id.clone(),
                root: shared
                    .spawn
                    .as_ref()
                    .map(|s| s.root.clone())
                    .unwrap_or_default(),
                counter: self.counter.clone(),
                usage: Arc::new(move || *usage.lock().unwrap()),
                add_usage: shared.add_usage.clone(),
                ask_user: shared.ask_user.clone(),
                clock: shared.clock.clone(),
                mcp_skills: {
                    let shared = shared.clone();
                    Arc::new(move || shared.mcp_skills_acting())
                },
                elicitations: shared.elicitations.clone(),
                thinking: self.thinking.clone(),
                running: Mutex::new(vec![]),
                steer: self.port.clone().filter(|_| steered),
                run_tools: self.ctx.tools.clone(),
                route: crate::pipeline::agents::RouteParts {
                    config: self.ctx.config.clone(),
                    r: self.ctx.r.clone(),
                    model: self.route_model.clone(),
                    reasoning: self.ctx.reasoning.clone(),
                },
                outer: shared.outer.clone(),
                run_dir: shared.run_dir(),
                undo: shared.undo.clone(),
                journal: self.journal.clone(),
            });
            // The visits the resumed run already has: answered from its record, not run again.
            let recorded: Vec<serde_json::Value> = state.lock().unwrap()["visits"]
                .as_array()
                .cloned()
                .unwrap_or_default();
            let (notes, mut noted) = tokio::sync::mpsc::unbounded_channel();
            let mut reviser = GraphReviser::new(
                Arc::new(self.ctx.clone()),
                state.clone(),
                goal,
                resources.clone(),
                core.orchestrator.clone(),
                Some(notes.clone()),
            );
            // Edits while it runs: the editor weighs the person's messages at each pause between
            // waves - decided first, then delivered.
            reviser.messages = match &self.port {
                Some(_) if steered => {
                    let deliver = self.deliver.clone();
                    GraphMessages::Taken(Arc::new(move || deliver("step")))
                }
                Some(control) => GraphMessages::Waiting(control.clone()),
                None => GraphMessages::None,
            };
            let reviser = Arc::new(reviser);
            let ran = run_orchestrated_graph(
                &self.ctx, goal, definition, node_run, &recorded, notes, reviser,
            );
            tokio::pin!(ran);
            // Each finished visit is a step of the trace and a checkpoint, written before the
            // graph goes on; so is a decision of the editor.
            let ran = loop {
                tokio::select! {
                    ran = &mut ran => break ran,
                    Some((n, taken)) = noted.recv() => {
                        let delivered = self.take_note(p, result, &state, n);
                        self.graph_checkpoint(p, result).await;
                        delivered.into_iter().for_each(|say| say());
                        let _ = taken.send(());
                    }
                }
            };
            // Stopped with a note on its way: what it says happened all the same.
            while let Ok((n, _)) = noted.try_recv() {
                let delivered = self.take_note(p, result, &state, n);
                delivered.into_iter().for_each(|say| say());
            }
            let ran = ran?;
            if let Some(failure) = &ran.error {
                let message = failure.to_string();
                self.ctx
                    .warn(&format!("orchestrator: the graph failed - {message}"));
                emit(AgentEvent::Error {
                    phase: "execute".into(),
                    error: message.clone(),
                    code: None,
                });
                // The answer says plainly which node failed, why, and what was never made.
                let visits: Vec<serde_json::Value> = state.lock().unwrap()["visits"]
                    .as_array()
                    .cloned()
                    .unwrap_or_default();
                let (node_id, visit, cause) = failure_parts(failure);
                p.done.push(render_graph_failure(
                    definition,
                    &visited_nodes(&visits),
                    &message,
                    node_id,
                    visit,
                    cause,
                ));
            }
            graph_run = Some(ran);
        }
        let mut seen_answers = self.person_answers.load(Ordering::SeqCst);
        while !p.remaining.is_empty() && p.iter < max_iterations {
            self.check_abort()?;
            if let Some(b) = self.breach(None) {
                emit(AgentEvent::BudgetExceeded {
                    kind: b.kind.clone(),
                    tokens: b.tokens,
                    cap: b.cap,
                });
                result.budget_exceeded = Some(b);
                break;
            }
            if let Some(journal) = &self.journal {
                self.boundary = Some(self.snapshot(p, result, RunStatus::Executing));
                journal.start_segment(&(p.iter + 1).to_string());
            }
            p.iter += 1;
            let step = p.remaining.remove(0);
            p.in_flight = Some(step.clone());
            let index = result.trace.len() + 1;
            let total = index + p.remaining.len();
            let tiers = self.ctx.tiers.clone();
            let routed = tiers
                .as_ref()
                .and_then(|t| pick_tier(step.complexity.as_deref(), &t.configured));
            let model_of = |tier: ModelTier| {
                tiers
                    .as_ref()
                    .and_then(|t| t.by_tier.get(&tier))
                    .map(|m| m.id.clone())
            };
            emit(AgentEvent::StepStart {
                step: step.clone(),
                index,
                total,
                tier: routed.map(|(tier, _)| tier),
                model: routed.and_then(|(tier, _)| model_of(tier)),
                tier_reason: routed.map(|(_, reason)| reason.to_string()),
            });
            // What the step reached and called, for a result written after a failure.
            let mut reached: (Option<ModelTier>, Option<String>, Vec<StepEscalation>) =
                (None, None, vec![]);
            let mut made: Vec<ToolCall> = vec![];
            // The step's writes. It may take the place of a step that failed: that one is then
            // an earlier attempt at it, and the same call is answered from the record.
            let mut writes = p.held.clone().unwrap_or_default();
            writes.attempt += 1;
            *self.ctx.shared.step_writes.lock().unwrap() = Some(writes);
            let attempted: Result<StepResult> = match (&tiers, routed) {
                (Some(t), Some((first, _))) => {
                    let mut tier = first;
                    let mut earlier: Vec<EarlierAttempt> = vec![];
                    loop {
                        reached.0 = Some(tier);
                        reached.1 = model_of(tier);
                        let calls = Arc::new(Mutex::new(Vec::<ToolCall>::new()));
                        let over = |extra: &Usage| self.breach(Some(extra)).is_some();
                        let tried = execute_step(
                            &self.ctx,
                            goal,
                            &step,
                            index,
                            total,
                            &p.sent_log(),
                            &over,
                            StepAttempt {
                                tier: Some(tier),
                                earlier: earlier.clone(),
                                calls: calls.clone(),
                            },
                        )
                        .await;
                        if let Ok(out) = &tried {
                            self.bump(&out.usage, "execute");
                        }
                        let before: Vec<ToolCall> =
                            earlier.iter().flat_map(|a| a.tool_calls.clone()).collect();
                        let may = t.escalation.enabled
                            && (reached.2.len() as u32) < t.escalation.max_per_step
                            && self.escalations < t.escalation.max_per_run
                            && !self.ctx.aborted()
                            && self.breach(None).is_none();
                        let next = if may {
                            next_stronger_tier(tier, &t.configured)
                        } else {
                            None
                        };
                        let reason = next.and_then(|_| match &tried {
                            Err(err) => is_escalatable_error(err).then_some("error"),
                            Ok(out) => escalation_reason_of(&out.outcome),
                        });
                        let (Some(next), Some(reason)) = (next, reason) else {
                            break match tried {
                                Err(err) => {
                                    made = before;
                                    made.extend(calls.lock().unwrap().iter().cloned());
                                    Err(err)
                                }
                                Ok(out) => {
                                    let mut last = out.result;
                                    let mut all = before;
                                    all.append(&mut last.tool_calls);
                                    last.tool_calls = all;
                                    last.tier = reached.0;
                                    last.model = reached.1.clone();
                                    last.escalations =
                                        (!reached.2.is_empty()).then(|| reached.2.clone());
                                    Ok(last)
                                }
                            };
                        };
                        if let Err(err) = &tried {
                            self.ctx.log(
                                "warn",
                                &format!(
                                    "[step] the {} model failed on step \"{}\", retrying on {}: {}",
                                    tier.as_str(),
                                    step.id,
                                    next.as_str(),
                                    clip(&err.to_string(), 300)
                                ),
                            );
                        }
                        earlier.push(match &tried {
                            Err(err) => EarlierAttempt {
                                tier,
                                reason: reason.to_string(),
                                summary: err.to_string(),
                                tool_calls: calls.lock().unwrap().clone(),
                            },
                            Ok(out) => EarlierAttempt {
                                tier,
                                reason: reason.to_string(),
                                summary: out.result.summary.clone(),
                                tool_calls: out.result.tool_calls.clone(),
                            },
                        });
                        reached.2.push(StepEscalation {
                            from: tier,
                            to: next,
                            reason: reason.to_string(),
                        });
                        self.escalations += 1;
                        if let Some(w) = self.ctx.shared.step_writes.lock().unwrap().as_mut() {
                            w.attempt += 1;
                        }
                        self.ctx.log(
                            "info",
                            &format!(
                                "step {index} escalated {} → {} ({reason})",
                                tier.as_str(),
                                next.as_str()
                            ),
                        );
                        emit(AgentEvent::StepEscalated {
                            step: step.clone(),
                            from: tier,
                            to: next,
                            model: model_of(next).unwrap_or_default(),
                            reason: reason.to_string(),
                        });
                        tier = next;
                    }
                }
                _ => {
                    let calls = Arc::new(Mutex::new(Vec::<ToolCall>::new()));
                    let over = |extra: &Usage| self.breach(Some(extra)).is_some();
                    let tried = execute_step(
                        &self.ctx,
                        goal,
                        &step,
                        index,
                        total,
                        &p.sent_log(),
                        &over,
                        StepAttempt {
                            calls: calls.clone(),
                            ..Default::default()
                        },
                    )
                    .await;
                    if tried.is_err() {
                        made = std::mem::take(&mut *calls.lock().unwrap());
                    }
                    tried.map(|out| {
                        self.bump(&out.usage, "execute");
                        out.result
                    })
                }
            };
            let writes = self.ctx.shared.step_writes.lock().unwrap().take();
            // Of a step that failed: the writes to hold for the step that takes its place, and
            // what its summary says of them.
            let mut failed: Option<StepWrites> = None;
            let mut lost = String::new();
            let step_result = match attempted {
                Ok(result) => result,
                Err(err) => {
                    if self.ctx.aborted() {
                        return Err(err);
                    }
                    // A model that does not take the run's attachments: the run ends with
                    // that message, not with a blocked step.
                    if matches!(err, Error::AttachmentsNotSupported { .. }) {
                        return Err(err);
                    }
                    let message = err.to_string();
                    emit(AgentEvent::Error {
                        phase: "execute".into(),
                        error: message.clone(),
                        code: None,
                    });
                    // The replanner and the answer are told what the step had already changed.
                    let done: Vec<(String, Value)> = made
                        .iter()
                        .filter(|c| {
                            c.ok && !is_replayed_tool_output(&c.output)
                                && !core.builtins.contains(&c.name)
                                && !core
                                    .tools
                                    .get(&c.name)
                                    .is_some_and(|t| t.reads_only(&c.input))
                        })
                        .map(|c| (c.name.clone(), c.input.clone()))
                        .collect();
                    let mut unfinished = vec![];
                    for (name, input) in writes.iter().flat_map(|w| w.unfinished()) {
                        let shown = self.ctx.shared.shown_input(name, input).await;
                        unfinished.push((name.clone(), shown));
                    }
                    lost = failed_step_note(&done, &unfinished);
                    failed = writes;
                    let mut summary = if lost.is_empty() {
                        message
                    } else {
                        format!("{}\n{lost}", clip_for_log(&message, 300))
                    };
                    if matches!(err, Error::Timeout(_)) {
                        summary = format!("{summary}\n{EXECUTOR__TIMED_OUT_STEP_NOTE}");
                    }
                    erred += 1;
                    step_error = Some(err);
                    StepResult {
                        step: step.clone(),
                        summary,
                        tool_calls: made,
                        blocked: true,
                        tier: reached.0,
                        model: reached.1.clone(),
                        escalations: (!reached.2.is_empty()).then(|| reached.2.clone()),
                    }
                }
            };
            result.steps = p.iter;
            result.applied += step_result
                .tool_calls
                .iter()
                .filter(|c| c.ok && !is_replayed_tool_output(&c.output))
                .count() as u32;
            result.trace.push(step_result.clone());
            p.in_flight = None;
            // Only now: a run stopped inside the step keeps them for its resume.
            p.held = None;
            emit(AgentEvent::StepComplete {
                step: step.clone(),
                result: step_result.clone(),
            });
            // The note of a failed step's writes is never what the clip takes out.
            p.done.push(done_line(&step_result, len16(&lost)));
            for c in step_result.tool_calls.iter().filter(|c| c.ok) {
                if core.builtins.contains(&c.name) {
                    continue;
                }
                p.findings.push(format!(
                    "- {}: {}",
                    c.name,
                    clip_for_log(&c.output.to_string(), 600)
                ));
            }
            while p.findings.len() > 1 && len16(&p.findings.join("\n")) > 6000 {
                p.findings.remove(0);
            }
            self.check_abort()?;

            // The trace of a long run is summarised before it crowds the prompt out.
            if by_tokens && r.compaction.auto {
                let before = estimate_tokens(&p.sent_log().join("\n"));
                // What the log may take: the threshold minus the fixed prompt and the transcript.
                let around = self.fixed + estimate_messages_tokens(&history);
                let from = p.done.len().saturating_sub(r.compaction.keep_recent_steps);
                let kept = estimate_tokens(&p.done[from..].join("\n"));
                let most = u64::from(r.compaction_budget);
                let room = reachable_threshold(
                    self.reserve_threshold(),
                    r.compaction.threshold_tokens,
                    // The log is folded after any step: room for the summary, and for as many new
                    // steps before the next one is due.
                    around + kept + 2 * most,
                    estimate_tokens(&p.done.join("\n")).saturating_sub(kept),
                    most,
                )
                .saturating_sub(around)
                .max(1);
                if before > room {
                    let fallback = Raised::default();
                    let options = CompressOptions {
                        keep_recent: Some(r.compaction.keep_recent_steps),
                        max_input_tokens: Some(self.summary_input),
                        skip_model: summary_failed.raised(),
                        on_summary_failed: Some(summary_failed.notice()),
                        on_fallback: Some(fallback.notice()),
                        ..self.summary_options()
                    };
                    let (compacted, spent) =
                        compact_steps(p.done.clone(), &*summary_model, room, &options).await;
                    if let Some(u) = &spent {
                        self.bump(u, "compact");
                    }
                    if compacted != p.done {
                        if fallback.raised() {
                            let from = p.done.len() - (compacted.len() - 1);
                            p.shortened = compacted.into_iter().next().map(|entry| (entry, from));
                        } else {
                            p.done = compacted;
                        }
                        emit(AgentEvent::ContextCompacted {
                            scope: "trace".into(),
                            before_tokens: before,
                            after_tokens: estimate_tokens(&p.sent_log().join("\n")),
                            fallback: fallback.raised(),
                        });
                    }
                }
            }
            self.check_abort()?;

            // What the user said while the step ran: the replanner weighs it.
            deliver("step");
            let fresh = {
                let said = self.updates.lock().unwrap();
                said.iter().filter(|u| !u.reconciled).count()
            };
            let answers = self.person_answers.load(Ordering::SeqCst);
            let room = p.iter < max_iterations && self.breach(None).is_none();
            let by_user = fresh > 0 && room;
            let by_answer = !by_user && answers > seen_answers;
            seen_answers = answers;
            let by_rule = core.config.replan
                && room
                && p.revisions < r.max_revisions
                && match &core.config.replan_after {
                    ReplanAfter::Always => true,
                    ReplanAfter::Failure => should_replan(&step_result),
                    ReplanAfter::Predicate(f) => f(&step_result),
                };
            if !(by_user || (by_answer && room) || by_rule) {
                self.checkpoint(p, result).await;
                continue;
            }
            let left: Vec<String> = p.remaining.iter().map(|s| s.description.clone()).collect();
            // A message from the user is weighed by the replanner itself: what the user wants
            // now is not a closed question.
            let quick = if by_user || by_answer {
                None
            } else {
                let mut spent = None;
                let quick = decide_replan_with_decision_model(
                    &self.ctx,
                    goal,
                    &p.sent_log(),
                    &left,
                    &mut spent,
                )
                .await?;
                if let Some(spent) = &spent {
                    self.bump(spent, "decision");
                }
                quick
            };
            let by_model = quick.is_some();
            let decision = match quick {
                Some(d) => d,
                None => {
                    let d = decide_replan(&self.ctx, goal, &p.sent_log(), &left, fresh, by_answer)
                        .await?;
                    self.bump(&d.usage, "replan");
                    d
                }
            };
            if let Some(error) = &decision.error {
                self.ctx.warn_event(&format!(
                    "[replan] the replanner failed, continuing with the existing plan: {}",
                    clip(error, 300)
                ));
                emit(AgentEvent::Error {
                    phase: "replan".into(),
                    error: error.clone(),
                    code: None,
                });
            }
            emit(AgentEvent::ReplanDecision {
                mode: decision.decision.clone(),
                reason: decision.reason.clone(),
                by_user,
                cause: Some(
                    if by_user {
                        "user-message"
                    } else if by_answer {
                        "user-answer"
                    } else if by_model {
                        "decision-model"
                    } else {
                        "llm-decision"
                    }
                    .to_string(),
                ),
                failed: decision.failed,
                confidence: decision.confidence,
            });
            if !decision.failed {
                for u in self.updates.lock().unwrap().iter_mut() {
                    u.reconciled = true;
                }
            }
            if decision.decision == "finish" {
                break;
            }
            if decision.decision == "revise" && !decision.plan.is_empty() {
                if !by_user && !by_answer {
                    p.revisions += 1;
                }
                revised = true;
                // The first step of the revised plan stands in for the one that failed.
                p.held = failed;
                if decision.plan.len() > r.max_plan_steps {
                    self.ctx.log(
                        "warn",
                        &format!(
                            "[replan] revised plan has {} steps; truncated to hard cap {}",
                            decision.plan.len(),
                            r.max_plan_steps
                        ),
                    );
                }
                let cap = r.max_plan_steps.min((max_iterations - p.iter) as usize);
                p.remaining = decision
                    .plan
                    .iter()
                    .take(cap)
                    .enumerate()
                    .map(|(i, d)| {
                        // With tiers on, a revised step carries its `[low]` tag.
                        let (description, complexity) = if self.ctx.tiers.is_some() {
                            crate::parse::split_complexity_tag(d)
                        } else {
                            (d.clone(), None)
                        };
                        PlanStep {
                            id: format!("r{}-{}", p.iter, i + 1),
                            description,
                            expected_outcome: None,
                            suggested_tools: None,
                            requires_tools: None,
                            complexity,
                            direct: None,
                        }
                    })
                    .collect();
                emit(AgentEvent::PlanRevised {
                    plan: Plan {
                        thought: plan.thought.clone(),
                        steps: p.remaining.clone(),
                    },
                    reason: decision.reason,
                });
            }
            // The checkpoint: a boundary a resume can pick up from. Not reached after a
            // `finish` (the run is over) - the closing snapshot covers that.
            self.checkpoint(p, result).await;
        }
        if !p.remaining.is_empty()
            && result.budget_exceeded.is_none()
            && let Some(b) = self.breach(None)
        {
            emit(AgentEvent::BudgetExceeded {
                kind: b.kind.clone(),
                tokens: b.tokens,
                cap: b.cap,
            });
            result.budget_exceeded = Some(b);
        }
        self.check_abort()?;

        let step_words: Vec<String> = result
            .trace
            .iter()
            .map(|t| said_of(&t.summary))
            .filter(|s| !s.is_empty() && !STOCK.is_match(s))
            .collect();
        // Every step was cut off before it wrote a word or called a tool: the run has no
        // answer, and says why - never the note as if the assistant had said it.
        let cut_silent = format!("Step produced no output.\n{EXECUTOR__CUT_STEP_NOTE}");
        if graph_run.is_none()
            && !result.trace.is_empty()
            && result
                .trace
                .iter()
                .all(|t| t.tool_calls.is_empty() && t.summary == cut_silent)
        {
            let why = self.ctx.cap_notice(Stage::Executor, Some("length"));
            return Err(Error::msg(why.unwrap_or_else(|| {
                "[executor] the model's output was cut off".into()
            })));
        }
        let graph_text = graph_run
            .as_ref()
            .and_then(|g| g.result.as_ref())
            .map(|r| r.text.clone())
            .filter(|t| !t.is_empty());
        let mut summary = if let Some(text) = graph_text {
            text
        } else if step_words.is_empty() {
            "Done — the changes have been applied.".to_string()
        } else {
            step_words.join("\n\n")
        };
        let direct_only = result.trace.len() == 1
            && !revised
            && plan.steps.len() == 1
            && plan.steps[0].direct == Some(true);
        let own_words_only = match (core.config.synthesize, &graph, &graph_run) {
            (Synthesize::Off, ..) => true,
            (Synthesize::On, ..) => false,
            (Synthesize::Auto, Some((_, definition)), Some(ran)) => {
                single_terminal(ran, definition)
            }
            (Synthesize::Auto, ..) => direct_only && !step_words.is_empty(),
        };
        // Every step ended in its model's error and called nothing: the run has no answer. Its
        // error is the run's, never a `Final` that quotes it as if the assistant had said it.
        let run_error = step_error.filter(|_| {
            graph_run.is_none()
                && erred == result.trace.len()
                && result.trace.iter().all(|t| t.tool_calls.is_empty())
        });
        let run_error = match run_error {
            Some(err) if own_words_only => return Err(err),
            other => other,
        };
        if let Some(journal) = &self.journal {
            journal.start_segment("f");
        }
        if !own_words_only {
            deliver("final");
            // The graph is over: the answer weighs what is left, on a resume too.
            if graph_run.as_ref().is_some_and(|g| g.error.is_none()) {
                for u in self.updates.lock().unwrap().iter_mut() {
                    u.reconciled = true;
                }
            }
            let acted = result
                .trace
                .iter()
                .flat_map(|t| &t.tool_calls)
                .any(|c| c.ok && !QUIET_TOOLS.contains(&c.name.as_str()));
            // A graph's nodes say what they did themselves.
            let effects = (!acted && graph_run.is_none()).then_some(RUNNER__ACTION_NOTHING_DONE);
            let log = p.sent_log();
            match synthesize_answer(&self.ctx, goal, &log, &p.findings, false, effects).await {
                Ok(answer) => {
                    self.bump(&answer.usage, "synthesize");
                    if !answer.text.is_empty() {
                        summary = answer.text;
                    } else if let Some(err) = run_error {
                        return Err(err);
                    } else if let Some(why) = answer.empty {
                        self.ctx.warn(&why);
                    }
                }
                Err(err) => {
                    if self.ctx.aborted() {
                        return Err(err);
                    }
                    if let Some(err) = run_error {
                        return Err(err);
                    }
                    self.ctx.warn(&format!(
                        "synthesizer failed: {}",
                        clip(&err.to_string(), 300)
                    ));
                }
            }
        }
        emit(AgentEvent::Final {
            text: summary.clone(),
        });
        result.action_record = self.remember_turn(&summary, None).await;
        result.final_text = summary;

        // A run whose summariser wrote none has nothing to store: the next run tries again.
        if let Some(memory) = &self.memory
            && (if by_tokens {
                r.compaction.auto
            } else {
                r.compress_after_chars > 0
            })
            && !summary_failed.raised()
            && let Ok(transcript) = memory.load(&self.session).await
        {
            let before = estimate_messages_tokens(&transcript);
            let fallback = Raised::default();
            // The share of the window, as it stands: nothing is sent now, and the next run judges
            // what it sends at its start, with its own thinking.
            let share = by_tokens.then(|| {
                r.compaction
                    .threshold_tokens
                    .saturating_sub(self.fixed)
                    .max(1)
            });
            let options = CompressOptions {
                on_fallback: Some(fallback.notice()),
                ..self.compress_options(share)
            };
            let (compacted, spent) =
                compress_history(transcript.clone(), &*summary_model, &options).await;
            if let Some(u) = &spent {
                self.bump(u, "compact");
            }
            // The run is over: a fallback has nothing left to shorten.
            if compacted != transcript
                && !fallback.raised()
                && memory
                    .replace(&self.session, compacted.clone())
                    .await
                    .is_ok()
            {
                emit(AgentEvent::ContextCompacted {
                    scope: "history".into(),
                    before_tokens: before,
                    after_tokens: estimate_messages_tokens(&compacted),
                    fallback: false,
                });
            }
        }
        Ok(())
    }
}
