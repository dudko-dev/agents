//! A pipeline whose nodes are this crate's agents (`pipeline/pipeline.dart`): `create_pipeline`,
//! the route call a node with routes ends in, and `node_resolver`.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use futures::future::BoxFuture;
use serde::Serialize;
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
use super::human::{
    HUMAN_LIMITS, HumanAnswer, HumanOutcome, HumanSpec, check_human_answer, human_outcome_of,
    human_spec_of, is_human_node,
};
use crate::agent::{Agent, RunControl, RunOptions, RunResult, create_agent, create_run_control};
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

/// The longest note a visit is given (characters).
pub const PIPELINE_NOTE_MAX_CHARS: usize = NOTE_MAX_CHARS;

/// The visit about to start, for `before_node` (`PipelineVisitStart`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PipelineVisitStart {
    pub node_id: String,
    /// 1 for the node's first visit in this run, 2 for the next (a loop), ...
    pub visit: u32,
}

/// Asked before every visit of a node, and the visit waits for it: a pause between steps
/// (`PipelineBeforeNode`). A text it resolves with is the person's note for that visit, put under
/// the request it is given (`with_pipeline_note`). An error fails the node; the run's cancel ends
/// the wait.
pub type PipelineBeforeNode = Arc<
    dyn Fn(PipelineVisitStart, CancellationToken) -> BoxFuture<'static, Result<Option<String>>>
        + Send
        + Sync,
>;

#[derive(Default)]
struct PipelineControlState {
    seq: u64,
    visits: Vec<(u64, String, RunControl)>,
    /// The human steps waiting now.
    human: Vec<HumanSlot>,
    /// What a host gave back of steps that waited in an earlier run (`restore`).
    restored: Vec<HumanStepRecord>,
}

/// A human step waiting for a person, as a host shows it (the executor's `IHumanView`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HumanStepView {
    pub node_id: String,
    pub visit: u32,
    pub spec: HumanSpec,
    /// The node's route labels (`approve` / `reject`, or none).
    pub routes: Vec<String>,
    /// What the person is shown of the step's input (at most `HUMAN_LIMITS.context_chars`).
    pub context: String,
    /// When it was asked, in milliseconds since the epoch.
    pub asked_at: i64,
    /// When it times out, in milliseconds since the epoch.
    pub deadline: i64,
}

/// What a host kept of a human step that was waiting when a run ended (its `human.waiting`
/// event: node, visit, deadline), given back to the control of a later run that goes on from
/// there ([`PipelineControl::restore`]): the step keeps its deadline (one already past times out
/// at once), and an `answer` that came while nothing ran is checked like a live one and used.
#[derive(Debug, Clone, PartialEq)]
pub struct HumanStepRecord {
    pub node_id: String,
    pub visit: u32,
    pub deadline: i64,
    /// The answer's body, as [`PipelineControl::answer`] takes it.
    pub answer: Option<Value>,
}

/// Why [`PipelineControl::answer`] refused an answer (the executor's `not_found` / `conflict` /
/// a failed check).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HumanAnswerError {
    /// No such human step is waiting.
    NotFound(String),
    /// The step was answered already.
    Conflict(String),
    /// The answer does not fit the step (`check_human_answer`'s problem).
    Invalid(String),
}

impl HumanAnswerError {
    /// `not_found` | `conflict` | `invalid`
    pub fn code(&self) -> &'static str {
        match self {
            Self::NotFound(_) => "not_found",
            Self::Conflict(_) => "conflict",
            Self::Invalid(_) => "invalid",
        }
    }
}

impl std::fmt::Display for HumanAnswerError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotFound(m) | Self::Conflict(m) | Self::Invalid(m) => f.write_str(m),
        }
    }
}

impl std::error::Error for HumanAnswerError {}

struct HumanSlot {
    id: u64,
    view: HumanStepView,
    answer: Option<HumanAnswer>,
    wake: Arc<tokio::sync::Notify>,
    emit: Arc<dyn Fn(AgentEvent) + Send + Sync>,
}

