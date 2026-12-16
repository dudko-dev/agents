//! `config.decision_model` (`decision.ts`, from the Dart port's `decision.dart`): a small, fast
//! model that does not write text - it answers a closed question with one of the options and a
//! probability. The agent asks it where an ordinary model call only picks from a list: the
//! replanner's continue / finish, the triage (`planning: auto`) and a pipeline node's route. Everything it says passes
//! [`ask_decision_model`]: below the threshold, on an error, on a timeout, or when the answer is
//! not one of the options, the ordinary model call runs exactly as it does without this feature.
//!
//! NEVER a security control. It is not consulted for tool approval or for anything that lets the
//! model do more: those stay in code. A wrong answer here costs a step, not a breach.

use crate::error::{Error, Result};
use crate::events::AgentEvent;
use crate::loop_types::Usage;
use serde_json::Value;
use std::time::{Duration, Instant};
use tokio_util::sync::CancellationToken;

/// One option of a question.
#[derive(Debug, Clone, PartialEq)]
pub struct DecisionOption {
    /// What the model answers with. Unique within a question.
    pub id: String,
    /// When this option applies. Without one the option is judged by its id alone.
    pub description: Option<String>,
}

impl DecisionOption {
    pub fn new(id: impl Into<String>, description: Option<&str>) -> Self {
        DecisionOption {
            id: id.into(),
            description: description.map(str::to_string),
        }
    }
}

/// A closed question.
#[derive(Debug, Clone, PartialEq)]
pub struct DecisionQuestion {
    /// Names the question in events (`replan`, `route`, `triage`).
    pub id: String,
    pub prompt: String,
    pub options: Vec<DecisionOption>,
    /// What the question is about: the text the ordinary model call would have been given.
    pub context: Option<String>,
}

/// The tokens an API says it billed, when it says. Never estimated.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct DecisionUsage {
    pub input_tokens: Option<u64>,
    pub output_tokens: Option<u64>,
}

/// What a decision model answers. `choice` and `confidence` are taken as they come (a JSON
/// value): [`ask_decision_model`] judges them.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct DecisionAnswer {
    /// One of the question's option ids, exactly.
    pub choice: Value,
    /// The probability that `choice` is right, 0..1.
    pub confidence: Value,
    pub usage: Option<DecisionUsage>,
}

/// The whole interface (`IDecisionModel`): questions in, a choice with a probability out. The
/// token is cancelled when the run stops or the decision's time is up.
#[async_trait::async_trait]
pub trait DecisionModel: Send + Sync {
    /// For events and logs.
    fn name(&self) -> Option<String> {
        None
    }
    async fn decide(
        &self,
        question: &DecisionQuestion,
        cancel: CancellationToken,
    ) -> Result<DecisionAnswer>;
}

type DecideFn = dyn Fn(
        DecisionQuestion,
        CancellationToken,
    ) -> futures::future::BoxFuture<'static, Result<DecisionAnswer>>
    + Send
    + Sync;

/// A [`DecisionModel`] from a function (an implementation of yours in a few lines).
pub struct FunctionDecisionModel {
    name: Option<String>,
    decide: Box<DecideFn>,
}

impl FunctionDecisionModel {
    pub fn new<F, Fut>(name: Option<&str>, decide: F) -> Self
    where
        F: Fn(DecisionQuestion, CancellationToken) -> Fut + Send + Sync + 'static,
        Fut: std::future::Future<Output = Result<DecisionAnswer>> + Send + 'static,
    {
        FunctionDecisionModel {
            name: name.map(str::to_string),
            decide: Box::new(move |q, c| Box::pin(decide(q, c))),
        }
    }
}

#[async_trait::async_trait]
impl DecisionModel for FunctionDecisionModel {
    fn name(&self) -> Option<String> {
        self.name.clone()
    }
    async fn decide(
        &self,
        question: &DecisionQuestion,
        cancel: CancellationToken,
    ) -> Result<DecisionAnswer> {
        (self.decide)(question.clone(), cancel).await
    }
}

/// One choice question as a Decisions API takes it (the AI SDK's `Experimental_DecisionModel`
/// call, its `choice` questions only): the criteria are option id -> when it applies.
#[derive(Debug, Clone, PartialEq)]
pub struct DecisionApiQuestion {
    pub instructions: String,
    pub criteria: Vec<(String, String)>,
}

