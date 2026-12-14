//! Thinking (`thinking.ts`): one portable setting - a level, optionally a token budget - turned
//! into what each provider takes. The level goes out as `CallOptions::reasoning` and each
//! provider maps it to its own request (`providers/reasoning.rs`).

use regex::Regex;
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use std::sync::LazyLock;

/// A stage of the loop that calls a model.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Stage {
    Planner,
    Executor,
    Replanner,
    Synthesizer,
}

impl Stage {
    pub fn as_str(self) -> &'static str {
        match self {
            Stage::Planner => "planner",
            Stage::Executor => "executor",
            Stage::Replanner => "replanner",
            Stage::Synthesizer => "synthesizer",
        }
    }
}

/// How much a model should think.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ThinkingConfig {
    /// `none` | `minimal` | `low` | `medium` | `high` | `xhigh` | `max`. `None` = `medium`.
    pub level: Option<String>,
    /// An exact budget, for the providers that take one (Anthropic, Gemini 2.5).
    pub budget_tokens: Option<u32>,
    /// `Some(false)`: do not ask for the thoughts themselves.
    pub include_thoughts: Option<bool>,
}

impl ThinkingConfig {
    pub fn level(level: impl Into<String>) -> Self {
        ThinkingConfig {
            level: Some(level.into()),
            ..Default::default()
        }
    }
}

/// A thinking setting as the calls take it.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct ResolvedThinking {
    pub reasoning: Option<String>,
    pub provider_options: Map<String, Value>,
}

fn object(v: Value) -> Map<String, Value> {
    match v {
        Value::Object(m) => m,
        _ => Map::new(),
    }
}

/// `setting` as a level and the provider options that go with it.
pub fn resolve_thinking(setting: Option<&ThinkingConfig>) -> ResolvedThinking {
    let Some(cfg) = setting else {
        return ResolvedThinking::default();
    };
    let level = cfg.level.clone().unwrap_or_else(|| "medium".into());
    if level == "none" {
        return ResolvedThinking {
            reasoning: Some(level),
            ..Default::default()
        };
    }
    let include = cfg.include_thoughts != Some(false);
    let provider_options = match cfg.budget_tokens.filter(|b| *b > 0) {
        Some(budget) => object(json!({
            "anthropic": {"thinking": {"type": "enabled", "budgetTokens": budget}},
            "google": {"thinkingConfig": {"thinkingBudget": budget, "includeThoughts": include}},
        })),
        None if include => object(json!({
            "google": {"thinkingConfig": {"includeThoughts": true}},
            "openai": {"reasoningSummary": "auto"},
        })),
        None => Map::new(),
    };
    ResolvedThinking {
        reasoning: Some(level),
        provider_options,
    }
}

/// The setting of `stage`: its own entry (which may switch thinking off), else the agent's.
pub fn thinking_for<'a>(
    stage: Stage,
    top: Option<&'a ThinkingConfig>,
    per_stage: &'a HashMap<Stage, Option<ThinkingConfig>>,
) -> Option<&'a ThinkingConfig> {
    match per_stage.get(&stage) {
        Some(own) => own.as_ref(),
        None => top,
    }
}

/// `b` laid over `a`, objects merged key by key.
pub fn merge_provider_options(
    a: &Map<String, Value>,
    b: &Map<String, Value>,
) -> Map<String, Value> {
    let mut out = a.clone();
    for (k, v) in b {
        let merged = match (out.get(k), v) {
            (Some(Value::Object(x)), Value::Object(y)) => {
                Value::Object(merge_provider_options(x, y))
            }
            _ => v.clone(),
        };
        out.insert(k.clone(), merged);
    }
    out
}

static REASONS: LazyLock<Vec<Regex>> = LazyLock::new(|| {
    [
        r"^claude-(?:(?:opus|sonnet|haiku)-(?:[5-9]|\d{2,})|fable|mythos)\b",
        r"^o[1-9](?:-|$)",
        r"^gpt-5(?:-(?:mini|nano|pro|codex))*(?:-\d{4}-\d{2}-\d{2})?$",
        r"^gpt-oss\b",
        r"^gemini-(?:2\.5-pro|[3-9])",
        r"^deepseek-(?:reasoner|r1)\b",
        r"^qwq\b",
    ]
    .iter()
    .map(|p| Regex::new(p).unwrap())
    .collect()
});
static BEDROCK: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(?:[a-z]{2,6}\.)?anthropic\.").unwrap());
static GROK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^grok-(?:3-mini|[4-9])").unwrap());

/// Whether a model with this id reasons without being asked to (so a default output cap would
/// cut its thinking, not its answer).
pub fn reasons_by_default(model_id: &str) -> bool {
    let last = model_id.rsplit('/').next().unwrap_or("").to_lowercase();
    let id = BEDROCK.replace(&last, "");
    if id.is_empty() {
        return false;
    }
    REASONS.iter().any(|re| re.is_match(&id))
        || (id.starts_with("gemini-2.5-flash") && !id.starts_with("gemini-2.5-flash-lite"))
        || (GROK.is_match(&id) && !id.contains("non-reasoning"))
}

/// Thinking in Anthropic's MANUAL mode (`thinking: {type: enabled, budget}`): the turn a tool
/// loop continues must start with its thinking block, so the step's history stays append-only
/// (no tool result is cleared). This crate's Anthropic provider turns a reasoning level into a
/// budget, so a level on an Anthropic model is manual thinking too.
pub fn is_manual_thinking(
    model: &dyn crate::llm::model::LanguageModel,
    reasoning: Option<&str>,
    provider_options: &Map<String, Value>,
) -> bool {
    let enabled = |provider: &str, key: &str| {
        provider_options
            .get(provider)
            .and_then(|p| p.get(key))
            .and_then(|t| t.get("type"))
            .and_then(Value::as_str)
            == Some("enabled")
    };
    enabled("anthropic", "thinking")
        || enabled("bedrock", "reasoningConfig")
        || (model.provider().starts_with("anthropic")
            && reasoning
                .and_then(crate::providers::anthropic::anthropic_level_budget)
                .is_some())
}

/// Whether a stage wants its thoughts streamed (`step.reasoning-delta` /
/// `final.reasoning-delta`): not when its setting says `include_thoughts: Some(false)`.
pub fn stage_emits_thoughts(
    stage: Stage,
    top: Option<&ThinkingConfig>,
    per_stage: &HashMap<Stage, Option<ThinkingConfig>>,
) -> bool {
    thinking_for(stage, top, per_stage).and_then(|t| t.include_thoughts) != Some(false)
}
