//! A pipeline whose nodes are this crate's agents (`pipeline/pipeline.dart`): `create_pipeline`,
//! the route call a node with routes ends in, and `node_resolver`.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use futures::future::BoxFuture;
use serde_json::{Value, json};
use tokio_util::sync::CancellationToken;

use super::definition::{
    PipelineNodeInput, labels_of, match_pipeline_route, normalize_pipeline_problems,
    pipeline_route_reason, render_pipeline_check_request, render_pipeline_node_input,
    render_pipeline_route_prompt, str_of, with_pipeline_check_note,
};
use super::engine::{
    OnAbort, PipelineError, PipelineNodeContext, PipelineNodeOutput, PipelineNodeRunner,
    PipelinePlan, PipelineResult, PipelineRunSettings, PipelineStart, prepare_pipeline,
    run_pipeline_graph,
};
use crate::agent::{Agent, RunOptions, RunResult, create_agent};
use crate::config::{AgentConfig, stage_output_cap};
use crate::decision::{
    ask_decision_model, decision_event_of, decision_usage_of, route_decision_question,
};
use crate::error::{Error, Result};
use crate::events::{AgentEvent, EventEnvelope, NodeTag};
use crate::llm::generate::{GenerateOptions, generate_structured, generate_text};
use crate::loop_types::Usage;
use crate::providers::registry::ModelRef;
use crate::texts::ENGINE__PIPELINE_ROUTER_SYSTEM;
use crate::thinking::{Stage, resolve_thinking, thinking_for};
use crate::tools::tool::ToolSet;
use crate::util::take16;

const NOTE_MAX_CHARS: usize = 4000;

/// A node's request with a note from the person running the pipeline (`withPipelineNote`).
pub fn with_pipeline_note(request: &str, note: &str) -> String {
    let text = take16(note.trim(), NOTE_MAX_CHARS);
    if text.is_empty() {
        return request.to_string();
    }
    format!("{request}\n\nA note from the person running the pipeline, for this step:\n{text}")
}

/// What the route call answers (`PipelineRouteResult`).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct PipelineRouteResult {
    /// One of the node's labels, or `None`: no route.
    pub route: Option<String>,
    pub reason: Option<String>,
    pub usage: Usage,
}

fn route_schema(labels: &[String]) -> Value {
    json!({
        "type": "object",
        "properties": {
            "route": {"type": "string", "enum": labels, "description": "The label of the chosen route"},
            "reason": {
                "type": "string",
                "description": "One short sentence: what in the step's answer decided the route",
            },
        },
        "required": ["route"],
        "additionalProperties": false,
    })
}

/// The route call made after a node with routes answered (`pickPipelineRoute`): the node's
/// agent's planner model, the replanner stage's thinking and output cap. A call that fails is no
/// route; a cancelled one is [`Error::Aborted`].
pub async fn pick_pipeline_route(
    node: &Value,
    text: &str,
    agent: &Agent,
    cancel: &CancellationToken,
    input: Option<&PipelineNodeInput>,
    emit: Option<&(dyn Fn(AgentEvent) + Send + Sync)>,
) -> Result<PipelineRouteResult> {
    let labels = labels_of(node);
    if labels.is_empty() {
        return Ok(PipelineRouteResult::default());
    }
    let (config, ..) = agent.route_parts();
    let quick = pick_route_with_decision_model(node, text, &config, cancel, input, emit).await?;
    if let Some(quick) = quick {
        if quick.route.is_some() {
            return Ok(quick);
        }
        let mut slow = pick_route_with_model(node, text, agent, cancel, input).await?;
        let mut usage = quick.usage;
        usage.add(&slow.usage);
        slow.usage = usage;
        return Ok(slow);
    }
    pick_route_with_model(node, text, agent, cancel, input).await
}

