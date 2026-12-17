//! The human step: a node whose `settings.human` asks a PERSON instead of running an agent
//! (the pipelines executor's `human.ts`, `examples/pipelines`). The run waits at it until the
//! host answers through the run's [`PipelineControl`](crate::pipeline::PipelineControl) -
//! approve or reject with a note, or fill a short form - or until it times out to the outcome the
//! node names. The person's note goes under what the step hands on
//! ([`with_pipeline_note`](crate::pipeline::with_pipeline_note)).
//!
//! ```json
//! { "id": "review", "routes": [{ "label": "approve" }, { "label": "reject" }],
//!   "settings": { "human": { "kind": "approval", "prompt": "Publish this draft?",
//!                            "timeoutMinutes": 1440, "onTimeout": "reject" } } }
//! ```
//!
//! - `kind`: `approval` (approve / reject, a note) or `form` (`fields`, then approve = submit, or
//!   reject).
//! - `routes`: optional, only `approve` / `reject`; edges branch on them. A reject with no `reject`
//!   route fails the step.
//! - `timeoutMinutes` (default 1440, 1 to 43200 = 30 days) and `onTimeout`: `reject` (default),
//!   `approve` (a form: its defaults) or `fail`.
//!
//! This module is pure: the spec, the checks, the outcome. The wait is `pipeline/agents.rs`'s.

use std::collections::HashSet;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use super::agents::{PIPELINE_NOTE_MAX_CHARS, with_pipeline_note};
use super::format::validate::js_number;
use crate::util::{len16, take16};

/// `approval` | `form`
pub type HumanKind = String;

/// The bounds of a human step (`HUMAN_LIMITS`).
pub struct HumanLimits {
    pub prompt_chars: usize,
    pub fields: usize,
    pub label_chars: usize,
    pub options: usize,
    pub option_chars: usize,
    pub text_chars: usize,
    pub default_text_chars: usize,
    pub timeout_minutes_default: u32,
    pub timeout_minutes_min: u32,
    pub timeout_minutes_max: u32,
    /// What the person is shown of the step's input (the outputs that reached it).
    pub context_chars: usize,
    pub note_chars: usize,
}

pub const HUMAN_LIMITS: HumanLimits = HumanLimits {
    prompt_chars: 2000,
    fields: 10,
    label_chars: 100,
    options: 20,
    option_chars: 100,
    text_chars: 4000,
    default_text_chars: 500,
    timeout_minutes_default: 1440,
    timeout_minutes_min: 1,
    timeout_minutes_max: 43_200,
    context_chars: 20_000,
    note_chars: PIPELINE_NOTE_MAX_CHARS,
};

const TYPES: [&str; 5] = ["text", "textarea", "select", "checkbox", "number"];

/// One field of a form (`IHumanField`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HumanField {
    pub id: String,
    pub label: String,
    /// `text` | `textarea` | `select` | `checkbox` | `number`
    #[serde(rename = "type")]
    pub field_type: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub required: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub options: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_length: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default: Option<Value>,
}

/// A human step, checked (`IHumanSpec`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HumanSpec {
    pub kind: HumanKind,
    pub prompt: String,
    pub fields: Vec<HumanField>,
    pub timeout_minutes: u32,
    /// `reject` | `approve` | `fail`
    pub on_timeout: String,
}

/// A person's answer, checked (`IHumanAnswer`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HumanAnswer {
    /// `approve` | `reject`
    pub decision: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub values: Option<Map<String, Value>>,
}

/// Visible text: control characters (but newlines and tabs) dropped, cut to `max` (`cleanText`).
pub fn clean_text(v: &str, max: usize) -> String {
    let kept: String = v
        .chars()
        .filter(|c| {
            let n = *c as u32;
            !(n <= 0x08 || n == 0x0b || n == 0x0c || (0x0e..=0x1f).contains(&n) || n == 0x7f)
        })
        .collect();
    take16(&kept, max).to_string()
}

/// Whether a node is a human step (`settings.human` present) - `isHumanNode`.
pub fn is_human_node(node: &Value) -> bool {
    node.get("settings")
        .and_then(Value::as_object)
        .is_some_and(|s| s.contains_key("human"))
}

