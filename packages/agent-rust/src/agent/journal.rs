//! The CALL JOURNAL of a run (`journal.ts` of the Node core, its replay part): every
//! language-model response and every tool result of a run, appended as it happens, so that a
//! resume (`resume_from_run_id`) REPLAYS the step a crash or a stop interrupted instead of
//! running it again. A model call whose request matches the one recorded at its position gets
//! the recorded response (no request goes out, nothing is charged again); a tool call whose name
//! and arguments match gets the recorded result (the tool does not run). At the first call that
//! does not match, and at the end of the journal, the run goes on live.
//!
//! POSITIONS are the same on every attempt: `<segment>.<n>` is the n-th model call of a segment
//! (`0` before the loop, `1`, `2`, ... the loop's iterations, `g` the graph, `f` the answer) - n
//! counts only the calls that were recorded, so a failed call and its retry share one -, and
//! `.t<i>` the i-th tool call of that response. A tool entry names the model entry that asked
//! for it (`parent`), so a call is never answered from another branch of the run.
//!
//! ORDER. A model response is appended BEFORE any tool call it contains runs (the stream's
//! tool-call parts are held until the response is complete and on record); a tool result is
//! appended right after the tool returns, before the model sees it. Appends are FAIL-CLOSED: one
//! that fails ends the run as failed - a side effect the journal does not know about would break
//! the guarantee. The one window that cannot be closed: a tool that ran, but whose result was
//! not appended before the process died, runs again.
//!
//! What a store returns is NOT trusted: an entry that is not understood is ignored (and said in
//! a warning), and an entry is used only at its own position, for the model entry that asked
//! and for the same request - so a wrong or foreign journal makes the run go on live, never
//! answer a call with something it did not ask for.
//!
//! PARKING: a call whose result comes later (`defer_result`) or a question answered `park` is
//! recorded as `pending`; at the end of its tool round the run stops and the runner writes the
//! `waiting` snapshot. A resume's `answers` are checked against what is pending before anything
//! happens, and go on record (a tool entry `answered`, an `answer` entry) as they are used.
//!
//! NESTED SCOPES: a run started inside a tool call (a helper, an in-process subagent) journals
//! into the same session under `<call position>/c<k>/`; the call itself is not recorded (it
//! runs again: `journal_rerun`), and a park inside it parks the run above.
//!
//! Not ported (the README says so): model calls a tool makes inside its own call (the Node
//! core's `.m<k>`: no ambient run context here), and `ask_user` / an MCP skill's consent card
//! answered by parking.

use crate::error::{Error, Result};
use crate::events::AgentEvent;
use crate::llm::model::{
    CallOptions, ContentPart, FinishReason, LanguageModel, ModelMessage, ModelResponse,
    ModelToolCall, OutputKind, PartStream, StreamPart, StreamRetry, ToolChoice,
};
use crate::loop_types::Usage;
use crate::tools::wrap::Emit;
use crate::util::now_ms;
use async_trait::async_trait;
use futures::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use tokio_util::sync::CancellationToken;

/// Where a run's journal is kept: an append-only list per run, read back whole on a resume, in
/// the order it was appended.
#[async_trait]
pub trait RunJournal: Send + Sync {
    /// One more entry of `run_id`. A failure ends the run (fail-closed).
    async fn append(&self, run_id: &str, entry: &JournalEntry) -> Result<()>;

    /// Every entry of `run_id`, oldest first (none: an empty list). What comes back is checked
    /// entry by entry; a failure refuses the resume.
    async fn load(&self, run_id: &str) -> Result<Vec<Value>>;
}

/// One part of a recorded model response.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum JournalPart {
    #[serde(rename = "text")]
    Text { text: String },
    #[serde(rename = "reasoning")]
    Reasoning {
        text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        signature: Option<String>,
    },
    #[serde(rename = "tool-call", rename_all = "camelCase")]
    ToolCall {
        tool_call_id: String,
        tool_name: String,
        /// The arguments as the model wrote them (JSON text).
        input: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        signature: Option<String>,
    },
}

/// What the run needs of a model response to continue.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JournalResponse {
    pub content: Vec<JournalPart>,
    pub finish_reason: String,
}

/// A language-model call and the response the run continued with.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct JournalModelEntry {
    /// Unique in the run: `a<attempt>:model:<position>`.
    pub id: String,
    pub position: String,
    pub attempt: u32,
    /// Epoch ms.
    pub at: u64,
    /// The model's slot: `planner` (the planner, the replanner, triage), `executor`,
    /// `synthesizer`.
    pub stage: String,
    /// sha256 of the request (system, messages, tools, tool choice, response format).
    pub hash: String,
    /// `stream` | `generate`
    pub call: String,
    pub response: JournalResponse,
    /// What the call cost when it ran. A replay is not charged again.
    pub usage: Usage,
    /// A graph's node (`orchestrator.steer_nodes`): the messages of the person it was told just
    /// before this call, which are in its request. A resume tells it the same ones there.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub told: Option<Vec<JournalTold>>,
}

/// A message of the person a graph's node was told (`JournalModelEntry::told`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct JournalTold {
    pub id: String,
    pub text: String,
}

/// The error a recorded tool call failed with, as the model read it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct JournalError {
    pub name: String,
    pub message: String,
}

/// A tool call and its result.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct JournalToolEntry {
    /// Unique in the run: `a<attempt>:tool:<position>`.
    pub id: String,
    pub position: String,
    pub attempt: u32,
    pub at: u64,
    /// The id of the model entry whose response asked for the call.
    pub parent: String,
    pub tool: String,
    /// sha256 of the tool name and its arguments.
    pub hash: String,
    pub ok: bool,
    /// ok: what the model was shown (after the output cap).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<Value>,
    /// ok: the result itself, when it is small enough to keep and differs from `model`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output: Option<Value>,
    /// !ok: the error the model was shown.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<JournalError>,
    /// The result came from outside: the answer to a deferred call.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub answered: Option<bool>,
}

/// One thing a parked run waits for. `id` is stable: derived from the item's journal position,
/// so the same item has the same id however often the run is resumed.
/// - `approval`: a question of the approval gate (a tool call to allow). Answer with `true` /
///   `false` or `{ approved, reason?, remember? }`.
/// - `tool`: a tool call whose result comes from outside (the tool returned [`defer_result`]).
///   Answer with `{ output: <JSON value> }` or `{ error: <non-empty string> }`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum ParkedItem {
    Approval {
        id: String,
        /// The request as the approval handler would have been given it (the Node core's
        /// `IToolApprovalRequest`).
        request: Value,
    },
    #[serde(rename_all = "camelCase")]
    Tool {
        id: String,
        tool_name: String,
        input: Value,
        /// What the tool said about the result to come (`defer_result(note)`).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        note: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        step: Option<Box<crate::loop_types::PlanStep>>,
        /// Set when a helper the model started made the call.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        subagent: Option<crate::events::SubagentRef>,
    },
}

impl ParkedItem {
    pub fn id(&self) -> &str {
        match self {
            ParkedItem::Approval { id, .. } | ParkedItem::Tool { id, .. } => id,
        }
    }

    pub fn kind(&self) -> &'static str {
        match self {
            ParkedItem::Approval { .. } => "approval",
            ParkedItem::Tool { .. } => "tool",
        }
    }
}

/// A parked run: which run, what it waits for, and since when (epoch ms).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParkedRun {
    pub run_id: String,
    pub items: Vec<ParkedItem>,
    pub at: u64,
}

/// Something the run parked on: a question nobody answered yet, a tool call whose result comes
/// from outside.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct JournalPendingEntry {
    pub id: String,
    pub position: String,
    pub attempt: u32,
    pub at: u64,
    pub parent: String,
    pub hash: String,
    pub item: ParkedItem,
}

/// An answer of the approval gate, as it is kept.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct JournalApproval {
    pub approved: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remember: Option<bool>,
    /// The question answered said the call can be undone.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub undoable: Option<bool>,
}

/// The answer to a question of the approval gate (from `on_request`, or from `answers`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JournalAnswerEntry {
    pub id: String,
    pub position: String,
    pub attempt: u32,
    pub at: u64,
    pub parent: String,
    pub hash: String,
    pub item_id: String,
    pub answer: JournalApproval,
}

/// One entry of a run's journal. The JSON is the Node core's entry (`kind`, `id`, `position`,
/// `attempt`, `at`, ...).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum JournalEntry {
    Model(JournalModelEntry),
    Tool(JournalToolEntry),
    Pending(JournalPendingEntry),
    Answer(JournalAnswerEntry),
}

impl JournalEntry {
    pub fn position(&self) -> &str {
        match self {
            JournalEntry::Model(e) => &e.position,
            JournalEntry::Tool(e) => &e.position,
            JournalEntry::Pending(e) => &e.position,
            JournalEntry::Answer(e) => &e.position,
        }
    }

    pub fn kind(&self) -> &'static str {
        match self {
            JournalEntry::Model(_) => "model",
            JournalEntry::Tool(_) => "tool",
            JournalEntry::Pending(_) => "pending",
            JournalEntry::Answer(_) => "answer",
        }
    }

    pub fn to_json(&self) -> Value {
        serde_json::to_value(self).unwrap_or(Value::Null)
    }
}

/// A journal in memory: for tests, and for a host that only wants a stop to be resumable
/// within the process.
#[derive(Default)]
pub struct MemoryRunJournal {
    runs: Mutex<HashMap<String, Vec<Value>>>,
}

impl MemoryRunJournal {
    pub fn new() -> Self {
        Self::default()
    }

    /// The entries of `run_id`, as they were appended.
    pub fn entries(&self, run_id: &str) -> Vec<Value> {
        self.runs
            .lock()
            .unwrap()
            .get(run_id)
            .cloned()
            .unwrap_or_default()
    }

    /// Replace the entries of `run_id` (a test's own journal).
    pub fn put(&self, run_id: &str, entries: Vec<Value>) {
        self.runs
            .lock()
            .unwrap()
            .insert(run_id.to_string(), entries);
    }

