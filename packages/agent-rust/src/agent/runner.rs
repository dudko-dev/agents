//! `create_agent` and the loop of one run (`runner.ts`).

use super::context::RunCtx;
use super::stages::{
    create_plan, decide_replan, execute_step, should_replan, synthesize_answer, triage,
};
use crate::config::{
    AgentConfig, Planning, ReplanAfter, ResolvedConfig, Synthesize, ToolSelectionStrategy,
    resolve_config,
};
use crate::error::{Error, Result};
use crate::events::{AgentEvent, EventEnvelope, NodeTag, TaggedEmit};
use crate::learning::Notebook;
use crate::limits::{LimitBreach, check_limits};
use crate::llm::model::LanguageModel;
use crate::loop_types::{Plan, PlanStep, StepResult, Usage};
use crate::memory::compress::{
    CompressOptions, compact_steps, compress_history, estimate_messages_tokens, estimate_tokens,
};
use crate::memory::store::{ContextStore, StoredMessage};
use crate::orchestrator::{
    AgentMode, GraphPlan, GraphReviser, GraphVisit, NodeDeps, NodeRun, OrchestratedRun,
    ResolvedOrchestrator, create_graph_plan, failure_parts, graph_as_plan, orchestrator_resources,
    render_graph_failure, resolve_orchestrator, run_orchestrated_graph, single_terminal,
    visited_nodes,
};
use crate::prompts::HistoryMessage;
use crate::providers::registry::{build_model, resolve_stage};
use crate::skills::{
    LOAD_SKILL_TOOL, READ_SKILL_FILE_TOOL, SkillBook, SkillRunState, acquire_mcp_skill,
    create_load_skill_tool, create_read_skill_file_tool,
};
use crate::subagent::{
    SPAWN_SUBAGENT_TOOL, SpawnDeps, create_spawn_run, create_spawn_tool, resolve_dynamic_subagents,
};
use crate::texts::{
    EXECUTOR__TIMED_OUT_STEP_NOTE, RUNNER__ACTION_NO_TOOLS, RUNNER__ACTION_NOTHING_DONE,
};
use crate::thinking::{Stage, ThinkingConfig, reasons_by_default};
use crate::tools::approval::ApprovalState;
use crate::tools::ask_user::{ASK_USER_TOOL, AskUserChannel, create_ask_user_tool};
use crate::tools::mode::{ToolMode, select_tool_mode};
use crate::tools::search::{
    FIND_TOOLS_NAME, create_find_tools_tool, render_search_catalog, tool_catalog_of,
};
use crate::tools::tool::{ToolSet, render_catalog};
use crate::tools::wait_clock::WaitClock;
use crate::tools::wrap::{CallCounter, Emit, RunShared, wrap_tools_for_run};
use crate::util::{clip, clip_for_log, len16, random_uuid};
use regex::Regex;
use serde::Serialize;
use serde_json::json;
use std::collections::HashSet;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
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
    pub run_id: Option<String>,
    /// This run's `mode`, over the config's.
    pub mode: Option<AgentMode>,
    /// This run's thinking, in place of the config's top-level `thinking` (a stage's own entry
    /// in `stage_thinking` is kept). The run's helpers and graph nodes think as it does.
    pub thinking: Option<ThinkingConfig>,
}

struct Core {
    config: Arc<AgentConfig>,
    r: Arc<ResolvedConfig>,
    planner_model: Arc<dyn LanguageModel>,
    executor_model: Arc<dyn LanguageModel>,
    synthesizer_model: Arc<dyn LanguageModel>,
    planner_prompted: bool,
    executor_prompted: bool,
    /// Every tool the agent mounts, built-ins included, not wrapped.
    tools: ToolSet,
    builtins: Vec<String>,
    notebook: Vec<String>,
    strategy: ToolSelectionStrategy,
    tool_catalog: String,
    tool_def_tokens: u64,
    reasoning: Arc<Mutex<HashSet<Stage>>>,
    approval: Arc<ApprovalState>,
    spawn: Option<Arc<SpawnDeps>>,
    book: Option<Arc<SkillBook>>,
    learning_nudge: bool,
    usage: Mutex<Usage>,
    orchestrator: ResolvedOrchestrator,
    /// What the nodes of this agent's graphs are built from (a helper lays out no graph).
    node_deps: Option<Arc<NodeDeps>>,
}

