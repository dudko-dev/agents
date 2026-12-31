//! A portable thinking level as each provider's own request (the AI SDK's
//! `map-reasoning-to-provider.ts`, `resolveThinkingConfig` of `@ai-sdk/google` and
//! `resolve-openai-reasoning-effort.ts` of `@ai-sdk/openai`). The per-model tables are in
//! `tables.rs`.

use crate::error::{Error, Result};
use crate::providers::tables::{
    G, GOOGLE_LISTED, OPENAI_LISTED, OPENAI_NO_CHAT_TEMPERATURE,
    OPENAI_NO_FUNCTION_TOOLS_WITH_REASONING, OPENAI_SAMPLING_AT_REASONING_EFFORT_NONE,
};
use crate::util::js_round;
use regex::Regex;
use serde_json::{Map, Value, json};
use std::sync::LazyLock;

pub const REASONING_LEVELS: [&str; 6] = ["minimal", "low", "medium", "high", "xhigh", "max"];
pub const DEFAULT_MIN_REASONING_BUDGET: u32 = 1024;
/// The SDK's `reasoningMaxOutputTokens`: what a level's share is taken of for Gemini.
pub const GOOGLE_REASONING_MAX_OUTPUT_TOKENS: u32 = 65536;

/// A level that asks for something (`None` and `provider-default` send nothing).
pub fn is_custom_reasoning(reasoning: Option<&str>) -> bool {
    reasoning.is_some_and(|r| r != "provider-default")
}

/// `reasoning` as one of the efforts a model `supported`s: itself, else the nearest lower one,
/// else the nearest higher.
pub fn map_reasoning_to_provider_effort(
    reasoning: Option<&str>,
    supported: &[&str],
) -> Option<String> {
    let reasoning = reasoning.filter(|r| *r != "provider-default")?;
    let index = REASONING_LEVELS.iter().position(|l| *l == reasoning);
    let lower = REASONING_LEVELS[..index.unwrap_or(0)].iter().rev();
    let higher = REASONING_LEVELS[index.map_or(0, |i| i + 1)..].iter();
    std::iter::once(&reasoning)
        .chain(lower)
        .chain(higher)
        .find(|c| supported.contains(c))
        .map(|c| c.to_string())
}

/// What DeepSeek is sent for a level (`@ai-sdk/deepseek` 3.0.105).
pub struct DeepSeekReasoning {
    /// `thinking.type`: `enabled` or `disabled`.
    pub thinking: Option<String>,
    /// `reasoning_effort`: `low`, `high` or `max`.
    pub effort: Option<String>,
}

/// A level is `thinking` on or off and an effort of `low`, `high` or `max`. The call's own
/// `reasoningEffort` and `thinking` options win over it.
pub fn resolve_deepseek_reasoning(
    reasoning: Option<&str>,
    own_effort: Option<&str>,
    own_thinking: Option<&Value>,
) -> DeepSeekReasoning {
    let level = reasoning.filter(|r| *r != "provider-default");
    let asked = own_thinking
        .and_then(|t| t.get("type"))
        .and_then(Value::as_str);
    let thinking = match asked {
        Some("adaptive") => Some("enabled"),
        Some(own) => Some(own),
        None => level.map(|l| if l == "none" { "disabled" } else { "enabled" }),
    };
    let effort = match own_effort {
        _ if thinking == Some("disabled") => None,
        Some("medium") => Some("high".to_string()),
        Some("xhigh") => Some("max".to_string()),
        Some(own) => Some(own.to_string()),
        None => map_reasoning_to_provider_effort(
            level.filter(|l| *l != "none"),
            &["low", "high", "max"],
        ),
    };
    DeepSeekReasoning {
        thinking: thinking.map(str::to_string),
        effort,
    }
}

fn share(level: &str) -> Option<f64> {
    Some(match level {
        "minimal" => 0.02,
        "low" => 0.1,
        "medium" => 0.3,
        "high" => 0.6,
        "xhigh" => 0.9,
        "max" => 0.95,
        _ => return None,
    })
}

/// `reasoning` as a token budget: the level's share of `max_output_tokens`, inside the bounds.
pub fn map_reasoning_to_provider_budget(
    reasoning: &str,
    max_output_tokens: u32,
    max_reasoning_budget: u32,
    min_reasoning_budget: u32,
) -> u32 {
    let Some(share) = share(reasoning) else {
        return min_reasoning_budget;
    };
    let wanted = js_round(max_output_tokens as f64 * share) as u32;
    wanted.max(min_reasoning_budget).min(max_reasoning_budget)
}

// --- Google ---------------------------------------------------------------------------------