    pub fn clear(&self, run_id: &str) {
        self.runs.lock().unwrap().remove(run_id);
    }
}

#[async_trait]
impl RunJournal for MemoryRunJournal {
    async fn append(&self, run_id: &str, entry: &JournalEntry) -> Result<()> {
        self.runs
            .lock()
            .unwrap()
            .entry(run_id.to_string())
            .or_default()
            .push(entry.to_json());
        Ok(())
    }

    async fn load(&self, run_id: &str) -> Result<Vec<Value>> {
        Ok(self.entries(run_id))
    }
}

// ── stable serialization and hashes ──────────────────────────────────────────────────────────

/// JSON with object keys sorted: the same value always gives the same text. What the journal's
/// hashes are taken of.
pub fn stable_json(value: &Value) -> String {
    fn walk(v: &Value) -> Value {
        match v {
            Value::Array(a) => Value::Array(a.iter().map(walk).collect()),
            Value::Object(o) => {
                let mut keys: Vec<&String> = o.keys().collect();
                keys.sort();
                let mut out = Map::new();
                for k in keys {
                    out.insert(k.clone(), walk(&o[k]));
                }
                Value::Object(out)
            }
            other => other.clone(),
        }
    }
    walk(value).to_string()
}

/// sha256 of [`stable_json`], in hex.
pub fn journal_hash(value: &Value) -> String {
    Sha256::digest(stable_json(value).as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn kind_name(kind: OutputKind) -> &'static str {
    kind.as_str()
}

fn part_value(part: &ContentPart) -> Value {
    match part {
        ContentPart::Text(text) => json!({"type": "text", "text": text}),
        ContentPart::File {
            data,
            url,
            media_type,
            name,
        } => {
            json!({"type": "file", "data": data, "url": url, "mediaType": media_type, "name": name})
        }
        ContentPart::Reasoning { text, signature } => {
            json!({"type": "reasoning", "text": text, "signature": signature})
        }
        ContentPart::ToolCall {
            tool_call_id,
            tool_name,
            input,
            signature,
        } => json!({
            "type": "tool-call", "toolCallId": tool_call_id, "toolName": tool_name,
            "input": input, "signature": signature,
        }),
        // A generate_image result is hashed without its output (the cores'
        // `withoutGeneratedPictures`): its picture is in the request after the call and in no
        // other, and a replayed call shows none - the output itself is the tool's own, recorded.
        ContentPart::ToolResult {
            tool_call_id,
            tool_name,
            ..
        } if tool_name == crate::media::GENERATE_IMAGE_TOOL => json!({
            "type": "tool-result", "toolCallId": tool_call_id, "toolName": tool_name,
            "output": {"type": "text", "value": format!("[{tool_name} result]")},
        }),
        ContentPart::ToolResult {
            tool_call_id,
            tool_name,
            output,
        } => json!({
            "type": "tool-result", "toolCallId": tool_call_id, "toolName": tool_name,
            "output": {"type": kind_name(output.kind), "value": output.value},
        }),
    }
}

fn message_value(m: &ModelMessage) -> Value {
    json!({
        "role": m.role.as_str(),
        "content": m.content.iter().map(part_value).collect::<Vec<_>>(),
    })
}

/// The hash of a model call's request: what decides whether a recorded response answers it.
pub fn request_hash(o: &CallOptions) -> String {
    journal_hash(&json!({
        "system": o.system,
        "messages": o.messages.iter().map(message_value).collect::<Vec<_>>(),
        "tools": o.tools.iter().map(|t| json!({
            "name": t.name, "description": t.description, "inputSchema": t.input_schema,
        })).collect::<Vec<_>>(),
        "toolChoice": o.tool_choice.as_ref().map(|c| match c {
            ToolChoice::Auto => json!("auto"),
            ToolChoice::None => json!("none"),
            ToolChoice::Required => json!("required"),
            ToolChoice::Tool(name) => json!({"tool": name}),
        }),
        "responseFormat": o.response_format.as_ref().map(|f| json!({
            "schema": f.schema, "name": f.name, "description": f.description,
        })),
    }))
}

/// The hash of a tool call: its name and its arguments.
pub fn tool_call_hash(tool: &str, input: &Value) -> String {
    journal_hash(&json!({"tool": tool, "input": input}))
}

fn finish_of(text: &str) -> FinishReason {
    match text {
        "stop" => FinishReason::Stop,
        "length" => FinishReason::Length,
        "tool-calls" => FinishReason::ToolCalls,
        "content-filter" => FinishReason::ContentFilter,
        "error" => FinishReason::Error,
        "other" => FinishReason::Other,
        _ => FinishReason::Unknown,
    }
}

fn record_of(r: &ModelResponse) -> JournalResponse {
    let mut content = vec![];
    if !r.reasoning.is_empty() || r.reasoning_signature.is_some() {
        content.push(JournalPart::Reasoning {
            text: r.reasoning.clone(),
            signature: r.reasoning_signature.clone(),
        });
    }
    if !r.text.is_empty() {
        content.push(JournalPart::Text {
            text: r.text.clone(),
        });
    }
    for c in &r.tool_calls {
        content.push(JournalPart::ToolCall {
            tool_call_id: c.tool_call_id.clone(),
            tool_name: c.tool_name.clone(),
            input: c.input_text.clone(),
            signature: c.signature.clone(),
        });
    }
    JournalResponse {
        content,
        finish_reason: r.finish_reason.as_str().to_string(),
    }
}

/// A recorded response as the stream's parts, at no cost (its usage goes to the run's total).
fn parts_of(r: &JournalResponse) -> Vec<StreamPart> {
    let mut parts = vec![];
    for p in &r.content {
        match p {
            JournalPart::Text { text } => parts.push(StreamPart::TextDelta(text.clone())),
            JournalPart::Reasoning { text, signature } => {
                if !text.is_empty() {
                    parts.push(StreamPart::ReasoningDelta(text.clone()));
                }
                if let Some(s) = signature {
                    parts.push(StreamPart::ReasoningSignature(s.clone()));
                }
            }
            JournalPart::ToolCall {
                tool_call_id,
                tool_name,
                input,
                signature,
            } => parts.push(StreamPart::ToolCall(ModelToolCall {
                tool_call_id: tool_call_id.clone(),
                tool_name: tool_name.clone(),
                input_text: input.clone(),
                signature: signature.clone(),
            })),
        }
    }
    parts.push(StreamPart::Finish {
        finish_reason: finish_of(&r.finish_reason),
        usage: Usage::default(),
    });
    parts
}

// ── deferred results, and what may answer a parked item ──────────────────────────────────────

/// The bounds on what comes from outside the run (a deferred call's note, an answer).
pub const JOURNAL_NOTE_CHARS: usize = 2_000;
/// A tool answer's `output`, serialized.
pub const JOURNAL_ANSWER_CHARS: usize = 1_000_000;
/// A tool answer's `error`.
pub const JOURNAL_ERROR_CHARS: usize = 4_000;
/// Nesting of a tool answer's `output`.
pub const JOURNAL_ANSWER_DEPTH: usize = 64;

// Characters a person would not see in a text: controls (but \t \n), zero-width and bidi marks.
static INVISIBLE: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
    regex::Regex::new(
        r"[\x{0000}-\x{0008}\x{000B}-\x{001F}\x{007F}-\x{009F}\x{200B}-\x{200F}\x{202A}-\x{202E}\x{2060}-\x{2069}\x{FEFF}]",
    )
    .unwrap()
});

fn clean_text(text: &str, max: usize) -> String {
    let s = INVISIBLE.replace_all(text, "");
    let s = s.trim();
    let n = crate::util::len16(s);
    if n > max {
        format!(
            "{}... [truncated, {} chars]",
            crate::util::take16(s, max),
            n - max
        )
    } else {
        s.to_string()
    }
}

fn clean_json(v: &Value) -> Value {
    match v {
        Value::String(s) => Value::String(INVISIBLE.replace_all(s, "").into_owned()),
        Value::Array(a) => Value::Array(a.iter().map(clean_json).collect()),
        Value::Object(o) => {
            Value::Object(o.iter().map(|(k, x)| (k.clone(), clean_json(x))).collect())
        }
        other => other.clone(),
    }
}

/// Return this (as the `Err`) from a tool's `execute` when its result will come from outside the
/// run, later (a long job, a webhook, a review in another system): the Node core's
/// `deferResult()`. The run parks at the end of the tool round; the host resumes it with the
/// result as the answer to that item. Needs `persistence.journal`: without it the call fails
/// with a clear error. `note` (clipped, invisible characters removed) is shown with the parked
/// item.
pub fn defer_result(note: Option<&str>) -> Error {
    Error::Deferred {
        note: note
            .map(|n| clean_text(n, JOURNAL_NOTE_CHARS))
            .filter(|n| !n.is_empty()),
    }
}

/// What a pending call hands the tool loop in place of a result: the model never sees it (the
/// run parks before the next model call).
pub(crate) const PENDING_OUTPUT: &str = "[waiting for a result from outside the run]";

fn approval_problem(a: &Value) -> Option<String> {
    if a.is_boolean() {
        return None;
    }
    if let Some(o) = a.as_object()
        && o.get("approved").is_some_and(Value::is_boolean)
        && o.keys()
            .all(|k| ["approved", "reason", "remember"].contains(&k.as_str()))
        && o.get("reason").is_none_or(Value::is_string)
        && o.get("remember").is_none_or(Value::is_boolean)
    {
        return None;
    }
    Some("an 'approval' item takes true / false or { approved, reason?, remember? }".into())
}

fn depth_problem(v: &Value, depth: usize) -> Option<String> {
    if depth > JOURNAL_ANSWER_DEPTH {
        return Some(format!("nested deeper than {JOURNAL_ANSWER_DEPTH} levels"));
    }
    match v {
        Value::Array(a) => a.iter().find_map(|x| depth_problem(x, depth + 1)),
        Value::Object(o) => o.values().find_map(|x| depth_problem(x, depth + 1)),
        _ => None,
    }
}

