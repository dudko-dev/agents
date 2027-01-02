//! The Orchestrator mode (`agent/orchestrator.dart`): the planner lays the work out as a graph
//! of agents, the pipeline engine runs it, and a graph editor may change it at the pauses
//! between waves. `shared` holds the rules (pure); this file runs them on the agent's own pieces.

pub mod shared;

use std::collections::{HashMap, HashSet};
use std::sync::atomic::AtomicU32;
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use serde_json::{Value, json};
use tokio::sync::Semaphore;
use tokio_util::sync::CancellationToken;

use crate::agent::context::{RunCtx, stage_call, usage_of_error, with_reasoning_room};
use crate::agent::stages::finish;
use crate::agent::{NodeSteer, QueuedMessage};
use crate::config::{AgentConfig, Planning, Synthesize};
use crate::error::{Error, Result};
use crate::events::{AgentEvent, EventEnvelope, SubagentRef};
use crate::limits::TokenLimits;
use crate::llm::generate::generate_structured_seen;
use crate::llm::model::LanguageModel;
use crate::loop_types::{PlanStep, StepResult, ToolCall, Usage};
use crate::pipeline::{
    PipelineError, PipelineNodeContext, PipelineNodeInput, PipelineNodeOutput, PipelineNodeRunner,
    PipelineResult, PipelineReviser, PipelineRevision, PipelineRevisionView, PipelineRunSettings,
    pick_pipeline_route, prepare_pipeline, render_pipeline_node_input, run_pipeline_graph,
    validate_pipeline,
};
use crate::providers::registry::{ModelRef, StageModel};
use crate::subagent::{
    SPAWN_SUBAGENT_TOOL, SpawnParentBudget, SpawnReservation, SpawnSeed, SubagentDefaultTools,
    adopt_subagent_event, narrow_subagent_tools, share_subagent_budget,
};
use crate::thinking::{Stage, ThinkingConfig};
use crate::tools::approval::{ApprovalEvents, ApprovalState, GatedCall, gate_tool_call};
use crate::tools::ask_user::AskUserChannel;
use crate::tools::search::tool_catalog_of;
use crate::tools::tool::ToolSet;
use crate::tools::wait_clock::WaitClock;
use crate::tools::wrap::CallCounter;
use crate::util::{clip, random_uuid};
pub use shared::*;

// ── The schemas of the two structured calls ──────────────────────────────────

fn graph_node_properties() -> Value {
    json!({
        "id": {"type": "string", "minLength": 1, "description": "Short slug, e.g. \"research\""},
        "role": {"type": "string", "minLength": 1, "description": "One line: what this node is"},
        "instructions": {"type": "string", "minLength": 1, "description": "What it must do and hand on"},
        "worker": {"type": "string", "description": "One of WORKERS; leave it out for the default"},
        "tools": {"type": "array", "items": {"type": "string"}, "description": "Names from TOOLS"},
        "mcpServers": {"type": "array", "items": {"type": "string"}, "description": "Names from MCP SERVERS"},
        "skills": {"type": "array", "items": {"type": "string"}, "description": "Names from SKILLS"},
        "routes": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "label": {"type": "string", "minLength": 1},
                    "description": {"type": "string"},
                },
                "required": ["label"],
                "additionalProperties": false,
            },
            "description": "The routes it picks one of after it answers",
        },
        "join": {"type": "string", "enum": ["all", "any"]},
        "kind": {"type": "string", "enum": ["agent", "review", "human"]},
    })
}

fn when_enum() -> Value {
    json!({"type": "string", "enum": ["always", "route", "otherwise", "contains"]})
}

/// The schema of the planner's graph (`graphPlanSchema`).
pub fn graph_plan_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "thought": {
                "type": "string",
                "minLength": 1,
                "description": "One paragraph: how the work is laid out",
            },
            "nodes": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": graph_node_properties(),
                    "required": ["id", "role", "instructions"],
                    "additionalProperties": false,
                },
                "description": "Empty for a greeting or small talk",
            },
            "entry": {"type": "string", "description": "The id of the node that receives the request"},
            "edges": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "from": {"type": "string", "minLength": 1},
                        "to": {"type": "string", "minLength": 1},
                        "when": when_enum(),
                        "label": {"type": "string", "description": "The route label, for when = \"route\""},
                        "text": {"type": "string", "description": "The text, for when = \"contains\""},
                    },
                    "required": ["from", "to"],
                    "additionalProperties": false,
                },
            },
            "maxNodeVisits": {"type": "integer"},
        },
        "required": ["thought", "nodes", "entry", "edges"],
        "additionalProperties": false,
    })
}

/// The schema of the graph editor's answer (`graphEditSchema`).
pub fn graph_edit_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "mode": {
                "type": "string",
                "enum": ["keep", "edit", "finish"],
                "description": "keep = go on as it is; edit = apply ops",
            },
            "reason": {"type": "string", "minLength": 1, "description": "One sentence"},
            "ops": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "op": {
                            "type": "string",
                            "enum": [
                                "add_node", "update_node", "remove_node", "add_edge",
                                "remove_edge", "add_review", "enqueue", "set_visits",
                            ],
                        },
                        "node": {
                            "type": "object",
                            "properties": graph_node_properties(),
                            "additionalProperties": false,
                        },
                        "id": {"type": "string"},
                        "from": {
                            "type": "array",
                            "items": {"type": "string"},
                            "description": "add_edge / remove_edge: one id; enqueue: ids",
                        },
                        "to": {"type": "string"},
                        "when": when_enum(),
                        "label": {"type": "string"},
                        "text": {"type": "string"},
                        "visits": {"type": "integer"},
                    },
                    "required": ["op"],
                    "additionalProperties": false,
                },
            },
        },
        "required": ["mode", "reason"],
        "additionalProperties": false,
    })
}

const UNTRUSTED_TOOLS: [&str; 2] = ["web_fetch", "web_search"];

/// What a graph's nodes may be given, from the agent's own tools (`orchestratorResources`):
/// the executor tiers as workers, then the subagents the host defined (`create_subagent_tool`'s
/// mark: the tool and each of its profiles, a worker each - never a tool), then the tools.
/// `hidden`: the agent's built-in tools, which no node is handed by name.
pub(crate) fn orchestrator_resources(
    tools: &ToolSet,
    hidden: &[String],
    tiers: Option<&crate::agent::context::ExecutorTiers>,
) -> OrchestratorResources {
    let mut workers = tier_workers(tiers);
    let mut list = vec![];
    let mut servers: indexmap::IndexMap<String, u32> = Default::default();
    for entry in tool_catalog_of(tools) {
        if hidden.contains(&entry.name)
            || [SPAWN_SUBAGENT_TOOL, "save_skill", "forget_skill"].contains(&entry.name.as_str())
        {
            continue;
        }
        if let Some(mark) = tools
            .get(&entry.name)
            .and_then(|t| t.subagent_worker.as_ref())
        {
            let kind = if mark.remote { "remote" } else { "subagent" };
            workers.push(OrchestratorWorker {
                name: entry.name.clone(),
                kind: kind.into(),
                description: entry.description.clone(),
            });
            for (profile, description) in &mark.profiles {
                workers.push(OrchestratorWorker {
                    name: format!("{}:{profile}", entry.name),
                    kind: kind.into(),
                    description: description.clone(),
                });
            }
            continue;
        }
        if let Some(server) = &entry.server {
            *servers.entry(server.clone()).or_default() += 1;
        }
        list.push(OrchestratorTool {
            untrusted: UNTRUSTED_TOOLS.contains(&entry.name.as_str()),
            name: entry.name,
            description: entry.description,
            read_only: entry.read_only,
            server: entry.server,
        });
    }
    OrchestratorResources {
        workers,
        tools: list,
        mcp_servers: servers
            .into_iter()
            .map(|(name, n)| NamedResource {
                name,
                description: format!("an MCP server with {n} tool(s)"),
            })
            .collect(),
        skills: vec![],
        human: false,
    }
}

