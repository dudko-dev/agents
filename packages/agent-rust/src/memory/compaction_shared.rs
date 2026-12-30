//! The parts of context compaction that call no model themselves (`memory/compaction-shared.ts`):
//! whether a summary call may ask for no thinking, how often it is tried and with what cap, the
//! text that stands in when no summary can be had, and the threshold that leaves room for the
//! answer of the next call. Kept in step with the TypeScript and Dart files, rule for rule.

use crate::error::{Error, Result};
use crate::llm::model::LanguageModel;
use crate::texts::COMPACTION_SHARED__FALLBACK_SUMMARY_NOTE;
use crate::util::{len16, take16};
use indexmap::IndexSet;
use regex::Regex;
use std::collections::VecDeque;
use std::future::Future;
use std::sync::LazyLock;

// ── the summary call ────────────────────────────────────────────────────────

// Providers that turn `reasoning: "none"` into something their model accepts (off, or its lowest
// level). An OpenAI-compatible server is not sent the word by its provider; a host's own model
// may refuse it.
static TAKES_NONE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"^(?:anthropic|openai|azure|google|vertex|bedrock|amazon-bedrock|xai|deepseek|gateway)(?:\.|$)",
    )
    .unwrap()
});

/// Whether `reasoning: "none"` can be sent to a model that reasons (never to one that does not:
/// OpenAI refuses it there).
pub fn takes_no_thinking(model: &dyn LanguageModel) -> bool {
    TAKES_NONE.is_match(model.provider())
}

static THOUGHTS: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)<think(?:ing)?>[\s\S]*?(?:</think(?:ing)?>|$)").unwrap());
static UNOPENED_THOUGHTS: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^[\s\S]*</think(?:ing)?>").unwrap());

/// The summary in a model's answer, or "" when there is none. A local reasoning model writes its
/// thoughts inline: cut off by the cap, they are all there is.
pub fn summary_text(raw: &str) -> String {
    let closed = THOUGHTS.replace_all(raw, "");
    UNOPENED_THOUGHTS.replace(&closed, "").trim().to_string()
}

/// One attempt at a summary, as [`write_summary`] asks for it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SummaryCall {
    /// The output cap of this attempt; `None` = none.
    pub max_tokens: Option<u32>,
    /// Ask the model not to think (`reasoning: "none"`).
    pub no_thinking: bool,
}

/// What an attempt answered.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SummaryAnswer {
    pub text: String,
    /// Cut off by the cap (`finish_reason` `length`).
    pub cut: bool,
    /// Its usage or content shows that the model reasoned.
    pub reasoned: bool,
}

/// What a summary call knows about its model and is capped by.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct SummaryLimits {
    /// The model is known to reason.
    pub reasons: bool,
    /// The host's cap, never lifted (0 = none).
    pub summary_max_tokens: Option<u32>,
    /// The cap for a model that does not reason, when nothing else caps: lifted for the retry.
    pub default_max_tokens: Option<u32>,
    /// The cap for one that does (0 = none).
    pub thinking_max_tokens: Option<u32>,
}

/// What came of [`write_summary`].
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Written {
    /// `None` and not `stopped`: there is no summary to be had.
    pub text: Option<String>,
    /// A stop by the person: nothing is tried again.
    pub stopped: bool,
}

fn positive(v: Option<u32>) -> Option<u32> {
    v.filter(|v| *v > 0)
}

