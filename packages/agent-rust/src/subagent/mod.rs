//! Helpers the model starts itself (`subagent-dynamic.ts`): the `spawn_subagent` tool and its
//! rules. A privilege boundary: a helper never gets more than the run that started it - not a
//! tool, a model, a limit or a consent. Every rule here has a test in `tests/subagent.rs`.

use crate::config::AgentConfig;
use crate::error::{Error, Result};
use crate::events::{AgentEvent, EventEnvelope, SubagentRef};
use crate::limits::TokenLimits;
use crate::llm::model::LanguageModel;
use crate::loop_types::Usage;
use crate::providers::registry::{ModelRef, StageModel};
use crate::texts::DYNAMIC_SHARED__SPAWN_INPUT_HINT;
use crate::tools::approval::ApprovalState;
use crate::tools::ask_user::AskUserChannel;
use crate::tools::tool::{AgentTool, ToolSet, define_tool};
use crate::tools::wait_clock::WaitClock;
use crate::tools::wrap::CallCounter;
use crate::util::{len16, random_uuid};
use serde_json::{Value, json};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use tokio::sync::Semaphore;

pub mod tool;
pub mod worker;

pub use tool::{
    REMOTE_SUBAGENT_LIMITS, RemoteSubagentContext, RemoteSubagentDispatch, RemoteSubagentLimits,
    RemoteSubagentResult, RemoteSubagentTask, SUBAGENT_DEFAULT_MAX_CONCURRENT,
    SUBAGENT_DEFAULT_OUTPUT_MAX_CHARS, SubagentIsolation, SubagentProfile, SubagentToolOptions,
    clip_subagent_text, create_subagent_tool, remote_subagent_event_of, remote_subagent_usage_of,
    slim_event,
};
pub use worker::assert_worker_safe_config;

pub const SPAWN_SUBAGENT_TOOL: &str = "spawn_subagent";
pub const SUBAGENT_MAX_DEPTH_LIMIT: u32 = 4;
pub const SUBAGENT_TASK_MAX_CHARS: usize = 8000;
pub const SUBAGENT_ROLE_MAX_CHARS: usize = 2000;
pub const SUBAGENT_MAX_TOOL_NAMES: usize = 64;
/// The notebook's tools: never given to a helper.
const WITHHELD: [&str; 2] = ["save_skill", "forget_skill"];

/// Which of the run's tools a helper gets when the model names none.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum SubagentDefaultTools {
    #[default]
    ReadOnly,
    All,
}

