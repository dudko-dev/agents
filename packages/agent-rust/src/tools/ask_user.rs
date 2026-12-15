//! `ask_user` (`ask-user.ts`): the one way a run puts a closed question to the person. The
//! input the model wrote and the answer the host gave are both checked; no answer, a bad answer,
//! a failing handler and the time limit all end as "decide yourself", never as an error.

use crate::error::{Error, Result};
use crate::events::{AgentEvent, QuestionOption, SubagentRef};
use crate::loop_types::PlanStep;
use crate::texts::{ASK_USER__ASK_USER_PROMPT_HINT, ASK_USER__GO_ON};
use crate::tools::tool::{AgentTool, define_tool};
use crate::util::{len16, random_uuid, take16};
use futures::future::BoxFuture;
use regex::Regex;
use serde_json::{Value, json};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, LazyLock};
use tokio_util::sync::CancellationToken;

pub const ASK_USER_TOOL: &str = "ask_user";
pub const ASK_USER_TIMEOUT_MS: u64 = 300_000;
pub const ASK_USER_MAX_PER_RUN: u32 = 3;
pub const ASK_USER_MIN_OPTIONS: usize = 2;
pub const ASK_USER_MAX_OPTIONS: usize = 6;
pub const ASK_USER_QUESTION_MAX_CHARS: usize = 500;
pub const ASK_USER_LABEL_MAX_CHARS: usize = 80;
pub const ASK_USER_DESCRIPTION_MAX_CHARS: usize = 200;
pub const ASK_USER_OTHER_MAX_CHARS: usize = 2000;
const TRUNCATED: &str = "... [truncated]";

/// A checked question.
#[derive(Debug, Clone, PartialEq)]
pub struct AskUserQuestion {
    pub question: String,
    pub options: Vec<QuestionOption>,
    pub multiple: bool,
    pub allow_other: bool,
}

/// What the host's handler gets.
#[derive(Debug, Clone)]
pub struct AskUserRequest {
    pub id: String,
    pub question: AskUserQuestion,
    pub step: Option<PlanStep>,
    pub run_id: Option<String>,
    pub subagent: Option<SubagentRef>,
}

/// The person's answer.
#[derive(Debug, Clone, PartialEq)]
pub enum AskUserAnswer {
    /// Labels of the options picked.
    Choice(Vec<String>),
    /// Their own words (only when the question allowed it).
    Other(String),
    Declined,
    /// "The answer comes later, from outside the run" (the Node core's `{ park: true }`): under
    /// `persistence.journal`, in a tool call of the run, the call is on record as pending and the
    /// run parks at the end of the round, to be resumed with the answer (`RunOptions::answers`,
    /// the item's id = the question's id: `{output: {choice | other | declined}}`). Elsewhere
    /// the question counts as not answered. Never an answer itself.
    Park,
}

/// The host's side of a question. The token is cancelled when the answer is no longer wanted.
pub type AskUserHandler = Arc<
    dyn Fn(AskUserRequest, CancellationToken) -> BoxFuture<'static, Result<AskUserAnswer>>
        + Send
        + Sync,
>;

#[derive(Clone)]
pub struct AskUserConfig {
    pub on_question: AskUserHandler,
    /// How long the person has, in ms. `None` = 300000; `0` = no limit.
    pub timeout_ms: Option<u64>,
    /// Questions per run. `None` = 3.
    pub max_per_run: Option<u32>,
}

/// The question channel of a run and its helpers: one handler, one count.
#[derive(Clone)]
pub struct AskUserChannel {
    pub(crate) handler: AskUserHandler,
    pub(crate) timeout_ms: u64,
    pub(crate) max_per_run: u32,
    pub(crate) asked: Arc<AtomicU32>,
    /// Set on the channel of a host-defined subagent that asks through the run that called it:
    /// its questions are marked with this subagent.
    pub(crate) route: Option<SubagentRef>,
}

impl AskUserChannel {
    pub fn new(config: &AskUserConfig) -> Result<Self> {
        let max_per_run = config.max_per_run.unwrap_or(ASK_USER_MAX_PER_RUN);
        if max_per_run < 1 {
            return Err(Error::Config(format!(
                "askUser.maxPerRun must be a whole number of at least 1 (got {max_per_run})"
            )));
        }
        Ok(AskUserChannel {
            handler: config.on_question.clone(),
            timeout_ms: config.timeout_ms.unwrap_or(ASK_USER_TIMEOUT_MS),
            max_per_run,
            asked: Arc::new(AtomicU32::new(0)),
            route: None,
        })
    }

