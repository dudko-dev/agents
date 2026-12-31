//! The four stages and triage: one model call (or one tool loop) each.

use super::context::{
    RunCtx, context_overflow_of, stage_call, text_seen, usage_of_error, with_cap_hint,
    with_reasoning_room,
};
use crate::config::ToolSelectionStrategy;
use crate::decision::{
    DecisionOption, DecisionQuestion, ask_decision_model, decision_event_of, decision_usage_of,
    replan_decision_question,
};
use crate::error::{Error, Result};
use crate::events::AgentEvent;
use crate::llm::context_editing::ToolResultClearing;
use crate::llm::generate::{
    Streaming, generate_structured, generate_structured_seen, generate_text, stream_retrying,
};
use crate::llm::model::{FinishReason, StreamPart};
use crate::llm::tool_loop::{ToolLoopObserver, ToolLoopOptions, run_tool_loop};
use crate::loop_types::{BLOCKER_TOKEN, Plan, PlanStep, StepResult, ToolCall, Usage};
use crate::memory::store::StoredMessage;
use crate::parse::{
    looks_like_json, parse_plain_text, parse_planner_response, parse_replanner_response,
    split_complexity_tag,
};
use crate::prompts::{
    ExecutorPromptContext, PlannerPromptContext, PromptParts, ReplannerPromptContext,
    SynthesizerPromptContext, sandbox_prompt_note,
};
use crate::texts::{
    ASK_USER__ASK_USER_EXECUTOR_NOTE, ASK_USER__ASK_USER_PLANNER_NOTE,
    DYNAMIC_SHARED__SPAWN_EXECUTOR_NOTE, DYNAMIC_SHARED__SPAWN_PLANNER_NOTE,
    ENGINE__SANDBOX_PLANNER_NOTE, ENGINE__SANDBOX_SYNTHESIZER_NOTE, EXECUTOR__CUT_STEP_NOTE,
    TRIAGE__GRAPH_PROMPT, TRIAGE__PROMPT,
};
use crate::thinking::Stage;
use crate::tiers::{AttemptOutcome, EarlierAttempt, ModelTier, render_earlier_attempts};
use crate::tools::search::FIND_TOOLS_NAME;
use crate::tools::tool::render_catalog;
use crate::util::clip;
use regex::Regex;
use serde_json::{Value, json};
use std::sync::LazyLock;
use std::sync::{Arc, Mutex};

// ── planner ──────────────────────────────────────────────────────────────────────────────────

/// The plan's schema with a `complexity` on every step (executor tiers).
pub(crate) fn tiered_plan_schema() -> Value {
    let mut schema = plan_schema();
    schema["properties"]["steps"]["items"]["properties"]["complexity"] =
        json!({"type": "string", "enum": crate::tiers::STEP_COMPLEXITIES});
    schema
}

pub(crate) fn plan_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "thought": {"type": "string"},
            "steps": {"type": "array", "items": {
                "type": "object",
                "properties": {
                    "description": {"type": "string"},
                    "expectedOutcome": {"type": "string"},
                    "suggestedTools": {"type": "array", "items": {"type": "string"}},
                },
                "required": ["description"],
                "additionalProperties": false,
            }},
            "skills": {"type": "array", "items": {"type": "string"}},
        },
        "required": ["thought", "steps"],
        "additionalProperties": false,
    })
}

pub(crate) fn replan_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "decision": {"type": "string", "enum": ["continue", "revise", "finish"]},
            "reason": {"type": "string"},
            "plan": {"type": "array", "items": {"type": "string"}},
        },
        "required": ["decision", "reason"],
        "additionalProperties": false,
    })
}

pub(crate) struct PlanOutcome {
    pub plan: Plan,
    pub usage: Usage,
    /// Skills the planner picked for the run.
    pub skills: Vec<String>,
    /// Why there is no plan, when the model wrote none.
    pub failed: Option<String>,
}

fn to_steps(ctx: &RunCtx, raw: Vec<Value>, cap: usize) -> Vec<PlanStep> {
    let given: Vec<(String, Value)> = raw
        .into_iter()
        .filter_map(|s| {
            let description = s.get("description")?.as_str()?.trim().to_string();
            (!description.is_empty()).then_some((description, s))
        })
        .collect();
    let cap = cap.max(1);
    if given.len() > cap {
        ctx.warn_event(&format!(
            "[plan] model returned {} steps; truncated to hard cap {cap}",
            given.len()
        ));
    }
    given
        .into_iter()
        .take(cap)
        .enumerate()
        .map(|(i, (description, s))| PlanStep {
            id: format!("s{}", i + 1),
            description,
            expected_outcome: s
                .get("expectedOutcome")
                .and_then(Value::as_str)
                .map(str::to_string),
            suggested_tools: s.get("suggestedTools").and_then(Value::as_array).map(|a| {
                a.iter()
                    .filter_map(Value::as_str)
                    .map(str::to_string)
                    .collect()
            }),
            requires_tools: None,
            complexity: s
                .get("complexity")
                .and_then(Value::as_str)
                .filter(|c| crate::tiers::is_step_complexity(c))
                .map(str::to_string),
            direct: None,
        })
        .collect()
}

fn strings(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default()
}

pub(crate) fn finish(r: FinishReason) -> Option<&'static str> {
    Some(r.as_str())
}