/// `subagents.dynamic`: every field optional, the defaults in [`resolve_dynamic_subagents`].
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct DynamicSubagentsConfig {
    /// How deep helpers may start helpers (default 1: a helper starts none; at most 4).
    pub max_depth: Option<u32>,
    /// Helpers one run tree may start (default 8).
    pub max_children: Option<u32>,
    /// Helpers at work at once (default 3).
    pub max_concurrent: Option<u32>,
    /// The share of what is left of the run's budgets a helper gets (default 0.5).
    pub budget_share: Option<f64>,
    /// No helper is started with fewer total tokens than this (default 2000).
    pub min_tokens: Option<u64>,
    /// A helper's time limit in ms, waits for a person not counted (default 300000; 0 = none).
    pub timeout_ms: Option<u64>,
    pub default_tools: Option<SubagentDefaultTools>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ResolvedDynamicSubagents {
    pub max_depth: u32,
    pub max_children: u32,
    pub max_concurrent: u32,
    pub budget_share: f64,
    pub min_tokens: u64,
    pub timeout_ms: u64,
    pub default_tools: SubagentDefaultTools,
}

fn at_least(value: u64, name: &str, min: u64, max: Option<u64>) -> Result<u64> {
    if value < min || max.is_some_and(|m| value > m) {
        return Err(Error::Config(format!(
            "subagents.dynamic.{name} must be a whole number >= {min}{}, got: {value}",
            max.map(|m| format!(" and <= {m}")).unwrap_or_default()
        )));
    }
    Ok(value)
}

pub fn resolve_dynamic_subagents(c: &DynamicSubagentsConfig) -> Result<ResolvedDynamicSubagents> {
    let budget_share = c.budget_share.unwrap_or(0.5);
    if budget_share.is_nan() || budget_share <= 0.0 || budget_share > 1.0 {
        return Err(Error::Config(format!(
            "subagents.dynamic.budgetShare must be a number above 0 and at most 1, got: {budget_share}"
        )));
    }
    let limit = Some(u64::from(SUBAGENT_MAX_DEPTH_LIMIT));
    Ok(ResolvedDynamicSubagents {
        max_depth: at_least(u64::from(c.max_depth.unwrap_or(1)), "maxDepth", 1, limit)? as u32,
        max_children: at_least(
            u64::from(c.max_children.unwrap_or(8)),
            "maxChildren",
            1,
            None,
        )? as u32,
        max_concurrent: at_least(
            u64::from(c.max_concurrent.unwrap_or(3)),
            "maxConcurrent",
            1,
            None,
        )? as u32,
        budget_share,
        min_tokens: at_least(c.min_tokens.unwrap_or(2000), "minTokens", 1, None)?,
        timeout_ms: c.timeout_ms.unwrap_or(300_000),
        default_tools: c.default_tools.unwrap_or_default(),
    })
}

fn spawn_error(message: impl AsRef<str>) -> Error {
    Error::Other(format!("{SPAWN_SUBAGENT_TOOL}: {}", message.as_ref()))
}

pub fn spawn_input_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "task": {
                "type": "string",
                "description": "The complete, self-contained sub-task. The helper sees nothing of your context except this text: include every fact, id and constraint it needs, and say what to return.",
            },
            "role": {
                "type": "string",
                "description": "Optional: who the helper should be for this task and how to work, in a sentence or two (e.g. \"a careful code reviewer; report only real bugs\").",
            },
            "tools": {
                "type": "array",
                "items": {"type": "string"},
                "description": "Optional: the names of YOUR tools the helper may use. Only tools you have can be named. Omit it for the default set; pass [] for a helper that only reasons.",
            },
        },
        "required": ["task"],
        "additionalProperties": false,
    })
}

/// What the model asked for, checked.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SpawnInput {
    pub task: String,
    pub role: Option<String>,
    pub tools: Option<Vec<String>>,
}

/// The model's input, checked. Anything but `task`, `role` and `tools` is refused: a helper runs
/// on the run's models, limits and approval rules, and the model cannot set any of them.
pub fn clean_spawn_input(raw: &Value) -> Result<SpawnInput> {
    let Some(raw) = raw.as_object() else {
        return Err(spawn_error(format!(
            "the input must be an object {DYNAMIC_SHARED__SPAWN_INPUT_HINT}"
        )));
    };
    let unknown: Vec<String> = raw
        .keys()
        .filter(|k| !["task", "role", "tools"].contains(&k.as_str()))
        .map(|k| Value::String(k.clone()).to_string())
        .collect();
    if !unknown.is_empty() {
        return Err(spawn_error(format!(
            "unknown parameter(s) {} - a helper runs on your models, limits and approval rules, and none of them can be set here. The only parameters are task, role and tools",
            unknown.join(", ")
        )));
    }
    let task = raw
        .get("task")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    if task.is_empty() {
        return Err(spawn_error(
            "\"task\" is required: a complete, self-contained task",
        ));
    }
    if len16(&task) > SUBAGENT_TASK_MAX_CHARS {
        return Err(spawn_error(format!(
            "\"task\" is {} characters; the limit is {SUBAGENT_TASK_MAX_CHARS}",
            len16(&task)
        )));
    }
    let role = match raw.get("role") {
        None | Some(Value::Null) => None,
        Some(Value::String(r)) => {
            let r = r.trim();
            if len16(r) > SUBAGENT_ROLE_MAX_CHARS {
                return Err(spawn_error(format!(
                    "\"role\" is {} characters; the limit is {SUBAGENT_ROLE_MAX_CHARS}",
                    len16(r)
                )));
            }
            (!r.is_empty()).then(|| r.to_string())
        }
        Some(_) => return Err(spawn_error("\"role\" must be a string")),
    };
    let tools = match raw.get("tools") {
        None | Some(Value::Null) => None,
        Some(Value::Array(list)) if list.iter().all(Value::is_string) => {
            if list.len() > SUBAGENT_MAX_TOOL_NAMES {
                return Err(spawn_error(format!(
                    "\"tools\" names {} tools; the limit is {SUBAGENT_MAX_TOOL_NAMES}",
                    list.len()
                )));
            }
            let mut out: Vec<String> = vec![];
            for t in list.iter().filter_map(Value::as_str).map(str::trim) {
                if !t.is_empty() && !out.iter().any(|o| o == t) {
                    out.push(t.to_string());
                }
            }
            Some(out)
        }
        Some(_) => return Err(spawn_error("\"tools\" must be a list of tool names")),
    };
    Ok(SpawnInput { task, role, tools })
}