/// A call of a [`DecisionApiModel`]: the state the questions are about, the questions by key.
#[derive(Debug, Clone, PartialEq)]
pub struct DecisionApiCall {
    pub state: String,
    pub questions: Vec<(String, DecisionApiQuestion)>,
}

/// One answer of a Decisions API: the option chosen and the distribution it gave (empty when it
/// gives none).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct DecisionApiAnswer {
    pub choice: String,
    pub probabilities: Vec<(String, f64)>,
}

/// What a [`DecisionApiModel`] answers: the answers by question key, the tokens billed.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct DecisionApiResult {
    pub answers: Vec<(String, DecisionApiAnswer)>,
    pub usage: Option<DecisionUsage>,
}

/// A model object of a Decisions API (the AI SDK's `Experimental_DecisionModel`): a vendor's
/// own client, or one of yours. [`decision_model_from_api`] makes the agent's
/// [`DecisionModel`] of it.
#[async_trait::async_trait]
pub trait DecisionApiModel: Send + Sync {
    fn provider(&self) -> &str;
    fn model_id(&self) -> &str;
    async fn do_decide(
        &self,
        call: DecisionApiCall,
        cancel: CancellationToken,
    ) -> Result<DecisionApiResult>;
}

/// Options of [`decision_model_from_api`] (`IAiSdkDecisionOptions`).
#[derive(Debug, Clone, Default)]
pub struct ApiDecisionOptions {
    /// For events and logs. Default: `<provider>:<model id>`.
    pub name: Option<String>,
}

/// The one question key sent to the API: the agent's own ids could break a vendor's key rules,
/// and the model never sees the key.
pub const DECISION_API_QUESTION_KEY: &str = "decision";

struct ApiDecisionModel {
    model: std::sync::Arc<dyn DecisionApiModel>,
    name: String,
}

#[async_trait::async_trait]
impl DecisionModel for ApiDecisionModel {
    fn name(&self) -> Option<String> {
        Some(self.name.clone())
    }
    async fn decide(
        &self,
        question: &DecisionQuestion,
        cancel: CancellationToken,
    ) -> Result<DecisionAnswer> {
        // An API refuses an empty state, and a question asked without a context is its own
        // subject.
        let state = match question.context.as_deref().map(str::trim) {
            Some(c) if !c.is_empty() => question.context.clone().unwrap_or_default(),
            _ => question.prompt.clone(),
        };
        let criteria = question
            .options
            .iter()
            .map(|o| {
                let when = o
                    .description
                    .as_deref()
                    .filter(|d| !d.trim().is_empty())
                    .unwrap_or(&o.id);
                (o.id.clone(), when.to_string())
            })
            .collect();
        let result = self
            .model
            .do_decide(
                DecisionApiCall {
                    state,
                    questions: vec![(
                        DECISION_API_QUESTION_KEY.to_string(),
                        DecisionApiQuestion {
                            instructions: question.prompt.clone(),
                            criteria,
                        },
                    )],
                },
                cancel,
            )
            .await?;
        let answer = result
            .answers
            .into_iter()
            .find(|(k, _)| k == DECISION_API_QUESTION_KEY)
            .map(|(_, a)| a)
            .unwrap_or_default();
        let probability = answer
            .probabilities
            .iter()
            .find(|(k, _)| *k == answer.choice)
            .map(|(_, p)| *p);
        Ok(DecisionAnswer {
            choice: Value::String(answer.choice),
            // No distribution: confidence 0, so the answer is never used (a threshold needs a
            // probability, not a guess at one).
            confidence: serde_json::json!(probability.unwrap_or(0.0)),
            usage: result.usage,
        })
    }
}

/// A [`DecisionModel`] over a Decisions API's model object (`decisionModelFromAiSdk`). The
/// confidence is the probability the API gave the option it chose; an API that gives no
/// distribution gets confidence 0, so its answers are never used.
pub fn decision_model_from_api(
    model: std::sync::Arc<dyn DecisionApiModel>,
    options: ApiDecisionOptions,
) -> std::sync::Arc<dyn DecisionModel> {
    let described = format!("{}:{}", model.provider(), model.model_id())
        .trim_matches(':')
        .to_string();
    std::sync::Arc::new(ApiDecisionModel {
        name: options.name.unwrap_or(described),
        model,
    })
}