pub(crate) async fn create_plan(ctx: &RunCtx, goal: &str) -> Result<PlanOutcome> {
    let state = ctx.state();
    let cap = ctx.r.max_plan_steps;
    let common = |prompted: bool| {
        let parts = ctx.config.prompts.planner(&PlannerPromptContext {
            goal: goal.to_string(),
            state: state.clone(),
            tool_catalog: ctx.tool_catalog.clone(),
            prompted,
            history: ctx.history.clone(),
            skills: ctx.skills(),
            search_mode: ctx.strategy == ToolSelectionStrategy::Search,
            subagents: ctx
                .subagents
                .then(|| DYNAMIC_SHARED__SPAWN_PLANNER_NOTE.to_string()),
            ask_user: ctx
                .ask_user
                .then(|| ASK_USER__ASK_USER_PLANNER_NOTE.to_string()),
            sandbox: ctx
                .sandbox
                .then(|| ENGINE__SANDBOX_PLANNER_NOTE.to_string()),
            attachments: ctx.attachments_note.clone(),
            page_context: ctx.page_context_text(),
            tiers: ctx.tiers.is_some(),
        });
        (stage_call(ctx, Stage::Planner, &parts.system), parts.prompt)
    };
    let model = &*ctx.planner_model;
    let mut wasted = Usage::default();
    if !ctx.planner_prompted {
        let schema = if ctx.tiers.is_some() {
            tiered_plan_schema()
        } else {
            plan_schema()
        };
        let tried = with_reasoning_room(
            ctx,
            Stage::Planner,
            "plan",
            || async {
                let (call, prompt) = common(false);
                let options = call.generate_seen(ctx, prompt);
                generate_structured_seen(model, &options, &schema, "plan").await
            },
            |r| (finish(r.finish_reason), r.usage),
            &mut wasted,
        )
        .await;
        match tried {
            Ok(result) => {
                let steps = result
                    .object
                    .get("steps")
                    .and_then(Value::as_array)
                    .cloned();
                let mut usage = wasted;
                usage.add(&result.usage);
                return Ok(PlanOutcome {
                    plan: Plan {
                        thought: result.object["thought"].as_str().unwrap_or("").to_string(),
                        steps: to_steps(ctx, steps.unwrap_or_default(), cap),
                    },
                    usage,
                    skills: strings(result.object.get("skills")),
                    failed: None,
                });
            }
            Err(err) => {
                if ctx.aborted() || err.is_abort() {
                    return Err(err);
                }
                let err = context_overflow_of(ctx.image_refusal(err, model), model);
                if matches!(
                    err,
                    Error::ContextWindowExceeded(_) | Error::AttachmentsNotSupported { .. }
                ) {
                    return Err(err);
                }
                wasted.add(&usage_of_error(&err));
                let why = with_cap_hint(ctx, Stage::Planner, err).to_string();
                ctx.warn(&format!(
                    "planner: native structured output failed, salvaging: {why}"
                ));
                ctx.emit(AgentEvent::Retry {
                    phase: "plan".into(),
                    retry: 1,
                    error: why,
                });
            }
        }
    }
    let result = with_reasoning_room(
        ctx,
        Stage::Planner,
        "plan",
        || async {
            let (call, prompt) = common(true);
            text_seen(generate_text(model, &call.generate_seen(ctx, prompt)).await)
        },
        |r| (finish(r.finish_reason), r.usage),
        &mut wasted,
    )
    .await
    .map_err(|e| context_overflow_of(ctx.image_refusal(e, model), model))?;
    let parsed = parse_planner_response(&result.text);
    let cut = result.finish_reason == FinishReason::Length;
    let failed = (parsed.plan.is_empty() && (cut || result.text.trim().is_empty())).then(|| {
        ctx.cap_notice(Stage::Planner, finish(result.finish_reason))
            .unwrap_or_else(|| {
                if cut {
                    "[planner] the model's output was cut off before it wrote a plan".to_string()
                } else {
                    format!(
                        "[planner] the model returned no text (finish reason: {})",
                        result.finish_reason.as_str()
                    )
                }
            })
    });
    let mut usage = wasted;
    usage.add(&result.usage);
    Ok(PlanOutcome {
        plan: Plan {
            thought: parsed.reply,
            steps: to_steps(
                ctx,
                parsed
                    .plan
                    .into_iter()
                    .map(|d| {
                        if ctx.tiers.is_some() {
                            let (description, complexity) = split_complexity_tag(&d);
                            json!({"description": description, "complexity": complexity})
                        } else {
                            json!({"description": d})
                        }
                    })
                    .collect(),
                cap,
            ),
        },
        usage,
        skills: parsed.skills,
        failed,
    })
}

// ── executor ─────────────────────────────────────────────────────────────────────────────────

/// A step's text without the blocker marker, and whether it carried one.
pub fn split_blocker(raw: &str) -> (String, bool) {
    if !raw.contains(BLOCKER_TOKEN) {
        return (raw.trim().to_string(), false);
    }
    (
        raw.split(BLOCKER_TOKEN)
            .collect::<String>()
            .trim()
            .to_string(),
        true,
    )
}

/// The default rule for asking the replanner: the step was blocked, or a tool call failed and no
/// later call of the same tool succeeded.
pub fn should_replan(result: &StepResult) -> bool {
    if result.blocked {
        return true;
    }
    let calls = &result.tool_calls;
    calls.iter().enumerate().any(|(i, c)| {
        !c.ok
            && !calls[i + 1..]
                .iter()
                .any(|later| later.ok && later.name == c.name)
    })
}

fn dedup(names: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for n in names {
        if !out.contains(&n) {
            out.push(n);
        }
    }
    out
}