/// The helper's goal: its task, under the role the model gave it.
pub fn render_subagent_task(input: &SpawnInput) -> String {
    match &input.role {
        Some(role) => format!(
            "Your role for this task, as described by the agent that delegated it to you:\n{role}\n\nTask:\n{}",
            input.task
        ),
        None => input.task.clone(),
    }
}

fn quote_names(names: &[String]) -> String {
    if names.is_empty() {
        return "(none)".into();
    }
    let shown: Vec<String> = names.iter().take(40).map(|n| format!("\"{n}\"")).collect();
    let more = if names.len() > 40 {
        format!(", ... ({} more)", names.len() - 40)
    } else {
        String::new()
    };
    format!("{}{more}", shown.join(", "))
}

/// The tools a helper gets: a subset of `parent` (name, read-only), never more. `implicit` are
/// the run's own built-ins (never granted, silently dropped from a request).
pub fn narrow_subagent_tools(
    parent: &[(String, bool)],
    requested: Option<&[String]>,
    default_tools: SubagentDefaultTools,
    implicit: &[String],
) -> Result<Vec<String>> {
    let withheld = |n: &str| WITHHELD.contains(&n);
    let grantable: Vec<&(String, bool)> = parent
        .iter()
        .filter(|(n, _)| !implicit.contains(n) && !withheld(n))
        .collect();
    let Some(requested) = requested else {
        return Ok(grantable
            .iter()
            .filter(|(_, read_only)| default_tools == SubagentDefaultTools::All || *read_only)
            .map(|(n, _)| n.clone())
            .collect());
    };
    let asked: Vec<String> = requested
        .iter()
        .filter(|n| !implicit.contains(n))
        .cloned()
        .collect();
    let refused: Vec<String> = asked.iter().filter(|n| withheld(n)).cloned().collect();
    if !refused.is_empty() {
        return Err(spawn_error(format!(
            "{} cannot be given to a helper: the notebook of lessons stays with you. Ask the helper to report what it learned, and write it down yourself",
            quote_names(&refused)
        )));
    }
    let have: Vec<String> = grantable.iter().map(|(n, _)| n.clone()).collect();
    let missing: Vec<String> = asked
        .iter()
        .filter(|n| !have.contains(n))
        .cloned()
        .collect();
    if !missing.is_empty() {
        return Err(spawn_error(format!(
            "you do not have the tool(s) {} - a helper can only use tools you have. Yours: {}",
            quote_names(&missing),
            quote_names(&have)
        )));
    }
    Ok(asked)
}

/// Refuses a helper past the depth limit or the tree's count of helpers.
pub fn assert_spawn_allowed(
    depth: u32,
    spawned: u32,
    max_depth: u32,
    max_children: u32,
) -> Result<()> {
    if depth >= max_depth {
        return Err(spawn_error(format!(
            "a helper at depth {depth} cannot start helpers of its own (the limit is {max_depth}). Do the work yourself"
        )));
    }
    if spawned >= max_children {
        return Err(spawn_error(format!(
            "this run has already started {spawned} helper(s), the limit ({max_children}). Do the rest yourself"
        )));
    }
    Ok(())
}

/// What a running helper still holds of the run's budgets.
pub struct SpawnReservation {
    pub limits: TokenLimits,
    pub max_tool_calls: Option<u32>,
    pub(crate) spent: Mutex<Usage>,
    pub(crate) calls: Arc<CallCounter>,
}

