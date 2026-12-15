//! Context editing inside one tool loop (`context-editing.ts`): once the loop's conversation
//! grows past `trigger_tokens`, the OLDEST tool results are replaced with a one-line stub (the
//! calls stay, so the model knows what it did and can call again), keeping the `keep` most
//! recent - and every result of the last round, which the model has not read yet - verbatim.
//! Sticky: a result cleared once stays cleared, so the prefix a provider cached does not flip
//! back and forth between rounds. A call made again for a cleared result raises the trigger by
//! its own size, up to three times it.

use crate::llm::model::{ContentPart, ModelMessage, OutputKind, Role, ToolResultOutput};
use crate::memory::compress::estimate_tokens;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ToolResultClearing {
    pub trigger_tokens: u64,
    /// Most recent tool results kept verbatim (default 3).
    pub keep: Option<usize>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ClearedInfo {
    pub cleared: usize,
    pub before_tokens: u64,
    pub after_tokens: u64,
}

/// What one picture or file in the conversation counts: a model reads a picture as about 1-2k
/// tokens, never its bytes as text.
pub const MEDIA_PART_TOKENS: u64 = 1600;

fn stub(name: &str) -> String {
    format!("[{name} result cleared to save context — call the tool again if you still need it]")
}

fn output_type(kind: OutputKind) -> &'static str {
    kind.as_str()
}

/// A tool result's value as the estimate reads it: a file part of a `content` result counts
/// as one picture ([`MEDIA_PART_TOKENS`]), never its bytes.
fn output_value(output: &ToolResultOutput) -> (Value, u64) {
    if output.kind != OutputKind::Content {
        return (output.value.clone(), 0);
    }
    let mut media = 0;
    let parts = output
        .value
        .as_array()
        .map(|parts| {
            parts
                .iter()
                .map(|p| {
                    if p.get("type").and_then(Value::as_str) == Some("file") {
                        media += 1;
                        json!({"type": "file"})
                    } else {
                        p.clone()
                    }
                })
                .collect()
        })
        .unwrap_or_default();
    (Value::Array(parts), media)
}

fn part_json(p: &ContentPart) -> Value {
    match p {
        ContentPart::Text(text) => json!({"type": "text", "text": text}),
        ContentPart::File { media_type, .. } => json!({"type": "file", "mediaType": media_type}),
        ContentPart::Reasoning { text, .. } => json!({"type": "reasoning", "text": text}),
        ContentPart::ToolCall {
            tool_call_id,
            tool_name,
            input,
            ..
        } => json!({
            "type": "tool-call", "toolCallId": tool_call_id, "toolName": tool_name, "input": input,
        }),
        ContentPart::ToolResult {
            tool_call_id,
            tool_name,
            output,
        } => json!({
            "type": "tool-result", "toolCallId": tool_call_id, "toolName": tool_name,
            "output": {"type": output_type(output.kind), "value": output_value(output).0},
        }),
    }
}

/// The estimated tokens of a conversation (a picture counts [`MEDIA_PART_TOKENS`], never its
/// bytes).
pub fn estimate_messages(messages: &[ModelMessage]) -> u64 {
    let media = messages
        .iter()
        .flat_map(|m| &m.content)
        .map(|p| match p {
            ContentPart::File { .. } => 1,
            ContentPart::ToolResult { output, .. } => output_value(output).1,
            _ => 0,
        })
        .sum::<u64>();
    let json: Vec<Value> = messages
        .iter()
        .map(|m| {
            json!({
                "role": m.role.as_str(),
                "content": m.content.iter().map(part_json).collect::<Vec<_>>(),
            })
        })
        .collect();
    estimate_tokens(&Value::Array(json).to_string()) + media * MEDIA_PART_TOKENS
}

type Pos = (usize, usize);

fn call_signature(name: &str, input: &Value) -> String {
    format!("{name}:{input}")
}

fn results_of(m: &ModelMessage, i: usize) -> impl Iterator<Item = Pos> + '_ {
    m.content
        .iter()
        .enumerate()
        .filter(|(_, p)| matches!(p, ContentPart::ToolResult { .. }))
        .map(move |(j, _)| (i, j))
}

fn positions_of(messages: &[ModelMessage]) -> Vec<Pos> {
    messages
        .iter()
        .enumerate()
        .filter(|(_, m)| m.role == Role::Tool)
        .flat_map(|(i, m)| results_of(m, i))
        .collect()
}