/// Ends a human step's place in its control when dropped.
struct Asked(PipelineControl, u64);

impl Drop for Asked {
    fn drop(&mut self) {
        let id = self.1;
        self.0.0.lock().unwrap().human.retain(|h| h.id != id);
    }
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Messages to the node agents of a run while they work - the pipeline's `RunControl`
/// (`PipelineControl`). Give it as `PipelineRunOptions::control`; `send` reaches every visit in
/// flight (or the visits of one node) the way `RunControl::send` reaches a run: between the
/// agent's steps.
#[derive(Clone, Default)]
pub struct PipelineControl(Arc<Mutex<PipelineControlState>>);

/// A control for one run of a pipeline (`createPipelineControl`).
pub fn create_pipeline_control() -> PipelineControl {
    PipelineControl::default()
}

/// Ends a visit's place in its pipeline's control when dropped.
struct Attached(PipelineControl, u64);

impl Drop for Attached {
    fn drop(&mut self) {
        let id = self.1;
        self.0.0.lock().unwrap().visits.retain(|(n, _, _)| *n != id);
    }
}

impl PipelineControl {
    /// Whether a visit in flight took it (false: none at work, an empty text, another node).
    pub fn send(&self, text: &str, node_id: Option<&str>) -> bool {
        // Outside the lock: a control's `send` announces itself through the run's events.
        let targets: Vec<RunControl> = {
            let s = self.0.lock().unwrap();
            s.visits
                .iter()
                .filter(|(_, n, _)| node_id.is_none_or(|id| id == n))
                .map(|(_, _, c)| c.clone())
                .collect()
        };
        let mut taken = false;
        for control in targets {
            if control.send(text) {
                taken = true;
            }
        }
        taken
    }

    /// The nodes at work right now, each once.
    pub fn active(&self) -> Vec<String> {
        let s = self.0.lock().unwrap();
        let mut out: Vec<String> = vec![];
        for (_, n, _) in &s.visits {
            if !out.contains(n) {
                out.push(n.clone());
            }
        }
        out
    }

    /// The human steps waiting for a person now (answered ones are not listed).
    pub fn waiting(&self) -> Vec<HumanStepView> {
        let s = self.0.lock().unwrap();
        s.human
            .iter()
            .filter(|h| h.answer.is_none())
            .map(|h| h.view.clone())
            .collect()
    }

    /// A person's answer to a waiting human step - `{ "decision": "approve" | "reject", "note"?,
    /// "values"? }` - checked against the step's spec (`check_human_answer`) and taken once. The
    /// step goes on with it; a `human.answered` event says so.
    pub fn answer(
        &self,
        node_id: &str,
        visit: u32,
        body: &Value,
    ) -> std::result::Result<HumanAnswer, HumanAnswerError> {
        let (answer, wake, emit) = {
            let mut s = self.0.lock().unwrap();
            let Some(slot) = s
                .human
                .iter_mut()
                .find(|h| h.view.node_id == node_id && h.view.visit == visit)
            else {
                return Err(HumanAnswerError::NotFound(
                    "no such human step waiting".into(),
                ));
            };
            if slot.answer.is_some() {
                return Err(HumanAnswerError::Conflict("the step is answered".into()));
            }
            let answer =
                check_human_answer(&slot.view.spec, body).map_err(HumanAnswerError::Invalid)?;
            slot.answer = Some(answer.clone());
            (answer, slot.wake.clone(), slot.emit.clone())
        };
        wake.notify_one();
        emit(AgentEvent::HumanAnswered {
            node_id: node_id.to_string(),
            visit,
            decision: answer.decision.clone(),
        });
        Ok(answer)
    }

    /// Give back a human step that was waiting when an earlier run ended (a resume): see
    /// [`HumanStepRecord`]. Taken by the step's visit in the next run on this control.
    pub fn restore(&self, record: HumanStepRecord) {
        let mut s = self.0.lock().unwrap();
        s.restored
            .retain(|r| !(r.node_id == record.node_id && r.visit == record.visit));
        s.restored.push(record);
    }

