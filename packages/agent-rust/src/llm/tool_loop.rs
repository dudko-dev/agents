//! The tool loop (`llm/tool-loop.ts`): the model calls tools, reads the results and goes on,
//! round after round, until it answers in words. Two modes over one tool shape: native function
//! calling, and the prompted JSON protocol (`parse.rs`) for a model that has none.

use crate::error::{Error, Result};
use crate::llm::context_editing::{ClearedInfo, ToolResultClearer, ToolResultClearing};
use crate::llm::generate::{guarded, stream_retry_wait};
use crate::llm::model::{
    CallOptions, ContentPart, FinishReason, LanguageModel, ModelMessage, ModelToolCall, OutputKind,
    Role, StreamPart, ToolChoice, ToolResultOutput, ToolSpec,
};
use crate::loop_types::{BLOCKER_TOKEN, ToolCall, Usage};
use crate::parse::parse_executor_response;
use crate::prompts::render_user_messages;
use crate::tools::schema::{strip_unknown, validate_json_schema};
use crate::tools::tool::{
    ModelOutputArgs, ToolCallContext, ToolSet, dispatch, model_output_of, render_catalog,
};
use crate::tools::wrap::limit_model_output;
use crate::util::clip;
use futures::StreamExt;
use serde_json::{Map, Value, json};
use std::sync::Mutex;
use tokio_util::sync::CancellationToken;

/// What the loop reports while it works.
pub trait ToolLoopObserver: Send {
    fn text_delta(&mut self, _delta: &str) {}
    fn reasoning_delta(&mut self, _delta: &str) {}
    /// The id of the call that `tool_call` or `tool_result` tells next: the model's own, the same
    /// for a call and its result. Not said in the prompted tool mode, where a call has none.
    fn tool_call_id(&mut self, _call_id: &str) {}
    fn tool_call(&mut self, _name: &str, _input: &Value) {}
    fn tool_result(&mut self, _name: &str, _output: &Value, _ok: bool) {}
    /// A call of a round has ended, with the input as it is shown. Unlike `tool_result`, which
    /// is told once every call of the round has ended, this comes as each one does: what a loop
    /// ended in the middle of a round (a time limit, a stop) had already done.
    fn tool_settled(&mut self, _call: ToolCall) {}
    /// Whether `reasoning_delta` hands the reasoning on to anyone: a stream that failed after
    /// what was handed on is not asked for again.
    fn shows_reasoning(&self) -> bool {
        true
    }
    /// A round's stream failed before anything of it was handed on, and is asked for again.
    fn stream_retry(&mut self, _retry: u32, _error: &Error) {}
    /// Stale tool results were replaced by stubs in the loop's conversation (context editing).
    fn tool_results_cleared(&mut self, _info: &ClearedInfo) {}
}

/// An observer that ignores everything.
pub struct NoObserver;
impl ToolLoopObserver for NoObserver {}

pub struct ToolLoopOptions<'a> {
    /// `true`: the prompted JSON protocol; `false`: native function calling.
    pub prompted: bool,
    pub system: Option<String>,
    pub cache_system: bool,
    pub prompt: String,
    pub tools: &'a ToolSet,
    /// The names the model may call in the coming round; `None` = all of `tools`. Asked before
    /// every round, so a tool found mid-step becomes callable.
    pub active_tools: Option<&'a (dyn Fn() -> Vec<String> + Send + Sync)>,
    /// Rounds of model calls (default 4).
    pub max_steps: u32,
    pub max_output_tokens: Option<u32>,
    pub temperature: Option<f64>,
    pub reasoning: Option<String>,
    pub provider_options: Map<String, Value>,
    pub cancel: CancellationToken,
    pub timeout_ms: Option<u64>,
    /// Asked after every round with the usage so far: `true` ends the loop (a run-level limit).
    pub should_stop: Option<&'a (dyn Fn(&Usage) -> bool + Send + Sync)>,
    /// Messages the user sent since the last round.
    pub take_updates: Option<&'a (dyn Fn() -> Vec<String> + Send + Sync)>,
    /// Those messages went to other nodes of a graph and its editor too (`orchestrator.steer_nodes`):
    /// the model is told so.
    pub updates_shared: bool,
    /// Cap on what the model reads of one tool result, in characters (0 = none).
    pub max_tool_output_chars: usize,
    /// Files sent with the first message (a run's attachments).
    pub attachments: Vec<ContentPart>,
    /// Context editing: stale tool results become stubs once the loop's conversation passes the
    /// trigger (native mode; the prompted protocol re-sends no tool results).
    pub clear_tool_results: Option<ToolResultClearing>,
    /// Roll a cache breakpoint to the newest message of every round (with `cache_system`: the
    /// rounds before it are read from the provider's cache).
    pub cache_messages: bool,
    /// `media.view_generated`: the run's pictures that `generate_image` made in this step, each
    /// shown ONCE to the model, in the request right after its call (native mode only).
    pub pictures: Option<std::sync::Arc<crate::media::MediaRunState>>,
    /// `config.input_sanitizer`: the input a call's event and its record show (the tool itself
    /// runs on the raw input).
    pub show_input: Option<&'a ShowInput>,
}