/// The workers a graph may name when the agent has executor tiers (`orchestratorResources`):
/// `standard` and each configured tier.
fn tier_workers(tiers: Option<&crate::agent::context::ExecutorTiers>) -> Vec<OrchestratorWorker> {
    use crate::tiers::{MODEL_TIERS, ModelTier};
    let Some(tiers) = tiers else {
        return vec![];
    };
    MODEL_TIERS
        .iter()
        .filter(|t| **t == ModelTier::Standard || tiers.configured.contains(t))
        .map(|t| {
            let id = tiers
                .by_tier
                .get(t)
                .map(|m| format!(" ({})", m.id))
                .unwrap_or_default();
            let what = match t {
                ModelTier::Light => "cheap and fast, for simple work",
                ModelTier::Strong => "the strongest, for hard work",
                ModelTier::Standard => "the default",
            };
            OrchestratorWorker {
                name: t.as_str().to_string(),
                kind: "tier".to_string(),
                description: format!("the {} model{id}: {what}", t.as_str()),
            }
        })
        .collect()
}

// ── Laying the graph out ─────────────────────────────────────────────────────

/// What the planner's graph call came to (`GraphPlanOutcome`).
pub(crate) enum GraphPlan {
    Graph {
        graph: Value,
        definition: Value,
    },
    /// Nothing to do with tools: the run answers directly.
    Empty {
        thought: String,
    },
    /// No graph that runs: the run goes on in the plan mode.
    Fallback {
        reason: String,
        issues: Option<Vec<String>>,
    },
}

fn issues_of(
    graph: &Value,
    resources: &OrchestratorResources,
    settings: &ResolvedOrchestrator,
) -> (Vec<GraphIssue>, Value) {
    let definition = graph_to_pipeline(graph, settings.max_node_visits, settings.max_runs);
    let mut issues = check_orchestrator_graph(graph, resources.human, &[]);
    if issues.is_empty() {
        issues.extend(
            validate_pipeline(&definition)
                .errors
                .into_iter()
                .map(|e| GraphIssue {
                    code: e.code,
                    message: e.message,
                    node_id: e.node_id,
                }),
        );
    }
    (issues, definition)
}

fn render_history(ctx: &RunCtx) -> String {
    let turns: Vec<_> = ctx.history.iter().filter(|m| m.role != "system").collect();
    turns[turns.len().saturating_sub(8)..]
        .iter()
        .map(|m| format!("{}: {}", m.role, clip(&m.content, 1500)))
        .collect::<Vec<_>>()
        .join("\n")
}

fn nodes_empty(graph: &Value) -> bool {
    graph
        .get("nodes")
        .and_then(Value::as_array)
        .is_none_or(Vec::is_empty)
}

fn messages(issues: &[GraphIssue]) -> Vec<String> {
    issues.iter().map(|i| i.message.clone()).collect()
}

/// Ask the planner for a graph, check it, and ask once for a repair (`createGraphPlan`).
pub(crate) async fn create_graph_plan(
    ctx: &RunCtx,
    goal: &str,
    resources: &OrchestratorResources,
    settings: &ResolvedOrchestrator,
) -> Result<(GraphPlan, Usage)> {
    let mut usage = Usage::default();
    if ctx.planner_prompted {
        return Ok((
            GraphPlan::Fallback {
                reason: "the planner's model has no structured output: a graph needs it".into(),
                issues: None,
            },
            usage,
        ));
    }
    let system = orchestrator_system_prompt(
        &render_orchestrator_catalog(resources, OrchestratorTextLimits::CATALOG),
        settings.max_nodes,
        settings.max_node_visits,
    );
    let base = render_graph_plan_prompt(goal, &render_history(ctx), &[]);
    let schema = graph_plan_schema();
    let call = async |prompt: String, usage: &mut Usage| -> Result<Value> {
        let options = stage_call(ctx, Stage::Planner, &system).generate(ctx, prompt);
        let mut wasted = Usage::default();
        let got = with_reasoning_room(
            ctx,
            Stage::Planner,
            "plan",
            || generate_structured_seen(&*ctx.planner_model, &options, &schema, "graph"),
            |r| (finish(r.finish_reason), r.usage),
            &mut wasted,
        )
        .await;
        usage.add(&wasted);
        match got {
            Ok(r) => {
                usage.add(&r.usage);
                Ok(r.object)
            }
            Err(err) => {
                usage.add(&usage_of_error(&err));
                Err(err)
            }
        }
    };
    let warn = |lines: &[String]| {
        for line in lines {
            ctx.warn_event(&format!("[orchestrator] {line}"));
        }
    };
    let failed = |err: Error, reason: &str, issues: Option<&[GraphIssue]>| {
        if ctx.aborted() {
            return Err(err);
        }
        Ok(GraphPlan::Fallback {
            reason: format!("{reason}: {err}"),
            issues: issues.filter(|i| !i.is_empty()).map(messages),
        })
    };
    let raw = match call(base.clone(), &mut usage).await {
        Ok(raw) => raw,
        Err(err) => {
            return Ok((
                failed(err, "the planner could not lay out a graph", None)?,
                usage,
            ));
        }
    };
    let mut normalized = normalize_graph(
        &raw,
        resources,
        settings.max_nodes,
        settings.max_node_visits,
    );
    warn(&normalized.warnings);
    if nodes_empty(&normalized.graph) {
        let thought = normalized.graph["thought"]
            .as_str()
            .unwrap_or_default()
            .to_string();
        return Ok((GraphPlan::Empty { thought }, usage));
    }
    let (mut issues, mut definition) = issues_of(&normalized.graph, resources, settings);
    if !issues.is_empty() {
        let lines: Vec<String> = issues
            .iter()
            .map(|i| format!("the graph could not run: {}", i.message))
            .collect();
        warn(&lines);
        let repair = render_graph_repair_prompt(&base, &normalized.graph, &issues);
        let raw = match call(repair, &mut usage).await {
            Ok(raw) => raw,
            Err(err) => {
                let out = failed(
                    err,
                    "the graph could not run, and its repair failed",
                    Some(&issues),
                )?;
                return Ok((out, usage));
            }
        };
        normalized = normalize_graph(
            &raw,
            resources,
            settings.max_nodes,
            settings.max_node_visits,
        );
        warn(&normalized.warnings);
        if nodes_empty(&normalized.graph) {
            return Ok((
                GraphPlan::Fallback {
                    reason: "the repaired graph has no nodes".into(),
                    issues: Some(messages(&issues)),
                },
                usage,
            ));
        }
        (issues, definition) = issues_of(&normalized.graph, resources, settings);
        if !issues.is_empty() {
            return Ok((
                GraphPlan::Fallback {
                    reason: "the graph could not run, even after a repair".into(),
                    issues: Some(messages(&issues)),
                },
                usage,
            ));
        }
    }
    Ok((
        GraphPlan::Graph {
            graph: normalized.graph,
            definition,
        },
        usage,
    ))
}

// ── A node's visit ───────────────────────────────────────────────────────────

/// What the agent hands the nodes of its graphs: its own pieces.
pub(crate) struct NodeDeps {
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
    /// The run's skills, read live: the host's, the lessons it wrote and the MCP servers' (made
    /// at run time, never by a config). A node is given them all; its brief names the ones to
    /// load.
    pub book: Option<Arc<crate::skills::SkillBook>>,
}