    fn attach(&self, node_id: &str, control: RunControl) -> Attached {
        let mut s = self.0.lock().unwrap();
        s.seq += 1;
        let id = s.seq;
        s.visits.push((id, node_id.to_string(), control));
        Attached(self.clone(), id)
    }
}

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
    pick_route_on(node, text, &RouteParts::of(agent), cancel, input, emit).await
}

/// What a route call is made with: a config, its resolved form, the model asked and what was
/// learnt about its stages' reasoning (a node's agent's, or a run's for a node that ran on a
/// subagent worker).
pub(crate) struct RouteParts {
    pub config: Arc<AgentConfig>,
    pub r: Arc<crate::config::ResolvedConfig>,
    pub model: Arc<dyn crate::llm::model::LanguageModel>,
    pub reasoning: Arc<std::sync::Mutex<std::collections::HashSet<Stage>>>,
}

impl RouteParts {
    pub(crate) fn of(agent: &Agent) -> Self {
        let (config, r, model, reasoning) = agent.route_parts();
        RouteParts {
            config,
            r,
            model,
            reasoning,
        }
    }
}

/// [`pick_pipeline_route`] on the parts it is made with.
pub(crate) async fn pick_route_on(
    node: &Value,
    text: &str,
    parts: &RouteParts,
    cancel: &CancellationToken,
    input: Option<&PipelineNodeInput>,
    emit: Option<&(dyn Fn(AgentEvent) + Send + Sync)>,
) -> Result<PipelineRouteResult> {
    let labels = labels_of(node);
    if labels.is_empty() {
        return Ok(PipelineRouteResult::default());
    }
    let quick =
        pick_route_with_decision_model(node, text, &parts.config, cancel, input, emit).await?;
    if let Some(quick) = quick {
        if quick.route.is_some() {
            return Ok(quick);
        }
        let mut slow = pick_route_with_model(node, text, parts, cancel, input).await?;
        let mut usage = quick.usage;
        usage.add(&slow.usage);
        slow.usage = usage;
        return Ok(slow);
    }
    pick_route_with_model(node, text, parts, cancel, input).await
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
    parts: &RouteParts,
    cancel: &CancellationToken,
    input: Option<&PipelineNodeInput>,
) -> Result<PipelineRouteResult> {
    let labels = labels_of(node);
    let (config, r, model, reasoning) = (&parts.config, &parts.r, &parts.model, &parts.reasoning);
    let window = r.compaction.context_window_tokens;
    // The node's thinking governs its route call too (the replanner stage).
    let thinking = resolve_thinking(thinking_for(
        Stage::Replanner,
        config.thinking.as_ref(),
        &config.stage_thinking,
    ));
    let call = || {
        let cap = stage_output_cap(config, Stage::Replanner, window, &reasoning.lock().unwrap());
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
        match generate_structured(&**model, &call(), &schema, "route").await {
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
                let cap =
                    stage_output_cap(config, Stage::Replanner, window, &reasoning.lock().unwrap());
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
    match generate_text(&**model, &call()).await {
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
    /// Asked before every visit (a pause between steps; its text is the visit's note).
    pub before_node: Option<PipelineBeforeNode>,
    /// Messages to the node agents at work in this run (`create_pipeline_control`).
    pub control: Option<PipelineControl>,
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

    async fn ask(
        agent: &Agent,
        request: &str,
        ctx: &PipelineNodeContext,
        control: Option<&RunControl>,
    ) -> Result<RunResult> {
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
                    control: control.cloned(),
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
        self.run_with(node, input, ctx, None).await
    }
}

impl AgentNodes {
    /// One visit, its agent's run under `control` when the pipeline's run has one.
    async fn run_with(
        &self,
        node: &Value,
        input: PipelineNodeInput,
        ctx: PipelineNodeContext,
        control: Option<&RunControl>,
    ) -> Result<PipelineNodeOutput> {
        let agent = self.agent_of(node).await?;
        let request = render_pipeline_node_input(&input);
        let first = Self::ask(&agent, &request, &ctx, control).await?;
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
                    control,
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
    /// The agents' runner, when the nodes are this crate's agents (not the host's `run_node`).
    agents: Option<Arc<AgentNodes>>,
    /// Whether a node is a human step.
    human: bool,
}

/// One visit of a run with `before_node` or a `control`: the pause before it, its note under the
/// request, then the node - with a control of its own the run's control reaches while it works.
struct Visits {
    runner: Arc<dyn PipelineNodeRunner>,
    agents: Option<Arc<AgentNodes>>,
    before_node: Option<PipelineBeforeNode>,
    control: Option<PipelineControl>,
}

#[async_trait]
impl PipelineNodeRunner for Visits {
    async fn run_node(
        &self,
        node: &Value,
        mut input: PipelineNodeInput,
        ctx: PipelineNodeContext,
    ) -> Result<PipelineNodeOutput> {
        let node_id = str_of(node, "id").unwrap_or_default().to_string();
        if let Some(before) = &self.before_node {
            if ctx.cancel.is_cancelled() {
                return Err(Error::aborted());
            }
            let asked = before(
                PipelineVisitStart {
                    node_id: node_id.clone(),
                    visit: input.visit,
                },
                ctx.cancel.clone(),
            );
            let note = tokio::select! {
                biased;
                _ = ctx.cancel.cancelled() => return Err(Error::aborted()),
                note = asked => note?,
            };
            if let Some(note) = note.filter(|n| !n.trim().is_empty()) {
                input.request = with_pipeline_note(&input.request, &note);
            }
        }
        if is_human_node(node) {
            return self.human_visit(node, input, ctx).await;
        }
        match (&self.agents, &self.control) {
            (Some(agents), Some(port)) => {
                let control = create_run_control();
                let _attached = port.attach(&node_id, control.clone());
                agents.run_with(node, input, ctx, Some(&control)).await
            }
            _ => self.runner.run_node(node, input, ctx).await,
        }
    }
}

impl Visits {
    /// A human step: the visit waits for a person's answer through the run's control (or its
    /// timeout, or the run's cancel), then hands on what the answer comes to. Never an agent, never
    /// the host's runner.
    async fn human_visit(
        &self,
        node: &Value,
        input: PipelineNodeInput,
        ctx: PipelineNodeContext,
    ) -> Result<PipelineNodeOutput> {
        let node_id = str_of(node, "id").unwrap_or_default().to_string();
        let spec = human_spec_of(node).map_err(Error::msg)?;
        let Some(control) = &self.control else {
            return Err(Error::msg(format!(
                "node \"{node_id}\" is a human step, but this run has no way to ask a person: give the run a PipelineControl (PipelineRunOptions::control)"
            )));
        };
        let routes = labels_of(node);
        let context = if input.from.is_empty() {
            input.request.clone()
        } else {
            render_pipeline_node_input(&input)
        };
        let context = crate::util::take16(&context, HUMAN_LIMITS.context_chars).to_string();
        let asked_at = now_ms();
        let wake = Arc::new(tokio::sync::Notify::new());
        let (id, deadline, restored_answer) = {
            let mut s = control.0.lock().unwrap();
            let restored = s
                .restored
                .iter()
                .position(|r| r.node_id == node_id && r.visit == input.visit)
                .map(|at| s.restored.remove(at));
            let deadline = restored
                .as_ref()
                .map_or(asked_at + i64::from(spec.timeout_minutes) * 60_000, |r| {
                    r.deadline
                });
            // An answer that came while nothing ran is checked like a live one.
            let answer = restored
                .and_then(|r| r.answer)
                .and_then(|body| check_human_answer(&spec, &body).ok());
            s.seq += 1;
            let id = s.seq;
            s.human.push(HumanSlot {
                id,
                view: HumanStepView {
                    node_id: node_id.clone(),
                    visit: input.visit,
                    spec: spec.clone(),
                    routes: routes.clone(),
                    context: context.clone(),
                    asked_at,
                    deadline,
                },
                answer: answer.clone(),
                wake: wake.clone(),
                emit: ctx.emit.clone(),
            });
            (id, deadline, answer)
        };
        let _asked = Asked(control.clone(), id);
        if restored_answer.is_none() {
            (ctx.emit)(AgentEvent::HumanWaiting {
                node_id: node_id.clone(),
                visit: input.visit,
                kind: spec.kind.clone(),
                prompt: spec.prompt.clone(),
                deadline,
            });
        }
        let answered = |control: &PipelineControl| -> Option<HumanAnswer> {
            let s = control.0.lock().unwrap();
            s.human.iter().find(|h| h.id == id)?.answer.clone()
        };
        let answer = loop {
            if let Some(answer) = answered(control) {
                break Some(answer);
            }
            let left = deadline.saturating_sub(now_ms()).max(0) as u64;
            tokio::select! {
                biased;
                _ = ctx.cancel.cancelled() => return Err(Error::aborted()),
                _ = wake.notified() => {}
                _ = tokio::time::sleep(std::time::Duration::from_millis(left)) => {
                    // The deadline passed: an answer that raced it still counts.
                    if let Some(answer) = answered(control) {
                        break Some(answer);
                    }
                    (ctx.emit)(AgentEvent::HumanTimeout {
                        node_id: node_id.clone(),
                        visit: input.visit,
                    });
                    break None;
                }
            }
        };
        match human_outcome_of(&spec, &routes, &context, answer.as_ref()) {
            HumanOutcome::Done { text, route } => Ok(PipelineNodeOutput {
                text,
                route,
                ..Default::default()
            }),
            HumanOutcome::Fail { error } => Err(Error::msg(error)),
        }
    }
}

impl Pipeline {
    /// The definition, normalized.
    pub fn definition(&self) -> &Value {
        &self.plan.definition
    }

    /// Close the nodes' agents (`close`): each is created on its node's first visit and kept
    /// until here - its MCP servers connected. A later run creates them again.
    pub async fn close(&self) {
        let Some(nodes) = &self.agents else { return };
        let open: Vec<Agent> = nodes
            .agents
            .lock()
            .unwrap()
            .drain()
            .map(|(_, a)| a)
            .collect();
        futures::future::join_all(open.iter().map(Agent::close)).await;
    }

    /// Run the graph on `input`. A cancelled run ends with what it has and
    /// `stopped_by: "aborted"`; a node that fails is [`PipelineError::Node`].
    pub async fn run(
        &self,
        input: &str,
        options: PipelineRunOptions,
    ) -> std::result::Result<PipelineResult, PipelineError> {
        let runner: Arc<dyn PipelineNodeRunner> =
            if options.before_node.is_some() || options.control.is_some() || self.human {
                Arc::new(Visits {
                    runner: self.runner.clone(),
                    agents: self.agents.clone(),
                    before_node: options.before_node,
                    control: options.control,
                })
            } else {
                self.runner.clone()
            };
        run_pipeline_graph(
            self.plan.clone(),
            runner,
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
    // A human step's spec is checked here, before any run (and again at each visit).
    let mut human = false;
    for node in plan.definition["nodes"].as_array().into_iter().flatten() {
        if is_human_node(node) {
            human_spec_of(node).map_err(Error::Config)?;
            human = true;
        }
    }
    let mut agents: Option<Arc<AgentNodes>> = None;
    let runner: Arc<dyn PipelineNodeRunner> = match (options.run_node, options.resolve_node) {
        (Some(own), _) => own,
        (None, Some(resolve)) => {
            let nodes = Arc::new(AgentNodes {
                resolve,
                check: options.check_node,
                retries: options.check_retries.unwrap_or(1).min(5),
                agents: Mutex::default(),
            });
            agents = Some(nodes.clone());
            nodes
        }
        (None, None) => {
            return Err(Error::Config(
                "createPipeline needs `resolveNode` (or `runNode`)".into(),
            ));
        }
    };
    Ok(Pipeline {
        plan: Arc::new(plan),
        runner,
        agents,
        human,
    })
}

/// The last word on a node's config (`configure`): the place to read `node.settings`, which is
/// never applied by itself (it comes from the definition, and a definition is not trusted).
pub type ConfigureNode = Arc<dyn Fn(AgentConfig, &Value) -> Result<AgentConfig> + Send + Sync>;

/// The registries [`node_resolver`] looks a node's names up in. A name that is not registered
/// fails the node: a definition cannot reach anything the host did not put here.
#[derive(Clone)]
pub struct NodeResolverOptions {
    /// What every node starts from.
    pub base: AgentConfig,
    /// A node's `model` by name.
    pub models: HashMap<String, ModelRef>,
    /// A node's `tools` groups by name.
    pub tools: HashMap<String, ToolSet>,
    /// A node's `skills` by name (a named skill replaces a base skill of the same name).
    pub skills: HashMap<String, crate::skills::Skill>,
    /// A node's `mcpServers` by name: connected by the node's agent (`create_agent`) and closed
    /// with it (`Pipeline::close`).
    pub mcp_servers: HashMap<String, crate::mcp::McpServerConfig>,
    pub configure: Option<ConfigureNode>,
}

impl NodeResolverOptions {
    /// Registries that are empty: every node is `base` (plus its instructions).
    pub fn new(base: AgentConfig) -> Self {
        NodeResolverOptions {
            base,
            models: HashMap::new(),
            tools: HashMap::new(),
            skills: HashMap::new(),
            mcp_servers: HashMap::new(),
            configure: None,
        }
    }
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

/// A `resolve_node` over registries (`nodeResolver`): a node's `model`, `tools`, `skills` and
/// `mcpServers` names are looked up and added to `base`; `configure` has the last word.
pub fn node_resolver(options: NodeResolverOptions) -> ResolveNode {
    Arc::new(move |node: &Value| {
        let mut config = options.base.clone();
        if let Some(model) = str_of(node, "model") {
            let found = options
                .models
                .get(model)
                .ok_or_else(|| unknown(node, "model", model, options.models.keys().collect()))?;
            // Another model: the base's per-stage overrides - and its executor tiers - were
            // written for the base model.
            config.model = found.clone();
            config.planner = None;
            config.synthesizer = None;
            config.executor_tiers = None;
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
        let names = |key: &str| -> Vec<String> {
            node.get(key)
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .map(crate::util::value_text)
                .collect()
        };
        let skill_keys = names("skills");
        if !skill_keys.is_empty() {
            let mut named = vec![];
            for key in &skill_keys {
                let skill = options
                    .skills
                    .get(key)
                    .ok_or_else(|| unknown(node, "skill", key, options.skills.keys().collect()))?;
                named.push(skill.clone());
            }
            config
                .skills
                .retain(|s| !named.iter().any(|n| n.name == s.name));
            config.skills.extend(named);
        }
        for key in names("mcpServers") {
            let server = options.mcp_servers.get(&key).ok_or_else(|| {
                unknown(
                    node,
                    "MCP server",
                    &key,
                    options.mcp_servers.keys().collect(),
                )
            })?;
            config.mcp_servers.insert(key, server.clone());
        }
        // A node keeps its own conversation across visits; two nodes must not share one.
        if config.memory.is_some() {
            config.session_id = Some(format!(
                "{}:{}",
                config.session_id.as_deref().unwrap_or("default"),
                str_of(node, "id").unwrap_or_default()
            ));
        }
        match &options.configure {
            Some(configure) => configure(config, node),
            None => Ok(config),
        }
    })
}