// JavaScript's `??`: `null` is absent too.
fn nn(v: Option<&Value>) -> Option<&Value> {
    v.filter(|v| !v.is_null())
}

fn field_id_ok(id: &str) -> bool {
    let b = id.as_bytes();
    (1..=32).contains(&b.len())
        && b[0].is_ascii_lowercase()
        && b.iter()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'_')
}

fn whole(v: &Value) -> Option<f64> {
    v.as_f64().filter(|n| n.is_finite() && n.fract() == 0.0)
}

/// A node's human spec, checked (`humanSpecOf`): the spec, or what is wrong with it.
pub fn human_spec_of(node: &Value) -> Result<HumanSpec, String> {
    let at = format!("node \"{}\"", node["id"].as_str().unwrap_or_default());
    let l = &HUMAN_LIMITS;
    let Some(h) = node
        .get("settings")
        .and_then(Value::as_object)
        .and_then(|s| s.get("human"))
        .and_then(Value::as_object)
    else {
        return Err(format!("{at}: settings.human is an object"));
    };
    let known = ["kind", "prompt", "fields", "timeoutMinutes", "onTimeout"];
    if let Some(k) = h.keys().find(|k| !known.contains(&k.as_str())) {
        return Err(format!(
            "{at}: settings.human.{k} is not a field of a human step"
        ));
    }
    let kind = match h.get("kind").and_then(Value::as_str) {
        Some(k @ ("approval" | "form")) => k.to_string(),
        _ => {
            return Err(format!(
                "{at}: settings.human.kind is \"approval\" or \"form\""
            ));
        }
    };
    let prompt = match h.get("prompt").and_then(Value::as_str) {
        Some(p) if !p.trim().is_empty() && len16(p) <= l.prompt_chars => p,
        _ => {
            return Err(format!(
                "{at}: settings.human.prompt is 1 to {} characters",
                l.prompt_chars
            ));
        }
    };
    let (min, max) = (l.timeout_minutes_min, l.timeout_minutes_max);
    let timeout = match nn(h.get("timeoutMinutes")) {
        None => l.timeout_minutes_default,
        Some(v) => match whole(v) {
            Some(n) if n >= min as f64 && n <= max as f64 => n as u32,
            _ => {
                return Err(format!(
                    "{at}: settings.human.timeoutMinutes is a whole number from {min} to {max}"
                ));
            }
        },
    };
    let on_timeout = match nn(h.get("onTimeout")) {
        None => "reject".to_string(),
        Some(v) => match v.as_str() {
            Some(o @ ("reject" | "approve" | "fail")) => o.to_string(),
            _ => {
                return Err(format!(
                    "{at}: settings.human.onTimeout is \"reject\", \"approve\" or \"fail\""
                ));
            }
        },
    };
    let empty = vec![];
    let raw_fields = match nn(h.get("fields")) {
        None => &empty,
        Some(Value::Array(list)) if list.len() <= l.fields => list,
        Some(_) => {
            return Err(format!(
                "{at}: settings.human.fields is a list of at most {}",
                l.fields
            ));
        }
    };
    if kind == "form" && raw_fields.is_empty() {
        return Err(format!("{at}: a form has at least one field"));
    }
    if kind == "approval" && !raw_fields.is_empty() {
        return Err(format!(
            "{at}: an approval has no fields (use kind \"form\")"
        ));
    }
    let mut fields = vec![];
    let mut ids = HashSet::new();
    for (i, f) in raw_fields.iter().enumerate() {
        let place = format!("{at}: settings.human.fields[{i}]");
        let Some(f) = f.as_object() else {
            return Err(format!("{place} is an object"));
        };
        let id = match f.get("id").and_then(Value::as_str) {
            Some(id) if field_id_ok(id) && !ids.contains(id) => id.to_string(),
            _ => return Err(format!("{place}.id is unique, ^[a-z][a-z0-9_]{{0,31}}$")),
        };
        ids.insert(id.clone());
        let label = match f.get("label").and_then(Value::as_str) {
            Some(s) if !s.trim().is_empty() && len16(s) <= l.label_chars => s.to_string(),
            _ => {
                return Err(format!(
                    "{place}.label is 1 to {} characters",
                    l.label_chars
                ));
            }
        };
        let field_type = match nn(f.get("type")) {
            None => "text".to_string(),
            Some(t) => match t.as_str().filter(|t| TYPES.contains(t)) {
                Some(t) => t.to_string(),
                None => return Err(format!("{place}.type is one of {}", TYPES.join(", "))),
            },
        };
        let mut options = None;
        if field_type == "select" {
            let list = f.get("options").and_then(Value::as_array).filter(|o| {
                !o.is_empty()
                    && o.len() <= l.options
                    && o.iter().all(|x| {
                        x.as_str()
                            .is_some_and(|s| !s.is_empty() && len16(s) <= l.option_chars)
                    })
            });
            let Some(list) = list else {
                return Err(format!(
                    "{place}.options: 1 to {} non-empty strings",
                    l.options
                ));
            };
            let mut unique: Vec<String> = vec![];
            for o in list.iter().filter_map(Value::as_str) {
                if !unique.iter().any(|u| u == o) {
                    unique.push(o.to_string());
                }
            }
            options = Some(unique);
        } else if f.contains_key("options") {
            return Err(format!("{place}.options belongs to a select"));
        }
        let max_length = match nn(f.get("maxLength")) {
            None => l.default_text_chars,
            Some(v) => match whole(v) {
                Some(n) if n >= 1.0 && n <= l.text_chars as f64 => n as usize,
                _ => return Err(format!("{place}.maxLength is 1 to {}", l.text_chars)),
            },
        };
        let text = field_type == "text" || field_type == "textarea";
        let mut field = HumanField {
            id,
            label,
            field_type,
            required: f.get("required") == Some(&Value::Bool(true)),
            options,
            max_length: text.then_some(max_length),
            default: None,
        };
        if let Some(d) = f.get("default") {
            field.default = Some(value_of(&field, d).map_err(|p| format!("{place}.default: {p}"))?);
        }
        fields.push(field);
    }
    for r in node
        .get("routes")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        let label = r.get("label").and_then(Value::as_str);
        if label != Some("approve") && label != Some("reject") {
            return Err(format!(
                "{at}: a human step's routes are \"approve\" and \"reject\" only"
            ));
        }
    }
    for k in ["tools", "mcpServers", "skills", "secrets"] {
        if node
            .get(k)
            .and_then(Value::as_array)
            .is_some_and(|l| !l.is_empty())
        {
            return Err(format!("{at}: a human step runs no agent (no {k})"));
        }
    }
    Ok(HumanSpec {
        kind,
        prompt: prompt.trim().to_string(),
        fields,
        timeout_minutes: timeout,
        on_timeout,
    })
}

