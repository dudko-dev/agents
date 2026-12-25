//! Model tiers (`executor_tiers`) and escalation (`escalation`): the pure rules (`tiers.ts`).
//! Which tier a step runs on, which tier is tried after a failure, what counts as a failure a
//! stronger model could fix, and what the stronger model is shown of the attempt before it.

use crate::error::Error;
use crate::loop_types::ToolCall;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::LazyLock;

/// Executor models by strength, weakest first: the order escalation climbs.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ModelTier {
    Light,
    Standard,
    Strong,
}

pub const MODEL_TIERS: [ModelTier; 3] = [ModelTier::Light, ModelTier::Standard, ModelTier::Strong];
pub const STEP_COMPLEXITIES: [&str; 3] = ["low", "medium", "high"];

impl ModelTier {
    pub fn as_str(self) -> &'static str {
        match self {
            ModelTier::Light => "light",
            ModelTier::Standard => "standard",
            ModelTier::Strong => "strong",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        MODEL_TIERS.into_iter().find(|t| t.as_str() == s)
    }
}

pub fn is_step_complexity(v: &str) -> bool {
    STEP_COMPLEXITIES.contains(&v)
}

/// One escalation of a step, kept on its result.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StepEscalation {
    pub from: ModelTier,
    pub to: ModelTier,
    /// `blocked` | `empty-result` | `tool-arguments` | `output-cut` | `error`
    pub reason: String,
}

/// The tier a step runs on, and why (`planned` | `default` | `fallback`). The planner's
/// complexity names the tier it wants (low -> light, medium -> standard, high -> strong); a step
/// the planner did not mark runs on `standard`. A tier the host did not configure falls back to
/// the NEAREST configured one, and of two equally near the STRONGER: a step is never handed to a
/// model weaker than it has to be.
pub fn pick_tier(
    complexity: Option<&str>,
    configured: &[ModelTier],
) -> Option<(ModelTier, &'static str)> {
    let known = complexity.filter(|c| is_step_complexity(c));
    let wanted = match known {
        Some("low") => ModelTier::Light,
        Some("high") => ModelTier::Strong,
        _ => ModelTier::Standard,
    };
    if configured.contains(&wanted) {
        return Some((
            wanted,
            if known.is_some() {
                "planned"
            } else {
                "default"
            },
        ));
    }
    let at = wanted as i32;
    let mut best: Option<(ModelTier, i32)> = None;
    for tier in MODEL_TIERS {
        if !configured.contains(&tier) {
            continue;
        }
        let distance = (tier as i32 - at).abs();
        // `<=`: the list runs weakest first, so on a tie the later (stronger) tier wins.
        if best.is_none_or(|(_, d)| distance <= d) {
            best = Some((tier, distance));
        }
    }
    best.map(|(tier, _)| (tier, "fallback"))
}

/// The next configured tier above `tier`, or `None` when it is the strongest one.
pub fn next_stronger_tier(tier: ModelTier, configured: &[ModelTier]) -> Option<ModelTier> {
    MODEL_TIERS
        .into_iter()
        .find(|t| *t > tier && configured.contains(t))
}

/// `escalation`: retries of a failed step on stronger tiers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct EscalationConfig {
    /// `Some(false)`: never escalate.
    pub enabled: Option<bool>,
    /// Retries of ONE step on stronger tiers. Default 1.
    pub max_per_step: Option<u32>,
    /// Retries of one run. Default 3.
    pub max_per_run: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ResolvedEscalation {
    pub enabled: bool,
    pub max_per_step: u32,
    pub max_per_run: u32,
}

pub const DEFAULT_ESCALATIONS_PER_STEP: u32 = 1;
pub const DEFAULT_ESCALATIONS_PER_RUN: u32 = 3;

/// Escalation is ON by default once tiers are configured, and cannot be on without them.
pub fn resolve_escalation(
    setting: Option<&EscalationConfig>,
    tiers_active: bool,
) -> ResolvedEscalation {
    let cfg = setting.copied().unwrap_or_default();
    let max_per_step = cfg.max_per_step.unwrap_or(DEFAULT_ESCALATIONS_PER_STEP);
    let max_per_run = cfg.max_per_run.unwrap_or(DEFAULT_ESCALATIONS_PER_RUN);
    ResolvedEscalation {
        enabled: tiers_active && cfg.enabled != Some(false) && max_per_step > 0 && max_per_run > 0,
        max_per_step,
        max_per_run,
    }
}