/// The node's decision model, asked before the route call (`pickRouteWithDecisionModel`):
/// `None` when it is not asked (no decision model, `decision.route` off, fewer than two routes);
/// otherwise its cost, and the route when it was confident of a label. A `decision` event says
/// what happened.
async fn pick_route_with_decision_model(
    node: &Value,
    text: &str,
    config: &AgentConfig,
    cancel: &CancellationToken,
    input: Option<&PipelineNodeInput>,
    emit: Option<&(dyn Fn(AgentEvent) + Send + Sync)>,
) -> Result<Option<PipelineRouteResult>> {
    let Some(model) = config.decision_model.clone() else {
        return Ok(None);
    };
    let routes: Vec<(String, Option<String>)> = node
        .get("routes")
        .and_then(Value::as_array)
        .map(|routes| {
            routes
                .iter()
                .filter_map(|r| {
                    let label = r.get("label")?.as_str()?.to_string();
                    let description = r
                        .get("description")
                        .and_then(Value::as_str)
                        .map(str::to_string);
                    Some((label, description))
                })
                .collect()
        })
        .unwrap_or_default();
    let decision = config.decision.as_ref();
    if decision.and_then(|d| d.route) == Some(false) || routes.len() < 2 {
        return Ok(None);
    }
    let question =
        route_decision_question(&routes, &render_pipeline_route_prompt(node, text, input));
    let outcome = ask_decision_model(&*model, &question, decision, Some(cancel)).await?;
    let usage = decision_usage_of(&outcome);
    if let Some(emit) = emit {
        emit(AgentEvent::Usage {
            phase: "decision".into(),
            usage,
        });
        emit(decision_event_of("route", &outcome, Some(&*model)));
    }
    Ok(Some(PipelineRouteResult {
        route: outcome.choice.filter(|_| outcome.accepted),
        reason: None,
        usage,
    }))
}

/// The route call itself: the node's agent's planner model.
async fn pick_route_with_model(
    node: &Value,
    text: &str,
    agent: &Agent,
    cancel: &CancellationToken,
    input: Option<&PipelineNodeInput>,
) -> Result<PipelineRouteResult> {
    let labels = labels_of(node);
    let (config, r, model, reasoning) = agent.route_parts();
    let window = r.compaction.context_window_tokens;
    // The node's thinking governs its route call too (the replanner stage).
    let thinking = resolve_thinking(thinking_for(
        Stage::Replanner,
        config.thinking.as_ref(),
        &config.stage_thinking,
    ));
    let call = || {
        let cap = stage_output_cap(
            &config,
            Stage::Replanner,
            window,
            &reasoning.lock().unwrap(),
        );
        GenerateOptions {
            system: Some(ENGINE__PIPELINE_ROUTER_SYSTEM.to_string()),
            cache_system: false,
            prompt: Some(render_pipeline_route_prompt(node, text, input)),
            messages: None,
            max_output_tokens: cap.tokens.filter(|t| *t > 0),
            temperature: config.temperature,
            reasoning: thinking.reasoning.clone(),
            provider_options: thinking.provider_options.clone(),
            cancel: cancel.clone(),
            timeout_ms: Some(r.chat_timeout_ms),
        }
    };
    let mut wasted = Usage::default();
    let schema = route_schema(&labels);
    // A second structured attempt only when the default cap cut the first off while the model
    // reasoned: it then runs without the cap.
    for _ in 0..2 {
        match generate_structured(&*model, &call(), &schema, "route").await {
            Ok(got) => {
                let route = match_pipeline_route(node, &got.object);
                let reason = route
                    .as_ref()
                    .and_then(|_| pipeline_route_reason(&got.object));
                wasted.add(&got.usage);
                return Ok(PipelineRouteResult {
                    route,
                    reason,
                    usage: wasted,
                });
            }
            Err(err) => {
                if cancel.is_cancelled() {
                    return Err(Error::aborted());
                }
                let Error::NoObjectGenerated {
                    usage,
                    finish_reason,
                    ..
                } = &err
                else {
                    break;
                };
                wasted.add(usage);
                let cap = stage_output_cap(
                    &config,
                    Stage::Replanner,
                    window,
                    &reasoning.lock().unwrap(),
                );
                if finish_reason.as_deref() != Some("length")
                    || !cap.derived
                    || usage.reasoning_tokens == 0
                {
                    break;
                }
                reasoning.lock().unwrap().insert(Stage::Replanner);
            }
        }
    }
    match generate_text(&*model, &call()).await {
        Ok(got) => {
            wasted.add(&got.usage);
            Ok(PipelineRouteResult {
                route: match_pipeline_route(node, &Value::String(got.text)),
                reason: None,
                usage: wasted,
            })
        }
        Err(_) if cancel.is_cancelled() => Err(Error::aborted()),
        Err(_) => Ok(PipelineRouteResult {
            usage: wasted,
            ..Default::default()
        }),
    }
}

/// The agent config of a node.
pub type ResolveNode = Arc<dyn Fn(&Value) -> Result<AgentConfig> + Send + Sync>;

/// What a node's answer is checked against after each attempt.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PipelineCheckInput {
    pub visit: u32,
    pub text: String,
    /// 1 for the node's first answer.
    pub attempt: u32,
}

/// A host's own check of a node's work: the problems it finds (none = done).
pub type CheckNode = Arc<
    dyn Fn(Value, PipelineCheckInput, CancellationToken) -> BoxFuture<'static, Result<Vec<String>>>
        + Send
        + Sync,
