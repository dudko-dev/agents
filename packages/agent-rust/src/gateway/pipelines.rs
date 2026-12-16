//! Pipelines as children of a session (the swarm's `PIPELINES`, examples/swarm's
//! `pipelines.ts`): each one a tool of the session's agent whose call parks the turn, and a graph
//! of agents (the core's pipeline definition) the session runs as a child - the core's graph
//! engine the scheduler, every node visit an agent run on a stream of its own.
//!
//! A node resolves against the gateway's agent (the worker), as in the swarm: `model` is a model
//! id on the worker's provider, `instructions` go under the worker's system prompt, `tools` are
//! tools the worker has (a native tool, or `<server>__<tool>` of its MCP servers) and
//! `mcpServers` names worker MCP servers whose tools the node gets, all of them. Anything else a
//! node names is refused when the gateway is built (skills, settings, a tool or a server the
//! worker does not have). A node asks nobody: its approval handler and `ask_user` are taken out.

use crate::config::AgentConfig;
use crate::error::{Error, Result};
use crate::pipeline::{PipelineError, PipelineIssue, PipelinePlan, prepare_pipeline};
use crate::providers::registry::ModelRef;
use serde_json::Value;

/// A pipeline of the gateway: a tool of the session's agent whose call runs `definition` as a
/// child of the session, on a stream of its own (`GET /sessions/:id/pipelines/:itemId/events`;
/// a node visit's: `.../nodes/:nodeId/:visit/events`). Its answer is the call's result.
#[derive(Clone)]
pub struct GatewayPipeline {
    /// The tool's name: `[a-z][a-z0-9_-]{0,47}`, no `__`, not a subagent or a tool of the agent's.
    pub name: String,
    /// When the parent model should call it.
    pub description: String,
    /// The graph: the core's pipeline definition (plain JSON), checked when the gateway is built.
    pub definition: Value,
    /// Mark the tool read-only for the parent's approval gate.
    pub read_only: bool,
}

impl GatewayPipeline {
    pub fn new(name: impl Into<String>, description: impl Into<String>, definition: Value) -> Self {
        GatewayPipeline {
            name: name.into(),
            description: description.into(),
            definition,
            read_only: false,
        }
    }
}

/// The note a pipeline call's parked item carries (swarm's `pipelineNote`).
pub(crate) fn pipeline_note(name: &str) -> String {
    format!("pipeline \"{name}\" runs as a child workflow; its answer will be this call's result")
}