static GEMINI: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)(^|[/.])gemini-").unwrap());
static GEMINI_1: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)(^|[/.])gemini-1(?:[.-]|$)").unwrap());
static GEMINI_2: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)(^|[/.])gemini-2(?:[.-]|$)").unwrap());
static GEMINI_PRO: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)(^|[/.])gemini-pro(?:-vision)?$").unwrap());
static ROBOTICS: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)(^|[/.])gemini-robotics-er-1\.5(?:[.-]|$)").unwrap());
static XHIGH: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)(^|[/.])gemini-4-(?:hydrogen|neon)(?:-|$)").unwrap());
static NAME: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)(?:^|[/.])(gemini-[^/]*)$").unwrap());
static PRO_VERSION: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^gemini-(\d+)(?:\.\d+)?-pro(?:$|-)").unwrap());
static FLASH_VERSION: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^gemini-(\d+)\.(\d+)-flash(?:$|-(.*))").unwrap());

/// How one Gemini model is told to think.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GoogleThinkingModel {
    /// `thinkingConfig.thinkingLevel`, one of these.
    Level(Vec<&'static str>),
    /// `thinkingConfig.thinkingBudget`, between min and max.
    Budget(u32, u32),
}

// The lowest level of a Gemini 3+ model that is not listed.
fn minimum_level(model_id: &str) -> &'static str {
    let name = NAME
        .captures(model_id)
        .map(|c| c[1].to_lowercase())
        .unwrap_or_default();
    if name == "gemini-flash-latest" {
        return "low";
    }
    if PRO_VERSION
        .captures(&name)
        .is_some_and(|c| c[1].parse::<u32>().unwrap_or(0) >= 3)
    {
        return "low";
    }
    let Some(flash) = FLASH_VERSION.captures(&name) else {
        return "minimal";
    };
    // `-flash-lite…` is not a flash model for this rule.
    if flash
        .get(3)
        .is_some_and(|rest| rest.as_str() == "lite" || rest.as_str().starts_with("lite-"))
    {
        return "minimal";
    }
    let (major, minor) = (
        flash[1].parse().unwrap_or(0u32),
        flash[2].parse().unwrap_or(0u32),
    );
    if major > 3 || (major == 3 && minor >= 7) {
        "low"
    } else {
        "minimal"
    }
}

/// The SDK's `usesGemini3Features` for an id it does not list: a Gemini that is not a known
/// 1.x / 2.x.
pub fn uses_gemini3_features(model_id: &str) -> bool {
    GEMINI.is_match(model_id)
        && !(GEMINI_1.is_match(model_id)
            || GEMINI_PRO.is_match(model_id)
            || ROBOTICS.is_match(model_id)
            || GEMINI_2.is_match(model_id))
}

/// Whether a Gemini model takes files inside a function response (`@ai-sdk/google`'s
/// `functionResponseParts`): its catalog row, or the family rule for an id it does not list.
pub fn google_function_response_parts(model_id: &str) -> bool {
    match crate::providers::tables::GOOGLE_FUNCTION_RESPONSE_PARTS
        .iter()
        .find(|(id, _)| *id == model_id)
    {
        Some((_, parts)) => *parts,
        None => uses_gemini3_features(model_id),
    }
}

/// What `model_id` takes: its row of the SDK's matrix, or - for an id that is not listed - the
/// SDK's rule by family and version: a Gemini that is not a known 1.x / 2.x takes levels,
/// everything else a budget.
pub fn google_thinking_model(model_id: &str) -> GoogleThinkingModel {
    if let Some((_, row)) = GOOGLE_LISTED.iter().find(|(id, _)| *id == model_id) {
        return match row {
            G::Level(levels) => GoogleThinkingModel::Level(levels.to_vec()),
            G::Budget(min, max) => GoogleThinkingModel::Budget(*min, *max),
        };
    }
    let id = model_id.to_lowercase();
    let older = GEMINI_1.is_match(model_id)
        || GEMINI_PRO.is_match(model_id)
        || ROBOTICS.is_match(model_id)
        || GEMINI_2.is_match(model_id);
    if GEMINI.is_match(model_id) && !older && !model_id.contains("gemini-3-pro-image") {
        let xhigh = XHIGH.is_match(model_id);
        let lowest = if xhigh {
            "low"
        } else {
            minimum_level(model_id)
        };
        let mut levels = vec![];
        if lowest == "minimal" {
            levels.push("minimal");
        }
        levels.extend(["low", "medium", "high"]);
        if xhigh {
            levels.push("xhigh");
        }
        return GoogleThinkingModel::Level(levels);
    }
    GoogleThinkingModel::Budget(
        if id.contains("2.5-pro") { 128 } else { 0 },
        if id.contains("2.5-pro") || id.contains("gemini-3-pro-image") {
            32768
        } else {
            24576
        },
    )
}

/// A portable level as `model_id`'s `thinkingConfig` fields; `None` when nothing is sent.
pub fn resolve_google_thinking(
    reasoning: Option<&str>,
    model_id: &str,
) -> Option<Map<String, Value>> {
    let level = reasoning.filter(|r| *r != "provider-default")?;
    let out = match google_thinking_model(model_id) {
        GoogleThinkingModel::Level(levels) => {
            json!({"thinkingLevel": map_reasoning_to_provider_effort(Some(level), &levels)?})
        }
        GoogleThinkingModel::Budget(0, _) if level == "none" => json!({"thinkingBudget": 0}),
        GoogleThinkingModel::Budget(min, max) => json!({
            "thinkingBudget": map_reasoning_to_provider_budget(
                level,
                GOOGLE_REASONING_MAX_OUTPUT_TOKENS,
                max,
                min,
            )
        }),
    };
    out.as_object().cloned()
}