fn tool_answer_problem(a: &Value) -> Option<String> {
    let shape = "a 'tool' item takes { output: <JSON value> } or { error: <non-empty string> }";
    let Some(o) = a.as_object() else {
        return Some(shape.into());
    };
    if o.len() == 1 && o.contains_key("error") {
        return match o["error"].as_str() {
            Some(e) if !e.trim().is_empty() => None,
            _ => Some(shape.into()),
        };
    }
    if o.len() != 1 || !o.contains_key("output") {
        return Some(shape.into());
    }
    if let Some(p) = depth_problem(&o["output"], 0) {
        return Some(format!("{shape}: its output is {p}"));
    }
    let size = crate::util::len16(&o["output"].to_string());
    (size > JOURNAL_ANSWER_CHARS).then(|| {
        format!("its output is {size} characters as JSON, more than {JOURNAL_ANSWER_CHARS}")
    })
}

/// Why `answer` cannot answer an item of `kind` (`approval` | `tool`), or `None` when it can.
pub fn park_answer_problem(kind: &str, answer: &Value) -> Option<String> {
    if kind == "approval" {
        approval_problem(answer)
    } else {
        tool_answer_problem(answer)
    }
}

/// An approval answer (`true` / `false` / `{ approved, reason?, remember? }`) as it is kept.
fn approval_of(answer: &Value) -> JournalApproval {
    match answer {
        Value::Bool(b) => JournalApproval {
            approved: *b,
            reason: None,
            remember: None,
            undoable: None,
        },
        Value::Object(o) => JournalApproval {
            approved: o.get("approved") == Some(&Value::Bool(true)),
            reason: o.get("reason").and_then(Value::as_str).map(str::to_string),
            remember: (o.get("remember") == Some(&Value::Bool(true))).then_some(true),
            undoable: None,
        },
        _ => JournalApproval {
            approved: false,
            reason: Some("invalid approval decision".into()),
            remember: None,
            undoable: None,
        },
    }
}

fn key_of(position: &str, parent: &str, hash: &str) -> String {
    format!("{position}\n{parent}\n{hash}")
}

/// What the journal says is pending (asked for, not answered yet), and what was pending and is
/// answered now.
fn pending_of(
    entries: &[JournalEntry],
) -> (indexmap::IndexMap<String, ParkedItem>, HashSet<String>) {
    let mut by_key: indexmap::IndexMap<String, ParkedItem> = indexmap::IndexMap::new();
    let mut resolved = HashSet::new();
    for e in entries {
        let key = match e {
            JournalEntry::Model(_) => continue,
            JournalEntry::Tool(t) => key_of(&t.position, &t.parent, &t.hash),
            JournalEntry::Answer(a) => key_of(&a.position, &a.parent, &a.hash),
            JournalEntry::Pending(p) => {
                by_key.insert(key_of(&p.position, &p.parent, &p.hash), p.item.clone());
                resolved.remove(p.item.id());
                continue;
            }
        };
        if let Some(item) = by_key.shift_remove(&key) {
            resolved.insert(item.id().to_string());
        }
    }
    let open = by_key
        .into_values()
        .map(|item| (item.id().to_string(), item))
        .collect();
    (open, resolved)
}

/// Journal positions in the order of the run: number by number ("1.0.t2" before "1.0.t10"), a
/// call before what happens inside it.
pub fn compare_journal_positions(a: &str, b: &str) -> std::cmp::Ordering {
    fn runs(s: &str) -> Vec<&str> {
        let mut out = vec![];
        let mut start = 0;
        let bytes = s.as_bytes();
        for i in 1..=bytes.len() {
            if i == bytes.len() || bytes[i].is_ascii_digit() != bytes[start].is_ascii_digit() {
                out.push(&s[start..i]);
                start = i;
            }
        }
        out
    }
    let (x, y) = (runs(a), runs(b));
    for (p, q) in x.iter().zip(&y) {
        if p == q {
            continue;
        }
        if let (Ok(m), Ok(n)) = (p.parse::<u128>(), q.parse::<u128>()) {
            return m.cmp(&n);
        }
        return p.cmp(q);
    }
    x.len().cmp(&y.len())
}

// ── one attempt's view of a run's journal, and its scopes ────────────────────────────────────

/// A tool call of a model response the journal has seen.
#[derive(Debug)]
pub(crate) struct CallRef {
    position: String,
    /// The model entry whose response asked for it.
    parent: String,
    /// The response was replayed: the call is looked up in the journal.
    replay: bool,
    questions: AtomicUsize,
    children: AtomicUsize,
    /// A run started inside this call parked.
    pub(crate) child_parked: AtomicBool,
}

impl CallRef {
    fn new(position: String, parent: String, replay: bool) -> Arc<Self> {
        Arc::new(CallRef {
            position,
            parent,
            replay,
            questions: AtomicUsize::new(0),
            children: AtomicUsize::new(0),
            child_parked: AtomicBool::new(false),
        })
    }
}

/// The tool call a piece of code runs inside: what a run started from it (a helper, an
/// in-process subagent) journals under, and where a question of the approval gate is kept.
#[derive(Clone)]
pub(crate) struct JournalCall {
    pub(crate) scope: Arc<JournalScope>,
    pub(crate) call: Arc<CallRef>,
}

/// The calls a text reply asks for (the prompted protocol): they carry no id of the model's, so
/// they are numbered in the order they run.
#[derive(Debug, Clone)]
struct Loose {
    position: String,
    parent: String,
    replay: bool,
    next: usize,
}

/// [`JournalScope::after_replay`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum AfterReplay {
    /// The same request again: the call was made again.
    Again,
    /// Another request.
    Other,
    /// No model call: the attempt ended at that reply.
    Nothing,
}

/// Where the last model call was, and what it asked.
#[derive(Debug, Clone)]
struct LastCall {
    base: String,
    n: usize,
    stage: &'static str,
    hash: String,
    replayed: bool,
}

#[derive(Default)]
struct State {
    segment: String,
    /// Recorded model calls so far, by position base.
    counts: HashMap<String, usize>,
    /// No more lookups: the journal ended, or the run diverged from it.
    live: bool,
    diverged: bool,
    /// Tool calls of the model responses seen, by tool-call id, until they run.
    calls: HashMap<String, Arc<CallRef>>,
    loose: Option<Loose>,
    /// The last model call of this scope's own (not one made inside a tool call).
    last: Option<LastCall>,
    /// A call of the current round is pending: the run parks at the end of the round.
    pending_round: bool,
    parked: bool,
    /// The messages the node was told since its last recorded call: they go on record with the
    /// next one.
    told: Vec<JournalTold>,
    /// What the model is shown of a tool result, by tool-call id (`{type, value}`): the
    /// recorded one of a replayed call, or the one just recorded - so a tool's own
    /// `to_model_output` is not asked again (the Node core's `outputs`).
    outputs: HashMap<String, Value>,
}

#[derive(Default)]
struct SessionState {
    used: HashSet<String>,
    /// What this attempt parks on, in the order of the calls in the run.
    items: Vec<ParkedItem>,
    positions: HashMap<String, String>,
    /// The recorded usage of the model calls replayed so far, not yet in the run's total.
    replayed: Usage,
    fatal: Option<Error>,
    parked: bool,
}

/// One attempt's view of a run's journal, shared by every scope of the run.
struct JournalSession {
    run_id: String,
    attempt: u32,
    hook: Arc<dyn RunJournal>,
    by_position: HashMap<String, Vec<JournalEntry>>,
    /// `answers`, checked: by item id.
    answers: HashMap<String, Value>,
    /// What was pending when this attempt started.
    pending_ids: HashSet<String>,
    st: Mutex<SessionState>,
    /// Stops the run the host started (a failed append).
    root_stop: CancellationToken,
    /// The host's `output_sanitizer`: a parked call's answer goes through it.
    output_sanitizer: Option<crate::config::OutputSanitizer>,
}

impl JournalSession {
    fn item_id(&self, position: &str, parent: &str, hash: &str) -> String {
        let digest = Sha256::digest(format!("{}\n{position}\n{parent}\n{hash}", self.run_id));
        let hex: String = digest.iter().map(|b| format!("{b:02x}")).collect();
        format!("p_{}", &hex[..32])
    }

    fn entry_id(&self, kind: &str, position: &str) -> String {
        format!("a{}:{kind}:{position}", self.attempt)
    }

    fn fatal(&self) -> Option<Error> {
        self.st.lock().unwrap().fatal.clone()
    }

    async fn append(&self, entry: JournalEntry) -> Result<()> {
        if let Some(fatal) = self.fatal() {
            return Err(fatal);
        }
        if let Err(err) = self.hook.append(&self.run_id, &entry).await {
            let e = Error::Journal(format!(
                "[journal] persistence.journal.append threw for run {} at {} ({}); the run stops - a call the journal does not know about would break the exact resume: {err}",
                self.run_id,
                entry.position(),
                entry.kind()
            ));
            self.st.lock().unwrap().fatal.get_or_insert(e.clone());
            self.root_stop.cancel();
            return Err(e);
        }
        Ok(())
    }
}

/// Where a model call is in the run.
pub(crate) struct ModelCallAt {
    /// Made inside a tool call (`<call>.m<k>`): looked up when that call's reply was replayed,
    /// and never the run's own place in the journal.
    inside: bool,
    base: String,
    n: usize,
    position: String,
    hash: String,
    stage: &'static str,
    hit: Option<JournalModelEntry>,
}

/// What the journal knows of one tool call.
pub(crate) enum CallState {
    /// Run it.
    Live,
    /// The recorded result: the tool does not run.
    Replay(JournalToolEntry),
    /// Deferred on an earlier attempt: answered from `answers`, or pending again.
    Pending(JournalPendingEntry),
}

/// The journal's view of one tool call.
pub(crate) struct ToolCallAt {
    pub(crate) call: Arc<CallRef>,
    hash: String,
    tool: String,
    tool_call_id: String,
    pub(crate) state: CallState,
}