/// The tools a step starts with; `None` = all of them.
fn active_tool_names(ctx: &RunCtx, step: &PlanStep) -> Option<Vec<String>> {
    let has = |n: &&String| ctx.tools.contains_key(n.as_str());
    let builtins: Vec<String> = ctx.builtins.iter().filter(has).cloned().collect();
    let suggested = step.suggested_tools.clone().unwrap_or_default();
    let known: Vec<String> = suggested.iter().filter(has).cloned().collect();
    let notebook: Vec<String> = ctx.notebook.iter().filter(has).cloned().collect();
    let all = || ctx.tools.keys().cloned().collect::<Vec<_>>();
    match ctx.strategy {
        ToolSelectionStrategy::Search => {
            let found = ctx.shared.discovered.lock().unwrap().clone();
            let recent = found[found.len().saturating_sub(16)..].to_vec();
            Some(dedup(
                builtins
                    .into_iter()
                    .chain(notebook)
                    .chain(known)
                    .chain(recent),
            ))
        }
        ToolSelectionStrategy::PlanNarrowed => {
            if step.direct == Some(true) || (known.is_empty() && !suggested.is_empty()) {
                return Some(all());
            }
            Some(dedup(known.into_iter().chain(builtins).chain(notebook)))
        }
        _ => None,
    }
}

struct StepObserver<'a> {
    ctx: &'a RunCtx,
    step: &'a PlanStep,
    /// [`StepAttempt::calls`].
    calls: Arc<Mutex<Vec<ToolCall>>>,
    /// The stage streams its thoughts (not with `include_thoughts: Some(false)`).
    thoughts: bool,
    /// The id of the call told next (`tool_call_id`).
    next_call: Option<String>,
}

impl ToolLoopObserver for StepObserver<'_> {
    fn text_delta(&mut self, delta: &str) {
        self.ctx.emit(AgentEvent::StepTextDelta {
            step: self.step.clone(),
            delta: delta.into(),
        })
    }
    fn reasoning_delta(&mut self, delta: &str) {
        if !self.thoughts {
            return;
        }
        self.ctx.emit(AgentEvent::StepReasoningDelta {
            step: self.step.clone(),
            delta: delta.into(),
        })
    }
    fn tool_call_id(&mut self, call_id: &str) {
        self.next_call = Some(call_id.to_string()).filter(|id| !id.is_empty());
    }
    fn tool_call(&mut self, name: &str, input: &Value) {
        let call_id = self.next_call.take();
        self.ctx.emit(AgentEvent::StepToolCall {
            step: self.step.clone(),
            name: name.into(),
            input: input.clone(),
            call_id,
        });
    }
    fn tool_settled(&mut self, call: ToolCall) {
        self.calls.lock().unwrap().push(call);
    }
    fn shows_reasoning(&self) -> bool {
        self.thoughts
    }
    fn stream_retry(&mut self, retry: u32, error: &Error) {
        self.ctx.emit(AgentEvent::Retry {
            phase: "execute".into(),
            retry,
            error: error.to_string(),
        });
    }
    fn tool_results_cleared(&mut self, info: &crate::llm::context_editing::ClearedInfo) {
        self.ctx.log(
            "info",
            &format!(
                "[executor] cleared {} stale tool result(s) from the step's context",
                info.cleared
            ),
        );
        self.ctx.emit(AgentEvent::ContextCompacted {
            scope: "tool-results".into(),
            before_tokens: info.before_tokens,
            after_tokens: info.after_tokens,
            fallback: false,
        });
    }
    fn tool_result(&mut self, name: &str, output: &Value, ok: bool) {
        let call_id = self.next_call.take();
        self.ctx.emit(AgentEvent::StepToolResult {
            step: self.step.clone(),
            name: name.into(),
            output: output.clone(),
            ok,
            call_id,
        })
    }
}

pub(crate) struct StepOutcome {
    pub result: StepResult,
    pub usage: Usage,
    /// What the escalation rule reads.
    pub outcome: AttemptOutcome,
}