/// A node's id names its visits' streams and routes: `[A-Za-z0-9_-]{1,64}` (swarm's `NODE_ID`).
pub(crate) fn node_id_ok(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn server_of(tool: &str) -> Option<&str> {
    tool.find("__").filter(|at| *at > 0).map(|at| &tool[..at])
}

fn issue_text(i: &PipelineIssue) -> String {
    [
        i.node_id
            .as_ref()
            .map(|n| format!("node \"{n}\""))
            .unwrap_or_default(),
        i.edge_id
            .as_ref()
            .map(|e| format!("edge \"{e}\""))
            .unwrap_or_default(),
        i.message.clone(),
    ]
    .into_iter()
    .filter(|s| !s.is_empty())
    .collect::<Vec<_>>()
    .join(": ")
}

fn strings(node: &Value, key: &str) -> Vec<Value> {
    node.get(key)
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
}

/// The pipeline's graph, checked against the worker (swarm's `checkPipelines`): the definition
/// is valid, and every node names only what the worker has.
pub(crate) fn check_pipeline(p: &GatewayPipeline, base: &AgentConfig) -> Result<PipelinePlan> {
    let name = &p.name;
    let plan = prepare_pipeline(&p.definition).map_err(|e| match e {
        PipelineError::Validation(issues) => Error::Config(format!(
            "pipeline \"{name}\": the definition is not a valid pipeline: {}",
            issues.iter().map(issue_text).collect::<Vec<_>>().join("; ")
        )),
        other => Error::Config(format!(
            "pipeline \"{name}\": the definition is not a valid pipeline: {other}"
        )),
    })?;
    for node in plan.definition["nodes"].as_array().into_iter().flatten() {
        let id = node["id"].as_str().unwrap_or_default();
        let at = format!("pipeline \"{name}\": node \"{id}\"");
        if !node_id_ok(id) {
            return Err(Error::Config(format!(
                "{at}: its id must match [A-Za-z0-9_-]{{1,64}} (it names the node's streams and routes)"
            )));
        }
        if !strings(node, "skills").is_empty() {
            return Err(Error::Config(format!(
                "{at}: \"skills\" are not supported here - the gateway has no skills to resolve them against"
            )));
        }
        if node
            .get("settings")
            .and_then(Value::as_object)
            .is_some_and(|s| !s.is_empty())
        {
            return Err(Error::Config(format!(
                "{at}: \"settings\" are not supported here - the gateway has no resolver that would read them"
            )));
        }
        if let Some(model) = node.get("model") {
            let ok = model.as_str().is_some_and(|m| !m.trim().is_empty());
            if !ok || !matches!(base.model, ModelRef::Spec(_)) {
                return Err(Error::Config(format!(
                    "{at}: \"model\" must be a model id of the worker's provider"
                )));
            }
        }
        for t in strings(node, "tools") {
            let tool = t.as_str().unwrap_or_default();
            let native = base.tools.contains_key(tool);
            let mcp = server_of(tool).is_some_and(|s| base.mcp_servers.contains_key(s));
            if !native && !mcp {
                return Err(Error::Config(format!(
                    "{at}: tool \"{tool}\" is not a tool of this worker (a native tool, or <server>__<tool> of its MCP servers)"
                )));
            }
        }
        let whole = strings(node, "mcpServers");
        for s in &whole {
            let server = s.as_str().unwrap_or_default();
            if !base.mcp_servers.contains_key(server) {
                return Err(Error::Config(format!(
                    "{at}: MCP server \"{server}\" is not one of this worker's"
                )));
            }
        }
        let partial = strings(node, "tools").iter().any(|t| {
            server_of(t.as_str().unwrap_or_default())
                .is_some_and(|s| !whole.iter().any(|w| w.as_str() == Some(s)))
        });
        if partial && !whole.is_empty() {
            return Err(Error::Config(format!(
                "{at}: one tool of an MCP server next to whole servers (\"mcpServers\") is not supported here - name the tools, or the servers"
            )));
        }
    }
    Ok(plan)
}

/// A node's agent config (swarm's `pipelineNodeConfig`): the worker's, with the node over it
/// and only what it names.
///
/// - `model`: the node's, on the worker's provider; the worker's per-stage overrides and
///   executor tiers were written for the worker's model and are dropped with it
/// - `instructions`: under the worker's system prompt
/// - `tools`: those tools (MCP or native); `mcpServers`: every tool of those servers; nothing
///   named: no tool at all (a node that only reasons), never "every tool"
/// - no subagents, no conversation of its own, no persistence (the gateway gives it its runs, so a
///   visit a restart cut short resumes from its journal); it asks nobody
pub(crate) fn pipeline_node_config(base: &AgentConfig, node: &Value) -> AgentConfig {
    let mut config = base.clone();
    let names: Vec<String> = strings(node, "tools")
        .iter()
        .filter_map(|t| t.as_str().map(str::to_string))
        .collect();
    let whole: Vec<String> = strings(node, "mcpServers")
        .iter()
        .filter_map(|t| t.as_str().map(str::to_string))
        .collect();
    let mounted: Vec<String> = whole
        .iter()
        .cloned()
        .chain(
            names
                .iter()
                .filter_map(|t| server_of(t).map(str::to_string)),
        )
        .collect();
    if let Some(model) = node.get("model").and_then(Value::as_str)
        && let ModelRef::Spec(spec) = &base.model
    {
        let mut spec = spec.clone();
        spec.model = model.to_string();
        config.model = ModelRef::Spec(spec);
        config.planner = None;
        config.synthesizer = None;
        config.executor_tiers = None;
    }
    let prompt: Vec<&str> = [
        base.system_prompt.as_deref(),
        node.get("instructions").and_then(Value::as_str),
    ]
    .into_iter()
    .flatten()
    .filter(|s| !s.is_empty())
    .collect();
    config.system_prompt = (!prompt.is_empty()).then(|| prompt.join("\n\n"));
    config.tools.retain(|name, _| names.contains(name));
    config
        .mcp_servers
        .retain(|server, _| mounted.contains(server));
    // One tool of a server that is not mounted whole: an allowlist says "this one there".
    let partial = names
        .iter()
        .any(|t| server_of(t).is_some_and(|s| !whole.iter().any(|w| w == s)));
    // (`check_pipeline` refuses one that also names whole servers: the gateway has no catalog of
    // their tools before they connect.)
    if partial {
        config.available_tools = Some(
            names
                .iter()
                .filter(|n| base.available_tools.as_ref().is_none_or(|a| a.contains(n)))
                .cloned()
                .collect(),
        );
    }
    config.subagents = None;
    config.memory = None;
    config.session_id = None;
    config.persistence = None;
    if let Some(approval) = config.tool_approval.as_mut() {
        approval.on_request = None;
    }
    config.ask_user = None;
    config
}
