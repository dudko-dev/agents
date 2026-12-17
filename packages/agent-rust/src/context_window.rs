//! The model's own context window (the browser core's `context-window.ts`, its part about models
//! that know their window). A cloud model's window is large and the host states it
//! (`compaction.context_window_tokens`); a model on the device or a local server has a small one
//! and says it itself ([`LanguageModel::context_window_tokens`]). The agent sizes everything that
//! grows from the window, so it has to be the model's real one.

use crate::llm::model::LanguageModel;
use crate::memory::compress::{CompactionConfig, ResolvedCompaction};

/// The model's own context window when it knows it, else `None` (`contextWindowOf`).
pub fn context_window_of(model: &dyn LanguageModel) -> Option<u64> {
    model.context_window_tokens().filter(|w| *w > 0)
}

/// Fit the compaction settings to the model's window (`fitCompactionToWindow`): the window in
/// use is the configured one, never larger than the model's own, and every size derived from it
/// shrinks with it - also a size the host set for a larger window.
pub fn fit_compaction_to_window(
    resolved: ResolvedCompaction,
    configured: Option<&CompactionConfig>,
    model_window: Option<u64>,
) -> ResolvedCompaction {
    let stated = configured
        .and_then(|c| c.context_window_tokens)
        .filter(|w| *w > 0);
    let asked = stated
        .or(model_window)
        .unwrap_or(resolved.context_window_tokens);
    let window = match model_window {
        Some(own) => asked.min(own),
        None => asked,
    };
    if window == resolved.context_window_tokens && model_window.is_none() {
        return resolved;
    }
    let quarter = window / 4;
    let ratio = configured
        .and_then(|c| c.threshold_ratio)
        .filter(|r| *r > 0.0 && *r <= 1.0)
        .unwrap_or(0.85);
    let threshold = configured
        .and_then(|c| c.threshold_tokens)
        .filter(|t| *t > 0)
        .unwrap_or((window as f64 * ratio).floor() as u64);
    let clear_after = configured.and_then(|c| c.clear_tool_results_after_tokens);
    let max_chars = configured.and_then(|c| c.max_tool_output_chars);
    ResolvedCompaction {
        context_window_tokens: window,
        // A threshold the host set for a larger window comes down with the window: never past
        // 95% of what the model really has (the answer and a step's growth need the rest).
        threshold_tokens: threshold.min((window as f64 * 0.95).floor() as u64),
        // One result may take a quarter of the window (~4 characters per token).
        max_tool_output_chars: match max_chars {
            Some(0) => 0,
            other => other.unwrap_or(20_000).min(window as usize),
        },
        // 0 = never stays never.
        clear_tool_results_after_tokens: match clear_after {
            Some(0) => 0,
            other => other.unwrap_or(quarter).min(quarter),
        },
        // A small window holds fewer verbatim results.
        keep_tool_results: configured
            .and_then(|c| c.keep_tool_results)
            .unwrap_or_else(|| (window / 8192).clamp(1, 3) as usize),
        ..resolved
    }
}

/// The window an executor tier's model WRITES into: its own window when it knows it (never more
/// than the window the host stated), else the stated one, else the run's - and never less than
/// the run's, which the step's prompt was sized for, so the room is there.
pub fn tier_window(run_window: u64, own: Option<u64>, stated: Option<u64>) -> u64 {
    let stated = stated.filter(|w| *w > 0);
    let window = match own {
        Some(own) => stated.map_or(own, |s| own.min(s)),
        None => stated.unwrap_or(run_window),
    };
    window.max(run_window)
}