/// A configured agent. Cheap to clone; runs may overlap.
#[derive(Clone)]
pub struct Agent {
    core: Arc<Core>,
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

/// Build an agent: resolve the models, mount the tools, check the config.
pub async fn create_agent(mut config: AgentConfig) -> Result<Agent> {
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
    let r = resolve_config(&config)?;
    let orchestrator = resolve_orchestrator(config.orchestrator.as_ref())?;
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
    let mut reasoning = HashSet::new();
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
        (None, Some(c)) => Some(AskUserChannel::new(c)?.max_per_run),
        _ => None,
    };
    let approval = match &seed {
        Some(s) => s.approval.clone(),
        None => Arc::new(ApprovalState::new(config.tool_approval.clone())),
    };
    // The skills of the MCP servers behind the mounted tools (`skills` on a server's config).
    let skill_sources = crate::mcp::shared::collect_mcp_skill_sources(&config.tools);
    let book = if config.skills.is_empty()
        && config.learning.is_none()
        && skill_sources.iter().all(|s| s.skills().is_empty())
    {
        None
    } else {
        Some(Arc::new(SkillBook::with_mcp(
            config.skills.clone(),
            &skill_sources,
            config.mcp_skills.and_then(|m| m.consent),
            &warn,
        )?))
    };
    // Asked through toolApproval.onRequest: without one, nobody can say yes - said once, here.
    if seed.is_none()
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
        if book.has_mcp() {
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
            approval: approval.clone(),
        })
    });
    let mut tools = base;
    tools.extend(builtin);
    Ok(Agent {
        core: Arc::new(Core {
            planner_prompted: select_tool_mode(&*planner_model, config.tool_mode)
                == ToolMode::Prompted,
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
            reasoning: Arc::new(Mutex::new(reasoning)),
            approval,
            spawn,
            learning_nudge: learning.as_ref().is_some_and(|l| l.nudge),
            book,
            usage: Mutex::new(Usage::default()),
            orchestrator,
            node_deps,
        }),
    })
}

static WS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s+").unwrap());
static STOCK: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(Executed \d+ tool call\(s\)\.|Step produced no output\.)$").unwrap()
});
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

fn done_line(r: &StepResult) -> String {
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
        clip_for_log(&r.summary, 600),
        if r.blocked { " blocked" } else { "" }
    )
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
    mode: AgentMode,
    thinking: Option<ThinkingConfig>,
}

impl Run<'_> {
    fn bump(&self, usage: &Usage, phase: &str) {
        (self.ctx.shared.add_usage)(usage, phase)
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

    fn compress_options(&self, by_tokens: bool) -> CompressOptions {
        let r = &self.core.r;
        if by_tokens {
            CompressOptions {
                threshold_tokens: Some(
                    r.compaction
                        .threshold_tokens
                        .saturating_sub(self.fixed)
                        .max(1),
                ),
                keep_recent: Some(r.compaction.keep_recent_turns),
                summary_max_tokens: Some(r.compaction_budget),
                max_input_tokens: Some(self.summary_input),
                timeout_ms: Some(r.chat_timeout_ms),
                cancel: self.ctx.cancel.clone(),
                ..Default::default()
            }
        } else {
            CompressOptions {
                max_chars: Some(r.compress_after_chars),
                timeout_ms: Some(r.chat_timeout_ms),
                cancel: self.ctx.cancel.clone(),
                ..Default::default()
            }
        }
    }
}

impl Agent {
    /// The tokens of every run of this agent so far.
    pub fn usage(&self) -> Usage {
        *self.core.usage.lock().unwrap()
    }

    /// The names of the tools the agent mounted, built-ins included.
    pub fn tool_names(&self) -> Vec<String> {
        self.core.tools.keys().cloned().collect()
    }

    /// The strategy in force (`Auto` resolved).
    pub fn tool_selection_strategy(&self) -> ToolSelectionStrategy {
        self.core.strategy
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
        let core = &self.core;
        (
            core.config.clone(),
            core.r.clone(),
            core.planner_model.clone(),
            core.reasoning.clone(),
        )
    }