/// The run a graph belongs to, as its nodes need it.
pub(crate) struct NodeRun {
    pub deps: Arc<NodeDeps>,
    pub settings: ResolvedOrchestrator,
    pub resources: OrchestratorResources,
    pub run_id: String,
    pub root: Arc<AtomicU32>,
    pub counter: Arc<CallCounter>,
    pub usage: Arc<dyn Fn() -> Usage + Send + Sync>,
    pub add_usage: Arc<dyn Fn(&Usage, &str) + Send + Sync>,
    pub ask_user: Option<AskUserChannel>,
    pub clock: Arc<WaitClock>,
    /// The MCP skills the run acts on: a node works for its run's skill too.
    pub mcp_skills: Arc<dyn Fn() -> Vec<String> + Send + Sync>,
    /// The run's count of the MCP servers' questions.
    pub elicitations: Arc<std::sync::atomic::AtomicU32>,
    /// The run's own thinking (`RunOptions::thinking`): its nodes think as it does.
    pub thinking: Option<ThinkingConfig>,
    pub running: Mutex<Vec<Arc<SpawnReservation>>>,
    /// `orchestrator.steer_nodes`: the run's control, whose messages reach its nodes at work.
    pub steer: Option<crate::agent::RunControl>,
    /// The run's tools as the run wrapped them: a node on a subagent worker is that tool's call,
    /// through the run's consent gate and its call budget (`runSubagentNode`).
    pub run_tools: ToolSet,
    /// What a subagent worker's route call is made with: the run's config and planner model.
    pub route: crate::pipeline::agents::RouteParts,
    /// The run the host started and its shared limits: a node's calls are spent for it.
    pub outer: crate::shared_limits::OuterRun,
    /// The run's directory: a node's files go there, where the run finds them.
    pub run_dir: Option<crate::config::RunDir>,
    /// The run's journal: each visit journals its calls under a place of its own in it.
    pub journal: Option<Arc<crate::agent::journal::JournalScope>>,
    /// The journal of the run's task (`RunOptions::undo`): what a node changes is on it too.
    pub undo: Option<crate::undo::TaskUndoJournal>,
}

/// A message of the person, as the graph editor reads it. The editor must know who read it already:
/// the nodes were told to leave new work to it. The names of the tools they called since, never the
/// arguments: a node may have done the work anyway.
fn person_wrote(m: &QueuedMessage) -> String {
    let head = format!("the person wrote: {}", m.text);
    if m.told.is_empty() {
        return head;
    }
    let acted: Vec<String> = m
        .acted
        .iter()
        .map(|(node, tools)| format!("{node}: {}", tools.join(", ")))
        .collect();
    let since = if acted.is_empty() {
        String::new()
    } else {
        format!(
            ". After reading it they called tools that change something - {} - so look at what they did first: work of this message that is done already is not added again",
            acted.join("; ")
        )
    };
    format!(
        "{head}\n  (the nodes at work read this message already: {} - each was told to change only its own task and to start no new work. New work it asks for is yours to add, once{since})",
        m.told.join(", ")
    )
}

/// One visit's answer (`NodeAnswer`).
struct NodeAnswer {
    text: String,
    tool_calls: Vec<ToolCall>,
    route: Option<String>,
    reason: Option<String>,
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

/// Removes a visit's reservation from the run's list when the visit ends, however it ends.
struct Reserved<'a>(&'a NodeRun, Arc<SpawnReservation>);

impl Drop for Reserved<'_> {
    fn drop(&mut self) {
        self.0
            .running
            .lock()
            .unwrap()
            .retain(|r| !Arc::ptr_eq(r, &self.1));
    }
}

fn s<'a>(v: &'a Value, key: &str) -> &'a str {
    v.get(key).and_then(Value::as_str).unwrap_or_default()
}

