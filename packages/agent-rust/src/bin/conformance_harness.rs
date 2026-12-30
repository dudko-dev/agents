//! agent-protocol's core-conformance harness for the Rust core.
//!
//! The scenario (JSON) arrives on stdin; the scripted model's address in
//! `AGENT_CONFORMANCE_MODEL_URL`. Stdout carries one JSON object a line: the harness line, every
//! event of the run, then the result (or an error). Nothing here knows a scenario by name: the
//! file only maps the scenario's fields onto the agent's config.

use dudko_agent::mcp::{
    ConnectMcpOptions, ConnectedMcp, EnterpriseClientCredential, EnterpriseIdTokenSource,
    EnterpriseIdpOptions, McpAuth, McpEnterpriseOAuthOptions, McpEnterpriseOAuthProvider,
    McpHttpServerConfig, McpHttpTransport, McpProtocolMode, McpSkillsOptions, connect_mcp_http,
};
use dudko_agent::tools::approval::ToolApprovalHandler;
use dudko_agent::tools::ask_user::AskUserHandler;
use dudko_agent::{
    AgentConfig, AgentMode, AskUserAnswer, AskUserConfig, CompactionConfig, ContextStore,
    DynamicSubagentsConfig, Error, EventEnvelope, GraphEditTrigger, LearningConfig, MemoryStore,
    NodePlanning, OrchestratorConfig, OrchestratorDefaultTools, PerCallLimits, Planning,
    ProviderModelSpec, ReplanAfter, RunOptions, StoredMessage, Synthesize, TokenLimits,
    ToolApprovalConfig, ToolApprovalDecision, ToolApprovalMode, ToolMode, ToolPermission,
    ToolSelectionStrategy, WhenThinking, create_agent, define_tool,
};
use indexmap::IndexMap;
use serde_json::{Value, json};
use std::io::{Read, Write};
use std::sync::Arc;

const SESSION: &str = "core-conformance";
const VERSION: &str = "0.0.1";

fn line(value: &Value) {
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "{value}");
    let _ = out.flush();
}

fn bad(what: impl Into<String>) -> Error {
    Error::Config(what.into())
}

fn uint(v: &Value, key: &str) -> Option<u64> {
    v.get(key).and_then(Value::as_u64)
}

fn uint32(v: &Value, key: &str) -> Option<u32> {
    uint(v, key).map(|n| n as u32)
}

fn permission(v: &Value) -> Result<ToolPermission, Error> {
    match v.as_str() {
        Some("allow") => Ok(ToolPermission::Allow),
        Some("deny") => Ok(ToolPermission::Deny),
        Some("ask") => Ok(ToolPermission::Ask),
        _ => Err(bad(format!("unknown permission {v}"))),
    }
}

async fn run(scenario: &Value) -> Result<Value, Error> {
    let base_url = std::env::var("AGENT_CONFORMANCE_MODEL_URL")
        .ok()
        .filter(|u| !u.is_empty())
        .ok_or_else(|| bad("AGENT_CONFORMANCE_MODEL_URL is not set"))?;
    let model_id =
        std::env::var("AGENT_CONFORMANCE_MODEL").unwrap_or_else(|_| "conformance".to_string());
    // The scenario's MCP servers the runner started, through the core's own connector; their
    // tools mounted as `<server>__<tool>`.
    let servers: Value = match std::env::var("AGENT_CONFORMANCE_MCP_SERVERS") {
        Ok(raw) if !raw.is_empty() => serde_json::from_str(&raw)
            .map_err(|e| bad(format!("AGENT_CONFORMANCE_MCP_SERVERS is not JSON: {e}")))?,
        _ => json!({}),
    };
    let mut mcp_servers = IndexMap::new();
    for (name, s) in servers.as_object().into_iter().flatten() {
        let url = text(s, "url")?;
        let mut cfg = McpHttpServerConfig::new(url.clone());
        if s.get("protocol").and_then(Value::as_str) == Some("modern") {
            cfg.protocol = McpProtocolMode::Modern;
        }
        if s.get("transport").and_then(Value::as_str) == Some("sse") {
            cfg.transport = McpHttpTransport::Sse;
        }
        if s.get("skills") == Some(&Value::Bool(true)) {
            cfg.skills = Some(McpSkillsOptions::default());
        }
        if let Some(ent) = s.get("enterprise").filter(|e| e.is_object()) {
            cfg.auth = Some(McpAuth::Enterprise(Arc::new(enterprise_provider(
                &url, ent,
            )?)));
        }
        mcp_servers.insert(name.clone(), cfg);
    }
    let mcp = if mcp_servers.is_empty() {
        None
    } else {
        Some(connect_mcp_http(mcp_servers, ConnectMcpOptions::default()).await)
    };
    let outcome = run_agent(scenario, base_url, model_id, mcp.as_ref()).await;
    if let Some(mcp) = &mcp {
        mcp.close().await;
    }
    outcome
}