    /// This channel - its handler, its count and its cap - for a subagent that asks through
    /// it (`routeAskUser`): its questions are marked with `subagent`.
    pub(crate) fn routed(&self, subagent: SubagentRef) -> Self {
        AskUserChannel {
            route: Some(subagent),
            ..self.clone()
        }
    }
}

static INVISIBLE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        "[\u{0}-\u{8}\u{b}-\u{1f}\u{7f}-\u{9f}\u{200b}-\u{200f}\u{202a}-\u{202e}\u{2060}-\u{2069}\u{feff}]",
    )
    .unwrap()
});
static CRLF: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\r\n?").unwrap());
static SPACES: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s+").unwrap());
static BLANKS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\n{3,}").unwrap());

/// Text from a model or a host made safe to show: no control or invisible characters.
pub fn clean_ask_user_text(raw: Option<&Value>, one_line: bool) -> String {
    let Some(Value::String(raw)) = raw else {
        return String::new();
    };
    let text = CRLF.replace_all(raw, "\n");
    let text = INVISIBLE.replace_all(&text, "");
    let text = if one_line {
        SPACES.replace_all(&text, " ").into_owned()
    } else {
        BLANKS
            .replace_all(&text.replace('\t', " "), "\n\n")
            .into_owned()
    };
    text.trim().to_string()
}

fn fix(problem: impl AsRef<str>) -> Error {
    Error::InvalidToolInput(format!(
        "{ASK_USER_TOOL} was not asked: {}. Fix the arguments and call {ASK_USER_TOOL} again - or decide yourself, and say what you assumed.",
        problem.as_ref()
    ))
}

fn flag_of(value: Option<&Value>, name: &str) -> Result<bool> {
    match value {
        None | Some(Value::Null) => Ok(false),
        Some(Value::Bool(b)) => Ok(*b),
        Some(_) => Err(fix(format!("\"{name}\" must be true or false"))),
    }
}

/// The model's arguments as a question, or the sentence that tells it what to fix.
pub fn check_ask_user_input(raw: &Value) -> Result<AskUserQuestion> {
    let Value::Object(raw) = raw else {
        return Err(fix(
            "the arguments must be an object { question, options, multiple?, allowOther? }",
        ));
    };
    let question = clean_ask_user_text(raw.get("question"), false);
    if question.is_empty() {
        return Err(fix("\"question\" must be a non-empty text"));
    }
    if len16(&question) > ASK_USER_QUESTION_MAX_CHARS {
        return Err(fix(format!(
            "\"question\" is {} characters; keep it to {ASK_USER_QUESTION_MAX_CHARS}",
            len16(&question)
        )));
    }
    let Some(Value::Array(raw_options)) = raw.get("options") else {
        return Err(fix(format!(
            "\"options\" must be a list of {ASK_USER_MIN_OPTIONS}-{ASK_USER_MAX_OPTIONS} options"
        )));
    };
    if raw_options.len() < ASK_USER_MIN_OPTIONS || raw_options.len() > ASK_USER_MAX_OPTIONS {
        return Err(fix(format!(
            "give {ASK_USER_MIN_OPTIONS} to {ASK_USER_MAX_OPTIONS} options (got {})",
            raw_options.len()
        )));
    }
    let mut options = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for (i, item) in raw_options.iter().enumerate() {
        let at = format!("option {}", i + 1);
        let as_label = json!({ "label": item });
        let o = match item {
            Value::String(_) => &as_label,
            Value::Object(_) => item,
            _ => return Err(fix(format!("{at} must be {{ label, description? }}"))),
        };
        let label = clean_ask_user_text(o.get("label"), true);
        if label.is_empty() {
            return Err(fix(format!("{at} needs a non-empty \"label\"")));
        }
        if len16(&label) > ASK_USER_LABEL_MAX_CHARS {
            return Err(fix(format!(
                "the label of {at} is {} characters; keep it to {ASK_USER_LABEL_MAX_CHARS}",
                len16(&label)
            )));
        }
        if !seen.insert(label.to_lowercase()) {
            return Err(fix(format!(
                "two options have the label \"{label}\"; labels must differ"
            )));
        }
        if !matches!(
            o.get("description"),
            None | Some(Value::Null | Value::String(_))
        ) {
            return Err(fix(format!("the description of {at} must be a text")));
        }
        let description = clean_ask_user_text(o.get("description"), true);
        if len16(&description) > ASK_USER_DESCRIPTION_MAX_CHARS {
            return Err(fix(format!(
                "the description of {at} is {} characters; keep it to {ASK_USER_DESCRIPTION_MAX_CHARS}",
                len16(&description)
            )));
        }
        options.push(QuestionOption {
            label,
            description: (!description.is_empty()).then_some(description),
        });
    }
    Ok(AskUserQuestion {
        question,
        options,
        multiple: flag_of(raw.get("multiple"), "multiple")?,
        allow_other: flag_of(raw.get("allowOther"), "allowOther")?,
    })
}