/// A question of the approval gate the journal knows: its stable id, and what is on record or
/// given for it.
pub(crate) struct JournalQuestion {
    scope: Arc<JournalScope>,
    pub(crate) id: String,
    position: String,
    parent: String,
    hash: String,
    /// Answered on an earlier attempt: on record.
    pub(crate) recorded: Option<JournalApproval>,
    /// In `answers`.
    pub(crate) given: Option<JournalApproval>,
    /// Parked on an earlier attempt and not answered: parks again, nobody is asked.
    pub(crate) pending: bool,
    /// Whether the card parked on said the call can be undone.
    pub(crate) parked_undoable: Option<bool>,
    last_pending: Option<ParkedItem>,
}

impl JournalQuestion {
    /// The answer goes on record before the call goes on: a crash after it does not ask again.
    pub(crate) async fn record(&self, answer: &JournalApproval) -> Result<()> {
        let s = &self.scope.session;
        if self.given.is_some() {
            s.st.lock().unwrap().used.insert(self.id.clone());
        }
        s.append(JournalEntry::Answer(JournalAnswerEntry {
            id: s.entry_id("answer", &self.position),
            position: self.position.clone(),
            attempt: s.attempt,
            at: now_ms(),
            parent: self.parent.clone(),
            hash: self.hash.clone(),
            item_id: self.id.clone(),
            answer: JournalApproval {
                approved: answer.approved,
                reason: answer.reason.clone(),
                remember: answer.remember.filter(|r| *r),
                undoable: answer.undoable.filter(|u| *u),
            },
        }))
        .await
    }

    /// The question waits: on record as pending, and the run parks at the end of its round.
    pub(crate) async fn park(&self, request: Value) -> Result<()> {
        if let Some(item) = &self.last_pending {
            self.scope.hold_item(item.clone(), &self.position);
            return Ok(());
        }
        let s = &self.scope.session;
        let item = ParkedItem::Approval {
            id: self.id.clone(),
            request,
        };
        s.append(JournalEntry::Pending(JournalPendingEntry {
            id: s.entry_id("pending", &self.position),
            position: self.position.clone(),
            attempt: s.attempt,
            at: now_ms(),
            parent: self.parent.clone(),
            hash: self.hash.clone(),
            item: item.clone(),
        }))
        .await?;
        self.scope.hold_item(item, &self.position);
        Ok(())
    }
}

/// A run's place in the journal: the run the host started, or a run inside one of its tool
/// calls (a helper, an in-process subagent: its calls are recorded in the same journal, under
/// `<call position>/c<k>/`).
pub(crate) struct JournalScope {
    session: Arc<JournalSession>,
    prefix: String,
    parent: Option<JournalCall>,
    state: Mutex<State>,
    /// Stops this run: a park, or (the root) a failed append.
    stop: CancellationToken,
    emit: Mutex<Option<Emit>>,
}

/// The entries a store returned, checked: the ones that are not understood are left out.
fn understood(raw: Vec<Value>) -> (Vec<JournalEntry>, usize) {
    let total = raw.len();
    let entries: Vec<JournalEntry> = raw
        .into_iter()
        .filter_map(|v| serde_json::from_value::<JournalEntry>(v).ok())
        .collect();
    let ignored = total - entries.len();
    (entries, ignored)
}

/// The journal of a run that resumes: read, and checked entry by entry. A store that fails
/// refuses the resume.
pub(crate) async fn load_journal(
    hook: &dyn RunJournal,
    run_id: &str,
    warn: &(dyn Fn(&str) + Send + Sync),
) -> Result<Vec<JournalEntry>> {
    let raw = hook.load(run_id).await.map_err(|err| {
        Error::Journal(format!(
            "[resume] persistence.journal.load threw for run {run_id}; the resume was refused: {err}"
        ))
    })?;
    let (entries, ignored) = understood(raw);
    if ignored > 0 {
        warn(&format!(
            "[journal] {ignored} entr{} of run {run_id} not understood and ignored",
            if ignored == 1 { "y" } else { "ies" }
        ));
    }
    Ok(entries)
}

/// Without a journal: a parked run cannot be resumed, and nothing can be answered.
pub(crate) fn check_no_journal(
    run_id: &str,
    resumed_waiting: bool,
    answers: Option<&HashMap<String, Value>>,
) -> Result<()> {
    if resumed_waiting {
        return Err(Error::Config(format!(
            "Run \"{run_id}\" parked and waits for answers; resuming it needs config.persistence.journal"
        )));
    }
    if answers.is_some_and(|a| !a.is_empty()) {
        return Err(Error::Config(format!(
            "answers need config.persistence.journal: nothing of run \"{run_id}\" can be pending without it"
        )));
    }
    Ok(())
}

/// The segment of an Orchestrator-mode run's graph.
pub(crate) const GRAPH_SEGMENT: &str = "g";

impl JournalScope {
    /// The root scope of a run with a journal: `entries` are what a resume loaded, `parked`
    /// the items a `waiting` snapshot names, and `answers` are checked against what is pending -
    /// an answer that cannot be taken refuses the run before anything of it happened.
    pub(crate) fn open(
        hook: Arc<dyn RunJournal>,
        run_id: &str,
        attempt: u32,
        entries: Vec<JournalEntry>,
        parked: &[ParkedItem],
        answers: Option<&HashMap<String, Value>>,
        stop: CancellationToken,
    ) -> Result<Self> {
        let (mut open, resolved) = pending_of(&entries);
        for item in parked {
            if !resolved.contains(item.id()) && !open.contains_key(item.id()) {
                open.insert(item.id().to_string(), item.clone());
            }
        }
        let mut checked = HashMap::new();
        for (id, answer) in answers.into_iter().flatten() {
            let Some(item) = open.get(id) else {
                // Answered on an earlier resume and on record: the journal's answer stands (a
                // retried resume is not an error).
                if resolved.contains(id) {
                    continue;
                }
                return Err(Error::Config(format!(
                    "answers[\"{id}\"] was refused: no item with that id is pending in run \"{run_id}\""
                )));
            };
            if let Some(problem) = park_answer_problem(item.kind(), answer) {
                return Err(Error::Config(format!(
                    "answers[\"{id}\"] was refused: {problem}"
                )));
            }
            checked.insert(id.clone(), answer.clone());
        }
        let mut scope = Self::new(hook, run_id, attempt, entries, stop);
        let session = Arc::get_mut(&mut scope.session).expect("a new session");
        session.answers = checked;
        session.pending_ids = open.keys().cloned().collect();
        Ok(scope)
    }

    pub fn new(
        hook: Arc<dyn RunJournal>,
        run_id: &str,
        attempt: u32,
        entries: Vec<JournalEntry>,
        stop: CancellationToken,
    ) -> Self {
        let live = entries.is_empty();
        let mut by_position: HashMap<String, Vec<JournalEntry>> = HashMap::new();
        for e in entries {
            by_position
                .entry(e.position().to_string())
                .or_default()
                .push(e);
        }
        JournalScope {
            session: Arc::new(JournalSession {
                run_id: run_id.to_string(),
                attempt,
                hook,
                by_position,
                answers: HashMap::new(),
                pending_ids: HashSet::new(),
                st: Mutex::new(SessionState::default()),
                root_stop: stop.clone(),
                output_sanitizer: None,
            }),
            prefix: String::new(),
            parent: None,
            state: Mutex::new(State {
                segment: "0".into(),
                live,
                ..Default::default()
            }),
            stop,
            emit: Mutex::new(None),
        }
    }

    /// The scope of a run started inside `call` (a helper, an in-process subagent): its calls
    /// go into the same journal under `<call position>/c<k>/`, looked up when the call's
    /// response was replayed.
    pub(crate) fn nested(outer: &JournalCall, stop: CancellationToken) -> Self {
        let session = outer.scope.session.clone();
        let k = outer.call.children.fetch_add(1, Ordering::SeqCst);
        let prefix = format!("{}/c{k}/", outer.call.position);
        let live = !outer.call.replay || session.by_position.is_empty();
        JournalScope {
            session,
            prefix,
            parent: Some(outer.clone()),
            state: Mutex::new(State {
                segment: "0".into(),
                live,
                ..Default::default()
            }),
            stop,
            emit: Mutex::new(None),
        }
    }

    /// The place in this run's journal of one visit of a graph node (the Orchestrator mode):
    /// `g/<node>#<visit>`, the same on every attempt, so the run started for the visit
    /// ([`JournalScope::nested`] under it) records its calls there and a resume replays an
    /// interrupted visit from them instead of making its calls again.
    pub(crate) fn visit_call(self: &Arc<Self>, node: &str, visit: u32) -> JournalCall {
        let position = format!("{}g/{node}#{visit}", self.prefix);
        let inside = format!("{position}/");
        let replay = self
            .session
            .by_position
            .keys()
            .any(|k| k.starts_with(&inside));
        JournalCall {
            scope: self.clone(),
            call: CallRef::new(position, String::new(), replay),
        }
    }

    /// The tool call that runs a graph node's visit on a subagent worker: no model asked for it,
    /// so it is journaled under the visit's own place, the same on every attempt.
    pub(crate) fn visit_tool_call(self: &Arc<Self>, tool_call_id: &str, node: &str, visit: u32) {
        let JournalCall { call, .. } = self.visit_call(node, visit);
        let replay = call.replay || self.session.by_position.contains_key(&call.position);
        self.state.lock().unwrap().calls.insert(
            tool_call_id.to_string(),
            CallRef::new(call.position.clone(), String::new(), replay),
        );
    }

    /// Something of this run waits for an answer from outside: the run parks at the round's end.
    pub(crate) fn round_pending(&self) -> bool {
        self.state.lock().unwrap().pending_round
    }

    /// A scope inside a tool call of another run.
    pub(crate) fn is_nested(&self) -> bool {
        self.parent.is_some()
    }