fn text(v: &Value, key: &str) -> Result<String, Error> {
    v.get(key)
        .and_then(Value::as_str)
        .map(str::to_string)
        .ok_or_else(|| bad(format!("the MCP server's \"{key}\" is missing")))
}

fn enterprise_provider(url: &str, ent: &Value) -> Result<McpEnterpriseOAuthProvider, Error> {
    let (idp, auth_server) = (&ent["idp"], &ent["as"]);
    let secret = |of: &Value| -> Result<EnterpriseClientCredential, Error> {
        Ok(EnterpriseClientCredential {
            client_secret: Some(text(of, "clientSecret")?),
            ..Default::default()
        })
    };
    // The single sign-on a harness cannot perform: a fresh ID token from the test IdP.
    let endpoint = text(ent, "idTokenEndpoint")?;
    let get_id_token: EnterpriseIdTokenSource = Arc::new(move || {
        let endpoint = endpoint.clone();
        Box::pin(async move {
            let res = reqwest::get(&endpoint).await.map_err(|e| e.to_string())?;
            let body: Value = res.json().await.map_err(|e| e.to_string())?;
            body.get("id_token")
                .and_then(Value::as_str)
                .map(str::to_string)
                .ok_or_else(|| "the test IdP sent no id_token".to_string())
        })
    });
    Ok(McpEnterpriseOAuthProvider::new(
        McpEnterpriseOAuthOptions {
            server_url: url.to_string(),
            client_id: text(auth_server, "clientId")?,
            credential: secret(auth_server)?,
            idp: EnterpriseIdpOptions {
                token_endpoint: text(idp, "tokenEndpoint")?,
                issuer: Some(text(idp, "issuer")?),
                client_id: text(idp, "clientId")?,
                credential: secret(idp)?,
            },
            get_id_token,
            expected_issuer: Some(text(auth_server, "issuer")?),
            scope: None,
            storage: None,
            expiry_skew_seconds: 30,
            on_log: None,
            now: None,
        },
    )?)
}