/// One attempt at a step on a given tier.
#[derive(Default)]
pub(crate) struct StepAttempt {
    pub tier: Option<ModelTier>,
    pub earlier: Vec<EarlierAttempt>,
    /// The attempt's calls, each as it ends: what is left of it when it fails.
    pub calls: Arc<Mutex<Vec<ToolCall>>>,
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn execute_step(
    base: &RunCtx,
    goal: &str,
    step: &PlanStep,
    index: usize,
    total: usize,
    done: &[String],
    over_budget: &(dyn Fn(&Usage) -> bool + Send + Sync),
    attempt: StepAttempt,
) -> Result<StepOutcome> {
    let tiered = attempt.tier.and_then(|t| base.for_tier(t));
    let ctx = tiered.as_ref().unwrap_or(base);
    let direct = step.direct == Some(true);
    *ctx.shared.step.lock().unwrap() = Some(step.clone());
    let initial = active_tool_names(ctx, step);
    let search = ctx.strategy == ToolSelectionStrategy::Search;
    let offered: Vec<String> = initial
        .clone()
        .unwrap_or_else(|| ctx.tools.keys().cloned().collect());
    let tool_catalog = render_catalog(
        offered
            .iter()
            .filter_map(|n| ctx.tools.get_key_value(n.as_str())),
    );
    let parts = ctx.config.prompts.executor(&ExecutorPromptContext {
        goal: goal.to_string(),
        state: ctx.state(),
        step: step.description.clone(),
        direct,
        history: if direct { ctx.history.clone() } else { vec![] },
        index,
        total,
        tool_catalog,
        done: done.to_vec(),
        prompted: ctx.executor_prompted,
        skills: ctx.skills(),
        active_skills: (ctx.active_skills)(),
        search_mode: search && ctx.tools.contains_key(FIND_TOOLS_NAME),
        updates: ctx.updates(),
        updates_shared: ctx.updates_shared,
        learning: ctx.learning_nudge,
        learning_fetch: ctx
            .tools
            .contains_key(crate::tools::web_fetch::WEB_FETCH_TOOL),
        subagents: ctx
            .subagents
            .then(|| DYNAMIC_SHARED__SPAWN_EXECUTOR_NOTE.to_string()),
        ask_user: ctx
            .ask_user
            .then(|| ASK_USER__ASK_USER_EXECUTOR_NOTE.to_string()),
        sandbox: ctx.sandbox.then(|| sandbox_prompt_note(ctx.sandbox_files)),
        attachments: ctx.attachments_note.clone(),
        page_context: ctx.page_context_text(),
    });
    let prompt = if attempt.earlier.is_empty() {
        parts.prompt
    } else {
        format!(
            "{}\n\n{}",
            parts.prompt,
            render_earlier_attempts(&attempt.earlier)
        )
    };
    let shared = ctx.shared.clone();
    let active = move || -> Vec<String> {
        let mut names = initial.clone().unwrap_or_default();
        if search {
            names.extend(shared.discovered.lock().unwrap().iter().cloned());
        }
        dedup(names)
    };
    let narrowed = active_tool_names(ctx, step).is_some();
    let model = &*ctx.executor_model;
    // config.input_sanitizer: the input the step's events and trace show. A sanitizer that
    // fails leaves the placeholder, never the raw input (the MCP call is redacted on its own).
    let show_input = ctx.config.input_sanitizer.clone().map(|sanitize| {
        let logger = ctx.clone();
        move |name: &str, input: Value| -> futures::future::BoxFuture<'static, Value> {
            let (sanitize, logger, name) = (sanitize.clone(), logger.clone(), name.to_string());
            Box::pin(async move {
                match sanitize(&name, input).await {
                    Ok(v) => v,
                    Err(e) => {
                        logger.log(
                            "warn",
                            &format!(
                                "[executor] inputSanitizer threw for {name} - {e}; event input redacted"
                            ),
                        );
                        Value::String(crate::config::INPUT_SANITIZER_PLACEHOLDER.into())
                    }
                }
            })
        }
    });
    // media.view_generated: the pictures `generate_image` makes in this step are shown to its
    // model once, when that model reads pictures; the desk closes with the step.
    let desk = PictureDesk::open(ctx, model);
    let mut observer = StepObserver {
        next_call: None,
        ctx,
        step,
        calls: attempt.calls.clone(),
        thoughts: ctx.emits_thoughts(Stage::Executor),
    };
    // The step's time limit runs on the wait clock: time spent waiting for a person is not the
    // model's. One limit for the step, a repeat of its call included.
    let limit = ctx.r.chat_timeout_ms;
    let deadline = async {
        if limit > 0 {
            ctx.shared.clock.sleep(limit).await
        } else {
            futures::future::pending().await
        }
    };
    tokio::pin!(deadline);
    // What a call that was made again cost.
    let mut spent = Usage::default();
    let (looped, finish_reason) = loop {
        // The stage's settings as they are when the call is made.
        let call = stage_call(ctx, Stage::Executor, &parts.system);
        let mut options = ToolLoopOptions::new(prompt.clone(), &ctx.tools);
        options.attachments = ctx.attachments.to_vec();
        options.cache_messages = call.cache_system;
        let clearing = &ctx.r.compaction;
        // Anthropic refuses a conversation whose thinking blocks were edited: with manual
        // thinking on, the results stay as they are.
        if clearing.clear_tool_results_after_tokens > 0
            && !crate::thinking::is_manual_thinking(
                model,
                call.reasoning.as_deref(),
                &call.provider_options,
            )
        {
            options.clear_tool_results = Some(ToolResultClearing {
                trigger_tokens: clearing.clear_tool_results_after_tokens,
                keep: Some(clearing.keep_tool_results),
            });
        }
        options.prompted = ctx.executor_prompted;
        options.system = Some(call.system);
        options.cache_system = call.cache_system;
        options.reasoning = call.reasoning;
        options.provider_options = call.provider_options;
        options.max_output_tokens = call.max_output_tokens;
        options.active_tools = if narrowed { Some(&active) } else { None };
        options.max_steps = ctx.r.max_steps_per_task;
        options.should_stop = Some(over_budget);
        // A message the user sent mid-step reaches the model at the next round.
        options.take_updates = ctx.take_round_updates.as_deref();
        options.updates_shared = ctx.updates_shared;
        options.temperature = ctx.config.temperature;
        options.cancel = ctx.cancel.clone();
        options.max_tool_output_chars = ctx.r.compaction.max_tool_output_chars;
        if let Some(show) = &show_input {
            options.show_input = Some(show);
        }
        if desk.0 {
            options.pictures = Some(ctx.shared.media.clone());
        }
        let looped = tokio::select! {
            r = run_tool_loop(model, options, &mut observer) => r,
            _ = &mut deadline => Err(Error::Timeout(format!("The operation timed out after {limit} ms"))),
        };
        let mut looped =
            looped.map_err(|e| context_overflow_of(ctx.image_refusal(e, model), model))?;
        // A step the output cap cut off is silent otherwise. The notice is read before the
        // stage is marked: afterwards there is no default cap to name.
        let finish_reason = looped.finish_reason.map(FinishReason::as_str);
        let cut = ctx.cap_notice(Stage::Executor, finish_reason);
        if let Some(cut) = &cut {
            ctx.warn(cut);
        }
        // A model seen to reason here (one that thinks by default) has no default cap from the
        // next step on: the rule of a stage that thinks. A step whose tools may have run is not
        // repeated; one the DEFAULT cap cut off before it wrote a word or called a tool did
        // nothing, so it is made once more (`stage_call` leaves the cap out now).
        let silent = looped.text.trim().is_empty() && looped.tool_calls.is_empty();
        let cut_by_default = ctx.cut_while_reasoning(
            Stage::Executor,
            finish_reason,
            &looped.usage,
            silent || looped.reasoned,
        );
        if silent && ctx.makes_again(Stage::Executor, finish_reason, cut_by_default) {
            let why = cut.unwrap_or_else(|| "[executor] the model's output was cut off".into());
            let message = format!(
                "{why} before it wrote anything: repeating the step without the default cap (this stage is not capped for this agent from now on)"
            );
            ctx.warn(&message);
            ctx.emit(AgentEvent::Retry {
                phase: "execute".into(),
                retry: 1,
                error: message,
            });
            spent.add(&looped.usage);
            continue;
        }
        looped.usage.add(&spent);
        break (looped, finish_reason);
    };
    // persistence.journal: a call of the loop's last round waits for a result from outside -
    // the run parks here (no model call came after it to park on).
    if let Some(journal) = &ctx.shared.journal {
        journal.round_end()?;
    }
    let (summary, blocked) = split_blocker(&looped.text);
    let is_cut = finish_reason == Some("length");
    let outcome = AttemptOutcome {
        tool_calls: looped.tool_calls.clone(),
        blocked,
        empty: summary.is_empty(),
        cut: is_cut,
        stopped: looped.stopped_by_budget,
    };
    let said = if !summary.is_empty() {
        summary
    } else if looped.tool_calls.is_empty() {
        "Step produced no output.".to_string()
    } else {
        format!("Executed {} tool call(s).", looped.tool_calls.len())
    };
    Ok(StepOutcome {
        result: StepResult {
            step: step.clone(),
            summary: if is_cut {
                format!("{said}\n{EXECUTOR__CUT_STEP_NOTE}")
            } else {
                said
            },
            tool_calls: looped.tool_calls,
            blocked: blocked || is_cut,
            tier: None,
            model: None,
            escalations: None,
        },
        usage: looped.usage,
        outcome,
    })
}

