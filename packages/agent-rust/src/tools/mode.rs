//! Which tool mode a model gets (`tools/mode.ts`): native function calling, or the prompted
//! JSON protocol for a small on-device model that has none.

use crate::llm::model::LanguageModel;
use regex::Regex;
use std::sync::LazyLock;

/// How the executor asks a model for tool calls.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum ToolMode {
    /// Decide per model ([`select_tool_mode`]).
    #[default]
    Auto,
    Native,
    Prompted,
}

static LOCAL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)web-?llm|mlc|browser-ai|transformers|nano|built-?in").unwrap()
});

/// `prompted` for a provider that names an on-device runtime, `native` for everything else.
pub fn select_tool_mode(model: &dyn LanguageModel, wanted: ToolMode) -> ToolMode {
    match wanted {
        ToolMode::Auto if LOCAL.is_match(model.provider()) => ToolMode::Prompted,
        ToolMode::Auto => ToolMode::Native,
        other => other,
    }
}

impl ToolMode {
    pub fn as_str(self) -> &'static str {
        match self {
            ToolMode::Auto => "auto",
            ToolMode::Native => "native",
            ToolMode::Prompted => "prompted",
        }
    }
}