    /// Where `journal.diverged` is announced.
    pub fn attach(&self, emit: Emit) {
        *self.emit.lock().unwrap() = Some(emit);
    }

    /// A new segment of the run starts: before the loop `0`, an iteration `1`, `2`, ..., the
    /// graph `g`, the answer `f`.
    pub fn start_segment(&self, segment: &str) {
        let mut s = self.state.lock().unwrap();
        s.segment = segment.to_string();
        s.loose = None;
        s.pending_round = false;
        if self.parent.is_none() {
            self.session.st.lock().unwrap().items.clear();
        }
    }

    /// The failed append that stopped the run, if one did.
    pub fn fatal(&self) -> Option<Error> {
        self.session.fatal()
    }

    /// The run the host started parked: what it waits for, in the order of the calls.
    pub(crate) fn parked_items(&self) -> Option<Vec<ParkedItem>> {
        let st = self.session.st.lock().unwrap();
        st.parked.then(|| st.items.clone())
    }

    /// This scope's run parked (a run inside a tool call: it ends, and the call is pending).
    pub(crate) fn scope_parked(&self) -> bool {
        self.state.lock().unwrap().parked
    }

    /// The answers this attempt was given and never reached (the run diverged before them).
    pub(crate) fn unused_answers(&self) -> Vec<String> {
        let st = self.session.st.lock().unwrap();
        let mut ids: Vec<String> = self
            .session
            .answers
            .keys()
            .filter(|id| !st.used.contains(*id))
            .cloned()
            .collect();
        ids.sort();
        ids
    }

    /// The recorded usage of the calls replayed since the last time, for the run's own total
    /// (only the run the host started takes it).
    pub fn take_replayed_usage(&self) -> Option<Usage> {
        if self.parent.is_some() {
            return None;
        }
        let mut s = self.session.st.lock().unwrap();
        if s.replayed.total_tokens == 0 && s.replayed.input_tokens == 0 {
            return None;
        }
        Some(std::mem::take(&mut s.replayed))
    }

    fn diverge(&self, position: &str, kind: &str, stage: Option<&str>) {
        {
            let mut s = self.state.lock().unwrap();
            if s.diverged {
                return;
            }
            s.diverged = true;
        }
        let emit = self.emit.lock().unwrap().clone();
        if let Some(emit) = emit {
            emit(AgentEvent::JournalDiverged {
                position: position.to_string(),
                kind: kind.to_string(),
                stage: stage.map(str::to_string),
            });
        }
    }

    // The items of a round are held as their records land - two calls of one round race for
    // that - and listed in the order of the calls: the same list on every attempt.
    fn hold_item(&self, item: ParkedItem, position: &str) {
        {
            let mut st = self.session.st.lock().unwrap();
            if !st.items.iter().any(|i| i.id() == item.id()) {
                st.positions
                    .insert(item.id().to_string(), position.to_string());
                st.items.push(item);
                let positions = st.positions.clone();
                st.items.sort_by(|a, b| {
                    compare_journal_positions(
                        positions.get(a.id()).map_or("", String::as_str),
                        positions.get(b.id()).map_or("", String::as_str),
                    )
                });
            }
        }
        self.state.lock().unwrap().pending_round = true;
    }

    // The round is over and something of it is pending: this run stops. A run inside a tool
    // call stops alone and marks that call (its round parks the run above it in turn); the run
    // the host started stops for good - the runner writes the `waiting` snapshot.
    fn park(&self) -> Error {
        {
            let mut s = self.state.lock().unwrap();
            s.pending_round = false;
            s.parked = true;
        }
        match &self.parent {
            Some(outer) => {
                outer.call.child_parked.store(true, Ordering::SeqCst);
                outer.scope.state.lock().unwrap().pending_round = true;
            }
            None => self.session.st.lock().unwrap().parked = true,
        }
        self.stop.cancel();
        Error::RunParked
    }

    /// What the record holds after the last model call, when that one was replayed; `None` for
    /// a live call. Read where a call is made again because a default output cap cut it off: on
    /// a resume the record decides, not what the agent has learnt since about the stage.
    pub(crate) fn after_replay(&self) -> Option<AfterReplay> {
        let s = self.state.lock().unwrap();
        let last = s.last.as_ref().filter(|l| l.replayed)?;
        let next = format!("{}{}", last.base, last.n + 1);
        let mut models = self
            .session
            .by_position
            .get(&next)
            .into_iter()
            .flatten()
            .filter_map(|e| match e {
                JournalEntry::Model(m) => Some(m),
                _ => None,
            })
            .peekable();
        Some(if models.peek().is_none() {
            AfterReplay::Nothing
        } else if models.any(|m| m.stage == last.stage && m.hash == last.hash) {
            AfterReplay::Again
        } else {
            AfterReplay::Other
        })
    }

    /// The step's tool loop ended: if a call of its last round is pending, the run parks now.
    pub(crate) fn round_end(&self) -> Result<()> {
        if self.state.lock().unwrap().pending_round {
            return Err(self.park());
        }
        Ok(())
    }

    /// The record of this scope's own next model call: the first one after the last, while the
    /// record is still followed.
    fn next_recorded(&self) -> Option<&JournalModelEntry> {
        let last = {
            let s = self.state.lock().unwrap();
            if s.live {
                return None;
            }
            s.last.as_ref().map(|l| format!("{}{}", l.base, l.n))
        }?;
        let own = |p: &str| {
            p.strip_prefix(&self.prefix)
                .is_some_and(|own| !own.contains('/') && own.matches('.').count() == 1)
        };
        self.session
            .by_position
            .iter()
            .filter(|(p, _)| own(p) && compare_journal_positions(p, &last).is_gt())
            .filter_map(|(p, v)| {
                let newest = v.iter().rev().find_map(|e| match e {
                    JournalEntry::Model(m) => Some(m),
                    _ => None,
                })?;
                Some((p, newest))
            })
            .min_by(|(a, _), (b, _)| compare_journal_positions(a, b))
            .map(|(_, m)| m)
    }

    /// The messages a graph's node is told before its next model call. While its record is
    /// followed: the ones on record there, and no other - with another one, or without one of
    /// them, the request is not the recorded one, and a write already made would be made again.
    /// Past the record: `live`'s. Either way they go on record with the call when it is made: its
    /// request may differ from the recorded one for another reason (other settings).
    pub(crate) fn tell(&self, live: impl FnOnce() -> Vec<JournalTold>) -> Vec<JournalTold> {
        let told = match self.next_recorded() {
            Some(next) => next.told.clone().unwrap_or_default(),
            None => live(),
        };
        self.state.lock().unwrap().told.extend(told.iter().cloned());
        told
    }

    /// Whether a node of this scope was told anything on an earlier attempt: its prompts are then
    /// worded as they were, whatever this attempt's `steer_nodes` says.
    pub(crate) fn was_told(&self) -> bool {
        self.session.by_position.iter().any(|(p, v)| {
            p.starts_with(&self.prefix)
                && v.iter()
                    .any(|e| matches!(e, JournalEntry::Model(m) if m.told.is_some()))
        })
    }

    fn begin_model_call(
        &self,
        stage: &'static str,
        options: &CallOptions,
        inside: Option<&CallRef>,
    ) -> Result<ModelCallAt> {
        // The end of a tool round with a pending call: the next model call is not made.
        if self.state.lock().unwrap().pending_round {
            return Err(self.park());
        }
        let hash = request_hash(options);
        let (base, mut n, look_up) = {
            let mut s = self.state.lock().unwrap();
            let (base, look_up) = match inside {
                // A call made inside a tool call is looked up when that call's reply was
                // replayed; the calls of the run itself until the run is live.
                Some(call) => (format!("{}.m", call.position), call.replay),
                None => {
                    s.loose = None;
                    (format!("{}{}.", self.prefix, s.segment), !s.live)
                }
            };
            let n = s.counts.get(&base).copied().unwrap_or(0);
            (base, n, look_up)
        };
        let mut position = format!("{base}{n}");
        let mut hit = None;
        if look_up {
            let models_at = |position: &str| -> Vec<&JournalModelEntry> {
                self.session
                    .by_position
                    .get(position)
                    .into_iter()
                    .flatten()
                    .filter_map(|e| match e {
                        JournalEntry::Model(m) => Some(m),
                        _ => None,
                    })
                    .collect()
            };
            let hit_of = |at: &[&JournalModelEntry]| {
                at.iter()
                    .rev()
                    .find(|e| e.stage == stage && e.hash == hash)
                    .map(|e| (*e).clone())
            };
            let here = models_at(&position);
            hit = hit_of(&here);
            // The graph's own calls (its editor, its routes): the ones of the visits and the
            // boundaries a resume answers from the snapshot are not made again, so this one may
            // be further on.
            let graph = inside.is_none()
                && self.parent.is_none()
                && self.state.lock().unwrap().segment == GRAPH_SEGMENT;
            if hit.is_none() && graph {
                for at in n + 1.. {
                    let further = format!("{base}{at}");
                    let there = models_at(&further);
                    if there.is_empty() {
                        break;
                    }
                    hit = hit_of(&there);
                    if hit.is_some() {
                        (n, position) = (at, further);
                        break;
                    }
                }
            }
            if hit.is_none() {
                if inside.is_none() {
                    self.state.lock().unwrap().live = true;
                }
                if !here.is_empty() {
                    self.diverge(&position, "model", Some(stage));
                }
            }
        }
        Ok(ModelCallAt {
            inside: inside.is_some(),
            base,
            n,
            position,
            hash,
            stage,
            hit,
        })
    }

