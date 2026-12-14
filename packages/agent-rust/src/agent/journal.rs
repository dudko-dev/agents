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
//! Not ported (the README says so): parking (`deferResult`, `{ park: true }`, `answers`), the
//! journal of a run started inside a tool call (a helper runs again from its start when its
//! call was in flight; a helper that finished is answered from the record like any tool), and
//! the run lease.

use crate::error::{Error, Result};
use crate::events::AgentEvent;
use crate::llm::model::{
    CallOptions, ContentPart, FinishReason, LanguageModel, ModelMessage, ModelResponse,
    ModelToolCall, OutputKind, PartStream, StreamPart, ToolChoice,
};
use crate::loop_types::Usage;
use crate::tools::wrap::Emit;
use crate::util::now_ms;
use async_trait::async_trait;
use futures::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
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
}

/// One entry of a run's journal. The JSON is the Node core's entry (`kind`, `id`, `position`,
/// `attempt`, `at`, ...); its `pending` and `answer` entries (parking) are not understood here.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum JournalEntry {
    Model(JournalModelEntry),
    Tool(JournalToolEntry),
}

impl JournalEntry {
    pub fn position(&self) -> &str {
        match self {
            JournalEntry::Model(e) => &e.position,
            JournalEntry::Tool(e) => &e.position,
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
    match kind {
        OutputKind::Text => "text",
        OutputKind::Json => "json",
        OutputKind::ErrorText => "error-text",
        OutputKind::ErrorJson => "error-json",
    }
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

// ── one attempt's view of a run's journal ────────────────────────────────────────────────────

/// A tool call of a model response the journal has seen.
#[derive(Debug, Clone)]
struct CallRef {
    position: String,
    /// The model entry whose response asked for it.
    parent: String,
    /// The response was replayed: the call is looked up in the journal.
    replay: bool,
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

#[derive(Default)]
struct State {
    segment: String,
    /// Recorded model calls so far, by position base.
    counts: HashMap<String, usize>,
    /// No more lookups: the journal ended, or the run diverged from it.
    live: bool,
    diverged: bool,
    /// Tool calls of the model responses seen, by tool-call id, until they run.
    calls: HashMap<String, CallRef>,
    loose: Option<Loose>,
    /// The recorded usage of the model calls replayed so far, not yet in the run's total.
    replayed: Usage,
    fatal: Option<Error>,
}

/// Where a model call is in the run.
pub(crate) struct ModelCallAt {
    base: String,
    n: usize,
    position: String,
    hash: String,
    stage: &'static str,
    hit: Option<JournalModelEntry>,
}

/// The journal's view of one tool call.
pub(crate) struct ToolCallAt {
    position: String,
    parent: String,
    hash: String,
    tool: String,
    /// The recorded result: the tool does not run.
    pub hit: Option<JournalToolEntry>,
}

/// One attempt's view of a run's journal.
pub(crate) struct JournalScope {
    run_id: String,
    attempt: u32,
    hook: Arc<dyn RunJournal>,
    by_position: HashMap<String, Vec<JournalEntry>>,
    state: Mutex<State>,
    /// Stops the run when an append fails.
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

impl JournalScope {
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
            run_id: run_id.to_string(),
            attempt,
            hook,
            by_position,
            state: Mutex::new(State {
                segment: "0".into(),
                live,
                ..Default::default()
            }),
            stop,
            emit: Mutex::new(None),
        }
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
    }

    /// The failed append that stopped the run, if one did.
    pub fn fatal(&self) -> Option<Error> {
        self.state.lock().unwrap().fatal.clone()
    }

    /// The recorded usage of the calls replayed since the last time, for the run's own total.
    pub fn take_replayed_usage(&self) -> Option<Usage> {
        let mut s = self.state.lock().unwrap();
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

    async fn append(&self, entry: JournalEntry) -> Result<()> {
        // Nothing more is written once an append failed: the record has a hole from there.
        if let Some(fatal) = self.fatal() {
            return Err(fatal);
        }
        if let Err(err) = self.hook.append(&self.run_id, &entry).await {
            let kind = match &entry {
                JournalEntry::Model(_) => "model",
                JournalEntry::Tool(_) => "tool",
            };
            let e = Error::Journal(format!(
                "[journal] persistence.journal.append threw for run {} at {} ({kind}); the run stops - a call the journal does not know about would break the exact resume: {err}",
                self.run_id,
                entry.position()
            ));
            self.state.lock().unwrap().fatal.get_or_insert(e.clone());
            self.stop.cancel();
            return Err(e);
        }
        Ok(())
    }

    fn begin_model_call(&self, stage: &'static str, options: &CallOptions) -> ModelCallAt {
        let hash = request_hash(options);
        let (base, n, look_up) = {
            let mut s = self.state.lock().unwrap();
            s.loose = None;
            let base = format!("{}.", s.segment);
            let n = s.counts.get(&base).copied().unwrap_or(0);
            (base, n, !s.live)
        };
        let position = format!("{base}{n}");
        let mut hit = None;
        if look_up {
            let here: Vec<&JournalModelEntry> = self
                .by_position
                .get(&position)
                .map(|v| {
                    v.iter()
                        .filter_map(|e| match e {
                            JournalEntry::Model(m) => Some(m),
                            _ => None,
                        })
                        .collect()
                })
                .unwrap_or_default();
            hit = here
                .iter()
                .rev()
                .find(|e| e.stage == stage && e.hash == hash)
                .map(|e| (*e).clone());
            if hit.is_none() {
                self.state.lock().unwrap().live = true;
                if !here.is_empty() {
                    self.diverge(&position, "model", Some(stage));
                }
            }
        }
        ModelCallAt {
            base,
            n,
            position,
            hash,
            stage,
            hit,
        }
    }

    /// The call is on record (or was answered from it): its tool calls are known from here.
    fn finish_model_call(&self, at: &ModelCallAt, entry_id: &str, ids: &[String], replay: bool) {
        let mut s = self.state.lock().unwrap();
        s.counts.insert(at.base.clone(), at.n + 1);
        for (i, id) in ids.iter().enumerate() {
            s.calls.insert(
                id.clone(),
                CallRef {
                    position: format!("{}.t{i}", at.position),
                    parent: entry_id.to_string(),
                    replay,
                },
            );
        }
        // A reply in words may ask for calls in its text (the prompted protocol).
        s.loose = ids.is_empty().then(|| Loose {
            position: at.position.clone(),
            parent: entry_id.to_string(),
            replay,
            next: 0,
        });
    }

    fn replayed(&self, at: &ModelCallAt, entry: &JournalModelEntry) {
        self.state.lock().unwrap().replayed.add(&entry.usage);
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
        let entry = JournalModelEntry {
            id: format!("a{}:model:{}", self.attempt, at.position),
            position: at.position.clone(),
            attempt: self.attempt,
            at: now_ms(),
            stage: at.stage.to_string(),
            hash: at.hash.clone(),
            call: call.to_string(),
            response: record_of(response),
            usage: response.usage,
        };
        let id = entry.id.clone();
        self.append(JournalEntry::Model(entry)).await?;
        let ids: Vec<String> = response
            .tool_calls
            .iter()
            .map(|c| c.tool_call_id.clone())
            .collect();
        self.finish_model_call(at, &id, &ids, false);
        Ok(())
    }

    /// The journal's view of one tool call, or `None` when it has none (the call was not asked
    /// for by a response the journal saw).
    pub fn begin_tool_call(
        &self,
        tool: &str,
        input: &Value,
        tool_call_id: &str,
    ) -> Option<ToolCallAt> {
        let found = {
            let mut s = self.state.lock().unwrap();
            match s.calls.remove(tool_call_id) {
                Some(r) => Some(r),
                None => s.loose.as_mut().map(|l| {
                    let position = format!("{}.t{}", l.position, l.next);
                    l.next += 1;
                    CallRef {
                        position,
                        parent: l.parent.clone(),
                        replay: l.replay,
                    }
                }),
            }
        }?;
        let hash = tool_call_hash(tool, input);
        let mut hit = None;
        if found.replay {
            let mine: Vec<&JournalToolEntry> = self
                .by_position
                .get(&found.position)
                .map(|v| {
                    v.iter()
                        .filter_map(|e| match e {
                            JournalEntry::Tool(t) if t.parent == found.parent => Some(t),
                            _ => None,
                        })
                        .collect()
                })
                .unwrap_or_default();
            hit = mine
                .iter()
                .rev()
                .find(|e| e.hash == hash && e.tool == tool)
                .map(|e| (*e).clone());
            if hit.is_none() && !mine.is_empty() {
                self.diverge(&found.position, "tool", None);
            }
        }
        Some(ToolCallAt {
            position: found.position,
            parent: found.parent,
            hash,
            tool: tool.to_string(),
            hit,
        })
    }

    /// The result of a call that ran, on record before the model sees it. `shown` is what the
    /// model reads of it (after the output cap); the result itself is kept when it is no longer
    /// than `keep_chars` as JSON (0 = always).
    pub async fn record_tool_result(
        &self,
        at: &ToolCallAt,
        result: &std::result::Result<Value, Error>,
        shown: impl FnOnce(&Value) -> Value,
        keep_chars: usize,
    ) -> Result<()> {
        let mut entry = JournalToolEntry {
            id: format!("a{}:tool:{}", self.attempt, at.position),
            position: at.position.clone(),
            attempt: self.attempt,
            at: now_ms(),
            parent: at.parent.clone(),
            tool: at.tool.clone(),
            hash: at.hash.clone(),
            ok: result.is_ok(),
            model: None,
            output: None,
            error: None,
        };
        match result {
            Ok(output) => {
                let model = shown(output);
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
        self.append(JournalEntry::Tool(entry)).await
    }
}

/// What a recorded call hands back in place of running the tool.
pub(crate) fn replayed_result(entry: &JournalToolEntry) -> std::result::Result<Value, Error> {
    if entry.ok {
        return Ok(entry
            .output
            .clone()
            .or_else(|| entry.model.clone())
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
        _ => Error::Other(message),
    })
}

/// An error worth recording as the call's result: the tool's own failure or a refusal the
/// model read - not a stop, and not a failure of the journal itself.
pub(crate) fn worth_recording(err: &Error, cancel: &CancellationToken) -> bool {
    !cancel.is_cancelled() && !err.is_abort() && !matches!(err, Error::Journal(_))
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
}

#[async_trait]
impl LanguageModel for JournaledModel {
    fn provider(&self) -> &str {
        self.inner.provider()
    }

    fn model_id(&self) -> &str {
        self.inner.model_id()
    }

    async fn do_stream(&self, options: CallOptions) -> Result<PartStream> {
        let at = self.scope.begin_model_call(self.stage, &options);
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
        let at = self.scope.begin_model_call(self.stage, &options);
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
        }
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