/// The input of a call as it is shown (see [`ToolLoopOptions::show_input`]).
pub type ShowInput =
    dyn Fn(&str, Value) -> futures::future::BoxFuture<'static, Value> + Send + Sync;

async fn shown_input(o: &ToolLoopOptions<'_>, name: &str, input: &Value) -> Value {
    match o.show_input {
        Some(show) => show(name, input.clone()).await,
        None => input.clone(),
    }
}

impl<'a> ToolLoopOptions<'a> {
    pub fn new(prompt: impl Into<String>, tools: &'a ToolSet) -> Self {
        ToolLoopOptions {
            prompted: false,
            system: None,
            cache_system: false,
            prompt: prompt.into(),
            tools,
            active_tools: None,
            max_steps: 4,
            max_output_tokens: None,
            temperature: None,
            reasoning: None,
            provider_options: Map::new(),
            cancel: CancellationToken::new(),
            timeout_ms: None,
            should_stop: None,
            take_updates: None,
            updates_shared: false,
            max_tool_output_chars: 0,
            attachments: vec![],
            clear_tool_results: None,
            cache_messages: false,
            pictures: None,
            show_input: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct ToolLoopResult {
    /// Everything the model said, the rounds joined.
    pub text: String,
    pub tool_calls: Vec<ToolCall>,
    pub usage: Usage,
    /// The loop ended because `should_stop` said so.
    pub stopped_by_budget: bool,
    pub finish_reason: Option<FinishReason>,
    /// An answer carried reasoning text, whether or not the usage counts its tokens.
    pub reasoned: bool,
}

fn active_of(o: &ToolLoopOptions<'_>) -> Option<Vec<String>> {
    o.active_tools.map(|f| f())
}

/// Run the loop in the mode `options.prompted` names.
pub async fn run_tool_loop(
    model: &dyn LanguageModel,
    options: ToolLoopOptions<'_>,
    observer: &mut dyn ToolLoopObserver,
) -> Result<ToolLoopResult> {
    let (cancel, timeout) = (options.cancel.clone(), options.timeout_ms);
    if options.prompted {
        guarded(&cancel, timeout, run_prompted(model, options, observer)).await
    } else {
        guarded(&cancel, timeout, run_native(model, options, observer)).await
    }
}

struct Parsed {
    call: ModelToolCall,
    input: Value,
    /// The input as the event and the record show it.
    shown: Value,
    error: Option<Error>,
}

/// The loop's first message: the prompt, and the run's attachments after it.
fn first_message(o: &ToolLoopOptions<'_>) -> ModelMessage {
    let mut message = ModelMessage::user(o.prompt.clone());
    message.content.extend(o.attachments.iter().cloned());
    message
}

/// One round's reply, read to its end.
#[derive(Default)]
struct Reply {
    text: String,
    reasoning: String,
    signature: Option<String>,
    calls: Vec<ModelToolCall>,
    finished: Option<(FinishReason, Usage)>,
}

/// The reply to `call`. A stream that fails before anything of it was handed to `observer` is
/// asked for again ([`LanguageModel::stream_retry`]): none of its tool calls has run yet, and
/// the rounds before it stay as they are. A call the API refused is not asked again here - the
/// provider has already retried it.
async fn read_reply(
    model: &dyn LanguageModel,
    call: CallOptions,
    observer: &mut dyn ToolLoopObserver,
) -> Result<Reply> {
    let mut retries = 0;
    loop {
        let mut reply = Reply::default();
        let (mut handed_on, mut broke) = (false, None);
        let mut stream = model.do_stream(call.clone()).await?;
        while let Some(part) = stream.next().await {
            let part = match part {
                Ok(part) => part,
                Err(err) => {
                    broke = Some(err);
                    break;
                }
            };
            match part {
                StreamPart::TextDelta(d) if !d.is_empty() => {
                    handed_on = true;
                    observer.text_delta(&d);
                    reply.text.push_str(&d);
                }
                StreamPart::ReasoningDelta(d) if !d.is_empty() => {
                    handed_on |= observer.shows_reasoning();
                    observer.reasoning_delta(&d);
                    reply.reasoning.push_str(&d);
                }
                StreamPart::ReasoningSignature(s) => reply.signature = Some(s),
                StreamPart::ToolCall(c) => reply.calls.push(c),
                StreamPart::Finish {
                    finish_reason,
                    usage,
                } => reply.finished = Some((finish_reason, usage)),
                _ => {}
            }
        }
        drop(stream);
        let Some(err) = broke else {
            return Ok(reply);
        };
        let Some(wait) = stream_retry_wait(model, &err, retries).filter(|_| !handed_on) else {
            return Err(err);
        };
        retries += 1;
        observer.stream_retry(retries, &err);
        // A stop or a time limit ends the wait with the rest of the loop (`guarded`).
        tokio::time::sleep(wait).await;
    }
}

async fn run_native(
    model: &dyn LanguageModel,
    o: ToolLoopOptions<'_>,
    observer: &mut dyn ToolLoopObserver,
) -> Result<ToolLoopResult> {
    let mut messages = vec![first_message(&o)];
    let mut clearer = o.clear_tool_results.map(ToolResultClearer::new);
    // The pictures to show in the next request: (message, part, picture, the output's text).
    let mut show_next: Vec<(usize, usize, crate::media::GeneratedPicture, String)> = vec![];
    let mut out = ToolLoopResult {
        text: String::new(),
        tool_calls: vec![],
        usage: Usage::default(),
        stopped_by_budget: false,
        finish_reason: None,
        reasoned: false,
    };
    for round in 1..=o.max_steps.max(1) {
        if o.cancel.is_cancelled() {
            return Err(Error::aborted());
        }
        if round > 1
            && let Some(said) = o.take_updates.map(|f| f()).filter(|s| !s.is_empty())
        {
            messages.push(ModelMessage::user(render_user_messages(
                &said,
                o.updates_shared,
            )));
        }
        let active = active_of(&o);
        let offered: Vec<ToolSpec> = o
            .tools
            .iter()
            .filter(|(name, _)| active.as_ref().is_none_or(|a| a.contains(name)))
            .map(|(name, t)| ToolSpec {
                name: name.clone(),
                description: t.description.clone(),
                input_schema: t.input_schema.clone(),
            })
            .collect();
        // The stored conversation is never edited: the clearer keeps what it cleared by position.
        let sent = match &mut clearer {
            Some(clearer) => {
                let (edited, info) = clearer.edit(&messages);
                if let Some(info) = &info {
                    observer.tool_results_cleared(info);
                }
                edited
            }
            None => messages.clone(),
        };
        let sent = show_pictures(sent, &mut messages, std::mem::take(&mut show_next));
        let call = CallOptions {
            system: o.system.clone(),
            cache_system: o.cache_system,
            cache_last_message: o.cache_messages,
            messages: sent,
            tool_choice: (!offered.is_empty()).then_some(ToolChoice::Auto),
            tools: offered.clone(),
            max_output_tokens: o.max_output_tokens,
            temperature: o.temperature,
            reasoning: o.reasoning.clone(),
            provider_options: o.provider_options.clone(),
            cancel: o.cancel.clone(),
            ..Default::default()
        };
        let Reply {
            text: round_text,
            reasoning,
            signature,
            calls,
            finished,
        } = read_reply(model, call, observer).await?;
        if let Some((finish_reason, usage)) = finished {
            out.finish_reason = Some(finish_reason);
            out.usage.add(&usage);
        }
        out.text.push_str(&round_text);
        out.reasoned |= !reasoning.is_empty();
        let mut parsed: Vec<Parsed> = vec![];
        for c in calls {
            let text = if c.input_text.is_empty() {
                "{}"
            } else {
                c.input_text.as_str()
            };
            let decoded = serde_json::from_str::<Value>(text).ok();
            let tool = o.tools.get(&c.tool_name);
            let allowed = active.as_ref().is_none_or(|a| a.contains(&c.tool_name));
            let (input, error) = if tool.is_none() || !allowed {
                let names: Vec<&str> = offered.iter().map(|t| t.name.as_str()).collect();
                let available = if names.is_empty() {
                    "No tools are available.".to_string()
                } else {
                    format!("Available tools: {}.", names.join(", "))
                };
                (
                    decoded.unwrap_or(Value::String(c.input_text.clone())),
                    Some(Error::NoSuchTool(format!(
                        "Model tried to call unavailable tool '{}'. {available}",
                        c.tool_name
                    ))),
                )
            } else {
                match (tool, decoded) {
                    (_, None) => (
                        Value::String(c.input_text.clone()),
                        Some(Error::InvalidToolInput(format!(
                            "Invalid input for tool {}: the arguments are not JSON: {}",
                            c.tool_name,
                            clip(&c.input_text, 200)
                        ))),
                    ),
                    (Some(tool), Some(input)) if !tool.raw_input => {
                        match validate_json_schema(&tool.input_schema, &input, "") {
                            Some(problem) => (
                                input,
                                Some(Error::InvalidToolInput(format!(
                                    "Invalid input for tool {}: {problem}",
                                    c.tool_name
                                ))),
                            ),
                            None => (strip_unknown(&tool.input_schema, input), None),
                        }
                    }
                    (_, Some(input)) => (input, None),
                }
            };
            let shown = shown_input(&o, &c.tool_name, &input).await;
            observer.tool_call_id(&c.tool_call_id);
            observer.tool_call(&c.tool_name, &shown);
            parsed.push(Parsed {
                call: c,
                input,
                shown,
                error,
            });
        }
        let seen = Mutex::new(&mut *observer);
        let results = futures::future::join_all(parsed.iter().map(|p| async {
            let result = match &p.error {
                Some(err) => Err(err.clone()),
                None => {
                    let tool = &o.tools[&p.call.tool_name];
                    let ctx = ToolCallContext {
                        tool_call_id: p.call.tool_call_id.clone(),
                        cancel: o.cancel.clone(),
                        run: None,
                    };
                    (tool.execute)(p.input.clone(), ctx).await
                }
            };
            seen.lock().unwrap().tool_settled(ToolCall {
                name: p.call.tool_name.clone(),
                input: p.shown.clone(),
                output: match &result {
                    Ok(v) => v.clone(),
                    Err(err) => Value::String(err.to_string()),
                },
                ok: result.is_ok(),
            });
            result
        }))
        .await;
        let mut result_parts = vec![];
        for (p, r) in parsed.iter().zip(results) {
            let (output, ok, shown) = match r {
                Ok(v) => {
                    // What the model reads: the tool's `to_model_output` (a picture it made,
                    // say), under the output cap.
                    let args = ModelOutputArgs {
                        tool_call_id: p.call.tool_call_id.clone(),
                        input: p.input.clone(),
                        output: v.clone(),
                    };
                    let shown = match o.tools.get(&p.call.tool_name) {
                        Some(tool) => model_output_of(tool, args, o.max_tool_output_chars).await,
                        None => limit_model_output(&v, o.max_tool_output_chars),
                    };
                    (v, true, shown)
                }
                Err(err) => {
                    let message = Value::String(err.to_string());
                    let shown = ToolResultOutput {
                        kind: OutputKind::ErrorText,
                        value: message.clone(),
                    };
                    (message, false, shown)
                }
            };
            observer.tool_call_id(&p.call.tool_call_id);
            observer.tool_result(&p.call.tool_name, &output, ok);
            out.tool_calls.push(ToolCall {
                name: p.call.tool_name.clone(),
                input: p.shown.clone(),
                output,
                ok,
            });
            result_parts.push(ContentPart::ToolResult {
                tool_call_id: p.call.tool_call_id.clone(),
                tool_name: p.call.tool_name.clone(),
                output: shown,
            });
        }
        if o.cancel.is_cancelled() {
            return Err(Error::aborted());
        }
        if parsed.is_empty() {
            break;
        }
        let mut content = vec![];
        if !reasoning.is_empty() || signature.is_some() {
            content.push(ContentPart::Reasoning {
                text: reasoning,
                signature,
            });
        }
        if !round_text.is_empty() {
            content.push(ContentPart::Text(round_text));
        }
        content.extend(parsed.into_iter().map(|p| ContentPart::ToolCall {
            tool_call_id: p.call.tool_call_id,
            tool_name: p.call.tool_name,
            input: p.input,
            signature: p.call.signature,
        }));
        messages.push(ModelMessage {
            role: Role::Assistant,
            content,
        });
        // A picture generate_image made waits for the request after its call: taken from the
        // run's pictures once, shown when the step's model sees pictures, dropped when not.
        if let Some(state) = &o.pictures {
            let mut desk = state.pictures.lock().unwrap();
            for (j, part) in result_parts.iter().enumerate() {
                if let ContentPart::ToolResult {
                    tool_call_id,
                    tool_name,
                    output,
                } = part
                    && tool_name == crate::media::GENERATE_IMAGE_TOOL
                    && let Some(picture) = desk.waiting.remove(tool_call_id)
                    && desk.open
                    && matches!(output.kind, OutputKind::Text | OutputKind::Json)
                {
                    let text = match output.kind {
                        OutputKind::Text => output.value.as_str().unwrap_or("").to_string(),
                        _ => output.value.to_string(),
                    };
                    show_next.push((messages.len(), j, picture, text));
                }
            }
        }
        messages.push(ModelMessage {
            role: Role::Tool,
            content: result_parts,
        });
        if o.should_stop.is_some_and(|f| f(&out.usage)) {
            out.stopped_by_budget = true;
            break;
        }
    }
    out.text = out.text.trim().to_string();
    Ok(out)
}

/// The request with each waiting picture in its call's result (text, the note, the picture);
/// the stored conversation gets the text and a line that says the picture was shown, so no later
/// request carries it again.
fn show_pictures(
    mut sent: Vec<ModelMessage>,
    stored: &mut [ModelMessage],
    pictures: Vec<(usize, usize, crate::media::GeneratedPicture, String)>,
) -> Vec<ModelMessage> {
    use crate::llm::model::ToolContentPart;
    use base64::Engine;
    for (i, j, picture, text) in pictures {
        let shown = ToolResultOutput::content(vec![
            ToolContentPart::Text(text.clone()),
            ToolContentPart::Text(crate::media::GENERATED_PICTURE_NOTE.to_string()),
            ToolContentPart::image(
                base64::engine::general_purpose::STANDARD.encode(&picture.bytes),
                picture.media_type.clone(),
            ),
        ]);
        let after = ToolResultOutput::content(vec![
            ToolContentPart::Text(text),
            ToolContentPart::Text(crate::media::GENERATED_PICTURE_SHOWN.to_string()),
        ]);
        if let Some(ContentPart::ToolResult { output, .. }) =
            sent.get_mut(i).and_then(|m| m.content.get_mut(j))
        {
            *output = shown;
        }
        if let Some(ContentPart::ToolResult { output, .. }) =
            stored.get_mut(i).and_then(|m| m.content.get_mut(j))
        {
            *output = after;
        }
    }
    sent
}

fn tool_results_prompt(
    results: &[ToolCall],
    new_tools: &str,
    said: &[String],
    shared: bool,
) -> String {
    let lines: Vec<String> = results
        .iter()
        .map(|r| {
            format!(
                "- {} {} → {}: {}",
                r.name,
                clip(&r.input.to_string(), 160),
                if r.ok { "ok" } else { "FAILED" },
                clip(&r.output.to_string(), 400)
            )
        })
        .collect();
    let mut out = format!("TOOL RESULTS:\n{}\n", lines.join("\n"));
    if !new_tools.is_empty() {
        out.push_str(&format!(
            "\nTOOLS NOW AVAILABLE (call them by these exact names):\n{new_tools}\n"
        ));
    }
    if !said.is_empty() {
        out.push_str(&format!("\n{}\n", render_user_messages(said, shared)));
    }
    out.push_str(
        "\nContinue THIS step using the results above. Reply with a single JSON object, nothing else:\n\
{ \"reply\": string, \"actions\": [ { \"tool\": string, \"args\": object } ] }\n\
- If the step is now complete: \"actions\": [] and a short outcome in \"reply\".\n\
- Otherwise emit ONLY the remaining or corrective calls — never repeat a successful call.",
    );
    out
}

async fn run_prompted(
    model: &dyn LanguageModel,
    o: ToolLoopOptions<'_>,
    observer: &mut dyn ToolLoopObserver,
) -> Result<ToolLoopResult> {
    let max_rounds = o.max_steps.max(1);
    let callable = || -> ToolSet {
        match active_of(&o) {
            None => o.tools.clone(),
            Some(active) => o
                .tools
                .iter()
                .filter(|(name, _)| active.contains(name))
                .map(|(name, t)| (name.clone(), t.clone()))
                .collect(),
        }
    };
    let mut messages = vec![first_message(&o)];
    let mut out = ToolLoopResult {
        text: String::new(),
        tool_calls: vec![],
        usage: Usage::default(),
        stopped_by_budget: false,
        finish_reason: None,
        reasoned: false,
    };
    let mut seen = std::collections::HashSet::new();
    for round in 1..=max_rounds {
        if o.cancel.is_cancelled() {
            break;
        }
        if o.should_stop.is_some_and(|f| f(&out.usage)) {
            out.stopped_by_budget = true;
            break;
        }
        let before: Vec<String> = callable().keys().cloned().collect();
        let result = model
            .do_generate(CallOptions {
                system: o.system.clone(),
                cache_system: o.cache_system,
                messages: messages.clone(),
                max_output_tokens: o.max_output_tokens,
                temperature: o.temperature,
                reasoning: o.reasoning.clone(),
                provider_options: o.provider_options.clone(),
                cancel: o.cancel.clone(),
                ..Default::default()
            })
            .await?;
        out.usage.add(&result.usage);
        out.finish_reason = Some(result.finish_reason);
        out.reasoned |= !result.reasoning.is_empty();
        let parsed = parse_executor_response(&result.text);
        out.text = parsed.reply.clone();
        if parsed.reply.contains(BLOCKER_TOKEN) || parsed.actions.is_empty() {
            break;
        }
        let batch: Vec<Value> = parsed
            .actions
            .iter()
            .map(|a| json!({"tool": a.tool, "args": a.args}))
            .collect();
        if !seen.insert(Value::Array(batch).to_string()) {
            break; // the same calls again: the model is going in circles
        }
        let mut results = vec![];
        for action in &parsed.actions {
            if o.cancel.is_cancelled() {
                break;
            }
            let shown = shown_input(&o, &action.tool, &Value::Object(action.args.clone())).await;
            observer.tool_call(&action.tool, &shown);
            let rec = dispatch(action, &callable(), &o.cancel, None).await;
            let kept = ToolCall {
                input: shown,
                ..rec.clone()
            };
            observer.tool_settled(kept.clone());
            observer.tool_result(&rec.name, &rec.output, rec.ok);
            out.tool_calls.push(kept);
            results.push(rec);
        }
        if round == max_rounds || o.cancel.is_cancelled() {
            break;
        }
        let now = callable();
        let added: ToolSet = now
            .into_iter()
            .filter(|(n, _)| !before.contains(n))
            .collect();
        let new_tools = if added.is_empty() {
            String::new()
        } else {
            render_catalog(&added)
        };
        let said = o.take_updates.map(|f| f()).unwrap_or_default();
        messages.push(ModelMessage {
            role: Role::Assistant,
            content: vec![ContentPart::Text(result.text)],
        });
        messages.push(ModelMessage::user(tool_results_prompt(
            &results,
            &new_tools,
            &said,
            o.updates_shared,
        )));
    }
    if !out.text.is_empty() {
        observer.text_delta(&out.text);
    }
    Ok(out)
}