/// The host's answer checked against the question: `Err` says why it is not used.
pub fn check_ask_user_answer(
    q: &AskUserQuestion,
    raw: AskUserAnswer,
) -> std::result::Result<AskUserAnswer, &'static str> {
    match raw {
        AskUserAnswer::Park => Err("park is not an answer"),
        AskUserAnswer::Declined => Ok(AskUserAnswer::Declined),
        AskUserAnswer::Other(other) => {
            if !q.allow_other {
                return Err(
                    "the question did not allow an answer in the person\u{2019}s own words",
                );
            }
            let text = clean_ask_user_text(Some(&Value::String(other)), false);
            if text.is_empty() {
                return Err("other must be a non-empty text");
            }
            Ok(AskUserAnswer::Other(
                if len16(&text) > ASK_USER_OTHER_MAX_CHARS {
                    format!("{}{TRUNCATED}", take16(&text, ASK_USER_OTHER_MAX_CHARS))
                } else {
                    text
                },
            ))
        }
        AskUserAnswer::Choice(choice) => {
            if choice.is_empty() {
                return Err("choice must be a non-empty list of labels");
            }
            let mut picked: Vec<String> = Vec::new();
            for label in choice {
                if !q.options.iter().any(|o| o.label == label) {
                    return Err("choice holds a label that was not offered");
                }
                if picked.contains(&label) {
                    return Err("choice names a label twice");
                }
                picked.push(label);
            }
            if !q.multiple && picked.len() > 1 {
                return Err("the question allowed one option only");
            }
            Ok(AskUserAnswer::Choice(picked))
        }
    }
}

fn quote(s: &str) -> String {
    Value::String(s.to_string()).to_string()
}

fn answer_text(answer: &AskUserAnswer) -> String {
    match answer {
        AskUserAnswer::Choice(choice) => format!(
            "The user chose: {}. Go on with that.",
            choice
                .iter()
                .map(|c| quote(c))
                .collect::<Vec<_>>()
                .join(", ")
        ),
        AskUserAnswer::Other(other) => format!(
            "The user did not pick an option and answered in their own words: {}. Go on with that.",
            quote(other)
        ),
        AskUserAnswer::Declined => format!("The user chose not to answer. {ASK_USER__GO_ON}"),
        AskUserAnswer::Park => no_answer_text(),
    }
}

/// What a parked question's item says (its `note`): the question, its options, how to answer.
pub fn ask_user_note(q: &AskUserQuestion) -> String {
    let mut lines = vec![format!("Question for the user: {}", q.question)];
    for (i, o) in q.options.iter().enumerate() {
        lines.push(match &o.description {
            Some(d) if !d.is_empty() => format!("{}. {} - {d}", i + 1, o.label),
            _ => format!("{}. {}", i + 1, o.label),
        });
    }
    if q.multiple {
        lines.push("(several may be chosen)".into());
    }
    if q.allow_other {
        lines.push("(an answer in their own words is allowed)".into());
    }
    lines.push(
        "Answer with { \"output\": { \"choice\": [\"<label>\"] } }, { \"output\": { \"other\": \"<text>\" } } or { \"output\": { \"declined\": true } }."
            .into(),
    );
    lines.join("\n")
}