/// One summary, in at most two calls. The second is made only when it can do better: without the
/// default cap that left the first one empty, or - after a failure - without the default cap and
/// the no-thinking option, either of which the server may have refused. `is_final`: a failure that
/// is not tried again. `on_reasoned`: the call showed that the model reasons.
pub async fn write_summary<F, Fut>(
    model: &dyn LanguageModel,
    limits: SummaryLimits,
    mut call: F,
    stopped: impl Fn() -> bool,
    is_final: impl Fn(&Error) -> bool,
    mut on_reasoned: impl FnMut(),
) -> Written
where
    F: FnMut(SummaryCall) -> Fut,
    Fut: Future<Output = Result<SummaryAnswer>>,
{
    let ended = Written {
        text: None,
        stopped: true,
    };
    let cap_of = |thinks: bool, retry: bool| {
        let own = if thinks {
            positive(limits.thinking_max_tokens)
        } else if retry {
            None
        } else {
            positive(limits.default_max_tokens)
        };
        match (own, positive(limits.summary_max_tokens)) {
            (Some(own), Some(host)) => Some(own.min(host)),
            (own, host) => own.or(host),
        }
    };
    let mut thinks = limits.reasons;
    let mut no_thinking = thinks && takes_no_thinking(model);
    for attempt in 0..2 {
        if stopped() {
            return ended;
        }
        let max_tokens = cap_of(thinks, attempt > 0);
        match call(SummaryCall {
            max_tokens,
            no_thinking,
        })
        .await
        {
            Ok(answer) => {
                let text = summary_text(&answer.text);
                if answer.reasoned || (answer.cut && text.is_empty()) {
                    thinks = true;
                    on_reasoned();
                }
                if !text.is_empty() {
                    return Written {
                        text: Some(text),
                        stopped: false,
                    };
                }
                let quieter = thinks && takes_no_thinking(model);
                if cap_of(thinks, true) == max_tokens && quieter == no_thinking {
                    break;
                }
                no_thinking = quieter;
            }
            Err(err) => {
                if stopped() {
                    return ended;
                }
                if is_final(&err) {
                    break;
                }
                no_thinking = false;
            }
        }
    }
    Written::default()
}

// ── no summary to be had ────────────────────────────────────────────────────

/// How a fallback says what it is, in the conversation itself.
pub const FALLBACK_SUMMARY_NOTE: &str = COMPACTION_SHARED__FALLBACK_SUMMARY_NOTE;

// About half the room in tokens, as characters: a few exchanges at least, a page and a half at
// most (what a written summary takes).
const FALLBACK_MIN_CHARS: u64 = 800;
const FALLBACK_MAX_CHARS: u64 = 4000;

fn head_of(text: &str, max: usize) -> String {
    if len16(text) <= max {
        text.to_string()
    } else {
        format!("{}…", take16(text, max.saturating_sub(1)))
    }
}

static ACTION_RECORD: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\n?\[done: [^\]\n]*\]").unwrap());
static SPACES: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s+").unwrap());

// The runner's records are carried after the summary whole (`carried_action_records`); here a
// message is one line.
fn one_line(text: &str) -> String {
    let bare = ACTION_RECORD.replace_all(text, "");
    SPACES.replace_all(&bare, " ").trim().to_string()
}

// A link, an e-mail address, a path, a file name, a ticket-like id. ASCII word characters, as
// JavaScript's `\w`.
static NAME: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"^(?:https?://.+|[^@]+@[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+|[A-Za-z0-9_.@~-]*/[A-Za-z0-9_./@~-]+|[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*\.[A-Za-z][A-Za-z0-9]{1,4}|[A-Z][A-Z0-9]*-[0-9]+|#[0-9]+)$",
    )
    .unwrap()
});
static WORD_BREAK: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"[\s"'`()\[\]{}<>,;|]+"#).unwrap());
static WORD_EDGES: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[*_-]+|[*_.:!?-]+$").unwrap());

// Word by word, the latest first.
fn names_in(lines: &[String], max: usize) -> String {
    let mut found: IndexSet<String> = IndexSet::new();
    let mut used = 0;
    for line in lines.iter().rev() {
        for word in WORD_BREAK.split(line) {
            let length = len16(word);
            if !(2..=200).contains(&length) {
                continue;
            }
            let name = WORD_EDGES.replace_all(word, "");
            let taken = len16(&name) + 2;
            if !NAME.is_match(&name) || found.contains(name.as_ref()) || used + taken > max {
                continue;
            }
            found.insert(name.into_owned());
            used += taken;
        }
    }
    found.into_iter().collect::<Vec<_>>().join(", ")
}