/// `config.decision` (`IDecisionConfig`).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct DecisionConfig {
    /// A decision is used only when its confidence is at least this. Default 0.8.
    pub confidence_threshold: Option<f64>,
    /// The whole call, in ms; past it the ordinary model call runs. Default 5000. 0 = no limit.
    pub timeout_ms: Option<u64>,
    /// Ask it for the replanner's continue / finish. Default true.
    pub replan: Option<bool>,
    /// Ask it for a pipeline node's route. Default true.
    pub route: Option<bool>,
    /// Ask it the triage question (`planning: auto`). Default true.
    pub triage: Option<bool>,
}

pub const DEFAULT_DECISION_CONFIDENCE_THRESHOLD: f64 = 0.8;
pub const DEFAULT_DECISION_TIMEOUT_MS: u64 = 5000;

/// What came of one question.
#[derive(Debug, Clone, PartialEq)]
pub struct DecisionOutcome {
    pub accepted: bool,
    pub choice: Option<String>,
    pub confidence: Option<f64>,
    pub threshold: f64,
    /// `low-confidence` | `invalid-choice` | `invalid-confidence` | `error` | `timeout` |
    /// `needs-model`
    pub reason: Option<String>,
    pub error: Option<String>,
    pub duration_ms: u64,
    pub usage: Option<DecisionUsage>,
}

impl DecisionOutcome {
    pub fn not_accepted(&self, why: &str) -> DecisionOutcome {
        DecisionOutcome {
            accepted: false,
            reason: Some(why.to_string()),
            ..self.clone()
        }
    }
}

pub fn decision_threshold(config: Option<&DecisionConfig>) -> f64 {
    match config.and_then(|c| c.confidence_threshold) {
        Some(t) if t.is_finite() => t,
        _ => DEFAULT_DECISION_CONFIDENCE_THRESHOLD,
    }
}

fn decision_timeout(config: Option<&DecisionConfig>) -> u64 {
    config
        .and_then(|c| c.timeout_ms)
        .unwrap_or(DEFAULT_DECISION_TIMEOUT_MS)
}

const MAX_ERROR_CHARS: usize = 300;

fn short(text: &str) -> String {
    if text.chars().count() > MAX_ERROR_CHARS {
        format!(
            "{}…",
            text.chars().take(MAX_ERROR_CHARS).collect::<String>()
        )
    } else {
        text.to_string()
    }
}

/// Ask one question and judge the answer. Returns an outcome whatever the model does - a
/// refusal, a slow answer and a made-up option are all "not accepted", never an error. Only a
/// stop of the run (`cancel`) is an `Err`.
pub async fn ask_decision_model(
    model: &dyn DecisionModel,
    question: &DecisionQuestion,
    config: Option<&DecisionConfig>,
    cancel: Option<&CancellationToken>,
) -> Result<DecisionOutcome> {
    let threshold = decision_threshold(config);
    let timeout_ms = decision_timeout(config);
    let started = Instant::now();
    let rejected = |reason: &str,
                    error: Option<String>,
                    choice: Option<String>,
                    confidence: Option<f64>,
                    usage: Option<DecisionUsage>| DecisionOutcome {
        accepted: false,
        choice,
        confidence,
        threshold,
        reason: Some(reason.to_string()),
        error,
        duration_ms: started.elapsed().as_millis() as u64,
        usage,
    };
    let stopped = || Error::Aborted("Aborted".into());
    if cancel.is_some_and(CancellationToken::is_cancelled) {
        return Err(stopped());
    }
    // The call's own token: cancelled at the deadline, at a stop and when the answer is in. A
    // `decide` that ignores it does not hold the run: the race ends at the deadline.
    let call = CancellationToken::new();
    let _end = call.clone().drop_guard();
    let decide = model.decide(question, call.clone());
    let deadline = async {
        if timeout_ms > 0 {
            tokio::time::sleep(Duration::from_millis(timeout_ms)).await
        } else {
            std::future::pending::<()>().await
        }
    };
    let run_stopped = async {
        match cancel {
            Some(c) => c.cancelled().await,
            None => std::future::pending::<()>().await,
        }
    };
    let answer = tokio::select! {
        a = decide => a,
        _ = deadline => {
            return Ok(rejected(
                "timeout",
                Some(format!("no answer within {timeout_ms} ms")),
                None,
                None,
                None,
            ));
        }
        _ = run_stopped => return Err(stopped()),
    };
    let answer = match answer {
        Ok(a) => a,
        Err(e) => {
            if cancel.is_some_and(CancellationToken::is_cancelled) {
                return Err(stopped());
            }
            return Ok(rejected(
                "error",
                Some(short(&e.to_string())),
                None,
                None,
                None,
            ));
        }
    };
    let usage = answer.usage;
    let choice = match &answer.choice {
        Value::String(c) if question.options.iter().any(|o| &o.id == c) => c.clone(),
        other => {
            let shown = if other.is_null() {
                "undefined".to_string()
            } else {
                other.to_string()
            };
            return Ok(rejected(
                "invalid-choice",
                Some(format!("not one of the options: {}", short(&shown))),
                None,
                None,
                usage,
            ));
        }
    };
    let confidence = match answer.confidence.as_f64() {
        Some(c) if c.is_finite() && (0.0..=1.0).contains(&c) => c,
        _ => {
            return Ok(rejected(
                "invalid-confidence",
                None,
                Some(choice),
                None,
                usage,
            ));
        }
    };
    if confidence < threshold {
        return Ok(rejected(
            "low-confidence",
            None,
            Some(choice),
            Some(confidence),
            usage,
        ));
    }
    Ok(DecisionOutcome {
        accepted: true,
        choice: Some(choice),
        confidence: Some(confidence),
        threshold,
        reason: None,
        error: None,
        duration_ms: started.elapsed().as_millis() as u64,
        usage,
    })
}