// ── replanner ────────────────────────────────────────────────────────────────────────────────

pub(crate) struct ReplanOutcome {
    pub decision: String,
    pub reason: String,
    pub plan: Vec<String>,
    pub usage: Usage,
    pub failed: bool,
    pub error: Option<String>,
    /// Set when the decision model decided (the replanner was not called).
    pub confidence: Option<f64>,
}

/// `config.decision_model`, asked before the replanner: "continue or finish?". `None` when it is
/// off, not confident enough, or chose `revise` (a revised plan is text only the replanner
/// writes): the replanner runs as before. `usage` gets what the question cost.
pub(crate) async fn decide_replan_with_decision_model(
    ctx: &RunCtx,
    goal: &str,
    done: &[String],
    remaining: &[String],
    usage: &mut Option<Usage>,
) -> Result<Option<ReplanOutcome>> {
    let Some(model) = ctx.config.decision_model.clone() else {
        return Ok(None);
    };
    let config = ctx.config.decision.as_ref();
    if config.and_then(|c| c.replan) == Some(false) {
        return Ok(None);
    }
    let parts = ctx.config.prompts.replanner(&ReplannerPromptContext {
        goal: goal.to_string(),
        state: ctx.state(),
        done: done.to_vec(),
        remaining: remaining.to_vec(),
        prompted: false,
        active_skills: (ctx.active_skills)(),
        new_updates: 0,
        updates: vec![],
        updates_shared: false,
        answered: false,
        tiers: ctx.tiers.is_some(),
        // As the cores: the decision model's question carries no page context.
        page_context: None,
    });
    let mut outcome = ask_decision_model(
        &*model,
        &replan_decision_question(&parts.prompt),
        config,
        Some(&ctx.cancel),
    )
    .await?;
    *usage = Some(decision_usage_of(&outcome));
    if outcome.accepted && outcome.choice.as_deref() == Some("revise") {
        outcome = outcome.not_accepted("needs-model");
    }
    ctx.emit(decision_event_of("replan", &outcome, Some(&*model)));
    let choice = match outcome.choice.as_deref() {
        Some(c @ ("continue" | "finish")) if outcome.accepted => c.to_string(),
        _ => return Ok(None),
    };
    let confidence = outcome.confidence.unwrap_or(0.0);
    Ok(Some(ReplanOutcome {
        reason: format!("decision model: {choice} (confidence {confidence:.2})"),
        decision: choice,
        plan: vec![],
        usage: Usage::default(),
        failed: false,
        error: None,
        confidence: Some(confidence),
    }))
}