fn text_of(v: &Value) -> &str {
    match v {
        Value::String(s) => s,
        Value::Object(o) => o.get("message").and_then(Value::as_str).unwrap_or(""),
        _ => "",
    }
}

fn name_of(v: &Value) -> &str {
    v.get("name").and_then(Value::as_str).unwrap_or("")
}

static BUDGET: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)tool-call budget exhausted").unwrap());
static BAD_ARGS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)InvalidToolInputError|Invalid input for tool |^invalid args for ""#).unwrap()
});
static BAD_ARGS_NAME: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"InvalidToolInput|InvalidToolArguments|ToolCallRepair").unwrap());

/// A failed call the USER (or the approval policy) refused: a bigger model must not get a second
/// go at something a person said no to.
pub fn is_denied_output(output: &Value) -> bool {
    name_of(output) == "ToolDeniedError" || text_of(output).contains("Tool call denied by the user")
}

/// A failed call the run's tool-call budget refused.
pub fn is_budget_output(output: &Value) -> bool {
    name_of(output) == "ToolBudgetError" || BUDGET.is_match(text_of(output))
}

/// A failed call whose ARGUMENTS the model got wrong.
pub fn is_invalid_arguments_output(output: &Value) -> bool {
    BAD_ARGS_NAME.is_match(name_of(output)) || BAD_ARGS.is_match(text_of(output))
}

/// "Repeatedly": the same tool was called with bad arguments at least twice in the attempt and
/// never got a good call in after the last of them.
fn arguments_kept_failing(calls: &[ToolCall]) -> bool {
    let mut bad: HashMap<&str, Vec<usize>> = HashMap::new();
    for (i, c) in calls.iter().enumerate() {
        if !c.ok && is_invalid_arguments_output(&c.output) {
            bad.entry(&c.name).or_default().push(i);
        }
    }
    bad.iter().any(|(name, at)| {
        at.len() >= 2
            && !calls[at[at.len() - 1] + 1..]
                .iter()
                .any(|c| c.ok && c.name == *name)
    })
}

/// What one executor attempt at a step came to, as far as escalation needs to know.
#[derive(Debug, Clone, PartialEq)]
pub struct AttemptOutcome {
    pub tool_calls: Vec<ToolCall>,
    pub blocked: bool,
    /// The model wrote no text at all.
    pub empty: bool,
    /// The last model call ended on the output cap.
    pub cut: bool,
    /// A run-level budget (tokens, tool calls) stopped the attempt.
    pub stopped: bool,
}

/// Why an attempt that RETURNED should be retried on a stronger model, or `None` when it should
/// not. Never for an attempt a budget stopped, or one in which the user (or the approval policy)
/// denied a tool: those are not the model's failures.
pub fn escalation_reason_of(o: &AttemptOutcome) -> Option<&'static str> {
    let failed = |f: fn(&Value) -> bool| o.tool_calls.iter().any(|c| !c.ok && f(&c.output));
    if o.stopped || failed(is_budget_output) {
        return None;
    }
    if failed(is_denied_output) {
        return None;
    }
    if o.cut {
        return Some("output-cut");
    }
    if o.blocked {
        return Some("blocked");
    }
    if arguments_kept_failing(&o.tool_calls) {
        return Some("tool-arguments");
    }
    if o.empty && !o.tool_calls.iter().any(|c| c.ok) {
        return Some("empty-result");
    }
    None
}

/// Whether an attempt that FAILED may be retried on a stronger model. Not a stop or a timeout
/// (the call was cut, not wrong), not refused credentials (401 / 403: the next call fails the
/// same way and the host must hear about it), not a rate limit (429: a bigger model on the same
/// account is the last thing to send), not a denial or a spent budget, not a refusal of the
/// run's attachments or a journal that cannot be written.
pub fn is_escalatable_error(err: &Error) -> bool {
    match err {
        Error::Aborted(_)
        | Error::Timeout(_)
        | Error::ToolDenied(_)
        | Error::ToolBudget(_)
        | Error::AttachmentsNotSupported { .. }
        | Error::InvalidAttachment(_)
        | Error::Journal(_)
        | Error::RunLease { .. }
        | Error::ModelCallRefused(_)
        | Error::Config(_) => false,
        Error::Api { status, .. } => !matches!(status, Some(401 | 403 | 429)),
        other => {
            let text = Value::String(other.to_string());
            !is_denied_output(&text) && !is_budget_output(&text)
        }
    }
}