/// An answer given as JSON (`{choice: [...]}`, `{other}`, `{declined: true}` - exactly one),
/// before it is checked against the question.
pub fn ask_user_answer_of(raw: &Value) -> std::result::Result<AskUserAnswer, &'static str> {
    let Some(o) = raw.as_object() else {
        return Err("the answer is not an object");
    };
    let keys: Vec<&str> = ["choice", "other", "declined"]
        .into_iter()
        .filter(|k| o.contains_key(*k))
        .collect();
    if keys.len() != 1 {
        return Err("an answer holds exactly one of choice, other or declined");
    }
    match keys[0] {
        "declined" if o["declined"] == Value::Bool(true) => Ok(AskUserAnswer::Declined),
        "declined" => Err("declined must be true"),
        "other" => Ok(AskUserAnswer::Other(
            o["other"].as_str().unwrap_or_default().to_string(),
        )),
        _ => {
            let Some(choice) = o["choice"].as_array().filter(|c| !c.is_empty()) else {
                return Err("choice must be a non-empty list of labels");
            };
            choice
                .iter()
                .map(|l| {
                    l.as_str()
                        .map(str::to_string)
                        .ok_or("choice holds a label that was not offered")
                })
                .collect::<std::result::Result<Vec<_>, _>>()
                .map(AskUserAnswer::Choice)
        }
    }
}

/// The answer `answers` gives a question the run PARKED on (`{output}` or `{error}`), made into
/// the tool's result: checked against the question the model asked (`input`), announced
/// (`user.question-answered`, the question's id) and worded for the model. A failure or an answer
/// that does not fit is "not answered".
pub(crate) fn answer_parked_question(
    input: &Value,
    answer: &Value,
    id: &str,
    emit: &(dyn Fn(AgentEvent) + Send + Sync),
) -> String {
    let answered = |action: &str, automatic: bool, choice: Option<Vec<String>>, reason| {
        emit(AgentEvent::UserQuestionAnswered {
            id: id.to_string(),
            action: action.to_string(),
            automatic,
            choice,
            reason,
        })
    };
    let output = answer.as_object().and_then(|a| a.get("output"));
    let (Ok(q), Some(output)) = (check_ask_user_input(input), output) else {
        answered("declined", true, None, Some("handler-error".to_string()));
        return no_answer_text();
    };
    let Ok(checked) = ask_user_answer_of(output).and_then(|a| check_ask_user_answer(&q, a)) else {
        answered("declined", true, None, Some("invalid-answer".to_string()));
        return no_answer_text();
    };
    match &checked {
        AskUserAnswer::Choice(c) => answered("choice", false, Some(c.clone()), None),
        AskUserAnswer::Other(_) => answered("other", false, None, None),
        _ => answered("declined", false, None, None),
    }
    answer_text(&checked)
}

fn no_answer_text() -> String {
    format!("The question could not be put to the user or was not answered. {ASK_USER__GO_ON}")
}

fn input_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "question": {
                "type": "string",
                "description": format!("One short question for the user, at most {ASK_USER_QUESTION_MAX_CHARS} characters."),
            },
            "options": {
                "type": "array",
                "description": format!("{ASK_USER_MIN_OPTIONS} to {ASK_USER_MAX_OPTIONS} options the user picks from."),
                "items": {
                    "type": "object",
                    "properties": {
                        "label": {
                            "type": "string",
                            "description": format!("What the user picks: short and distinct, at most {ASK_USER_LABEL_MAX_CHARS} characters."),
                        },
                        "description": {
                            "type": "string",
                            "description": format!("Optional: one line under the label, at most {ASK_USER_DESCRIPTION_MAX_CHARS} characters."),
                        },
                    },
                    "required": ["label"],
                    "additionalProperties": false,
                },
            },
            "multiple": {
                "type": "boolean",
                "description": "true: the user may pick several options. Default false.",
            },
            "allowOther": {
                "type": "boolean",
                "description": "true: the user may answer in their own words instead. Default false.",
            },
        },
        "required": ["question", "options"],
        "additionalProperties": false,
    })
}

fn description(max_per_run: u32) -> String {
    format!(
        "Ask the user ONE closed question with {ASK_USER_MIN_OPTIONS}-{ASK_USER_MAX_OPTIONS} options and wait for the answer. \
Use it only when the work cannot be done well without a choice only the user can make (the options change the result, and no sensible default exists) - never for what the tools, the conversation or a sensible default can settle. \
Give one short question and short, distinct labels (a one-line description under a label is optional); \"multiple\": true lets the user pick several, \"allowOther\": true lets them answer in their own words. \
The result says what the user chose, or that they did not answer - then go on with your best judgment and say what you assumed. At most {max_per_run} question(s) per run."
    )
}