>;

/// The options of [`create_pipeline`]: `resolve_node` (each node an agent), or `run_node` (the
/// host runs a visit itself).
#[derive(Clone, Default)]
pub struct PipelineOptions {
    pub run_node: Option<Arc<dyn PipelineNodeRunner>>,
    pub resolve_node: Option<ResolveNode>,
    pub check_node: Option<CheckNode>,
    /// How many times a node whose check found problems is asked again (default 1, at most 5).
    pub check_retries: Option<u32>,
}

/// The options of one run of a [`Pipeline`].
#[derive(Clone, Default)]
pub struct PipelineRunOptions {
    pub cancel: Option<CancellationToken>,
    pub start: Option<PipelineStart>,
    /// The `pipeline.*` events (no tag) and the nodes' own (tagged with the node and its visit).
    pub on_event: Option<Arc<dyn Fn(&AgentEvent, Option<&NodeTag>) + Send + Sync>>,
}

struct AgentNodes {
    resolve: ResolveNode,
    check: Option<CheckNode>,
    retries: u32,
    agents: Mutex<HashMap<String, Agent>>,
}

impl AgentNodes {
    async fn agent_of(&self, node: &Value) -> Result<Agent> {
        let id = str_of(node, "id").unwrap_or_default().to_string();
        if let Some(agent) = self.agents.lock().unwrap().get(&id) {
            return Ok(agent.clone());
        }
        let mut config = (self.resolve)(node)?;
        let prompt: Vec<&str> = [
            config.system_prompt.as_deref(),
            str_of(node, "instructions"),
        ]
        .into_iter()
        .flatten()
        .filter(|s| !s.is_empty())
        .collect();
        if !prompt.is_empty() {
            config.system_prompt = Some(prompt.join("\n\n"));
        }
        // A node that could not be built is tried again on its next visit.
        let agent = create_agent(config).await?;
        Ok(self
            .agents
            .lock()
            .unwrap()
            .entry(id)
            .or_insert(agent)
            .clone())
    }

    async fn ask(agent: &Agent, request: &str, ctx: &PipelineNodeContext) -> Result<RunResult> {
        let failure: Arc<Mutex<Option<String>>> = Arc::default();
        let (seen, emit) = (failure.clone(), ctx.emit.clone());
        let result = agent
            .run(
                request,
                RunOptions {
                    cancel: Some(ctx.cancel.clone()),
                    on_event: Some(Arc::new(move |e: &EventEnvelope| {
                        if let AgentEvent::Error { phase, error, .. } = &e.event
                            && phase == "run"
                        {
                            *seen.lock().unwrap() = Some(error.clone());
                        }
                        emit(e.event.clone())
                    })),
                    ..Default::default()
                },
            )
            .await?;
        if result.stopped || ctx.cancel.is_cancelled() {
            return Err(Error::aborted());
        }
        if let Some(why) = failure.lock().unwrap().take() {
            return Err(Error::msg(why));
        }
        Ok(result)
    }
}

#[async_trait]
impl PipelineNodeRunner for AgentNodes {
    async fn run_node(
        &self,
        node: &Value,
        input: PipelineNodeInput,
        ctx: PipelineNodeContext,
    ) -> Result<PipelineNodeOutput> {
        let agent = self.agent_of(node).await?;
        let request = render_pipeline_node_input(&input);
        let first = Self::ask(&agent, &request, &ctx).await?;
        let (mut text, mut usage) = (first.final_text, first.usage);
        if let Some(check) = &self.check {
            let mut attempt = 1u32;
            loop {
                let found = check(
                    node.clone(),
                    PipelineCheckInput {
                        visit: input.visit,
                        text: text.clone(),
                        attempt,
                    },
                    ctx.cancel.clone(),
                )
                .await?;
                let problems = normalize_pipeline_problems(&found);
                if ctx.cancel.is_cancelled() {
                    return Err(Error::aborted());
                }
                if problems.is_empty() {
                    break;
                }
                let retrying = attempt <= self.retries;
                (ctx.emit)(AgentEvent::PipelineNodeChecked {
                    node_id: str_of(node, "id").unwrap_or_default().to_string(),
                    visit: input.visit,
                    problems: problems.clone(),
                    attempt,
                    retrying,
                });
                if !retrying {
                    text = with_pipeline_check_note(&text, &problems);
                    break;
                }
                let again = Self::ask(
                    &agent,
                    &render_pipeline_check_request(&request, &problems),
                    &ctx,
                )
                .await?;
                text = again.final_text;
                usage.add(&again.usage);
                attempt += 1;
            }
        }
        if labels_of(node).is_empty() {
            return Ok(PipelineNodeOutput {
                text,
                usage: Some(usage),
                ..Default::default()
            });
        }
        let picked = pick_pipeline_route(
            node,
            &text,
            &agent,
            &ctx.cancel,
            Some(&input),
            Some(&*ctx.emit),
        )
        .await?;
        usage.add(&picked.usage);
        Ok(PipelineNodeOutput {
            text,
            usage: Some(usage),
            reason: picked.route.as_ref().and(picked.reason),
            route: picked.route,
            failed: None,
        })
    }
}