    fn finish_model_call(&self, at: &ModelCallAt, entry_id: &str, ids: &[String], replay: bool) {
        let mut s = self.state.lock().unwrap();
        s.counts.insert(at.base.clone(), at.n + 1);
        for (i, id) in ids.iter().enumerate() {
            s.calls.insert(
                id.clone(),
                CallRef::new(
                    format!("{}.t{i}", at.position),
                    entry_id.to_string(),
                    replay,
                ),
            );
        }
        // A call inside a tool call: the run's numbering of a text reply's calls goes on
        // untouched.
        if at.inside {
            return;
        }
        s.last = Some(LastCall {
            base: at.base.clone(),
            n: at.n,
            stage: at.stage,
            hash: at.hash.clone(),
            replayed: replay,
        });
        s.loose = ids.is_empty().then(|| Loose {
            position: at.position.clone(),
            parent: entry_id.to_string(),
            replay,
            next: 0,
        });
    }

    fn replayed(&self, at: &ModelCallAt, entry: &JournalModelEntry) {
        self.session.st.lock().unwrap().replayed.add(&entry.usage);
        if !at.inside {
            // On record already, with this very call.
            self.state.lock().unwrap().told.clear();
        }
        let ids: Vec<String> = entry
            .response
            .content
            .iter()
            .filter_map(|p| match p {
                JournalPart::ToolCall { tool_call_id, .. } => Some(tool_call_id.clone()),
                _ => None,
            })
            .collect();
        self.finish_model_call(at, &entry.id, &ids, true);
    }

    async fn record_model(
        &self,
        at: &ModelCallAt,
        call: &str,
        response: &ModelResponse,
    ) -> Result<()> {
        let s = &self.session;
        let entry = JournalModelEntry {
            id: s.entry_id("model", &at.position),
            position: at.position.clone(),
            attempt: s.attempt,
            at: now_ms(),
            stage: at.stage.to_string(),
            hash: at.hash.clone(),
            call: call.to_string(),
            response: record_of(response),
            usage: response.usage,
            told: (!at.inside)
                .then(|| std::mem::take(&mut self.state.lock().unwrap().told))
                .filter(|told| !told.is_empty()),
        };
        let id = entry.id.clone();
        s.append(JournalEntry::Model(entry)).await?;
        let ids: Vec<String> = response
            .tool_calls
            .iter()
            .map(|c| c.tool_call_id.clone())
            .collect();
        self.finish_model_call(at, &id, &ids, false);
        Ok(())
    }

    /// The journal's view of one tool call, or `None` when it has none (not a call of a
    /// response this run's model gave).
    pub fn begin_tool_call(
        &self,
        tool: &str,
        input: &Value,
        tool_call_id: &str,
    ) -> Option<ToolCallAt> {
        let call = {
            let mut s = self.state.lock().unwrap();
            match s.calls.remove(tool_call_id) {
                Some(r) => Some(r),
                None => s.loose.as_mut().map(|l| {
                    let position = format!("{}.t{}", l.position, l.next);
                    l.next += 1;
                    CallRef::new(position, l.parent.clone(), l.replay)
                }),
            }
        }?;
        let hash = tool_call_hash(tool, input);
        let mut state = CallState::Live;
        if call.replay {
            let mine: Vec<&JournalEntry> = self
                .session
                .by_position
                .get(&call.position)
                .map(|v| {
                    v.iter()
                        .filter(|e| match e {
                            JournalEntry::Tool(t) => t.parent == call.parent,
                            JournalEntry::Pending(p) => {
                                p.parent == call.parent && matches!(p.item, ParkedItem::Tool { .. })
                            }
                            _ => false,
                        })
                        .collect()
                })
                .unwrap_or_default();
            let found = mine.iter().rev().find(|e| match e {
                JournalEntry::Tool(t) => t.hash == hash && t.tool == tool,
                JournalEntry::Pending(p) => p.hash == hash,
                _ => false,
            });
            match found {
                Some(JournalEntry::Tool(t)) => state = CallState::Replay(t.clone()),
                Some(JournalEntry::Pending(p)) => state = CallState::Pending(p.clone()),
                _ if !mine.is_empty() => self.diverge(&call.position, "tool", None),
                _ => {}
            }
        }
        // A replayed result is shown to the model as it was recorded.
        if let CallState::Replay(t) = &state
            && t.ok
            && let Some(model) = &t.model
        {
            self.set_shown(tool_call_id, model.clone());
        }
        Some(ToolCallAt {
            call,
            hash,
            tool: tool.to_string(),
            tool_call_id: tool_call_id.to_string(),
            state,
        })
    }

    fn set_shown(&self, tool_call_id: &str, model: Value) {
        self.state
            .lock()
            .unwrap()
            .outputs
            .insert(tool_call_id.to_string(), model);
    }

    /// What the model is shown of a result the journal recorded or handed back (`{type,
    /// value}`), once; `None` when it holds none for the call.
    pub(crate) fn take_shown(&self, tool_call_id: &str) -> Option<Value> {
        self.state.lock().unwrap().outputs.remove(tool_call_id)
    }

    fn tool_entry(&self, at: &ToolCallAt, ok: bool) -> JournalToolEntry {
        let s = &self.session;
        JournalToolEntry {
            id: s.entry_id("tool", &at.call.position),
            position: at.call.position.clone(),
            attempt: s.attempt,
            at: now_ms(),
            parent: at.call.parent.clone(),
            tool: at.tool.clone(),
            hash: at.hash.clone(),
            ok,
            model: None,
            output: None,
            error: None,
            answered: None,
        }
    }

    pub async fn record_tool_result(
        &self,
        at: &ToolCallAt,
        result: &std::result::Result<Value, Error>,
        shown: Option<Value>,
        keep_chars: usize,
        answered: bool,
    ) -> Result<()> {
        let mut entry = self.tool_entry(at, result.is_ok());
        entry.answered = answered.then_some(true);
        match result {
            Ok(output) => {
                let model = shown.unwrap_or_else(|| {
                    crate::tools::tool::default_model_output(output).to_record()
                });
                self.set_shown(&at.tool_call_id, model.clone());
                let kept = keep_chars == 0 || crate::util::len16(&output.to_string()) <= keep_chars;
                if kept && *output != model {
                    entry.output = Some(output.clone());
                }
                entry.model = Some(model);
            }
            Err(err) => {
                entry.error = Some(JournalError {
                    name: err.name().to_string(),
                    message: err.to_string(),
                });
            }
        }
        self.session.append(JournalEntry::Tool(entry)).await
    }

    /// A call refused before it made any change, as one that could no longer be undone: its
    /// failure is on record under a name of its own, which a resume reads.
    pub(crate) async fn record_unmade_refusal(&self, at: &ToolCallAt, error: &Error) -> Result<()> {
        let mut entry = self.tool_entry(at, false);
        entry.error = Some(JournalError {
            name: crate::undo::NOT_KEPT_ERROR.into(),
            message: error.to_string(),
        });
        self.session.append(JournalEntry::Tool(entry)).await
    }

    /// The tool returned [`defer_result`]: the call is on record as pending, and the run parks
    /// at the end of its round.
    pub(crate) async fn defer_call(
        &self,
        at: &ToolCallAt,
        note: Option<String>,
        input: &Value,
        step: Option<crate::loop_types::PlanStep>,
        subagent: Option<crate::events::SubagentRef>,
    ) -> Result<()> {
        let s = &self.session;
        let item = ParkedItem::Tool {
            id: s.item_id(&at.call.position, &at.call.parent, &at.hash),
            tool_name: at.tool.clone(),
            input: input.clone(),
            note,
            step: step.map(Box::new),
            subagent,
        };
        s.append(JournalEntry::Pending(JournalPendingEntry {
            id: s.entry_id("pending", &at.call.position),
            position: at.call.position.clone(),
            attempt: s.attempt,
            at: now_ms(),
            parent: at.call.parent.clone(),
            hash: at.hash.clone(),
            item: item.clone(),
        }))
        .await?;
        self.hold_item(item, &at.call.position);
        Ok(())
    }

    /// The id of the item the call would park as.
    pub(crate) fn item_id_of(&self, at: &ToolCallAt) -> String {
        self.session
            .item_id(&at.call.position, &at.call.parent, &at.hash)
    }