    /// The gate's state: read or change the approval mode between runs.
    pub fn approval(&self) -> &Arc<ApprovalState> {
        &self.core.approval
    }

    /// Carry out `goal`. Never fails: a failure is an `error` event and the result's text.
    pub async fn run(&self, goal: &str, options: RunOptions) -> Result<RunResult> {
        let core = &*self.core;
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
        let run_id = options.run_id.clone().unwrap_or_else(random_uuid);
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
        };
        if goal.trim().is_empty() {
            return Ok(result);
        }
        let cancel = options.cancel.clone().unwrap_or_default();
        let seed = config.seed.clone();
        let person_answers = Arc::new(AtomicU64::new(0));
        let seq = Arc::new(AtomicU64::new(0));
        let emit_tagged: TaggedEmit = {
            let (on_event, answers) = (options.on_event.clone(), person_answers.clone());
            Arc::new(move |event: AgentEvent, tag: Option<&NodeTag>| {
                if let AgentEvent::UserQuestionAnswered {
                    automatic: false,
                    action,
                    ..
                } = &event
                    && (action == "choice" || action == "other")
                {
                    answers.fetch_add(1, Ordering::SeqCst);
                }
                let envelope = EventEnvelope::new(event, seq.fetch_add(1, Ordering::SeqCst) + 1, 1)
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
        let usage = Arc::new(Mutex::new(Usage::default()));
        let add_usage: Arc<dyn Fn(&Usage, &str) + Send + Sync> = {
            let (usage, emit, agent) = (usage.clone(), emit.clone(), self.core.clone());
            Arc::new(move |u: &Usage, phase: &str| {
                usage.lock().unwrap().add(u);
                agent.usage.lock().unwrap().add(u);
                emit(AgentEvent::Usage {
                    phase: phase.to_string(),
                    usage: *u,
                });
            })
        };
        let counter = Arc::new(CallCounter::new(
            core.r.max_tool_calls,
            seed.as_ref().map(|s| s.count_parent.clone()),
        ));
        let ask_channel = match &seed {
            Some(s) => s.ask_user.clone(),
            None => config
                .ask_user
                .as_ref()
                .map(AskUserChannel::new)
                .transpose()?,
        };
        let spawn = core.spawn.clone().map(|deps| {
            let usage = usage.clone();
            Arc::new(create_spawn_run(
                deps,
                seed.as_ref(),
                Arc::new(move || *usage.lock().unwrap()),
                options.thinking.clone(),
            ))
        });
        let shared = Arc::new(RunShared {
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
            discovered: Mutex::new(vec![]),
            spawn,
            skills: core
                .book
                .as_ref()
                .map(|_| Arc::new(SkillRunState::default())),
            parent_mcp_skills: seed.as_ref().map(|s| s.mcp_skills.clone()),
        });
        let memory = config.memory.clone();
        let session = options
            .session_id
            .clone()
            .unwrap_or_else(|| core.r.session_id.clone());
        let skills_state = shared.skills.clone();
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
        let ctx = RunCtx {
            config: config.clone(),
            r: core.r.clone(),
            planner_model: core.planner_model.clone(),
            executor_model: core.executor_model.clone(),
            synthesizer_model: core.synthesizer_model.clone(),
            planner_prompted: core.planner_prompted,
            executor_prompted: core.executor_prompted,
            tools: wrap_tools_for_run(&core.tools, &shared),
            tool_catalog: core.tool_catalog.clone(),
            strategy: core.strategy,
            builtins: core.builtins.clone(),
            notebook: core.notebook.clone(),
            subagents: core.spawn.is_some(),
            ask_user: ask_channel.is_some() && core.tools.contains_key(ASK_USER_TOOL),
            learning_nudge: core.learning_nudge,
            book: core.book.clone(),
            active_skills,
            emit: emit.clone(),
            emit_tagged,
            cancel: cancel.clone(),
            shared,
            history: vec![],
            reasoning: core.reasoning.clone(),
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
            // A helper never orchestrates.
            mode: match (&seed, &core.node_deps) {
                (None, Some(_)) => options.mode.unwrap_or(config.mode),
                _ => AgentMode::Plan,
            },
            thinking: options.thinking.clone(),
        };
        emit(AgentEvent::RunStart {
            goal: goal.to_string(),
            run_id: Some(run_id),
        });
        let planning = options.planning.unwrap_or(config.planning);
        let outcome = run.run_core(goal, planning, &mut result).await;
        result.usage = *usage.lock().unwrap();
        if let Some(state) = &skills_state {
            result.skills = state.active_names();
        }
        match outcome {
            Ok(()) => {}
            Err(_) if cancel.is_cancelled() => {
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
            }
        }
        Ok(result)
    }
}

impl Run<'_> {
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
    ) -> Result<()> {
        let core = self.core;
        let r = &core.r;
        let by_tokens = core.config.compaction.is_some();
        let summary_model = core.synthesizer_model.clone();
        let emit = self.ctx.emit.clone();

        // The conversation so far, compacted first when it no longer fits.
        let mut history = match &self.memory {
            Some(m) => m.load(&self.session).await.unwrap_or_default(),
            None => vec![],
        };
        if by_tokens && r.compaction.auto && !history.is_empty() {
            let before = estimate_messages_tokens(&history);
            if before + self.fixed > r.compaction.threshold_tokens {
                let (compacted, spent) = compress_history(
                    history.clone(),
                    &*summary_model,
                    &self.compress_options(true),
                )
                .await;
                if let Some(u) = &spent {
                    self.bump(u, "compact");
                }
                if compacted != history {
                    history = compacted;
                    if let Some(m) = &self.memory {
                        let _ = m.replace(&self.session, history.clone()).await;
                    }
                    emit(AgentEvent::ContextCompacted {
                        scope: "history".into(),
                        before_tokens: before,
                        after_tokens: estimate_messages_tokens(&history),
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
        self.remember("user", goal).await;

        let mode = self.mode;
        let mut plan_first = mode != AgentMode::Plan || planning != Planning::Off;
        let mut graph_first = mode == AgentMode::Orchestrator;
        if mode == AgentMode::Auto || (mode == AgentMode::Plan && planning == Planning::Auto) {
            let names: Vec<String> = core.tools.keys().cloned().collect();
            let decided =
                triage(&self.ctx, goal, &history, &names, mode == AgentMode::Auto).await?;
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
        let resources = orchestrator_resources(&core.tools, &core.builtins);
        let mut graph: Option<(serde_json::Value, serde_json::Value)> = None;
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

        let plan = if let Some(plan) = laid_out {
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
                        &self.ctx.shared.cancel,
                    )
                    .await
                    {
                        self.check_abort()?;
                        if let Some(w) = &self.ctx.config.on_warning {
                            w(&format!("[skills] {name} is not loaded: {e}"));
                        }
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

        if plan.steps.is_empty() {
            // Nothing to do with tools: the answer is written straight away.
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
            self.remember("assistant", &direct.text).await;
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
        emit(AgentEvent::PlanCreated { plan: plan.clone() });
        for (index, step) in plan.steps.iter().enumerate() {
            emit(AgentEvent::PlanStepAdded {
                step: step.clone(),
                index,
            });
        }

        let max_iterations = r.max_iterations;
        let mut remaining: Vec<PlanStep> = if graph.is_some() {
            vec![]
        } else {
            plan.steps.clone()
        };
        let mut done: Vec<String> = vec![];
        let mut findings: Vec<String> = vec![];
        let (mut iter, mut revisions, mut revised) = (0u32, 0u32, false);

        // The Orchestrator mode: the graph runs on the pipeline engine instead of the step loop.
        // Each finished visit is a step of the trace. A node that fails ends the graph, not the
        // run: the answer is written from what was done.
        let mut graph_run: Option<OrchestratedRun> = None;
        if let (Some((laid, definition)), Some(deps)) = (&graph, &core.node_deps) {
            let shared = &self.ctx.shared;
            let usage = self.usage.clone();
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
                thinking: self.thinking.clone(),
                running: Mutex::new(vec![]),
            });
            let log: Arc<Mutex<Vec<GraphVisit>>> = Arc::default();
            let reviser = Arc::new(GraphReviser::new(
                Arc::new(self.ctx.clone()),
                laid.clone(),
                goal,
                resources.clone(),
                core.orchestrator.clone(),
            ));
            let ran =
                run_orchestrated_graph(&self.ctx, goal, definition, node_run, log.clone(), reviser)
                    .await;
            let visits = std::mem::take(&mut *log.lock().unwrap());
            let visited = visited_nodes(&visits);
            for GraphVisit { step, .. } in visits {
                iter += 1;
                result.applied += step.tool_calls.iter().filter(|c| c.ok).count() as u32;
                done.push(format!(
                    "{} — {}",
                    step.step.description,
                    clip_for_log(&step.summary, 600)
                ));
                for c in step.tool_calls.iter().filter(|c| c.ok) {
                    if core.builtins.contains(&c.name) {
                        continue;
                    }
                    findings.push(format!(
                        "- {}: {}",
                        c.name,
                        clip_for_log(&c.output.to_string(), 600)
                    ));
                }
                while findings.len() > 1 && len16(&findings.join("\n")) > 6000 {
                    findings.remove(0);
                }
                result.trace.push(step);
                result.steps = result.trace.len() as u32;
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
                let (node_id, visit, cause) = failure_parts(failure);
                done.push(render_graph_failure(
                    definition, &visited, &message, node_id, visit, cause,
                ));
            }
            graph_run = Some(ran);
        }
        let mut seen_answers = self.person_answers.load(Ordering::SeqCst);
        while !remaining.is_empty() && iter < max_iterations {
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
            iter += 1;
            let step = remaining.remove(0);
            let index = result.trace.len() + 1;
            let total = index + remaining.len();
            emit(AgentEvent::StepStart {
                step: step.clone(),
                index,
                total,
            });
            let over = |extra: &Usage| self.breach(Some(extra)).is_some();
            let step_result =
                match execute_step(&self.ctx, goal, &step, index, total, &done, &over).await {
                    Ok(out) => {
                        self.bump(&out.usage, "execute");
                        out.result
                    }
                    Err(err) => {
                        if self.ctx.aborted() {
                            return Err(err);
                        }
                        let message = err.to_string();
                        emit(AgentEvent::Error {
                            phase: "execute".into(),
                            error: message.clone(),
                            code: None,
                        });
                        StepResult {
                            step: step.clone(),
                            summary: if matches!(err, Error::Timeout(_)) {
                                format!("{message}\n{EXECUTOR__TIMED_OUT_STEP_NOTE}")
                            } else {
                                message
                            },
                            tool_calls: vec![],
                            blocked: true,
                            tier: None,
                            model: None,
                            escalations: None,
                        }
                    }
                };
            result.steps = iter;
            result.applied += step_result.tool_calls.iter().filter(|c| c.ok).count() as u32;
            result.trace.push(step_result.clone());
            emit(AgentEvent::StepComplete {
                step: step.clone(),
                result: step_result.clone(),
            });
            done.push(done_line(&step_result));
            for c in step_result.tool_calls.iter().filter(|c| c.ok) {
                if core.builtins.contains(&c.name) {
                    continue;
                }
                findings.push(format!(
                    "- {}: {}",
                    c.name,
                    clip_for_log(&c.output.to_string(), 600)
                ));
            }
            while findings.len() > 1 && len16(&findings.join("\n")) > 6000 {
                findings.remove(0);
            }
            self.check_abort()?;

            // The trace of a long run is summarised before it crowds the prompt out.
            if by_tokens && r.compaction.auto {
                let room = r
                    .compaction
                    .threshold_tokens
                    .saturating_sub(self.fixed + estimate_messages_tokens(&history))
                    .max(1);
                let before = estimate_tokens(&done.join("\n"));
                if before > room {
                    let options = CompressOptions {
                        keep_recent: Some(r.compaction.keep_recent_steps),
                        summary_max_tokens: Some(r.compaction_budget),
                        max_input_tokens: Some(self.summary_input),
                        timeout_ms: Some(r.chat_timeout_ms),
                        cancel: self.ctx.cancel.clone(),
                        ..Default::default()
                    };
                    let (compacted, spent) =
                        compact_steps(done.clone(), &*summary_model, room, &options).await;
                    if let Some(u) = &spent {
                        self.bump(u, "compact");
                    }
                    if compacted != done {
                        done = compacted;
                        emit(AgentEvent::ContextCompacted {
                            scope: "trace".into(),
                            before_tokens: before,
                            after_tokens: estimate_tokens(&done.join("\n")),
                        });
                    }
                }
            }
            self.check_abort()?;

            let answers = self.person_answers.load(Ordering::SeqCst);
            let by_answer = answers > seen_answers;
            seen_answers = answers;
            let room = iter < max_iterations && self.breach(None).is_none();
            let by_rule = core.config.replan
                && room
                && revisions < r.max_revisions
                && match &core.config.replan_after {
                    ReplanAfter::Always => true,
                    ReplanAfter::Failure => should_replan(&step_result),
                    ReplanAfter::Predicate(f) => f(&step_result),
                };
            if !((by_answer && room) || by_rule) {
                continue;
            }
            let left: Vec<String> = remaining.iter().map(|s| s.description.clone()).collect();
            let decision = decide_replan(&self.ctx, goal, &done, &left, by_answer).await?;
            self.bump(&decision.usage, "replan");
            if let Some(error) = &decision.error {
                emit(AgentEvent::Error {
                    phase: "replan".into(),
                    error: error.clone(),
                    code: None,
                });
            }
            emit(AgentEvent::ReplanDecision {
                mode: decision.decision.clone(),
                reason: decision.reason.clone(),
                by_user: false,
                cause: Some(
                    if by_answer {
                        "user-answer"
                    } else {
                        "llm-decision"
                    }
                    .to_string(),
                ),
                failed: decision.failed,
            });
            if decision.decision == "finish" {
                break;
            }
            if decision.decision == "revise" && !decision.plan.is_empty() {
                if !by_answer {
                    revisions += 1;
                }
                revised = true;
                let cap = r.max_plan_steps.min((max_iterations - iter) as usize);
                remaining = decision
                    .plan
                    .iter()
                    .take(cap)
                    .enumerate()
                    .map(|(i, d)| PlanStep {
                        id: format!("r{iter}-{}", i + 1),
                        description: d.clone(),
                        expected_outcome: None,
                        suggested_tools: None,
                        requires_tools: None,
                        complexity: None,
                        direct: None,
                    })
                    .collect();
                emit(AgentEvent::PlanRevised {
                    plan: Plan {
                        thought: plan.thought.clone(),
                        steps: remaining.clone(),
                    },
                    reason: decision.reason,
                });
            }
        }
        if !remaining.is_empty()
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
            .map(|t| t.summary.trim().to_string())
            .filter(|s| !s.is_empty() && !STOCK.is_match(s))
            .collect();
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
        if !own_words_only {
            let acted = result
                .trace
                .iter()
                .flat_map(|t| &t.tool_calls)
                .any(|c| c.ok && !QUIET_TOOLS.contains(&c.name.as_str()));
            // A graph's nodes say what they did themselves.
            let effects = (!acted && graph_run.is_none()).then_some(RUNNER__ACTION_NOTHING_DONE);
            match synthesize_answer(&self.ctx, goal, &done, &findings, false, effects).await {
                Ok(answer) => {
                    self.bump(&answer.usage, "synthesize");
                    if !answer.text.is_empty() {
                        summary = answer.text;
                    } else if let Some(why) = answer.empty {
                        self.ctx.warn(&why);
                    }
                }
                Err(err) => {
                    if self.ctx.aborted() {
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
        self.remember("assistant", &summary).await;
        result.final_text = summary;

        if let Some(memory) = &self.memory
            && (if by_tokens {
                r.compaction.auto
            } else {
                r.compress_after_chars > 0
            })
            && let Ok(transcript) = memory.load(&self.session).await
        {
            let before = estimate_messages_tokens(&transcript);
            let (compacted, spent) = compress_history(
                transcript.clone(),
                &*summary_model,
                &self.compress_options(by_tokens),
            )
            .await;
            if let Some(u) = &spent {
                self.bump(u, "compact");
            }
            if compacted != transcript
                && memory
                    .replace(&self.session, compacted.clone())
                    .await
                    .is_ok()
            {
                emit(AgentEvent::ContextCompacted {
                    scope: "history".into(),
                    before_tokens: before,
                    after_tokens: estimate_messages_tokens(&compacted),
                });
            }
        }
        Ok(())
    }
}
