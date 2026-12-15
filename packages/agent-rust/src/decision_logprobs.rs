//! A decision model out of any OpenAI-compatible server that returns token log-probabilities
//! (`decision-logprobs.ts`, from the Dart port's `decision_logprobs.dart`): llama.cpp's server,
//! vLLM, a small open model of yours, OpenAI itself. The question is asked as a lettered multiple
//! choice, the answer is cut to ONE token, and the probability of each option is read from
//! `top_logprobs` - the mass of that option's letter, renormalised over the options' letters. The
//! choice is the most probable letter; its confidence is that renormalised probability. No text
//! is parsed: a probability the server did not give is never made up.
//!
//! A server that answers without logprobs cannot be a decision model: that is said once, clearly,
//! and the model is not asked again (every later question fails at once, with no request).

use crate::decision::{DecisionAnswer, DecisionModel, DecisionQuestion, DecisionUsage};
use crate::decision_provider::{DecisionPost, api_error_message, put_header};
use crate::error::{Error, Result};
use serde_json::{Value, json};
use std::sync::atomic::{AtomicBool, Ordering};
use tokio_util::sync::CancellationToken;

/// One letter per option; a question with more options than letters is not asked.
pub const LOGPROBS_DECISION_LETTERS: &str = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

pub const LOGPROBS_DECISION_SYSTEM: &str = "You answer multiple-choice questions. Reply with exactly one capital letter: the letter of the option that fits best. No other text.";

const NO_LOGPROBS: &str = "decisionModel: the server answered without logprobs, so it cannot be a decision model (it needs `logprobs` and `top_logprobs` on /chat/completions: llama.cpp and vLLM have them). Not asked again.";

fn letter_at(i: usize) -> char {
    LOGPROBS_DECISION_LETTERS.as_bytes()[i] as char
}

/// The user message of the question: the context as data, the question, the lettered options.
pub fn logprobs_decision_prompt(question: &DecisionQuestion) -> String {
    let options: Vec<String> = question
        .options
        .iter()
        .enumerate()
        .map(|(i, o)| {
            let description = o.description.as_deref().map(str::trim);
            match description {
                Some(d) if !d.is_empty() && d != o.id => format!("{}. {}: {d}", letter_at(i), o.id),
                _ => format!("{}. {}", letter_at(i), o.id),
            }
        })
        .collect();
    let mut lines: Vec<String> = vec![];
    if let Some(context) = question.context.as_deref().map(str::trim)
        && !context.is_empty()
    {
        lines.extend([
            "<context>".into(),
            context.to_string(),
            "</context>".into(),
            String::new(),
        ]);
    }
    lines.push(format!("Question: {}", question.prompt));
    lines.push(String::new());
    lines.push("Options:".into());
    lines.extend(options.iter().cloned());
    lines.push(String::new());
    let letters: Vec<String> = (0..options.len())
        .map(|i| letter_at(i).to_string())
        .collect();
    lines.push(format!(
        "Answer with one letter ({}) and nothing else.",
        letters.join(", ")
    ));
    lines.join("\n")
}

// 'A', ' A', 'A.', '(A)', 'a' -> 'A'; anything else -> None.
fn letter_of(token: &str, count: usize) -> Option<char> {
    let t = token
        .trim()
        .trim_start_matches(['(', '"', '\'', '*'])
        .trim_end_matches([')', '"', '\'', '.', ':', '*'])
        .to_uppercase();
    let mut chars = t.chars();
    let (Some(c), None) = (chars.next(), chars.next()) else {
        return None;
    };
    let index = LOGPROBS_DECISION_LETTERS.find(c)?;
    (index < count).then_some(c)
}

/// One alternative of the first generated token: its text and its log-probability, as given.
#[derive(Debug, Clone, PartialEq)]
pub struct TopLogprob {
    pub token: Value,
    pub logprob: Value,
}

impl TopLogprob {
    pub fn new(token: &str, logprob: f64) -> Self {
        TopLogprob {
            token: json!(token),
            logprob: json!(logprob),
        }
    }
}

// The first generated token's alternatives, in either shape servers use: the chat one
// (`logprobs.content[0].top_logprobs: [{ token, logprob }]`, with the token itself) or the legacy
// completions one (`logprobs.top_logprobs[0]: { token: logprob }`). None = none given.
fn alternatives_of(choice: Option<&Value>) -> Option<Vec<TopLogprob>> {
    let logprobs = choice?.get("logprobs")?.as_object()?;
    if let Some(content) = logprobs.get("content").and_then(Value::as_array)
        && let Some(first) = content.first()
    {
        let field = |k: &str| first.get(k).cloned().unwrap_or(Value::Null);
        // The generated token itself counts too: it may be missing from a short top list.
        let mut out = vec![TopLogprob {
            token: field("token"),
            logprob: field("logprob"),
        }];
        if let Some(top) = first.get("top_logprobs").and_then(Value::as_array) {
            out.extend(top.iter().map(|t| TopLogprob {
                token: t.get("token").cloned().unwrap_or(Value::Null),
                logprob: t.get("logprob").cloned().unwrap_or(Value::Null),
            }));
        }
        return Some(out);
    }
    let first = logprobs
        .get("top_logprobs")
        .and_then(Value::as_array)?
        .first()?
        .as_object()?;
    Some(
        first
            .iter()
            .map(|(token, logprob)| TopLogprob {
                token: json!(token),
                logprob: logprob.clone(),
            })
            .collect(),
    )
}