/// One visit of an agent node: a helper of the run, its events as a helper's (`runAgentNode`).
async fn run_agent_node(
    run: &NodeRun,
    node: &Value,
    request: &str,
    input: &PipelineNodeInput,
    emit: &Arc<dyn Fn(AgentEvent) + Send + Sync>,
    cancel: &CancellationToken,
) -> Result<NodeAnswer> {
    let deps = &run.deps;
    let node_id = s(node, "id").to_string();
    // Its tools: a subset of what this agent has.
    let parent: Vec<(String, bool)> = deps
        .tools
        .iter()
        .map(|(n, t)| (n.clone(), t.read_only))
        .collect();
    let mut implicit = vec![SPAWN_SUBAGENT_TOOL.to_string()];
    implicit.extend(deps.implicit.iter().cloned());
    let names = narrow_subagent_tools(
        &parent,
        node_tool_names(node, &run.resources).as_deref(),
        match run.settings.default_tools {
            OrchestratorDefaultTools::ReadOnly => SubagentDefaultTools::ReadOnly,
            OrchestratorDefaultTools::All => SubagentDefaultTools::All,
        },
        &implicit,
    )?;
    let tools: ToolSet = names
        .iter()
        .filter_map(|n| deps.tools.get(n).map(|t| (n.clone(), t.clone())))
        .collect();
    // Its budgets: a share of what is left of the run's.
    let budget = share_subagent_budget(
        &SpawnParentBudget {
            limits: deps.limits,
            usage: (run.usage)(),
            max_tool_calls: deps.max_tool_calls,
            tool_calls: run.counter.calls(),
            max_iterations: deps.max_iterations,
        },
        &run.running.lock().unwrap().clone(),
        run.settings.node_budget_share,
        1,
    )?;
    let mut reservation = SpawnReservation::new(budget.limits, budget.max_tool_calls);
    // A node's calls are counted here, and in the run.
    reservation.calls = Arc::new(CallCounter::new(0, Some(run.counter.clone())));
    let reservation = Arc::new(reservation);
    let id = random_uuid();
    let mut config = deps.config.clone();
    config.model = ModelRef::Model(deps.executor.clone());
    config.planner = Some(StageModel::Full(ModelRef::Model(deps.planner.clone())));
    config.synthesizer = Some(StageModel::Full(ModelRef::Model(deps.synthesizer.clone())));
    config.tools = tools;
    config.available_tools = None;
    config.max_iterations = Some(budget.max_iterations);
    config.limits = Some(merge_limits(deps.config.limits, budget.limits));
    config.max_tool_calls = Some(budget.max_tool_calls.unwrap_or(0));
    config.planning = match run.settings.node_planning {
        NodePlanning::Off => Planning::Off,
        NodePlanning::On => Planning::On,
        NodePlanning::Auto => Planning::Auto,
    };
    config.synthesize = Synthesize::Auto;
    if let Some(thinking) = &run.thinking {
        config.thinking = Some(thinking.clone());
    }
    config.memory = None;
    config.session_id = None;
    config.ask_user = None;
    config.subagents = None;
    config.mode = AgentMode::Plan;
    config.orchestrator = None;
    // The notebook is the run's: a node does not write lessons of its own.
    config.learning = None;
    // A node reaches the network only through the run's tools it was given: no web_fetch of
    // its own.
    config.egress = None;
    config.search = None;
    // Nor a sandbox of its own: it runs code only through the caller's run_js.
    #[cfg(feature = "sandbox")]
    {
        config.sandbox = None;
    }
    // A node writes no checkpoint of its own.
    config.persistence = None;
    // A node runs under its run's lease, and is spent for it.
    config.run_lease = None;
    // Its calls go into the run's journal under the visit's own place: a resume replays an
    // interrupted visit from them.
    config.outer_run = Some(crate::shared_limits::OuterRun {
        journal: run
            .journal
            .as_ref()
            .map(|j| j.visit_call(&node_id, input.visit))
            .or_else(|| run.outer.journal.clone()),
        ..run.outer.clone()
    });
    // A tier the graph named, else the run's models (its tiers included).
    let tier = crate::tiers::ModelTier::parse(s(node, "model"));
    match (tier, deps.tiers.as_deref()) {
        (Some(tier), Some(tiers)) => {
            if let Some(m) = tiers.by_tier.get(&tier) {
                config.model = ModelRef::Model(m.model.clone());
            }
            config.executor_tiers = None;
            config.escalation = None;
        }
        (_, tiers) => config.executor_tiers = tiers.map(|t| t.as_config()),
    }
    config.run_dir = run.run_dir.clone();
    let steer = run
        .steer
        .as_ref()
        .map(|control| Arc::new(NodeSteer::new(control.clone(), &node_id)));
    config.seed = Some(SpawnSeed {
        approval: deps.approval.clone(),
        subagent: SubagentRef {
            id: id.clone(),
            depth: 1,
        },
        root: run.root.clone(),
        count_parent: reservation.calls.clone(),
        may_spawn: false,
        ask_user: run.ask_user.clone(),
        clock: run.clock.clone(),
        mcp_skills: run.mcp_skills.clone(),
        elicitations: run.elicitations.clone(),
        control: None,
        undo: run.undo.clone(),
        steer: steer.clone(),
        // The run's skills, read now (the lessons and the MCP servers' ones among them), in place
        // of the config's: what the node's brief names is there to load.
        skills: deps.book.clone(),
    });
    run.running.lock().unwrap().push(reservation.clone());
    let _reserved = Reserved(run, reservation.clone());
    let role = Some(s(node, "name"))
        .filter(|n| !n.is_empty())
        .unwrap_or(&node_id)
        .to_string();
    emit(AgentEvent::SubagentStart {
        id: id.clone(),
        name: node_id.clone(),
        task: clip(request, 2000),
        profile: None,
        parent_id: Some(run.run_id.clone()),
        depth: Some(1),
        dynamic: true,
        role: Some(role),
        tools: Some(names),
    });
    let spent = || *reservation.spent.lock().unwrap();
    let work = async {
        let agent = crate::agent::create_agent(config).await?;
        let run_error: Arc<Mutex<Option<String>>> = Arc::default();
        let on_event = {
            let (err, res, add, emit, sub_id, name) = (
                run_error.clone(),
                reservation.clone(),
                run.add_usage.clone(),
                emit.clone(),
                id.clone(),
                node_id.clone(),
            );
            let (steer, tools) = (steer, deps.tools.clone());
            // The inputs of the calls in flight: whether one only reads may depend on them.
            let inputs: Mutex<HashMap<String, Value>> = Mutex::default();
            Arc::new(move |e: &EventEnvelope| {
                if let AgentEvent::Error { phase, error, .. } = &e.event
                    && phase == "run"
                {
                    *err.lock().unwrap() = Some(error.clone());
                }
                if let AgentEvent::Usage { usage, .. } = &e.event {
                    // Charged to the run as it happens: its limits see a long-running node.
                    res.spent.lock().unwrap().add(usage);
                    add(usage, "subagent");
                }
                if let Some(steer) = &steer {
                    // Its own call, or one of a helper it started.
                    let mut inner = &e.event;
                    while let AgentEvent::SubagentEvent { event, .. } = inner {
                        inner = &event.event;
                    }
                    if let AgentEvent::StepToolCall {
                        name,
                        input,
                        call_id,
                        ..
                    } = inner
                    {
                        let key = call_id.as_ref().unwrap_or(name).clone();
                        inputs.lock().unwrap().insert(key, input.clone());
                    }
                    if let AgentEvent::StepToolResult {
                        name,
                        ok: true,
                        call_id,
                        ..
                    } = inner
                        && name != SPAWN_SUBAGENT_TOOL
                    {
                        let inputs = inputs.lock().unwrap();
                        let input = inputs.get(call_id.as_ref().unwrap_or(name));
                        let input = input.unwrap_or(&Value::Null);
                        if tools.get(name).is_some_and(|t| !t.reads_only(input)) {
                            steer.acted(name);
                        }
                    }
                }
                emit(AgentEvent::SubagentEvent {
                    id: sub_id.clone(),
                    name: name.clone(),
                    event: Box::new(EventEnvelope {
                        event: adopt_subagent_event(e.event.clone(), &sub_id),
                        ..e.clone()
                    }),
                });
            })
        };
        let goal = format!("{}\n\n---\n\n{request}", render_node_role(node));
        let options = crate::agent::RunOptions {
            on_event: Some(on_event),
            cancel: Some(cancel.clone()),
            ..Default::default()
        };
        let result = agent.run(&goal, options).await;
        let result = result?;
        if result.stopped {
            return Err(Error::Aborted("The node was aborted".into()));
        }
        if let Some(why) = run_error.lock().unwrap().take() {
            return Err(Error::msg(why));
        }
        // A node whose last step said it could not be done - and wrote nothing of substance -
        // failed; one that was cut off hands its answer on with a note (`judge_node_visit`).
        let last = result.trace.last().map(|l| (l.blocked, l.summary.as_str()));
        let text = match judge_node_visit(last, &result.final_text) {
            NodeVisitJudgement::Error(why) => return Err(Error::msg(why)),
            NodeVisitJudgement::Text { text, .. } => text,
        };
        emit(AgentEvent::SubagentComplete {
            id: id.clone(),
            name: node_id.clone(),
            text: text.clone(),
            usage: spent(),
        });
        let mut answer = NodeAnswer {
            text,
            tool_calls: result
                .trace
                .into_iter()
                .flat_map(|t| t.tool_calls)
                .collect(),
            route: None,
            reason: None,
        };
        if node
            .get("routes")
            .and_then(Value::as_array)
            .is_some_and(|r| !r.is_empty())
        {
            let picked = pick_pipeline_route(
                node,
                &answer.text,
                &agent,
                cancel,
                Some(input),
                Some(&**emit),
            )
            .await?;
            (run.add_usage)(&picked.usage, "replan");
            answer.reason = picked.route.as_ref().and(picked.reason);
            answer.route = picked.route;
        }
        Ok(answer)
    };
    let outcome: Result<NodeAnswer> = work.await;
    if let Err(err) = &outcome {
        emit(AgentEvent::SubagentError {
            id,
            name: node_id,
            error: err.to_string(),
            stopped: None,
            usage: Some(spent()),
        });
    }
    outcome
}

// ── The graph's run ──────────────────────────────────────────────────────────

/// What a graph's run came to: the engine's result, or the error a node failed with (the visits
/// done are in the run's trace all the same).
pub(crate) struct OrchestratedRun {
    pub result: Option<PipelineResult>,
    pub error: Option<PipelineError>,
}

/// A finished visit: its record (`nodeId`, `visit`, `text`, `route`, …) and its step of the trace.
pub(crate) struct GraphVisit {
    pub record: Value,
    pub step: StepResult,
}

/// What a graph's run tells its run while it goes, each awaited before the graph goes on (the
/// Node core's `onVisit` / `onRevision`): the run puts it in its trace and writes a checkpoint.
pub(crate) enum GraphNote {
    /// A visit finished, live (a replayed one is already in the run's record).
    Visit(Box<GraphVisit>),
    /// The editor decided (it is in the graph's state, the boundary passed): the ids of the
    /// messages it weighed.
    Decision(Vec<String>),
}

/// The channel a graph's notes go through, each with the answer the graph waits for.
pub(crate) type GraphNotes =
    tokio::sync::mpsc::UnboundedSender<(GraphNote, tokio::sync::oneshot::Sender<()>)>;

/// Hand the run a note and wait until it has taken it (its checkpoint written).
async fn note(notes: &GraphNotes, n: GraphNote) {
    let (done, taken) = tokio::sync::oneshot::channel();
    if notes.send((n, done)).is_ok() {
        let _ = taken.await;
    }
}

/// The graph's part of a run's snapshot (`IOrchestratorSnapshot`): `graph` (the planner's),
/// `definition`, `visits` (the finished ones, in order), `versions` and `revisions` (the applied
/// edits and what the engine was handed for each), `wave` (the last boundary passed).
pub(crate) type GraphState = Arc<Mutex<Value>>;