/// The `decision` event of one question.
pub fn decision_event_of(
    point: &str,
    outcome: &DecisionOutcome,
    model: Option<&dyn DecisionModel>,
) -> AgentEvent {
    AgentEvent::Decision {
        point: point.to_string(),
        accepted: outcome.accepted,
        choice: outcome.choice.clone(),
        confidence: outcome.confidence,
        threshold: outcome.threshold,
        reason: outcome.reason.clone(),
        error: outcome.error.clone(),
        duration_ms: outcome.duration_ms,
        model: model.and_then(|m| m.name()).filter(|n| !n.is_empty()),
    }
}

/// What one question cost: the tokens the API reported (zero when it reported none - nothing is
/// estimated) and ONE decision call.
pub fn decision_usage_of(outcome: &DecisionOutcome) -> Usage {
    let input = outcome.usage.and_then(|u| u.input_tokens).unwrap_or(0);
    let output = outcome.usage.and_then(|u| u.output_tokens).unwrap_or(0);
    Usage {
        input_tokens: input,
        output_tokens: output,
        total_tokens: input + output,
        decision_calls: Some(1),
        ..Default::default()
    }
}

/// The replanner's question. `revise` is an option so that the model can say "neither": a
/// revised plan is text, which a decision model cannot write.
pub fn replan_decision_options() -> Vec<DecisionOption> {
    vec![
        DecisionOption::new(
            "continue",
            Some(
                "The remaining plan is still right: the next planned step should run as it is written.",
            ),
        ),
        DecisionOption::new(
            "finish",
            Some(
                "The request is already fully satisfied by the completed steps: no more steps are needed.",
            ),
        ),
        DecisionOption::new(
            "revise",
            Some(
                "The remaining plan no longer fits (a step failed, was blocked, or showed the plan is wrong): it must be rewritten.",
            ),
        ),
    ]
}

pub fn replan_decision_question(context: &str) -> DecisionQuestion {
    DecisionQuestion {
        id: "replan".into(),
        prompt: "An agent is working through a plan and has just finished a step. Given the request, the plan and the results so far, what should happen next?".into(),
        options: replan_decision_options(),
        context: Some(context.to_string()),
    }
}

/// A pipeline node's route question: its routes' labels (and their descriptions) as the options.
pub fn route_decision_question(
    routes: &[(String, Option<String>)],
    context: &str,
) -> DecisionQuestion {
    DecisionQuestion {
        id: "route".into(),
        prompt: "One step of a pipeline has answered. Which ONE route does its answer take?".into(),
        options: routes
            .iter()
            .map(|(label, description)| DecisionOption::new(label.clone(), description.as_deref()))
            .collect(),
        context: Some(context.to_string()),
    }
}