pub(crate) async fn decide_replan(
    ctx: &RunCtx,
    goal: &str,
    done: &[String],
    remaining: &[String],
    new_updates: usize,
    answered: bool,
) -> Result<ReplanOutcome> {
    let state = ctx.state();
    let updates = ctx.updates();
    let common = |prompted: bool| {
        let parts = ctx.config.prompts.replanner(&ReplannerPromptContext {
            goal: goal.to_string(),
            state: state.clone(),
            done: done.to_vec(),
            remaining: remaining.to_vec(),
            prompted,
            active_skills: (ctx.active_skills)(),
            new_updates: if updates.is_empty() { 0 } else { new_updates },
            updates: updates.clone(),
            updates_shared: ctx.updates_shared,
            answered,
            tiers: ctx.tiers.is_some(),
            page_context: ctx.page_context_text(),
        });
        (
            stage_call(ctx, Stage::Replanner, &parts.system),
            parts.prompt,
        )
    };
    let model = &*ctx.replanner_model;
    let mut wasted = Usage::default();
    if !ctx.planner_prompted {
        let schema = replan_schema();
        let tried = with_reasoning_room(
            ctx,
            Stage::Replanner,
            "replan",
            || async {
                let (call, prompt) = common(false);
                let options = call.generate(ctx, prompt);
                generate_structured_seen(model, &options, &schema, "replan").await
            },
            |r| (finish(r.finish_reason), r.usage),
            &mut wasted,
        )
        .await;
        match tried {
            Ok(result) => {
                let mut usage = wasted;
                usage.add(&result.usage);
                return Ok(ReplanOutcome {
                    decision: result.object["decision"]
                        .as_str()
                        .unwrap_or("continue")
                        .to_string(),
                    reason: result.object["reason"].as_str().unwrap_or("").to_string(),
                    plan: strings(result.object.get("plan")),
                    usage,
                    failed: false,
                    error: None,
                    confidence: None,
                });
            }
            Err(err) => {
                if ctx.aborted() || err.is_abort() {
                    return Err(err);
                }
                wasted.add(&usage_of_error(&err));
                let why = with_cap_hint(ctx, Stage::Replanner, err).to_string();
                ctx.warn(&format!(
                    "replanner: native structured output failed, salvaging: {why}"
                ));
                ctx.emit(AgentEvent::Retry {
                    phase: "replan".into(),
                    retry: 1,
                    error: why,
                });
            }
        }
    }
    let result = with_reasoning_room(
        ctx,
        Stage::Replanner,
        "replan",
        || async {
            let (call, prompt) = common(true);
            text_seen(generate_text(model, &call.generate(ctx, prompt)).await)
        },
        |r| (finish(r.finish_reason), r.usage),
        &mut wasted,
    )
    .await;
    match result {
        Ok(result) => {
            let parsed = parse_replanner_response(&result.text);
            let mut usage = wasted;
            usage.add(&result.usage);
            Ok(ReplanOutcome {
                decision: parsed.decision,
                reason: parsed.reason,
                plan: parsed.plan,
                usage,
                failed: false,
                error: None,
                confidence: None,
            })
        }
        Err(err) => {
            if ctx.aborted() || err.is_abort() {
                return Err(err);
            }
            let error = err.to_string();
            wasted.add(&usage_of_error(&err));
            Ok(ReplanOutcome {
                decision: "continue".into(),
                reason: format!("replanner failed: {}", clip(&error, 300)),
                plan: vec![],
                usage: wasted,
                failed: true,
                error: Some(error),
                confidence: None,
            })
        }
    }
}

// ── synthesizer ──────────────────────────────────────────────────────────────────────────────

pub(crate) struct SynthesizedAnswer {
    pub text: String,
    pub usage: Usage,
    /// Why there is no text, when the model wrote none.
    pub empty: Option<String>,
}

static THINK_CLOSE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)</think(?:ing)?>").unwrap());
static THINK_OPEN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^<think(?:ing)?>").unwrap());

struct Streamed {
    text: String,
    usage: Usage,
    finish_reason: Option<&'static str>,
    cut: Option<String>,
    shown: bool,
    /// Reasoning text came back, shown or not.
    reasoned: bool,
}

async fn stream_answer(ctx: &RunCtx, parts: &PromptParts) -> Result<Streamed> {
    let call = stage_call(ctx, Stage::Synthesizer, &parts.system);
    let (mut text, mut shown, mut verdict) = (String::new(), false, 0u8);
    let mut reasoned = false;
    let model = &*ctx.synthesizer_model;
    let thoughts = ctx.emits_thoughts(Stage::Synthesizer);
    // Answers whether anyone was shown the part: until then a failed stream is asked again.
    let mut on = |event: Streaming<'_>| match event {
        Streaming::Retry(retry, error) => {
            (text, verdict) = (String::new(), 0);
            ctx.emit(AgentEvent::Retry {
                phase: "synthesize".into(),
                retry,
                error: error.to_string(),
            });
            false
        }
        Streaming::Part(StreamPart::ReasoningDelta(t)) if !t.is_empty() => {
            reasoned = true;
            if thoughts {
                ctx.emit(AgentEvent::FinalReasoningDelta { delta: t.clone() });
            }
            thoughts
        }
        Streaming::Part(StreamPart::TextDelta(delta)) => {
            text.push_str(delta);
            if verdict == 0 {
                let lead = text.trim_start();
                if lead.is_empty() {
                    return false;
                }
                let close = THINK_CLOSE.find(&text);
                if THINK_OPEN.is_match(lead) && close.is_none() {
                    return false;
                }
                let visible = match close {
                    Some(m) => text[m.end()..].trim_start(),
                    None => text.as_str(),
                };
                if visible.is_empty() {
                    return false;
                }
                verdict = if looks_like_json(visible) { 2 } else { 1 };
                if verdict == 1 {
                    shown = true;
                    ctx.emit(AgentEvent::FinalTextDelta {
                        delta: visible.to_string(),
                    });
                }
                verdict == 1
            } else if verdict == 1 && !delta.is_empty() {
                shown = true;
                ctx.emit(AgentEvent::FinalTextDelta {
                    delta: delta.clone(),
                });
                true
            } else {
                false
            }
        }
        _ => false,
    };
    let result = stream_retrying(
        model,
        &call.generate_seen(ctx, parts.prompt.clone()),
        &mut on,
    )
    .await
    .map_err(|e| context_overflow_of(ctx.image_refusal(e, model), model))?;
    let finish_reason = finish(result.finish_reason);
    Ok(Streamed {
        text,
        usage: result.usage,
        finish_reason,
        cut: ctx.cap_notice(Stage::Synthesizer, finish_reason),
        shown,
        reasoned,
    })
}

