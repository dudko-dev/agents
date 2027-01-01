//! Compaction (`compaction.ts`, `memory/compress.ts`): the token estimate, and the summaries
//! that replace old conversation turns and old steps of a long run. Without a summary the older
//! part is shortened for sending, never for storing (`on_fallback`).

use crate::error::Error;
use crate::llm::generate::{GenerateOptions, generate_text};
use crate::llm::model::{FinishReason, LanguageModel};
use crate::loop_types::Usage;
use crate::memory::compaction_shared::{
    SummaryAnswer, SummaryLimits, Written, fallback_summary, write_summary,
};
use crate::memory::store::StoredMessage;
use crate::texts::{COMPRESS__SUMMARY_HEAD, COMPRESS__SUMMARY_SYSTEM, COMPRESS__TRACE_SYSTEM};
use crate::thinking::reasons_by_default;
use crate::util::len16;
use regex::Regex;
use std::sync::{Arc, LazyLock, Mutex};
use tokio_util::sync::CancellationToken;

/// When and how a run compacts.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct CompactionConfig {
    /// The model's context window. Default 128000.
    pub context_window_tokens: Option<u64>,
    /// Compact past this many estimated tokens of the whole context. Default: `threshold_ratio`
    /// of the window, or less where the next answer would not fit after it
    /// (`compaction_threshold_tokens`).
    pub threshold_tokens: Option<u64>,
    /// Default 0.85.
    pub threshold_ratio: Option<f64>,
    /// Conversation messages kept as they are. Default 4.
    pub keep_recent_turns: Option<usize>,
    /// Steps of the trace kept as they are. Default 3.
    pub keep_recent_steps: Option<usize>,
    /// `Some(false)`: never compact by itself.
    pub auto: Option<bool>,
    /// Output cap of a summary call (default: a share of the window; none for a model that
    /// reasons, whose thoughts count against it).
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

/// Something a compaction tells its caller.
#[derive(Clone)]
pub struct CompressNotice(Arc<dyn Fn() + Send + Sync>);

impl CompressNotice {
    pub fn new(tell: impl Fn() + Send + Sync + 'static) -> Self {
        CompressNotice(Arc::new(tell))
    }

    fn tell(notice: &Option<Self>) {
        if let Some(CompressNotice(tell)) = notice {
            tell();
        }
    }
}

impl std::fmt::Debug for CompressNotice {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("CompressNotice")
    }
}

#[derive(Debug, Clone, Default)]
pub struct CompressOptions {
    /// Compact above this many estimated tokens.
    pub threshold_tokens: Option<u64>,
    /// Without `threshold_tokens`: compact above this many characters (default 12000).
    pub max_chars: Option<usize>,
    pub keep_recent: Option<usize>,
    /// Output cap of the summary call, never lifted (0 = none; default 400, or 600 for steps).
    pub summary_max_tokens: Option<u32>,
    /// The cap when `summary_max_tokens` sets none: lifted to try an empty answer once more.
    pub default_max_tokens: Option<u32>,
    /// The cap for a model that reasons (default none: its thoughts count against it).
    pub thinking_max_tokens: Option<u32>,
    /// The model is known to reason although its id does not say so.
    pub reasons: bool,
    /// A summary call showed that the model reasons.
    pub on_reasoned: Option<CompressNotice>,
    /// Do not ask the model (it wrote no summary a moment ago): the fallback alone.
    pub skip_model: bool,
    /// The model wrote no summary (not called for a stop).
    pub on_summary_failed: Option<CompressNotice>,
    /// The older part was shortened without a summary ([`fallback_summary`]). What comes back
    /// then is for sending, not for storing: a later attempt wants the whole of it.
    pub on_fallback: Option<CompressNotice>,
    /// How much of the old part the summary call may read.
    pub max_input_tokens: Option<u64>,
    /// Compact whatever the size.
    pub force: bool,
    pub timeout_ms: Option<u64>,
    pub cancel: CancellationToken,
}

static STEPS_HEAD: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^Summary of [0-9]+ earlier step\(s\): ").unwrap());

