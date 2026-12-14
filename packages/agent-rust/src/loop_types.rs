//! The shapes of the loop (`loop-types.ts`): a plan, a step, a step's result, usage. On the wire
//! they are the TypeScript objects: camelCase names, optional fields left out.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// The token a model puts in its reply when a step cannot be done.
pub const BLOCKER_TOKEN: &str = "[BLOCKER]";

/// The sentinel's word, as a model that drops the brackets writes it.
const BLOCKER_WORD: &str = "BLOCKER";

/// What a model plausibly wraps the leading word in: `**BLOCKER**`, `(BLOCKER)`, a half-bracket.
const BLOCKER_WRAPS: [(&str, &str); 7] = [
    ("**", "**"),
    ("`", "`"),
    ("(", ")"),
    ("<", ">"),
    ("[", ""),
    ("", "]"),
    ("", ""),
];

/// What may follow the leading word for it to be the sentinel (or the reply ends there).
const BLOCKER_FOLLOWS: [char; 8] = [' ', '\t', '\n', '\r', ':', '-', '.', ','];

/// What is dropped between the leading word and the reason after it.
const BLOCKER_SEPARATORS: [char; 10] = [
    ' ', '\t', '\n', '\r', ':', '-', '.', ',', '\u{2013}', '\u{2014}',
];

/// How many bytes of `text` (already trimmed at the start) the bare sentinel takes, or 0. A small
/// model writes the word without its brackets (`BLOCKER`, `BLOCKER: no such file`). It counts
/// only in UPPERCASE and only as the reply's LEADING token: the word in a sentence ("the main
/// BLOCKER is ..."), in another case, or as part of a longer one (`BLOCKERS`, `BLOCKER_X`) is
/// ordinary text - a false positive turns a good answer into a blocked step.
fn leading_blocker_length(text: &str) -> usize {
    for (open, close) in BLOCKER_WRAPS {
        let token = format!("{open}{BLOCKER_WORD}{close}");
        let Some(after) = text.strip_prefix(token.as_str()) else {
            continue;
        };
        match after.chars().next() {
            None => return token.len(),
            Some(next) if BLOCKER_FOLLOWS.contains(&next) => return token.len(),
            Some(_) => {}
        }
    }
    0
}

/// THE test for the sentinel, used wherever a reply is read for it (`readBlocker` in the
/// TypeScript and Dart cores): whether the executor said it could not complete the step, and the
/// reply without the sentinel. Blocked on the exact `[BLOCKER]` anywhere, or on the bare word
/// leading the reply (see `leading_blocker_length`). The text comes back trimmed, without any copy
/// of the sentinel and without the separator after a leading bare word, so the reason reads
/// cleanly; a reply that is not blocked comes back as is.
pub fn read_blocker(raw: &str) -> (bool, String) {
    let start = raw.trim_start();
    let lead = leading_blocker_length(start);
    if lead == 0 && !raw.contains(BLOCKER_TOKEN) {
        return (false, raw.to_string());
    }
    let rest = if lead > 0 {
        start[lead..].trim_start_matches(BLOCKER_SEPARATORS)
    } else {
        start
    };
    (
        true,
        rest.split(BLOCKER_TOKEN)
            .collect::<String>()
            .trim()
            .to_string(),
    )
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanStep {
    pub id: String,
    pub description: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expected_outcome: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub suggested_tools: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub requires_tools: Option<bool>,
    /// `low` | `medium` | `high`
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub complexity: Option<String>,
    /// Set (to `true`) on the one step of a run without planning.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub direct: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
pub struct Plan {
    pub thought: String,
    pub steps: Vec<PlanStep>,
}

/// Token counts. All six are always written.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    #[serde(default)]
    pub input_tokens: u64,
    #[serde(default)]
    pub output_tokens: u64,
    #[serde(default)]
    pub total_tokens: u64,
    #[serde(default)]
    pub reasoning_tokens: u64,
    #[serde(default)]
    pub cached_input_tokens: u64,
    #[serde(default)]
    pub cache_write_tokens: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decision_calls: Option<u64>,
}

impl Usage {
    /// `self` plus `other`, field by field.
    pub fn add(&mut self, other: &Usage) {
        self.input_tokens += other.input_tokens;
        self.output_tokens += other.output_tokens;
        self.total_tokens += other.total_tokens;
        self.reasoning_tokens += other.reasoning_tokens;
        self.cached_input_tokens += other.cached_input_tokens;
        self.cache_write_tokens += other.cache_write_tokens;
        if let Some(n) = other.decision_calls {
            self.decision_calls = Some(self.decision_calls.unwrap_or(0) + n);
        }
    }
}

/// One tool call of a step, as the trace keeps it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ToolCall {
    pub name: String,
    pub input: Value,
    pub output: Value,
    pub ok: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StepResult {
    pub step: PlanStep,
    pub summary: String,
    pub tool_calls: Vec<ToolCall>,
    pub blocked: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tier: Option<crate::tiers::ModelTier>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    /// The escalations that led to the tier the step finished on, in order.
    pub escalations: Option<Vec<crate::tiers::StepEscalation>>,
}