/// A pipeline ready to run (`Pipeline`). A node's agent is built on its first visit and kept.
pub struct Pipeline {
    plan: Arc<PipelinePlan>,
    runner: Arc<dyn PipelineNodeRunner>,
}

impl Pipeline {
    /// The definition, normalized.
    pub fn definition(&self) -> &Value {
        &self.plan.definition
    }

    /// Run the graph on `input`. A cancelled run ends with what it has and
    /// `stopped_by: "aborted"`; a node that fails is [`PipelineError::Node`].
    pub async fn run(
        &self,
        input: &str,
        options: PipelineRunOptions,
    ) -> std::result::Result<PipelineResult, PipelineError> {
        run_pipeline_graph(
            self.plan.clone(),
            self.runner.clone(),
            PipelineRunSettings {
                input: input.to_string(),
                cancel: options.cancel,
                on_event: options.on_event,
                on_abort: OnAbort::Resolve,
                start: options.start,
                revise: None,
            },
        )
        .await
    }
}

/// A pipeline of agents from a definition (`createPipeline`). The definition is validated here.
pub fn create_pipeline(definition: &Value, options: PipelineOptions) -> Result<Pipeline> {
    let plan = prepare_pipeline(definition).map_err(|e| Error::Config(e.to_string()))?;
    let runner: Arc<dyn PipelineNodeRunner> = match (options.run_node, options.resolve_node) {
        (Some(own), _) => own,
        (None, Some(resolve)) => Arc::new(AgentNodes {
            resolve,
            check: options.check_node,
            retries: options.check_retries.unwrap_or(1).min(5),
            agents: Mutex::default(),
        }),
        (None, None) => {
            return Err(Error::Config(
                "createPipeline needs `resolveNode` (or `runNode`)".into(),
            ));
        }
    };
    Ok(Pipeline {
        plan: Arc::new(plan),
        runner,
    })
}

/// The registries [`node_resolver`] looks a node's names up in.
#[derive(Clone)]
pub struct NodeResolverOptions {
    /// What every node starts from.
    pub base: AgentConfig,
    /// A node's `model` by name.
    pub models: HashMap<String, ModelRef>,
    /// A node's `tools` groups by name.
    pub tools: HashMap<String, ToolSet>,
}

fn unknown(node: &Value, kind: &str, key: &str, known: Vec<&String>) -> Error {
    let mut known: Vec<&str> = known.into_iter().map(String::as_str).collect();
    known.sort_unstable();
    Error::Config(format!(
        "Pipeline node \"{}\": unknown {kind} \"{key}\" (registered: {})",
        str_of(node, "id").unwrap_or_default(),
        if known.is_empty() {
            "none".to_string()
        } else {
            known.join(", ")
        }
    ))
}

/// A `resolve_node` over registries of models and tool groups (`nodeResolver`).
pub fn node_resolver(options: NodeResolverOptions) -> ResolveNode {
    Arc::new(move |node: &Value| {
        let mut config = options.base.clone();
        if let Some(model) = str_of(node, "model") {
            let found = options
                .models
                .get(model)
                .ok_or_else(|| unknown(node, "model", model, options.models.keys().collect()))?;
            // Another model: the base's per-stage overrides were written for the base model.
            config.model = found.clone();
            config.planner = None;
            config.synthesizer = None;
        }
        for key in node
            .get("tools")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            let key = crate::util::value_text(key);
            let group = options
                .tools
                .get(&key)
                .ok_or_else(|| unknown(node, "tool group", &key, options.tools.keys().collect()))?;
            config.tools.extend(group.clone());
        }
        // A node keeps its own conversation across visits; two nodes must not share one.
        if config.memory.is_some() {
            config.session_id = Some(format!(
                "{}:{}",
                config.session_id.as_deref().unwrap_or("default"),
                str_of(node, "id").unwrap_or_default()
            ));
        }
        Ok(config)
    })
}
