//! A node's agent settings: `settings.agent` of a pipeline node (the ui package's
//! `pipeline-format/agent-settings.ts`) - how the node's agent runs, set in an editor and applied
//! by whoever builds the node's agent. Plain data, checked here.
//!
//! - `maxOutputTokens`: the output cap of ONE model call of the node's steps and of its answer
//!   (`limits.per_call.executor` / `.synthesizer`); 0 = no cap of ours.
//! - `maxSteps`: model rounds within one step of its plan (`max_steps_per_task`).
//! - `thinking`: `off` | `low` | `medium` | `high` | `xhigh` | `max` (`off` = the core's `none`).
//! - `temperature`: 0-2.
//! - `planning`: `false` = no planner; `true` = a plan first.
//! - `synthesize`: `false` = the steps' own words are the output; `true` = an answer after them.

use serde_json::{Map, Value};

use crate::config::{AgentConfig, Planning, Synthesize};
use crate::thinking::ThinkingConfig;

/// A node's agent settings, the valid fields only (`PipelineNodeAgentSettings`).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct PipelineNodeAgentSettings {
    pub max_output_tokens: Option<u32>,
    pub max_steps: Option<u32>,
    /// `off` | `low` | `medium` | `high` | `xhigh` | `max`
    pub thinking: Option<String>,
    pub temperature: Option<f64>,
    pub planning: Option<bool>,
    pub synthesize: Option<bool>,
}

/// The bounds of `settings.agent` (`NODE_AGENT_SETTINGS_LIMITS`).
pub struct NodeAgentSettingsLimits {
    pub max_output_tokens: u32,
    pub max_steps: u32,
    pub temperature: f64,
}

pub const NODE_AGENT_SETTINGS_LIMITS: NodeAgentSettingsLimits = NodeAgentSettingsLimits {
    max_output_tokens: 1_000_000,
    max_steps: 64,
    temperature: 2.0,
};

/// `PIPELINE_NODE_THINKING`.
pub const PIPELINE_NODE_THINKING: [&str; 6] = ["off", "low", "medium", "high", "xhigh", "max"];

const KEYS: [&str; 6] = [
    "maxOutputTokens",
    "maxSteps",
    "thinking",
    "temperature",
    "planning",
    "synthesize",
];

/// A JSON number that is a whole number (`Number.isInteger`): `2` and `2.0` alike.
pub(crate) fn whole_number(v: &Value) -> Option<f64> {
    let n = v.as_f64()?;
    (n.is_finite() && n.fract() == 0.0).then_some(n)
}

fn whole_in(v: Option<&Value>, min: f64, max: f64) -> bool {
    v.and_then(whole_number)
        .is_some_and(|n| n >= min && n <= max)
}

/// What is wrong with a node's `settings.agent`, each as `(key, message)` (key `""` for the
/// object itself); empty when it is fine or absent (`nodeAgentSettingsProblems`).
pub fn node_agent_settings_problems(value: Option<&Value>) -> Vec<(String, String)> {
    let Some(value) = value else { return vec![] };
    let Some(o) = value.as_object() else {
        return vec![(String::new(), "must be an object".into())];
    };
    let mut out = vec![];
    for key in o.keys() {
        if !KEYS.contains(&key.as_str()) {
            out.push((
                key.clone(),
                format!("is not an agent setting (known: {})", KEYS.join(", ")),
            ));
        }
    }
    let l = &NODE_AGENT_SETTINGS_LIMITS;
    if o.contains_key("maxOutputTokens")
        && !whole_in(o.get("maxOutputTokens"), 0.0, l.max_output_tokens as f64)
    {
        out.push((
            "maxOutputTokens".into(),
            format!(
                "must be a whole number from 0 (no cap) to {}",
                l.max_output_tokens
            ),
        ));
    }
    if o.contains_key("maxSteps") && !whole_in(o.get("maxSteps"), 1.0, l.max_steps as f64) {
        out.push((
            "maxSteps".into(),
            format!("must be a whole number from 1 to {}", l.max_steps),
        ));
    }
    if o.contains_key("thinking")
        && !o
            .get("thinking")
            .and_then(Value::as_str)
            .is_some_and(|t| PIPELINE_NODE_THINKING.contains(&t))
    {
        out.push((
            "thinking".into(),
            format!("must be one of {}", PIPELINE_NODE_THINKING.join(", ")),
        ));
    }
    if o.contains_key("temperature")
        && !o
            .get("temperature")
            .and_then(Value::as_f64)
            .is_some_and(|t| t.is_finite() && (0.0..=l.temperature).contains(&t))
    {
        out.push((
            "temperature".into(),
            format!("must be a number from 0 to {}", l.temperature),
        ));
    }
    for key in ["planning", "synthesize"] {
        if o.get(key).is_some_and(|v| !v.is_boolean()) {
            out.push((key.into(), "must be true or false".into()));
        }
    }
    out
}