/// The call each result answers (the nearest assistant message before it with that id: some
/// servers repeat ids across rounds), by position.
fn signatures_of(messages: &[ModelMessage]) -> HashMap<Pos, String> {
    let mut out = HashMap::new();
    let mut calls: HashMap<&str, String> = HashMap::new();
    for (i, m) in messages.iter().enumerate() {
        for (j, p) in m.content.iter().enumerate() {
            match (m.role, p) {
                (
                    Role::Assistant,
                    ContentPart::ToolCall {
                        tool_call_id,
                        tool_name,
                        input,
                        ..
                    },
                ) => {
                    calls.insert(tool_call_id, call_signature(tool_name, input));
                }
                (Role::Tool, ContentPart::ToolResult { tool_call_id, .. }) => {
                    if let Some(sig) = calls.get(tool_call_id.as_str()) {
                        out.insert((i, j), sig.clone());
                    }
                }
                _ => {}
            }
        }
    }
    out
}

fn last_assistant(messages: &[ModelMessage]) -> Option<usize> {
    messages.iter().rposition(|m| m.role == Role::Assistant)
}

fn last_calls_of(messages: &[ModelMessage]) -> Vec<String> {
    let Some(at) = last_assistant(messages) else {
        return vec![];
    };
    messages[at]
        .content
        .iter()
        .filter_map(|p| match p {
            ContentPart::ToolCall {
                tool_name, input, ..
            } => Some(call_signature(tool_name, input)),
            _ => None,
        })
        .collect()
}

/// The results the model has not read yet: those of the last tool message. Never cleared.
fn unread_of(messages: &[ModelMessage]) -> HashSet<Pos> {
    for (i, m) in messages.iter().enumerate().rev() {
        match m.role {
            Role::Tool => return results_of(m, i).collect(),
            Role::Assistant => return HashSet::new(),
            _ => {}
        }
    }
    HashSet::new()
}

/// A stateful clearer for one loop: call [`ToolResultClearer::edit`] with each round's messages.
pub struct ToolResultClearer {
    opts: ToolResultClearing,
    keep: usize,
    cleared: HashSet<Pos>,
    cleared_calls: HashSet<String>,
    trigger: u64,
    counted: HashSet<usize>,
}

impl ToolResultClearer {
    pub fn new(opts: ToolResultClearing) -> Self {
        ToolResultClearer {
            opts,
            keep: opts.keep.unwrap_or(3),
            cleared: HashSet::new(),
            cleared_calls: HashSet::new(),
            trigger: opts.trigger_tokens,
            counted: HashSet::new(),
        }
    }

    fn apply(&self, messages: &[ModelMessage]) -> Vec<ModelMessage> {
        if self.cleared.is_empty() {
            return messages.to_vec();
        }
        messages
            .iter()
            .enumerate()
            .map(|(i, m)| {
                if m.role != Role::Tool {
                    return m.clone();
                }
                ModelMessage {
                    role: Role::Tool,
                    content: m
                        .content
                        .iter()
                        .enumerate()
                        .map(|(j, p)| match p {
                            ContentPart::ToolResult {
                                tool_call_id,
                                tool_name,
                                ..
                            } if self.cleared.contains(&(i, j)) => ContentPart::ToolResult {
                                tool_call_id: tool_call_id.clone(),
                                tool_name: tool_name.clone(),
                                output: ToolResultOutput {
                                    kind: OutputKind::Text,
                                    value: Value::String(stub(tool_name)),
                                },
                            },
                            other => other.clone(),
                        })
                        .collect(),
                }
            })
            .collect()
    }

    /// Once per assistant message: does it call again for what was cleared?
    fn back_off(&mut self, messages: &[ModelMessage]) {
        let Some(last) = last_assistant(messages) else {
            return;
        };
        if !self.counted.insert(last) {
            return;
        }
        if last_calls_of(messages)
            .iter()
            .any(|sig| self.cleared_calls.contains(sig))
        {
            self.trigger =
                (self.trigger + self.opts.trigger_tokens).min(self.opts.trigger_tokens * 3);
        }
    }

    /// The conversation as the next round is sent it, and what was newly cleared (if anything).
    pub fn edit(&mut self, messages: &[ModelMessage]) -> (Vec<ModelMessage>, Option<ClearedInfo>) {
        let edited = self.apply(messages);
        self.back_off(messages);
        let before = estimate_messages(&edited);
        if before <= self.trigger {
            return (edited, None);
        }
        let unread = unread_of(messages);
        let signatures = signatures_of(messages);
        let positions: Vec<Pos> = positions_of(messages)
            .into_iter()
            .filter(|p| !unread.contains(p))
            .collect();
        let keep_read = self.keep.saturating_sub(unread.len());
        let up_to = positions.len().saturating_sub(keep_read);
        let mut added = 0;
        for pos in &positions[..up_to] {
            if self.cleared.insert(*pos) {
                if let Some(sig) = signatures.get(pos) {
                    self.cleared_calls.insert(sig.clone());
                }
                added += 1;
            }
        }
        if added == 0 {
            return (edited, None);
        }
        let next = self.apply(messages);
        let info = ClearedInfo {
            cleared: added,
            before_tokens: before,
            after_tokens: estimate_messages(&next),
        };
        (next, Some(info))
    }
}