    /// A call deferred on an earlier attempt: answered from `answers` (cleaned, recorded, then
    /// what the model is shown), or pending again.
    pub(crate) async fn answer_deferred(
        &self,
        at: &ToolCallAt,
        entry: &JournalPendingEntry,
        shown: &(dyn Fn(Value) -> futures::future::BoxFuture<'static, Value> + Send + Sync),
        words: Option<&(dyn Fn(&Value, &str) -> Value + Send + Sync)>,
    ) -> Result<Value> {
        let s = &self.session;
        let id = entry.item.id().to_string();
        let Some(answer) = s.answers.get(&id).cloned() else {
            self.hold_item(entry.item.clone(), &at.call.position);
            return Ok(Value::String(PENDING_OUTPUT.into()));
        };
        s.st.lock().unwrap().used.insert(id.clone());
        // The tool words the answer itself (a question: checked, announced); what it makes -
        // through the host's sanitizer - is recorded like any result.
        if let Some(words) = words {
            let given = match answer.get("error") {
                Some(_) => answer.clone(),
                None => json!({"output": clean_json(answer.get("output").unwrap_or(&Value::Null))}),
            };
            let made = self.sanitized(&at.tool, words(&given, &id)).await;
            let model = shown(made.clone()).await;
            self.record_tool_result(at, &Ok(made.clone()), Some(model), 0, true)
                .await?;
            return Ok(made);
        }
        if let Some(error) = answer.get("error") {
            let message = clean_text(error.as_str().unwrap_or(""), JOURNAL_ERROR_CHARS);
            let mut e = self.tool_entry(at, false);
            e.error = Some(JournalError {
                name: "ToolResultError".into(),
                message: message.clone(),
            });
            e.answered = Some(true);
            s.append(JournalEntry::Tool(e)).await?;
            return Err(Error::ToolResult(message));
        }
        // Untrusted: cleaned, then the host's sanitizer, then the tool's output cap - what any
        // tool result goes through.
        let output = self
            .sanitized(
                &at.tool,
                clean_json(answer.get("output").unwrap_or(&Value::Null)),
            )
            .await;
        let model = shown(output.clone()).await;
        self.record_tool_result(at, &Ok(output.clone()), Some(model), 0, true)
            .await?;
        Ok(output)
    }

    /// The host's `output_sanitizer` for this run's journal (set when it is opened).
    pub(crate) fn with_output_sanitizer(
        mut self,
        sanitizer: Option<crate::config::OutputSanitizer>,
    ) -> Self {
        Arc::get_mut(&mut self.session)
            .expect("a journal session that is not shared yet")
            .output_sanitizer = sanitizer;
        self
    }

    /// `output` through the host's `output_sanitizer` (a failure: the placeholder).
    async fn sanitized(&self, tool: &str, output: Value) -> Value {
        match &self.session.output_sanitizer {
            None => output,
            Some(sanitize) => sanitize(tool, output).await.unwrap_or_else(|_| {
                Value::String(crate::config::OUTPUT_SANITIZER_PLACEHOLDER.into())
            }),
        }
    }

    /// The hashes of the questions about `call` whose card said it can be undone, parked on
    /// or answered: empty on a run that has no such record.
    pub(crate) fn told_undoable(&self, call: &CallRef) -> Vec<&str> {
        let asked = format!("{}.q", call.position);
        self.session
            .by_position
            .iter()
            .filter(|(position, _)| position.starts_with(&asked))
            .flat_map(|(_, entries)| entries)
            .filter_map(|e| match e {
                JournalEntry::Answer(a) if a.parent == call.parent => {
                    (a.answer.undoable == Some(true)).then_some(a.hash.as_str())
                }
                JournalEntry::Pending(p) if p.parent == call.parent => match &p.item {
                    ParkedItem::Approval { request, .. } => (request.get("undoable")
                        == Some(&Value::Bool(true)))
                    .then_some(p.hash.as_str()),
                    _ => None,
                },
                _ => None,
            })
            .collect()
    }

    /// The journal's view of a question of the approval gate asked inside `call`.
    pub(crate) fn question(
        self: &Arc<Self>,
        call: &Arc<CallRef>,
        tool: &str,
        input: &Value,
    ) -> JournalQuestion {
        self.question_of(call, "tool", tool, input, None)
    }

    /// [`JournalScope::question`] of a kind (`tool` | `skill`: an MCP skill's consent card).
    /// `about` is hashed with it: the `skill` of that card, or the `site` of a question about one
    /// (`egress.ask`), so that an answer about one is never taken for another.
    pub(crate) fn question_of(
        self: &Arc<Self>,
        call: &Arc<CallRef>,
        kind: &str,
        tool: &str,
        input: &Value,
        about: Option<(&str, Value)>,
    ) -> JournalQuestion {
        let s = &self.session;
        let position = format!(
            "{}.q{}",
            call.position,
            call.questions.fetch_add(1, Ordering::SeqCst)
        );
        let mut what = json!({"kind": kind, "tool": tool, "input": input});
        if let Some((key, about)) = about {
            what[key] = about;
        }
        let hash = journal_hash(&what);
        let id = s.item_id(&position, &call.parent, &hash);
        let mine: Vec<&JournalEntry> = s
            .by_position
            .get(&position)
            .map(|v| {
                v.iter()
                    .filter(|e| match e {
                        JournalEntry::Answer(a) => a.parent == call.parent && a.hash == hash,
                        JournalEntry::Pending(p) => p.parent == call.parent && p.hash == hash,
                        _ => false,
                    })
                    .collect()
            })
            .unwrap_or_default();
        let last = mine.last();
        // What the card of a question parked on said of undoing the call, answered since or not.
        let parked_undoable = mine.iter().rev().find_map(|e| match e {
            JournalEntry::Pending(p) => match &p.item {
                ParkedItem::Approval { request, .. } => {
                    Some(request.get("undoable") == Some(&Value::Bool(true)))
                }
                _ => None,
            },
            _ => None,
        });
        JournalQuestion {
            parked_undoable,
            scope: self.clone(),
            recorded: match last {
                Some(JournalEntry::Answer(a)) => Some(a.answer.clone()),
                _ => None,
            },
            given: s.answers.get(&id).map(approval_of),
            pending: matches!(last, Some(JournalEntry::Pending(_))) || s.pending_ids.contains(&id),
            last_pending: match last {
                Some(JournalEntry::Pending(p)) => Some(p.item.clone()),
                _ => None,
            },
            id,
            position,
            parent: call.parent.clone(),
            hash,
        }
    }
}

/// The value of what the model was shown (the Node core's `valueOfModelOutput`).
fn value_of_model_output(model: &Value) -> Value {
    match model.get("type").and_then(Value::as_str) {
        Some("text" | "json" | "error-text" | "error-json" | "content") => {
            model.get("value").cloned().unwrap_or(Value::Null)
        }
        Some("execution-denied") => model
            .get("reason")
            .cloned()
            .unwrap_or_else(|| Value::String("denied".into())),
        _ => model.clone(),
    }
}

pub(crate) fn replayed_result(entry: &JournalToolEntry) -> std::result::Result<Value, Error> {
    if entry.ok {
        return Ok(entry
            .output
            .clone()
            .or_else(|| entry.model.as_ref().map(value_of_model_output))
            .unwrap_or(Value::Null));
    }
    let (name, message) = match &entry.error {
        Some(e) => (e.name.as_str(), e.message.clone()),
        None => ("Error", "tool call failed".to_string()),
    };
    Err(match name {
        "ToolDeniedError" => Error::ToolDenied(message),
        "ToolBudgetError" => Error::ToolBudget(message),
        "AI_InvalidToolInputError" => Error::InvalidToolInput(message),
        "ToolResultError" => Error::ToolResult(message),
        _ => Error::Other(message),
    })
}

/// An error worth recording as the call's result: the tool's own failure or a refusal the
/// model read - not a stop, and not a failure of the journal itself.
pub(crate) fn worth_recording(err: &Error, cancel: &CancellationToken) -> bool {
    !cancel.is_cancelled()
        && !err.is_abort()
        && !matches!(
            err,
            Error::Journal(_) | Error::RunParked | Error::RunLease { .. }
        )
}

pub(crate) fn worth_recording_result(
    result: &std::result::Result<Value, Error>,
    cancel: &CancellationToken,
) -> bool {
    match result {
        Ok(_) => true,
        Err(err) => worth_recording(err, cancel),
    }
}

// ── the model, journaled ─────────────────────────────────────────────────────────────────────

/// A run's model behind its journal: a recorded response is replayed, a live one is recorded
/// before its tool calls are let through.
pub(crate) struct JournaledModel {
    pub inner: Arc<dyn LanguageModel>,
    pub stage: &'static str,
    pub scope: Arc<JournalScope>,
    /// A model a tool calls inside its own call (`ToolRun::model`): journaled under it.
    pub inside: Option<Arc<CallRef>>,
}

#[async_trait]
impl LanguageModel for JournaledModel {
    fn provider(&self) -> &str {
        self.inner.provider()
    }

    fn model_id(&self) -> &str {
        self.inner.model_id()
    }

    fn context_window_tokens(&self) -> Option<u64> {
        self.inner.context_window_tokens()
    }

    fn stream_retry(&self) -> Option<StreamRetry> {
        self.inner.stream_retry()
    }

    async fn do_stream(&self, options: CallOptions) -> Result<PartStream> {
        let at = self
            .scope
            .begin_model_call(self.stage, &options, self.inside.as_deref())?;
        if let Some(hit) = &at.hit {
            self.scope.replayed(&at, hit);
            let parts = parts_of(&hit.response);
            return Ok(futures::stream::iter(parts.into_iter().map(Ok)).boxed());
        }
        let mut inner = self.inner.do_stream(options).await?;
        let scope = self.scope.clone();
        let stream = async_stream::stream! {
            let mut seen = ModelResponse::default();
            // Held until the response is complete and on record: whoever reads this stream
            // never learns of a tool call the journal does not have. The crate's own tool loop
            // runs a reply's calls only after its stream ended, so a whole RUN behaves the same
            // with or without this hold - which is why its test is of this stream itself (the
            // tests below), not of a run. It is kept as the wrapper's contract: a reader that
            // starts a call as its part arrives (as the AI SDK's stream does in the Node core)
            // would otherwise run a tool before its reply is on record.
            let mut held: Vec<StreamPart> = vec![];
            let mut finish: Option<StreamPart> = None;
            while let Some(part) = inner.next().await {
                match part {
                    Err(err) => {
                        yield Err(err);
                        return;
                    }
                    Ok(part @ StreamPart::ToolCall(_)) => {
                        seen.push(part.clone());
                        held.push(part);
                    }
                    Ok(part @ StreamPart::Finish { .. }) => {
                        seen.push(part.clone());
                        finish = Some(part);
                    }
                    Ok(part) => {
                        seen.push(part.clone());
                        yield Ok(part);
                    }
                }
            }
            if let Err(err) = scope.record_model(&at, "stream", &seen).await {
                yield Err(err);
                return;
            }
            for part in held {
                yield Ok(part);
            }
            if let Some(part) = finish {
                yield Ok(part);
            }
        };
        Ok(stream.boxed())
    }

    async fn do_generate(&self, options: CallOptions) -> Result<ModelResponse> {
        let at = self
            .scope
            .begin_model_call(self.stage, &options, self.inside.as_deref())?;
        if let Some(hit) = &at.hit {
            self.scope.replayed(&at, hit);
            let mut out = ModelResponse::default();
            for part in parts_of(&hit.response) {
                out.push(part);
            }
            return Ok(out);
        }
        let response = self.inner.do_generate(options).await?;
        self.scope.record_model(&at, "generate", &response).await?;
        Ok(response)
    }
}

/// The model wrapper by itself: what its stream hands on, and when.
#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};

    /// A model whose every reply is some text, a tool call, more text and the end.
    struct Scripted;

    #[async_trait]
    impl LanguageModel for Scripted {
        fn provider(&self) -> &str {
            "test"
        }

        fn model_id(&self) -> &str {
            "scripted"
        }