/// A visit as a step of the run's trace (`<node>#<visit>`).
fn visit_as_step(node: &Value, record: &Value, tool_calls: Vec<ToolCall>) -> StepResult {
    let node_id = s(record, "nodeId");
    let failed = record.get("failed").and_then(Value::as_str);
    StepResult {
        step: PlanStep {
            id: visit_step_id(node_id, record["visit"].as_u64().unwrap_or(0) as u32),
            description: Some(s(node, "name"))
                .filter(|n| !n.is_empty())
                .unwrap_or(node_id)
                .into(),
            expected_outcome: Some(s(node, "instructions").to_string()),
            ..Default::default()
        },
        summary: match failed {
            Some(why) => format!("[failed] {}", clip_node_output(why)),
            None => clip_node_output(s(record, "text")),
        },
        tool_calls,
        blocked: failed.is_some(),
        tier: None,
        model: None,
        escalations: None,
    }
}

/// Whether a node's worker is the run's own (no worker, or an executor tier): any other runs the
/// node on a subagent the host defined (`isTierWorker`).
fn is_tier_worker(worker: &str) -> bool {
    worker.is_empty() || crate::tiers::ModelTier::parse(worker).is_some()
}

/// A node on a subagent worker (`runSubagentNode`): the run's own tool's call, `{ task, profile }`,
/// so the run's consent gate and its call budget see it; its answer is the node's text.
async fn run_subagent_node(
    run: &NodeRun,
    node: &Value,
    request: &str,
    visit: u32,
    cancel: &CancellationToken,
) -> Result<String> {
    let worker = s(node, "model");
    let (name, profile) = match worker.split_once(':') {
        Some((name, profile)) => (name, Some(profile)),
        None => (worker, None),
    };
    let Some(tool) = run.run_tools.get(name) else {
        return Err(Error::msg(format!(
            "node \"{}\": no worker \"{worker}\"",
            s(node, "id")
        )));
    };
    let mut input = json!({"task": format!("{}\n\n---\n\n{request}", render_node_role(node))});
    if let Some(profile) = profile {
        input["profile"] = json!(profile);
    }
    let tool_call_id = format!("orchestrator-{}-{}", s(node, "id"), random_uuid());
    if let Some(journal) = &run.journal {
        journal.visit_tool_call(&tool_call_id, s(node, "id"), visit);
    }
    let out = (tool.execute)(
        input,
        crate::tools::tool::ToolCallContext {
            tool_call_id,
            cancel: cancel.clone(),
            run: None,
        },
    )
    .await?;
    Ok(match out {
        Value::String(text)
            if text == crate::agent::journal::PENDING_OUTPUT && run.journal.is_some() =>
        {
            return Err(Error::RunParked);
        }
        Value::String(text) => text,
        other => other.to_string(),
    })
}

struct GraphNodes {
    run: Arc<NodeRun>,
    gate: Semaphore,
    outer: CancellationToken,
    /// The visits a resumed run already has, by `<node>#<visit>`: answered from here, not run
    /// again.
    done: Mutex<HashMap<String, Value>>,
    notes: GraphNotes,
    untrusted: HashSet<String>,
    /// The subagent workers that run elsewhere: what they answer is untrusted input too.
    remote: HashSet<String>,
    untrusted_since: Arc<Mutex<Vec<String>>>,
}

impl GraphNodes {
    fn taint(&self, names: &[String]) {
        let mut since = self.untrusted_since.lock().unwrap();
        for name in names {
            if !since.contains(name) {
                since.push(name.clone());
            }
        }
    }
}

#[async_trait]
impl PipelineNodeRunner for GraphNodes {
    async fn run_node(
        &self,
        node: &Value,
        input: PipelineNodeInput,
        ctx: PipelineNodeContext,
    ) -> Result<PipelineNodeOutput> {
        // A visit the resumed run already made is answered from its record: nothing runs.
        let key = visit_step_id(s(node, "id"), input.visit);
        let recorded = self.done.lock().unwrap().remove(&key);
        if let Some(recorded) = recorded {
            let untrusted: Vec<String> = recorded
                .get("untrusted")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(|n| n.as_str().map(str::to_string))
                .collect();
            self.taint(&untrusted);
            let text_of = |k: &str| recorded.get(k).and_then(Value::as_str).map(str::to_string);
            return Ok(PipelineNodeOutput {
                text: text_of("text").unwrap_or_default(),
                route: text_of("route"),
                reason: text_of("reason"),
                failed: text_of("failed"),
                ..Default::default()
            });
        }
        let _permit = tokio::select! {
            biased;
            _ = ctx.cancel.cancelled() => return Err(Error::aborted()),
            p = self.gate.acquire() => p.map_err(|e| Error::msg(e.to_string()))?,
        };
        let request = render_pipeline_node_input(&input);
        let worker = s(node, "model");
        let answer = if is_tier_worker(worker) {
            run_agent_node(&self.run, node, &request, &input, &ctx.emit, &ctx.cancel).await
        } else {
            self.subagent_visit(node, &request, &input, &ctx).await
        };
        let base = json!({"nodeId": node.get("id"), "visit": input.visit});
        match answer {
            Ok(answer) => {
                // A reviewer's last pass takes its way on: a review loop ends in the work it
                // guards.
                let edges: Vec<Value> = ctx
                    .pipeline
                    .get("edges")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                let held = last_pass_route(
                    node,
                    answer.route.as_deref(),
                    input.visit,
                    input.max_visits,
                    input.closed_routes.as_deref(),
                    &edges,
                );
                let (route, reason) = match held {
                    Some(h) => (Some(h.route), Some(h.reason)),
                    None => (answer.route, answer.reason),
                };
                let reason = route.as_ref().and(reason);
                let mut used: Vec<String> = vec![];
                for c in &answer.tool_calls {
                    if self.untrusted.contains(&c.name) && !used.contains(&c.name) {
                        used.push(c.name.clone());
                    }
                }
                if self.remote.contains(worker) && !used.iter().any(|u| u == worker) {
                    used.push(worker.to_string());
                }
                self.taint(&used);
                let mut record = base;
                record["text"] = json!(answer.text);
                if let Some(route) = &route {
                    record["route"] = json!(route);
                }
                if let Some(reason) = &reason {
                    record["reason"] = json!(reason);
                }
                if !used.is_empty() {
                    record["untrusted"] = json!(used);
                }
                let step = visit_as_step(node, &record, answer.tool_calls);
                note(
                    &self.notes,
                    GraphNote::Visit(Box::new(GraphVisit { record, step })),
                )
                .await;
                Ok(PipelineNodeOutput {
                    text: answer.text,
                    route,
                    reason,
                    ..Default::default()
                })
            }
            Err(err) => {
                // A visit that fails says so: the boundary asks the editor what now.
                // One that parks did not end: its answer is still to come, and the resume goes on
                // with it.
                if ctx.cancel.is_cancelled()
                    || self.outer.is_cancelled()
                    || matches!(err, Error::RunParked)
                {
                    return Err(err);
                }
                let mut record = base;
                record["text"] = json!("");
                record["failed"] = json!(err.to_string());
                let step = visit_as_step(node, &record, vec![]);
                note(
                    &self.notes,
                    GraphNote::Visit(Box::new(GraphVisit { record, step })),
                )
                .await;
                Ok(PipelineNodeOutput {
                    failed: Some(err.to_string()),
                    ..Default::default()
                })
            }
        }
    }
}

impl GraphNodes {
    /// A visit of a node on a subagent worker: the tool's call, then its route (the run's
    /// route call, as the Node core makes it with the run's config).
    async fn subagent_visit(
        &self,
        node: &Value,
        request: &str,
        input: &PipelineNodeInput,
        ctx: &PipelineNodeContext,
    ) -> Result<NodeAnswer> {
        let text = run_subagent_node(&self.run, node, request, input.visit, &ctx.cancel).await?;
        let mut answer = NodeAnswer {
            text,
            tool_calls: vec![],
            route: None,
            reason: None,
        };
        if node
            .get("routes")
            .and_then(Value::as_array)
            .is_some_and(|r| !r.is_empty())
        {
            let picked = crate::pipeline::agents::pick_route_on(
                node,
                &answer.text,
                &self.run.route,
                &ctx.cancel,
                Some(input),
                Some(&*ctx.emit),
            )
            .await?;
            (self.run.add_usage)(&picked.usage, "replan");
            answer.reason = picked.route.as_ref().and(picked.reason);
            answer.route = picked.route;
        }
        Ok(answer)
    }
}