/// The probability of each option letter, renormalised over the options, in the order the
/// letters were first met. Each distinct token is counted once (the generated token is usually
/// also in the top list), and ' A' and 'A' add up. None when no option letter has a probability.
pub fn logprobs_distribution(
    alternatives: &[TopLogprob],
    count: usize,
) -> Option<Vec<(char, f64)>> {
    let mut seen: Vec<&str> = vec![];
    let mut mass: Vec<(char, f64)> = vec![];
    let mut total = 0.0;
    for alt in alternatives {
        let Some(token) = alt.token.as_str() else {
            continue;
        };
        if seen.contains(&token) {
            continue;
        }
        seen.push(token);
        let Some(letter) = letter_of(token, count) else {
            continue;
        };
        let Some(lp) = alt.logprob.as_f64().filter(|l| l.is_finite()) else {
            continue;
        };
        let p = lp.exp();
        match mass.iter_mut().find(|(l, _)| *l == letter) {
            Some(slot) => slot.1 += p,
            None => mass.push((letter, p)),
        }
        total += p;
    }
    if total.is_nan() || total <= 0.0 {
        return None;
    }
    Some(mass.into_iter().map(|(l, p)| (l, p / total)).collect())
}

/// The logprobs decision model (`logprobsDecisionModel`). Its requests go through the
/// [`DecisionPost`] it is given (the agent's: pinned to the server's origin).
pub struct LogprobsDecisionModel {
    url: String,
    model: String,
    post: DecisionPost,
    api_key: Option<String>,
    headers: Vec<(String, String)>,
    name: String,
    top: u32,
    // Set by the first answer without logprobs: the server cannot do this, and is not asked again.
    unavailable: AtomicBool,
}

impl LogprobsDecisionModel {
    /// `base_url` is the server's OpenAI-compatible base (`http://127.0.0.1:8080/v1`);
    /// `/chat/completions` is appended. `top_logprobs` is clamped to 2..=20 (default 20).
    pub fn new(
        base_url: &str,
        model: &str,
        post: DecisionPost,
        api_key: Option<String>,
        headers: Vec<(String, String)>,
        name: Option<String>,
        top_logprobs: Option<u32>,
    ) -> Self {
        // Trailing slashes trimmed by hand: a regular expression on a host's string can be slow.
        let base = base_url.trim_end_matches('/');
        LogprobsDecisionModel {
            url: format!("{base}/chat/completions"),
            model: model.to_string(),
            post,
            api_key: api_key.filter(|k| !k.is_empty()),
            headers,
            name: name.unwrap_or_else(|| format!("openai-compatible:{model}")),
            top: top_logprobs.unwrap_or(20).clamp(2, 20),
            unavailable: AtomicBool::new(false),
        }
    }
}

#[async_trait::async_trait]
impl DecisionModel for LogprobsDecisionModel {
    fn name(&self) -> Option<String> {
        Some(self.name.clone())
    }

    async fn decide(
        &self,
        question: &DecisionQuestion,
        cancel: CancellationToken,
    ) -> Result<DecisionAnswer> {
        if self.unavailable.load(Ordering::SeqCst) {
            return Err(Error::msg(NO_LOGPROBS));
        }
        let count = question.options.len();
        if !(2..=LOGPROBS_DECISION_LETTERS.len()).contains(&count) {
            return Err(Error::msg(format!(
                "decisionModel: a lettered question takes 2 to {} options, not {count}",
                LOGPROBS_DECISION_LETTERS.len()
            )));
        }
        let mut headers = vec![("content-type".to_string(), "application/json".to_string())];
        for (k, v) in &self.headers {
            put_header(&mut headers, k, v);
        }
        if let Some(key) = &self.api_key {
            put_header(&mut headers, "authorization", &format!("Bearer {key}"));
        }
        let body = json!({
            "model": self.model,
            "messages": [
                {"role": "system", "content": LOGPROBS_DECISION_SYSTEM},
                {"role": "user", "content": logprobs_decision_prompt(question)},
            ],
            // One token: the letter. Nothing else is generated, so nothing else is paid for.
            "max_tokens": 1,
            "temperature": 0,
            "logprobs": true,
            "top_logprobs": self.top,
        });
        let (status, text) = self
            .post
            .post(&self.url, headers, body.to_string(), cancel)
            .await?;
        if !(200..300).contains(&status) {
            return Err(Error::msg(format!(
                "decisionModel: the server answered {status}{}",
                api_error_message(&text)
            )));
        }
        let body: Value = serde_json::from_str(&text)
            .ok()
            .filter(Value::is_object)
            .ok_or_else(|| Error::msg("decisionModel: the server did not answer JSON"))?;
        let first = body
            .get("choices")
            .and_then(Value::as_array)
            .and_then(|c| c.first());
        let Some(alternatives) = alternatives_of(first) else {
            self.unavailable.store(true, Ordering::SeqCst);
            return Err(Error::msg(NO_LOGPROBS));
        };
        let distribution = logprobs_distribution(&alternatives, count).ok_or_else(|| {
            Error::msg(
                "decisionModel: none of the most likely tokens is an option letter (a model that thinks before it answers needs thinking turned off)",
            )
        })?;
        // The most probable letter; the first one met on a tie.
        let mut best = distribution[0];
        for d in &distribution[1..] {
            if d.1 > best.1 {
                best = *d;
            }
        }
        let index = LOGPROBS_DECISION_LETTERS.find(best.0).unwrap_or(0);
        let usage = body.get("usage");
        let tokens = |k: &str| {
            usage
                .and_then(|u| u.get(k))
                .and_then(Value::as_f64)
                .map(|n| n as u64)
        };
        Ok(DecisionAnswer {
            choice: json!(question.options[index].id),
            confidence: json!(best.1),
            usage: Some(DecisionUsage {
                input_tokens: tokens("prompt_tokens"),
                output_tokens: tokens("completion_tokens"),
            }),
        })
    }
}