/// One attempt at a step that a stronger model now continues.
#[derive(Debug, Clone, PartialEq)]
pub struct EarlierAttempt {
    pub tier: ModelTier,
    pub reason: String,
    /// What the attempt said (its summary, or the error it died of).
    pub summary: String,
    pub tool_calls: Vec<ToolCall>,
}

const INPUT_CHARS: usize = 400;
const OUTPUT_CHARS: usize = 1500;

fn as_text(v: &Value, max: usize) -> String {
    let s = match v {
        Value::String(s) => s.clone(),
        other => other.to_string(),
    };
    let n = crate::util::len16(&s);
    if n > max {
        format!(
            "{}... [truncated, {} chars]",
            crate::util::take16(&s, max),
            n - max
        )
    } else {
        s
    }
}

fn why(reason: &str) -> &'static str {
    match reason {
        "blocked" => "it reported that it was blocked",
        "empty-result" => "it produced no result",
        "tool-arguments" => "it kept calling a tool with arguments that did not parse",
        "output-cut" => "its output was cut off by the output cap",
        _ => "its model call failed",
    }
}

/// What the stronger model is shown of the attempts before it - in the USER prompt, so the
/// system prompt stays run-stable. It names every tool call with its arguments and result,
/// because the calls that succeeded HAPPENED: the step continues from them.
pub fn render_earlier_attempts(attempts: &[EarlierAttempt]) -> String {
    if attempts.is_empty() {
        return String::new();
    }
    let mut lines = vec![
        "EARLIER ATTEMPT AT THIS STEP - a smaller model started this step and did not finish it. You are continuing it, not starting over.".to_string(),
        "Every tool call below marked ok was REALLY executed and its effect is already in place: do not make it again, use its result. Redo only what FAILED or is still missing.".to_string(),
    ];
    for (i, a) in attempts.iter().enumerate() {
        let calls = if a.tool_calls.is_empty() {
            "    (no tool calls)".to_string()
        } else {
            a.tool_calls
                .iter()
                .map(|c| {
                    format!(
                        "    - {} {} -> {}: {}",
                        c.name,
                        as_text(&c.input, INPUT_CHARS),
                        if c.ok { "ok" } else { "FAILED" },
                        as_text(&c.output, OUTPUT_CHARS)
                    )
                })
                .collect::<Vec<_>>()
                .join("\n")
        };
        let said = as_text(&Value::String(a.summary.clone()), OUTPUT_CHARS);
        lines.push(format!(
            "Attempt {} ({} model) stopped because {}.\n  It said: {}\n  Tool calls it made:\n{calls}",
            i + 1,
            a.tier.as_str(),
            why(&a.reason),
            if said.is_empty() { "(nothing)" } else { &said },
        ));
    }
    lines.join("\n")
}

fn stable(v: &Value) -> Value {
    match v {
        Value::Array(a) => Value::Array(a.iter().map(stable).collect()),
        Value::Object(o) => {
            let mut keys: Vec<&String> = o.keys().collect();
            keys.sort();
            Value::Object(
                keys.into_iter()
                    .map(|k| (k.clone(), stable(&o[k])))
                    .collect(),
            )
        }
        other => other.clone(),
    }
}

/// Identity of a tool call: its name and its arguments, key order aside.
pub fn tool_call_key(name: &str, input: &Value) -> String {
    format!("{name}\u{0}{}", stable(input))
}

/// The writes of the step in flight. A stronger model continuing an escalated step - or the plan
/// that replaces a step that failed - is TOLD what was already done; this is what makes it true
/// even if it does not listen: a call to a tool that is not read-only, with the same arguments as
/// a call that already succeeded in an EARLIER attempt, is not executed again - it gets the
/// earlier result back. Within one attempt nothing changes, and read-only tools are never held
/// back.
#[derive(Debug, Clone, Default)]
pub struct StepWrites {
    /// 0 for the first attempt, +1 per escalation (and per step that works on from a failed one).
    pub attempt: u32,
    /// By the digest of [`tool_call_key`]: a snapshot keeps the records, not the arguments.
    done: HashMap<String, (u32, Value)>,
    /// Writes started and not answered. One that never is has an unknown outcome: it is not in
    /// `done`, so it is reported rather than held back.
    open: Vec<(String, Value)>,
}

