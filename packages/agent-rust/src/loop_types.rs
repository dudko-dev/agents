//! The shapes of the loop (`loop-types.ts`): a plan, a step, a step's result, usage. On the wire
//! they are the TypeScript objects: camelCase names, optional fields left out.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// The token a model puts in its reply when a step cannot be done.
pub const BLOCKER_TOKEN: &str = "[BLOCKER]";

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

/// Token counts. All six are always written; the media units (`config.media`) only once a media
/// model was called - they are not tokens, and not added to the token counts.
#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize)]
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
    /// Calls sent to a media model, failed ones included (a failed call may still be billed).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub media_calls: Option<u64>,
    /// Images written.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub images_generated: Option<u64>,
    /// Characters of text sent to the speech model.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub speech_characters: Option<u64>,
    /// Seconds of audio the transcription model reported (0 when it reports none).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transcription_seconds: Option<f64>,
}

// Never NaN: the seconds are a provider's finite, positive number or nothing.
impl Eq for Usage {}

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
        // The media units: absent on both sides stays absent (a run without media looks as it
        // always did); once either side has one, all four are written.
        if other.has_media() {
            self.media_calls = Some(self.media_calls.unwrap_or(0) + other.media_calls.unwrap_or(0));
            self.images_generated =
                Some(self.images_generated.unwrap_or(0) + other.images_generated.unwrap_or(0));
            self.speech_characters =
                Some(self.speech_characters.unwrap_or(0) + other.speech_characters.unwrap_or(0));
            self.transcription_seconds = Some(
                self.transcription_seconds.unwrap_or(0.0)
                    + other.transcription_seconds.unwrap_or(0.0),
            );
        }
    }

    /// Whether any media unit is set (non-zero).
    pub fn has_media(&self) -> bool {
        self.media_calls.unwrap_or(0) > 0
            || self.images_generated.unwrap_or(0) > 0
            || self.speech_characters.unwrap_or(0) > 0
            || self.transcription_seconds.unwrap_or(0.0) > 0.0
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