// The summary of `prompt`, at most two calls of the model (`write_summary`), and what they cost.
// No text and not `stopped`: the model wrote none.
async fn summarise(
    model: &dyn LanguageModel,
    system: &str,
    prompt: String,
    opts: &CompressOptions,
    default_cap: u32,
) -> (Written, Option<Usage>) {
    let stopped = || opts.cancel.is_cancelled();
    if opts.skip_model {
        let stopped = stopped();
        return (
            Written {
                text: None,
                stopped,
            },
            None,
        );
    }
    let spent: Mutex<Option<Usage>> = Mutex::new(None);
    let limits = SummaryLimits {
        reasons: opts.reasons || reasons_by_default(model.model_id()),
        summary_max_tokens: opts.summary_max_tokens,
        default_max_tokens: opts
            .default_max_tokens
            .or_else(|| opts.summary_max_tokens.is_none().then_some(default_cap)),
        thinking_max_tokens: opts.thinking_max_tokens,
    };
    let written = write_summary(
        model,
        limits,
        |call| {
            let options = GenerateOptions {
                system: Some(system.to_string()),
                prompt: Some(prompt.clone()),
                reasoning: call.no_thinking.then(|| "none".to_string()),
                max_output_tokens: call.max_tokens,
                timeout_ms: opts.timeout_ms,
                cancel: opts.cancel.clone(),
                ..Default::default()
            };
            let spent = &spent;
            async move {
                let result = generate_text(model, &options).await?;
                spent
                    .lock()
                    .unwrap()
                    .get_or_insert_with(Usage::default)
                    .add(&result.usage);
                Ok(SummaryAnswer {
                    cut: result.finish_reason == FinishReason::Length,
                    reasoned: result.usage.reasoning_tokens > 0 || !result.reasoning.is_empty(),
                    text: result.text,
                })
            }
        },
        stopped,
        // Out of time: a second call would take as long again. A call the host refused is not
        // made again either.
        |err| matches!(err, Error::Timeout(_) | Error::ModelCallRefused(_)),
        || CompressNotice::tell(&opts.on_reasoned),
    )
    .await;
    if written.text.is_none() && !written.stopped {
        CompressNotice::tell(&opts.on_summary_failed);
    }
    (written, spent.into_inner().unwrap())
}

/// `messages` with everything but the newest `keep_recent` replaced by one summary message, when
/// they are over the threshold. When the model writes no summary and they are over
/// `threshold_tokens`, the older part is shortened without one (`on_fallback`); a forced call, a
/// stop and the characters threshold leave them as they are. Returns what it was given when
/// nothing is done, with what the summary calls cost.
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
    let line = |m: &StoredMessage| format!("{}: {}", m.role, m.content);
    let lines: Vec<String> = head.iter().map(line).collect();
    let (written, spent) = summarise(
        model,
        COMPRESS__SUMMARY_SYSTEM,
        newest_within(&lines, opts.max_input_tokens),
        opts,
        400,
    )
    .await;
    let fallback = written.text.is_none();
    let body = match written.text {
        Some(body) => body,
        None => {
            if written.stopped || opts.force || opts.threshold_tokens.is_none() {
                return (messages, spent);
            }
            let earlier = head[0].content.strip_prefix(COMPRESS__SUMMARY_HEAD);
            let rest = &head[usize::from(earlier.is_some())..];
            fallback_summary(
                &rest.iter().map(line).collect::<Vec<_>>(),
                rest.iter()
                    .find(|m| m.role == "user")
                    .map(|m| m.content.as_str()),
                earlier,
                opts.threshold_tokens,
            )
        }
    };
    let mut out = vec![StoredMessage {
        role: "system".into(),
        // The model's summary may drop or bend the runner's records of the turns it folds in:
        // the newest are kept after it as they are (a look-alike it wrote is made harmless).
        content: format!(
            "{COMPRESS__SUMMARY_HEAD}{}{}",
            super::action_record::neutralize_action_records(&body),
            super::action_record::carried_action_records(head.iter().map(|m| m.content.as_str()))
        ),
        ts: head[0].ts,
    }];
    out.extend_from_slice(tail);
    if fallback {
        if estimate_messages_tokens(&out) >= estimate_messages_tokens(&messages) {
            return (messages, spent);
        }
        CompressNotice::tell(&opts.on_fallback);
    }
    (out, spent)
}

/// The lines of the steps done so far with the old ones replaced by one summary line, when they
/// are over `threshold_tokens`. Without a summary from the model the older lines are shortened as
/// [`compress_history`] shortens a conversation.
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
    let (written, spent) = summarise(
        model,
        COMPRESS__TRACE_SYSTEM,
        newest_within(&lines, opts.max_input_tokens.or(Some(1_000_000_000))),
        opts,
        600,
    )
    .await;
    let fallback = written.text.is_none();
    let body = match written.text {
        Some(body) => body,
        None => {
            if written.stopped || opts.force {
                return (done, spent);
            }
            let earlier = STEPS_HEAD.find(&head[0]).map(|m| &head[0][m.end()..]);
            fallback_summary(
                &head[usize::from(earlier.is_some())..],
                None,
                earlier,
                Some(threshold_tokens),
            )
        }
    };
    let mut out = vec![format!("Summary of {} earlier step(s): {body}", head.len())];
    out.extend_from_slice(&done[head.len()..]);
    if fallback {
        if estimate_tokens(&out.join("\n")) >= estimate_tokens(&done.join("\n")) {
            return (done, spent);
        }
        CompressNotice::tell(&opts.on_fallback);
    }
    (out, spent)
}