fn value_of(f: &HumanField, v: &Value) -> Result<Value, String> {
    match f.field_type.as_str() {
        "checkbox" => v
            .is_boolean()
            .then(|| v.clone())
            .ok_or_else(|| "true or false".to_string()),
        "number" => v
            .as_f64()
            .filter(|n| n.is_finite())
            .map(|_| v.clone())
            .ok_or_else(|| "a number".to_string()),
        "select" => {
            let options = f.options.clone().unwrap_or_default();
            v.as_str()
                .filter(|s| options.iter().any(|o| o == s))
                .map(|_| v.clone())
                .ok_or_else(|| format!("one of {}", options.join(", ")))
        }
        _ => {
            let max = f.max_length.unwrap_or(HUMAN_LIMITS.default_text_chars);
            match v.as_str() {
                Some(s) if len16(s) <= max => Ok(Value::String(clean_text(s, max))),
                _ => Err(format!("text of at most {max} characters")),
            }
        }
    }
}

/// A person's answer, checked against the step's spec (`checkHumanAnswer`): the answer, or what
/// is wrong with it.
pub fn check_human_answer(spec: &HumanSpec, body: &Value) -> Result<HumanAnswer, String> {
    let Some(b) = body.as_object() else {
        return Err("send { \"decision\": \"approve\" | \"reject\" }".into());
    };
    if let Some(k) = b
        .keys()
        .find(|k| !["decision", "note", "values", "visit"].contains(&k.as_str()))
    {
        return Err(format!("{k} is not a field of an answer"));
    }
    let decision = match b.get("decision").and_then(Value::as_str) {
        Some(d @ ("approve" | "reject")) => d.to_string(),
        _ => return Err("decision is \"approve\" or \"reject\"".into()),
    };
    let note_max = HUMAN_LIMITS.note_chars;
    let note = match b.get("note") {
        None => None,
        Some(Value::String(s)) if len16(s) <= note_max => Some(s.as_str()),
        Some(_) => {
            return Err(format!("note is text of at most {note_max} characters"));
        }
    };
    let empty = Map::new();
    let raw = match nn(b.get("values")) {
        None => &empty,
        Some(Value::Object(o)) => o,
        Some(_) => return Err("values is an object".into()),
    };
    let mut values = Map::new();
    for (k, v) in raw {
        let Some(f) = spec.fields.iter().find(|f| &f.id == k) else {
            return Err(format!("values.{k} is not a field of this step"));
        };
        let v = value_of(f, v).map_err(|p| format!("values.{k}: {p}"))?;
        values.insert(k.clone(), v);
    }
    if decision == "approve" {
        for f in spec.fields.iter().filter(|f| f.required) {
            match values.get(&f.id) {
                None => return Err(format!("values.{} is required", f.id)),
                Some(Value::String(s)) if s.is_empty() => {
                    return Err(format!("values.{} is required", f.id));
                }
                _ => {}
            }
        }
    }
    let note = note
        .map(|n| clean_text(n.trim(), note_max))
        .filter(|n| !n.is_empty());
    Ok(HumanAnswer {
        decision,
        note,
        values: (!values.is_empty()).then_some(values),
    })
}

