//! The JSON-salvage parser of the prompted tool mode (`parse.ts`): a small model's reply is read
//! as JSON when it is JSON, salvaged when it is cut or wrapped in prose, and taken as plain text
//! otherwise. Nothing here fails: every function returns its best reading.

use regex::Regex;
use serde_json::{Map, Value};
use std::sync::LazyLock;

/// One tool call a prompted reply asks for.
#[derive(Debug, Clone, PartialEq)]
pub struct RawAction {
    pub tool: String,
    pub args: Map<String, Value>,
}

static THINK_OPEN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)<think(?:ing)?>").unwrap());
static THINK_CLOSE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)</think(?:ing)?>").unwrap());
static FENCE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)```(?:json)?").unwrap());
static JSON_KEY: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#""(tool|args|plan|reply|actions|decision)"\s*:"#).unwrap());
static PLAN_KEY: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#""plan"\s*:"#).unwrap());
static COMPLEXITY: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?is)^\s*\[\s*(low|medium|high)\s*\]\s*[:\-–—]?\s*(.*\S)\s*$").unwrap()
});

/// `text` without its `<think>…</think>` blocks; an unclosed block drops the rest, and a closing
/// tag with no opening one drops what precedes it.
pub fn strip_thinking(text: &str) -> String {
    let mut out = String::new();
    let mut i = 0;
    while let Some(open) = THINK_OPEN.find_at(text, i) {
        out.push_str(&text[i..open.start()]);
        match THINK_CLOSE.find_at(text, open.end()) {
            None => return out,
            Some(close) => i = close.end(),
        }
    }
    out.push_str(&text[i..]);
    match THINK_CLOSE.find(&out) {
        Some(orphan) => out[orphan.end()..].to_string(),
        None => out,
    }
}

fn strip_fences(text: &str) -> String {
    FENCE
        .replace_all(&strip_thinking(text), "")
        .trim()
        .to_string()
}

/// The first balanced `{…}` or `[…]` of `text`, strings respected.
fn extract_balanced(text: &str, open: char) -> Option<&str> {
    let close = if open == '{' { '}' } else { ']' };
    let start = text.find(open)?;
    let (mut depth, mut in_str, mut esc) = (0usize, false, false);
    for (i, c) in text[start..].char_indices() {
        if in_str {
            if esc {
                esc = false;
            } else if c == '\\' {
                esc = true;
            } else if c == '"' {
                in_str = false;
            }
            continue;
        }
        if c == '"' {
            in_str = true;
        } else if c == open {
            depth += 1;
        } else if c == close {
            depth -= 1;
            if depth == 0 {
                return Some(&text[start..start + i + c.len_utf8()]);
            }
        }
    }
    None
}

/// Whether `s` reads as (an attempt at) the JSON protocol rather than prose.
pub fn looks_like_json(s: &str) -> bool {
    let t = s.trim();
    t.starts_with('{') || t.starts_with('[') || JSON_KEY.is_match(t)
}

fn decode(text: &str) -> Option<Value> {
    serde_json::from_str(text).ok()
}

fn as_object(text: &str) -> Option<Map<String, Value>> {
    let v = decode(text).or_else(|| extract_balanced(text, '{').and_then(decode))?;
    match v {
        Value::Object(m) => Some(m),
        _ => None,
    }
}

// A number a step may carry, written the same way by every port of the core: an integer without
// a fraction, anything else as it is. Outside this range the languages print exponents their own
// way, so such a number is left out.
fn step_number(n: &serde_json::Number) -> String {
    let Some(f) = n.as_f64() else {
        return String::new();
    };
    if !f.is_finite() || f.abs() >= 1e15 || (f != 0.0 && f.abs() < 1e-6) {
        return String::new();
    }
    if f.fract() == 0.0 {
        (f as i64).to_string()
    } else {
        f.to_string()
    }
}

/// A step a small model wrote as an object (`{"step": "lookup_order", "detail": "…"}`) instead
/// of a string: its string and number values, in order, as one line. Nested objects and arrays,
/// booleans and nulls are left out; an object with no text is no step.
fn step_of_object(obj: &Map<String, Value>) -> String {
    let parts: Vec<String> = obj
        .values()
        .map(|v| match v {
            Value::String(s) => s.trim().to_string(),
            Value::Number(n) => step_number(n),
            _ => String::new(),
        })
        .filter(|part| !part.is_empty())
        .collect();
    parts.join(": ")
}

fn normalize_items(arr: Option<&Value>, cap: usize, objects: bool) -> Vec<String> {
    let Some(Value::Array(items)) = arr else {
        return vec![];
    };
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for item in items {
        let step = match item {
            Value::String(s) => s.trim().to_string(),
            Value::Object(obj) if objects => step_of_object(obj),
            _ => continue,
        };
        if out.len() >= cap || step.is_empty() || !seen.insert(step.to_lowercase()) {
            continue;
        }
        out.push(step);
    }
    out
}

/// Distinct, non-empty, trimmed steps of a JSON array, at most `cap`. An item that is an object
/// becomes one step from its string and number values (see `step_of_object`).
pub fn normalize_steps(arr: Option<&Value>, cap: usize) -> Vec<String> {
    normalize_items(arr, cap, true)
}

/// Names (the planner's `skills`): strings only - an object is never read as a name.
fn normalize_names(arr: Option<&Value>, cap: usize) -> Vec<String> {
    normalize_items(arr, cap, false)
}

fn decode_json_string(body: &str) -> String {
    match decode(&format!("\"{body}\"")) {
        Some(Value::String(s)) => s,
        _ => body.to_string(),
    }
}

/// The complete strings of the array `field` in a reply that is not valid JSON (cut mid-way).
fn salvage_string_array(text: &str, field: &str) -> Vec<String> {
    let re = Regex::new(&format!(r#""{}"\s*:\s*\["#, regex::escape(field))).unwrap();
    let Some(m) = re.find(text) else {
        return vec![];
    };
    let bytes = text.as_bytes();
    let mut out = Vec::new();
    let mut i = m.end();
    while i < bytes.len() && bytes[i] != b']' {
        if bytes[i] != b'"' {
            i += 1;
            continue;
        }
        let mut j = i + 1;
        let mut esc = false;
        while j < bytes.len() && (esc || bytes[j] != b'"') {
            esc = !esc && bytes[j] == b'\\';
            j += 1;
        }
        if j >= bytes.len() {
            break; // truncated mid-string - drop the fragment
        }
        out.push(decode_json_string(&text[i + 1..j]));
        i = j + 1;
    }
    out
}

fn salvage_string(text: &str, field: &str) -> String {
    let re = Regex::new(&format!(
        r#""{}"\s*:\s*"((?:[^"\\]|\\.)*)""#,
        regex::escape(field)
    ))
    .unwrap();
    re.captures(text)
        .map(|c| decode_json_string(&c[1]).trim().to_string())
        .unwrap_or_default()
}

/// A prompted plan step's `[low] …` tag split off: the description and the complexity.
pub fn split_complexity_tag(step: &str) -> (String, Option<String>) {
    match COMPLEXITY.captures(step) {
        Some(c) => (c[2].to_string(), Some(c[1].to_lowercase())),
        None => (step.to_string(), None),
    }
}

/// What a prompted planner said.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct PlannerResult {
    pub reply: String,
    pub plan: Vec<String>,
    pub skills: Vec<String>,
}

fn string_of(obj: &Map<String, Value>, key: &str) -> String {
    obj.get(key)
        .and_then(Value::as_str)
        .map(|s| s.trim().to_string())
        .unwrap_or_default()
}

fn values(items: Vec<String>) -> Value {
    Value::Array(items.into_iter().map(Value::String).collect())
}

pub fn parse_planner_response(raw: &str) -> PlannerResult {
    let text = strip_fences(raw);
    if let Some(obj) = as_object(&text) {
        return PlannerResult {
            reply: string_of(&obj, "reply"),
            plan: normalize_steps(obj.get("plan"), 12),
            skills: normalize_names(obj.get("skills"), 12),
        };
    }
    if PLAN_KEY.is_match(&text) {
        return PlannerResult {
            reply: salvage_string(&text, "reply"),
            plan: normalize_steps(Some(&values(salvage_string_array(&text, "plan"))), 12),
            skills: normalize_names(Some(&values(salvage_string_array(&text, "skills"))), 12),
        };
    }
    PlannerResult {
        reply: if looks_like_json(&text) {
            String::new()
        } else {
            text.trim().to_string()
        },
        ..Default::default()
    }
}

/// What a prompted executor said.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct ExecutorResult {
    pub reply: String,
    pub actions: Vec<RawAction>,
}

fn to_actions(value: Option<&Value>) -> Vec<RawAction> {
    let Some(Value::Array(items)) = value else {
        return vec![];
    };
    items
        .iter()
        .filter_map(|a| {
            let tool = a.get("tool")?.as_str()?.to_string();
            let args = a
                .get("args")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            Some(RawAction { tool, args })
        })
        .collect()
}

pub fn parse_executor_response(raw: &str) -> ExecutorResult {
    let text = strip_fences(raw);
    if let Some(obj) = as_object(&text) {
        return ExecutorResult {
            reply: string_of(&obj, "reply"),
            actions: to_actions(obj.get("actions")),
        };
    }
    if let Some(arr @ Value::Array(_)) = extract_balanced(&text, '[').and_then(decode) {
        return ExecutorResult {
            reply: String::new(),
            actions: to_actions(Some(&arr)),
        };
    }
    ExecutorResult {
        reply: if looks_like_json(&text) {
            String::new()
        } else {
            text.trim().to_string()
        },
        actions: vec![],
    }
}

/// What a prompted replanner said: `continue` unless it clearly says otherwise.
#[derive(Debug, Clone, PartialEq)]
pub struct ReplannerResult {
    pub decision: String,
    pub reason: String,
    pub plan: Vec<String>,
}

pub fn parse_replanner_response(raw: &str) -> ReplannerResult {
    let obj = as_object(&strip_fences(raw)).unwrap_or_default();
    let decision = match obj.get("decision").and_then(Value::as_str) {
        Some(d @ ("revise" | "finish")) => d.to_string(),
        _ => "continue".to_string(),
    };
    ReplannerResult {
        decision,
        reason: string_of(&obj, "reason"),
        plan: normalize_steps(obj.get("plan"), 12),
    }
}

/// A reply meant as plain text: the `reply` of a JSON object, nothing for other JSON, else the
/// text without its thinking blocks.
pub fn parse_plain_text(raw: &str) -> String {
    let text = strip_fences(raw);
    if let Some(obj) = as_object(&text)
        && obj.get("reply").is_some_and(Value::is_string)
    {
        return string_of(&obj, "reply");
    }
    if looks_like_json(&text) {
        return String::new();
    }
    strip_thinking(raw).trim().to_string()
}

/// `text` as a JSON object, or nothing.
pub fn parse_json_object(text: &str) -> Option<Map<String, Value>> {
    match decode(text)? {
        Value::Object(m) => Some(m),
        _ => None,
    }
}