/// Run the graph on the pipeline engine (`runOrchestratedGraph`). A stop of the run is an error;
/// a node that fails is not: it is the run's `error`, with the visits done in the run's trace.
/// `done`: the visits a resumed run already has (the graph state's `visits` as it was loaded).
pub(crate) async fn run_orchestrated_graph(
    ctx: &RunCtx,
    input: &str,
    definition: &Value,
    run: Arc<NodeRun>,
    done: &[Value],
    notes: GraphNotes,
    revise: Arc<GraphReviser>,
) -> Result<OrchestratedRun> {
    let plan = prepare_pipeline(definition).map_err(|e| Error::msg(e.to_string()))?;
    let untrusted: HashSet<String> = run
        .resources
        .tools
        .iter()
        .filter(|t| t.untrusted)
        .map(|t| t.name.clone())
        .collect();
    let remote: HashSet<String> = run
        .resources
        .workers
        .iter()
        .filter(|w| w.kind == "remote")
        .map(|w| w.name.clone())
        .collect();
    let done: HashMap<String, Value> = done
        .iter()
        .map(|v| {
            (
                visit_step_id(s(v, "nodeId"), v["visit"].as_u64().unwrap_or(0) as u32),
                v.clone(),
            )
        })
        .collect();
    let nodes = GraphNodes {
        gate: Semaphore::new(run.settings.max_concurrent as usize),
        run,
        outer: ctx.cancel.clone(),
        done: Mutex::new(done),
        notes,
        untrusted,
        remote,
        untrusted_since: revise.untrusted_since.clone(),
    };
    let emit = ctx.emit_tagged.clone();
    let done = run_pipeline_graph(
        Arc::new(plan),
        Arc::new(nodes),
        PipelineRunSettings {
            input: input.to_string(),
            cancel: Some(ctx.cancel.clone()),
            on_event: Some(Arc::new(move |event, tag| emit(event.clone(), tag))),
            revise: Some(revise),
            ..Default::default()
        },
    )
    .await;
    match done {
        Ok(result) => Ok(OrchestratedRun {
            result: Some(result),
            error: None,
        }),
        Err(_) if ctx.aborted() => Err(Error::aborted()),
        Err(error) => Ok(OrchestratedRun {
            result: None,
            error: Some(error),
        }),
    }
}

/// Whether the graph ended on exactly one terminal visit (`synthesize: auto` skips the call).
pub(crate) fn single_terminal(run: &OrchestratedRun, definition: &Value) -> bool {
    let Some(result) = &run.result else {
        return false;
    };
    if result.stopped_by.is_some() || result.text.is_empty() {
        return false;
    }
    let list = |key: &str| {
        definition
            .get(key)
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default()
    };
    let edges = list("edges");
    let terminals: Vec<Value> = list("nodes")
        .into_iter()
        .filter_map(|n| n.get("id").cloned())
        .filter(|id| !edges.iter().any(|e| e.get("from") == Some(id)))
        .collect();
    result
        .trace
        .iter()
        .filter(|t| t["type"] == "node" && t.get("nodeId").is_some_and(|id| terminals.contains(id)))
        .count()
        == 1
}

// ── The graph editor ─────────────────────────────────────────────────────────

struct EditorState {
    current: Value,
    refused: Option<Vec<String>>,
    /// The editor's failures in a row.
    failures: u32,
    /// The run said that no edits are left.
    told_no_edits: bool,
}

/// The reviser the engine asks at every wave's boundary (`createGraphReviser`). Up to the
/// boundary a resumed run had passed it REPLAYS: the recorded revision of that wave, or nothing -
/// the editor is never asked again. Live, it asks the graph editor ("You are the Graph Editor")
/// only on a trigger of `revise_on` and while edits are left; an edit is applied only if
/// `apply_graph_edit` finds no issue, and one that widens what the run does or follows untrusted
/// input passes the run's consent gate first (`orchestrator.edit`).
///
/// Decide, then deliver: a message stays queued, and the boundary not passed, until the editor's
/// decision (keep, edit, finish, a refused edit) is on record. Stopped before that, the message is
/// `undelivered` and a resume asks the editor at this boundary; an editor that fails decided
/// nothing about the message, so the next boundary asks again - until it failed twice in a row:
/// from then on a message alone does not ask it (it goes with a call made for another reason, which
/// may succeed and start the count again).
pub(crate) struct GraphReviser {
    ctx: Arc<RunCtx>,
    request: String,
    resources: OrchestratorResources,
    settings: ResolvedOrchestrator,
    system: String,
    state: Mutex<EditorState>,
    /// The run's graph state: its `versions`, `revisions` and `wave` are kept there.
    snap: GraphState,
    /// The last boundary the resumed run had passed (-1: none): up to it, the reviser replays.
    replay_until: i64,
    notes: Option<GraphNotes>,
    pub untrusted_since: Arc<Mutex<Vec<String>>>,
    /// The messages the host sent the run (`RunControl::send`) and nobody decided about yet.
    pub messages: GraphMessages,
}

/// Where the person's messages come from at a boundary.
#[derive(Clone)]
pub(crate) enum GraphMessages {
    /// The run has no control.
    None,
    /// Looked at, and left in the queue: they leave it with the editor's decision.
    Waiting(crate::agent::RunControl),
    /// `steer_nodes`: the nodes at work read them already, so they are taken (delivered, recorded)
    /// as the boundary comes, before the editor is asked.
    Taken(Arc<dyn Fn() -> Vec<QueuedMessage> + Send + Sync>),
}

/// After this many failed calls of the editor in a row a message alone does not ask it any more.
const MAX_EDITOR_FAILURES: u32 = 2;

impl GraphReviser {
    pub fn new(
        ctx: Arc<RunCtx>,
        snap: GraphState,
        request: &str,
        resources: OrchestratorResources,
        settings: ResolvedOrchestrator,
        notes: Option<GraphNotes>,
    ) -> Self {
        let (current, replay_until) = {
            let mut g = snap.lock().unwrap();
            for key in ["versions", "revisions"] {
                if !g.get(key).is_some_and(Value::is_array) {
                    g[key] = json!([]);
                }
            }
            (g["graph"].clone(), g["wave"].as_i64().unwrap_or(-1))
        };
        GraphReviser {
            system: graph_editor_system_prompt(
                &render_orchestrator_catalog(&resources, OrchestratorTextLimits::CATALOG),
                settings.max_total_nodes,
                settings.max_node_visits,
            ),
            ctx,
            request: request.to_string(),
            resources,
            settings,
            state: Mutex::new(EditorState {
                current,
                refused: None,
                failures: 0,
                told_no_edits: false,
            }),
            snap,
            replay_until,
            notes,
            untrusted_since: Arc::default(),
            messages: GraphMessages::None,
        }
    }

    fn version_now(&self) -> u32 {
        let snap = self.snap.lock().unwrap();
        snap["versions"]
            .as_array()
            .and_then(|v| v.last())
            .and_then(|v| v["version"].as_u64())
            .unwrap_or(1) as u32
    }

    fn edits(&self) -> usize {
        self.snap.lock().unwrap()["versions"]
            .as_array()
            .map_or(0, Vec::len)
    }

    fn passed(&self, wave: u32) {
        self.snap.lock().unwrap()["wave"] = json!(wave);
    }

    /// The decision is in the graph's state: the boundary is passed, what the editor weighed
    /// leaves the queue, the checkpoint is written, then the messages are said to be delivered.
    async fn decided(&self, wave: u32, revision: bool, weighed: &[String]) {
        self.passed(wave);
        if let Some(notes) = self
            .notes
            .as_ref()
            .filter(|_| revision || !weighed.is_empty())
        {
            note(notes, GraphNote::Decision(weighed.to_vec())).await;
        }
    }