/// What a human step comes to (`HumanOutcome`).
#[derive(Debug, Clone, PartialEq)]
pub enum HumanOutcome {
    /// It hands `text` on, along `route` when the node has that route.
    Done { text: String, route: Option<String> },
    /// It fails the step.
    Fail { error: String },
}

fn shown(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Number(_) => js_number(v),
        other => other.to_string(),
    }
}

/// What the step hands on, from the answer (or the timeout: `None`) - `humanOutcomeOf`: the
/// input it was shown (what was approved), the decision, the form's values, and the person's
/// note under it.
pub fn human_outcome_of(
    spec: &HumanSpec,
    routes: &[String],
    context: &str,
    answer: Option<&HumanAnswer>,
) -> HumanOutcome {
    let timed_out = answer.is_none();
    if timed_out && spec.on_timeout == "fail" {
        return HumanOutcome::Fail {
            error: format!("no answer within {} min", spec.timeout_minutes),
        };
    }
    let decision = match answer {
        Some(a) => a.decision.clone(),
        None if spec.on_timeout == "approve" => "approve".into(),
        None => "reject".into(),
    };
    let values: Map<String, Value> = match answer {
        Some(a) => a.values.clone().unwrap_or_default(),
        None => spec
            .fields
            .iter()
            .filter_map(|f| f.default.clone().map(|d| (f.id.clone(), d)))
            .collect(),
    };
    let head = if timed_out {
        format!(
            "No answer within {} min: {} by the step's rule.",
            spec.timeout_minutes,
            if decision == "approve" {
                "approved"
            } else {
                "rejected"
            }
        )
    } else if decision == "approve" {
        "A person approved this step.".into()
    } else {
        "A person rejected this step.".into()
    };
    let form = if spec.fields.is_empty() {
        String::new()
    } else {
        let lines: Vec<String> = spec
            .fields
            .iter()
            .map(|f| {
                format!(
                    "- {}: {}",
                    f.label,
                    values
                        .get(&f.id)
                        .map(shown)
                        .unwrap_or_else(|| "(empty)".into())
                )
            })
            .collect();
        format!("\n\nThe form:\n{}", lines.join("\n"))
    };
    let seen = if context.trim().is_empty() {
        String::new()
    } else {
        format!("\n\nWhat the person was shown:\n{context}")
    };
    let note = answer.and_then(|a| a.note.as_deref());
    let text = with_pipeline_note(&format!("{head}{form}{seen}"), note.unwrap_or(""));
    if decision == "reject" && !routes.iter().any(|r| r == "reject") {
        return HumanOutcome::Fail {
            error: match note {
                Some(n) => format!("rejected by a person: {n}"),
                None => "rejected by a person".into(),
            },
        };
    }
    let route = routes.contains(&decision).then_some(decision);
    HumanOutcome::Done { text, route }
}
