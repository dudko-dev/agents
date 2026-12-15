//! Compaction (`compaction.ts`, `memory/compress.ts`): the token estimate, and the summaries
//! that replace old conversation turns and old steps of a long run. A summary that fails leaves
//! what it was given: compaction never loses a conversation.

use crate::llm::generate::{GenerateOptions, generate_text};
use crate::llm::model::LanguageModel;
use crate::loop_types::Usage;
use crate::memory::store::StoredMessage;
use crate::texts::{COMPRESS__SUMMARY_SYSTEM, COMPRESS__TRACE_SYSTEM};
use crate::util::len16;
use tokio_util::sync::CancellationToken;

/// When and how a run compacts.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct CompactionConfig {
    /// The model's context window. Default 128000.
    pub context_window_tokens: Option<u64>,
    /// Compact above this many tokens. Default: `threshold_ratio` of the window.
    pub threshold_tokens: Option<u64>,
    /// Default 0.85.
    pub threshold_ratio: Option<f64>,
    /// Conversation messages kept as they are. Default 4.
    pub keep_recent_turns: Option<usize>,
    /// Steps of the trace kept as they are. Default 3.
    pub keep_recent_steps: Option<usize>,
    /// `Some(false)`: never compact by itself.
    pub auto: Option<bool>,
    pub summary_max_tokens: Option<u32>,
    /// Cap on what the model reads of one tool result, in characters. Default 20000; 0 = none.
    pub max_tool_output_chars: Option<usize>,
    /// Inside one step's tool loop: once its conversation passes this many tokens, the oldest
    /// tool results become one-line stubs (context editing). Default: a quarter of the window;
    /// 0 = never.
    pub clear_tool_results_after_tokens: Option<u64>,
    /// Most recent tool results kept verbatim when clearing. Default 3.
    pub keep_tool_results: Option<usize>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ResolvedCompaction {
    pub context_window_tokens: u64,
    pub threshold_tokens: u64,
    pub keep_recent_turns: usize,
    pub keep_recent_steps: usize,
    pub auto: bool,
    pub max_tool_output_chars: usize,
    pub clear_tool_results_after_tokens: u64,
    pub keep_tool_results: usize,
}

pub fn resolve_compaction(c: Option<&CompactionConfig>) -> ResolvedCompaction {
    let c = c.copied().unwrap_or_default();
    let window = c
        .context_window_tokens
        .filter(|w| *w > 0)
        .unwrap_or(128_000);
    let ratio = c
        .threshold_ratio
        .filter(|r| *r > 0.0 && *r <= 1.0)
        .unwrap_or(0.85);
    ResolvedCompaction {
        context_window_tokens: window,
        threshold_tokens: c
            .threshold_tokens
            .filter(|t| *t > 0)
            .unwrap_or((window as f64 * ratio).floor() as u64),
        keep_recent_turns: c.keep_recent_turns.unwrap_or(4),
        keep_recent_steps: c.keep_recent_steps.unwrap_or(3),
        auto: c.auto != Some(false),
        max_tool_output_chars: c.max_tool_output_chars.unwrap_or(20_000),
        clear_tool_results_after_tokens: c.clear_tool_results_after_tokens.unwrap_or(window / 4),
        keep_tool_results: c.keep_tool_results.unwrap_or(3),
    }
}

fn is_wide(c: u16) -> bool {
    (0x3040..=0x9fff).contains(&c)
        || (0xac00..=0xd7af).contains(&c)
        || (0xd800..=0xdfff).contains(&c)
}

/// An estimate of the tokens of `text`, without a tokenizer: script-aware, and erring HIGH (1.1-
/// 1.4x a real tokenizer, never below), so a prompt judged to fit does fit. The same numbers as
/// the TypeScript cores' estimate, character class by character class.
pub fn estimate_tokens(text: &str) -> u64 {
    let (mut letters, mut digits, mut spaces, mut newlines, mut punct, mut other, mut wide) =
        (0u64, 0u64, 0u64, 0u64, 0u64, 0u64, 0u64);
    for c in text.encode_utf16() {
        match c {
            97..=122 | 65..=90 => letters += 1,
            48..=57 => digits += 1,
            32 | 9 => spaces += 1,
            10 => newlines += 1,
            0..=127 => punct += 1,
            c if is_wide(c) => wide += 1,
            _ => other += 1,
        }
    }
    let thousandths = 440 * letters
        + 1100 * digits
        + 1210 * punct
        + 275 * spaces
        + 1100 * newlines
        + 550 * other
        + 1100 * wide;
    thousandths.div_ceil(1000)
}

pub fn estimate_messages_tokens(msgs: &[StoredMessage]) -> u64 {
    msgs.iter()
        .map(|m| estimate_tokens(&format!("{}: {}\n", m.role, m.content)))
        .sum()
}

fn tail16(s: &str, n: usize) -> String {
    let units: Vec<u16> = s.encode_utf16().collect();
    if units.len() <= n {
        return s.to_string();
    }
    String::from_utf16_lossy(&units[units.len() - n..])
}