    /// A boundary the resumed run had passed: what was handed to the engine there, again; the
    /// editor is not asked.
    fn replay(&self, wave: u32) -> Option<PipelineRevision> {
        let (rec, version) = {
            let snap = self.snap.lock().unwrap();
            let rec = snap["revisions"]
                .as_array()
                .into_iter()
                .flatten()
                .find(|r| r["atWave"].as_i64() == Some(i64::from(wave)))
                .cloned()?;
            let version = snap["versions"]
                .as_array()
                .into_iter()
                .flatten()
                .find(|v| v["version"] == rec["version"])
                .cloned();
            (rec, version)
        };
        let finish = rec["finish"] == json!(true);
        let definition = rec.get("definition").filter(|d| d.is_object()).cloned();
        if let Some(version) = version {
            self.state.lock().unwrap().current = version["graph"].clone();
            self.untrusted_since.lock().unwrap().clear();
            self.ctx.emit(AgentEvent::OrchestratorEdit {
                version: self.version_now(),
                mode: if finish { "finish" } else { "edit" }.into(),
                ops: version["ops"].as_array().cloned().unwrap_or_default(),
                reason: s(&version, "reason").to_string(),
                trigger: Some(s(&version, "trigger"))
                    .filter(|t| !t.is_empty())
                    .unwrap_or("failure")
                    .into(),
                status: "applied".into(),
                graph: Some(version["graph"].clone()),
                definition: definition.clone(),
                diff: None,
                issues: None,
                widens: None,
                tainted: None,
            });
        }
        Some(PipelineRevision {
            definition,
            enqueue: rec
                .get("enqueue")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(|e| {
                    Some(crate::pipeline::PendingNode {
                        node_id: e.get("nodeId")?.as_str()?.to_string(),
                        from: e
                            .get("from")?
                            .as_array()?
                            .iter()
                            .filter_map(|f| f.as_str().map(str::to_string))
                            .collect(),
                    })
                })
                .collect(),
            finish,
            reason: rec
                .get("reason")
                .and_then(Value::as_str)
                .map(str::to_string),
        })
    }

    fn add_usage(&self, usage: &Usage) {
        (self.ctx.shared.add_usage)(usage, "replan")
    }

    async fn approve(&self, input: Value) -> Result<()> {
        let ctx = &self.ctx;
        let (emit, emit2) = (ctx.emit.clone(), ctx.emit.clone());
        let _pause = ctx.shared.clock.pause();
        gate_tool_call(
            &ctx.shared.approval,
            GatedCall {
                tool_name: "orchestrator.edit",
                input: &input,
                read_only: false,
                step: None,
                run_id: Some(ctx.shared.run_id.clone()),
                subagent: None,
                tool_call_id: None,
                code_execution: false,
                mcp_skills: vec![],
            },
            ApprovalEvents {
                requested: &move |req| emit(crate::tools::approval::requested_event(req)),
                resolved: &move |id, name, approved, reason, automatic| {
                    emit2(AgentEvent::ToolApprovalResolved {
                        id: id.to_string(),
                        name: name.to_string(),
                        approved,
                        reason: reason.map(str::to_string),
                        automatic,
                        parked: false,
                    })
                },
            },
            &ctx.cancel,
        )
        .await
    }
}

/// The parts of an `orchestrator.edit` event that are not always there.
#[derive(Default)]
struct Announced {
    graph: Option<Value>,
    definition: Option<Value>,
    diff: Option<Vec<String>>,
    issues: Option<Vec<String>>,
    widens: Option<Vec<String>>,
    tainted: Option<bool>,
}

