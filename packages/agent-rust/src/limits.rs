//! Run-level token limits (`limits.ts`): a cap that is reached stops the run at the next boundary.

use crate::loop_types::Usage;
use serde::{Deserialize, Serialize};

/// The output cap of one call, per stage. `0` = no cap for that stage.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct PerCallLimits {
    pub planner: Option<u32>,
    pub executor: Option<u32>,
    pub replanner: Option<u32>,
    pub synthesizer: Option<u32>,
}

/// Caps of a whole run. A missing cap does not limit.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct TokenLimits {
    pub max_input_tokens: Option<u64>,
    pub max_output_tokens: Option<u64>,
    pub max_total_tokens: Option<u64>,
    pub max_reasoning_tokens: Option<u64>,
    pub per_call: Option<PerCallLimits>,
}

/// The cap a run went over.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LimitBreach {
    /// `total` | `input` | `output` | `reasoning`
    pub kind: String,
    pub tokens: u64,
    pub cap: u64,
}

/// The first cap `usage` has reached (`>=`), in the order total, input, output, reasoning.
pub fn check_limits(usage: &Usage, limits: Option<&TokenLimits>) -> Option<LimitBreach> {
    let l = limits?;
    let checks = [
        ("total", usage.total_tokens, l.max_total_tokens),
        ("input", usage.input_tokens, l.max_input_tokens),
        ("output", usage.output_tokens, l.max_output_tokens),
        ("reasoning", usage.reasoning_tokens, l.max_reasoning_tokens),
    ];
    checks.into_iter().find_map(|(kind, tokens, cap)| {
        let cap = cap.filter(|c| *c > 0)?;
        (tokens >= cap).then(|| LimitBreach {
            kind: kind.to_string(),
            tokens,
            cap,
        })
    })
}

/// What a tool call gets when the run's `max_tool_calls` is spent.
pub fn tool_budget_message(max: u32) -> String {
    format!(
        "Tool-call budget exhausted ({max} per run). Do not call more tools; report what you have."
    )
}