async fn run_agent(
    scenario: &Value,
    base_url: String,
    model_id: String,
    mcp: Option<&ConnectedMcp>,
) -> Result<Value, Error> {
    for r in mcp.map(ConnectedMcp::results).unwrap_or_default() {
        if !r.connected {
            return Err(bad(format!(
                "MCP server {}: {}",
                r.name,
                r.error.unwrap_or_default()
            )));
        }
    }
    let agent = scenario.get("agent").cloned().unwrap_or(json!({}));
    let mut config =
        AgentConfig::new(ProviderModelSpec::new("openai-compatible", model_id).base_url(base_url));
    config.mode = match agent.get("mode").and_then(Value::as_str) {
        None | Some("plan") => AgentMode::Plan,
        Some("orchestrator") => AgentMode::Orchestrator,
        Some("auto") => AgentMode::Auto,
        Some(other) => return Err(bad(format!("unknown mode \"{other}\""))),
    };
    if let Some(o) = agent.get("orchestrator").filter(|o| o.is_object()) {
        let int = |key: &str| o.get(key).and_then(Value::as_u64).map(|n| n as u32);
        let word = |key: &str| o.get(key).and_then(Value::as_str);
        config.orchestrator = Some(OrchestratorConfig {
            max_nodes: int("maxNodes"),
            max_total_nodes: int("maxTotalNodes"),
            max_edits: int("maxEdits"),
            max_node_visits: int("maxNodeVisits"),
            max_runs: int("maxRuns"),
            max_concurrent: int("maxConcurrent"),
            node_budget_share: o.get("nodeBudgetShare").and_then(Value::as_f64),
            default_tools: match word("defaultTools") {
                None => None,
                Some("read-only") => Some(OrchestratorDefaultTools::ReadOnly),
                Some("all") => Some(OrchestratorDefaultTools::All),
                Some(other) => return Err(bad(format!("unknown defaultTools \"{other}\""))),
            },
            node_planning: match o.get("nodePlanning") {
                None | Some(Value::Null) => None,
                Some(Value::Bool(false)) => Some(NodePlanning::Off),
                Some(Value::Bool(true)) => Some(NodePlanning::On),
                Some(v) if v == "auto" => Some(NodePlanning::Auto),
                Some(other) => return Err(bad(format!("unknown nodePlanning {other}"))),
            },
            revise_on: match o.get("reviseOn").and_then(Value::as_array) {
                None => None,
                Some(list) => Some(
                    list.iter()
                        .map(|v| match v.as_str() {
                            Some("failure") => Ok(GraphEditTrigger::Failure),
                            Some("review") => Ok(GraphEditTrigger::Review),
                            Some("message") => Ok(GraphEditTrigger::Message),
                            Some("wave") => Ok(GraphEditTrigger::Wave),
                            _ => Err(bad(format!("unknown reviseOn entry {v}"))),
                        })
                        .collect::<Result<_, _>>()?,
                ),
            },
            steer_nodes: o.get("steerNodes").and_then(Value::as_bool),
        });
    }
    config.tool_mode = ToolMode::Native;
    config.client_name = Some("core-conformance".into());
    config.session_id = Some(SESSION.into());

    for t in scenario
        .get("tools")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        let name = t["name"]
            .as_str()
            .ok_or_else(|| bad("a tool needs a name"))?;
        let (error, result) = (t.get("error").cloned(), t.get("result").cloned());
        let tool = define_tool(
            t.get("description").and_then(Value::as_str).unwrap_or(""),
            t.get("inputSchema").cloned().unwrap_or(Value::Null),
            move |_input, _ctx| {
                let (error, result) = (error.clone(), result.clone());
                async move {
                    match error.filter(|e| !e.is_null()) {
                        Some(e) => Err(Error::msg(
                            e.as_str()
                                .map(str::to_string)
                                .unwrap_or_else(|| e.to_string()),
                        )),
                        None => Ok(result.unwrap_or(Value::Null)),
                    }
                }
            },
        )
        .read_only(t.get("readOnly") == Some(&Value::Bool(true)));
        config.tools.insert(name.to_string(), tool);
    }
    if let Some(mcp) = mcp {
        config.tools.extend(mcp.tools());
    }

    let memory = Arc::new(MemoryStore::new());
    for m in scenario
        .get("history")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        memory
            .append(
                SESSION,
                StoredMessage::new(
                    m["role"].as_str().unwrap_or("user"),
                    m["content"].as_str().unwrap_or(""),
                ),
            )
            .await?;
    }
    config.memory = Some(memory);

    config.planning = match agent.get("planning") {
        Some(Value::Bool(false)) => Planning::Off,
        Some(Value::String(s)) if s == "auto" => Planning::Auto,
        _ => Planning::On,
    };
    config.synthesize = match agent.get("synthesize") {
        Some(Value::Bool(false)) => Synthesize::Off,
        Some(Value::String(s)) if s == "auto" => Synthesize::Auto,
        _ => Synthesize::On,
    };
    config.max_iterations = uint32(&agent, "maxIterations");
    config.max_steps_per_task = uint32(&agent, "maxStepsPerTask");
    config.max_revisions = uint32(&agent, "maxRevisions");
    config.max_tool_calls = uint32(&agent, "maxToolCalls");
    config.max_plan_steps = uint(&agent, "maxPlanSteps").map(|n| n as usize);
    config.tool_search_threshold = uint(&agent, "toolSearchThreshold").map(|n| n as usize);
    config.tool_selection_strategy =
        match agent.get("toolSelectionStrategy").and_then(Value::as_str) {
            None | Some("auto") => ToolSelectionStrategy::Auto,
            Some("all") => ToolSelectionStrategy::All,
            Some("plan-narrowed") => ToolSelectionStrategy::PlanNarrowed,
            Some("search") => ToolSelectionStrategy::Search,
            Some(other) => return Err(bad(format!("unknown toolSelectionStrategy \"{other}\""))),
        };
    if let Some(replan) = agent.get("replan").and_then(Value::as_bool) {
        config.replan = replan;
    }
    if agent.get("replanAfter").and_then(Value::as_str) == Some("always") {
        config.replan_after = ReplanAfter::Always;
    }
    if let Some(c) = agent.get("compaction").filter(|c| c.is_object()) {
        config.compaction = Some(CompactionConfig {
            context_window_tokens: uint(c, "contextWindowTokens"),
            threshold_tokens: uint(c, "thresholdTokens"),
            threshold_ratio: c.get("thresholdRatio").and_then(Value::as_f64),
            keep_recent_turns: uint(c, "keepRecentTurns").map(|n| n as usize),
            keep_recent_steps: uint(c, "keepRecentSteps").map(|n| n as usize),
            auto: c.get("auto").and_then(Value::as_bool),
            ..Default::default()
        });
    }
    if let Some(l) = agent.get("limits").filter(|l| l.is_object()) {
        config.limits = Some(TokenLimits {
            max_input_tokens: uint(l, "maxInputTokens"),
            max_output_tokens: uint(l, "maxOutputTokens"),
            max_total_tokens: uint(l, "maxTotalTokens"),
            max_reasoning_tokens: uint(l, "maxReasoningTokens"),
            per_call: l
                .get("perCall")
                .filter(|p| p.is_object())
                .map(|p| PerCallLimits {
                    planner: uint32(p, "planner"),
                    executor: uint32(p, "executor"),
                    replanner: uint32(p, "replanner"),
                    synthesizer: uint32(p, "synthesizer"),
                }),
            when_thinking: match l.get("whenThinking").and_then(Value::as_str) {
                Some("ceiling") => WhenThinking::Ceiling,
                _ => WhenThinking::Provider,
            },
        });
    }
    match agent.get("subagents").and_then(|s| s.get("dynamic")) {
        Some(Value::Bool(true)) => config.subagents = Some(DynamicSubagentsConfig::default()),
        Some(d) if d.is_object() => {
            config.subagents = Some(DynamicSubagentsConfig {
                max_depth: uint32(d, "maxDepth"),
                max_children: uint32(d, "maxChildren"),
                max_concurrent: uint32(d, "maxConcurrent"),
                budget_share: d.get("budgetShare").and_then(Value::as_f64),
                min_tokens: uint(d, "minTokens"),
                timeout_ms: uint(d, "timeoutMs"),
                default_tools: match d.get("defaultTools").and_then(Value::as_str) {
                    Some("all") => Some(dudko_agent::subagent::SubagentDefaultTools::All),
                    Some("read-only") => {
                        Some(dudko_agent::subagent::SubagentDefaultTools::ReadOnly)
                    }
                    _ => None,
                },
            })
        }
        _ => {}
    }
    match agent.get("learning") {
        Some(Value::Bool(true)) => config.learning = Some(LearningConfig::default()),
        Some(l) if l.is_object() => {
            config.learning = Some(LearningConfig {
                store: None,
                max_skills: uint(l, "maxSkills").map(|n| n as usize),
                max_skill_chars: uint(l, "maxSkillChars").map(|n| n as usize),
                nudge: Some(l.get("nudge") != Some(&Value::Bool(false))),
            })
        }
        _ => {}
    }
    if let Some(approval) = scenario.get("approval").filter(|a| a.is_object()) {
        let answers = approval.get("answers").cloned().unwrap_or(json!({}));
        let mut rules = indexmap_of(approval.get("rules"))?;
        let on_request: ToolApprovalHandler = Arc::new(move |req, _cancel| {
            let answer = answers.get(&req.tool_name).cloned();
            Box::pin(async move {
                Ok(match answer.filter(|a| a.is_object()) {
                    None => ToolApprovalDecision::deny("no answer in the scenario"),
                    Some(a) => ToolApprovalDecision {
                        approved: a.get("approved") == Some(&Value::Bool(true)),
                        reason: a.get("reason").and_then(Value::as_str).map(str::to_string),
                        remember: false,
                        park: false,
                    },
                })
            })
        });
        config.tool_approval = Some(ToolApprovalConfig {
            mode: match approval.get("mode").and_then(Value::as_str) {
                Some(m) => ToolApprovalMode::parse(m)?,
                None => ToolApprovalMode::Autopilot,
            },
            rules: std::mem::take(&mut rules),
            on_request: Some(on_request),
            timeout_ms: None,
        });
    }
    if let Some(ask) = scenario.get("askUser").filter(|a| a.is_object()) {
        let answer = ask.get("answer").cloned().unwrap_or(Value::Null);
        let on_question: AskUserHandler = Arc::new(move |_req, _cancel| {
            let answer = answer.clone();
            Box::pin(async move {
                Ok(
                    if let Some(choice) = answer.get("choice").and_then(Value::as_array) {
                        AskUserAnswer::Choice(
                            choice
                                .iter()
                                .filter_map(Value::as_str)
                                .map(str::to_string)
                                .collect(),
                        )
                    } else if let Some(other) = answer.get("other").and_then(Value::as_str) {
                        AskUserAnswer::Other(other.to_string())
                    } else {
                        AskUserAnswer::Declined
                    },
                )
            })
        });
        config.ask_user = Some(AskUserConfig {
            on_question,
            timeout_ms: None,
            max_per_run: None,
        });
    }

    let agent = create_agent(config).await?;
    let on_event = Arc::new(|e: &EventEnvelope| line(&json!({"event": e})));
    let goal = scenario.get("goal").and_then(Value::as_str).unwrap_or("");
    let result = agent
        .run(
            goal,
            RunOptions {
                on_event: Some(on_event),
                session_id: Some(SESSION.into()),
                ..Default::default()
            },
        )
        .await?;
    Ok(json!({
        "text": result.final_text,
        "steps": result.trace.len(),
        "stopped": result.stopped,
        "usage": {
            "inputTokens": result.usage.input_tokens,
            "outputTokens": result.usage.output_tokens,
            "totalTokens": result.usage.total_tokens,
        },
        "raw": result,
    }))
}

fn indexmap_of(rules: Option<&Value>) -> Result<dudko_agent::tools::approval::ToolRules, Error> {
    let mut out = dudko_agent::tools::approval::ToolRules::new();
    for (name, v) in rules.and_then(Value::as_object).into_iter().flatten() {
        out.insert(name.clone(), permission(v)?);
    }
    Ok(out)
}

#[tokio::main]
async fn main() {
    let mut input = String::new();
    let _ = std::io::stdin().read_to_string(&mut input);
    line(&json!({"harness": {"core": "rust", "version": VERSION}}));
    let outcome = match serde_json::from_str::<Value>(&input) {
        Ok(scenario) => run(&scenario).await,
        Err(err) => Err(bad(format!("the scenario is not JSON: {err}"))),
    };
    match outcome {
        Ok(result) => line(&json!({"result": result})),
        Err(err) => line(&json!({"error": {"message": err.to_string()}})),
    }
}