#[async_trait]
impl PipelineReviser for GraphReviser {
    async fn revise(&self, view: PipelineRevisionView) -> Result<Option<PipelineRevision>> {
        if i64::from(view.wave) <= self.replay_until {
            return Ok(self.replay(view.wave));
        }
        let ctx = &*self.ctx;
        // A node of the wave waits for an answer from outside: the run parks here, before anyone
        // is asked about a wave that is not over. The nodes at work read the messages
        // (`steer_nodes`): they are on the parked run's record.
        if let Some(journal) = &ctx.shared.journal
            && journal.round_pending()
        {
            if let GraphMessages::Taken(take) = &self.messages {
                take();
            }
            journal.round_end()?;
        }
        let settings = &self.settings;
        let on = &settings.revise_on;
        let mut events: Vec<String> = vec![];
        let mut trigger: Option<GraphEditTrigger> = None;
        // Nobody to ask about them (`message` not in `revise_on`, no edits left): they stay queued,
        // for the answer.
        let (wrote, waiting) = match &self.messages {
            GraphMessages::None => (vec![], false),
            GraphMessages::Waiting(control) => (control.peek(), true),
            GraphMessages::Taken(take) => {
                self.passed(view.wave);
                (take(), false)
            }
        };
        if on.contains(&GraphEditTrigger::Failure) && !view.failed.is_empty() {
            trigger = Some(GraphEditTrigger::Failure);
            for f in &view.failed {
                events.push(format!(
                    "node \"{}\" (visit {}) failed: {}",
                    f.node_id, f.visit, f.error
                ));
            }
        }
        let empty = json!({});
        let nodes = view.definition.get("nodes").and_then(Value::as_array);
        let node_of = |id: &Value| {
            nodes
                .into_iter()
                .flatten()
                .find(|n| n.get("id") == Some(id))
                .unwrap_or(&empty)
        };
        let reviewed: Vec<&Value> = view
            .trace
            .iter()
            .filter(|t| {
                t["type"] == "node"
                    && t["wave"].as_i64() == Some(i64::from(view.wave) - 1)
                    && t["route"] == "revise"
                    && pipeline_node_kind(node_of(&t["nodeId"])) == "review"
            })
            .collect();
        if on.contains(&GraphEditTrigger::Review) && !reviewed.is_empty() {
            trigger.get_or_insert(GraphEditTrigger::Review);
            for t in &reviewed {
                let reason = s(t, "reason");
                events.push(format!(
                    "review node \"{}\" sent the work back{}",
                    s(t, "nodeId"),
                    if reason.is_empty() {
                        String::new()
                    } else {
                        format!(": {reason}")
                    }
                ));
            }
        }
        let said = on.contains(&GraphEditTrigger::Message) && !wrote.is_empty();
        if said && (!waiting || self.state.lock().unwrap().failures < MAX_EDITOR_FAILURES) {
            trigger.get_or_insert(GraphEditTrigger::Message);
        }
        if trigger.is_none() && on.contains(&GraphEditTrigger::Wave) {
            trigger = Some(GraphEditTrigger::Wave);
            events.push(format!("wave {} finished", i64::from(view.wave) - 1));
        }
        // The ones that leave the queue with the editor's decision; one sent while it thinks does
        // not.
        let mut weighed: Vec<String> = vec![];
        if said && trigger.is_some() {
            events.extend(wrote.iter().map(person_wrote));
            if waiting {
                weighed = wrote.iter().map(|m| m.id.clone()).collect();
            }
        }
        let Some(trigger) = trigger else {
            self.passed(view.wave);
            return Ok(None);
        };
        let (current, refused) = {
            let state = self.state.lock().unwrap();
            (state.current.clone(), state.refused.clone())
        };
        let edits = self.edits();
        if edits >= settings.max_edits as usize {
            if !std::mem::replace(&mut self.state.lock().unwrap().told_no_edits, true) {
                ctx.warn_event(&format!(
                    "[orchestrator] no edits left (orchestrator.maxEdits = {}): the graph goes on as it is",
                    settings.max_edits
                ));
            }
            self.passed(view.wave);
            return Ok(None);
        }
        let mut answers: Vec<(String, String)> = vec![];
        for t in view.trace.iter().filter(|t| t["type"] == "node") {
            let text = match t.get("failed").and_then(Value::as_str) {
                Some(why) => format!("[failed] {why}"),
                None => s(t, "text").to_string(),
            };
            let id = s(t, "nodeId").to_string();
            match answers.iter_mut().find(|(n, _)| *n == id) {
                Some(entry) => entry.1 = text,
                None => answers.push((id, text)),
            }
        }
        let prompt = render_graph_edit_prompt(
            &self.request,
            &current,
            &view.visits,
            trigger,
            &events,
            &answers,
            refused.as_deref(),
        );
        let options = stage_call(ctx, Stage::Replanner, &self.system).generate(ctx, prompt);
        let schema = graph_edit_schema();
        let mut wasted = Usage::default();
        let got = with_reasoning_room(
            ctx,
            Stage::Replanner,
            "replan",
            || generate_structured_seen(&*ctx.replanner_model, &options, &schema, "graph_edit"),
            |r| (finish(r.finish_reason), r.usage),
            &mut wasted,
        )
        .await;
        if wasted.total_tokens > 0 {
            self.add_usage(&wasted);
        }
        let edit = match got {
            Ok(r) => {
                self.add_usage(&r.usage);
                r.object
            }
            Err(err) => {
                if ctx.aborted() {
                    return Err(err);
                }
                self.add_usage(&usage_of_error(&err));
                // An editor that fails is "keep": the run goes on, and says so. It weighed no
                // message: they stay queued for the next boundary, or for the answer.
                self.passed(view.wave);
                self.state.lock().unwrap().failures += 1;
                let message = err.to_string();
                ctx.warn(&format!(
                    "[orchestrator] the graph editor failed, the graph goes on as it is: {message}"
                ));
                ctx.emit(AgentEvent::Error {
                    phase: "replan".into(),
                    error: message,
                    code: None,
                });
                return Ok(None);
            }
        };
        // The run ended as the answer came: nothing is decided.
        if ctx.aborted() {
            return Err(Error::aborted());
        }
        self.state.lock().unwrap().failures = 0;
        let mode = s(&edit, "mode");
        let reason = s(&edit, "reason").to_string();
        let ops: Vec<Value> = edit
            .get("ops")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let announce = |mode: &str, ops: &[Value], status: &str, more: Announced| {
            ctx.emit(AgentEvent::OrchestratorEdit {
                version: self.version_now(),
                mode: if mode == "finish" { "finish" } else { "edit" }.into(),
                ops: ops.to_vec(),
                reason: reason.clone(),
                trigger: trigger.as_str().into(),
                status: status.into(),
                graph: more.graph,
                definition: more.definition,
                diff: more.diff,
                issues: more.issues,
                widens: more.widens,
                tainted: more.tainted,
            })
        };
        if mode == "keep" {
            self.decided(view.wave, false, &weighed).await;
            return Ok(None);
        }
        if mode == "finish" {
            let version = self.version_now();
            push(
                &self.snap,
                "revisions",
                json!({"atWave": view.wave, "version": version, "finish": true, "reason": reason}),
            );
            announce("finish", &[], "applied", Announced::default());
            self.decided(view.wave, true, &weighed).await;
            return Ok(Some(PipelineRevision {
                finish: true,
                reason: Some(reason),
                ..Default::default()
            }));
        }
        let applied = apply_graph_edit(
            &current,
            &ops,
            &view.visits,
            &self.resources,
            settings.max_total_nodes,
            settings.max_node_visits,
        );
        for message in &applied.warnings {
            ctx.warn_event(&format!("[orchestrator] {message}"));
        }
        let mut issues = messages(&applied.issues);
        if graph_secret_kind(&reason).is_some() {
            issues.push("the reason of the edit looks like it holds a secret".into());
        }
        if ops.is_empty() {
            issues.push("an edit with no operations".into());
        }
        if !issues.is_empty() {
            self.state.lock().unwrap().refused = Some(issues.clone());
            announce(
                "edit",
                &ops,
                "refused",
                Announced {
                    issues: Some(issues),
                    ..Default::default()
                },
            );
            self.decided(view.wave, false, &weighed).await;
            return Ok(None);
        }
        let widens = graph_edit_widens(
            &current,
            &applied.graph,
            &applied.enqueue,
            &self.resources,
            settings.max_node_visits,
            settings.default_tools,
        );
        let since = self.untrusted_since.lock().unwrap().clone();
        let tainted = !since.is_empty();
        let diff = render_graph_diff(&graph_diff(&current, &applied.graph));
        if !widens.is_empty() || tainted {
            announce(
                "edit",
                &ops,
                "pending-approval",
                Announced {
                    diff: Some(diff.clone()),
                    widens: Some(widens.clone()).filter(|w| !w.is_empty()),
                    tainted: tainted.then_some(true),
                    ..Default::default()
                },
            );
            let mut input = json!({"reason": reason, "diff": diff});
            if !widens.is_empty() {
                input["widens"] = json!(widens);
            }
            if tainted {
                input["tainted"] = json!(true);
                input["after"] = json!(since);
            }
            if let Err(err) = self.approve(input).await {
                if ctx.aborted() {
                    return Err(err);
                }
                let refused = vec![format!("the edit was not allowed: {err}")];
                self.state.lock().unwrap().refused = Some(refused.clone());
                announce(
                    "edit",
                    &ops,
                    "refused",
                    Announced {
                        issues: Some(refused),
                        diff: Some(diff),
                        ..Default::default()
                    },
                );
                self.decided(view.wave, false, &weighed).await;
                return Ok(None);
            }
            if ctx.aborted() {
                return Err(Error::aborted());
            }
        }
        let definition =
            graph_to_pipeline(&applied.graph, settings.max_node_visits, settings.max_runs);
        let version = self.version_now() + 1;
        push(
            &self.snap,
            "versions",
            json!({
                "version": version,
                "graph": applied.graph,
                "ops": ops,
                "reason": reason,
                "trigger": trigger.as_str(),
                "atWave": view.wave,
                "by": "editor",
            }),
        );
        let mut revision = json!({
            "atWave": view.wave,
            "version": version,
            "definition": definition,
            "reason": reason,
        });
        if !applied.enqueue.is_empty() {
            revision["enqueue"] = applied
                .enqueue
                .iter()
                .map(|e| json!({"nodeId": e.node_id, "from": e.from}))
                .collect();
        }
        push(&self.snap, "revisions", revision);
        {
            let mut state = self.state.lock().unwrap();
            state.current = applied.graph.clone();
            state.refused = None;
        }
        self.untrusted_since.lock().unwrap().clear();
        announce(
            "edit",
            &ops,
            "applied",
            Announced {
                graph: Some(applied.graph),
                definition: Some(definition.clone()),
                diff: Some(diff),
                ..Default::default()
            },
        );
        self.decided(view.wave, true, &weighed).await;
        Ok(Some(PipelineRevision {
            definition: Some(definition),
            enqueue: applied.enqueue,
            finish: false,
            reason: Some(reason),
        }))
    }
}

/// Append to one of the graph state's lists.
fn push(snap: &GraphState, key: &str, entry: Value) {
    let mut g = snap.lock().unwrap();
    match g.get_mut(key).and_then(Value::as_array_mut) {
        Some(list) => list.push(entry),
        None => g[key] = json!([entry]),
    }
}

/// The visits a graph made, by node, in the order they finished.
pub(crate) fn visited_nodes(visits: &[Value]) -> Vec<String> {
    visits.iter().map(|v| s(v, "nodeId").to_string()).collect()
}

/// A node's visits so far, for the failure note.
pub(crate) fn failure_parts(error: &PipelineError) -> (Option<&str>, Option<u32>, Option<&str>) {
    match error {
        PipelineError::Node {
            node_id,
            visit,
            message,
        } => (Some(node_id), Some(*visit), Some(message)),
        _ => (None, None, None),
    }
}