/// A node's agent settings from its `settings`: only the valid fields, never an error
/// (`nodeAgentSettingsOf`).
pub fn node_agent_settings_of(settings: Option<&Value>) -> PipelineNodeAgentSettings {
    let Some(a) = settings
        .and_then(Value::as_object)
        .and_then(|s| s.get("agent"))
        .and_then(Value::as_object)
    else {
        return PipelineNodeAgentSettings::default();
    };
    let agent = Value::Object(a.clone());
    let bad: Vec<String> = node_agent_settings_problems(Some(&agent))
        .into_iter()
        .map(|(k, _)| k)
        .collect();
    let ok = |k: &str| !bad.iter().any(|b| b == k);
    PipelineNodeAgentSettings {
        max_output_tokens: a
            .get("maxOutputTokens")
            .and_then(whole_number)
            .filter(|_| ok("maxOutputTokens"))
            .map(|n| n as u32),
        max_steps: a
            .get("maxSteps")
            .and_then(whole_number)
            .filter(|_| ok("maxSteps"))
            .map(|n| n as u32),
        thinking: a
            .get("thinking")
            .and_then(Value::as_str)
            .filter(|_| ok("thinking"))
            .map(str::to_string),
        temperature: a
            .get("temperature")
            .and_then(Value::as_f64)
            .filter(|_| ok("temperature")),
        planning: a.get("planning").and_then(Value::as_bool),
        synthesize: a.get("synthesize").and_then(Value::as_bool),
    }
}

/// A node's `settings` with its agent settings replaced (`withNodeAgentSettings`): an empty one
/// removes `agent`, and an empty `settings` is `None`. The other keys are kept as they are.
pub fn with_node_agent_settings(
    settings: Option<&Value>,
    agent: &PipelineNodeAgentSettings,
) -> Option<Value> {
    let mut rest: Map<String, Value> = settings
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    rest.shift_remove("agent");
    let mut clean = Map::new();
    let num = |n: f64| serde_json::Number::from_f64(n).map(Value::Number);
    if let Some(n) = agent.max_output_tokens {
        clean.insert("maxOutputTokens".into(), n.into());
    }
    if let Some(n) = agent.max_steps {
        clean.insert("maxSteps".into(), n.into());
    }
    if let Some(t) = &agent.thinking {
        clean.insert("thinking".into(), t.clone().into());
    }
    if let Some(t) = agent.temperature.and_then(num) {
        clean.insert("temperature".into(), t);
    }
    if let Some(b) = agent.planning {
        clean.insert("planning".into(), b.into());
    }
    if let Some(b) = agent.synthesize {
        clean.insert("synthesize".into(), b.into());
    }
    if !clean.is_empty() {
        rest.insert("agent".into(), Value::Object(clean));
    }
    (!rest.is_empty()).then_some(Value::Object(rest))
}

/// A node's agent config with its `settings.agent` applied - for a `configure` of
/// [`node_resolver`](crate::pipeline::node_resolver), which never reads `settings` by itself.
/// Only valid values are read; an unset field leaves the config as it is.
///
/// - `maxOutputTokens` -> `limits.per_call.executor` and `.synthesizer` (0 = no cap of ours);
/// - `maxSteps` -> `max_steps_per_task`;
/// - `thinking` -> `thinking` (`off` = the core's `none`), and the config's `stage_thinking` is
///   dropped: a node that names its thinking means every call of it;
/// - `temperature` -> `temperature`;
/// - `planning` / `synthesize` -> `planning` / `synthesize` (`On` / `Off`).
pub fn apply_node_agent_settings(mut config: AgentConfig, settings: Option<&Value>) -> AgentConfig {
    let a = node_agent_settings_of(settings);
    if let Some(cap) = a.max_output_tokens {
        let mut limits = config.limits.unwrap_or_default();
        let mut per_call = limits.per_call.unwrap_or_default();
        per_call.executor = Some(cap);
        per_call.synthesizer = Some(cap);
        limits.per_call = Some(per_call);
        config.limits = Some(limits);
    }
    if let Some(steps) = a.max_steps {
        config.max_steps_per_task = Some(steps);
    }
    if let Some(thinking) = &a.thinking {
        config.stage_thinking.clear();
        let level = if thinking == "off" { "none" } else { thinking };
        config.thinking = Some(ThinkingConfig::level(level));
    }
    if let Some(t) = a.temperature {
        config.temperature = Some(t);
    }
    if let Some(p) = a.planning {
        config.planning = if p { Planning::On } else { Planning::Off };
    }
    if let Some(s) = a.synthesize {
        config.synthesize = if s { Synthesize::On } else { Synthesize::Off };
    }
    config
}