/// Put one question to the person and return the sentence the model reads. `parks_as`: the
/// id of the item the question would park as (a tool call of the run under
/// `persistence.journal`) - the question's id, and the host's `Park` parks the call
/// ([`Error::Deferred`]); without it a `Park` counts as not answered.
#[allow(clippy::too_many_arguments)]
pub async fn ask_the_user(
    channel: &AskUserChannel,
    raw: &Value,
    step: Option<PlanStep>,
    run_id: Option<String>,
    subagent: Option<SubagentRef>,
    parks_as: Option<String>,
    cancel: &CancellationToken,
    emit: &(dyn Fn(AgentEvent) + Send + Sync),
) -> Result<String> {
    let q = check_ask_user_input(raw)?;
    if channel.asked.load(Ordering::Relaxed) >= channel.max_per_run {
        return Ok(format!(
            "You have already asked the user {} question(s) in this run - the most allowed. Do not ask again: decide yourself, and say in your answer what you assumed.",
            channel.max_per_run
        ));
    }
    if cancel.is_cancelled() {
        return Err(Error::aborted());
    }
    channel.asked.fetch_add(1, Ordering::Relaxed);
    let may_park = parks_as.is_some();
    let id = parks_as.unwrap_or_else(random_uuid);
    emit(AgentEvent::UserQuestionAsked {
        id: id.clone(),
        question: q.question.clone(),
        options: q.options.clone(),
        multiple: q.multiple,
        allow_other: q.allow_other,
        step: step.clone(),
        subagent: subagent.clone(),
    });
    let answered =
        |action: &str, automatic: bool, choice: Option<Vec<String>>, reason: Option<&str>| {
            emit(AgentEvent::UserQuestionAnswered {
                id: id.clone(),
                action: action.to_string(),
                automatic,
                choice,
                reason: reason.map(str::to_string),
            })
        };
    let asked = CancellationToken::new();
    let request = AskUserRequest {
        id: id.clone(),
        question: q.clone(),
        step,
        run_id,
        subagent,
    };
    let answer = (channel.handler)(request, asked.clone());
    let timeout = async {
        if channel.timeout_ms > 0 {
            tokio::time::sleep(std::time::Duration::from_millis(channel.timeout_ms)).await
        } else {
            futures::future::pending::<()>().await
        }
    };
    let value = tokio::select! {
        biased;
        _ = cancel.cancelled() => {
            asked.cancel();
            answered("stopped", true, None, None);
            return Err(Error::aborted());
        }
        v = answer => v,
        _ = timeout => {
            asked.cancel();
            answered("timeout", true, None, None);
            return Ok(format!("The user did not answer in time. {ASK_USER__GO_ON}"));
        }
    };
    let value = match value {
        Ok(v) => v,
        Err(_) => {
            asked.cancel();
            answered("declined", true, None, Some("handler-error"));
            return Ok(no_answer_text());
        }
    };
    // The host said "later": the call is pending and the run parks at the end of the round.
    if value == AskUserAnswer::Park {
        if may_park {
            return Err(crate::agent::journal::defer_result(Some(&ask_user_note(
                &q,
            ))));
        }
        answered("declined", true, None, Some("cannot-park"));
        return Ok(no_answer_text());
    }
    let Ok(answer) = check_ask_user_answer(&q, value) else {
        answered("declined", true, None, Some("invalid-answer"));
        return Ok(no_answer_text());
    };
    match &answer {
        AskUserAnswer::Choice(c) => answered("choice", false, Some(c.clone()), None),
        AskUserAnswer::Other(_) => answered("other", false, None, None),
        // A checked answer is never a park.
        AskUserAnswer::Declined | AskUserAnswer::Park => answered("declined", false, None, None),
    }
    Ok(answer_text(&answer))
}

/// The `ask_user` tool. It works only inside a run that has a question channel.
pub fn create_ask_user_tool(max_per_run: u32) -> AgentTool {
    define_tool(
        description(max_per_run),
        input_schema(),
        |input, ctx| async move {
            let run = ctx.run.clone();
            let Some((run, channel)) = run
                .as_ref()
                .and_then(|r| r.shared.ask_user.clone().map(|c| (r, c)))
            else {
                return Err(Error::msg(format!(
                    "{ASK_USER_TOOL} can only be called inside a run"
                )));
            };
            let _pause = run.shared.clock.pause();
            let emit = run.shared.emit.clone();
            let text = ask_the_user(
                &channel,
                &input,
                run.step.clone(),
                Some(run.run_id.clone()),
                channel.route.clone().or_else(|| run.subagent.clone()),
                run.item_id.clone(),
                &ctx.cancel,
                &*emit,
            )
            .await?;
            Ok(Value::String(text))
        },
    )
    .prompt_hint(ASK_USER__ASK_USER_PROMPT_HINT)
}