/// The text that stands in for messages (or steps) no summary could be written of: deterministic,
/// within a fixed budget, saying what it is. It keeps an earlier summary - or, without one, the
/// first request -, the names, paths and links, and the latest lines.
pub fn fallback_summary(
    lines: &[String],
    first: Option<&str>,
    earlier: Option<&str>,
    room_tokens: Option<u64>,
) -> String {
    let budget = room_tokens
        .unwrap_or(FALLBACK_MAX_CHARS)
        .clamp(FALLBACK_MIN_CHARS, FALLBACK_MAX_CHARS) as usize;
    let share = |of: f64| (budget as f64 * of).floor() as usize;
    let mut out = vec![FALLBACK_SUMMARY_NOTE.to_string()];
    let before = one_line(&earlier.unwrap_or("").replace(FALLBACK_SUMMARY_NOTE, ""));
    if !before.is_empty() {
        out.push(format!("Before these: {}", head_of(&before, share(0.4))));
    } else if let Some(first) = first.filter(|f| !f.is_empty()) {
        out.push(format!(
            "First request: {}",
            head_of(&one_line(first), share(0.2))
        ));
    }
    let names = names_in(lines, share(0.15));
    if !names.is_empty() {
        out.push(format!("Names, paths and links: {names}"));
    }
    let mut room = budget.saturating_sub(len16(&out.join("\n")));
    // A quarter of the budget a line: the latest one always fits after what stands above.
    let each = (budget / 4).max(160);
    let mut latest = VecDeque::new();
    for line in lines.iter().rev() {
        let line = head_of(&one_line(line), each);
        if line.is_empty() {
            continue;
        }
        let taken = len16(&line) + 1;
        if taken > room {
            break;
        }
        latest.push_front(line);
        room -= taken;
    }
    if !latest.is_empty() {
        out.push("The latest of them:".into());
        out.extend(latest);
    }
    out.join("\n")
}

// ── room for the answer ─────────────────────────────────────────────────────

/// What thinking may add to one call, by level: within what the providers spend (Anthropic's
/// budget starts at 1024, Gemini's goes to 32k). No level said = their usual medium.
pub fn thinking_tokens(level: Option<&str>, budget_tokens: Option<u32>) -> u32 {
    if level == Some("none") {
        return 0;
    }
    positive(budget_tokens).unwrap_or(match level {
        Some("minimal") => 1024,
        Some("low") => 2048,
        Some("high") => 16384,
        Some("xhigh") => 24576,
        Some("max") => 32768,
        _ => 8192,
    })
}

// Always left for the next answer: a few paragraphs.
const MIN_RESERVE_TOKENS: u64 = 1024;

/// The automatic threshold: the share of the window, and never so close to its end that the next
/// answer (`reserve_tokens`) has no room - at most half the window is kept for it.
pub fn threshold_with_reserve(
    threshold_tokens: u64,
    window_tokens: u64,
    reserve_tokens: u64,
) -> u64 {
    let reserve = (window_tokens / 2).min(reserve_tokens.max(MIN_RESERVE_TOKENS));
    threshold_tokens.min(window_tokens - reserve)
}

/// The threshold a paid summary aims under: the one that leaves room for the answer, where a fold
/// can get there - what it leaves as it is (`stays_tokens`) fits under it and what it folds
/// (`fold_tokens`) is more than the summary that replaces it may take. Elsewhere the share of the
/// window decides alone: a call made for the reserve would be paid again and again, to no end.
pub fn reachable_threshold(
    threshold_tokens: u64,
    share_tokens: u64,
    stays_tokens: u64,
    fold_tokens: u64,
    summary_tokens: u64,
) -> u64 {
    if stays_tokens <= threshold_tokens && fold_tokens > summary_tokens {
        threshold_tokens
    } else {
        share_tokens
    }
}