fn digest(name: &str, input: &Value) -> String {
    crate::agent::journal::journal_hash(&Value::String(tool_call_key(name, input)))
}

impl StepWrites {
    /// The earlier result to hand back instead of running the call, or `None` to run it.
    pub fn replayed(&self, name: &str, input: &Value) -> Option<Value> {
        self.done
            .get(&digest(name, input))
            .filter(|(attempt, _)| *attempt < self.attempt)
            .map(|(_, output)| output.clone())
    }

    /// Whether this call is on record, from any attempt.
    pub fn has(&self, name: &str, input: &Value) -> bool {
        self.done.contains_key(&digest(name, input))
    }

    pub fn record(&mut self, name: &str, input: &Value, output: &Value) {
        self.done
            .insert(digest(name, input), (self.attempt, output.clone()));
    }

    /// A write is about to run.
    pub(crate) fn begin(&mut self, name: &str, input: &Value) {
        self.open.push((name.to_string(), input.clone()));
    }

    /// It answered, with a result or with its own error. A call dropped before that (the step's
    /// time limit) stays listed: what it did is unknown.
    pub(crate) fn settle(&mut self, name: &str, input: &Value) {
        if let Some(at) = self.open.iter().position(|(n, i)| n == name && i == input) {
            self.open.remove(at);
        }
    }

    pub(crate) fn unfinished(&self) -> &[(String, Value)] {
        &self.open
    }

    /// The records as a run's snapshot keeps them: each call's digest and its result.
    pub(crate) fn records(&self) -> Vec<(String, Value)> {
        let mut out: Vec<(String, Value)> = self
            .done
            .iter()
            .map(|(call, (_, output))| (call.clone(), output.clone()))
            .collect();
        out.sort_by(|a, b| a.0.cmp(&b.0));
        out
    }

    /// [`StepWrites::records`] read back: all of them made before the next attempt.
    pub(crate) fn of_records(records: &[(String, Value)]) -> Self {
        StepWrites {
            attempt: 0,
            done: records
                .iter()
                .map(|(call, output)| (call.clone(), (0, output.clone())))
                .collect(),
            open: vec![],
        }
    }
}

const NOTE_CALLS: usize = 8;
const NOTE_INPUT_CHARS: usize = 120;

fn listed(calls: &[(String, Value)]) -> String {
    let mut out: Vec<String> = calls
        .iter()
        .take(NOTE_CALLS)
        .map(|(name, input)| format!("{name} {}", as_text(input, NOTE_INPUT_CHARS)))
        .collect();
    if calls.len() > NOTE_CALLS {
        out.push(format!("and {} more", calls.len() - NOTE_CALLS));
    }
    out.join("; ")
}

/// What the summary of a step that failed says of the writes it had made, for the replanner and
/// the answer: empty when it made none. The words are the siblings' (`failedStepNote`).
pub(crate) fn failed_step_note(done: &[(String, Value)], unfinished: &[(String, Value)]) -> String {
    let mut notes = vec![];
    if !done.is_empty() {
        notes.push(format!(
            "[already done by this step before it failed, do not do it again: {}]",
            listed(done)
        ));
    }
    if !unfinished.is_empty() {
        notes.push(format!(
            "[started by this step with no result: whether it took effect is unknown, check before doing it again: {}]",
            listed(unfinished)
        ));
    }
    notes.join("\n")
}

pub const REPLAY_NOTE: &str = "[not run again: this exact call already succeeded in an earlier attempt at this step, and its effect is in place. Its result then:]";

pub fn replay_output(output: &Value) -> String {
    format!("{REPLAY_NOTE} {}", as_text(output, 20_000))
}

/// Whether a tool call's `output` is the answer to a write that was NOT run again.
pub fn is_replayed_tool_output(output: &Value) -> bool {
    output.as_str().is_some_and(|s| s.starts_with(REPLAY_NOTE))
}