pub(crate) async fn synthesize_answer(
    ctx: &RunCtx,
    goal: &str,
    done: &[String],
    findings: &[String],
    direct: bool,
    effects: Option<&str>,
) -> Result<SynthesizedAnswer> {
    let parts = ctx.config.prompts.synthesizer(&SynthesizerPromptContext {
        goal: goal.to_string(),
        state: ctx.state(),
        done: done.to_vec(),
        findings: findings.to_vec(),
        active_skills: (ctx.active_skills)(),
        updates: ctx.updates(),
        updates_shared: ctx.updates_shared,
        direct,
        history: if direct { ctx.history.clone() } else { vec![] },
        effects: effects.map(str::to_string),
        sandbox: ctx
            .sandbox
            .then(|| ENGINE__SANDBOX_SYNTHESIZER_NOTE.to_string()),
        attachments: ctx.attachments_note.clone(),
        page_context: ctx.page_context_text(),
    });
    let first = stream_answer(ctx, &parts).await?;
    let mut usage = first.usage;
    let mut last = first;
    // Nothing shown counts as reasoned: the cap was spent before the answer began.
    if ctx.cut_while_reasoning(
        Stage::Synthesizer,
        last.finish_reason,
        &last.usage,
        last.reasoned || !last.shown,
    ) && !last.shown
    {
        let message = format!(
            "{} - the model spent {} of them reasoning: repeating the call without the default cap (this stage is not capped for this agent from now on)",
            last.cut
                .clone()
                .unwrap_or_else(|| "[synthesizer] the model's output was cut off".into()),
            last.usage.reasoning_tokens
        );
        ctx.warn(&message);
        ctx.emit(AgentEvent::Retry {
            phase: "synthesize".into(),
            retry: 1,
            error: message,
        });
        last = stream_answer(ctx, &parts).await?;
        usage.add(&last.usage);
    } else if let Some(cut) = &last.cut {
        ctx.warn(cut);
    }
    let text = parse_plain_text(&last.text);
    let empty = text.is_empty().then(|| {
        last.cut.clone().unwrap_or_else(|| {
            format!(
                "[synthesizer] the model returned no text (finish reason: {})",
                last.finish_reason.unwrap_or("unknown")
            )
        })
    });
    Ok(SynthesizedAnswer { text, usage, empty })
}

// ── triage ───────────────────────────────────────────────────────────────────────────────────

pub(crate) struct TriageOutcome {
    pub planning: bool,
    pub reason: String,
    pub by: &'static str,
    /// `mode: Auto` only: `orchestrator` (a graph of agents; then `planning` is true).
    pub mode: Option<&'static str>,
    pub usage: Usage,
    /// What the decision model's call cost, when it was asked.
    pub decision_usage: Option<Usage>,
}

fn triage_options(graph: bool) -> Vec<DecisionOption> {
    let mut options = vec![
        DecisionOption::new(
            "direct",
            Some(
                "One piece of work: a question to answer, a lookup, a greeting, or one action - at most a few tool calls in a row, with nothing to lay out in advance.",
            ),
        ),
        DecisionOption::new(
            "plan",
            Some(
                "Several distinct pieces of work, or work whose parts depend on each other: it needs a plan of steps before it starts.",
            ),
        ),
    ];
    if graph {
        options.push(DecisionOption::new(
            "graph",
            Some(
                "Work for SEVERAL agents: parts that run in parallel, work that is checked by a reviewer and sent back for changes, or parts that need different tools or models - a graph of agents.",
            ),
        ));
    }
    options
}

/// The triage's closed question, for `config.decision_model`.
fn triage_question(context: &str, graph: bool) -> DecisionQuestion {
    DecisionQuestion {
        id: "triage".into(),
        prompt: if graph {
            TRIAGE__GRAPH_PROMPT
        } else {
            TRIAGE__PROMPT
        }
        .to_string(),
        options: triage_options(graph),
        context: Some(context.to_string()),
    }
}

static WS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s+").unwrap());
static ROUTE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\b(direct|plan)\b").unwrap());
static GRAPH_ROUTE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\b(direct|plan|graph)\b").unwrap());

fn triage_system(prompted: bool, graph: bool) -> String {
    if graph {
        let mut s = format!(
            "You are the Triage of an agent. You do not answer the request and you call no tools: you only decide how it will be carried out.\n{TRIAGE__GRAPH_PROMPT}\n- \"direct\": One piece of work: a question to answer, a lookup, a greeting, or one action - at most a few tool calls in a row, with nothing to lay out in advance.\n- \"plan\": Several distinct pieces of work, or work whose parts depend on each other: it needs a plan of steps before it starts.\n- \"graph\": Work for SEVERAL agents: parts that run in parallel, work that is checked by a reviewer and sent back for changes, or parts that need different tools or models - a graph of agents.\nA graph costs more than a plan: choose it only when the work really splits into parts for different agents, or needs a reviewer. When in doubt between \"plan\" and \"graph\", answer \"plan\"."
        );
        if prompted {
            s.push_str("\nAnswer with ONE word and nothing else: direct, plan or graph.");
        }
        return s;
    }
    let mut s = format!(
        "You are the Triage of an agent. You do not answer the request and you call no tools: you only decide how it will be carried out.\n{TRIAGE__PROMPT}\n- \"direct\": One piece of work: a question to answer, a lookup, a greeting, or one action - at most a few tool calls in a row, with nothing to lay out in advance.\n- \"plan\": Several distinct pieces of work, or work whose parts depend on each other: it needs a plan of steps before it starts.\nWhen in doubt, answer \"plan\"."
    );
    if prompted {
        s.push_str("\nAnswer with ONE word and nothing else: direct or plan.");
    }
    s
}