        async fn do_stream(&self, _options: CallOptions) -> Result<PartStream> {
            let parts = vec![
                StreamPart::TextDelta("I will look. ".into()),
                StreamPart::ToolCall(ModelToolCall {
                    tool_call_id: "call_1".into(),
                    tool_name: "look".into(),
                    input_text: "{}".into(),
                    signature: None,
                }),
                StreamPart::TextDelta("One moment.".into()),
                StreamPart::Finish {
                    finish_reason: FinishReason::ToolCalls,
                    usage: Usage::default(),
                },
            ];
            Ok(futures::stream::iter(parts.into_iter().map(Ok)).boxed())
        }
    }

    /// A journal that can be told to refuse every entry.
    #[derive(Default)]
    struct Journal {
        kept: MemoryRunJournal,
        full: AtomicBool,
    }

    #[async_trait]
    impl RunJournal for Journal {
        async fn append(&self, run_id: &str, entry: &JournalEntry) -> Result<()> {
            if self.full.load(Ordering::SeqCst) {
                return Err(Error::msg("the disk is full"));
            }
            self.kept.append(run_id, entry).await
        }

        async fn load(&self, run_id: &str) -> Result<Vec<Value>> {
            self.kept.load(run_id).await
        }
    }

    fn journaled(journal: &Arc<Journal>) -> JournaledModel {
        JournaledModel {
            inner: Arc::new(Scripted),
            stage: "executor",
            scope: Arc::new(JournalScope::new(
                journal.clone(),
                "run",
                1,
                vec![],
                CancellationToken::new(),
            )),
            inside: None,
        }
    }

    /// A resume decides "was this call made again" from the record alone.
    #[tokio::test]
    async fn a_replayed_call_says_whether_it_was_made_again() {
        let ask = |text: &str| CallOptions {
            messages: vec![ModelMessage::user(text)],
            ..Default::default()
        };
        let journal = Arc::new(Journal::default());
        let live = journaled(&journal);
        // Made again (the same request twice), then another request.
        for text in ["step", "step", "other"] {
            let mut stream = live.do_stream(ask(text)).await.unwrap();
            while stream.next().await.is_some() {}
            assert_eq!(live.scope.after_replay(), None, "a live call");
        }
        let entries: Vec<JournalEntry> = journal
            .kept
            .entries("run")
            .into_iter()
            .map(|v| serde_json::from_value(v).unwrap())
            .collect();
        let replay = JournaledModel {
            scope: Arc::new(JournalScope::new(
                journal.clone(),
                "run",
                2,
                entries,
                CancellationToken::new(),
            )),
            ..live
        };
        for (text, then) in [
            ("step", AfterReplay::Again),
            ("step", AfterReplay::Other),
            ("other", AfterReplay::Nothing),
        ] {
            let mut stream = replay.do_stream(ask(text)).await.unwrap();
            while stream.next().await.is_some() {}
            assert_eq!(replay.scope.after_replay(), Some(then), "{text}");
        }
    }

    // ── what a graph's node was told ────────────────────────────────────────────────────────

    fn ask(text: &str) -> CallOptions {
        CallOptions {
            messages: vec![ModelMessage::user(text)],
            ..Default::default()
        }
    }

    fn say(text: &str) -> Vec<JournalTold> {
        vec![JournalTold {
            id: format!("id-{text}"),
            text: text.to_string(),
        }]
    }

    fn kept(journal: &Arc<Journal>) -> Vec<JournalEntry> {
        understood(journal.kept.entries("run")).0
    }

    fn told_of(entry: &JournalEntry) -> Option<Vec<JournalTold>> {
        match entry {
            JournalEntry::Model(m) => m.told.clone(),
            _ => panic!("not a model call"),
        }
    }

    /// A run of the journal, with everything on record or as if nothing was.
    fn attempt(journal: &Arc<Journal>, n: u32, resumed: bool) -> JournaledModel {
        JournaledModel {
            scope: Arc::new(JournalScope::new(
                journal.clone(),
                "run",
                n,
                if resumed { kept(journal) } else { vec![] },
                CancellationToken::new(),
            )),
            ..journaled(journal)
        }
    }

    /// The same run's model as a tool of the first reply calls it.
    fn in_a_tool(model: &JournaledModel, replay: bool) -> JournaledModel {
        JournaledModel {
            inner: model.inner.clone(),
            stage: "executor",
            scope: model.scope.clone(),
            inside: Some(CallRef::new("0.0.t0".into(), String::new(), replay)),
        }
    }

    #[tokio::test]
    async fn guard_what_was_told_is_read_at_the_nodes_own_next_call_only() {
        let journal = Arc::new(Journal::default());
        let live = attempt(&journal, 1, false);
        live.do_generate(ask("a")).await.unwrap();
        in_a_tool(&live, false).do_generate(ask("t")).await.unwrap();
        // A run inside the tool.
        let nested = |model: &JournaledModel| JournaledModel {
            scope: Arc::new(JournalScope::nested(
                &JournalCall {
                    scope: model.scope.clone(),
                    call: CallRef::new("0.0.t0".into(), String::new(), true),
                },
                CancellationToken::new(),
            )),
            ..journaled(&journal)
        };
        nested(&live).do_generate(ask("c")).await.unwrap();
        assert_eq!(live.scope.tell(|| say("x")), say("x"));
        live.do_generate(ask("b")).await.unwrap();

        let again = attempt(&journal, 2, true);
        again.do_generate(ask("a")).await.unwrap();
        assert_eq!(again.scope.tell(Vec::new), say("x"));
        // The run inside the tool is past its own record: what follows is another run's.
        let inner = nested(&again);
        inner.do_generate(ask("c")).await.unwrap();
        assert_eq!(inner.scope.tell(|| say("y")), say("y"));
    }

    #[tokio::test]
    async fn guard_what_was_told_last_at_a_place_is_what_is_told_again() {
        let journal = Arc::new(Journal::default());
        for (n, first, told) in [(1, "a", "x"), (2, "other", "y")] {
            let live = attempt(&journal, n, false);
            live.do_generate(ask(first)).await.unwrap();
            live.scope.tell(|| say(told));
            live.do_generate(ask("b")).await.unwrap();
        }
        let again = attempt(&journal, 3, true);
        again.do_generate(ask("other")).await.unwrap();
        assert_eq!(again.scope.tell(Vec::new), say("y"));
    }

    #[tokio::test]
    async fn guard_what_was_told_goes_on_record_with_the_nodes_own_call() {
        let journal = Arc::new(Journal::default());
        let live = attempt(&journal, 1, false);
        live.do_generate(ask("a")).await.unwrap();
        live.scope.tell(|| say("x"));
        in_a_tool(&live, false).do_generate(ask("t")).await.unwrap();
        live.do_generate(ask("b")).await.unwrap();
        let told: Vec<_> = kept(&journal).iter().map(told_of).collect();
        assert_eq!(told, [None, None, Some(say("x"))]);

        // Read from the record, then asked in another request: on record again, with that one.
        let again = attempt(&journal, 2, true);
        again.do_generate(ask("a")).await.unwrap();
        again.scope.tell(Vec::new);
        in_a_tool(&again, true).do_generate(ask("t")).await.unwrap();
        assert_eq!(kept(&journal).len(), 3, "a replayed call inside the tool");
        again.do_generate(ask("b, changed")).await.unwrap();
        assert_eq!(told_of(&kept(&journal)[3]), Some(say("x")));

        // Answered from the record: not told again with the first call past it.
        let more = attempt(&journal, 3, true);
        more.do_generate(ask("a")).await.unwrap();
        more.scope.tell(Vec::new);
        more.do_generate(ask("b")).await.unwrap();
        more.do_generate(ask("c")).await.unwrap();
        assert_eq!(kept(&journal).len(), 5);
        assert_eq!(told_of(&kept(&journal)[4]), None);
    }

    #[tokio::test]
    async fn guard_a_tool_call_leaves_the_stream_only_once_its_reply_is_on_record() {
        let journal = Arc::new(Journal::default());
        let model = journaled(&journal);
        let mut stream = model.do_stream(CallOptions::default()).await.unwrap();
        let mut order = vec![];
        while let Some(part) = stream.next().await {
            match part.unwrap() {
                StreamPart::ToolCall(call) => {
                    // The reader could start the call here: the journal has the reply already,
                    // with this call in it.
                    let entries = journal.kept.entries("run");
                    assert_eq!(entries.len(), 1, "a tool call ahead of its record");
                    assert_eq!(entries[0]["kind"], "model");
                    assert!(
                        entries[0]["response"]["content"]
                            .to_string()
                            .contains(&call.tool_call_id),
                        "{}",
                        entries[0]
                    );
                    order.push("call");
                }
                StreamPart::TextDelta(_) => {
                    // Text is not held: it is shown as it comes, before anything is recorded.
                    assert!(journal.kept.entries("run").is_empty());
                    order.push("text");
                }
                StreamPart::Finish { .. } => order.push("finish"),
                _ => {}
            }
        }
        assert_eq!(order, ["text", "text", "call", "finish"]);
        assert_eq!(journal.kept.entries("run").len(), 1);
    }

    #[tokio::test]
    async fn guard_a_reply_that_cannot_be_recorded_hands_no_tool_call_on() {
        let journal = Arc::new(Journal::default());
        journal.full.store(true, Ordering::SeqCst);
        let model = journaled(&journal);
        let mut stream = model.do_stream(CallOptions::default()).await.unwrap();
        let (mut calls, mut failed) = (0, None);
        while let Some(part) = stream.next().await {
            match part {
                Ok(StreamPart::ToolCall(_)) => calls += 1,
                Ok(StreamPart::Finish { .. }) => panic!("the reply ended as if it were recorded"),
                Ok(_) => {}
                Err(err) => failed = Some(err),
            }
        }
        assert_eq!(calls, 0, "a reader saw a call the journal does not have");
        assert!(matches!(failed, Some(Error::Journal(_))), "{failed:?}");
        assert!(model.scope.fatal().is_some());
    }
}