// --- OpenAI ---------------------------------------------------------------------------------

static DATED: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"-\d{4}-\d{2}-\d{2}$").unwrap());
static O_SERIES: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^o\d+(?:-|$)").unwrap());
static GPT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^gpt-(\d+)(\.\d+)?(?:-(.+))?$").unwrap());

fn listed(model_id: &str) -> Option<&'static (&'static str, Option<&'static [&'static str]>)> {
    OPENAI_LISTED.iter().find(|(id, _)| *id == model_id)
}

// The row of a model: its own, else - for a dated snapshot that is not listed - its base model's.
fn listed_row(model_id: &str) -> Option<&'static (&'static str, Option<&'static [&'static str]>)> {
    listed(model_id).or_else(|| {
        let base = DATED.replace(model_id, "");
        if base != model_id {
            listed(&base)
        } else {
            None
        }
    })
}

fn unlisted_reasoning_model(model_id: &str) -> bool {
    if O_SERIES.is_match(model_id) {
        return true;
    }
    GPT.captures(model_id).is_some_and(|c| {
        c[1].parse::<u32>().unwrap_or(0) >= 5
            && !(c.get(2).is_none() && c.get(3).is_some_and(|m| m.as_str().starts_with("chat")))
    })
}

/// Whether Chat Completions takes this model's function tools together with reasoning.
pub fn openai_chat_function_tools_with_reasoning(model_id: &str) -> bool {
    listed_row(model_id).is_none_or(|(id, _)| !OPENAI_NO_FUNCTION_TOOLS_WITH_REASONING.contains(id))
}

/// Whether Chat Completions takes a `temperature` for this model at `effort`, the request's
/// `reasoning_effort`. A reasoning model takes one only at `none`, and only the models of
/// `OPENAI_SAMPLING_AT_REASONING_EFFORT_NONE`; any other model does unless it is listed as not.
pub fn openai_chat_takes_temperature(model_id: &str, effort: Option<&str>) -> bool {
    let row = listed_row(model_id).map(|(id, _)| *id);
    if openai_reasoning_efforts(model_id).is_some() {
        effort == Some("none")
            && row.is_some_and(|id| OPENAI_SAMPLING_AT_REASONING_EFFORT_NONE.contains(&id))
    } else {
        row.is_none_or(|id| !OPENAI_NO_CHAT_TEMPERATURE.contains(&id))
    }
}

/// The efforts a model accepts over Chat Completions (`max` is the Responses API's only), or
/// `None` when none are declared: a model that does not reason, or one that is not OpenAI's.
pub fn openai_reasoning_efforts(model_id: &str) -> Option<Vec<&'static str>> {
    let efforts: &[&str] = match listed_row(model_id) {
        Some((_, efforts)) => (*efforts)?,
        None if unlisted_reasoning_model(model_id) => &["low", "medium", "high", "xhigh", "max"],
        None => return None,
    };
    Some(efforts.iter().copied().filter(|e| *e != "max").collect())
}

/// A portable level as a model's `reasoning_effort`: the level itself when the model has it,
/// else the nearest lower one, else the nearest higher. A model with no declared efforts gets
/// the level as it is, and nothing for `none`.
pub fn resolve_openai_reasoning_effort(reasoning: Option<&str>, model_id: &str) -> Option<String> {
    let level = reasoning.filter(|r| *r != "provider-default")?;
    match openai_reasoning_efforts(model_id) {
        None => (level != "none").then(|| level.to_string()),
        Some(efforts) if efforts.contains(&level) => Some(level.to_string()),
        Some(efforts) if level == "none" => efforts.first().map(|e| e.to_string()),
        Some(efforts) => map_reasoning_to_provider_effort(Some(level), &efforts),
    }
}

/// The `reasoning_effort` of a Chat Completions request to OpenAI's `model_id`. The caller's own
/// effort (`providerOptions.openai.reasoningEffort`) wins, unchanged. Without it, a model that
/// refuses function tools together with reasoning is sent `none` whenever the request carries a
/// function tool, and the request fails when the model has no `none`.
pub fn resolve_openai_chat_reasoning_effort(
    model_id: &str,
    reasoning: Option<&str>,
    own_effort: Option<&str>,
    has_function_tools: bool,
) -> Result<Option<String>> {
    if let Some(own) = own_effort {
        return Ok(Some(own.to_string()));
    }
    if has_function_tools && !openai_chat_function_tools_with_reasoning(model_id) {
        if openai_reasoning_efforts(model_id).is_some_and(|e| !e.contains(&"none")) {
            return Err(Error::UnsupportedFunctionality(format!(
                "function tools with {model_id} in the Chat Completions API; use the Responses API instead"
            )));
        }
        return Ok(Some("none".into()));
    }
    Ok(resolve_openai_reasoning_effort(reasoning, model_id))
}