impl SpawnReservation {
    pub fn new(limits: TokenLimits, max_tool_calls: Option<u32>) -> Self {
        SpawnReservation {
            limits,
            max_tool_calls,
            spent: Mutex::new(Usage::default()),
            calls: Arc::new(CallCounter::new(0, None)),
        }
    }
}

/// The budgets of the run that starts a helper, as they stand.
#[derive(Debug, Clone, Copy)]
pub struct SpawnParentBudget {
    pub limits: TokenLimits,
    pub usage: Usage,
    /// 0 = unlimited.
    pub max_tool_calls: u32,
    pub tool_calls: u32,
    pub max_iterations: u32,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SpawnBudget {
    pub limits: TokenLimits,
    pub max_tool_calls: Option<u32>,
    pub max_iterations: u32,
}

/// A helper's budgets: `budget_share` of what is left of each of the run's caps, after what the
/// helpers at work were promised. A cap the run does not have, the helper does not get.
pub fn share_subagent_budget(
    parent: &SpawnParentBudget,
    running: &[Arc<SpawnReservation>],
    budget_share: f64,
    min_tokens: u64,
) -> Result<SpawnBudget> {
    type Cap = fn(&TokenLimits) -> Option<u64>;
    type Field = fn(&Usage) -> u64;
    let kinds: [(Cap, Field, &str, u64); 4] = [
        (|l| l.max_total_tokens, |u| u.total_tokens, "total", 1),
        (|l| l.max_input_tokens, |u| u.input_tokens, "input", 1),
        (|l| l.max_output_tokens, |u| u.output_tokens, "output", 4),
        (
            |l| l.max_reasoning_tokens,
            |u| u.reasoning_tokens,
            "reasoning",
            0,
        ),
    ];
    let mut caps: [Option<u64>; 4] = [None; 4];
    for (i, (cap, field, label, divisor)) in kinds.iter().enumerate() {
        let Some(max) = cap(&parent.limits).filter(|m| *m > 0) else {
            continue;
        };
        let promised: u64 = running
            .iter()
            .filter_map(|r| {
                cap(&r.limits)
                    .filter(|c| *c > 0)
                    .map(|c| c.saturating_sub(field(&r.spent.lock().unwrap())))
            })
            .sum();
        let left = max
            .saturating_sub(field(&parent.usage))
            .saturating_sub(promised);
        let share = (left as f64 * budget_share).floor() as u64;
        let min = if *divisor != 0 {
            min_tokens.div_ceil(*divisor)
        } else {
            1
        };
        if share < min {
            return Err(spawn_error(format!(
                "not enough of the {label}-token budget is left for a helper ({left} left, a helper's share would be {share}, the minimum is {min}). Finish the work yourself, briefly"
            )));
        }
        caps[i] = Some(share);
    }
    let mut max_tool_calls = None;
    if parent.max_tool_calls > 0 {
        let promised: u32 = running
            .iter()
            .filter_map(|r| {
                r.max_tool_calls
                    .filter(|c| *c > 0)
                    .map(|c| c.saturating_sub(r.calls.calls()))
            })
            .sum();
        let left = parent
            .max_tool_calls
            .saturating_sub(parent.tool_calls)
            .saturating_sub(promised);
        let share = (f64::from(left) * budget_share).floor() as u32;
        if share < 1 {
            return Err(spawn_error(format!(
                "not enough of the tool-call budget is left for a helper ({left} call(s) left). Finish the work yourself"
            )));
        }
        max_tool_calls = Some(share);
    }
    let iterations = (f64::from(parent.max_iterations) * budget_share).floor() as u32;
    Ok(SpawnBudget {
        limits: TokenLimits {
            max_total_tokens: caps[0],
            max_input_tokens: caps[1],
            max_output_tokens: caps[2],
            max_reasoning_tokens: caps[3],
            per_call: None,
            when_thinking: Default::default(),
        },
        max_tool_calls,
        max_iterations: iterations.max(1),
    })
}

pub fn spawn_tool_description(default_tools: SubagentDefaultTools) -> String {
    format!(
        "Start a helper agent on a self-contained sub-task and get its final answer back. \
Worth it for a sub-task that is independent of the rest of your work (several helpers called in the same turn run in parallel), or one that means reading a lot when you only need the conclusion. \
Not worth it for a single tool call or a quick question: a helper plans, works and writes an answer of its own, and every token and tool call it spends comes out of THIS run's budget. \
The helper sees nothing of your context: put everything it needs into \"task\". \
It can use only tools you have - name them in \"tools\" (without it: {}) - and it works under the same approval rules as you.",
        if default_tools == SubagentDefaultTools::All {
            "all your tools"
        } else {
            "your read-only tools"
        }
    )
}

/// A helper's `subagent.start` (and those under it) seen from one level up.
fn deepen(event: AgentEvent) -> AgentEvent {
    match event {
        AgentEvent::SubagentStart {
            id,
            name,
            task,
            profile,
            parent_id,
            depth,
            dynamic,
            role,
            tools,
        } => AgentEvent::SubagentStart {
            id,
            name,
            task,
            profile,
            parent_id,
            depth: Some(depth.unwrap_or(1) + 1),
            dynamic,
            role,
            tools,
        },
        AgentEvent::SubagentEvent { id, name, event } => AgentEvent::SubagentEvent {
            id,
            name,
            event: Box::new(EventEnvelope {
                event: deepen(event.event),
                ..*event
            }),
        },
        other => other,
    }
}

/// An event of a helper as its parent passes it on: a helper's own helper gets this helper as
/// its parent, and everything under it is one level deeper.
pub fn adopt_subagent_event(event: AgentEvent, parent_id: &str) -> AgentEvent {
    match event {
        AgentEvent::SubagentStart {
            id,
            name,
            task,
            profile,
            depth,
            dynamic,
            role,
            tools,
            ..
        } => AgentEvent::SubagentStart {
            id,
            name,
            task,
            profile,
            parent_id: Some(parent_id.to_string()),
            depth: Some(depth.unwrap_or(1) + 1),
            dynamic,
            role,
            tools,
        },
        other => deepen(other),
    }
}

/// What a helper's agent is made with, besides its config: the consent state, the count and the
/// question channel of the run tree it belongs to.
#[derive(Clone)]
pub(crate) struct SpawnSeed {
    pub approval: Arc<ApprovalState>,
    pub subagent: SubagentRef,
    pub root: Arc<AtomicU32>,
    pub count_parent: Arc<CallCounter>,
    pub may_spawn: bool,
    pub ask_user: Option<AskUserChannel>,
    pub clock: Arc<WaitClock>,
    /// The MCP skills the run that spawned this helper acts on.
    pub mcp_skills: Arc<dyn Fn() -> Vec<String> + Send + Sync>,
    /// The count of the MCP servers' questions in the run the HOST started.
    pub elicitations: Arc<AtomicU32>,
    /// The control of the run the host started: helpers at any depth register there.
    pub control: Option<crate::agent::RunControl>,
    /// The journal of the task of the run the host started (`RunOptions::undo`).
    pub undo: Option<crate::undo::TaskUndoJournal>,
    /// A node of a graph (`orchestrator.steer_nodes`): what the person sent the run since this node
    /// last asked, for its next tool-calling round. The run's own queue is not touched.
    pub steer: Option<Arc<crate::agent::NodeSteer>>,
    /// The caller's skills (its book, read when the helper is made): the helper is given them in
    /// place of its config's - the lessons and the MCP servers' ones among them.
    pub skills: Option<Arc<crate::skills::SkillBook>>,
}

/// What the agent that mounts `spawn_subagent` hands its helpers.
pub(crate) struct SpawnDeps {
    pub settings: ResolvedDynamicSubagents,
    pub config: AgentConfig,
    pub limits: TokenLimits,
    pub max_tool_calls: u32,
    pub max_iterations: u32,
    /// The agent's own tools, as it mounted them (not wrapped for a run).
    pub tools: ToolSet,
    pub implicit: Vec<String>,
    pub executor: Arc<dyn LanguageModel>,
    pub planner: Arc<dyn LanguageModel>,
    pub synthesizer: Arc<dyn LanguageModel>,
    /// The agent's executor tiers, when it has them: a helper / a node runs on them too.
    pub tiers: Option<Arc<crate::agent::context::ExecutorTiers>>,
    pub approval: Arc<ApprovalState>,
    pub book: Option<Arc<crate::skills::SkillBook>>,
}

/// A run's place in its tree of helpers.
pub struct SpawnRun {
    pub(crate) depth: u32,
    pub(crate) root: Arc<AtomicU32>,
    pub(crate) running: Mutex<Vec<Arc<SpawnReservation>>>,
    pub(crate) gate: Arc<Semaphore>,
    pub(crate) usage: Arc<dyn Fn() -> Usage + Send + Sync>,
    pub(crate) deps: Arc<SpawnDeps>,
    /// The run's own thinking (`RunOptions::thinking`): its helpers think as it does.
    pub(crate) thinking: Option<crate::thinking::ThinkingConfig>,
}

fn merge_limits(base: Option<TokenLimits>, over: TokenLimits) -> TokenLimits {
    let base = base.unwrap_or_default();
    TokenLimits {
        max_input_tokens: over.max_input_tokens.or(base.max_input_tokens),
        max_output_tokens: over.max_output_tokens.or(base.max_output_tokens),
        max_reasoning_tokens: over.max_reasoning_tokens.or(base.max_reasoning_tokens),
        max_total_tokens: over.max_total_tokens.or(base.max_total_tokens),
        per_call: base.per_call,
        when_thinking: base.when_thinking,
    }
}

/// The `spawn_subagent` tool. It works only inside a run of an agent with `subagents` set.
pub(crate) fn create_spawn_tool(default_tools: SubagentDefaultTools) -> AgentTool {
    let mut tool = define_tool(
        spawn_tool_description(default_tools),
        spawn_input_schema(),
        |raw, ctx| async move {
            let Some((run, scope)) = ctx
                .run
                .as_ref()
                .and_then(|r| r.shared.spawn.clone().map(|s| (r.clone(), s)))
            else {
                return Err(Error::msg(format!(
                    "{SPAWN_SUBAGENT_TOOL} can only be called inside a run"
                )));
            };
            let deps = scope.deps.clone();
            let settings = deps.settings;
            let input = clean_spawn_input(&raw)?;
            assert_spawn_allowed(
                scope.depth,
                scope.root.load(Ordering::SeqCst),
                settings.max_depth,
                settings.max_children,
            )?;
            let parent: Vec<(String, bool)> = deps
                .tools
                .iter()
                .map(|(n, t)| (n.clone(), t.read_only))
                .collect();
            let mut implicit = vec![SPAWN_SUBAGENT_TOOL.to_string()];
            implicit.extend(deps.implicit.iter().cloned());
            let names = narrow_subagent_tools(
                &parent,
                input.tools.as_deref(),
                settings.default_tools,
                &implicit,
            )?;
            let tools: ToolSet = names
                .iter()
                .map(|n| (n.clone(), deps.tools[n].clone()))
                .collect();
            let depth = scope.depth + 1;
            scope.root.fetch_add(1, Ordering::SeqCst);
            let unspawn = || {
                let _ = scope
                    .root
                    .fetch_update(Ordering::SeqCst, Ordering::SeqCst, |n| {
                        Some(n.saturating_sub(1))
                    });
            };
            let id = random_uuid();
            let name = SPAWN_SUBAGENT_TOOL.to_string();
            let permit = tokio::select! {
                biased;
                _ = ctx.cancel.cancelled() => { unspawn(); return Err(Error::aborted()); }
                p = scope.gate.clone().acquire_owned() => p.map_err(|e| Error::msg(e.to_string()))?,
            };
            let budget = share_subagent_budget(
                &SpawnParentBudget {
                    limits: deps.limits,
                    usage: (scope.usage)(),
                    max_tool_calls: deps.max_tool_calls,
                    tool_calls: run.shared.counter.calls(),
                    max_iterations: deps.max_iterations,
                },
                &scope.running.lock().unwrap().clone(),
                settings.budget_share,
                settings.min_tokens,
            )
            .inspect_err(|_| unspawn())?;
            let mut reservation = SpawnReservation::new(budget.limits, budget.max_tool_calls);
            // A helper's calls are counted here, and from here up the tree.
            reservation.calls = Arc::new(CallCounter::new(0, Some(run.shared.counter.clone())));
            let reservation = Arc::new(reservation);
            let mut config = deps.config.clone();
            config.model = ModelRef::Model(deps.executor.clone());
            config.planner = Some(StageModel::Full(ModelRef::Model(deps.planner.clone())));
            config.synthesizer = Some(StageModel::Full(ModelRef::Model(deps.synthesizer.clone())));
            config.tools = tools;
            config.available_tools = None;
            config.max_iterations = Some(budget.max_iterations);
            config.limits = Some(merge_limits(deps.config.limits, budget.limits));
            config.max_tool_calls = Some(budget.max_tool_calls.unwrap_or(0));
            config.memory = None;
            config.session_id = None;
            config.ask_user = None;
            config.learning = None;
            // A helper reaches the network only through its caller's tool objects (picked by
            // name): it never mounts a web_fetch of its own.
            config.egress = None;
            config.search = None;
            // Nor a sandbox of its own: it runs code only through the caller's run_js.
            #[cfg(feature = "sandbox")]
            {
                config.sandbox = None;
            }
            // A helper writes no checkpoint of its own: the run that started it does.
            config.persistence = None;
            // A helper runs under its caller's lease, and is spent for the run the host started.
            config.run_lease = None;
            config.outer_run = Some(crate::shared_limits::OuterRun {
                journal: run.journal.clone(),
                ..run.shared.outer.clone()
            });
            // What it writes is for its caller: it goes into the run's directory, and stays.
            config.run_dir = run.shared.run_dir();
            // A helper runs on the run's models, its tiers (and their escalation) included.
            config.executor_tiers = deps.tiers.as_deref().map(|t| t.as_config());
            config.mode = Default::default();
            config.orchestrator = None;
            if let Some(thinking) = &scope.thinking {
                config.thinking = Some(thinking.clone());
            }
            config.seed = Some(SpawnSeed {
                approval: deps.approval.clone(),
                subagent: SubagentRef {
                    id: id.clone(),
                    depth,
                },
                root: scope.root.clone(),
                count_parent: reservation.calls.clone(),
                may_spawn: depth < settings.max_depth,
                ask_user: run.shared.ask_user.clone(),
                clock: run.shared.clock.clone(),
                mcp_skills: {
                    let shared = run.shared.clone();
                    Arc::new(move || shared.mcp_skills_acting())
                },
                elicitations: run.shared.elicitations.clone(),
                control: run.shared.control.clone(),
                undo: run.shared.undo.clone(),
                steer: None,
                // A lesson is a plain skill to a helper: it reads it, it cannot change it.
                skills: deps.book.clone(),
            });
            scope.running.lock().unwrap().push(reservation.clone());
            run.emit(AgentEvent::SubagentStart {
                id: id.clone(),
                name: name.clone(),
                task: input.task.clone(),
                profile: None,
                parent_id: Some(run.run_id.clone()),
                depth: Some(1),
                dynamic: true,
                role: input.role.clone(),
                tools: Some(names),
            });
            let cancel = ctx.cancel.child_token();
            let timed_out = Arc::new(AtomicBool::new(false));
            // `control.stop_subagent(id)`: this helper stops, the run goes on.
            let stopped_by_user = Arc::new(AtomicBool::new(false));
            let _registered = run.shared.control.as_ref().map(|control| {
                let (flag, token) = (stopped_by_user.clone(), cancel.clone());
                control.register_subagent(
                    crate::agent::SubagentInfo {
                        id: id.clone(),
                        name: name.clone(),
                        task: input.task.clone(),
                        profile: None,
                        started_at: crate::util::now_ms(),
                        parent_id: run.subagent.as_ref().map(|s| s.id.clone()),
                        depth: Some(depth),
                        dynamic: true,
                        role: input.role.clone(),
                    },
                    Arc::new(move || {
                        flag.store(true, Ordering::SeqCst);
                        token.cancel();
                    }),
                )
            });
            let run_error: Arc<Mutex<Option<String>>> = Arc::default();
            let work = async {
                let agent = crate::agent::create_agent(config).await?;
                let (parent, res, err, sub_id, sub_name) = (
                    run.clone(),
                    reservation.clone(),
                    run_error.clone(),
                    id.clone(),
                    name.clone(),
                );
                let on_event = Arc::new(move |e: &EventEnvelope| {
                    if let AgentEvent::Error { phase, error, .. } = &e.event
                        && phase == "run"
                    {
                        *err.lock().unwrap() = Some(error.clone());
                    }
                    if let AgentEvent::Usage { usage, .. } = &e.event {
                        res.spent.lock().unwrap().add(usage);
                        parent.add_usage(usage);
                    }
                    parent.emit(AgentEvent::SubagentEvent {
                        id: sub_id.clone(),
                        name: sub_name.clone(),
                        event: Box::new(EventEnvelope {
                            event: adopt_subagent_event(e.event.clone(), &sub_id),
                            ..e.clone()
                        }),
                    });
                });
                let result = agent
                    .run(
                        &render_subagent_task(&input),
                        crate::agent::RunOptions {
                            on_event: Some(on_event),
                            cancel: Some(cancel.clone()),
                            ..Default::default()
                        },
                    )
                    .await?;
                if result.stopped {
                    return Err(Error::Aborted("The helper was aborted".into()));
                }
                if let Some(e) = run_error.lock().unwrap().clone() {
                    return Err(Error::msg(e));
                }
                Ok(result.final_text)
            };
            let timer = async {
                if settings.timeout_ms > 0 {
                    run.shared.clock.sleep(settings.timeout_ms).await;
                    timed_out.store(true, Ordering::SeqCst);
                    cancel.cancel();
                }
                futures::future::pending::<()>().await
            };
            let outcome: Result<String> = tokio::select! {
                r = work => r,
                _ = timer => unreachable!(),
            };
            drop(_registered);
            scope
                .running
                .lock()
                .unwrap()
                .retain(|r| !Arc::ptr_eq(r, &reservation));
            drop(permit);
            let spent = *reservation.spent.lock().unwrap();
            match outcome {
                Ok(text) => {
                    run.emit(AgentEvent::SubagentComplete {
                        id,
                        name,
                        text: text.clone(),
                        usage: spent,
                    });
                    Ok(Value::String(text))
                }
                Err(err) => {
                    let timed_out = timed_out.load(Ordering::SeqCst);
                    // The user's stop wins over a deadline that fired at the same moment; a
                    // stop of the whole run is the run's, not this helper's.
                    let stopped = stopped_by_user.load(Ordering::SeqCst) && !ctx.cancel.is_cancelled();
                    let message = if stopped {
                        "the helper was stopped by the user before it finished - carry on without its result, or take another approach".to_string()
                    } else if timed_out {
                        format!("the helper timed out after {}ms", settings.timeout_ms)
                    } else {
                        err.to_string()
                    };
                    run.emit(AgentEvent::SubagentError {
                        id,
                        name,
                        error: message.clone(),
                        stopped: stopped.then_some(true),
                        usage: Some(spent),
                    });
                    if stopped || timed_out {
                        return Err(spawn_error(message));
                    }
                    Err(err)
                }
            }
        },
    )
    .read_only(true)
    .prompt_hint(DYNAMIC_SHARED__SPAWN_INPUT_HINT);
    tool.raw_input = true;
    // The helper's run replays from the journal: the call runs again.
    tool.journal_rerun = true;
    tool
}

pub(crate) fn create_spawn_run(
    deps: Arc<SpawnDeps>,
    seed: Option<&SpawnSeed>,
    usage: Arc<dyn Fn() -> Usage + Send + Sync>,
    thinking: Option<crate::thinking::ThinkingConfig>,
) -> SpawnRun {
    SpawnRun {
        depth: seed.map_or(0, |s| s.subagent.depth),
        root: seed.map(|s| s.root.clone()).unwrap_or_default(),
        running: Mutex::new(vec![]),
        gate: Arc::new(Semaphore::new(deps.settings.max_concurrent as usize)),
        usage,
        deps,
        thinking,
    }
}