/// `planning: auto`: one cheap call decides whether the request needs a plan. Any failure means
/// "plan" - the safe side.
pub(crate) async fn triage(
    ctx: &RunCtx,
    goal: &str,
    history: &[StoredMessage],
    tool_names: &[String],
    graph: bool,
) -> Result<TriageOutcome> {
    let turns: Vec<String> = history
        .iter()
        .filter(|m| m.role != "system")
        .collect::<Vec<_>>()
        .iter()
        .rev()
        .take(4)
        .rev()
        .map(|m| {
            format!(
                "{}: {}",
                m.role,
                clip(WS.replace_all(&m.content, " ").trim(), 400)
            )
        })
        .collect();
    let mut blocks = vec![];
    if !turns.is_empty() {
        blocks.push(format!(
            "Earlier in the conversation:\n{}",
            turns.join("\n")
        ));
    }
    if !tool_names.is_empty() {
        let shown: Vec<&str> = tool_names.iter().take(40).map(String::as_str).collect();
        let more = if tool_names.len() > 40 {
            format!(", and {} more", tool_names.len() - 40)
        } else {
            String::new()
        };
        blocks.push(format!("Tools the agent has: {}{more}", shown.join(", ")));
    }
    blocks.push(format!("The request:\n{}", clip(goal, 4000)));
    let prompt = blocks.join("\n\n");
    // `config.decision_model` first: a closed question. Anything but a confident, valid answer
    // leaves the decision to the language model below.
    let mut decision_usage = None;
    let decider = ctx.config.decision_model.clone();
    let decision_config = ctx.config.decision.as_ref();
    if let Some(decider) = decider
        && decision_config.and_then(|c| c.triage) != Some(false)
    {
        let outcome = ask_decision_model(
            &*decider,
            &triage_question(&prompt, graph),
            decision_config,
            Some(&ctx.cancel),
        )
        .await?;
        decision_usage = Some(decision_usage_of(&outcome));
        ctx.emit(decision_event_of("triage", &outcome, Some(&*decider)));
        let choice = outcome.choice.as_deref().unwrap_or("");
        if outcome.accepted
            && (choice == "direct" || choice == "plan" || (graph && choice == "graph"))
        {
            let to_graph = choice == "graph";
            return Ok(TriageOutcome {
                planning: to_graph || choice == "plan",
                reason: format!(
                    "decision model: {choice} (confidence {:.2})",
                    outcome.confidence.unwrap_or(0.0)
                ),
                by: "decision-model",
                mode: to_graph.then_some("orchestrator"),
                usage: Usage::default(),
                decision_usage,
            });
        }
    }
    // The light tier when `executor_tiers` names one, else the planner's model.
    let light = ctx
        .tiers
        .as_ref()
        .and_then(|t| t.by_tier.get(&ModelTier::Light));
    let model = light.map_or(&*ctx.planner_model, |t| &*t.model);
    let prompted = light.map_or(ctx.planner_prompted, |t| t.prompted);
    let call = stage_call(ctx, Stage::Planner, &triage_system(prompted, graph));
    let options = call.generate(ctx, prompt);
    let decided: Result<(String, String, Usage)> = if prompted {
        generate_text(model, &options).await.and_then(|r| {
            let word = if graph { &GRAPH_ROUTE } else { &ROUTE }
                .find(&r.text)
                .map(|m| m.as_str().to_lowercase())
                .ok_or_else(|| Error::msg("the model named no route"))?;
            let reason = format!("the model answered \"{word}\"");
            Ok((word, reason, r.usage))
        })
    } else {
        let schema = json!({
            "type": "object",
            "properties": {
                "route": if graph {
                    json!({"type": "string", "enum": ["direct", "plan", "graph"], "description": "direct = one piece of work; plan = needs a plan; graph = work for several agents"})
                } else {
                    json!({"type": "string", "enum": ["direct", "plan"], "description": "direct = one piece of work; plan = needs a plan"})
                },
                "reason": {"type": "string", "description": "One short sentence"},
            },
            "required": ["route", "reason"],
            "additionalProperties": false,
        });
        generate_structured(model, &options, &schema, "triage")
            .await
            .map(|r| {
                (
                    r.object["route"].as_str().unwrap_or("").to_string(),
                    r.object["reason"].as_str().unwrap_or("").to_string(),
                    r.usage,
                )
            })
    };
    match decided {
        Ok((choice, reason, usage)) => {
            let graph = graph && choice == "graph";
            Ok(TriageOutcome {
                planning: graph || choice == "plan",
                reason,
                by: "model",
                mode: graph.then_some("orchestrator"),
                usage,
                decision_usage,
            })
        }
        Err(err) => {
            if ctx.aborted() || err.is_abort() {
                return Err(err);
            }
            let why = clip(&err.to_string(), 300);
            ctx.warn_event(&format!(
                "[triage] could not decide whether the request needs a plan, planning it: {why}"
            ));
            Ok(TriageOutcome {
                planning: true,
                reason: format!("could not decide: {why}"),
                by: "fallback",
                mode: None,
                usage: usage_of_error(&err),
                decision_usage,
            })
        }
    }
}

/// One step's picture desk (`media.view_generated`): open while the step runs on a model that
/// sees the pictures `generate_image` makes, closed (and emptied) when the step ends.
struct PictureDesk<'a>(bool, &'a RunCtx);

impl<'a> PictureDesk<'a> {
    fn open(ctx: &'a RunCtx, model: &dyn crate::LanguageModel) -> Self {
        let setting = ctx.config.media.as_ref().map(|m| m.view_generated);
        let open = match setting {
            Some(setting) if ctx.tools.contains_key(crate::media::GENERATE_IMAGE_TOOL) => {
                crate::media::views_generated_pictures(
                    model.provider(),
                    setting,
                    Some(crate::media::reads_pictures_by_name(
                        model.provider(),
                        model.model_id(),
                    )),
                )
            }
            _ => false,
        };
        let mut desk = ctx
            .shared
            .media
            .pictures
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        desk.close();
        desk.open = open;
        Self(open, ctx)
    }
}

impl Drop for PictureDesk<'_> {
    fn drop(&mut self) {
        self.1
            .shared
            .media
            .pictures
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .close();
    }
}