/// The newest lines that fit `max_tokens`, in their order.
fn newest_within(lines: &[String], max_tokens: Option<u64>) -> String {
    let Some(max) = max_tokens else {
        return tail16(&lines.join("\n"), 48_000);
    };
    let mut kept: Vec<String> = vec![];
    let mut used = 0;
    for line in lines.iter().rev() {
        let t = estimate_tokens(line) + 1;
        if used + t > max {
            if kept.is_empty() {
                kept.push(tail16(line, (max.max(1) * 2) as usize));
            }
            break;
        }
        kept.insert(0, line.clone());
        used += t;
    }
    kept.join("\n")
}

#[derive(Debug, Clone, Default)]
pub struct CompressOptions {
    /// Compact above this many estimated tokens.
    pub threshold_tokens: Option<u64>,
    /// Without `threshold_tokens`: compact above this many characters (default 12000).
    pub max_chars: Option<usize>,
    pub keep_recent: Option<usize>,
    pub summary_max_tokens: Option<u32>,
    /// How much of the old part the summary call may read.
    pub max_input_tokens: Option<u64>,
    /// Compact whatever the size.
    pub force: bool,
    pub timeout_ms: Option<u64>,
    pub cancel: CancellationToken,
}

/// `messages` with everything but the newest `keep_recent` replaced by one summary message, when
/// they are over the threshold. Returns what it was given (and no usage) otherwise, and when the
/// summary call fails or says nothing.
pub async fn compress_history(
    messages: Vec<StoredMessage>,
    model: &dyn LanguageModel,
    opts: &CompressOptions,
) -> (Vec<StoredMessage>, Option<Usage>) {
    let keep = opts.keep_recent.unwrap_or(6);
    if messages.len() <= keep + 1 {
        return (messages, None);
    }
    if !opts.force {
        let under = match opts.threshold_tokens {
            Some(t) => t == 0 || estimate_messages_tokens(&messages) <= t,
            None => {
                let max = opts.max_chars.unwrap_or(12_000);
                max == 0 || messages.iter().map(|m| len16(&m.content)).sum::<usize>() <= max
            }
        };
        if under {
            return (messages, None);
        }
    }
    let (head, tail) = messages.split_at(messages.len() - keep);
    let lines: Vec<String> = head
        .iter()
        .map(|m| format!("{}: {}", m.role, m.content))
        .collect();
    let result = generate_text(
        model,
        &GenerateOptions {
            system: Some(COMPRESS__SUMMARY_SYSTEM.to_string()),
            prompt: Some(newest_within(&lines, opts.max_input_tokens)),
            max_output_tokens: Some(opts.summary_max_tokens.unwrap_or(400)),
            timeout_ms: opts.timeout_ms,
            cancel: opts.cancel.clone(),
            ..Default::default()
        },
    )
    .await;
    let Ok(result) = result else {
        return (messages, None);
    };
    let clean = result.text.trim();
    if clean.is_empty() {
        return (messages, Some(result.usage));
    }
    let mut out = vec![StoredMessage {
        role: "system".into(),
        content: format!(
            "Summary of earlier conversation:\n{}{}",
            super::action_record::neutralize_action_records(clean),
            super::action_record::carried_action_records(head.iter().map(|m| m.content.as_str()))
        ),
        ts: head[0].ts,
    }];
    out.extend_from_slice(tail);
    (out, Some(result.usage))
}

/// The lines of the steps done so far with the old ones replaced by one summary line, when they
/// are over `threshold_tokens`.
pub async fn compact_steps(
    done: Vec<String>,
    model: &dyn LanguageModel,
    threshold_tokens: u64,
    opts: &CompressOptions,
) -> (Vec<String>, Option<Usage>) {
    let keep = opts.keep_recent.unwrap_or(3);
    if done.len() <= keep + 1
        || (!opts.force && estimate_tokens(&done.join("\n")) <= threshold_tokens)
    {
        return (done, None);
    }
    let head = &done[..done.len() - keep];
    let lines: Vec<String> = head
        .iter()
        .enumerate()
        .map(|(i, l)| format!("{}. {l}", i + 1))
        .collect();
    let result = generate_text(
        model,
        &GenerateOptions {
            system: Some(COMPRESS__TRACE_SYSTEM.to_string()),
            prompt: Some(newest_within(
                &lines,
                opts.max_input_tokens.or(Some(1_000_000_000)),
            )),
            max_output_tokens: Some(opts.summary_max_tokens.unwrap_or(600)),
            timeout_ms: opts.timeout_ms,
            cancel: opts.cancel.clone(),
            ..Default::default()
        },
    )
    .await;
    let Ok(result) = result else {
        return (done, None);
    };
    let clean = result.text.trim().to_string();
    if clean.is_empty() {
        return (done, Some(result.usage));
    }
    let mut out = vec![format!(
        "Summary of {} earlier step(s): {clean}",
        head.len()
    )];
    out.extend_from_slice(&done[head.len()..]);
    (out, Some(result.usage))
}
